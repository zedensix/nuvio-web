import { error } from "@sveltejs/kit";
import * as v from "valibot";
import { m } from "#lib/i18n/index.js";
import { requireProfile } from "#lib/server/guards.js";
import { RATE_LIMITER } from "#lib/services/index.js";
import { command, getRequestEvent } from "$app/server";
import { partySourceSchema, partyTokenSchema } from "./party-schema.ts";
import { PARTIES } from "./tokens.ts";
import { isHlsUrl } from "./types.ts";

const CONTROLS_PER_MINUTE = 120;

function hostOf() {
	const { event, accountKey } = requireProfile();
	return { parties: event.locals.services.get(PARTIES), accountKey };
}

function relayable(url: string) {
	if (isHlsUrl(url)) {
		error(400, m.party_error_hls());
	}
}

/** Starts a watch party on what the host is playing; the token is the guests' link. */
export const startParty = command(partySourceSchema, (source) => {
	relayable(source.url);
	const { parties, accountKey } = hostOf();
	return { token: parties.start(accountKey, source) };
});

/** The host moved to another episode or source: guests follow. */
export const changePartySource = command(
	v.object({ token: partyTokenSchema, source: partySourceSchema }),
	({ token, source }) => {
		relayable(source.url);
		const { parties, accountKey } = hostOf();
		if (!parties.changeSource(token, accountKey, source)) {
			error(404, m.party_error_not_found());
		}
	},
);

export const setPartyGuestsControl = command(
	v.object({ token: partyTokenSchema, allowed: v.boolean() }),
	({ token, allowed }) => {
		const { parties, accountKey } = hostOf();
		if (!parties.setGuestsControl(token, accountKey, allowed)) {
			error(404, m.party_error_not_found());
		}
	},
);

export const endParty = command(
	v.object({ token: partyTokenSchema }),
	({ token }) => {
		const { parties, accountKey } = hostOf();
		parties.end(token, accountKey);
	},
);

/**
 * Play, pause or seek, from the host or (when the host allows it) a guest.
 * Guests have no session: the token is their credential, so this one is open
 * and rate-limited per party instead.
 */
export const partyControl = command(
	v.object({
		token: partyTokenSchema,
		playing: v.boolean(),
		position: v.pipe(v.number(), v.minValue(0)),
	}),
	({ token, playing, position }) => {
		const { locals } = getRequestEvent();
		if (
			!locals.services
				.get(RATE_LIMITER)
				.attempt(`party:${token}`, CONTROLS_PER_MINUTE, 60_000)
		) {
			error(429, m.party_error_too_fast());
		}
		const allowed = locals.services
			.get(PARTIES)
			.control(token, locals.session?.accountKey, { playing, position });
		if (!allowed) {
			error(403, m.party_error_not_allowed());
		}
	},
);
