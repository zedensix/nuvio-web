// Updates come from the latest stable GitHub release (the updater's endpoint
// in tauri.conf.json): checked once the app is up, then every six hours,
// downloaded in the background, and installed when the user says so.

use std::sync::atomic::Ordering;
use std::sync::Arc;
use std::time::Duration;

use serde_json::json;
use tauri_plugin_dialog::{DialogExt, MessageDialogButtons, MessageDialogKind};
use tauri_plugin_updater::UpdaterExt;

use super::Shell;

const CHECK_EVERY: Duration = Duration::from_secs(6 * 60 * 60);

/// Dev builds never update.
pub fn watch(shell: Arc<Shell>) {
    if cfg!(debug_assertions) {
        return;
    }
    tauri::async_runtime::spawn(async move {
        loop {
            check(shell.clone()).await;
            tokio::time::sleep(CHECK_EVERY).await;
        }
    });
}

/// Looks for a newer release, downloads it, and asks to restart into it.
async fn check(shell: Arc<Shell>) {
    let found = match shell.app.updater() {
        Ok(updater) => updater.check().await,
        Err(error) => Err(error),
    };
    let update = match found {
        Ok(Some(update)) => update,
        Ok(None) => return,
        Err(error) => {
            let error = json!({ "error": error.to_string() });
            shell.log("warn", "Update check failed", Some(error));
            return;
        }
    };
    let bytes = match update.download(|_, _| {}, || {}).await {
        Ok(bytes) => bytes,
        Err(error) => {
            let error = json!({ "error": error.to_string() });
            shell.log("warn", "Update download failed", Some(error));
            return;
        }
    };
    let version = update.version.clone();
    shell.log(
        "info",
        "Update downloaded",
        Some(json!({ "version": version })),
    );
    let answer = shell.clone();
    shell
        .app
        .dialog()
        .message("The app restarts into it.")
        .title(format!("Nuvio Web {version} is ready to install"))
        .kind(MessageDialogKind::Info)
        .buttons(MessageDialogButtons::OkCancelCustom(
            "Install and restart".into(),
            "Later".into(),
        ))
        .show(move |install| {
            let version = json!({ "version": version });
            if !install {
                answer.log("info", "Update postponed", Some(version));
                return;
            }
            answer.log("info", "Installing the update", Some(version));
            answer.quitting.store(true, Ordering::SeqCst);
            answer.stop_server();
            match update.install(bytes) {
                Ok(()) => answer.app.restart(),
                Err(error) => {
                    let error = json!({ "error": error.to_string() });
                    answer.log("error", "Installing the update failed", Some(error));
                }
            }
        });
}
