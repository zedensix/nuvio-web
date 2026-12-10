// Every launch's logs, in one SQLite file anyone can query while the app runs:
// the shell's own, the server's (its JSON lines), and the page's (console,
// failed loads, CSP refusals, media events, through `PAGE_LOGGER`).

use std::io::{BufRead, BufReader, Read};
use std::path::PathBuf;
use std::sync::Mutex;
use std::time::{Duration, SystemTime, UNIX_EPOCH};

use rusqlite::{params, Connection};
use serde_json::Value;

const KEEP: Duration = Duration::from_secs(7 * 24 * 60 * 60);
const MAX_TEXT: usize = 8000;

pub struct LogDb {
    pub path: String,
    connection: Mutex<Connection>,
    run: i64,
}

fn clip(text: &str) -> String {
    text.chars().take(MAX_TEXT).collect()
}

fn iso(time: SystemTime) -> String {
    let millis = time
        .duration_since(UNIX_EPOCH)
        .unwrap_or_default()
        .as_millis() as i64;
    let seconds = millis.div_euclid(1000);
    let (days, rest) = (seconds.div_euclid(86_400), seconds.rem_euclid(86_400));
    // Civil date from days since 1970-01-01 (Howard Hinnant's algorithm).
    let shifted = days + 719_468;
    let era = shifted.div_euclid(146_097);
    let day_of_era = shifted.rem_euclid(146_097);
    let year_of_era =
        (day_of_era - day_of_era / 1460 + day_of_era / 36_524 - day_of_era / 146_096) / 365;
    let day_of_year = day_of_era - (365 * year_of_era + year_of_era / 4 - year_of_era / 100);
    let month_index = (5 * day_of_year + 2) / 153;
    let day = day_of_year - (153 * month_index + 2) / 5 + 1;
    let month = if month_index < 10 {
        month_index + 3
    } else {
        month_index - 9
    };
    let year = year_of_era + era * 400 + i64::from(month <= 2);
    format!(
        "{year:04}-{month:02}-{day:02}T{:02}:{:02}:{:02}.{:03}Z",
        rest / 3600,
        rest % 3600 / 60,
        rest % 60,
        millis.rem_euclid(1000)
    )
}

/// The log file, in a folder of this user's own: on a shared temp folder
/// another user's would be unwritable, and stream links carry tokens, so it is
/// private. Logs are never worth not starting, so memory stands in when it
/// can't open.
fn open_file() -> (String, Connection) {
    // SAFETY: getuid has no preconditions and never fails.
    #[cfg(unix)]
    let user = unsafe { getuid() }.to_string();
    #[cfg(not(unix))]
    let user = std::env::var("USERNAME").unwrap_or_else(|_| "user".into());
    let dir: PathBuf = std::env::temp_dir().join(format!("nuvio-web-desktop-{user}"));
    let path = dir.join("logs.sqlite");
    let opened = (|| -> Result<Connection, Box<dyn std::error::Error>> {
        std::fs::create_dir_all(&dir)?;
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            std::fs::set_permissions(&dir, std::fs::Permissions::from_mode(0o700))?;
        }
        let connection = Connection::open(&path)?;
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            std::fs::set_permissions(&path, std::fs::Permissions::from_mode(0o600))?;
        }
        Ok(connection)
    })();
    match opened {
        Ok(connection) => (path.to_string_lossy().into_owned(), connection),
        Err(_) => (
            ":memory:".into(),
            Connection::open_in_memory().expect("an in-memory database"),
        ),
    }
}

#[cfg(unix)]
extern "C" {
    fn getuid() -> u32;
}

impl LogDb {
    pub fn open() -> Self {
        let (path, connection) = open_file();
        let _ = connection.execute_batch(
            "PRAGMA journal_mode = WAL;
             PRAGMA busy_timeout = 2000;
             CREATE TABLE IF NOT EXISTS logs (
                id INTEGER PRIMARY KEY,
                run INTEGER NOT NULL,
                at TEXT NOT NULL,
                source TEXT NOT NULL,
                level TEXT NOT NULL,
                scope TEXT,
                message TEXT NOT NULL,
                data TEXT
             );
             CREATE INDEX IF NOT EXISTS logs_run ON logs (run, id);",
        );
        let _ = connection.execute(
            "DELETE FROM logs WHERE at < ?",
            [iso(SystemTime::now() - KEEP)],
        );
        let run = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .unwrap_or_default()
            .as_millis() as i64;
        Self {
            path,
            connection: Mutex::new(connection),
            run,
        }
    }

    fn record(
        &self,
        source: &str,
        level: &str,
        scope: Option<&str>,
        message: &str,
        data: Option<&Value>,
        at: Option<&str>,
    ) {
        let at = at
            .map(str::to_string)
            .unwrap_or_else(|| iso(SystemTime::now()));
        let data = data.map(|value| clip(&value.to_string()));
        // Logging never takes the app down: a write that fails (a full disk,
        // another instance holding the lock) is dropped.
        if let Ok(connection) = self.connection.lock() {
            let _ = connection.execute(
                "INSERT INTO logs (run, at, source, level, scope, message, data) VALUES (?, ?, ?, ?, ?, ?, ?)",
                params![self.run, at, source, level, scope, clip(message), data],
            );
        }
    }

    pub fn write(&self, source: &str, level: &str, message: &str, data: Option<Value>) {
        self.record(source, level, None, message, data.as_ref(), None);
    }

    /// One server line: a JSON log line by its fields, anything else as `level`.
    fn record_line(&self, line: &str, level: &str) {
        if line.trim().is_empty() {
            return;
        }
        let Ok(Value::Object(mut fields)) = serde_json::from_str::<Value>(line) else {
            self.record("server", level, None, line, None, None);
            return;
        };
        let text = |value: Option<Value>| {
            value.map(|value| {
                value
                    .as_str()
                    .map(str::to_string)
                    .unwrap_or_else(|| value.to_string())
            })
        };
        let time = fields.remove("time");
        let line_level = text(fields.remove("level")).unwrap_or_else(|| level.to_string());
        let scope = text(fields.remove("scope"));
        let message = text(fields.remove("message")).unwrap_or_default();
        let data = (!fields.is_empty()).then_some(Value::Object(fields));
        self.record(
            "server",
            &line_level,
            scope.as_deref(),
            &message,
            data.as_ref(),
            time.as_ref().and_then(Value::as_str),
        );
    }

    /// Records each line of a stream until it ends.
    pub fn pipe(&self, stream: impl Read, level: &str) {
        for line in BufReader::new(stream).lines() {
            match line {
                Ok(line) => self.record_line(&line, level),
                Err(_) => break,
            }
        }
    }
}

/// Runs in the page before its own scripts and reports to the shell through
/// the `page_log` command.
pub const PAGE_LOGGER: &str = include_str!("page-logger.js");

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn formats_utc_times_as_iso() {
        assert_eq!(iso(UNIX_EPOCH), "1970-01-01T00:00:00.000Z");
        assert_eq!(
            iso(UNIX_EPOCH + Duration::from_millis(1_796_933_008_849)),
            "2026-12-10T20:03:28.849Z"
        );
        assert_eq!(
            iso(UNIX_EPOCH + Duration::from_secs(951_782_400)),
            "2000-02-29T00:00:00.000Z"
        );
    }
}
