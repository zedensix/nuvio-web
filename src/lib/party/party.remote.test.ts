import { beforeEach, describe, expect, it, vi } from "vitest";

// The remote-fn wrappers are passthroughs; the guard and the request event
// hand back the parties and the account the current test wired up.

const state = {
	parties: null as unknown as WatchParties,
	limiter: new RateLimiter(),
	account: "host" as string | undefined,
};

function services() {
	return {
		get: (token: unknown) =>
			token === PARTIES
				? state.parties
				: token === RATE_LIMITER
					? state.limiter
					: null,
	};
}

vi.mock("$app/server", () => ({
	command: (schemaOrFn: unknown, fn?: unknown) => fn ?? schemaOrFn,
	getRequestEvent: () => ({
		locals: {
			services: services(),
			session: state.account ? { accountKey: state.account } : null,
		},
	}),
}));

vi.mock("#lib/server/guards.js", () => ({
	requireProfile: () => {
		if (!state.account) {
			throw Object.assign(new Error("signed out"), { status: 401 });
		}
		return {
			event: { locals: { services: services() } },
			profileId: 1,
			accountKey: state.account,
		};
	},
}));

import { RATE_LIMITER } from "#lib/services/index.js";
import { RateLimiter } from "#lib/services/rate-limit.service.js";
import { WatchParties } from "./parties.ts";
import {
	changePartySource,
	endParty,
	partyControl,
	setPartyGuestsControl,
	startParty,
} from "./party.remote.ts";
import type { PartySource } from "./party-schema.ts";
import { PARTIES } from "./tokens.ts";

type Handler<T> = (input: T) => unknown;
const start = startParty as unknown as Handler<PartySource>;
const change = changePartySource as unknown as Handler<{
	token: string;
	source: PartySource;
}>;
const guests = setPartyGuestsControl as unknown as Handler<{
	token: string;
	allowed: boolean;
}>;
const end = endParty as unknown as Handler<{ token: string }>;
const control = partyControl as unknown as Handler<{
	token: string;
	playing: boolean;
	position: number;
}>;

const source: PartySource = {
	url: "https://debrid.example/film.mkv",
	title: {
		heading: "Film",
		subheading: null,
		poster: null,
		background: null,
		logo: null,
	},
	subtitles: [],
	position: 0,
	playing: true,
};

async function status(run: () => unknown): Promise<number> {
	try {
		await run();
	} catch (thrown) {
		return (thrown as { status: number }).status;
	}
	return 200;
}

function startAsHost(): string {
	state.account = "host";
	return (start(source) as { token: string }).token;
}

beforeEach(() => {
	state.parties = new WatchParties();
	state.limiter = new RateLimiter();
	state.account = "host";
});

describe("startParty", () => {
	it("starts a party for the signed-in account", () => {
		const token = startAsHost();
		expect(state.parties.isHost(token, "host")).toBe(true);
	});

	it("refuses an HLS source, which the relay can't carry", async () => {
		expect(
			await status(() =>
				start({ ...source, url: "https://cdn.example/a.m3u8" }),
			),
		).toBe(400);
	});

	it("needs a signed-in account", async () => {
		state.account = undefined;
		expect(await status(() => start(source))).toBe(401);
	});
});

describe("the host's own controls", () => {
	it("change the source, the switch, and end the party", () => {
		const token = startAsHost();
		change({
			token,
			source: { ...source, url: "https://debrid.example/2.mkv" },
		});
		expect(state.parties.stream(token)?.url).toBe(
			"https://debrid.example/2.mkv",
		);

		guests({ token, allowed: true });
		expect(state.parties.snapshot(token)?.guestsControl).toBe(true);

		end({ token });
		expect(state.parties.snapshot(token)).toBeNull();
	});

	it("are a 404 for anyone else", async () => {
		const token = startAsHost();
		state.account = "someone-else";
		expect(await status(() => change({ token, source }))).toBe(404);
		expect(await status(() => guests({ token, allowed: true }))).toBe(404);
		end({ token });
		expect(state.parties.snapshot(token)).not.toBeNull();
	});

	it("won't move a party onto an HLS source", async () => {
		const token = startAsHost();
		expect(
			await status(() =>
				change({
					token,
					source: { ...source, url: "https://cdn.example/a.m3u8" },
				}),
			),
		).toBe(400);
	});
});

describe("partyControl", () => {
	it("lets a guest without a session in only once the host allows it", async () => {
		const token = startAsHost();
		state.account = undefined;
		const pause = { token, playing: false, position: 30 };
		expect(await status(() => control(pause))).toBe(403);

		state.account = "host";
		guests({ token, allowed: true });
		state.account = undefined;
		expect(await status(() => control(pause))).toBe(200);
		expect(state.parties.snapshot(token)).toMatchObject({
			playing: false,
			position: 30,
		});
	});

	it("is rate-limited per party", async () => {
		const token = startAsHost();
		const play = { token, playing: true, position: 1 };
		for (let index = 0; index < 120; index++) {
			control(play);
		}
		expect(await status(() => control(play))).toBe(429);
	});
});
