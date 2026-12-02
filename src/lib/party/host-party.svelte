<script lang="ts">
	import { untrack } from "svelte";
	import { toast } from "svelte-sonner";
	import { httpUrlOrNull } from "#lib/core/url.js";
	import { m } from "#lib/i18n/index.js";
	import type { SubtitleTrack } from "#lib/player/types.js";
	import { replaceState } from "$app/navigation";
	import { page } from "$app/state";
	import {
		changePartySource,
		endParty,
		setPartyGuestsControl,
		startParty,
	} from "./party.remote.ts";
	import PartyPanel from "./party-panel.svelte";
	import type { PartySource } from "./party-schema.ts";
	import { PartySync } from "./party-sync.svelte.ts";
	import { isHlsUrl } from "./types.ts";

	let {
		open = $bindable(false),
		running = $bindable(false),
		video,
		videoId,
		stream,
		offline,
		title,
		subtitles,
		startTime,
	}: {
		open?: boolean;
		/** Out: a party is running on this player. */
		running?: boolean;
		video: HTMLVideoElement | null;
		videoId: string;
		/** What plays in the player, or null while nothing plays from a source. */
		stream: {
			url: string | null;
			requestHeaders?: Record<string, string>;
		} | null;
		/** A finished download is playing, which no guest can reach. */
		offline: boolean;
		title: {
			heading: string;
			subheading: string | null;
			poster?: string | null;
			background?: string | null;
			logo?: string | null;
		};
		subtitles: SubtitleTrack[];
		/** Where the player starts a new video: the party restarts there too. */
		startTime: number;
	} = $props();

	// In the URL, so a reload stays the host of the same party.
	let token = $state<string | null>(
		untrack(() => page.url.searchParams.get("party")),
	);
	let busy = $state(false);

	const party = new PartySync({
		token: () => token,
		host: true,
		video: () => video,
		onEnded: () => {
			token = null;
			toast.info(m.party_ended());
		},
	});

	$effect(() => {
		running = token !== null;
	});

	$effect(() => {
		void videoId;
		const url = new URL(location.href);
		if (token) {
			url.searchParams.set("party", token);
		} else {
			url.searchParams.delete("party");
		}
		if (url.href === location.href) {
			return;
		}
		try {
			replaceState(url, page.state);
		} catch {
			// router not up yet : the next change writes it
		}
	});

	const unavailable = $derived(
		offline
			? m.party_unavailable_download()
			: !stream?.url
				? m.party_unavailable_source()
				: isHlsUrl(stream.url)
					? m.party_error_hls()
					: null,
	);

	function source(position: number, playing: boolean): PartySource | null {
		if (unavailable || !stream?.url) {
			return null;
		}
		return {
			url: stream.url,
			headers: $state.snapshot(stream.requestHeaders),
			title: {
				heading: title.heading,
				subheading: title.subheading,
				poster: httpUrlOrNull(title.poster),
				background: httpUrlOrNull(title.background),
				logo: httpUrlOrNull(title.logo),
			},
			subtitles: $state
				.snapshot(subtitles)
				.filter((track) => httpUrlOrNull(track.url))
				.slice(0, 300),
			position,
			playing,
		};
	}

	// The video and source the party is on, to tell when the host moves on.
	let partyOn: string | null = null;
	const playing = $derived(stream?.url ? `${videoId}\n${stream.url}` : null);

	async function start() {
		const initial = source(
			video?.currentTime ?? startTime,
			!(video?.paused ?? true),
		);
		if (!initial) {
			return;
		}
		busy = true;
		try {
			token = (await startParty(initial)).token;
			partyOn = playing;
		} catch {
			toast.error(m.party_start_failed());
		} finally {
			busy = false;
		}
	}

	$effect(() => {
		const current = playing;
		const active = token;
		if (!(active && current) || current === partyOn) {
			return;
		}
		// A reload: the party is already on this video.
		if (partyOn === null) {
			partyOn = current;
			return;
		}
		partyOn = current;
		untrack(() => {
			const next = source(startTime, true);
			if (!next) {
				toast.error(unavailable ?? m.party_update_failed());
				return;
			}
			changePartySource({ token: active, source: next }).catch(() =>
				toast.error(m.party_update_failed()),
			);
		});
	});

	async function end() {
		const ending = token;
		token = null;
		partyOn = null;
		open = false;
		if (ending) {
			await endParty({ token: ending }).catch(() => undefined);
		}
	}

	async function setGuestsControl(allowed: boolean) {
		if (!token) {
			return;
		}
		busy = true;
		try {
			await setPartyGuestsControl({ token, allowed });
		} catch {
			toast.error(m.party_update_failed());
		} finally {
			busy = false;
		}
	}
</script>

<PartyPanel
  bind:open
  {token}
  snapshot={party.snapshot}
  unavailable={token ? null : unavailable}
  {busy}
  onStart={start}
  onEnd={end}
  onGuestsControl={setGuestsControl}
/>
