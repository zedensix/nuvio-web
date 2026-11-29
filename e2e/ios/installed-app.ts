import process from "node:process";
import { test } from "@playwright/test";
import { remote } from "webdriverio";
import { e2eSessionBody } from "../auth.ts";

export const ORIGIN = "http://localhost:3000";

// What hosts a home-screen web app's page, as Web Inspector reports it.
const WEB_APP_HOST = "com.apple.SafariViewService";

type Driver = WebdriverIO.Browser;

function session(capabilities: Record<string, unknown>): Promise<Driver> {
	const udid = process.env.NUVIO_IOS_UDID;
	if (!udid) {
		throw new Error("NUVIO_IOS_UDID is unset: run through `bun run test:ios`");
	}
	return remote({
		hostname: "127.0.0.1",
		port: 4723,
		logLevel: "warn",
		connectionRetryCount: 0,
		// The first session of a machine builds WebDriverAgent: minutes.
		connectionRetryTimeout: 15 * 60_000,
		capabilities: {
			platformName: "iOS",
			"appium:automationName": "XCUITest",
			"appium:udid": udid,
			"appium:wdaLaunchTimeout": 10 * 60_000,
			...capabilities,
		} as WebdriverIO.Capabilities,
	});
}

/** Runs `body`, then ends the session; a failure attaches what the screen showed. */
async function using(
	driver: Driver,
	body: (driver: Driver) => Promise<void>,
): Promise<void> {
	try {
		await body(driver);
	} catch (error) {
		try {
			await driver.switchContext("NATIVE_APP");
			await test.info().attach("screen.png", {
				body: Buffer.from(await driver.takeScreenshot(), "base64"),
				contentType: "image/png",
			});
		} catch {
			// The session may be gone with the app: keep the original error.
		}
		throw error;
	} finally {
		await driver.deleteSession();
	}
}

async function tap(driver: Driver, selector: string): Promise<void> {
	const element = driver.$(selector);
	await element.waitForExist({ timeout: 20_000 });
	await element.click();
}

// A Safari session (Appium readies Safari for it) adds the app from the share
// sheet and opens it from its new icon, the way a user installs it.
async function installFromSafari(): Promise<void> {
	const safari = await session({
		browserName: "Safari",
		// Safari's first launch on a wiped device outlasts the 5 s default.
		"appium:webviewConnectTimeout": 30_000,
	});
	await using(safari, async (driver) => {
		await driver.url(`${ORIGIN}/auth/sign-in`);
		await driver.switchContext("NATIVE_APP");
		await tap(driver, "~MoreMenuButton");
		await tap(driver, "~ShareButton");
		// The action list starts folded behind "View More" until the sheet has been expanded once.
		await tap(
			driver,
			'-ios predicate string:type == "XCUIElementTypeCell" AND label IN {"View More", "Add to Home Screen"}',
		);
		const add = driver.$(
			'-ios predicate string:type == "XCUIElementTypeCell" AND label == "Add to Home Screen"',
		);
		if (await add.isExisting()) {
			await add.click();
		}
		await tap(driver, "~AddToHomeScreenAddButton");
		// Adding drops you on the home screen page that holds the new icon.
		await tap(driver, "~Nuvio Web");
	});
}

/**
 * Installs the app, opens it from its icon (standalone), signs the test account
 * in at `path`, and runs `body` in the installed app's page. The installed app
 * gets a session of its own with no app under test: once it takes the
 * foreground iOS may kill Safari, and a Safari session dies with it.
 */
export async function withInstalledApp(
	path: string,
	body: (driver: Driver) => Promise<void>,
): Promise<void> {
	await installFromSafari();
	const installed = await session({
		// Naming the web app's host instead stalls its first page load until the session ends.
		"appium:additionalWebviewBundleIds": ["*"],
	});
	await using(installed, async (driver) => {
		await driver.waitUntil(
			async () => {
				const contexts = (await driver.execute("mobile: getContexts")) as {
					id: string;
					bundleId?: string;
					url?: string;
				}[];
				const webApp = contexts.find(
					(context) =>
						context.bundleId === WEB_APP_HOST &&
						context.url?.startsWith(ORIGIN),
				);
				if (webApp) {
					await driver.switchContext(webApp.id);
				}
				return Boolean(webApp);
			},
			{
				// A wiped device's first web app launch takes the best part of a minute.
				timeout: 120_000,
				interval: 2000,
				timeoutMsg: "The installed app's page never showed up in Web Inspector",
			},
		);

		const status = await driver.executeAsyncScript(
			`const [payload, done] = arguments;
			localStorage.setItem("nuvio:disclaimer-ack:v1", "1");
			fetch("/dev/e2e-session", {
				method: "POST",
				headers: { "content-type": "application/json" },
				body: JSON.stringify(payload),
			}).then((response) => done(response.status), () => done(0));`,
			[await e2eSessionBody()],
		);
		if (status !== 200) {
			throw new Error(
				`Could not start an e2e session in the installed app: ${status}`,
			);
		}
		await driver.url(`${ORIGIN}${path}`);
		await body(driver);
	});
}

/** Drags a finger down the screen from `fromY` by `distance` points, in the native app. */
export async function dragDown(
	driver: Driver,
	fromY: number,
	distance: number,
): Promise<void> {
	const context = await driver.getContext();
	await driver.switchContext("NATIVE_APP");
	const { width } = await driver.getWindowSize();
	await driver
		.action("pointer", { parameters: { pointerType: "touch" } })
		.move({ x: Math.round(width / 2), y: fromY })
		.down()
		.pause(100)
		.move({ x: Math.round(width / 2), y: fromY + distance, duration: 800 })
		.pause(200)
		.up()
		.perform();
	await driver.switchContext(
		typeof context === "string" ? context : context.id,
	);
}
