<script lang="ts">
	import RefreshCwIcon from "@lucide/svelte/icons/refresh-cw";
	import { MediaQuery } from "svelte/reactivity";
	import { sync } from "#lib/sync/store.svelte.js";
	import { cn } from "#lib/utils.js";
	import { invalidateAll } from "$app/navigation";

	const THRESHOLD = 72;
	const MAX_PULL = 110;

	const installed = new MediaQuery("display-mode: standalone");

	let pull = $state(0);
	let refreshing = $state(false);
	let tracking = $state(false);
	let startX = 0;
	let startY = 0;
	let decided = false;

	function insideScrolledContainer(target: EventTarget | null) {
		for (
			let element = target instanceof Element ? target : null;
			element && element !== document.body;
			element = element.parentElement
		) {
			if (element.scrollTop > 0) {
				return true;
			}
		}
		return false;
	}

	function ontouchstart(event: TouchEvent) {
		tracking = false;
		if (
			!installed.current ||
			refreshing ||
			event.touches.length !== 1 ||
			window.scrollY > 0 ||
			(event.target instanceof Element &&
				event.target.closest('[role="dialog"], [data-vaul-drawer]')) ||
			insideScrolledContainer(event.target)
		) {
			return;
		}
		startX = event.touches[0].clientX;
		startY = event.touches[0].clientY;
		tracking = true;
		decided = false;
	}

	function ontouchmove(event: TouchEvent) {
		if (!tracking) {
			return;
		}
		const deltaX = event.touches[0].clientX - startX;
		const deltaY = event.touches[0].clientY - startY;
		if (!decided) {
			if (Math.abs(deltaX) < 8 && Math.abs(deltaY) < 8) {
				return;
			}
			decided = true;
			if (deltaY <= 0 || Math.abs(deltaX) > Math.abs(deltaY)) {
				tracking = false;
				return;
			}
		}
		pull = window.scrollY > 0 ? 0 : Math.min(Math.max(deltaY, 0) / 2, MAX_PULL);
	}

	async function ontouchend() {
		if (!tracking) {
			return;
		}
		tracking = false;
		if (pull < THRESHOLD) {
			pull = 0;
			return;
		}
		refreshing = true;
		pull = THRESHOLD;
		await Promise.allSettled([invalidateAll(), sync.sync()]);
		refreshing = false;
		pull = 0;
	}
</script>

<svelte:window {ontouchstart} {ontouchmove} {ontouchend} ontouchcancel={ontouchend} />

{#if pull > 0 || refreshing}
  <div
    aria-hidden="true"
    data-testid="pull-to-refresh"
    data-refreshing={refreshing}
    class={cn(
      "glass pointer-events-none fixed top-[calc(env(safe-area-inset-top)+0.5rem)] left-1/2 z-50 flex size-10 items-center justify-center rounded-full text-foreground",
      !tracking && "transition-transform duration-200",
    )}
    style:transform="translate(-50%, {pull}px)"
    style:opacity={Math.min(pull / THRESHOLD, 1)}
  >
    <RefreshCwIcon
      class={cn("size-5", refreshing && "animate-spin", pull >= THRESHOLD && "text-primary")}
      style={refreshing ? undefined : `transform: rotate(${pull * 3}deg)`}
    />
  </div>
{/if}
