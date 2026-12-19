mod lcu;
mod database;
mod startup;
mod asset_cache;
mod lol_window_tracker;
mod observability;
mod shaco;
use database::{
    cache_champion_detail, cache_game_detail, cache_game_session,
    cache_match_history, cache_summoners, database_status, database_summary,
    get_cached_champion_detail, get_cached_game_detail,
    get_cached_match_history, get_cached_player_summary,
    get_cached_team_match_history, get_cached_roster_history,
    get_history_analysis_snapshot,
    get_cached_session_for_lcu_game_id, get_cached_summoner_by_id,
    get_cached_summoner_by_puuid, search_cached_summoners, DatabaseState,
};
use observability::log::write_frontend_log;
use lcu::{
    check_borderless_mode, get_lol_region, get_match_list, init_keyboard, invoke_lcu,
    fetch_sgp_match_history, get_ingame_players, is_game_start, launch_lol,
    listen_for_client_start, set_borderless_mode, start_listener,
};
use lol_window_tracker::{start_tracking_loop, sync_tracker_config};
use std::sync::atomic::AtomicBool;
use std::sync::{Arc, Mutex};
use tauri::{Emitter, EventTarget, Manager};
use tauri_plugin_window_state::StateFlags;

pub struct LocalTestState {
    pub is_enabled: Arc<AtomicBool>,
    pub is_running: Arc<AtomicBool>,   // 防止重复启动的锁
    pub dock_side: Arc<Mutex<String>>, // "Left" 或 "Right"
}

#[tokio::main]
pub async fn run() {
    startup::begin();
    // 同时初始化 tracing-subscriber，所有后续业务日志走 NDJSON 文件落地。
    observability::log::init_logger();
    tracing::info!(
        target = "observability",
        exe_dir = ?std::env::current_exe().ok().and_then(|p| p.parent().map(|p| p.to_path_buf())),
        "日志系统初始化完成"
    );
    tauri::Builder::default()
        .register_asynchronous_uri_scheme_protocol("asset-cache", |_ctx, req, responder| {
            tauri::async_runtime::spawn(async move { responder.respond(asset_cache::response(req.uri().path(), req.uri().query() != Some("offline=1")).await); });
        })
        .manage(DatabaseState::configured())
        .manage(Arc::new(lcu::connection::LcuConnectionManager::new()))
        .manage(LocalTestState {
            is_enabled: Arc::new(AtomicBool::new(false)), // 初始设为 false，等前端同步
            is_running: Arc::new(AtomicBool::new(false)), // 初始为未运行
            dock_side: Arc::new(Mutex::new("Right".to_string())),
        })
        .setup(|app| {
            startup::startup_milestone("host-ready");
            if let Some(window) = app.get_webview_window("mainWindow") {
                if let Ok(Some(monitor)) = window.current_monitor() {
                    let area = monitor.work_area().size.to_logical::<f64>(monitor.scale_factor());
                    if area.width < 1220.0 || area.height < 780.0 {
                        let _ = window.set_min_size(Some(tauri::LogicalSize::new(
                            area.width.min(960.0), area.height.min(560.0),
                        )));
                        let _ = window.set_size(tauri::LogicalSize::new(
                            area.width.min(1220.0), area.height.min(780.0),
                        ));
                        let _ = window.center();
                    }
                }
            }
            tauri::async_runtime::spawn(startup::start_background_after_render(
                app.handle().clone(),
            ));
            let handle = app.handle().clone();
            tauri::async_runtime::spawn(async move {
                // 首次数据请求会等待同一把锁，窗口可以在检查数据库时加载。
                let _ = handle.state::<DatabaseState>().ensure_schema().await;
            });
            tracing::info!(target = "observability", "Tauri 应用初始化完成");
            Ok(())
        })
        .on_window_event(|window, event| {
            let tauri::WindowEvent::CloseRequested { api, .. } = event else { return };
            if window.label() != "mainWindow" || window.get_webview_window("background").is_some() {
                return;
            }

            // Keep the event loop alive if the only window closes before the tray exists.
            api.prevent_close();
            let _ = window.hide();
            let window = window.clone();
            tauri::async_runtime::spawn(async move {
                match startup::ensure_background(window.app_handle().clone()).await {
                    Ok(()) => {
                        let _ = window.destroy();
                    }
                    Err(error) => {
                        tracing::error!(target: "startup", %error, "无法启动托盘后台");
                        let _ = window.show();
                    }
                }
            });
        })
        .invoke_handler(tauri::generate_handler![
            startup::startup_milestone,
            lcu::get_lcu_status,
            lcu::reconnect_lcu,
            get_lol_region,
            start_listener,
            invoke_lcu,
            fetch_sgp_match_history,
            get_match_list,
            is_game_start,
            get_ingame_players,
            init_keyboard,
            listen_for_client_start,
            launch_lol,
            start_tracking_loop,
            sync_tracker_config,
            set_borderless_mode,
            check_borderless_mode,
            database::get_app_state,
            database::set_app_state,
            database::get_cached_summoner_fallback,
            database::reconnect_database,
            database::get_cached_moderation,
            database::cache_moderation,
            asset_cache::asset_cache_size,
            asset_cache::clear_asset_cache,
            database_status,
            cache_match_history,
            get_cached_match_history,
            get_cached_team_match_history, get_cached_roster_history,
            database_summary,
            get_cached_player_summary,
            get_history_analysis_snapshot,
            cache_summoners,
            get_cached_summoner_by_puuid,
            get_cached_summoner_by_id,
            cache_game_detail,
            get_cached_game_detail,
            cache_game_session,
            get_cached_session_for_lcu_game_id,
            cache_champion_detail,
            get_cached_champion_detail,
            search_cached_summoners,
            write_frontend_log,
        ])
        .plugin(tauri_plugin_http::init())
        .plugin(tauri_plugin_process::init())
        .plugin(tauri_plugin_single_instance::init(|app, _argv, _cwd| {
            // 当尝试启动新实例时，聚焦主窗口，并让后台重新检查当前对局。
            if let Some(main_window) = app.get_webview_window("mainWindow") {
                let _ = main_window.show();
                let _ = main_window.set_focus();
            }
            let _ = app.emit_to(
                EventTarget::labeled("background"),
                "recoverGameWindow",
                (),
            );
        }))
        .plugin(
            tauri_plugin_window_state::Builder::default()
                .with_state_flags(StateFlags::POSITION)
                .with_denylist(&[
                    "background",
                    "queryMatchWindow",
                    "recentMatchWindow",
                ])
                .build(),
        )
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}
