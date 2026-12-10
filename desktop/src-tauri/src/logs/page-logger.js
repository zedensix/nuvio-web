// Runs in the page before its own scripts and reports to the app (`page_log`).
// biome-ignore lint/complexity/noExcessiveLinesPerFunction: one script, injected whole
(() => {
	const send = (level, message, data) => {
		try {
			window.__TAURI_INTERNALS__
				.invoke("page_log", {
					entry: {
						level,
						message: String(message),
						data: { url: location.href, ...data },
					},
				})
				.catch(() => undefined);
		} catch {
			// No app to report to: the page still runs.
		}
	};
	const text = (args) =>
		args
			.map((value) => {
				if (value instanceof Error) {
					return value.stack || value.message;
				}
				if (typeof value === "string") {
					return value;
				}
				try {
					return JSON.stringify(value);
				} catch {
					return String(value);
				}
			})
			.join(" ");
	for (const level of ["error", "warn", "info", "log"]) {
		// biome-ignore lint/suspicious/noConsole: wraps the page's console to pass it on
		const original = console[level];
		console[level] = (...args) => {
			send(level === "log" ? "info" : level, text(args));
			original.apply(console, args);
		};
	}
	addEventListener(
		"error",
		(event) => {
			const target = event.target;
			if (target && target !== window && "src" in target) {
				send("error", `failed to load a ${target.tagName.toLowerCase()}`, {
					src: target.currentSrc || target.src,
					mediaError: target.error
						? { code: target.error.code, message: target.error.message }
						: undefined,
				});
				return;
			}
			send("error", event.message, {
				file: event.filename,
				line: event.lineno,
				stack: event.error?.stack,
			});
		},
		true,
	);
	const answer = (target, name, label) => {
		const original = target?.[name];
		if (typeof original !== "function") {
			return;
		}
		target[name] = function (...args) {
			try {
				const result = original.apply(this, args);
				send("debug", label, { query: args[0], result });
				return result;
			} catch (error) {
				send("error", `${label} threw`, {
					query: args[0],
					error: String(error),
				});
				throw error;
			}
		};
	};
	answer(window.MediaSource, "isTypeSupported", "MSE isTypeSupported");
	answer(
		window.ManagedMediaSource,
		"isTypeSupported",
		"ManagedMSE isTypeSupported",
	);
	answer(HTMLMediaElement.prototype, "canPlayType", "canPlayType");
	answer(
		window.MediaSource && MediaSource.prototype,
		"addSourceBuffer",
		"MSE addSourceBuffer",
	);
	for (const name of ["pushState", "replaceState"]) {
		const original = history[name];
		history[name] = function (...args) {
			const result = original.apply(this, args);
			send("info", "route", { to: location.pathname + location.search });
			return result;
		};
	}
	addEventListener("popstate", () =>
		send("info", "route", {
			to: location.pathname + location.search,
			back: true,
		}),
	);
	const pageFetch = window.fetch;
	window.fetch = async (input, init) => {
		const range = new Headers(init?.headers).get("Range");
		const target = String(input instanceof Request ? input.url : input);
		if (!range) {
			const started = performance.now();
			return pageFetch(input, init).then(
				(response) => {
					if (!response.ok) {
						send("warn", `fetch ${response.status}`, {
							target,
							ms: Math.round(performance.now() - started),
						});
					}
					return response;
				},
				(error) => {
					send("error", "fetch failed", { target, error: String(error) });
					throw error;
				},
			);
		}
		try {
			const response = await pageFetch(input, init);
			send("debug", "ranged fetch", {
				target,
				range,
				status: response.status,
				redirected: response.redirected,
				type: response.type,
				final: response.url,
				length: response.headers.get("content-length"),
			});
			return response;
		} catch (error) {
			send("error", "ranged fetch failed", {
				target,
				range,
				error: String(error),
			});
			throw error;
		}
	};
	addEventListener("unhandledrejection", (event) =>
		send("error", `unhandled rejection: ${text([event.reason])}`),
	);
	document.addEventListener("securitypolicyviolation", (event) => {
		send("error", `CSP blocked ${event.blockedURI}`, {
			directive: event.violatedDirective,
		});
	});
	for (const type of [
		"loadstart",
		"loadedmetadata",
		"loadeddata",
		"canplay",
		"playing",
		"play",
		"pause",
		"waiting",
		"stalled",
		"seeking",
		"seeked",
		"ended",
		"abort",
		"emptied",
		"error",
	]) {
		document.addEventListener(
			type,
			(event) => {
				const media = event.target;
				if (!(media instanceof HTMLMediaElement)) {
					return;
				}
				send("debug", `media ${type}`, {
					src: media.currentSrc,
					readyState: media.readyState,
					networkState: media.networkState,
					error: media.error
						? { code: media.error.code, message: media.error.message }
						: undefined,
				});
			},
			true,
		);
	}
})();
