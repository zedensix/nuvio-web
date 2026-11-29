import { expect, test } from "@playwright/test";
import { signIn } from "./auth.ts";
import { collectRuntimeErrors } from "./errors.ts";

test.use({ viewport: { width: 390, height: 844 }, hasTouch: true });

test.beforeEach(async ({ context }) => {
	await signIn(context);
	// Playwright can't launch an installed PWA: answer the standalone query as one.
	await context.addInitScript(() => {
		const original = window.matchMedia.bind(window);
		window.matchMedia = (query: string) =>
			query.includes("display-mode: standalone")
				? ({
						matches: true,
						media: query,
						onchange: null,
						addEventListener() {},
						removeEventListener() {},
						addListener() {},
						removeListener() {},
						dispatchEvent: () => false,
					} as MediaQueryList)
				: original(query);
	});
});

test("pulling down at the top of the installed app reloads the page data", async ({
	page,
}) => {
	const errors = collectRuntimeErrors(page);

	await page.goto("/library");
	await page.waitForLoadState("networkidle", { timeout: 8000 }).catch(() => {});

	const client = await page.context().newCDPSession(page);
	const touch = (type: string, y: number) =>
		client.send("Input.dispatchTouchEvent", {
			type,
			touchPoints: type === "touchEnd" ? [] : [{ x: 195, y }],
		});

	const reload = page.waitForRequest((request) =>
		request.url().includes("__data.json"),
	);
	await touch("touchStart", 200);
	for (let y = 220; y <= 420; y += 20) {
		await touch("touchMove", y);
	}
	await expect(page.getByTestId("pull-to-refresh")).toBeVisible();
	await touch("touchEnd", 420);

	await reload;
	await expect(page.getByTestId("pull-to-refresh")).toBeHidden();

	await page.waitForTimeout(500);
	expect(errors, "runtime errors").toEqual([]);
});
