import {
	getAddonClient,
	homeCatalogRows,
	searchAllCatalogs,
} from "#lib/addons/server.js";
import { getLocale } from "#lib/i18n/index.js";
import { pinnedFetch } from "#lib/server/safe-fetch.js";
import { CACHE } from "#lib/services/index.js";
import { pullPersonDetail, searchPeople } from "#lib/watch/person-data.js";
import { NUVIO_TMDB_API_KEY } from "$app/env/private";
import type { PageServerLoad } from "./$types";

export const load: PageServerLoad = ({ url, locals, parent }) => {
	const term = (url.searchParams.get("q") ?? "").trim();

	const results = term ? searchAllCatalogs(term).catch(() => null) : null;

	const personDeps = term
		? Promise.all([
				getAddonClient().catch(() => null),
				parent().catch(() => null),
			]).then(([addons, shell]) => ({
				client: addons?.client ?? null,
				cache: locals.services.get(CACHE),
				fetchImpl: pinnedFetch,
				tmdbApiKey: shell?.ui?.tmdbApiKey || NUVIO_TMDB_API_KEY,
				language: getLocale(),
			}))
		: null;

	const people =
		term && personDeps
			? personDeps.then((deps) => searchPeople(term, deps)).catch(() => [])
			: null;

	// When catalog search finds no titles (e.g. clicking or searching an actor's
	// name like "Ornella Muti"), pull the top matching person's full bio and
	// filmography inline so `/search?q=...` renders them immediately.
	const featuredPerson =
		term && results && people && personDeps
			? Promise.all([results, people, personDeps])
					.then(([catalogResult, peopleHits, deps]) => {
						if (
							catalogResult === null ||
							catalogResult.metas.length > 0 ||
							peopleHits.length === 0
						) {
							return null;
						}
						const top = peopleHits[0];
						return pullPersonDetail({
							id: top.id,
							hintName: top.name,
							deps,
						});
					})
					.catch(() => null)
			: null;

	// Both are streamed (unawaited) so typing stays responsive and navigation
	// never blocks on an addon. Resolving them here rather than in client
	// queries means results arrive with the page instead of after hydration
	// plus a round trip. `null` marks a failure : the page retries rather than
	// claiming there were no matches.
	return {
		term,
		results,
		people,
		featuredPerson,
		// Fallback rows for an empty query, or a query that matched nothing.
		browseRows: homeCatalogRows().catch(() => []),
	};
};
