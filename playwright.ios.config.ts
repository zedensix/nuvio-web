import { defineConfig } from "@playwright/test";
import base from "./playwright.config.ts";

// The installed app on an iOS simulator, through Appium: macOS with Xcode only,
// so never in CI. `bun run test:ios`.
export default defineConfig({
	...base,
	testDir: "e2e/ios",
	testMatch: /\.ios\.ts$/,
	globalSetup: "./e2e/ios/simulator.ts",
	timeout: 20 * 60_000,
	retries: 0,
	projects: [{ name: "ios" }],
	webServer: [
		...[base.webServer ?? []].flat(),
		{
			command: "appium --address 127.0.0.1 --port 4723",
			url: "http://127.0.0.1:4723/status",
			reuseExistingServer: true,
			timeout: 60_000,
		},
	],
});
