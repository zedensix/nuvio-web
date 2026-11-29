import { execFileSync } from "node:child_process";
import process from "node:process";

const DEVICE_NAME = "Nuvio e2e";

interface SimctlList {
	devicetypes: { name: string; identifier: string }[];
	runtimes: {
		identifier: string;
		platform: string;
		version: string;
		isAvailable: boolean;
	}[];
	devices: Record<string, { name: string; udid: string; state: string }[]>;
}

function simctl(...args: string[]): string {
	return execFileSync("xcrun", ["simctl", ...args], {
		encoding: "utf8",
		stdio: "pipe",
	});
}

function newest<Item>(
	items: Item[],
	version: (item: Item) => string,
): Item | undefined {
	return items.toSorted((left, right) =>
		version(right).localeCompare(version(left), undefined, { numeric: true }),
	)[0];
}

function state(udid: string): string | undefined {
	const list = JSON.parse(simctl("list", "-j", "devices")) as SimctlList;
	return Object.values(list.devices)
		.flat()
		.find((device) => device.udid === udid)?.state;
}

// Every run starts from a wiped iPhone: no home-screen icon left by the last
// run, no stale service worker, no cookies. The device is ours alone, by name.
export default function freshSimulator(): void {
	const list = JSON.parse(simctl("list", "-j")) as SimctlList;
	let udid = Object.values(list.devices)
		.flat()
		.find((device) => device.name === DEVICE_NAME)?.udid;
	if (!udid) {
		const runtime = newest(
			list.runtimes.filter(
				(item) => item.platform === "iOS" && item.isAvailable,
			),
			(item) => item.version,
		);
		const deviceType = newest(
			list.devicetypes.filter((item) => /^iPhone \d+ Pro$/.test(item.name)),
			(item) => item.name,
		);
		if (!(runtime && deviceType)) {
			throw new Error(
				"No iOS simulator runtime or iPhone Pro device type: install one in Xcode",
			);
		}
		udid = simctl(
			"create",
			DEVICE_NAME,
			deviceType.identifier,
			runtime.identifier,
		).trim();
	}

	// Something (CoreSimulator, Xcode's device UI) can hold or re-boot the device
	// for a beat after a shutdown: keep shutting it down until the erase goes through.
	for (let attempt = 1; ; attempt++) {
		try {
			if (state(udid) !== "Shutdown") {
				simctl("shutdown", udid);
			}
			simctl("erase", udid);
			break;
		} catch (error) {
			if (attempt === 30) {
				throw error;
			}
			execFileSync("sleep", ["1"]);
		}
	}
	simctl("boot", udid);
	simctl("bootstatus", udid, "-b");
	process.env.NUVIO_IOS_UDID = udid;
}
