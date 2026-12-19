import { describe, expect, it } from "vitest";
import type { Meta } from "#lib/addons/index.js";
import {
	castMembersFromMeta,
	mapAddonPersonMeta,
	mapTmdbPersonDetail,
	mapTmdbPersonSearch,
	mergePersonDetails,
	parsePersonRouteId,
	parseWikidataPersonEntities,
	parseWikidataSearchIds,
	personAge,
	personRoutePath,
	releaseYearSortKey,
	shouldPreferCrewCredits,
} from "./person.ts";

describe("parsePersonRouteId & personRoutePath", () => {
	it("parses tmdb prefixed, bare numeric, and name-based ids", () => {
		expect(parsePersonRouteId("tmdb:27163")).toEqual({
			tmdbId: 27_163,
			name: null,
		});
		expect(parsePersonRouteId("27163")).toEqual({
			tmdbId: 27_163,
			name: null,
		});
		expect(parsePersonRouteId("name:Ornella Muti")).toEqual({
			tmdbId: null,
			name: "Ornella Muti",
		});
		expect(parsePersonRouteId("Ornella Muti")).toEqual({
			tmdbId: null,
			name: "Ornella Muti",
		});
	});

	it("builds encoded person route paths", () => {
		expect(personRoutePath({ tmdbId: 27_163, name: "Ornella Muti" })).toBe(
			"person/tmdb%3A27163?name=Ornella+Muti",
		);
		expect(
			personRoutePath({
				tmdbId: 592_210,
				name: "Gianluigi Calderone",
				preferCrew: true,
			}),
		).toBe("person/tmdb%3A592210?name=Gianluigi+Calderone&preferCrew=1");
		expect(personRoutePath({ name: "Ornella Muti" })).toBe(
			"person/name%3AOrnella%20Muti",
		);
	});
});

describe("castMembersFromMeta", () => {
	it("merges app_extras.cast with flat cast names without duplicates", () => {
		const members = castMembersFromMeta({
			cast: ["Ornella Muti", "Gabriele Ferzetti", "Extra Actor"],
			app_extras: {
				cast: [
					{
						name: "Ornella Muti",
						character: "Eugenia Rutelli",
						photo: "https://image.tmdb.org/t/p/w276_and_h350_face/abc.jpg",
						tmdbId: 27_163,
					},
					{
						name: "Gabriele Ferzetti",
						character: "Dr. Emilio Rutelli",
						photo: null,
						tmdbId: 4961,
					},
				],
			},
		});

		expect(members).toEqual([
			{
				name: "Ornella Muti",
				character: "Eugenia Rutelli",
				photo: "https://image.tmdb.org/t/p/w276_and_h350_face/abc.jpg",
				tmdbId: 27_163,
			},
			{
				name: "Gabriele Ferzetti",
				character: "Dr. Emilio Rutelli",
				photo: null,
				tmdbId: 4961,
			},
			{ name: "Extra Actor" },
		]);
	});
});

describe("personAge & releaseYearSortKey & shouldPreferCrewCredits", () => {
	it("computes current age and age at death", () => {
		const now = new Date("2026-12-05T00:00:00Z");
		expect(personAge("1955-03-09", null, now)).toBe(71);
		expect(personAge("1955-12-20", null, now)).toBe(70);
		expect(personAge("1925-03-17", "2015-12-02", now)).toBe(90);
		expect(personAge(null, null, now)).toBeNull();
	});

	it("extracts leading 4-digit year for sorting", () => {
		expect(releaseYearSortKey("2012-04-20")).toBe(2012);
		expect(releaseYearSortKey("1974")).toBe(1974);
		expect(releaseYearSortKey(undefined)).toBe(0);
	});

	it("prefers crew credits for non-acting departments", () => {
		expect(shouldPreferCrewCredits("Acting")).toBe(false);
		expect(shouldPreferCrewCredits("Directing")).toBe(true);
		expect(shouldPreferCrewCredits("Writing")).toBe(true);
		expect(shouldPreferCrewCredits(null)).toBe(false);
	});
});

describe("mapAddonPersonMeta", () => {
	it("maps AIOMetadata person meta into movie and series credits sorted newest first", () => {
		const meta: Meta = {
			id: "tmdb:27163",
			type: "person",
			name: "Ornella Muti",
			description: "Italian actress.",
			poster: "https://image.tmdb.org/t/p/h632/muti.jpg",
			birthday: "1955-03-09",
			birthPlace: "Roma, Italy",
			ids: { tmdb: "27163", imdb: "nm0001560" },
			credits: [
				{
					id: "tt0080745",
					type: "movie",
					name: "Flash Gordon",
					poster: "https://example.com/flash.jpg",
					releaseInfo: "1980",
				},
				{
					id: "tt1859650",
					type: "movie",
					name: "To Rome with Love",
					poster: "https://example.com/rome.jpg",
					releaseInfo: "2012",
				},
				{
					id: "tt0167565",
					type: "series",
					name: "The Count of Monte Cristo",
					poster: "https://example.com/monte.jpg",
					releaseInfo: "1998",
				},
			],
		};

		const detail = mapAddonPersonMeta(meta);
		expect(detail.tmdbId).toBe(27_163);
		expect(detail.imdbId).toBe("nm0001560");
		expect(detail.movieCredits.map((m) => m.id)).toEqual([
			"tt1859650",
			"tt0080745",
		]);
		expect(detail.tvCredits.map((s) => s.id)).toEqual(["tt0167565"]);
	});
});

describe("mapTmdbPersonDetail & mergePersonDetails", () => {
	it("merges cast and crew credits, preserves addon IDs/posters, and filters self appearances", () => {
		const person = {
			id: 84_833,
			name: "Zach Cregger",
			biography: "American comedian, actor, writer, director and producer.",
			birthday: "1981-03-01",
			deathday: null,
			place_of_birth: "Arlington, Virginia, USA",
			profile_path: "/cregger.jpg",
			known_for_department: "Acting",
			imdb_id: "nm1199107",
		};
		const credits = {
			cast: [
				{
					id: 913_290,
					media_type: "movie",
					title: "Barbarian",
					poster_path: "/barbarian.jpg",
					release_date: "2022-08-29",
					character: "Everett",
					vote_count: 3796,
				},
				{
					id: 99_367,
					media_type: "movie",
					title: "Date and Switch",
					poster_path: "/date.jpg",
					release_date: "2014-02-14",
					character: "Greg",
					vote_count: 250,
				},
				{
					id: 22_980,
					media_type: "tv",
					name: "Watch What Happens Live",
					poster_path: "/talk.jpg",
					first_air_date: "2009-07-16",
					character: "Self - Guest",
					genre_ids: [10_767, 35],
				},
				{
					id: 10_420,
					media_type: "tv",
					name: "The Whitest Kids U' Know",
					poster_path: "/wkuk.jpg",
					first_air_date: "2007-03-20",
					character: "",
					genre_ids: [35],
				},
			],
			crew: [
				{
					id: 1_078_605,
					media_type: "movie",
					title: "Weapons",
					poster_path: "/weapons.jpg",
					release_date: "2025-08-04",
					department: "Directing",
					job: "Director",
					vote_count: 1500,
				},
				{
					id: 1_078_605,
					media_type: "movie",
					title: "Weapons",
					poster_path: "/weapons.jpg",
					release_date: "2025-08-04",
					department: "Writing",
					job: "Writer",
					vote_count: 1500,
				},
				{
					id: 913_290,
					media_type: "movie",
					title: "Barbarian",
					poster_path: "/barbarian.jpg",
					release_date: "2022-08-29",
					department: "Directing",
					job: "Director",
					vote_count: 3796,
				},
				{
					id: 10_420,
					media_type: "tv",
					name: "The Whitest Kids U' Know",
					poster_path: "/wkuk.jpg",
					first_air_date: "2007-03-20",
					department: "Creator",
					job: "Creator",
				},
			],
		};

		const detail = mapTmdbPersonDetail(person, credits);
		expect(detail.movieCredits.map((m) => m.name)).toEqual([
			"Weapons",
			"Barbarian",
			"Date and Switch",
		]);
		expect(detail.movieCredits[0]).toMatchObject({
			id: "tmdb:1078605",
			creditKind: "crew",
			roleLabel: "Director, Writer",
		});
		expect(detail.movieCredits[1]).toMatchObject({
			id: "tmdb:913290",
			creditKind: "both",
			roleLabel: "Director · Everett",
		});
		expect(detail.movieCredits[2]).toMatchObject({
			id: "tmdb:99367",
			creditKind: "cast",
			roleLabel: "Greg",
		});
		// Unscripted talk show ("Self - Guest") filtered out; scripted series kept with Creator role
		expect(detail.tvCredits.map((s) => s.id)).toEqual(["tmdb:10420"]);
		expect(detail.tvCredits[0]).toMatchObject({
			creditKind: "both",
			roleLabel: "Creator",
		});
		expect(detail.profilePhoto).toBe(
			"https://image.tmdb.org/t/p/w500/cregger.jpg",
		);

		const merged = mergePersonDetails(
			{
				...detail,
				deathday: null,
				knownFor: null,
				movieCredits: [
					{
						id: "tt26581740",
						type: "movie",
						name: "Weapons",
						poster: "https://postersplus.example/weapons.jpg",
						releaseInfo: "2025",
					},
					{
						id: "tt15791034",
						type: "movie",
						name: "Barbarian",
						poster: "https://postersplus.example/barbarian.jpg",
						releaseInfo: "2022",
					},
				],
				tvCredits: [],
			},
			detail,
			{ preferCrew: true },
		);
		expect(merged?.movieCredits.map((m) => m.id)).toEqual([
			"tt26581740",
			"tt15791034",
			"tmdb:99367",
		]);
		expect(merged?.movieCredits[0]).toMatchObject({
			poster: "https://postersplus.example/weapons.jpg",
			creditKind: "crew",
			roleLabel: "Director, Writer",
		});
		expect(merged?.tvCredits[0]?.id).toBe("tmdb:10420");
		expect(merged?.knownFor).toBe("Acting");
	});
});

describe("TMDB & Wikidata search parsers", () => {
	it("maps TMDB search results", () => {
		const hits = mapTmdbPersonSearch({
			results: [
				{
					id: 27_163,
					name: "Ornella Muti",
					profile_path: "/muti.jpg",
					known_for_department: "Acting",
					known_for: [{ title: "Flash Gordon" }],
				},
			],
		});
		expect(hits).toEqual([
			{
				id: "tmdb:27163",
				tmdbId: 27_163,
				name: "Ornella Muti",
				photo: "https://image.tmdb.org/t/p/w500/muti.jpg",
				knownFor: "Acting · Flash Gordon",
			},
		]);
	});

	it("parses Wikidata search ids and P4985 TMDB person claims", () => {
		const ids = parseWikidataSearchIds({
			search: [{ id: "Q166562" }, { id: "Q1079" }],
		});
		expect(ids).toEqual(["Q166562", "Q1079"]);

		const hits = parseWikidataPersonEntities(
			{
				entities: {
					Q166562: {
						labels: { en: { value: "Ornella Muti" } },
						descriptions: { en: { value: "Italian actress (born 1955)" } },
						claims: {
							P4985: [{ mainsnak: { datavalue: { value: "27163" } } }],
						},
					},
					Q1079: {
						labels: { en: { value: "Breaking Bad" } },
						descriptions: { en: { value: "TV series" } },
						claims: {},
					},
				},
			},
			ids,
		);
		expect(hits).toEqual([
			{
				id: "tmdb:27163",
				tmdbId: 27_163,
				name: "Ornella Muti",
				photo: null,
				knownFor: "Italian actress (born 1955)",
			},
		]);
	});
});
