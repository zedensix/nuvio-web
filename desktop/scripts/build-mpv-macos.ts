import { createHash } from "node:crypto";
import {
	cpSync,
	existsSync,
	mkdirSync,
	readdirSync,
	readFileSync,
	rmSync,
} from "node:fs";
import { join } from "node:path";
import process from "node:process";
import { ARCHIVES } from "./mpvkit-archives.ts";

// Builds native/build/libnuvio-mpv.dylib on macOS: the in-window mpv view
// (native/macos/nuvio_mpv.m) linked statically against MPVKit's GPL build of
// libmpv and its dependencies (mpvkit-archives.ts).

const FRAMEWORKS = [
	"AppKit",
	"AudioToolbox",
	"AudioUnit",
	"AVFoundation",
	"Cocoa",
	"CoreAudio",
	"CoreFoundation",
	"CoreMedia",
	"CoreVideo",
	"Foundation",
	"IOKit",
	"IOSurface",
	"Metal",
	"OpenGL",
	"QuartzCore",
	"Security",
	"SystemConfiguration",
	"VideoToolbox",
];
const LIBRARIES = ["bz2", "c++", "expat", "iconv", "m", "resolv", "xml2", "z"];

const desktop = join(import.meta.dir, "..");
const cache = join(desktop, ".cache", "mpvkit");
const output = join(desktop, "native", "build", "libnuvio-mpv.dylib");

function run(command: string[]) {
	const result = Bun.spawnSync(command, {
		stdout: "inherit",
		stderr: "inherit",
	});
	if (result.exitCode !== 0) {
		throw new Error(`${command[0]} exited with ${result.exitCode}`);
	}
}

/** The archive's macOS slice: its static library and headers. */
async function macosSlice(archive: (typeof ARCHIVES)[number]) {
	const zip = join(cache, `${archive.name}.zip`);
	if (!existsSync(zip)) {
		const response = await fetch(archive.url);
		if (!response.ok) {
			throw new Error(`${archive.name}: download failed (${response.status})`);
		}
		await Bun.write(zip, response);
	}
	const digest = createHash("sha256").update(readFileSync(zip)).digest("hex");
	if (digest !== archive.sha256) {
		rmSync(zip);
		throw new Error(`${archive.name}: digest mismatch (${digest})`);
	}
	const dir = join(cache, archive.name);
	if (!existsSync(dir)) {
		mkdirSync(dir, { recursive: true });
		// Only the macOS slice: the archives hold every Apple platform, about
		// 1.4 GB unpacked, which runs a CI runner out of disk.
		run(["unzip", "-q", "-o", zip, "*/macos-*", "-d", dir]);
	}
	const xcframework = readdirSync(dir).find((name) =>
		name.endsWith(".xcframework"),
	);
	if (!xcframework) {
		throw new Error(`${archive.name}: no xcframework`);
	}
	const sliceName = readdirSync(join(dir, xcframework)).find((name) =>
		name.startsWith("macos-"),
	);
	if (!sliceName) {
		throw new Error(`${archive.name}: no macOS slice`);
	}
	const slice = join(dir, xcframework, sliceName);
	const framework = readdirSync(slice).find((name) =>
		name.endsWith(".framework"),
	);
	if (framework) {
		const binary = join(
			slice,
			framework,
			framework.replace(/\.framework$/, ""),
		);
		return { library: binary, headers: join(slice, framework, "Headers") };
	}
	const library = readdirSync(slice).find((name) => name.endsWith(".a"));
	if (!library) {
		throw new Error(`${archive.name}: no library in its macOS slice`);
	}
	return { library: join(slice, library), headers: join(slice, "Headers") };
}

if (process.platform !== "darwin") {
	throw new Error("The in-window mpv is macOS only for now");
}
mkdirSync(cache, { recursive: true });
const slices: { library: string; headers: string }[] = [];
for (const archive of ARCHIVES) {
	// biome-ignore lint/performance/noAwaitInLoops: one download at a time keeps the log readable
	slices.push(await macosSlice(archive));
}
// libmpv's headers expect to be included as <mpv/...>.
const include = join(cache, "include");
const mpvHeaders = slices[0].headers;
rmSync(include, { recursive: true, force: true });
mkdirSync(join(include, "mpv"), { recursive: true });
cpSync(
	existsSync(join(mpvHeaders, "mpv")) ? join(mpvHeaders, "mpv") : mpvHeaders,
	join(include, "mpv"),
	{ recursive: true },
);

// libmpv carries a Swift object: link the toolchain's Swift compatibility
// shims, and load the Swift runtime the OS ships.
const swiftc = Bun.spawnSync(["xcrun", "--find", "swiftc"])
	.stdout.toString()
	.trim();
const swiftLibraries = join(swiftc, "..", "..", "lib", "swift", "macosx");

mkdirSync(join(desktop, "native", "build"), { recursive: true });
const arch =
	(process.env.TAURI_ENV_ARCH ?? process.arch) === "aarch64" ||
	process.arch === "arm64"
		? "arm64"
		: "x86_64";
run([
	"clang",
	"-dynamiclib",
	"-fobjc-arc",
	"-DGL_SILENCE_DEPRECATION",
	"-O2",
	"-arch",
	arch,
	"-mmacosx-version-min=14.0",
	"-I",
	include,
	join(desktop, "native", "macos", "nuvio_mpv.m"),
	...slices.map((slice) => slice.library),
	...FRAMEWORKS.flatMap((name) => ["-framework", name]),
	...LIBRARIES.map((name) => `-l${name}`),
	`-L${swiftLibraries}`,
	"-L/usr/lib/swift",
	"-Wl,-rpath,/usr/lib/swift",
	"-Wl,-dead_strip",
	"-install_name",
	"@rpath/libnuvio-mpv.dylib",
	"-o",
	output,
]);
process.stdout.write(`built ${output}\n`);
