use std::{sync::OnceLock, time::Instant};

static START: OnceLock<Instant> = OnceLock::new();

pub fn begin() {
    START.get_or_init(Instant::now);
}

#[tauri::command]
pub fn startup_milestone(stage: &str) {
    if matches!(stage, "host-ready" | "main-script" | "profile-rendered" | "list-rendered") {
        if let Some(start) = START.get() {
            tracing::info!(target: "startup", stage, elapsed_ms = start.elapsed().as_millis() as u64, "启动阶段");
        }
    }
}
