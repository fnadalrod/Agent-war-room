//! Self-update from the GitHub releases. The endpoint and the public key are in `tauri.conf.json`
//! (`plugins.updater`): the latest release's `latest.json` says which version is current and where
//! each signed bundle is. The front asks (`update_check`) and the user decides (`update_install`).

use crate::locale;
use std::sync::Mutex;
use tauri::{AppHandle, State};
use tauri_plugin_updater::{Update, UpdaterExt};

/// The update found by the last check, kept until it is installed.
#[derive(Default)]
pub struct PendingUpdate(Mutex<Option<Update>>);

/// What the front shows: the running version, and the newer one if there is any.
#[derive(serde::Serialize)]
pub struct UpdateStatus {
    current: String,
    available: Option<String>,
}

#[tauri::command]
pub async fn update_check(app: AppHandle, pending: State<'_, PendingUpdate>) -> Result<UpdateStatus, String> {
    let current = app.package_info().version.to_string();
    let found = app.updater().map_err(failed)?.check().await.map_err(failed)?;
    let available = found.as_ref().map(|u| u.version.clone());
    *pending.0.lock().unwrap_or_else(|e| e.into_inner()) = found;
    Ok(UpdateStatus { current, available })
}

/// Downloads, verifies the signature, installs and restarts. On Windows the installer closes the
/// app itself.
#[tauri::command]
pub async fn update_install(app: AppHandle, pending: State<'_, PendingUpdate>) -> Result<(), String> {
    let update =
        pending.0.lock().unwrap_or_else(|e| e.into_inner()).take().ok_or_else(|| locale::update_none().to_string())?;
    update.download_and_install(|_, _| {}, || {}).await.map_err(failed)?;
    app.restart()
}

fn failed(e: tauri_plugin_updater::Error) -> String {
    locale::update_failed(&e.to_string())
}
