use std::{
    sync::atomic::{AtomicU64, Ordering},
    time::{SystemTime, UNIX_EPOCH},
};
use tauri::Manager;
use tokio::sync::Notify;
static BACKGROUND: Notify = Notify::const_new();
static SCRIPT: AtomicU64 = AtomicU64::new(0);
static PROFILE: AtomicU64 = AtomicU64::new(0);
static READY: AtomicU64 = AtomicU64::new(0);

fn elapsed_ms() -> u64 {
    let start: u64 = std::env::var("FRANK_QA_START_MS").unwrap().parse().unwrap();
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap()
        .as_millis() as u64
        - start
}
#[tauri::command]
pub fn qa_script(app: tauri::AppHandle) {
    if std::env::var_os("FRANK_QA_EARLY_CLOSE").is_some() {
        app.get_webview_window("mainWindow")
            .unwrap()
            .close()
            .unwrap();
    }
    SCRIPT.store(elapsed_ms(), Ordering::Relaxed);
}
#[tauri::command]
pub fn qa_profile() {
    PROFILE.store(elapsed_ms(), Ordering::Relaxed);
}
#[tauri::command]
pub fn qa_ready() {
    READY.store(elapsed_ms(), Ordering::Relaxed);
}
#[tauri::command]
pub async fn qa_report(app: tauri::AppHandle, metrics: serde_json::Value) {
    let backend =
        tokio::time::timeout(std::time::Duration::from_secs(12), BACKGROUND.notified()).await;
    let passed = metrics["passed"] == true && backend.is_ok();
    println!(
        "{}",
        serde_json::json!({
            "passed": passed, "scriptMs": SCRIPT.load(Ordering::Relaxed),
            "profileMs": PROFILE.load(Ordering::Relaxed), "readyMs": READY.load(Ordering::Relaxed),
            "webview": metrics
        })
    );
    app.exit(if passed { 0 } else { 1 });
}

pub fn background_ready(app: tauri::AppHandle) {
    BACKGROUND.notify_one();
    if std::env::var_os("FRANK_QA_EARLY_CLOSE").is_some() {
        tauri::async_runtime::spawn(async move {
            for _ in 0..100 {
                if app.get_webview_window("mainWindow").is_none() {
                    println!("EARLY_CLOSE_OK");
                    app.exit(0);
                    return;
                }
                tokio::time::sleep(std::time::Duration::from_millis(50)).await;
            }
            app.exit(1);
        });
    }
}
