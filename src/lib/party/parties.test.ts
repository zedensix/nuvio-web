import { describe, expect, it, vi } from "vitest";
import {
	HOST_AWAY_MS,
	MAX_AGE_MS,
	MAX_VIEWERS,
	WatchParties,
} from "./parties.ts";
import type { PartySource } from "./party-schema.ts";
import {
	isHlsUrl,
	type PartySnapshot,
	partyPosition,
	viewerChanges,
} from "./types.ts";

const source: PartySource = {
	url: "https://debrid.example/file.mkv",
	headers: { referer: "https://addon.example", host: "evil" },
	title: {
		heading: "Inception",
		subheading: null,
		poster: null,
		background: null,
		logo: null,
	},
	subtitles: [],
	position: 120,
	playing: true,
};

function setup() {
	let now = 1_000_000;
	const parties = new WatchParties(() => now);
	return {
		parties,
		advance: (ms: number) => {
			now += ms;
		},
	};
}

const guest = (name: string) => ({ name, host: false });

describe("WatchParties", () => {
	it("starts a party the relay and the viewers can read", () => {
		const { parties } = setup();
		const token = parties.start("host", source);

		expect(token).toMatch(/^[\w-]{24}$/);
		// Only the headers a client may send survive.
		expect(parties.stream(token)).toEqual({
			url: source.url,
			headers: { referer: "https://addon.example" },
		});
		expect(parties.snapshot(token)).toMatchObject({
			playing: true,
			position: 120,
			guestsControl: false,
			ended: false,
			source: 1,
		});
		expect(parties.snapshot("nope-nope-nope-nope")).toBeNull();
	});

	it("starting another party ends the host's previous one", () => {
		const { parties } = setup();
		const first = parties.start("host", source);
		const listener = vi.fn();
		parties.connect(first, guest("Ana"), listener);

		parties.start("host", source);

		expect(parties.snapshot(first)).toBeNull();
		expect(listener).toHaveBeenLastCalledWith(
			expect.objectContaining({ ended: true }),
		);
	});

	it("lets only the host control until guests are allowed", () => {
		const { parties, advance } = setup();
		const token = parties.start("host", source);
		const pause = { playing: false, position: 300 };

		expect(parties.control(token, undefined, pause)).toBe(false);
		expect(parties.control(token, "someone-else", pause)).toBe(false);
		expect(parties.setGuestsControl(token, "someone-else", true)).toBe(false);

		advance(5000);
		expect(parties.control(token, "host", pause)).toBe(true);
		expect(parties.snapshot(token)).toMatchObject({
			playing: false,
			position: 300,
			at: 1_005_000,
		});

		expect(parties.setGuestsControl(token, "host", true)).toBe(true);
		expect(parties.control(token, undefined, { ...pause, playing: true })).toBe(
			true,
		);
	});

	it("tells every viewer about each change, and who is watching", () => {
		const { parties } = setup();
		const token = parties.start("host", source);
		const ana = vi.fn();
		parties.connect(token, guest("Ana"), ana);
		const leave = parties.connect(token, { name: "", host: true }, vi.fn());

		expect(ana).toHaveBeenLastCalledWith(
			expect.objectContaining({
				viewers: [guest("Ana"), { name: "", host: true }],
			}),
		);
		parties.control(token, "host", { playing: false, position: 10 });
		expect(ana).toHaveBeenLastCalledWith(
			expect.objectContaining({ playing: false, position: 10 }),
		);
		leave?.();
		expect(ana).toHaveBeenLastCalledWith(
			expect.objectContaining({ viewers: [guest("Ana")] }),
		);
	});

	it("a source change bumps the source and restarts the clock", () => {
		const { parties, advance } = setup();
		const token = parties.start("host", source);
		advance(1000);
		parties.changeSource(token, "host", {
			...source,
			url: "https://debrid.example/next.mkv",
			position: 0,
		});
		expect(parties.stream(token)?.url).toBe("https://debrid.example/next.mkv");
		expect(parties.snapshot(token)).toMatchObject({
			source: 2,
			position: 0,
			at: 1_001_000,
		});
		expect(parties.changeSource(token, "guest", source)).toBe(false);
	});

	it("turns guests away once the party is full, never the host", () => {
		const { parties } = setup();
		const token = parties.start("host", source);
		for (let index = 0; index < MAX_VIEWERS; index++) {
			expect(
				parties.connect(token, guest(`g${index}`), vi.fn()),
			).not.toBeNull();
		}
		expect(parties.connect(token, guest("late"), vi.fn())).toBeNull();
		expect(
			parties.connect(token, { name: "", host: true }, vi.fn()),
		).not.toBeNull();
	});

	it("ends when the host ends it, and tells the guests", () => {
		const { parties } = setup();
		const token = parties.start("host", source);
		const ana = vi.fn();
		parties.connect(token, guest("Ana"), ana);

		expect(parties.end(token, "guest")).toBe(false);
		expect(parties.end(token, "host")).toBe(true);
		expect(ana).toHaveBeenLastCalledWith(
			expect.objectContaining({ ended: true }),
		);
		expect(parties.stream(token)).toBeNull();
	});

	it("ends once the host has been away too long", () => {
		const { parties, advance } = setup();
		const token = parties.start("host", source);
		const leave = parties.connect(token, { name: "", host: true }, vi.fn());

		advance(HOST_AWAY_MS * 2);
		expect(parties.snapshot(token)).not.toBeNull();

		leave?.();
		advance(HOST_AWAY_MS - 1);
		expect(parties.snapshot(token)).not.toBeNull();
		advance(1);
		expect(parties.snapshot(token)).toBeNull();
	});

	it("a party the host never opened ends too, and none outlives its max age", () => {
		const { parties, advance } = setup();
		const orphan = parties.start("a", source);
		advance(HOST_AWAY_MS);
		expect(parties.snapshot(orphan)).toBeNull();

		const old = parties.start("b", source);
		parties.connect(old, { name: "", host: true }, vi.fn());
		advance(MAX_AGE_MS);
		expect(parties.snapshot(old)).toBeNull();
	});

	it("a throwing viewer doesn't starve the others", () => {
		const { parties } = setup();
		const token = parties.start("host", source);
		parties.connect(token, guest("bad"), () => {
			throw new Error("boom");
		});
		const ana = vi.fn();
		parties.connect(token, guest("Ana"), ana);
		ana.mockClear();
		parties.control(token, "host", { playing: false, position: 1 });
		expect(ana).toHaveBeenCalledOnce();
	});
});

describe("partyPosition", () => {
	const base: Pick<PartySnapshot, "playing" | "position" | "at"> = {
		playing: true,
		position: 100,
		at: 10_000,
	};

	it("runs the clock while playing, and only then", () => {
		expect(partyPosition(base, 12_500)).toBe(102.5);
		expect(partyPosition({ ...base, playing: false }, 12_500)).toBe(100);
		// A client clock behind the server's never rewinds it.
		expect(partyPosition(base, 9000)).toBe(100);
	});
});

describe("isHlsUrl", () => {
	it("spots a playlist by its path", () => {
		expect(isHlsUrl("https://cdn.example/master.m3u8?token=1")).toBe(true);
		expect(isHlsUrl("https://cdn.example/file.mkv?x=.m3u8")).toBe(false);
		expect(isHlsUrl("not a url")).toBe(false);
	});
});

describe("viewerChanges", () => {
	const host = { name: "", host: true };

	it("names who joined and who left", () => {
		expect(viewerChanges([guest("Ana"), host], [host, guest("Bo")])).toEqual({
			joined: [guest("Bo")],
			left: [guest("Ana")],
		});
	});

	it("tells two viewers of the same name apart", () => {
		expect(viewerChanges([guest("Ana")], [guest("Ana"), guest("Ana")])).toEqual(
			{ joined: [guest("Ana")], left: [] },
		);
		expect(viewerChanges([guest("Ana"), guest("Ana")], [guest("Ana")])).toEqual(
			{ joined: [], left: [guest("Ana")] },
		);
	});

	it("is nothing when nobody came or went", () => {
		expect(viewerChanges([host, guest("Ana")], [guest("Ana"), host])).toEqual({
			joined: [],
			left: [],
		});
	});
});
