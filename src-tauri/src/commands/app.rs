use crate::models::{AppInfo, AppUpdateResult};
use crate::state::{LiveServerState, WorkspaceState};
use crate::utils::resolve_user_path_in_workspace_nofollow;
use std::sync::Mutex;
use tauri::{AppHandle, State};
use tauri_plugin_opener::OpenerExt;
use tauri_plugin_updater::UpdaterExt;

/// Open the running Live Server in the system browser (xdg-open / open /
/// explorer). The URL comes from backend state, never from the renderer, so
/// the webview cannot use this to open arbitrary URLs or programs.
#[tauri::command]
pub fn app_open_live_server_in_browser(
    app: AppHandle,
    live_state: State<'_, Mutex<LiveServerState>>,
) -> Result<bool, String> {
    let url = {
        let s = live_state
            .lock()
            .map_err(|_| "live server state lock failed")?;
        s.url.clone().ok_or("live server is not running")?
    };
    app.opener()
        .open_url(url, None::<&str>)
        .map_err(|e| format!("failed to open browser: {e}"))?;
    Ok(true)
}

/// Reveal a workspace item in the OS file manager.
#[tauri::command]
pub fn app_reveal_in_file_manager(
    app: AppHandle,
    state: State<'_, Mutex<WorkspaceState>>,
    item_path: String,
) -> Result<bool, String> {
    let p = resolve_user_path_in_workspace_nofollow(&state, &item_path)?;
    app.opener()
        .reveal_item_in_dir(&p)
        .map_err(|e| format!("failed to open file manager: {e}"))?;
    Ok(true)
}

#[tauri::command]
pub fn app_info(app: AppHandle) -> Result<AppInfo, String> {
    Ok(AppInfo {
        name: app.package_info().name.clone(),
        version: app.package_info().version.to_string(),
    })
}

#[tauri::command]
pub async fn app_check_for_updates(app: AppHandle) -> Result<AppUpdateResult, String> {
    let current_version = app.package_info().version.to_string();

    let updater = app
        .updater()
        .map_err(|e| format!("updater is not available: {e}"))?;

    let update = updater
        .check()
        .await
        .map_err(|e| format!("failed to check for updates: {e}"))?;

    let Some(update) = update else {
        return Ok(AppUpdateResult {
            status: "up_to_date".into(),
            current_version,
            latest_version: None,
            message: "Ya tienes la ultima version instalada.".into(),
        });
    };

    let latest_version = update.version.to_string();

    update
        .download_and_install(|_chunk_length, _content_length| {}, || {})
        .await
        .map_err(|e| format!("failed to download/install update: {e}"))?;

    Ok(AppUpdateResult {
        status: "updated".into(),
        current_version,
        latest_version: Some(latest_version.clone()),
        message: format!(
            "Actualizacion {latest_version} instalada. Reinicia la app para completar el proceso."
        ),
    })
}
