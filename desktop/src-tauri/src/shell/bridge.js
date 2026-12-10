// window.nuvioDesktop: what the page calls the app through. Always there, so
// the page knows it runs in the app (no "Install app"); `mpv` only with an mpv
// to run, `engine` only with mpv in this window (macOS). The shell calls it
// with its options.
// biome-ignore lint/suspicious/noUnusedExpressions: called by the shell, see window.rs
(options) => {
	const call = (command, args) =>
		window.__TAURI_INTERNALS__.invoke(command, args).catch(() => undefined);
	window.nuvioDesktop = {
		openDownloads: () => call("open_downloads"),
		chooseDownloadsFolder: () => call("downloads_folder", { choice: "choose" }),
		resetDownloadsFolder: () => call("downloads_folder", { choice: "default" }),
		defaultDownloadsFolder: options.defaultDownloadsFolder,
	};
	if (options.mpv) {
		window.nuvioDesktop.mpv = (request) => call("mpv_play", { request });
		window.nuvioDesktop.stopMpv = () => call("mpv_stop");
	}
	if (options.engine) {
		window.nuvioDesktop.engine = {
			open: (request) => call("engine_open", { request }),
			command: (command) => call("engine_command", { command }),
			close: () => call("engine_close"),
			fullscreen: () => call("engine_fullscreen"),
			always: options.always,
		};
	}
};
