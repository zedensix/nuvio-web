fn main() {
    tauri_build::try_build(tauri_build::Attributes::new().app_manifest(
        tauri_build::AppManifest::new().commands(&[
            "open_downloads",
            "downloads_folder",
            "mpv_play",
            "mpv_stop",
            "engine_open",
            "engine_command",
            "engine_close",
            "engine_fullscreen",
            "page_log",
        ]),
    ))
    .expect("tauri build");
}
