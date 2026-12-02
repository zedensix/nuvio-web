import { error } from "@sveltejs/kit";
import { m } from "#lib/i18n/index.js";
import { viewerName } from "#lib/party/party-schema.js";
import { PARTIES } from "#lib/party/tokens.js";
import type { PartySnapshot } from "#lib/party/types.js";
import type { RequestHandler } from "./$types";

const PING_MS = 25_000;

/**
 * A watch party's state as server-sent events: one `state` event per change,
 * the last one with `ended: true`. Holding this stream open is what "watching"
 * means: the viewer list is the open streams. `?host` only counts for the
 * account that started the party; anyone else joins as a guest and names
 * themselves in `?name=`.
 */
export const GET: RequestHandler = ({ locals, params, request, url }) => {
	const parties = locals.services.get(PARTIES);
	const host =
		url.searchParams.has("host") &&
		parties.isHost(params.token, locals.session?.accountKey);
	const name = host ? "" : viewerName(url.searchParams.get("name"));
	if (name === null) {
		error(400, m.party_error_name());
	}
	if (!parties.snapshot(params.token)) {
		error(404, m.party_error_not_found());
	}

	const encoder = new TextEncoder();
	let leave: (() => void) | null = null;
	let ping: ReturnType<typeof setInterval> | undefined;
	let closed = false;
	let stream: ReadableStreamDefaultController<Uint8Array> | null = null;
	const stop = () => {
		closed = true;
		leave?.();
		leave = null;
		clearInterval(ping);
		request.signal.removeEventListener("abort", close);
	};
	function close() {
		stop();
		try {
			stream?.close();
		} catch {
			// already closed or cancelled
		}
	}

	const body = new ReadableStream<Uint8Array>({
		start(controller) {
			stream = controller;
			const send = (text: string) => {
				try {
					controller.enqueue(encoder.encode(text));
				} catch {
					stop();
				}
			};
			if (request.signal.aborted) {
				close();
				return;
			}
			request.signal.addEventListener("abort", close);
			send("retry: 3000\n\n");
			leave = parties.connect(
				params.token,
				{ name, host },
				(snapshot: PartySnapshot) => {
					if (closed) {
						return;
					}
					send(`event: state\ndata: ${JSON.stringify(snapshot)}\n\n`);
					if (snapshot.ended) {
						// Its connections are already gone: nothing to leave.
						leave = null;
						queueMicrotask(close);
					}
				},
			);
			if (!(leave || closed)) {
				send("event: full\ndata: {}\n\n");
				close();
				return;
			}
			ping = setInterval(() => {
				// Also how an abandoned party ends for the guests still in it.
				if (!parties.snapshot(params.token)) {
					return;
				}
				send(": ping\n\n");
			}, PING_MS);
		},
		cancel: stop,
	});

	return new Response(body, {
		headers: {
			"content-type": "text/event-stream",
			"cache-control": "no-cache, no-transform",
			"x-accel-buffering": "no",
		},
	});
};
