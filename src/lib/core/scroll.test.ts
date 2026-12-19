import { afterEach, describe, expect, it, vi } from "vitest";
import { captureScrollY, restoreScrollY } from "./scroll.js";

describe("scroll helpers", () => {
	afterEach(() => {
		vi.unstubAllGlobals();
	});

	it("captures window.scrollY in browser environment", () => {
		vi.stubGlobal("window", { scrollY: 420 });
		expect(captureScrollY()).toBe(420);
	});

	it("restores scroll position with instant behavior on next animation frame", async () => {
		const scrollTo = vi.fn();
		vi.stubGlobal("window", { scrollY: 0, scrollTo });
		vi.stubGlobal("requestAnimationFrame", (cb: FrameRequestCallback) => {
			cb(0);
			return 1;
		});

		restoreScrollY(640);
		await new Promise((resolve) => setTimeout(resolve, 0));

		expect(scrollTo).toHaveBeenCalledWith({ top: 640, behavior: "instant" });
	});

	it("no-ops when y <= 0", async () => {
		const scrollTo = vi.fn();
		vi.stubGlobal("window", { scrollY: 0, scrollTo });

		restoreScrollY(0);
		await new Promise((resolve) => setTimeout(resolve, 0));

		expect(scrollTo).not.toHaveBeenCalled();
	});
});
