import { beforeEach, describe, expect, it, vi } from "vitest";
import { WatchParties } from "#lib/party/parties.js";
import type { PartySource } from "#lib/party/party-schema.js";
import { PARTIES } from "#lib/party/tokens.js";
import { LOGGER } from "#lib/services/index.js";
import { GET } from "./+server.ts";

// The relay connects through `pinnedFetch`; swap its transport so no test
// touches the network. `safeFetch`'s own checks stay real.
const transport = vi.hoisted(() => ({ current: null as typeof fetch | null }));
vi.mock("#lib/server/safe-fetch.js", async (importOriginal) => {
	const actual =
		await importOriginal<typeof import("#lib/server/safe-fetch.js")>();
	return {
		...actual,
		pinnedFetch: ((...args: Parameters<typeof fetch>) =>
			(transport.current as typeof fetch)(...args)) as typeof fetch,
	};
});

const SOURCE = "http://93.184.216.34/film.mkv";

const source: PartySource = {
	url: SOURCE,
	headers: { referer: "https://addon.example" },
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

let parties: WatchParties;

function call(token: string, headers: Record<string, string> = {}) {
	const url = new URL(
		`http://localhost/api/party/${token}/video?url=http://evil`,
	);
	return Promise.resolve(
		GET({
			url,
			params: { token },
			request: new Request(url, { headers }),
			locals: {
				session: null,
				services: {
					get: (wanted: unknown) =>
						wanted === PARTIES
							? parties
							: wanted === LOGGER
								? { warn: vi.fn() }
								: null,
				},
			},
		} as unknown as Parameters<typeof GET>[0]),
	);
}

async function status(promise: Promise<unknown>): Promise<number> {
	try {
		await promise;
	} catch (thrown) {
		return (thrown as { status: number }).status;
	}
	return 200;
}

beforeEach(() => {
	parties = new WatchParties();
});

describe("GET /api/party/[token]/video", () => {
	it("relays the party's own stream, with its headers and the viewer's range", async () => {
		const token = parties.start("host", source);
		const upstream = vi.fn(
			async () =>
				new Response("bytes", {
					status: 206,
					headers: {
						"content-type": "video/x-matroska",
						"content-range": "bytes 0-4/99",
					},
				}),
		);
		transport.current = upstream as unknown as typeof fetch;

		const response = await call(token, { range: "bytes=0-4" });

		expect(response.status).toBe(206);
		expect(response.headers.get("content-range")).toBe("bytes 0-4/99");
		// The `?url=` a caller adds changes nothing: only the party's URL is fetched.
		const [target, init] = upstream.mock.calls[0] as unknown as [
			string,
			RequestInit,
		];
		expect(String(target)).toBe(SOURCE);
		expect(init.headers).toMatchObject({
			referer: "https://addon.example",
			range: "bytes=0-4",
		});
	});

	it("is a 404 once the party is over, and for a made-up token", async () => {
		const token = parties.start("host", source);
		parties.end(token, "host");
		expect(await status(call(token))).toBe(404);
		expect(await status(call("made-up-token-made-up-token"))).toBe(404);
	});

	it("refuses to be opened as a page", async () => {
		const token = parties.start("host", source);
		expect(await status(call(token, { "sec-fetch-dest": "document" }))).toBe(
			403,
		);
	});
});
