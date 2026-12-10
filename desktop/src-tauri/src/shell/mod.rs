// The app's state: its server, its window, its downloads folder and its mpv.

mod server;
pub use server::stable_port;
pub mod updater;
pub mod window;

use std::path::{Path, PathBuf};
use std::process::Child;
use std::sync::atomic::AtomicBool;
use std::sync::{Arc, Mutex};
use std::time::Instant;

use serde_json::{json, Value};
use tauri::{AppHandle, Manager, Url, WebviewWindow};
use tauri_plugin_opener::OpenerExt;

use crate::logs::LogDb;
use crate::mpv::MpvPlayer;

pub const HOST: &str = "127.0.0.1";

// What the system may open for a link: the web, mail, the torrent app P2P
// sources go to, and the video players the app hands streams to. Anything else
// (file:, custom app schemes a page could aim at) stays shut.
const OUTSIDE_SCHEMES: [&str; 10] = [
    "http",
    "https",
    "mailto",
    "magnet",
    "vlc",
    "vlc-x-callback",
    "infuse",
    "outplayer",
    "open-vidhub",
    "iina",
];

pub struct Shell {
    pub app: AppHandle,
    pub logs: Arc<LogDb>,
    pub origin: String,
    /// The splash page, as the window first loaded it.
    pub splash: Mutex<Option<Url>>,
    pub splash_shown_at: Mutex<Instant>,
    pub data_dir: PathBuf,
    pub default_downloads: PathBuf,
    pub downloads_file: PathBuf,
    pub downloads: Mutex<PathBuf>,
    pub server: Mutex<Option<Child>>,
    pub quitting: AtomicBool,
    pub mpv: Option<MpvPlayer>,
    #[cfg(target_os = "macos")]
    pub engine: Option<crate::engine::MpvEngine>,
}

impl Shell {
    pub fn log(&self, level: &str, message: &str, data: Option<Value>) {
        self.logs.write("shell", level, message, data);
    }

    pub fn window(&self) -> Option<WebviewWindow> {
        self.app.get_webview_window("main")
    }

    pub fn show_splash(&self, message: &str, failed: bool) {
        let (Some(window), Some(mut url)) = (self.window(), self.splash.lock().unwrap().clone())
        else {
            return;
        };
        url.query_pairs_mut()
            .clear()
            .append_pair("message", message);
        if failed {
            url.query_pairs_mut().append_pair("failed", "1");
        }
        let _ = window.navigate(url);
        *self.splash_shown_at.lock().unwrap() = Instant::now();
    }

    /// A `CustomEvent` on the page's `window`.
    pub fn dispatch(&self, name: &str, detail: &impl serde::Serialize) {
        let (Some(window), Ok(detail)) = (self.window(), serde_json::to_string(detail)) else {
            return;
        };
        let _ = window.eval(format!(
            "window.dispatchEvent(new CustomEvent({}, {{ detail: {detail} }}))",
            json!(name)
        ));
    }

    pub fn open_outside(&self, url: &Url) {
        if !OUTSIDE_SCHEMES.contains(&url.scheme()) {
            self.log(
                "warn",
                "Refused to open a link",
                Some(json!({ "url": url.as_str(), "scheme": url.scheme() })),
            );
            return;
        }
        self.log(
            "info",
            "Opened outside the app",
            Some(json!({ "url": url.as_str() })),
        );
        let _ = self.app.opener().open_url(url.as_str(), None::<&str>);
    }

    /// Downloads go to `folder` from now on. The server reads its folder once,
    /// so it restarts on the new one; what is in the old folder stays there.
    pub fn change_downloads_folder(self: &Arc<Self>, folder: PathBuf) {
        if folder == *self.downloads.lock().unwrap() {
            return;
        }
        if folder == self.default_downloads {
            let _ = std::fs::remove_file(&self.downloads_file);
        } else {
            let _ = std::fs::write(&self.downloads_file, folder.to_string_lossy().as_bytes());
        }
        self.log(
            "info",
            "Downloads folder changed",
            Some(json!({ "folder": folder })),
        );
        *self.downloads.lock().unwrap() = folder;
        if let Some(mpv) = &self.mpv {
            mpv.stop();
        }
        #[cfg(target_os = "macos")]
        if let Some(engine) = &self.engine {
            engine.close();
        }
        self.show_splash("Restarting…", false);
        if let Some(mut previous) = self.stop_server() {
            let _ = previous.wait();
        }
        self.start_server();
        self.open_when_up();
    }
}

pub fn read_text(file: &Path) -> String {
    std::fs::read_to_string(file).unwrap_or_default()
}
