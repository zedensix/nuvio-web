// What the page's bridge (shell/bridge.js) calls. Everything it sends is web
// content: parsed before it reaches mpv or the file system.

use std::sync::Arc;
use std::thread;

use serde_json::{json, Value};
use tauri_plugin_dialog::DialogExt;
use tauri_plugin_opener::OpenerExt;

use crate::mpv::request::parse_mpv_request;
use crate::shell::Shell;

pub type State<'a> = tauri::State<'a, Arc<Shell>>;

#[tauri::command]
pub fn open_downloads(shell: State) {
    let downloads = shell.downloads.lock().unwrap().clone();
    let _ = std::fs::create_dir_all(&downloads);
    let _ = shell
        .app
        .opener()
        .open_path(downloads.to_string_lossy(), None::<&str>);
}

#[tauri::command]
pub fn downloads_folder(shell: State, choice: String) {
    let shell = shell.inner().clone();
    match choice.as_str() {
        "default" => {
            let folder = shell.default_downloads.clone();
            thread::spawn(move || shell.change_downloads_folder(folder));
        }
        "choose" => {
            let start = shell.downloads.lock().unwrap().clone();
            shell
                .app
                .dialog()
                .file()
                .set_directory(start)
                .pick_folder(move |picked| {
                    let folder = picked
                        .and_then(|path| path.into_path().ok())
                        .filter(|path| path.is_absolute() && path.is_dir());
                    if let Some(folder) = folder {
                        thread::spawn(move || shell.change_downloads_folder(folder));
                    }
                });
        }
        _ => {}
    }
}

#[tauri::command]
pub fn mpv_play(shell: State, request: Value) {
    let downloads = shell.downloads.lock().unwrap().clone();
    match (parse_mpv_request(&request, &downloads), &shell.mpv) {
        (Some(request), Some(mpv)) => mpv.play(&request),
        _ => shell.log(
            "warn",
            "Refused an mpv request",
            Some(json!({ "mpvRequest": request })),
        ),
    }
}

#[tauri::command]
pub fn mpv_stop(shell: State) {
    if let Some(mpv) = &shell.mpv {
        mpv.stop();
    }
}

/// Only well-formed engine requests from the page reach mpv.
#[tauri::command]
pub fn engine_open(shell: State, request: Value) {
    #[cfg(target_os = "macos")]
    {
        let (Some(engine), Some(window)) = (&shell.engine, shell.window()) else {
            return;
        };
        let downloads = shell.downloads.lock().unwrap().clone();
        match (parse_mpv_request(&request, &downloads), window.ns_window()) {
            (Some(parsed), Ok(ns_window)) => engine.open(ns_window, &parsed),
            _ => shell.log(
                "warn",
                "Refused an engine request",
                Some(json!({ "request": request })),
            ),
        }
    }
    #[cfg(not(target_os = "macos"))]
    let _ = (shell, request);
}

#[tauri::command]
pub fn engine_command(shell: State, command: Value) {
    #[cfg(target_os = "macos")]
    {
        let Some(engine) = &shell.engine else {
            return;
        };
        match crate::engine::command::parse_engine_command(&command) {
            Some(parsed) => engine.command(&parsed),
            None => shell.log(
                "warn",
                "Refused an engine command",
                Some(json!({ "command": command })),
            ),
        }
    }
    #[cfg(not(target_os = "macos"))]
    let _ = (shell, command);
}

#[tauri::command]
pub fn engine_close(shell: State) {
    #[cfg(target_os = "macos")]
    if let Some(engine) = &shell.engine {
        engine.close();
    }
    #[cfg(not(target_os = "macos"))]
    let _ = shell;
}

#[tauri::command]
pub fn engine_fullscreen(shell: State) {
    if let Some(window) = shell.window() {
        let _ = window.set_fullscreen(!window.is_fullscreen().unwrap_or(false));
    }
}

#[tauri::command]
pub fn page_log(shell: State, entry: Value) {
    let text = |name: &str, fallback: &str| match entry.get(name) {
        Some(Value::String(text)) => text.clone(),
        Some(Value::Null) | None => fallback.to_string(),
        Some(other) => other.to_string(),
    };
    shell.logs.write(
        "page",
        &text("level", "info"),
        &text("message", ""),
        entry.get("data").cloned(),
    );
}
