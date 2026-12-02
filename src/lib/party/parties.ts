import { safeRequestHeaders } from "#lib/core/request-headers.js";
import type { PartySource } from "./party-schema.ts";
import type { PartySnapshot, PartyTitle, PartyViewer } from "./types.ts";

export const MAX_VIEWERS = 20;
/** A party nobody hosts any more ends this long after the host's last tab closed. */
export const HOST_AWAY_MS = 10 * 60_000;
export const MAX_AGE_MS = 12 * 60 * 60_000;

type Listener = (snapshot: PartySnapshot) => void;

interface Connection {
	viewer: PartyViewer;
	listener: Listener;
}

interface Party {
	host: string;
	stream: { url: string; headers?: Record<string, string> };
	title: PartyTitle;
	subtitles: PartySource["subtitles"];
	source: number;
	playing: boolean;
	position: number;
	at: number;
	guestsControl: boolean;
	connections: Set<Connection>;
	createdAt: number;
	hostLeftAt: number | null;
}

function newToken(): string {
	const bytes = crypto.getRandomValues(new Uint8Array(18));
	return Buffer.from(bytes).toString("base64url");
}

/**
 * Watch parties, in memory: a restart ends them all. The token is the only
 * credential a guest has, so it is random and unguessable; the host is the
 * account that started the party.
 */
export class WatchParties {
	readonly #parties = new Map<string, Party>();

	constructor(private readonly now: () => number = Date.now) {}

	/** Starts a party for `host`, ending the one it was already hosting. */
	start(host: string, source: PartySource): string {
		for (const [token, party] of this.#parties) {
			if (party.host === host) {
				this.#end(token, party);
			}
		}
		const token = newToken();
		const now = this.now();
		this.#parties.set(token, {
			host,
			...this.#sourceFields(source, now),
			source: 1,
			guestsControl: false,
			connections: new Set(),
			createdAt: now,
			hostLeftAt: now,
		});
		return token;
	}

	/** The relay's upstream for `token`, or null when there is no such party. */
	stream(token: string): Party["stream"] | null {
		return this.#live(token)?.stream ?? null;
	}

	snapshot(token: string): PartySnapshot | null {
		const party = this.#live(token);
		return party ? this.#snapshot(party) : null;
	}

	isHost(token: string, account: string | undefined): boolean {
		return account !== undefined && this.#live(token)?.host === account;
	}

	/** The host moved to another video or source. */
	changeSource(token: string, host: string, source: PartySource): boolean {
		const party = this.#hosted(token, host);
		if (!party) {
			return false;
		}
		Object.assign(party, this.#sourceFields(source, this.now()));
		party.source += 1;
		this.#broadcast(party);
		return true;
	}

	/** Play, pause or seek: the host always may, a guest only when allowed. */
	control(
		token: string,
		account: string | undefined,
		state: { playing: boolean; position: number },
	): boolean {
		const party = this.#live(token);
		if (!(party && (party.guestsControl || party.host === account))) {
			return false;
		}
		party.playing = state.playing;
		party.position = state.position;
		party.at = this.now();
		this.#broadcast(party);
		return true;
	}

	setGuestsControl(token: string, host: string, allowed: boolean): boolean {
		const party = this.#hosted(token, host);
		if (!party) {
			return false;
		}
		party.guestsControl = allowed;
		this.#broadcast(party);
		return true;
	}

	end(token: string, host: string): boolean {
		const party = this.#hosted(token, host);
		if (!party) {
			return false;
		}
		this.#end(token, party);
		return true;
	}

	/**
	 * Joins `viewer` and sends it every snapshot from now on, starting with the
	 * current one. Null when the party is gone or full.
	 */
	connect(
		token: string,
		viewer: PartyViewer,
		listener: Listener,
	): (() => void) | null {
		const party = this.#live(token);
		if (!party || (!viewer.host && this.#guests(party) >= MAX_VIEWERS)) {
			return null;
		}
		const connection = { viewer, listener };
		party.connections.add(connection);
		if (viewer.host) {
			party.hostLeftAt = null;
		}
		this.#broadcast(party);
		return () => {
			if (!party.connections.delete(connection)) {
				return;
			}
			if (viewer.host && !this.#hostConnected(party)) {
				party.hostLeftAt = this.now();
			}
			this.#broadcast(party);
		};
	}

	#sourceFields(source: PartySource, now: number) {
		return {
			stream: {
				url: source.url,
				headers: safeRequestHeaders(source.headers),
			},
			title: source.title,
			subtitles: source.subtitles,
			playing: source.playing,
			position: source.position,
			at: now,
		};
	}

	/** The party, unless it has ended, outlived its host or grown too old. */
	#live(token: string): Party | null {
		const party = this.#parties.get(token);
		if (!party) {
			return null;
		}
		const now = this.now();
		const abandoned =
			party.hostLeftAt !== null && now - party.hostLeftAt >= HOST_AWAY_MS;
		if (abandoned || now - party.createdAt >= MAX_AGE_MS) {
			this.#end(token, party);
			return null;
		}
		return party;
	}

	#hosted(token: string, host: string): Party | null {
		const party = this.#live(token);
		return party?.host === host ? party : null;
	}

	#guests(party: Party): number {
		let count = 0;
		for (const connection of party.connections) {
			if (!connection.viewer.host) {
				count += 1;
			}
		}
		return count;
	}

	#hostConnected(party: Party): boolean {
		for (const connection of party.connections) {
			if (connection.viewer.host) {
				return true;
			}
		}
		return false;
	}

	#end(token: string, party: Party): void {
		this.#parties.delete(token);
		const last = { ...this.#snapshot(party), ended: true };
		for (const connection of [...party.connections]) {
			try {
				connection.listener(last);
			} catch {
				// one broken viewer must not keep the others in an ended party
			}
		}
		party.connections.clear();
	}

	#snapshot(party: Party): PartySnapshot {
		return {
			title: party.title,
			subtitles: party.subtitles,
			source: party.source,
			playing: party.playing,
			position: party.position,
			at: party.at,
			guestsControl: party.guestsControl,
			viewers: [...party.connections].map((connection) => connection.viewer),
			ended: false,
			now: this.now(),
		};
	}

	#broadcast(party: Party): void {
		const snapshot = this.#snapshot(party);
		for (const connection of party.connections) {
			try {
				connection.listener(snapshot);
			} catch {
				// one broken viewer must not starve the rest
			}
		}
	}
}
