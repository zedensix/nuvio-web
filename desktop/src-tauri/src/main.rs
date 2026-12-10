// Nuvio Web's own server, run on loopback with its data in the user's app-data
// folder, and a window that waits for it. Signing in goes to the official Nuvio
// server or any other backend the user names.

#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod commands;
mod engine;
mod logs;
mod mpv;
mod shell;

use std::path::PathBuf;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use std::thread;
use std::time::Instant;

use serde_json::{json, Value};
use tauri::{App, Manager, RunEvent};

use crate::logs::LogDb;
use crate::mpv::{find_mpv, MpvEvent, MpvPlayer};
use crate::shell::{read_text, Shell, HOST};

fn setup(app: &mut App, logs: Arc<LogDb>) -> Result<(), Box<dyn std::error::Error>> {
    let channel = if cfg!(debug_assertions) {
        "dev"
    } else {
        "stable"
    };
    let user_data = app.path().app_data_dir()?.join(channel);
    let data_dir = user_data.join("data");
    std::fs::create_dir_all(&data_dir)?;
    // Downloads are files the user sees: ~/Movies on macOS, Videos on Windows,
    // XDG_VIDEOS_DIR (else ~/Videos) on Linux, unless the user picked a folder.
    let default_downloads = app.path().video_dir()?.join("Nuvio Web");
    let downloads_file = user_data.join("downloads-folder");
    // A picked folder that is gone (a drive not plugged in) is never recreated.
    let saved = PathBuf::from(read_text(&downloads_file).trim());
    let downloads = if saved.is_absolute() && saved.is_dir() {
        saved
    } else {
        default_downloads.clone()
    };
    let origin = format!("http://{HOST}:{}", shell::stable_port(&user_data));
    let resources = app.path().resource_dir()?;
    logs.write(
        "shell",
        "info",
        "Starting",
        Some(json!({
            "origin": origin,
            "dataDir": data_dir,
            "downloadsDir": downloads,
            "version": app.package_info().version.to_string(),
            "platform": std::env::consts::OS,
            "arch": std::env::consts::ARCH,
        })),
    );

    let mpv_binary = find_mpv(&resources);
    let (level, message) = match mpv_binary {
        Some(_) => ("info", "mpv found"),
        None => (
            "warn",
            "No mpv: sources the web view can't decode won't play",
        ),
    };
    logs.write(
        "shell",
        level,
        message,
        Some(json!({ "mpvBinary": mpv_binary })),
    );

    // Events for the page, once the shell they go through exists.
    let handle = app.handle().clone();
    let dispatcher = move |name: &'static str| {
        let handle = handle.clone();
        move |detail: Value| {
            if let Some(shell) = handle.try_state::<Arc<Shell>>() {
                shell.dispatch(name, &detail);
            }
        }
    };
    let mpv_log = {
        let logs = logs.clone();
        Arc::new(move |level: &str, message: &str, data: Option<Value>| {
            logs.write("mpv", level, message, data)
        })
    };
    let mpv = mpv_binary.map(|binary| {
        let send = dispatcher("nuvio:mpv");
        MpvPlayer::new(
            binary,
            Arc::new(move |event: MpvEvent| send(json!(event))),
            mpv_log.clone(),
        )
    });
    #[cfg(target_os = "macos")]
    let engine = {
        let send_state = dispatcher("nuvio:engine");
        let send_progress = dispatcher("nuvio:mpv");
        engine::MpvEngine::load(
            &resources.join("native").join("libnuvio-mpv.dylib"),
            Arc::new(move |state| send_state(json!(state))),
            Arc::new(move |event: MpvEvent| send_progress(json!(event))),
            mpv_log.clone(),
        )
    };
    #[cfg(target_os = "macos")]
    let has_engine = engine.is_some();
    #[cfg(not(target_os = "macos"))]
    let has_engine = false;

    let shell = Arc::new(Shell {
        app: app.handle().clone(),
        logs,
        origin,
        splash: Mutex::new(None),
        splash_shown_at: Mutex::new(Instant::now()),
        data_dir,
        default_downloads,
        downloads_file,
        downloads: Mutex::new(downloads),
        server: Mutex::new(None),
        quitting: AtomicBool::new(false),
        mpv,
        #[cfg(target_os = "macos")]
        engine,
    });
    app.manage(shell.clone());
    shell::window::open(app, &shell, has_engine)?;

    shell.start_server();
    thread::spawn(move || {
        if shell.open_when_up() {
            shell::updater::watch(shell);
        }
    });
    Ok(())
}

fn main() {
    let logs = Arc::new(LogDb::open());
    let app = tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_updater::Builder::new().build())
        .invoke_handler(tauri::generate_handler![
            commands::open_downloads,
            commands::downloads_folder,
            commands::mpv_play,
            commands::mpv_stop,
            commands::engine_open,
            commands::engine_command,
            commands::engine_close,
            commands::engine_fullscreen,
            commands::page_log
        ])
        .setup(move |app| setup(app, logs))
        .build(tauri::generate_context!())
        .expect("the app could not start");

    app.run(|handle, event| {
        if let RunEvent::Exit = event {
            if let Some(shell) = handle.try_state::<Arc<Shell>>() {
                shell.quitting.store(true, Ordering::SeqCst);
                shell.log("info", "Quitting", None);
                if let Some(mpv) = &shell.mpv {
                    mpv.stop();
                }
                shell.stop_server();
            }
        }
    });
}
