import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { HOST_AWAY_MS, MAX_VIEWERS, WatchParties } from "#lib/party/parties.js";
import type { PartySource } from "#lib/party/party-schema.js";
import { PARTIES } from "#lib/party/tokens.js";
import type { PartySnapshot } from "#lib/party/types.js";
import { GET } from "./+server.ts";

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
	playing: false,
};

let parties: WatchParties;
let token: string;

function call(
	query: string,
	account?: string,
	controller = new AbortController(),
) {
	const url = new URL(`http://localhost/api/party/${token}/events?${query}`);
	return {
		controller,
		response: GET({
			url,
			params: { token },
			request: new Request(url, { signal: controller.signal }),
			locals: {
				session: account ? { accountKey: account } : null,
				services: {
					get: (wanted: unknown) => (wanted === PARTIES ? parties : null),
				},
			},
		} as unknown as Parameters<typeof GET>[0]) as Response,
	};
}

async function status(run: () => unknown): Promise<number> {
	try {
		await run();
	} catch (thrown) {
		return (thrown as { status: number }).status;
	}
	return 200;
}

/** The `state` events, read until `done` says there are enough. */
async function states(
	response: Response,
	done: (read: PartySnapshot[]) => boolean = (read) => read.length > 0,
): Promise<PartySnapshot[]> {
	const reader = (response.body as ReadableStream<Uint8Array>).getReader();
	const decoder = new TextDecoder();
	let text = "";
	let read: PartySnapshot[] = [];
	while (!done(read)) {
		const { value, done: finished } = await reader.read();
		if (finished) {
			break;
		}
		text += decoder.decode(value);
		read = [...text.matchAll(/^data: (.+)$/gm)].map(
			(match) => JSON.parse(match[1]) as PartySnapshot,
		);
	}
	reader.releaseLock();
	return read;
}

beforeEach(() => {
	parties = new WatchParties();
	token = parties.start("host", source);
});

describe("GET /api/party/[token]/events", () => {
	it("joins a guest under its name and streams the party", async () => {
		const { response, controller } = call("name=%20Ana%20");
		expect(response.headers.get("content-type")).toBe("text/event-stream");
		const [first] = await states(response);
		expect(first.viewers).toEqual([{ name: "Ana", host: false }]);
		controller.abort();
		expect(parties.snapshot(token)?.viewers).toEqual([]);
	});

	it("needs a name from a guest", async () => {
		expect(await status(() => call("name=%20%20").response)).toBe(400);
	});

	it("only the host's own account joins as host", async () => {
		call("host&name=Eve", "someone-else");
		call("host", "host");
		expect(parties.snapshot(token)?.viewers).toEqual([
			{ name: "Eve", host: false },
			{ name: "", host: true },
		]);
	});

	it("is a 404 for a party that isn't running", async () => {
		token = "no-such-party-token-1234";
		expect(await status(() => call("name=Ana").response)).toBe(404);
	});

	it("ends the stream with the party", async () => {
		const { response } = call("name=Ana");
		parties.end(token, "host");
		const all = await states(response, (read) =>
			read.some((state) => state.ended),
		);
		expect(all.at(-1)?.ended).toBe(true);
	});

	it("tells a guest the party is full, and lets it go", async () => {
		for (let index = 0; index < MAX_VIEWERS; index++) {
			parties.connect(
				token,
				{ name: `g${index}`, host: false },
				() => undefined,
			);
		}
		const { response } = call("name=Late");
		expect(await response.text()).toContain("event: full");
	});

	it("an aborted request never joins", async () => {
		const controller = new AbortController();
		controller.abort();
		const { response } = call("name=Ana", undefined, controller);
		expect(await response.text()).toBe("");
		expect(parties.snapshot(token)?.viewers).toEqual([]);
	});

	describe("while open", () => {
		beforeEach(() => {
			vi.useFakeTimers();
			parties = new WatchParties();
			token = parties.start("host", source);
		});
		afterEach(() => {
			vi.useRealTimers();
		});

		it("pings, and ends the stream once the host has been away too long", async () => {
			const { response } = call("name=Ana");
			const reader = (response.body as ReadableStream<Uint8Array>).getReader();
			const decoder = new TextDecoder();
			let text = "";
			const next = async () => {
				const { value, done } = await reader.read();
				text += done ? "" : decoder.decode(value);
				return done;
			};
			await next();
			await next();

			await vi.advanceTimersByTimeAsync(25_000);
			await next();
			expect(text).toContain(": ping");

			await vi.advanceTimersByTimeAsync(HOST_AWAY_MS);
			while (!(await next())) {
				// drain until the route closes the stream
			}
			expect(text).toContain('"ended":true');
		});
	});
});
