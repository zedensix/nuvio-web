import { createHash } from "node:crypto";
import {
	copyFileSync,
	existsSync,
	mkdirSync,
	readFileSync,
	rmSync,
} from "node:fs";
import { join } from "node:path";
import process from "node:process";

// Compiles the SvelteKit server the app runs (Tauri's sidecar), fetches the mpv
// it falls back to for what the web view can't decode, and builds the macOS
// in-window mpv library. Tauri runs it with the target in TAURI_ENV_*.

const desktop = join(import.meta.dir, "..");
const root = join(desktop, "..");

const buildServer = () =>
	Bun.spawnSync(["bun", "run", "build"], {
		cwd: root,
		stdout: "inherit",
		stderr: "inherit",
	});
let build = buildServer();
// adapter-bun's Bun.build now and then can't resolve the `adapter-bun.js` it
// has just written (seen on Windows and Linux runners); a second run passes.
if (build.exitCode !== 0) {
	build = buildServer();
}
if (build.exitCode !== 0) {
	throw new Error(`bun run build exited with ${build.exitCode}`);
}
const { TAURI_ENV_PLATFORM, TAURI_ENV_ARCH, TAURI_ENV_TARGET_TRIPLE } =
	process.env;
if (!(TAURI_ENV_PLATFORM && TAURI_ENV_ARCH && TAURI_ENV_TARGET_TRIPLE)) {
	throw new Error("Run through `tauri dev` or `tauri build`");
}
const windows = TAURI_ENV_PLATFORM === "windows";
// Tauri finds a sidecar by its target triple and installs it next to the app.
const binaries = join(desktop, "src-tauri", "binaries");
mkdirSync(binaries, { recursive: true });
copyFileSync(
	join(root, "build", windows ? "server.exe" : "server"),
	join(
		binaries,
		`nuvio-web-server-${TAURI_ENV_TARGET_TRIPLE}${windows ? ".exe" : ""}`,
	),
);
// The splash's logo.
copyFileSync(
	join(root, "static", "logo.webp"),
	join(desktop, "splash", "logo.webp"),
);

// mpv's own release builds, checked against the digest pinned here. Linux has
// none: the app uses the system's mpv there.
const MPV_RELEASE =
	"https://github.com/mpv-player/mpv/releases/download/v0.41.0";
const MPV_BUILDS: Record<string, { asset: string; sha256: string }> = {
	"darwin-aarch64": {
		asset: "mpv-v0.41.0-macos-14-arm.zip",
		sha256: "5c96f9b21355fc0a11d2e2161ad65f33031070e9fb3f6bd9865fb459b94587e6",
	},
	"darwin-x86_64": {
		asset: "mpv-v0.41.0-macos-15-intel.zip",
		sha256: "41003617ab4f7784394b5ddea7ce51b3e0838e8cfc8166ad1a378b2eda3b583c",
	},
	"windows-x86_64": {
		asset: "mpv-v0.41.0-x86_64-w64-mingw32.zip",
		sha256: "a49811c0752c108b8260636f9c6f6fcb97406641c98b30f1e7b500dfb20177de",
	},
};

function run(command: string[], cwd?: string) {
	const result = Bun.spawnSync(command, {
		cwd,
		stdout: "inherit",
		stderr: "inherit",
	});
	if (result.exitCode !== 0) {
		throw new Error(`${command.join(" ")} exited with ${result.exitCode}`);
	}
}

/** A zip into `dir`: `tar` reads zips on Windows, `unzip` everywhere else. */
function unzip(file: string, dir: string) {
	mkdirSync(dir, { recursive: true });
	run(
		windows
			? ["tar", "-xf", file, "-C", dir]
			: ["unzip", "-q", "-o", file, "-d", dir],
	);
}

const mpvBuild = MPV_BUILDS[`${TAURI_ENV_PLATFORM}-${TAURI_ENV_ARCH}`];
const mpvDir = join(desktop, "mpv");
rmSync(mpvDir, { recursive: true, force: true });
if (mpvBuild) {
	const cache = join(desktop, ".cache");
	const archive = join(cache, mpvBuild.asset);
	mkdirSync(cache, { recursive: true });
	if (!existsSync(archive)) {
		const response = await fetch(`${MPV_RELEASE}/${mpvBuild.asset}`);
		if (!response.ok) {
			throw new Error(`mpv download failed: ${response.status}`);
		}
		await Bun.write(archive, response);
	}
	const digest = createHash("sha256")
		.update(readFileSync(archive))
		.digest("hex");
	if (digest !== mpvBuild.sha256) {
		rmSync(archive);
		throw new Error(`mpv archive digest mismatch: ${digest}`);
	}
	// The release zips hold one more archive: a tarred mpv.app, or a zip.
	const outer = join(cache, "outer");
	rmSync(outer, { recursive: true, force: true });
	unzip(archive, outer);
	const inner = new Bun.Glob("*.{tar.gz,zip}").scanSync(outer).next().value;
	if (!inner) {
		throw new Error("mpv archive holds no inner archive");
	}
	if (inner.endsWith(".tar.gz")) {
		mkdirSync(mpvDir, { recursive: true });
		run(["tar", "-xzf", join(outer, inner), "-C", mpvDir]);
	} else {
		unzip(join(outer, inner), mpvDir);
	}
	rmSync(outer, { recursive: true, force: true });
}

if (TAURI_ENV_PLATFORM === "darwin") {
	run(["bun", join(desktop, "scripts", "build-mpv-macos.ts")]);
}
