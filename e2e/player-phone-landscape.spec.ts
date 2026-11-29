import { expect, type Page, test } from "@playwright/test";
import { collectRuntimeErrors } from "./errors.ts";
import { serveFixtures } from "./fixtures.ts";

// A phone on its side: coarse pointer, wider than 16:9.
test.use({
	viewport: { width: 844, height: 390 },
	isMobile: true,
	hasTouch: true,
});

test.beforeEach(async ({ context }) => {
	await serveFixtures(context);
	// Headless Chromium has no orientation to lock: record what the player asks for.
	await context.addInitScript(() => {
		const locks: string[] = [];
		Object.assign(window, { __locks: locks });
		Object.defineProperty(screen.orientation, "lock", {
			configurable: true,
			value: (orientation: string) => {
				locks.push(orientation);
				return Promise.resolve();
			},
		});
		Object.defineProperty(screen.orientation, "unlock", {
			configurable: true,
			value: () => locks.push("unlock"),
		});
	});
});

const locks = (page: Page) =>
	page.evaluate(() => (window as unknown as { __locks: string[] }).__locks);

function hold(page: Page, x: number, y: number) {
	return page.evaluate(
		([x, y]) =>
			window.dispatchEvent(
				new DeviceMotionEvent("devicemotion", {
					accelerationIncludingGravity: { x, y, z: 0 },
				}),
			),
		[x, y],
	);
}

test("a phone on its side gets the controls edge to edge, and turning it back turns the picture back", async ({
	page,
}) => {
	const errors = collectRuntimeErrors(page);
	await page.goto("/dev/player?src=/e2e/chapters.webm");
	const player = page.getByRole("region", { name: "Video player" });
	// The tap is the gesture fullscreen needs.
	await player.tap();
	await expect
		.poll(() => page.evaluate(() => Boolean(document.fullscreenElement)))
		.toBe(true);
	await expect.poll(() => locks(page)).toEqual(["landscape"]);

	const frames = await page
		.locator(".player-frame")
		.evaluateAll((elements) =>
			elements.map((element) => element.getBoundingClientRect().width),
		);
	expect(frames.length).toBeGreaterThan(0);
	for (const width of frames) {
		expect(width, "no 16:9 cap on a phone on its side").toBeGreaterThan(800);
	}

	await hold(page, 0, 9.8);
	expect(await locks(page), "still upright: fullscreen just turned it").toEqual(
		["landscape"],
	);
	await hold(page, 9.8, 0);
	await hold(page, 0, 9.8);
	expect(await locks(page)).toEqual(["landscape", "portrait"]);
	await hold(page, -9.8, 0);
	expect(await locks(page)).toEqual(["landscape", "portrait", "landscape"]);

	await page.evaluate(() => document.exitFullscreen());
	await expect.poll(() => locks(page)).toContain("unlock");
	expect(errors, "runtime errors").toEqual([]);
});
