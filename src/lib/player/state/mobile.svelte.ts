import { MediaQuery } from "svelte/reactivity";
import {
	type HeldOrientation,
	heldOrientation,
} from "#lib/player/orientation.js";

/** `screen.orientation.lock` isn't in the DOM lib yet (Chrome / Android only). */
type LockableOrientation = ScreenOrientation & {
	lock?: (orientation: HeldOrientation) => Promise<void>;
};

function orientation(): LockableOrientation | null {
	return typeof screen === "undefined" ? null : screen.orientation;
}

/**
 * The lock fullscreen takes: landscape, then, once the phone has been turned
 * sideways, whichever way it's held.
 */
function createOrientationLock() {
	let locked: HeldOrientation = "landscape";
	let turnedSideways = false;

	function lock(held: HeldOrientation) {
		locked = held;
		// Refused on desktop-class browsers and iOS : fullscreen still stands.
		orientation()
			?.lock?.(held)
			.catch(() => undefined);
	}

	function follow(event: DeviceMotionEvent) {
		const held = heldOrientation(event.accelerationIncludingGravity);
		if (held === "landscape") {
			turnedSideways = true;
		}
		// Fullscreen turns the picture sideways while the phone is still upright:
		// wait for the phone to follow before reading upright as "turn back".
		if (held && held !== locked && turnedSideways) {
			lock(held);
		}
	}

	return {
		start() {
			turnedSideways = false;
			lock("landscape");
			addEventListener("devicemotion", follow);
		},
		release() {
			removeEventListener("devicemotion", follow);
			try {
				orientation()?.unlock?.();
			} catch {
				// Nothing was locked.
			}
		},
	};
}

/**
 * The player's touch-device behaviour: a phone wants the video to own the
 * screen, sideways, the moment playback starts : not a pause-triggered info
 * sheet, not a tap anywhere pausing it.
 *
 * - `touch` : a coarse pointer, i.e. a phone / tablet.
 * - `enterImmersive` : fullscreen + landscape lock on the first `playing` of
 *   each source. The browser needs a user gesture for fullscreen; the tap that
 *   picked the stream usually still counts, and when it no longer does, the
 *   next tap on the player retries.
 * - `onFullscreenChange` : lock landscape on entering fullscreen (however it
 *   was entered), release it on leaving. In between, once the phone has been
 *   turned sideways, the lock follows how it's held: turning it back upright
 *   turns the picture back, even with the system's auto-rotate off.
 */
export function createMobilePlayback(deps: {
	fullscreenTarget: () => Element | null;
	minimized: () => boolean;
}) {
	const coarse = new MediaQuery("(pointer: coarse)", false);
	let attempted = false;
	let retryOnTap = false;
	const orientationLock = createOrientationLock();
	async function requestFullscreen() {
		const target = deps.fullscreenTarget();
		if (!target || document.fullscreenElement) {
			return true;
		}
		try {
			await target.requestFullscreen({ navigationUI: "hide" });
			return true;
		} catch {
			return false;
		}
	}

	async function enterImmersive() {
		if (!coarse.current || attempted || deps.minimized()) {
			return;
		}
		attempted = true;
		retryOnTap = !(await requestFullscreen());
	}

	/** A tap on the player : the user gesture a refused auto-fullscreen needs. */
	function onTap() {
		if (!retryOnTap) {
			return;
		}
		retryOnTap = false;
		void requestFullscreen();
	}

	function onFullscreenChange() {
		if (!(coarse.current && orientation())) {
			return;
		}
		if (document.fullscreenElement) {
			orientationLock.start();
		} else {
			orientationLock.release();
		}
	}

	function reset() {
		attempted = false;
		retryOnTap = false;
	}

	// Leaving the player (Back, navigation) mustn't strand the app fullscreen
	// and sideways.
	$effect(() => () => {
		if (!coarse.current) {
			return;
		}
		orientationLock.release();
		if (document.fullscreenElement) {
			void document.exitFullscreen().catch(() => undefined);
		}
	});

	return {
		get touch() {
			return coarse.current;
		},
		enterImmersive,
		onTap,
		onFullscreenChange,
		reset,
	};
}
