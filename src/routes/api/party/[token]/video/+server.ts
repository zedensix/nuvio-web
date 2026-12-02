import { error } from "@sveltejs/kit";
import { m } from "#lib/i18n/index.js";
import { PARTIES } from "#lib/party/tokens.js";
import { isNavigation, relayMedia } from "#lib/server/media-relay.js";
import { LOGGER } from "#lib/services/index.js";
import type { RequestHandler } from "./$types";

/**
 * What the host is playing, relayed to the party's guests, so the host's
 * debrid link never reaches them and the debrid service sees one address.
 * Not an open proxy: the only URL it fetches is the one the host started the
 * party on, and only while the party lasts.
 */
export const GET: RequestHandler = async ({ locals, params, request }) => {
	const stream = locals.services.get(PARTIES).stream(params.token);
	if (!stream) {
		error(404, m.party_error_not_found());
	}
	if (isNavigation(request)) {
		error(403, m.party_error_navigation());
	}
	return await relayMedia({
		target: stream.url,
		request,
		headers: stream.headers,
		logger: locals.services.get(LOGGER),
		refused: m.party_error_source_refused(),
	});
};
