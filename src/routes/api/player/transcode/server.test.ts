import { describe, expect, it, vi } from "vitest";

vi.mock("@sveltejs/kit", () => ({
	error: (status: number, message: string) => {
		throw Object.assign(new Error(message), { status });
	},
	json: (data: unknown) => Response.json(data),
}));

import { Container, SERVER_TRANSCODE } from "#lib/services/index.js";
import { POST } from "./+server.ts";
import { DELETE } from "./[id]/+server.ts";
import { GET } from "./[id]/stream/+server.ts";

function disabledLocals() {
	return {
		services: new Container("test").provide(SERVER_TRANSCODE, false),
		session: { accountKey: "account-1" },
	};
}

describe("player transcode endpoints when NUVIO_SERVER_TRANSCODE is disabled", () => {
	it("returns 404 from POST /api/player/transcode", async () => {
		await expect(
			POST({
				request: new Request("http://localhost/api/player/transcode", {
					method: "POST",
					body: JSON.stringify({ url: "https://example.test/video.mkv" }),
				}),
				locals: disabledLocals(),
			} as never),
		).rejects.toMatchObject({ status: 404 });
	});

	it("returns 404 from DELETE /api/player/transcode/[id]", () => {
		expect(() =>
			DELETE({
				params: { id: "session-1" },
				locals: disabledLocals(),
			} as never),
		).toThrow(expect.objectContaining({ status: 404 }));
	});

	it("returns 404 from GET /api/player/transcode/[id]/stream", () => {
		expect(() =>
			GET({
				params: { id: "session-1" },
				url: new URL("http://localhost/api/player/transcode/session-1/stream"),
				request: new Request(
					"http://localhost/api/player/transcode/session-1/stream",
				),
				locals: disabledLocals(),
			} as never),
		).toThrow(expect.objectContaining({ status: 404 }));
	});
});
