// libmpv drawing in the app's own window, under the page: the web player's
// controls drive it, and its state goes back to the page.

use std::ffi::c_void;
use std::path::Path;
use std::sync::{Arc, Mutex};
use std::thread;
use std::time::{Duration, Instant};

use serde_json::{json, Value};

use super::apply::{apply, MAX_VOLUME};
use super::command::{parse_tracks, EngineCommand, EngineState, EngineTrack};
use super::native::{Native, Player};
use crate::mpv::request::MpvRequest;
use crate::mpv::MpvEvent;

const TRACK_LIST_BYTES: usize = 256 * 1024;
const POLL: Duration = Duration::from_millis(250);
const REPORT_EVERY: Duration = Duration::from_secs(5);

type OnState = Arc<dyn Fn(EngineState) + Send + Sync>;
type OnProgress = Arc<dyn Fn(MpvEvent) + Send + Sync>;
type Log = Arc<dyn Fn(&str, &str, Option<Value>) + Send + Sync>;

struct Inner {
    player: Option<Player>,
    /// Bumped on every open and close: a poll loop of an older one stops.
    generation: u64,
    track_json: String,
    tracks: Vec<EngineTrack>,
}

pub struct MpvEngine {
    native: Arc<Native>,
    on_state: OnState,
    on_progress: OnProgress,
    log: Log,
    inner: Arc<Mutex<Inner>>,
}

impl MpvEngine {
    /// The engine, or None where its library isn't bundled (not macOS) or
    /// won't load: no engine, not no app.
    pub fn load(path: &Path, on_state: OnState, on_progress: OnProgress, log: Log) -> Option<Self> {
        if !path.is_file() {
            return None;
        }
        match Native::open(path) {
            Ok(native) => Some(Self {
                native: Arc::new(native),
                on_state,
                on_progress,
                log,
                inner: Arc::new(Mutex::new(Inner {
                    player: None,
                    generation: 0,
                    track_json: String::new(),
                    tracks: Vec::new(),
                })),
            }),
            Err(error) => {
                log(
                    "error",
                    "mpv engine library failed to load",
                    Some(json!({ "error": error.to_string() })),
                );
                None
            }
        }
    }

    /// `window` is the NSWindow to draw in.
    pub fn open(&self, window: *mut c_void, request: &MpvRequest) {
        let mut inner = self.inner.lock().unwrap();
        if inner.player.is_none() {
            let Some(created) = self.native.create(window) else {
                drop(inner);
                (self.log)("error", "mpv engine could not attach to the window", None);
                (self.on_progress)(MpvEvent {
                    kind: "closed",
                    position: request.start,
                    duration: 0.0,
                    ended: None,
                    failed: Some(true),
                });
                return;
            };
            inner.player = Some(created);
        }
        let player = inner.player.unwrap();
        inner.generation += 1;
        inner.track_json.clear();
        inner.tracks.clear();
        let generation = inner.generation;
        drop(inner);

        let native = &self.native;
        native.set_visible(player, true);
        native.set(player, "pause", "no");
        native.set(player, "volume-max", &MAX_VOLUME.to_string());
        // One item per `append`, never split on commas; read at the next load.
        native.command(player, &["change-list", "http-header-fields", "clr", ""]);
        native.command(player, &["change-list", "sub-files", "clr", ""]);
        for field in &request.header_fields {
            native.command(
                player,
                &["change-list", "http-header-fields", "append", field],
            );
        }
        // Addon subtitles aren't preloaded: the page's picker adds the one
        // asked for (`subtitle-add`), so none delays the start.
        let result = native.load(player, &request.url, request.start);
        (self.log)(
            if result < 0 { "error" } else { "info" },
            "mpv engine loading",
            Some(json!({
                "url": request.url,
                "start": request.start,
                "headers": request.header_fields.len(),
                "subtitles": request.subtitles.len(),
                "result": result,
            })),
        );
        if result < 0 {
            self.fail(player, request.start);
            return;
        }
        self.watch(player, generation);
    }

    pub fn command(&self, command: &EngineCommand) {
        let inner = self.inner.lock().unwrap();
        if let Some(player) = inner.player {
            apply(&self.native, player, &inner.tracks, command);
        }
    }

    pub fn close(&self) {
        let mut inner = self.inner.lock().unwrap();
        inner.generation += 1;
        let Some(player) = inner.player else {
            return;
        };
        drop(inner);
        self.native.poll_end(player);
        let state = self.state(player);
        self.native.command(player, &["stop"]);
        self.native.set_visible(player, false);
        (self.on_progress)(MpvEvent {
            kind: "closed",
            position: state.position,
            duration: state.duration,
            ended: Some(state.ended),
            failed: None,
        });
    }

    fn state(&self, player: Player) -> EngineState {
        let native = &self.native;
        let number = |name: &str| {
            let value = native.get_double(player, name);
            if value.is_finite() {
                value
            } else {
                0.0
            }
        };
        let flag = |name: &str| native.get_flag(player, name);
        EngineState {
            position: number("time-pos"),
            duration: number("duration"),
            paused: flag("pause"),
            buffering: flag("paused-for-cache") || flag("seeking"),
            ended: flag("eof-reached"),
            volume: number("volume") / 100.0,
            muted: flag("mute"),
            tracks: self.read_tracks(player),
        }
    }

    /// Parsed only when mpv's list changed: a new track, or another selected.
    fn read_tracks(&self, player: Player) -> Vec<EngineTrack> {
        let json = self
            .native
            .get_string(player, "track-list", TRACK_LIST_BYTES);
        let mut inner = self.inner.lock().unwrap();
        if let Some(json) = json.filter(|json| *json != inner.track_json) {
            inner.tracks = parse_tracks(&json);
            inner.track_json = json;
        }
        inner.tracks.clone()
    }

    /// mpv gave up on the source: back to the page, which says so.
    fn fail(&self, player: Player, position: f64) {
        self.inner.lock().unwrap().generation += 1;
        self.native.set_visible(player, false);
        (self.on_progress)(MpvEvent {
            kind: "closed",
            position,
            duration: 0.0,
            ended: None,
            failed: Some(true),
        });
    }

    fn watch(&self, player: Player, generation: u64) {
        let engine = Self {
            native: self.native.clone(),
            on_state: self.on_state.clone(),
            on_progress: self.on_progress.clone(),
            log: self.log.clone(),
            inner: self.inner.clone(),
        };
        thread::spawn(move || {
            let mut last_report: Option<Instant> = None;
            loop {
                thread::sleep(POLL);
                if engine.inner.lock().unwrap().generation != generation {
                    return;
                }
                // Drained first: the getters read what these events reported.
                let outcome = engine.native.poll_end(player);
                let state = engine.state(player);
                if outcome < 0 {
                    (engine.log)(
                        "error",
                        "mpv engine could not play the source",
                        serde_json::to_value(&state).ok(),
                    );
                    engine.fail(player, state.position);
                    return;
                }
                if !state.paused && last_report.is_none_or(|at| at.elapsed() >= REPORT_EVERY) {
                    last_report = Some(Instant::now());
                    (engine.on_progress)(MpvEvent {
                        kind: "progress",
                        position: state.position,
                        duration: state.duration,
                        ended: Some(state.ended),
                        failed: None,
                    });
                }
                (engine.on_state)(state);
            }
        });
    }
}
