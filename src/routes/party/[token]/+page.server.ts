import { PARTIES } from "#lib/party/tokens.js";
import type { PageServerLoad } from "./$types";

/** Public: the token is all a guest has. An in-memory read, nothing to stream. */
export const load: PageServerLoad = ({ locals, params }) => ({
	token: params.token,
	snapshot: locals.services.get(PARTIES).snapshot(params.token),
});
