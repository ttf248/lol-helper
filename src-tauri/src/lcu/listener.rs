use crate::shaco::utils::process_info::AuthResponse;
use crate::shaco::{model::ws::LcuSubscriptionType, ws};
use futures_util::stream::StreamExt;
use tauri::{AppHandle, Emitter, EventTarget};

pub async fn run_one_session(app: &AppHandle, auth: &AuthResponse) -> Result<(), String> {
    tracing::info!(
        target = "lcu.ws",
        subscription = "/lol-gameflow/v1/gameflow-phase",
        "启动 LCU WebSocket 监听"
    );
    let mut client = ws::LcuWebsocketClient::connect(auth)
        .await
        .map_err(|e| e.to_string())?;
    client
        .subscribe(LcuSubscriptionType::JsonApiEvent(
            "/lol-gameflow/v1/gameflow-phase".to_string(),
        ))
        .await
        .map_err(|e| e.to_string())?;

    const SUMMONER: &str = "/lol-summoner/v1/current-summoner";
    client
        .subscribe(LcuSubscriptionType::JsonApiEvent(SUMMONER.into()))
        .await
        .map_err(|e| e.to_string())?;
    let mut account = None;
    while let Some(event) = client.next().await {
        tracing::trace!(
            target = "lcu.ws",
            event_type = %event.event_type,
            subscription = %event.subscription_type,
            "WS 事件"
        );
        if event.subscription_type.to_string() == "OnJsonApiEvent_lol-summoner_v1_current-summoner"
        {
            let next = event
                .data
                .get("puuid")
                .and_then(|value| value.as_str())
                .map(str::to_owned);
            if account != next {
                account = next;
                let _ = app.emit("lcu_account_changed", ());
            }
            continue;
        }
        if let Err(error) = app.emit_to(
            EventTarget::labeled("background"),
            "client_status",
            event.data,
        ) {
            tracing::warn!(
                target = "lcu.ws",
                error = %error,
                "WS 事件转发到后台失败"
            );
        }
    }
    // 流自然结束视作服务端关闭；走重连流程。
    Ok(())
}
