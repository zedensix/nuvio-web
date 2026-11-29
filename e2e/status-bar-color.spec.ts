import { expect, test } from "@playwright/test";
import { signIn } from "./auth.ts";
import { collectRuntimeErrors } from "./errors.ts";

// The e2e profile is stored dark: a light phone must still get a dark status bar.
test.use({ colorScheme: "light" });

test("the status bar takes the app's dark background on a light phone", async ({
	page,
	context,
}) => {
	const errors = collectRuntimeErrors(page);
	await signIn(context);
	await page.goto("/");
	const amoled = await page.evaluate(
		() => document.documentElement.dataset.amoled === "true",
	);
	await expect(page.locator('meta[name="theme-color"]')).toHaveAttribute(
		"content",
		amoled ? "#000000" : "#0a0a0a",
	);
	expect(errors).toEqual([]);
});
