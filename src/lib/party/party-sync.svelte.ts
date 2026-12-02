import { toast } from "svelte-sonner";
import { m } from "#lib/i18n/index.js";
import { resolve } from "$app/paths";
import { partyControl } from "./party.remote.ts";
import {
	type PartySnapshot,
	type PartyViewer,
	partyPosition,
	viewerChanges,
} from "./types.ts";

/** Further apart than this, a viewer is moved to the party's position. */
const DRIFT_SECONDS = 1.5;
const CHECK_MS = 3000;

interface PartySyncOptions {
	token: () => string | null;
	host: boolean;
	/** A guest's display name. */
	name?: () => string;
	video: () => HTMLVideoElement | null;
	onEnded?: () => void;
}

/**
 * Keeps one `<video>` in step with a watch party, for the host's player and a
 * guest's alike. The party's state wins; a local play, pause or seek is sent
 * when this viewer may control playback, and undone when it may not. Events
 * that only echo the party's state (what applying it fires) are not sent back.
 *
 * The host is the reference clock: a guest that drifts is moved, a host that
 * drifts (it buffered) moves the party instead. Built during a component's
 * init: its effects live as long as the component.
 */
export class PartySync {
	snapshot = $state.raw<PartySnapshot | null>(null);
	full = $state(false);
	/** Server clock minus this one, from the last snapshot. */
	#skew = 0;
	readonly #options: PartySyncOptions;

	constructor(options: PartySyncOptions) {
		this.#options = options;

		$effect(() => {
			const token = options.token();
			if (!token) {
				this.snapshot = null;
				return;
			}
			const query = options.host
				? "host"
				: `name=${encodeURIComponent(options.name?.() ?? "")}`;
			return listenToParty(token, query, {
				state: (next) => {
					this.#skew = next.now - Date.now();
					if (this.snapshot && !next.ended) {
						announce(this.snapshot.viewers, next.viewers);
					}
					this.snapshot = next;
					if (next.ended) {
						options.onEnded?.();
					}
				},
				full: () => {
					this.full = true;
				},
				gone: () => {
					this.snapshot = this.snapshot
						? { ...this.snapshot, ended: true }
						: null;
					options.onEnded?.();
				},
			});
		});

		// Someone played, paused or seeked: follow.
		$effect(() => {
			const party = this.snapshot;
			void party?.source;
			void party?.playing;
			void party?.position;
			void party?.at;
			void options.video();
			this.#apply();
		});

		$effect(() => {
			const video = options.video();
			if (!(video && options.token())) {
				return;
			}
			return watchVideo(video, {
				metadata: () => this.#apply(),
				local: () => this.#onLocalChange(),
				tick: () => this.#check(video),
			});
		});
	}

	get canControl(): boolean {
		return this.#options.host || Boolean(this.snapshot?.guestsControl);
	}

	/** Where the party is now: a guest's player starts here. */
	position(): number {
		return this.snapshot ? this.#expected(this.snapshot) : 0;
	}

	#expected(party: PartySnapshot): number {
		return partyPosition(party, Date.now() + this.#skew);
	}

	#apply() {
		const video = this.#options.video();
		const party = this.snapshot;
		if (!(video && party) || party.ended || video.readyState === 0) {
			return;
		}
		const target = this.#expected(party);
		if (Math.abs(video.currentTime - target) > DRIFT_SECONDS) {
			video.currentTime = target;
		}
		if (party.playing && video.paused) {
			void video.play().catch(() => undefined);
		} else if (!(party.playing || video.paused)) {
			video.pause();
		}
	}

	#send(token: string, playing: boolean, position: number) {
		if (!this.snapshot) {
			return;
		}
		// Ahead of the server's echo, so that echo matches and isn't re-sent.
		this.snapshot = {
			...this.snapshot,
			playing,
			position,
			at: Date.now() + this.#skew,
		};
		void partyControl({ token, playing, position }).catch(() => undefined);
	}

	#onLocalChange() {
		const video = this.#options.video();
		const token = this.#options.token();
		const party = this.snapshot;
		// readyState 0: a source swap fires `pause` on its own.
		if (!(video && token && party) || party.ended || video.readyState === 0) {
			return;
		}
		const playing = !video.paused;
		const echo =
			playing === party.playing &&
			Math.abs(video.currentTime - this.#expected(party)) <= DRIFT_SECONDS;
		if (echo) {
			return;
		}
		if (this.canControl) {
			this.#send(token, playing, video.currentTime);
		} else {
			this.#apply();
		}
	}

	// While playing: a guest that drifted is moved back; a host that drifted
	// (it buffered) moves the party.
	#check(video: HTMLVideoElement) {
		const party = this.snapshot;
		const token = this.#options.token();
		if (!(party?.playing && token) || video.paused) {
			return;
		}
		if (!this.#options.host) {
			this.#apply();
		} else if (
			video.readyState >= 3 &&
			Math.abs(video.currentTime - this.#expected(party)) > DRIFT_SECONDS
		) {
			this.#send(token, true, video.currentTime);
		}
	}
}

/** A toast for each viewer who joined or left since the last snapshot. */
function announce(before: PartyViewer[], after: PartyViewer[]) {
	const { joined, left } = viewerChanges(before, after);
	const name = (viewer: PartyViewer) =>
		viewer.host ? m.party_the_host() : viewer.name;
	for (const viewer of joined) {
		toast(m.party_joined({ name: name(viewer) }));
	}
	for (const viewer of left) {
		toast(m.party_left({ name: name(viewer) }));
	}
}

/** Opens the party's event stream; returns what closes it. */
function listenToParty(
	token: string,
	query: string,
	on: {
		state: (snapshot: PartySnapshot) => void;
		full: () => void;
		/** The stream closed for good: the party is gone (a 404 on reconnect). */
		gone: () => void;
	},
): () => void {
	const events = new EventSource(
		`${resolve("/api/party/[token]/events", { token })}?${query}`,
	);
	let full = false;
	events.addEventListener("state", (message) => {
		const next = JSON.parse(message.data) as PartySnapshot;
		if (next.ended) {
			events.close();
		}
		on.state(next);
	});
	events.addEventListener("full", () => {
		full = true;
		events.close();
		on.full();
	});
	events.onerror = () => {
		if (events.readyState === EventSource.CLOSED && !full) {
			on.gone();
		}
	};
	return () => events.close();
}

/** Play, pause and seek on `video`, and a tick while it lasts; returns the teardown. */
function watchVideo(
	video: HTMLVideoElement,
	on: { metadata: () => void; local: () => void; tick: () => void },
): () => void {
	video.addEventListener("loadedmetadata", on.metadata);
	video.addEventListener("play", on.local);
	video.addEventListener("pause", on.local);
	video.addEventListener("seeked", on.local);
	const timer = setInterval(on.tick, CHECK_MS);
	return () => {
		video.removeEventListener("loadedmetadata", on.metadata);
		video.removeEventListener("play", on.local);
		video.removeEventListener("pause", on.local);
		video.removeEventListener("seeked", on.local);
		clearInterval(timer);
	};
}
