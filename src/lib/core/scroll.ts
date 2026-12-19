import { tick } from "svelte";

/** Read the current window scroll offset, returning 0 outside the browser. */
export function captureScrollY(): number {
	return typeof window !== "undefined" ? window.scrollY : 0;
}

/**
 * Restore the window scroll offset once Svelte flushes DOM updates, overriding
 * global smooth-scroll so Back navigation lands immediately on the saved row.
 */
export function restoreScrollY(y: number): void {
	if (typeof window === "undefined" || y <= 0) {
		return;
	}
	void tick().then(() => {
		requestAnimationFrame(() => {
			window.scrollTo({ top: y, behavior: "instant" });
		});
	});
}
