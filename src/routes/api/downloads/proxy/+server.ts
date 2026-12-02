import { error } from "@sveltejs/kit";
import { httpUrlOrNull } from "#lib/core/url.js";
import { m } from "#lib/i18n/index.js";
import { isNavigation, relayMedia } from "#lib/server/media-relay.js";
import { LOGGER } from "#lib/services/index.js";
import type { RequestHandler } from "./$types";

/**
 * Same-origin pass-through for downloads the browser cannot fetch itself: a
 * stream host that sends no CORS headers, or a plain `http:` source under an
 * `https:` page (the CSP's `connect-src` and mixed-content rules both refuse
 * it). The download worker tries the source directly first and only falls
 * back here, so this carries bytes only when it has to.
 *
 * **Signed-in only.** A session is required, so this is not an open proxy;
 * an instance lock evicts sessions before they reach here. The rest (SSRF
 * guard, streaming, never a page) is `relayMedia`'s.
 */
export const GET: RequestHandler = async ({ url, request, locals }) => {
	if (!locals.session) {
		error(401, m.error_download_sign_in());
	}
	if (isNavigation(request)) {
		error(403, m.error_download_navigation());
	}
	const target = httpUrlOrNull(url.searchParams.get("url"));
	if (!target) {
		error(400, m.error_download_source_url());
	}
	return await relayMedia({
		target,
		request,
		logger: locals.services.get(LOGGER),
		refused: m.error_download_source_refused(),
	});
};
