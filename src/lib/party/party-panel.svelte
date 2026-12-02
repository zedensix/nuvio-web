<script lang="ts">
	import CheckIcon from "@lucide/svelte/icons/check";
	import CopyIcon from "@lucide/svelte/icons/copy";
	import UsersIcon from "@lucide/svelte/icons/users";
	import { toast } from "svelte-sonner";
	import { Button } from "#lib/components/ui/button/index.js";
	import * as Dialog from "#lib/components/ui/dialog/index.js";
	import { Input } from "#lib/components/ui/input/index.js";
	import { Switch } from "#lib/components/ui/switch/index.js";
	import { m } from "#lib/i18n/index.js";
	import { resolve } from "$app/paths";
	import type { PartySnapshot } from "./types.ts";

	let {
		open = $bindable(false),
		token,
		snapshot,
		unavailable,
		busy,
		onStart,
		onEnd,
		onGuestsControl,
	}: {
		open?: boolean;
		token: string | null;
		snapshot: PartySnapshot | null;
		/** Why this source can't be shared, or null when it can. */
		unavailable: string | null;
		busy: boolean;
		onStart: () => void;
		onEnd: () => void;
		onGuestsControl: (allowed: boolean) => void;
	} = $props();

	const link = $derived(
		token
			? new URL(resolve("/party/[token]", { token }), location.origin).href
			: "",
	);
	const guests = $derived(
		(snapshot?.viewers ?? []).filter((viewer) => !viewer.host),
	);

	let copied = $state(false);
	async function copy() {
		try {
			await navigator.clipboard.writeText(link);
			copied = true;
			setTimeout(() => (copied = false), 2000);
		} catch {
			toast.error(m.watch_copy_failed());
		}
	}
</script>

<Dialog.Root bind:open>
  <Dialog.Content class="dark sm:max-w-md">
    <Dialog.Header>
      <Dialog.Title>{m.party_title()}</Dialog.Title>
      <Dialog.Description>{m.party_description()}</Dialog.Description>
    </Dialog.Header>

    {#if token}
      <div class="flex flex-col gap-4">
        <div class="flex gap-2">
          <Input
            readonly
            value={link}
            aria-label={m.party_link()}
            onfocus={(event) => event.currentTarget.select()}
          />
          <Button variant="secondary" onclick={copy}>
            {#if copied}
              <CheckIcon data-icon="inline-start" />{m.common_copied()}
            {:else}
              <CopyIcon data-icon="inline-start" />{m.common_copy_link()}
            {/if}
          </Button>
        </div>

        <label class="flex items-center justify-between gap-4 text-sm">
          <span>
            <span class="block font-medium">{m.party_guests_control()}</span>
            <span class="block text-muted-foreground"
              >{m.party_guests_control_body()}</span
            >
          </span>
          <Switch
            checked={snapshot?.guestsControl ?? false}
            disabled={busy}
            onCheckedChange={onGuestsControl}
          />
        </label>

        <div class="text-sm">
          <p class="flex items-center gap-1.5 font-medium">
            <UsersIcon class="size-4" />
            {m.party_watching({ count: guests.length })}
          </p>
          {#if guests.length > 0}
            <ul class="mt-2 flex flex-wrap gap-1.5">
              {#each guests as guest, index (`${guest.name}:${index}`)}
                <li class="rounded-full bg-muted px-2.5 py-0.5">{guest.name}</li>
              {/each}
            </ul>
          {:else}
            <p class="mt-1 text-muted-foreground">{m.party_nobody_yet()}</p>
          {/if}
        </div>

        <p class="text-xs text-muted-foreground">{m.party_relay_note()}</p>

        <Dialog.Footer>
          <Button variant="destructive" disabled={busy} onclick={onEnd}>
            {m.party_end()}
          </Button>
        </Dialog.Footer>
      </div>
    {:else}
      {#if unavailable}
        <p class="text-sm text-muted-foreground">{unavailable}</p>
      {:else}
        <p class="text-xs text-muted-foreground">{m.party_relay_note()}</p>
      {/if}
      <Dialog.Footer>
        <Button disabled={busy || unavailable !== null} onclick={onStart}>
          <UsersIcon data-icon="inline-start" />{m.party_start()}
        </Button>
      </Dialog.Footer>
    {/if}
  </Dialog.Content>
</Dialog.Root>
