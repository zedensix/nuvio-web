import { expect, test } from "@playwright/test";
import { dragDown, withInstalledApp } from "./installed-app.ts";

test("pulling down in the installed app reloads the page data", async () => {
	await withInstalledApp("/library", async (driver) => {
		expect(
			await driver.execute(
				() => matchMedia("(display-mode: standalone)").matches,
			),
			"opened from the home screen, the app runs standalone",
		).toBe(true);

		await driver.execute(() => {
			const seen = { indicator: false };
			Object.assign(window, { pullToRefresh: seen });
			new MutationObserver(() => {
				seen.indicator ||= Boolean(
					document.querySelector('[data-testid="pull-to-refresh"]'),
				);
			}).observe(document.body, { childList: true, subtree: true });
			performance.clearResourceTimings();
		});

		await dragDown(driver, 250, 400);

		await expect
			.poll(() =>
				driver.execute(() =>
					performance
						.getEntriesByType("resource")
						.some((entry) => entry.name.includes("__data.json")),
				),
			)
			.toBe(true);
		expect(
			await driver.execute(
				() =>
					(window as unknown as { pullToRefresh: { indicator: boolean } })
						.pullToRefresh.indicator,
			),
			"the spinner showed while pulling",
		).toBe(true);
	});
});
