use super::*;

#[tauri::command]
pub async fn database_status(
    state: tauri::State<'_, DatabaseState>,
) -> Result<DatabaseStatus, String> {
    Ok(state.status().await)
}

#[tauri::command]
pub async fn cache_match_history(
    state: tauri::State<'_, DatabaseState>,
    request: CacheHistoryRequest,
) -> Result<usize, String> {
    state.cache_history(request).await
}

#[tauri::command]
pub async fn get_cached_match_history(
    state: tauri::State<'_, DatabaseState>,
    request: CachedHistoryQuery,
) -> Result<Vec<CachedMatchGame>, String> {
    state.cached_history(request).await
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
    state: tauri::State<'_, DatabaseState>,
    request: CacheGameDetailRequest,
) -> Result<i64, String> {
    state.cache_game_detail(request).await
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
    state: tauri::State<'_, DatabaseState>,
    request: CacheGameSessionRequest,
) -> Result<i64, String> {
    state.cache_game_session(request).await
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
pub async fn get_app_state(state: tauri::State<'_, DatabaseState>, key: String) -> Result<Option<Value>, String> {
    Ok(state.require_client().await?.query_opt("SELECT value FROM app_state WHERE key=$1", &[&key]).await.map_err(|e|e.to_string())?.map(|r|r.get(0)))
}
#[tauri::command]
pub async fn set_app_state(state: tauri::State<'_, DatabaseState>, key: String, value: Value) -> Result<(), String> {
    state.require_client().await?.execute("INSERT INTO app_state(key,value) VALUES ($1,$2) ON CONFLICT(key) DO UPDATE SET value=EXCLUDED.value, updated_at=NOW()", &[&key,&value]).await.map_err(|e|e.to_string())?;
    Ok(())
}
#[tauri::command]
pub async fn get_cached_summoner_fallback(state: tauri::State<'_, DatabaseState>, puuid: Option<String>, summoner_id: Option<i64>) -> Result<Option<CachedSummonerRow>, String> {
    let db = state.require_client().await?;
    let id = match puuid {
        Some(id) => id,
        None if summoner_id.is_some() => match db.query_opt(
            "SELECT puuid FROM (SELECT puuid,0 AS priority,game_id FROM game_detail_participants WHERE summoner_id=$1 AND puuid IS NOT NULL UNION ALL SELECT puuid,1,0 FROM match_players WHERE summoner_id=$1) identified ORDER BY priority, game_id DESC LIMIT 1",
            &[&summoner_id]
        ).await.map_err(|e|e.to_string())? {Some(row) => row.get(0), None => return Ok(None)},
        None => match db.query_opt("SELECT puuid FROM match_participants GROUP BY puuid ORDER BY COUNT(*) DESC, puuid LIMIT 1",&[]).await.map_err(|e|e.to_string())? {
            Some(row) => row.get(0), None => return Ok(None),
        },
    };
    drop(db);
    if let Some(row) = state.get_cached_summoner_by_puuid(id.clone()).await? { return Ok(Some(row)); }
    let db = state.require_client().await?;
    let row = db.query_opt("SELECT puuid, COALESCE(summoner_id,0) AS summoner_id, game_name, tag_line, summoner_name, profile_icon_id, 0::BIGINT AS updated_at_epoch FROM (
        (SELECT puuid,summoner_id,game_name,tag_line,summoner_name,profile_icon_id,0 AS priority FROM game_detail_participants WHERE puuid=$1 ORDER BY game_id DESC LIMIT 1)
        UNION ALL SELECT puuid,summoner_id,NULL,NULL,summoner_name,NULL,1 FROM match_players WHERE puuid=$1
    ) profiles ORDER BY priority LIMIT 1", &[&id]).await.map_err(|e|e.to_string())?;
    row.as_ref().map(DatabaseState::parse_cached_summoner).transpose()
}
#[tauri::command]
pub async fn reconnect_database(state: tauri::State<'_, DatabaseState>) -> Result<DatabaseStatus,String> {
    let _guard = state.schema_lock.lock().await;
    let fresh = DatabaseState::configured();
    let _ = fresh.ensure_schema().await;
    let status = fresh.status.read().await.clone();
    if status.available {
        *state.pool.write().await = fresh.pool.into_inner();
        state.schema_ready.store(true, Ordering::Release);
        state.summary_cache.lock().await.take();
    }
    if !status.available {
        return Err(status.message);
    }
    *state.status.write().await = status.clone();
    Ok(status)
}
#[tauri::command]
pub async fn get_cached_moderation(state: tauri::State<'_, DatabaseState>, platform_id: String, summoner_ids: Vec<i64>) -> Result<Vec<Value>, String> {
    let rows = state.require_client().await?.query("SELECT jsonb_build_object('summonerId',summoner_id,'available',true,'marked',marked,'reportCount',report_count,'blacklistCount',blacklist_count,'positiveCount',positive_count,'records',records) FROM moderation_cache WHERE platform_id=$1 AND summoner_id=ANY($2)", &[&platform_id,&summoner_ids]).await.map_err(|e|e.to_string())?;
    Ok(rows.iter().map(|r|r.get(0)).collect())
}
#[tauri::command]
pub async fn cache_moderation(state: tauri::State<'_, DatabaseState>, platform_id: String, rows: Value) -> Result<(), String> {
    state.require_client().await?.execute(r#"INSERT INTO moderation_cache(platform_id,summoner_id,marked,report_count,blacklist_count,positive_count,records)
        SELECT $1,"summonerId",marked,"reportCount","blacklistCount","positiveCount",records FROM jsonb_to_recordset($2) AS r("summonerId" BIGINT,marked BOOL,"reportCount" INT,"blacklistCount" INT,"positiveCount" INT,records JSONB)
        ON CONFLICT(platform_id,summoner_id) DO UPDATE SET marked=EXCLUDED.marked,report_count=EXCLUDED.report_count,blacklist_count=EXCLUDED.blacklist_count,positive_count=EXCLUDED.positive_count,records=EXCLUDED.records,fetched_at=NOW()"#, &[&platform_id,&rows]).await.map_err(|e|e.to_string())?;
    Ok(())
}
