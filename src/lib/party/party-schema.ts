import * as v from "valibot";
import { httpUrlOrNull } from "#lib/core/url.js";

const MAX_TEXT = 300;
const MAX_URL = 4096;
const MAX_SUBTITLES = 300;

const httpUrl = v.pipe(
	v.string(),
	v.maxLength(MAX_URL),
	v.check((value) => httpUrlOrNull(value) !== null),
);
const optionalHttpUrl = v.nullable(httpUrl);

export const partySourceSchema = v.object({
	url: httpUrl,
	headers: v.optional(v.record(v.string(), v.string())),
	title: v.object({
		heading: v.pipe(v.string(), v.maxLength(MAX_TEXT)),
		subheading: v.nullable(v.pipe(v.string(), v.maxLength(MAX_TEXT))),
		poster: optionalHttpUrl,
		background: optionalHttpUrl,
		logo: optionalHttpUrl,
	}),
	subtitles: v.pipe(
		v.array(
			v.object({
				id: v.optional(v.pipe(v.string(), v.maxLength(MAX_TEXT))),
				lang: v.pipe(v.string(), v.maxLength(64)),
				url: httpUrl,
				addonName: v.optional(v.pipe(v.string(), v.maxLength(MAX_TEXT))),
				sdh: v.optional(v.boolean()),
			}),
		),
		v.maxLength(MAX_SUBTITLES),
	),
	position: v.pipe(v.number(), v.minValue(0)),
	playing: v.boolean(),
});

export type PartySource = v.InferOutput<typeof partySourceSchema>;

export const partyTokenSchema = v.pipe(v.string(), v.regex(/^[\w-]{16,64}$/));

export const VIEWER_NAME_MAX = 32;

/** A guest's display name, trimmed, or null when there is nothing left. */
export function viewerName(value: string | null | undefined): string | null {
	// biome-ignore lint/suspicious/noControlCharactersInRegex: stripping them is the point
	const name = (value ?? "").replace(/[\u0000-\u001f\u007f]/g, "").trim();
	return name ? name.slice(0, VIEWER_NAME_MAX) : null;
}
