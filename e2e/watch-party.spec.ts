import { readFile } from "node:fs/promises";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { networkInterfaces } from "node:os";
import AxeBuilder from "@axe-core/playwright";
import { expect, type Page, test } from "@playwright/test";
import { signIn } from "./auth.ts";
import { collectRuntimeErrors } from "./errors.ts";

const VIDEO_ID = "tt0903747:1:2";

// The host's "debrid link": plain http on this machine's LAN address, which
// the app's container reaches (the SSRF guard lets a private range through)
// and relays to the guest. The host's browser loads it directly, so its
// context skips the CSP that keeps http media out (real links are https).
let server: Server;
let sample: Buffer;

function hostAddress(): string {
	const address = Object.values(networkInterfaces())
		.flat()
		.find((entry) => entry?.family === "IPv4" && !entry.internal);
	if (!address) {
		throw new Error("No network address for the app's container to reach");
	}
	return address.address;
}

test.beforeAll(async () => {
	sample = await readFile(
		new URL("../static/e2e/sample.webm", import.meta.url),
	);
	server = createServer((request, response) => {
		const size = sample.length;
		const [, first = "", last = ""] =
			/^bytes=(\d*)-(\d*)$/.exec(request.headers.range ?? "") ?? [];
		const headers = {
			"content-type": "video/webm",
			"accept-ranges": "bytes",
			"access-control-allow-origin": "*",
		};
		if (first === "" && last === "") {
			response.writeHead(200, { ...headers, "content-length": size });
			response.end(sample);
			return;
		}
		const start =
			first === "" ? Math.max(0, size - Number(last)) : Number(first);
		const end =
			first === "" || last === "" ? size - 1 : Math.min(Number(last), size - 1);
		response.writeHead(206, {
			...headers,
			"content-length": end - start + 1,
			"content-range": `bytes ${start}-${end}/${size}`,
		});
		response.end(sample.subarray(start, end + 1));
	});
	await new Promise<void>((resolve) => server.listen(0, "0.0.0.0", resolve));
});

test.afterAll(async () => {
	await new Promise((resolve) => server.close(resolve));
});

function time(page: Page): Promise<number> {
	return page.evaluate(() => document.querySelector("video")?.currentTime ?? 0);
}

function paused(page: Page): Promise<boolean> {
	return page.evaluate(() => document.querySelector("video")?.paused ?? true);
}

async function setVideo(page: Page, change: { time?: number; play?: boolean }) {
	await page.evaluate(async ({ time, play }) => {
		const video = document.querySelector("video") as HTMLVideoElement;
		if (time !== undefined) {
			video.currentTime = time;
		}
		if (play === true) {
			// The app may pause it straight back (a guest without leave), which
			// rejects play(): the caller asserts the outcome.
			await video.play().catch(() => {});
		} else if (play === false) {
			video.pause();
		}
	}, change);
}

async function axe(page: Page) {
	const { violations } = await new AxeBuilder({ page })
		.withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"])
		.analyze();
	expect(violations.map((violation) => violation.id)).toEqual([]);
}

test("watch party: a guest without an account joins, follows the host, and is told when it ends", async ({
	browser,
}) => {
	test.setTimeout(90_000);
	const { port } = server.address() as AddressInfo;
	const stream = `http://${hostAddress()}:${port}/sample.webm`;

	const hostContext = await browser.newContext({ bypassCSP: true });
	await signIn(hostContext);
	await hostContext.addInitScript(
		([videoId, url]) => {
			sessionStorage.setItem(
				"nuvio:selected-stream",
				JSON.stringify({
					videoId,
					url,
					externalUrl: null,
					notWebReady: false,
					label: "E2E party",
					addonName: "E2E",
					infoHash: null,
					audioRisky: false,
					videoRisky: false,
					videoCodec: null,
				}),
			);
		},
		[VIDEO_ID, stream],
	);
	const host = await hostContext.newPage();
	const hostErrors = collectRuntimeErrors(host);

	await host.goto(`/player/series/${encodeURIComponent(VIDEO_ID)}`);
	await expect(host.locator("video")).toHaveAttribute("src", stream, {
		timeout: 20_000,
	});
	// Loaded is enough: headless Chromium may hold back unmuted autoplay.
	await expect
		.poll(
			() =>
				host.evaluate(() => document.querySelector("video")?.readyState ?? 0),
			{
				timeout: 15_000,
			},
		)
		.toBeGreaterThan(0);
	await setVideo(host, { time: 1, play: false });

	await host.mouse.move(400, 300);
	await host.getByRole("button", { name: "Watch party" }).click();
	const panel = host.getByRole("dialog", { name: "Watch party" });
	await panel.getByRole("button", { name: "Start a watch party" }).click();
	const link = await panel.getByLabel("Party link").inputValue();
	expect(link).toMatch(/\/party\/[\w-]{24}$/);
	await expect(host).toHaveURL(/[?&]party=/);
	await axe(host);

	// The guest: no account, no session.
	const guestContext = await browser.newContext();
	const guest = await guestContext.newPage();
	const guestErrors = collectRuntimeErrors(guest);
	await guest.goto(new URL(link).pathname);
	await expect(guest.getByText("You're invited to watch")).toBeVisible();
	await axe(guest);
	await guest.getByLabel("Your name").fill("Ana");
	await guest.getByRole("button", { name: "Join" }).click();

	await expect(guest.locator("video")).toHaveAttribute(
		"src",
		/\/api\/party\/[\w-]+\/video/,
		{
			timeout: 15_000,
		},
	);
	await expect(panel.getByText("Ana")).toBeVisible();
	await expect(host.getByText("Ana joined the party")).toBeVisible();
	await expect(panel.getByText("1 watching")).toBeVisible();
	await expect(guest.getByText("the host controls playback")).toBeVisible();

	// Paused at 1s on the host: the guest lands there, paused.
	await expect.poll(() => time(guest), { timeout: 15_000 }).toBeCloseTo(1, 0);
	expect(await paused(guest)).toBe(true);

	// The host seeks: the guest follows.
	await setVideo(host, { time: 4 });
	await expect.poll(() => time(guest), { timeout: 10_000 }).toBeCloseTo(4, 0);

	// Without leave, a guest's play is undone.
	await setVideo(guest, { play: true });
	await expect.poll(() => paused(guest), { timeout: 5000 }).toBe(true);

	// With it, the guest's play reaches the host.
	await panel.getByRole("switch").click();
	await expect(guest.getByText("the host controls playback")).toBeHidden();
	await setVideo(guest, { play: true });
	await expect.poll(() => paused(host), { timeout: 10_000 }).toBe(false);

	await panel.getByRole("button", { name: "End party" }).click();
	await expect(guest.getByText("This watch party has ended")).toBeVisible({
		timeout: 10_000,
	});
	await expect(host).not.toHaveURL(/[?&]party=/);

	await guest.waitForTimeout(1000);
	// The host's stand-in stream is plain http: its CSP report is the only
	// error that isn't the app's.
	expect(
		hostErrors.filter((error) => !error.includes(stream)),
		"host runtime errors",
	).toEqual([]);
	expect(guestErrors, "guest runtime errors").toEqual([]);
	await guestContext.close();
	await hostContext.close();
});
