use std::{
    sync::OnceLock,
    time::{Duration, Instant},
};
use tauri::{AppHandle, Manager, WebviewWindowBuilder};
use tokio::sync::{Mutex, Notify};

static FIRST_LIST: Notify = Notify::const_new();
static BACKGROUND_BUILD: Mutex<()> = Mutex::const_new(());
static START: OnceLock<Instant> = OnceLock::new();

pub fn begin() {
    START.get_or_init(Instant::now);
}

#[tauri::command]
pub fn startup_milestone(stage: &str) {
    if stage == "list-rendered" {
        FIRST_LIST.notify_one();
    }
    if matches!(
        stage,
        "host-ready" | "main-script" | "profile-rendered" | "list-rendered"
    ) {
        if let Some(start) = START.get() {
            tracing::info!(target: "startup", stage, elapsed_ms = start.elapsed().as_millis() as u64, "启动阶段");
        }
    }
}

pub async fn start_background_after_render(app: AppHandle) {
    // An empty profile or unavailable database must also get the tray and listeners.
    let _ = tokio::time::timeout(Duration::from_secs(2), FIRST_LIST.notified()).await;
    if let Err(error) = ensure_background(app).await {
        tracing::error!(target: "startup", %error, "隐藏后台窗口创建失败");
    }
}

pub async fn ensure_background(app: AppHandle) -> Result<(), String> {
    let _guard = BACKGROUND_BUILD.lock().await;
    if app.get_webview_window("background").is_some() {
        return Ok(());
    }
    tauri::async_runtime::spawn_blocking(move || {
        let config = app
            .config()
            .app
            .windows
            .iter()
            .find(|window| window.label == "background")
            .ok_or_else(|| "缺少后台窗口配置".to_owned())?;
        WebviewWindowBuilder::from_config(&app, config)
            .and_then(|builder| builder.build())
            .map(|_| ())
            .map_err(|e| e.to_string())
    })
    .await
    .map_err(|e| e.to_string())?
}
