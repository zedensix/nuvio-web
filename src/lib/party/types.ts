import type { SubtitleTrack } from "#lib/player/types.js";

export interface PartyTitle {
	heading: string;
	subheading: string | null;
	poster: string | null;
	background: string | null;
	logo: string | null;
}

export interface PartyViewer {
	name: string;
	host: boolean;
}

/** What every viewer of a party sees, sent on each change. */
export interface PartySnapshot {
	title: PartyTitle;
	subtitles: SubtitleTrack[];
	/** Bumped when the host moves to another video or source. */
	source: number;
	playing: boolean;
	/** Seconds into the video at `at`. */
	position: number;
	/** Server time, epoch ms, of the last play / pause / seek. */
	at: number;
	guestsControl: boolean;
	viewers: PartyViewer[];
	ended: boolean;
	/** Server time, epoch ms, when this snapshot was sent. */
	now: number;
}

/** Where the video is now, by the party's clock. */
export function partyPosition(
	snapshot: Pick<PartySnapshot, "playing" | "position" | "at">,
	serverNow: number,
): number {
	return snapshot.playing
		? snapshot.position + Math.max(0, serverNow - snapshot.at) / 1000
		: snapshot.position;
}

/** HLS can't go through the relay: its playlist points at segments it doesn't carry. */
export function isHlsUrl(url: string): boolean {
	try {
		return /\.m3u8$/i.test(new URL(url).pathname);
	} catch {
		return false;
	}
}

/** Who joined and who left between two viewer lists; a name can be there twice. */
export function viewerChanges(
	before: PartyViewer[],
	after: PartyViewer[],
): { joined: PartyViewer[]; left: PartyViewer[] } {
	const key = (viewer: PartyViewer) => `${viewer.host}:${viewer.name}`;
	const remaining = new Map<string, PartyViewer[]>();
	for (const viewer of before) {
		remaining.set(key(viewer), [...(remaining.get(key(viewer)) ?? []), viewer]);
	}
	const joined: PartyViewer[] = [];
	for (const viewer of after) {
		const same = remaining.get(key(viewer));
		if (same?.length) {
			same.pop();
		} else {
			joined.push(viewer);
		}
	}
	return { joined, left: [...remaining.values()].flat() };
}
