mod global_key;
mod listener;
pub mod connection;
mod matchlisthanle;

use matchlisthanle::MatchListDetails;

use crate::lcu::global_key::init_global_keyboard;
use crate::shaco::ingame;
use connection::{LcuCommandError, LcuConnectionManager, LcuConnectionSnapshot};
use std::sync::Arc;
use configparser::ini::Ini;
use once_cell::sync::Lazy;
use serde_json::{from_value, Value};
use std::fs;
use std::path::Path;
use std::time::Duration;
use tauri::{AppHandle, State};

type LcuState<'a> = State<'a, Arc<LcuConnectionManager>>;

#[tauri::command]
pub async fn invoke_lcu(app: AppHandle, manager: State<'_, Arc<LcuConnectionManager>>, method: &str, uri: &str, body: &str) -> Result<Value, LcuCommandError> {
    let method = match method {
        "get" => reqwest::Method::GET, "patch" => reqwest::Method::PATCH,
        "post" => reqwest::Method::POST, "delete" => reqwest::Method::DELETE,
        _ => return Err(LcuCommandError { code: "INVALID_METHOD", status: None, retriable: false, message: "未知请求方法".into() }),
    };
    if !uri.starts_with('/') {
        return Err(LcuCommandError { code: "HTTP_ERROR", status: None, retriable: false, message: "需要客户端相对路径".into() });
    }
    let (generation, client) = manager.current_session().await.ok_or_else(LcuCommandError::offline)?;
    match client.request(method.clone(), uri, body).await {
        Ok(value) => Ok(value),
        Err(err) => {
            let error = LcuCommandError::from(err);
            if error.retriable {
                manager.refresh_if_stale(&app, generation).await;
                let (next, client) = manager.current_session().await.ok_or_else(LcuCommandError::offline)?;
                if method == reqwest::Method::GET && next != generation {
                    return client.request(method, uri, body).await.map_err(Into::into);
                }
            }
            Err(error)
        }
    }
}

static SGP_CLIENT: Lazy<Result<reqwest::Client, String>> = Lazy::new(|| {
    let cert = reqwest::Certificate::from_pem(include_bytes!("shaco/riotgames.pem"))
        .map_err(|error| format!("failed to load Riot certificate: {error}"))?;
    reqwest::ClientBuilder::new()
        .no_proxy()
        .add_root_certificate(cert)
        .connect_timeout(Duration::from_secs(10))
        .timeout(Duration::from_secs(20))
        .build()
        .map_err(|error| format!("failed to build SGP HTTP client: {error}"))
});

/// 通过 Rust 的 reqwest 直连 SGP 历史服务。
///
/// Tauri HTTP 插件默认启用系统代理。在部分开发环境中，代理会让 Riot
/// 区域 SGP 的 HTTPS 流式响应一直挂起，前端分页同步就会卡在第二页。
/// 这里明确关闭代理，并把网络超时放在 Rust 请求本身，避免前端请求任务
/// 失去响应后无法可靠取消。
#[derive(serde::Serialize)]
pub struct SgpHttpResponse {
    pub status: u16,
    pub body: String,
}

#[tauri::command]
pub async fn fetch_sgp_match_history(
    url: &str,
    authorization: &str,
) -> Result<SgpHttpResponse, String> {
    let parsed_url = reqwest::Url::parse(url).map_err(|error| format!("invalid SGP URL: {error}"))?;
    let host = parsed_url
        .host_str()
        .ok_or_else(|| "SGP URL has no host".to_string())?;
    let allowed_host = host.ends_with(".lol.qq.com") || host.ends_with(".sgp.pvp.net");
    let allowed_path = parsed_url
        .path()
        .starts_with("/match-history-query/v1/products/lol/player/")
        && parsed_url.path().ends_with("/SUMMARY");
    if parsed_url.scheme() != "https" || !allowed_host || !allowed_path {
        return Err("SGP URL is outside the allowed match-history endpoint".to_string());
    }
    if !authorization.starts_with("Bearer ") {
        return Err("SGP authorization header is invalid".to_string());
    }

    let client = SGP_CLIENT.as_ref().map_err(Clone::clone)?;

    let response = client
        .get(url)
        .header(reqwest::header::USER_AGENT, "LeagueClient/14.3.558.1234 (SGP)")
        .header(reqwest::header::AUTHORIZATION, authorization)
        .header(reqwest::header::ACCEPT, "application/json")
        .header("x-akari-force-stream-collect", "true")
        .header("x-akari-token-type", "entitlements")
        .send()
        .await
        .map_err(|error| {
            let error = error.without_url();
            tracing::warn!(
                target: "lcu.sgp",
                host = parsed_url.host_str(),
                error = %error,
                "SGP Rust HTTP 请求失败"
            );
            format!("SGP request failed: {error}")
        })?;

    let status = response.status().as_u16();
    let body = response
        .text()
        .await
        .map_err(|error| format!("failed to read SGP response: {error}"))?;
    if body.len() > 16 * 1024 * 1024 {
        return Err("SGP response exceeds the 16 MiB safety limit".to_string());
    }

    tracing::info!(
        target: "lcu.sgp",
        host = parsed_url.host_str(),
        status,
        body_bytes = body.len(),
        "SGP Rust HTTP 响应完成"
    );
    Ok(SgpHttpResponse { status, body })
}

#[tauri::command]
pub async fn get_match_list(app: AppHandle, manager: State<'_, Arc<LcuConnectionManager>>, uri: &str) -> Result<MatchListDetails, LcuCommandError> {
    let value = invoke_lcu(app, manager, "get", uri, "").await?;
    from_value(value).map_err(|e| LcuCommandError { code: "HTTP_ERROR", status: None, retriable: false, message: e.to_string() })
}
#[tauri::command]
pub async fn get_lol_region(manager: State<'_, Arc<LcuConnectionManager>>) -> Result<String, String> {
    manager.snapshot().await.region.ok_or_else(|| "客户端未运行".into())
}
#[tauri::command]
pub async fn get_lcu_status(manager: State<'_, Arc<LcuConnectionManager>>) -> Result<LcuConnectionSnapshot, String> {
    Ok(manager.snapshot().await)
}
#[tauri::command]
pub async fn reconnect_lcu(app: AppHandle, manager: State<'_, Arc<LcuConnectionManager>>) -> Result<LcuConnectionSnapshot, String> {
    Ok(manager.refresh_if_stale(&app, manager.snapshot().await.generation).await)
}
#[tauri::command]
pub fn listen_for_client_start(app: AppHandle, manager: LcuState<'_>) {
    manager.ensure_supervisor_running(app);
}
#[tauri::command]
pub fn start_listener(app: AppHandle, manager: LcuState<'_>) {
    manager.ensure_supervisor_running(app);
}

#[tauri::command]
pub async fn is_game_start() -> bool {
    let started = std::time::Instant::now();
    let client = match ingame::IngameClient::new() {
        Ok(client) => client,
        Err(error) => {
            tracing::warn!(
                target: "lcu.cmd",
                error = %error,
                "游戏内客户端初始化失败"
            );
            return false;
        }
    };
    let result = client.active_game_loadingscreen().await;
    let duration_ms = started.elapsed().as_millis() as u64;
    tracing::info!(
        target: "lcu.cmd",
        result,
        duration_ms,
        "游戏内对局开始探测完成"
    );
    result
}

/// 获取游戏内实际加载的全部玩家。gameflow session 在加载阶段可能只返回部分队伍。
#[tauri::command]
pub async fn get_ingame_players(
) -> Result<Vec<crate::shaco::model::ingame::Player>, String> {
    let started = std::time::Instant::now();
    let client = match ingame::IngameClient::new() {
        Ok(client) => client,
        Err(error) => {
            tracing::warn!(
                target: "lcu.cmd",
                error = %error,
                "游戏内客户端初始化失败"
            );
            return Err(error.to_string());
        }
    };
    match client.player_list(None).await {
        Ok(players) => {
            let duration_ms = started.elapsed().as_millis() as u64;
            tracing::info!(
                target: "lcu.cmd",
                count = players.len(),
                duration_ms,
                "游戏内玩家列表获取完成"
            );
            Ok(players)
        }
        Err(error) => {
            tracing::warn!(
                target: "lcu.cmd",
                error = %error,
                "游戏内玩家列表获取失败"
            );
            Err(error.to_string())
        }
    }
}

#[tauri::command]
pub fn init_keyboard(app: AppHandle, manager: State<'_, Arc<LcuConnectionManager>>) {
    if !manager.try_mark_keyboard_started() { return; }
    tracing::info!(
        target: "lcu.cmd",
        "初始化全局键盘监听"
    );
    tauri::async_runtime::spawn_blocking(move || init_global_keyboard(app));
}

#[tauri::command]
pub async fn launch_lol(path: &str) -> Result<(), String> {
    tracing::info!(
        target: "lcu.cmd",
        path = %path,
        "启动 LeagueClient 客户端"
    );
    std::process::Command::new(path)
        .spawn()
        .map(|_| {
            tracing::info!(
                target: "lcu.cmd",
                path = %path,
                "LeagueClient 进程已拉起"
            );
            ()
        })
        .map_err(|e| {
            tracing::error!(
                target: "lcu.cmd",
                path = %path,
                error = %e,
                "LeagueClient 进程拉起失败"
            );
            e.to_string()
        })
}

// 检查是否游戏窗口模式为无边框
#[tauri::command]
pub async fn check_borderless_mode(config_path: &str) -> Result<i32, String> {
    if !Path::new(config_path).exists() {
        tracing::warn!(
            target: "lcu.cmd",
            config_path = %config_path,
            "无边框配置文件不存在"
        );
        return Ok(-1);
    }

    let mut config = Ini::new();
    if let Err(e) = config.load(config_path) {
        tracing::warn!(
            target: "lcu.cmd",
            config_path = %config_path,
            error = %e,
            "无边框配置文件读取失败"
        );
        return Err(format!("读取配置文件失败: {}", e));
    }

    if let Some(mode_str) = config.get("General", "WindowMode") {
        match mode_str.trim().parse::<i32>() {
            Ok(id) => {
                tracing::info!(
                    target: "lcu.cmd",
                    config_path = %config_path,
                    mode = id,
                    "读取无边框窗口模式成功"
                );
                Ok(id)
            }
            Err(_) => {
                tracing::warn!(
                    target: "lcu.cmd",
                    config_path = %config_path,
                    mode_str = %mode_str,
                    "无边框窗口模式字段格式非法"
                );
                Err(format!("配置项格式非法: {}", mode_str))
            }
        }
    } else {
        tracing::warn!(
            target: "lcu.cmd",
            config_path = %config_path,
            "无边框配置缺少 WindowMode 字段"
        );
        Err("配置文件中缺少 WindowMode 项".into())
    }
}

// 设置游戏窗口模式为无边框
#[tauri::command]
pub async fn set_borderless_mode(config_path: &str) -> Result<String, String> {
    tracing::info!(
        target: "lcu.cmd",
        config_path = %config_path,
        "设置游戏为无边框窗口"
    );
    let path = Path::new(config_path);

    if !path.exists() {
        tracing::warn!(
            target: "lcu.cmd",
            config_path = %config_path,
            "无边框配置文件不存在"
        );
        return Err("找不到游戏配置文件，请确认路径是否正确。".into());
    }

    let metadata = match fs::metadata(path) {
        Ok(m) => m,
        Err(e) => {
            tracing::warn!(
                target: "lcu.cmd",
                config_path = %config_path,
                error = %e,
                "无边框配置文件元数据读取失败"
            );
            return Err(e.to_string());
        }
    };
    let mut permissions = metadata.permissions();
    if permissions.readonly() {
        permissions.set_readonly(false);
        if let Err(e) = fs::set_permissions(path, permissions) {
            tracing::warn!(
                target: "lcu.cmd",
                config_path = %config_path,
                error = %e,
                "无边框配置文件权限调整失败"
            );
            return Err(e.to_string());
        }
    }

    let mut config = Ini::new();
    config.set_comment_symbols(&[';', '#']);
    if let Err(e) = config.load(config_path) {
        tracing::warn!(
            target: "lcu.cmd",
            config_path = %config_path,
            error = %e,
            "无边框配置文件重新读取失败"
        );
        return Err(e.to_string());
    }

    config.set("General", "WindowMode", Some("2".to_string()));

    match config.write(config_path) {
        Ok(_) => {
            tracing::info!(
                target: "lcu.cmd",
                config_path = %config_path,
                "无边框窗口模式写入成功"
            );
            Ok("成功设置为无边框模式".into())
        }
        Err(e) => {
            tracing::error!(
                target: "lcu.cmd",
                config_path = %config_path,
                error = %e,
                "无边框窗口模式写入失败"
            );
            Err(format!("写入文件失败: {}", e))
        }
    }
}
