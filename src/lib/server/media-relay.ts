import { error } from "@sveltejs/kit";
import type { Logger } from "#lib/services/index.js";
import { pinnedFetch, safeFetch } from "./safe-fetch.ts";

/**
 * Streams a media file from `target` back to the browser, for the routes that
 * carry video bytes (the download proxy, a watch party's relay).
 *
 * - **SSRF-guarded.** `safeFetch` refuses private, loopback and link-local
 *   addresses and re-checks every redirect hop, and `pinnedFetch` connects to
 *   the address it checked (no DNS rebinding) without the request's cookies,
 *   exactly as for addon URLs. Upstream error details stay in the server log.
 * - **Streams.** The upstream body is piped through, never buffered, and
 *   `Range` goes up so playback can seek and downloads resume.
 * - **Never a page.** The bytes are attacker-chosen, so a non-media
 *   `content-type` becomes `application/octet-stream`, and the response is
 *   sandboxed, `nosniff` and an attachment. Routes refuse a navigation with
 *   {@link isNavigation} first.
 */

const PASSED_HEADERS = [
	"content-length",
	"content-range",
	"accept-ranges",
	"last-modified",
	"etag",
];

const MEDIA_TYPES = new Set([
	"application/vnd.apple.mpegurl",
	"application/x-mpegurl",
	"application/octet-stream",
	"application/mp4",
	"text/vtt",
]);

const NAVIGATION_DESTINATIONS = new Set([
	"document",
	"iframe",
	"frame",
	"embed",
	"object",
]);

export function isNavigation(request: Request): boolean {
	return NAVIGATION_DESTINATIONS.has(
		request.headers.get("sec-fetch-dest") ?? "",
	);
}

function mediaType(value: string | null): string {
	const essence = (value ?? "").split(";")[0].trim().toLowerCase();
	return /^(video|audio)\/[\w.+-]+$/.test(essence) || MEDIA_TYPES.has(essence)
		? essence
		: "application/octet-stream";
}

export async function relayMedia(options: {
	target: string;
	request: Request;
	/** Extra upstream headers, already filtered (an addon's `proxyHeaders`). */
	headers?: Record<string, string>;
	logger: Logger;
	/** The 502's message when the source can't be reached. */
	refused: string;
}): Promise<Response> {
	const headers: Record<string, string> = { ...options.headers };
	const range = options.request.headers.get("range");
	if (range && /^bytes=\d*-\d*$/.test(range)) {
		headers.range = range;
	}

	let upstream: Response;
	try {
		upstream = await safeFetch(
			options.target,
			pinnedFetch,
			{ headers, signal: options.request.signal },
			{ allowHttp: true },
		);
	} catch (cause) {
		options.logger.warn("media relay fetch failed", {
			origin: new URL(options.target).origin,
			error: cause instanceof Error ? cause.message : String(cause),
		});
		error(502, options.refused);
	}

	const out = new Headers({
		"cache-control": "no-store",
		"content-type": mediaType(upstream.headers.get("content-type")),
		"content-security-policy": "sandbox; default-src 'none'",
		"x-content-type-options": "nosniff",
		"content-disposition": "attachment",
	});
	for (const name of PASSED_HEADERS) {
		const value = upstream.headers.get(name);
		if (value) {
			out.set(name, value);
		}
	}
	return new Response(upstream.body, { status: upstream.status, headers: out });
}
