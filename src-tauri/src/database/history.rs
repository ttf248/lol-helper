use super::*;

impl DatabaseState {
    pub async fn cache_history(&self, request: CacheHistoryRequest) -> Result<usize, String> {
        let started = std::time::Instant::now();
        if request.puuid.trim().is_empty() || request.mode_key.trim().is_empty() {
            tracing::warn!(
                target: "db.cache",
                op = "cache_history",
                "缓存战绩请求被拒：缺少 puuid 或 modeKey"
            );
            return Err("缓存战绩缺少 puuid 或 modeKey".to_string());
        }

        tracing::info!(
            target: "db.cache",
            op = "cache_history",
            purpose = "将归一化后的历史写入 PostgreSQL 缓存",
            puuid = %mask_puuid(&request.puuid),
            mode_key = %request.mode_key,
            games_count = request.games.len(),
            "缓存历史写入发起"
        );

        let mut client = self.require_client().await?;
        let transaction = client
            .transaction()
            .await
            .map_err(|error| error.to_string())?;

        transaction
            .execute(
                "INSERT INTO match_players(puuid, summoner_id, summoner_name, updated_at)
                 VALUES($1, $2, $3, NOW())
                 ON CONFLICT(puuid) DO UPDATE SET
                   summoner_id = CASE WHEN EXCLUDED.summoner_id > 0 THEN EXCLUDED.summoner_id ELSE match_players.summoner_id END,
                   summoner_name = COALESCE(NULLIF(BTRIM(EXCLUDED.summoner_name), ''), match_players.summoner_name),
                   updated_at = NOW()",
                &[&request.puuid, &request.summoner_id, &request.summoner_name],
            )
            .await
            .map_err(|error| error.to_string())?;

        // 一次请求通常包含几十到上百场、数百名参与者。把整个 payload
        // 交给 PostgreSQL 展开，避免原先“每个对局 + 每个参与者一条 SQL”
        // 带来的上千次往返；仍然保留单事务，任何一步失败都不会留下半批数据。
        let games_json: Value = serde_json::to_value(&request.games)
            .map_err(|error| format!("战绩缓存序列化失败: {error}"))?;
        transaction
            .execute(
                r#"
                WITH game_rows AS (
                    SELECT DISTINCT ON (game."gameId")
                        game."gameId" AS game_id,
                        game."queueId" AS queue_id,
                        game."modeKey" AS mode_key,
                        game."gameCreation" AS game_creation,
                        game.source,
                        game.participants
                    FROM jsonb_to_recordset($1::jsonb) AS game(
                        "gameId" BIGINT,
                        "queueId" INTEGER,
                        "modeKey" TEXT,
                        "gameCreation" BIGINT,
                        source TEXT,
                        participants JSONB
                    )
                    ORDER BY game."gameId", game."gameCreation" DESC
                ), participant_rows AS (
                    SELECT DISTINCT ON (game_rows.game_id, participant.puuid)
                        game_rows.game_id,
                        participant.puuid,
                        participant."summonerId" AS summoner_id,
                        participant."summonerName" AS summoner_name,
                        participant."teamId" AS team_id,
                        participant."championId" AS champion_id,
                        participant.position,
                        participant.kills,
                        participant.deaths,
                        participant.assists,
                        participant.win
                    FROM game_rows
                    CROSS JOIN LATERAL jsonb_to_recordset(game_rows.participants)
                        AS participant(
                            puuid TEXT,
                            "summonerId" BIGINT,
                            "summonerName" TEXT,
                            "teamId" INTEGER,
                            "championId" INTEGER,
                            position TEXT,
                            kills INTEGER,
                            deaths INTEGER,
                            assists INTEGER,
                            win BOOLEAN
                        )
                    WHERE participant.puuid IS NOT NULL
                      AND participant.puuid <> ''
                    ORDER BY game_rows.game_id, participant.puuid
                ), upsert_players AS (
                    INSERT INTO match_players(
                        puuid, summoner_id, summoner_name, updated_at
                    )
                    SELECT DISTINCT ON (puuid)
                        puuid, summoner_id, summoner_name, NOW()
                    FROM participant_rows
                    ORDER BY puuid, summoner_id NULLS LAST
                    ON CONFLICT(puuid) DO UPDATE SET
                        summoner_id = CASE WHEN EXCLUDED.summoner_id > 0 THEN EXCLUDED.summoner_id ELSE match_players.summoner_id END,
                        summoner_name = COALESCE(NULLIF(BTRIM(EXCLUDED.summoner_name), ''), match_players.summoner_name),
                        updated_at = NOW()
                    RETURNING puuid
                ), upsert_matches AS (
                    INSERT INTO matches(
                        game_id, queue_id, mode_key, game_creation, source, fetched_at
                    )
                    SELECT
                        game_id, queue_id, mode_key, game_creation, source, NOW()
                    FROM game_rows
                    ON CONFLICT(game_id) DO UPDATE SET
                        queue_id = EXCLUDED.queue_id,
                        mode_key = EXCLUDED.mode_key,
                        game_creation = EXCLUDED.game_creation,
                        source = EXCLUDED.source,
                        fetched_at = NOW()
                    RETURNING game_id
                )
                INSERT INTO match_participants(
                    game_id, puuid, summoner_id, summoner_name, team_id,
                    champion_id, position, kills, deaths, assists, win
                )
                SELECT
                    participant_rows.game_id,
                    participant_rows.puuid,
                    participant_rows.summoner_id,
                    participant_rows.summoner_name,
                    participant_rows.team_id,
                    participant_rows.champion_id,
                    participant_rows.position,
                    participant_rows.kills,
                    participant_rows.deaths,
                    participant_rows.assists,
                    participant_rows.win
                FROM participant_rows
                JOIN upsert_players
                    ON upsert_players.puuid = participant_rows.puuid
                JOIN upsert_matches
                    ON upsert_matches.game_id = participant_rows.game_id
                ON CONFLICT(game_id, puuid) DO UPDATE SET
                    summoner_id = COALESCE(EXCLUDED.summoner_id, match_participants.summoner_id),
                    summoner_name = COALESCE(NULLIF(EXCLUDED.summoner_name, ''), match_participants.summoner_name),
                    team_id = CASE WHEN EXCLUDED.team_id > 0 THEN EXCLUDED.team_id ELSE match_participants.team_id END,
                    champion_id = CASE WHEN EXCLUDED.champion_id > 0 THEN EXCLUDED.champion_id ELSE match_participants.champion_id END,
                    position = CASE
                        WHEN NULLIF(UPPER(EXCLUDED.position), '') IS NOT NULL
                             AND UPPER(EXCLUDED.position) NOT IN ('UNKNOWN', 'INVALID', 'NONE')
                        THEN EXCLUDED.position
                        ELSE match_participants.position
                    END,
                    kills = EXCLUDED.kills,
                    deaths = EXCLUDED.deaths,
                    assists = EXCLUDED.assists,
                    win = EXCLUDED.win
                "#,
                &[&games_json],
            )
            .await
            .map_err(|error| error.to_string())?;

        transaction.commit().await.map_err(|error| error.to_string())?;
        self.summary_cache.lock().await.take();

        tracing::info!(
            target: "db.cache",
            op = "cache_history",
            purpose = "将归一化后的历史写入 PostgreSQL 缓存",
            puuid = %mask_puuid(&request.puuid),
            mode_key = %request.mode_key,
            cached_games = request.games.len(),
            duration_ms = started.elapsed().as_millis() as u64,
            "缓存历史已写入"
        );
        Ok(request.games.len())
    }

    pub async fn cached_history(
        &self,
        request: CachedHistoryQuery,
    ) -> Result<Vec<CachedMatchGame>, String> {
        let started = std::time::Instant::now();
        tracing::info!(
            target: "db.cache",
            op = "cached_history",
            purpose = "读取 PostgreSQL 缓存历史",
            puuid = %mask_puuid(&request.puuid),
            mode_key = ?request.mode_key,
            queue_id = ?request.queue_id,
            limit = request.limit,
            offset = request.offset,
            "读取缓存历史发起"
        );
        let client = self.require_client().await?;
        // 缓存读取上限：足够覆盖一个玩家跨赛季的全部历史；首页历史分析
        // 需要一次性读取该 puuid 在某 mode 下的全部缓存对局，避免多次翻页。
        let limit = request.limit.clamp(1, 5000);
        let offset = request.offset.max(0);
        let rows = client
            .query(
                "WITH selected_matches AS (
                     SELECT m.game_id, m.game_creation, m.queue_id, m.mode_key, m.source
                     FROM matches m
                     JOIN match_participants target
                       ON target.game_id = m.game_id
                      AND target.puuid = $1
                     WHERE (
                            $2::TEXT IS NULL
                         OR m.mode_key = $2
                         OR ($2 = 'match' AND m.queue_id IN (400, 430, 490))
                         OR ($2 = 'ranked' AND m.queue_id IN (420, 440))
                         OR ($2 = 'aram' AND m.queue_id IN (450))
                         OR ($2 = 'hex-aram' AND m.queue_id IN (2400, 2401))
                         OR ($2 = 'other' AND m.queue_id NOT IN (400, 430, 490, 420, 440, 450, 2400, 2401))
                     )
                       AND ($3::INTEGER IS NULL OR m.queue_id = $3)
                     ORDER BY m.game_creation DESC, m.game_id DESC
                     LIMIT $4 OFFSET $5
                 )
                 SELECT selected_matches.game_id, selected_matches.game_creation,
                        selected_matches.queue_id, selected_matches.mode_key,
                        selected_matches.source,
                        EXISTS(SELECT 1 FROM game_details d WHERE d.game_id = selected_matches.game_id) AS detail_available,
                        COALESCE(
                            jsonb_agg(
                                jsonb_build_object(
                                    'puuid', p.puuid,
                                    'summonerId', p.summoner_id,
                                    'summonerName', p.summoner_name,
                                    'teamId', p.team_id,
                                    'championId', p.champion_id,
                                    'position', p.position,
                                    'kills', p.kills,
                                    'deaths', p.deaths,
                                    'assists', p.assists,
                                    'win', p.win
                                ) ORDER BY p.puuid
                            ) FILTER (WHERE p.puuid IS NOT NULL),
                            '[]'::jsonb
                        ) AS participants
                 FROM selected_matches
                 JOIN match_participants p ON p.game_id = selected_matches.game_id
                 GROUP BY selected_matches.game_id, selected_matches.game_creation,
                          selected_matches.queue_id, selected_matches.mode_key,
                          selected_matches.source
                 ORDER BY selected_matches.game_creation DESC, selected_matches.game_id DESC",
                &[
                    &request.puuid,
                    &request.mode_key,
                    &request.queue_id,
                    &limit,
                    &offset,
                ],
            )
            .await
            .map_err(|error| error.to_string())?;

        let result: Result<Vec<CachedMatchGame>, String> = rows
            .into_iter()
            .map(|row| {
                let participants_value: Value = row.get("participants");
                let participants = serde_json::from_value(participants_value)
                    .map_err(|error| format!("缓存参与者解析失败: {error}"))?;
                Ok(CachedMatchGame {
                    detail_available: row.get("detail_available"),
                    game_id: row.get("game_id"),
                    game_creation: row.get("game_creation"),
                    queue_id: row.get("queue_id"),
                    mode_key: row.get("mode_key"),
                    source: row.get("source"),
                    participants,
                })
            })
            .collect();

        match &result {
            Ok(games) => tracing::info!(
                target: "db.cache",
                op = "cached_history",
                purpose = "读取 PostgreSQL 缓存历史",
                puuid = %mask_puuid(&request.puuid),
                mode_key = ?request.mode_key,
                queue_id = ?request.queue_id,
                limit,
                offset,
                count = games.len(),
                duration_ms = started.elapsed().as_millis() as u64,

                "读取缓存历史成功"
            ),
            Err(error) => tracing::warn!(
                target: "db.cache",
                op = "cached_history",
                purpose = "读取 PostgreSQL 缓存历史",
                puuid = %mask_puuid(&request.puuid),
                mode_key = ?request.mode_key,
                queue_id = ?request.queue_id,
                error = %error,
                duration_ms = started.elapsed().as_millis() as u64,
                "读取缓存历史失败"
            ),
        }
        result
    }

    pub async fn cached_team_history(
        &self,
        request: CachedTeamHistoryQuery,
    ) -> Result<Vec<CachedMatchGame>, String> {
        let puuids: Vec<String> = request
            .puuids
            .into_iter()
            .filter(|puuid| !puuid.trim().is_empty())
            .collect();
        if puuids.len() < 2 {
            return Ok(Vec::new());
        }
        let limit = request.limit.clamp(1, 500);
        let client = self.require_client().await?;
        let rows = client
            .query(
                "WITH candidate_games AS (
                     SELECT DISTINCT target.game_id
                       FROM match_participants target
                      WHERE target.puuid = ANY($1::TEXT[])
                 ), selected_matches AS (
                     SELECT m.game_id, m.game_creation, m.queue_id, m.mode_key, m.source
                       FROM candidate_games cg
                       JOIN matches m ON m.game_id = cg.game_id
                      WHERE (
                               $2::TEXT IS NULL
                            OR m.mode_key = $2
                            OR ($2 = 'match' AND m.queue_id IN (400, 430, 490))
                            OR ($2 = 'ranked' AND m.queue_id IN (420, 440))
                            OR ($2 = 'aram' AND m.queue_id IN (450))
                            OR ($2 = 'hex-aram' AND m.queue_id IN (2400, 2401))
                            OR ($2 = 'other' AND m.queue_id NOT IN (400, 430, 490, 420, 440, 450, 2400, 2401))
                        )
                      ORDER BY m.game_creation DESC, m.game_id DESC
                      LIMIT $3
                 )
                 SELECT selected_matches.game_id, selected_matches.game_creation,
                        selected_matches.queue_id, selected_matches.mode_key,
                        selected_matches.source,
                        EXISTS(SELECT 1 FROM game_details d WHERE d.game_id = selected_matches.game_id) AS detail_available,
                        COALESCE(
                            jsonb_agg(
                                jsonb_build_object(
                                    'puuid', p.puuid,
                                    'summonerId', p.summoner_id,
                                    'summonerName', p.summoner_name,
                                    'teamId', p.team_id,
                                    'championId', p.champion_id,
                                    'position', p.position,
                                    'kills', p.kills,
                                    'deaths', p.deaths,
                                    'assists', p.assists,
                                    'win', p.win
                                ) ORDER BY p.puuid
                            ) FILTER (WHERE p.puuid IS NOT NULL),
                            '[]'::jsonb
                        ) AS participants
                   FROM selected_matches
                   JOIN match_participants p ON p.game_id = selected_matches.game_id
                  GROUP BY selected_matches.game_id, selected_matches.game_creation,
                           selected_matches.queue_id, selected_matches.mode_key,
                           selected_matches.source
                  ORDER BY selected_matches.game_creation DESC, selected_matches.game_id DESC",
                &[&puuids, &request.mode_key, &limit],
            )
            .await
            .map_err(|error| error.to_string())?;

        rows.into_iter()
            .map(|row| {
                let participants_value: Value = row.get("participants");
                Ok(CachedMatchGame {
                    detail_available: row.get("detail_available"),
                    game_id: row.get("game_id"),
                    game_creation: row.get("game_creation"),
                    queue_id: row.get("queue_id"),
                    mode_key: row.get("mode_key"),
                    source: row.get("source"),
                    participants: serde_json::from_value(participants_value)
                        .map_err(|error| format!("团队缓存参与者解析失败: {error}"))?,
                })
            })
            .collect()
    }

    pub async fn summary(&self) -> Result<DatabaseSummary, String> {
        let started = std::time::Instant::now();
        tracing::info!(
            target: "db.cache",
            op = "summary",
            purpose = "读取 PostgreSQL 全局汇总",
            "读取全局汇总发起"
        );
        let client = self.require_client().await?;
        let mut cache = self.summary_cache.lock().await;
        if let Some((time,value)) = cache.as_ref() {
            if time.elapsed().as_secs() < 15 { return Ok(value.clone()); }
        }
        let rows = client
            .query(
                "SELECT modes.*, players.total
                 FROM (SELECT COUNT(*) AS total FROM match_players) players
                 LEFT JOIN (
                     SELECT m.mode_key, COUNT(DISTINCT m.game_id) AS games,
                            COUNT(p.puuid) AS participants, MAX(m.game_creation) AS latest
                     FROM matches m LEFT JOIN match_participants p ON p.game_id = m.game_id
                     GROUP BY m.mode_key
                 ) modes ON TRUE
                 ORDER BY modes.games DESC NULLS LAST",
                &[],
            )
            .await
            .map_err(|error| error.to_string())?;
        let total_players = rows.first().map(|r| r.get(4)).unwrap_or(0);
        let modes: Vec<DatabaseModeSummary> = rows
            .into_iter()
            .filter_map(|row| Some(DatabaseModeSummary {
                mode_key: row.get::<_, Option<String>>(0)?,
                matches: row.get(1),
                participants: row.get(2),
                latest_game_creation: row.get(3),
            }))
            .collect();

        let result = DatabaseSummary {
            total_matches: modes.iter().map(|m| m.matches).sum(),
            total_participants: modes.iter().map(|m| m.participants).sum(),
            total_players,
            modes,
        };
        tracing::info!(
            target: "db.cache",
            op = "summary",
            purpose = "读取 PostgreSQL 全局汇总",
            total_matches = result.total_matches,
            total_participants = result.total_participants,
            total_players = result.total_players,
            modes = result.modes.len(),
            duration_ms = started.elapsed().as_millis() as u64,
            "读取全局汇总成功"
        );
        *cache = Some((std::time::Instant::now(), result.clone()));
        Ok(result)
    }

    pub async fn player_summary(
        &self,
        request: CachedPlayerSummaryQuery,
    ) -> Result<CachedPlayerSummary, String> {
        let started = std::time::Instant::now();
        if request.puuid.trim().is_empty() {
            tracing::warn!(
                target: "db.cache",
                op = "player_summary",
                "玩家汇总请求被拒：缺少 puuid"
            );
            return Err("查询缓存汇总缺少 puuid".to_string());
        }

        tracing::info!(
            target: "db.cache",
            op = "player_summary",
            purpose = "读取玩家级 PostgreSQL 缓存汇总",
            puuid = %mask_puuid(&request.puuid),
            mode_key = ?request.mode_key,
            "读取玩家汇总发起"
        );
        let client = self.require_client().await?;
        let summary_row = client
            .query_one(
                "WITH player_matches AS (
                     SELECT m.game_id, m.game_creation, m.queue_id, target.win
                     FROM matches m
                     JOIN match_participants target
                       ON target.game_id = m.game_id
                      AND target.puuid = $1
                     WHERE ($3::INTEGER IS NULL OR m.queue_id = $3) AND (
                            $2::TEXT IS NULL
                         OR m.mode_key = $2
                         OR ($2 = 'match' AND m.queue_id IN (400, 430, 490))
                         OR ($2 = 'ranked' AND m.queue_id IN (420, 440))
                         OR ($2 = 'aram' AND m.queue_id IN (450))
                         OR ($2 = 'hex-aram' AND m.queue_id IN (2400, 2401))
                         OR ($2 = 'other' AND m.queue_id NOT IN (400, 430, 490, 420, 440, 450, 2400, 2401))
                     )
                 ), roster_counts AS (
                     SELECT game_id,
                            COUNT(*) AS participant_count,
                            COUNT(DISTINCT puuid) AS unique_puuid_count,
                            COUNT(*) FILTER (WHERE team_id = 100) AS team_100_count,
                            COUNT(*) FILTER (WHERE team_id = 200) AS team_200_count
                     FROM match_participants
                     WHERE game_id IN (SELECT game_id FROM player_matches)
                     GROUP BY game_id
                 )
                 SELECT COUNT(*)::BIGINT,
                        COUNT(*) FILTER (
                            WHERE player_matches.queue_id IN (400, 420, 430, 440, 450, 490, 2400, 2401)
                              AND COALESCE(roster_counts.participant_count, 0) = 10
                              AND COALESCE(roster_counts.unique_puuid_count, 0) = 10
                              AND COALESCE(roster_counts.team_100_count, 0) = 5
                              AND COALESCE(roster_counts.team_200_count, 0) = 5
                        )::BIGINT,
                        COALESCE(SUM(CASE WHEN player_matches.win THEN 1 ELSE 0 END), 0)::BIGINT,
                        MAX(player_matches.game_creation)
                 FROM player_matches
                 LEFT JOIN roster_counts
                   ON roster_counts.game_id = player_matches.game_id",
                &[&request.puuid, &request.mode_key, &request.queue_id],
            )
            .await
            .map_err(|error| error.to_string())?;
        let source_rows = client
            .query(
                "SELECT m.source, COUNT(DISTINCT m.game_id)::BIGINT
                 FROM matches m
                 JOIN match_participants target
                   ON target.game_id = m.game_id
                  AND target.puuid = $1
                 WHERE ($3::INTEGER IS NULL OR m.queue_id = $3) AND (
                        $2::TEXT IS NULL
                     OR m.mode_key = $2
                     OR ($2 = 'match' AND m.queue_id IN (400, 430, 490))
                     OR ($2 = 'ranked' AND m.queue_id IN (420, 440))
                     OR ($2 = 'aram' AND m.queue_id IN (450))
                     OR ($2 = 'hex-aram' AND m.queue_id IN (2400, 2401))
                     OR ($2 = 'other' AND m.queue_id NOT IN (400, 430, 490, 420, 440, 450, 2400, 2401))
                 )
                 GROUP BY m.source
                 ORDER BY COUNT(DISTINCT m.game_id) DESC, m.source",
                &[&request.puuid, &request.mode_key, &request.queue_id],
            )
            .await
            .map_err(|error| error.to_string())?;

        let result = CachedPlayerSummary {
            puuid: request.puuid,
            mode_key: request.mode_key,
            matches: summary_row.get(0),
            complete_matches: summary_row.get(1),
            wins: summary_row.get(2),
            latest_game_creation: summary_row.get(3),
            sources: source_rows
                .into_iter()
                .map(|row| DatabaseSourceSummary {
                    source: row.get(0),
                    matches: row.get(1),
                })
                .collect(),
        };
        tracing::info!(
            target: "db.cache",
            op = "player_summary",
            purpose = "读取玩家级 PostgreSQL 缓存汇总",
            puuid = %mask_puuid(&result.puuid),
            mode_key = ?result.mode_key,
            matches = result.matches,
            complete_matches = result.complete_matches,
            wins = result.wins,
            sources = result.sources.len(),
            duration_ms = started.elapsed().as_millis() as u64,
            "读取玩家汇总成功"
        );
        Ok(result)
    }
}
