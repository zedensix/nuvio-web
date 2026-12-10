// Nuvio Web's own server, the app's sidecar: run on loopback with its data in
// the user's app-data folder, its logs piped into the log database.

use std::io::{Read, Write};
use std::net::{TcpListener, TcpStream};
use std::path::Path;
use std::process::{Child, Command, Stdio};
use std::sync::atomic::Ordering;
use std::sync::Arc;
use std::thread;
use std::time::{Duration, Instant};

use serde_json::json;

use super::{read_text, Shell, HOST};

const STARTUP_TIMEOUT: Duration = Duration::from_secs(30);
/// The splash's intro has landed by then: leaving earlier cuts it off mid-way.
const INTRO: Duration = Duration::from_millis(900);
const LEAVE: Duration = Duration::from_millis(350);
const LEAVE_SCRIPT: &str = r#"document.documentElement.classList.add("leave")"#;
const SERVER: &str = if cfg!(windows) {
    "nuvio-web-server.exe"
} else {
    "nuvio-web-server"
};

/// The same port every launch: cookies, IndexedDB and the service worker are
/// keyed by origin, so a new port is a signed-out, empty app.
pub fn stable_port(user_data: &Path) -> u16 {
    let file = user_data.join("port");
    if let Ok(saved) = read_text(&file).trim().parse::<u16>() {
        if TcpListener::bind((HOST, saved)).is_ok() {
            return saved;
        }
    }
    let port = TcpListener::bind((HOST, 0))
        .and_then(|probe| probe.local_addr())
        .map(|address| address.port())
        .unwrap_or(0);
    let _ = std::fs::write(&file, port.to_string());
    port
}

impl Shell {
    fn server_failed(&self, message: &str) {
        self.show_splash(&format!("{message} Logs: {}", self.logs.path), true);
    }

    pub fn start_server(self: &Arc<Self>) {
        let binary = std::env::current_exe()
            .ok()
            .and_then(|exe| exe.parent().map(|dir| dir.join(SERVER)));
        let Some(binary) = binary else {
            self.log("error", "No server binary next to the app", None);
            return;
        };
        let port = self.origin.rsplit(':').next().unwrap_or_default();
        let downloads = self.downloads.lock().unwrap().clone();
        let spawned = Command::new(&binary)
            .env("HOST", HOST)
            .env("PORT", port)
            .env("NUVIO_DATA_DIR", &self.data_dir)
            // The server downloads there, and plays the files back from there.
            .env("NUVIO_DOWNLOADS_DIR", &downloads)
            // A personal app: users pick their own backend at sign-in.
            .env("NUVIO_ALLOW_CUSTOM_BACKENDS", "true")
            // Lets this window's IPC through the pages' Content-Security-Policy.
            .env("NUVIO_DESKTOP_APP", "true")
            .env("NUVIO_LOG_FORMAT", "json")
            // Everything into the log database unless the user says otherwise.
            .env(
                "NUVIO_LOG_LEVEL",
                std::env::var("NUVIO_LOG_LEVEL").unwrap_or_else(|_| "debug".into()),
            )
            .env("SHUTDOWN_TIMEOUT", "8")
            .stdin(Stdio::null())
            .stdout(Stdio::piped())
            .stderr(Stdio::piped())
            .spawn();
        let mut child = match spawned {
            Ok(child) => child,
            Err(error) => {
                self.log(
                    "error",
                    "The server could not start",
                    Some(json!({ "binary": binary, "error": error.to_string() })),
                );
                self.server_failed("The server didn't start.");
                return;
            }
        };
        if let Some(stdout) = child.stdout.take() {
            let logs = self.logs.clone();
            thread::spawn(move || logs.pipe(stdout, "info"));
        }
        if let Some(stderr) = child.stderr.take() {
            let logs = self.logs.clone();
            thread::spawn(move || logs.pipe(stderr, "error"));
        }
        let pid = child.id();
        *self.server.lock().unwrap() = Some(child);
        let shell = self.clone();
        thread::spawn(move || shell.watch_server(pid));
    }

    /// Says so when the server stops on its own: one stopped on purpose (a new
    /// downloads folder, quitting) isn't a failure.
    fn watch_server(&self, pid: u32) {
        loop {
            thread::sleep(Duration::from_millis(500));
            let mut guard = self.server.lock().unwrap();
            let Some(child) = guard.as_mut().filter(|child| child.id() == pid) else {
                return;
            };
            let Ok(Some(status)) = child.try_wait() else {
                continue;
            };
            *guard = None;
            drop(guard);
            let failed = !self.quitting.load(Ordering::SeqCst);
            self.log(
                if failed { "error" } else { "info" },
                "Server exited",
                Some(json!({ "code": status.code() })),
            );
            if failed {
                let code = status
                    .code()
                    .map_or_else(|| "signal".to_string(), |code| code.to_string());
                self.server_failed(&format!("The server stopped (exit {code})."));
            }
            return;
        }
    }

    /// SIGTERM where there is one, so the server shuts down cleanly.
    pub fn stop_server(&self) -> Option<Child> {
        #[cfg_attr(unix, allow(unused_mut))]
        let mut child = self.server.lock().unwrap().take()?;
        #[cfg(unix)]
        {
            extern "C" {
                fn kill(pid: i32, signal: i32) -> i32;
            }
            // SAFETY: signals our own child process.
            unsafe { kill(child.id() as i32, 15) };
        }
        #[cfg(not(unix))]
        let _ = child.kill();
        Some(child)
    }

    fn healthy(&self) -> bool {
        let address = self.origin.trim_start_matches("http://");
        let Ok(socket) = address.parse() else {
            return false;
        };
        let Ok(mut stream) = TcpStream::connect_timeout(&socket, Duration::from_secs(1)) else {
            return false;
        };
        let _ = stream.set_read_timeout(Some(Duration::from_secs(2)));
        let request = format!("GET /api/health HTTP/1.0\r\nHost: {address}\r\n\r\n");
        if stream.write_all(request.as_bytes()).is_err() {
            return false;
        }
        let mut head = [0u8; 12];
        stream.read_exact(&mut head).is_ok()
            && head.starts_with(b"HTTP/1.")
            && &head[9..12] == b"200"
    }

    /// Shows the app once its server answers; false when it never did.
    pub fn open_when_up(&self) -> bool {
        let deadline = Instant::now() + STARTUP_TIMEOUT;
        while !self.healthy() && Instant::now() < deadline && !self.quitting.load(Ordering::SeqCst)
        {
            thread::sleep(Duration::from_millis(150));
        }
        let Some(window) = self.window() else {
            return false;
        };
        if self.healthy() {
            self.log("info", "Server up", None);
            let shown_at = *self.splash_shown_at.lock().unwrap();
            thread::sleep((shown_at + INTRO).saturating_duration_since(Instant::now()));
            let _ = window.eval(LEAVE_SCRIPT);
            thread::sleep(LEAVE);
            if let Ok(url) = format!("{}/", self.origin).parse() {
                let _ = window.navigate(url);
            }
            return true;
        }
        if !self.quitting.load(Ordering::SeqCst) {
            self.log("error", "Server didn't start in time", None);
            self.server_failed("The server didn't start.");
        }
        false
    }
}
