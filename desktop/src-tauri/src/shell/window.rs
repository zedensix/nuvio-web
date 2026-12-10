// The app's one window: the splash first, then the server's pages, with the
// page's bridge to the app and the rule that only those pages load in it.

use std::sync::Arc;

use serde_json::json;
use tauri::webview::NewWindowResponse;
use tauri::{App, Manager, WebviewUrl, WebviewWindowBuilder, WindowEvent};

use super::Shell;
use crate::logs::PAGE_LOGGER;

/// The commands the page's bridge calls (see `crate::commands`).
const COMMANDS: [&str; 9] = [
    "open-downloads",
    "downloads-folder",
    "mpv-play",
    "mpv-stop",
    "engine-open",
    "engine-command",
    "engine-close",
    "engine-fullscreen",
    "page-log",
];

fn bridge(shell: &Shell, engine: bool) -> String {
    let options = json!({
        "defaultDownloadsFolder": shell.default_downloads,
        "mpv": shell.mpv.is_some(),
        "engine": engine,
        // Every source plays in the engine, not only those the web view refuses.
        "always": std::env::var("NUVIO_MPV_ENGINE").as_deref() == Ok("always"),
    });
    format!(
        "({})({options});",
        include_str!("bridge.js").trim_end().trim_end_matches(';')
    )
}

pub fn open(app: &App, shell: &Arc<Shell>, engine: bool) -> tauri::Result<()> {
    // The bridge reaches the commands from the server's origin only.
    let permissions: Vec<String> = COMMANDS
        .iter()
        .map(|name| format!("allow-{name}"))
        .collect();
    app.add_capability(
        json!({
            "identifier": "app-pages",
            "windows": ["main"],
            "remote": { "urls": [format!("{}/*", shell.origin)] },
            "permissions": permissions,
        })
        .to_string(),
    )?;

    let navigation = shell.clone();
    let new_window = shell.clone();
    let window = WebviewWindowBuilder::new(app, "main", WebviewUrl::App("index.html".into()))
        .title("Nuvio Web")
        .inner_size(1280.0, 800.0)
        .min_inner_size(400.0, 300.0)
        .initialization_script(PAGE_LOGGER)
        .initialization_script(bridge(shell, engine))
        // Any other link (a provider, an addon's page, `vlc://`) goes to the
        // system's browser or app.
        .on_navigation(move |url| {
            let ours = url.as_str().starts_with(&format!("{}/", navigation.origin))
                || matches!(url.scheme(), "tauri" | "about")
                || url.host_str() == Some("tauri.localhost");
            if !ours {
                navigation.open_outside(url);
            }
            ours
        })
        .on_new_window(move |url, _| {
            new_window.open_outside(&url);
            NewWindowResponse::Deny
        });
    // mpv draws under the page, which shows through where it is transparent.
    #[cfg(target_os = "macos")]
    let window = window.transparent(engine);
    let window = window.build()?;
    *shell.splash.lock().unwrap() = window.url().ok();

    let fullscreen = shell.clone();
    window.on_window_event(move |event| {
        if let WindowEvent::Resized(_) = event {
            if let Some(window) = fullscreen.window() {
                let on = window.is_fullscreen().unwrap_or(false);
                fullscreen.dispatch("nuvio:fullscreen", &on);
            }
        }
    });
    Ok(())
}
