<script lang="ts">
	import RefreshCwIcon from "@lucide/svelte/icons/refresh-cw";
	import { MediaQuery } from "svelte/reactivity";
	import { sync } from "#lib/sync/store.svelte.js";
	import { cn } from "#lib/utils.js";
	import { invalidateAll } from "$app/navigation";

	const THRESHOLD = 72;
	const MAX_PULL = 110;
	// A refresh that comes back instantly still shows it ran.
	const MIN_SPIN_MS = 600;
	const RING = 2 * Math.PI * 16;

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
		const next =
			window.scrollY > 0 ? 0 : Math.min(Math.max(deltaY, 0) / 2, MAX_PULL);
		if (pull < THRESHOLD && next >= THRESHOLD) {
			navigator.vibrate?.(10);
		}
		pull = next;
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
		await Promise.allSettled([
			invalidateAll(),
			sync.sync(),
			new Promise((done) => setTimeout(done, MIN_SPIN_MS)),
		]);
		refreshing = false;
		pull = 0;
	}
</script>

<svelte:window {ontouchstart} {ontouchmove} {ontouchend} ontouchcancel={ontouchend} />

{#if pull > 0 || refreshing}
  <!-- Slides down from above the top edge with the finger; the ring fills to
       the release point, then spins while the page reloads. -->
  <div
    aria-hidden="true"
    data-testid="pull-to-refresh"
    data-refreshing={refreshing}
    class={cn(
      "pointer-events-none fixed top-[env(safe-area-inset-top)] left-1/2 z-50 flex size-11 items-center justify-center rounded-full bg-card text-foreground shadow-lg ring-1 ring-border",
      !tracking && "transition-transform duration-200",
    )}
    style:transform="translate(-50%, calc({pull}px - 100%))"
  >
    <svg viewBox="0 0 40 40" class={cn("absolute inset-0 size-full -rotate-90", refreshing && "animate-spin")}>
      <circle
        cx="20"
        cy="20"
        r="16"
        fill="none"
        stroke="currentColor"
        stroke-width="3"
        stroke-linecap="round"
        class="text-primary"
        stroke-dasharray={RING}
        stroke-dashoffset={refreshing ? RING * 0.7 : RING * (1 - Math.min(pull / THRESHOLD, 1))}
      />
    </svg>
    <RefreshCwIcon
      class={cn("size-4", pull >= THRESHOLD ? "text-primary" : "text-muted-foreground")}
      style={`transform: rotate(${pull * 3}deg)`}
    />
  </div>
{/if}
