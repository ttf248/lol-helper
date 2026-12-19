use super::*;
use tauri::Emitter;
use std::sync::atomic::AtomicU64;

static HISTORY_REVISION: AtomicU64 = AtomicU64::new(0);
fn notify_history(app: &tauri::AppHandle, players: Option<std::collections::BTreeSet<String>>, detail: Option<i64>) {
    let revision = HISTORY_REVISION.fetch_add(1, Ordering::Relaxed) + 1;
    if let Err(error) = app.emit("history_changed", serde_json::json!({
        "revision": revision, "players": players, "detail": detail
    })) {
        tracing::warn!(%error, "history notification failed");
    }
}

#[tauri::command]
pub async fn database_status(
    state: tauri::State<'_, DatabaseState>,
) -> Result<DatabaseStatus, String> {
    Ok(state.status().await)
}

#[tauri::command]
pub async fn cache_match_history(
    app: tauri::AppHandle,
    state: tauri::State<'_, DatabaseState>,
    request: CacheHistoryRequest,
) -> Result<usize, String> {
    let players = std::iter::once(request.puuid.clone())
        .chain(request.games.iter().flat_map(|game| game.participants.iter().map(|p| p.puuid.clone())))
        .collect();
    let count = state.cache_history(request).await?;
    notify_history(&app, Some(players), None);
    Ok(count)
}

#[tauri::command]
pub async fn get_cached_match_history(
    state: tauri::State<'_, DatabaseState>,
    request: CachedHistoryQuery,
) -> Result<Vec<CachedMatchGame>, String> {
    state.cached_history(request).await
}

#[tauri::command]
pub async fn get_cached_roster_history(
    state: tauri::State<'_, DatabaseState>,
    request: CachedTeamHistoryQuery,
) -> Result<Vec<CachedMatchGame>, String> {
    state.cached_roster_history(request).await
}

#[tauri::command]
pub async fn get_cached_team_match_history(
    state: tauri::State<'_, DatabaseState>,
    request: CachedTeamHistoryQuery,
) -> Result<Vec<CachedMatchGame>, String> {
    state.cached_team_history(request).await
}

#[tauri::command]
pub async fn database_summary(
    state: tauri::State<'_, DatabaseState>,
) -> Result<DatabaseSummary, String> {
    state.summary().await
}

#[tauri::command]
pub async fn get_cached_player_summary(
    state: tauri::State<'_, DatabaseState>,
    request: CachedPlayerSummaryQuery,
) -> Result<CachedPlayerSummary, String> {
    state.player_summary(request).await
}

#[tauri::command]
pub async fn get_history_analysis_snapshot(
    state: tauri::State<'_, DatabaseState>,
    request: HistoryAnalysisQuery,
) -> Result<HistoryAnalysisSnapshot, String> {
    state.history_analysis_snapshot(request).await
}

#[tauri::command]
pub async fn cache_summoners(
    state: tauri::State<'_, DatabaseState>,
    request: CacheSummonerRequest,
) -> Result<usize, String> {
    state.cache_summoners(request).await
}

#[tauri::command]
pub async fn get_cached_summoner_by_puuid(
    state: tauri::State<'_, DatabaseState>,
    puuid: String,
) -> Result<Option<CachedSummonerRow>, String> {
    state.get_cached_summoner_by_puuid(puuid).await
}

#[tauri::command]
pub async fn get_cached_summoner_by_id(
    state: tauri::State<'_, DatabaseState>,
    summoner_id: i64,
) -> Result<Option<CachedSummonerRow>, String> {
    state.get_cached_summoner_by_id(summoner_id).await
}

#[tauri::command]
pub async fn cache_game_detail(
    app: tauri::AppHandle,
    state: tauri::State<'_, DatabaseState>,
    request: CacheGameDetailRequest,
) -> Result<i64, String> {
    let (id, players) = state.cache_game_detail(request).await?;
    notify_history(&app, Some(players), Some(id));
    Ok(id)
}

#[tauri::command]
pub async fn get_cached_game_detail(
    state: tauri::State<'_, DatabaseState>,
    game_id: i64,
) -> Result<Option<CachedGameDetail>, String> {
    state.get_cached_game_detail(game_id).await
}

#[tauri::command]
pub async fn cache_game_session(
    app: tauri::AppHandle,
    state: tauri::State<'_, DatabaseState>,
    request: CacheGameSessionRequest,
) -> Result<i64, String> {
    let id = state.cache_game_session(request).await?;
    if let Err(error) = app.emit("session_changed", id) {
        tracing::warn!(%error, "session notification failed");
    }
    Ok(id)
}

#[tauri::command]
pub async fn get_cached_session_for_lcu_game_id(
    state: tauri::State<'_, DatabaseState>,
    game_id: i64,
) -> Result<Option<CachedGameSession>, String> {
    state.get_cached_session_for_lcu_game_id(game_id).await
}

#[tauri::command]
pub async fn cache_champion_detail(
    state: tauri::State<'_, DatabaseState>,
    request: CacheChampionDetailRequest,
) -> Result<i32, String> {
    state.cache_champion_detail(request).await
}

#[tauri::command]
pub async fn get_cached_champion_detail(
    state: tauri::State<'_, DatabaseState>,
    champion_id: i32,
) -> Result<Option<CachedChampionDetail>, String> {
    state.get_cached_champion_detail(champion_id).await
}

#[tauri::command]
pub async fn search_cached_summoners(
    state: tauri::State<'_, DatabaseState>,
    request: SearchCachedSummonersQuery,
) -> Result<Vec<CachedSummonerSearchRow>, String> {
    state.search_cached_summoners(request).await
}

#[tauri::command]
pub async fn get_app_state(
    state: tauri::State<'_, DatabaseState>,
    key: String,
) -> Result<Option<Value>, String> {
    state.get_app_state(key).await
}
#[tauri::command]
pub async fn set_app_state(
    state: tauri::State<'_, DatabaseState>,
    key: String,
    value: Value,
) -> Result<(), String> {
    state.set_app_state(key, value).await
}
#[tauri::command]
pub async fn get_cached_summoner_fallback(
    state: tauri::State<'_, DatabaseState>,
    puuid: Option<String>,
    summoner_id: Option<i64>,
) -> Result<Option<CachedSummonerRow>, String> {
    state.get_cached_summoner_fallback(puuid, summoner_id).await
}
#[tauri::command]
pub async fn reconnect_database(
    app: tauri::AppHandle,
    state: tauri::State<'_, DatabaseState>,
) -> Result<DatabaseStatus, String> {
    let status = state.replace_pool(DatabaseState::configured()).await?;
    if status.available { notify_history(&app, None, None); }
    Ok(status)
}
#[tauri::command]
pub async fn get_cached_moderation(
    state: tauri::State<'_, DatabaseState>,
    platform_id: String,
    summoner_ids: Vec<i64>,
) -> Result<Vec<Value>, String> {
    state.get_cached_moderation(platform_id, summoner_ids).await
}
#[tauri::command]
pub async fn cache_moderation(
    state: tauri::State<'_, DatabaseState>,
    platform_id: String,
    rows: Value,
) -> Result<(), String> {
    state.cache_moderation(platform_id, rows).await
}
