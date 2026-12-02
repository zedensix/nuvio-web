<script lang="ts">
	import UsersIcon from "@lucide/svelte/icons/users";
	import { Button } from "#lib/components/ui/button/index.js";
	import * as Field from "#lib/components/ui/field/index.js";
	import { Input } from "#lib/components/ui/input/index.js";
	import { pageTitle } from "#lib/core/title.svelte.js";
	import { m } from "#lib/i18n/index.js";
	import { VIEWER_NAME_MAX, viewerName } from "#lib/party/party-schema.js";
	import { PartySync } from "#lib/party/party-sync.svelte.js";
	import VideoPlayer from "#lib/player/components/video-player.svelte";
	import { browser } from "$app/env";
	import { resolve } from "$app/paths";

	let { data } = $props();

	const NAME_KEY = "nuvio:party-name";

	function savedName(): string {
		if (!browser) {
			return "";
		}
		try {
			return localStorage.getItem(NAME_KEY) ?? "";
		} catch {
			return "";
		}
	}

	let name = $state(savedName());
	let joined = $state(false);
	let ended = $state(false);
	let videoElement = $state<HTMLVideoElement | null>(null);

	const party = new PartySync({
		token: () => (joined ? data.token : null),
		host: false,
		name: () => name,
		video: () => videoElement,
		onEnded: () => (ended = true),
	});
	const snapshot = $derived(party.snapshot ?? data.snapshot);
	const title = $derived(snapshot?.title ?? null);
	const backdrop = $derived(title?.background ?? title?.poster ?? null);
	const guests = $derived(
		(party.snapshot?.viewers ?? []).filter((viewer) => !viewer.host).length,
	);
	const gone = $derived(ended || data.snapshot === null);

	$effect(() => {
		pageTitle.set(
			title ? m.party_page_title({ title: title.heading }) : m.party_title(),
		);
	});

	function join(event: SubmitEvent) {
		event.preventDefault();
		const picked = viewerName(name);
		if (!picked) {
			return;
		}
		name = picked;
		try {
			localStorage.setItem(NAME_KEY, picked);
		} catch {
			// remembered for next time only when storage allows it
		}
		joined = true;
	}

	const videoSrc = $derived(
		`${resolve("/api/party/[token]/video", { token: data.token })}?source=${party.snapshot?.source ?? 0}`,
	);
</script>

<div class="dark fixed inset-0 flex items-center justify-center bg-black text-white">
  {#if !(joined && party.snapshot && !gone) && backdrop}
    <img
      src={backdrop}
      alt=""
      class="pointer-events-none absolute inset-0 size-full scale-105 object-cover opacity-25 blur-[2px]"
    />
  {/if}

  {#if gone}
    <div class="relative z-10 flex flex-col items-center gap-2 px-6 text-center">
      <h1 class="text-lg font-semibold">{m.party_gone_title()}</h1>
      <p class="max-w-sm text-sm text-white/70">{m.party_gone_body()}</p>
    </div>
  {:else if party.full}
    <div class="relative z-10 flex flex-col items-center gap-2 px-6 text-center">
      <h1 class="text-lg font-semibold">{m.party_full_title()}</h1>
      <p class="max-w-sm text-sm text-white/70">{m.party_full_body()}</p>
    </div>
  {:else if joined && party.snapshot && title}
    <h1 class="sr-only">{title.heading}</h1>
    {#key party.snapshot.source}
      <VideoPlayer
        src={videoSrc}
        fill
        title={title.heading}
        subheading={title.subheading}
        poster={title.background ?? title.poster}
        posterImage={title.poster}
        logo={title.logo}
        startTime={party.position()}
        subtitles={party.snapshot.subtitles}
        onVideo={(element) => (videoElement = element)}
      />
    {/key}
    <p
      class="pointer-events-none absolute top-4 right-4 z-40 flex items-center gap-1.5 rounded-full bg-black/60 px-3 py-1.5 text-xs font-medium ring-1 ring-white/15 backdrop-blur-md"
    >
      <UsersIcon class="size-3.5" />
      {m.party_watching({ count: guests })}
      {#if !party.canControl}
        · {m.party_host_controls()}
      {/if}
    </p>
  {:else}
    <form
      class="relative z-10 flex w-full flex-col gap-5 px-6"
      onsubmit={join}
    >
      <div class="flex flex-col items-center gap-2 text-center">
        {#if title?.logo}
          <img src={title.logo} alt="" class="max-h-20 max-w-full object-contain" />
        {/if}
        <p class="text-sm text-white/70">{m.party_invited()}</p>
        <h1 class="text-2xl font-semibold">{title?.heading ?? m.party_title()}</h1>
        {#if title?.subheading}
          <p class="text-sm text-white/70">{title.subheading}</p>
        {/if}
      </div>
      <Field.Field>
        <Field.FieldLabel for="party-name">{m.party_your_name()}</Field.FieldLabel>
        <Input
          id="party-name"
          bind:value={name}
          autocomplete="nickname"
          maxlength={VIEWER_NAME_MAX}
          required
        />
      </Field.Field>
      <Button type="submit" disabled={joined || !viewerName(name)}>
        <UsersIcon data-icon="inline-start" />{m.party_join()}
      </Button>
    </form>
  {/if}
</div>

<style>
  :global(html:has(.nuvio-player)) {
    overflow: hidden;
  }
</style>
