use super::*;

impl DatabaseState {
    pub async fn cache_game_detail(
        &self,
        request: CacheGameDetailRequest,
    ) -> Result<i64, String> {
        let started = std::time::Instant::now();
        let game_id = number_value(&request.detail, "gameId")
            .or_else(|| {
                request
                    .sgp_detail
                    .as_ref()
                    .and_then(|detail| number_value(detail, "gameId"))
            })
            .ok_or_else(|| "缓存对局详情缺少 gameId".to_string())?;
        let has_sgp = request.sgp_detail.is_some();
        let source_label = request
            .source
            .clone()
            .unwrap_or_else(|| "lcu-game-detail".to_string());

        tracing::info!(
            target: "db.cache",
            op = "cache_game_detail",
            purpose = "将对局详情（LCU + 可选 SGP）写入 PostgreSQL 缓存",
            game_id,
            has_sgp,
            "缓存对局详情写入发起"
        );

        // SGP-only 请求把 detail 作为 raw_payload 的兼容载荷，同时把它写入
        // raw_payload_sgp；LCU + SGP 请求则保留两份原始响应。
        let detail = &request.detail;
        let sgp_detail = request.sgp_detail.as_ref();
        let game_creation = number_value(detail, "gameCreation")
            .or_else(|| sgp_detail.and_then(|value| number_value(value, "gameCreation")));
        let game_creation_date = game_creation_date_value(detail, sgp_detail, game_creation);
        let game_duration = number_value(detail, "gameDuration")
            .or_else(|| sgp_detail.and_then(|value| number_value(value, "gameDuration")))
            .and_then(|value| i32::try_from(value).ok());
        let game_mode = string_value(detail, "gameMode")
            .or_else(|| sgp_detail.and_then(|value| string_value(value, "gameMode")));
        let game_type = string_value(detail, "gameType")
            .or_else(|| sgp_detail.and_then(|value| string_value(value, "gameType")));
        let game_version = string_value(detail, "gameVersion")
            .or_else(|| sgp_detail.and_then(|value| string_value(value, "gameVersion")));
        let map_id = number_value(detail, "mapId")
            .or_else(|| sgp_detail.and_then(|value| number_value(value, "mapId")))
            .and_then(|value| i32::try_from(value).ok());
        let platform_id = string_value(detail, "platformId")
            .or_else(|| sgp_detail.and_then(|value| string_value(value, "platformId")));
        let season_id = number_value(detail, "seasonId")
            .or_else(|| sgp_detail.and_then(|value| number_value(value, "seasonId")))
            .and_then(|value| i32::try_from(value).ok());
        let queue_id = number_value(detail, "queueId")
            .or_else(|| sgp_detail.and_then(|value| number_value(value, "queueId")))
            .and_then(|value| i32::try_from(value).ok())
            .unwrap_or_default();
        let game_creation_value = game_creation.unwrap_or_default();
        // gameCreationDate 是接口返回的普通字符串，不能直接按
        // TIMESTAMPTZ 参数绑定；先按 TEXT 绑定，再在 SQL 内转换，才能避免
        // 日志里反复出现的 “error serializing parameter 2”（驱动的 0-based
        // 参数索引对应这里的第三个 SQL 参数）。JSONB 则统一使用 Json 包装器。
        let raw_payload = tokio_postgres::types::Json(detail);
        let raw_payload_sgp = sgp_detail.map(tokio_postgres::types::Json);
        let participant_rows = participant_rows(detail, sgp_detail);
        let team_rows = team_rows(detail, sgp_detail);
        let participant_payload = tokio_postgres::types::Json(&participant_rows);
        let team_payload = tokio_postgres::types::Json(&team_rows);

        // 详情可能先于历史列表落库。先补一个最小 matches 父行，后续
        // cache_history 会用真实 mode_key/source/up-to-date participants 覆盖它。
        // 这样 game_details 不会因为外键竞态而整批失败。
        let mut client = self.require_client().await?;
        let transaction = client
            .transaction()
            .await
            .map_err(|error| error.to_string())?;

        // 与 cache_history 保持同样的锁顺序：先锁定/更新玩家，再写 matches。
        // 否则历史批量写入（玩家 -> 对局）与详情写入（对局 -> 玩家）
        // 并发时可能互相等待形成 PostgreSQL deadlock。
        if !participant_rows.is_empty() {
            transaction
                .execute(
                    r#"
                    INSERT INTO match_players(puuid, summoner_id, summoner_name, updated_at)
                    SELECT DISTINCT ON (p.puuid)
                        p.puuid, p."summonerId", p."summonerName", NOW()
                    FROM jsonb_to_recordset($1::jsonb) AS p(
                        puuid TEXT, "summonerId" BIGINT, "summonerName" TEXT
                    )
                    WHERE p.puuid IS NOT NULL AND p.puuid <> ''
                    ORDER BY p.puuid, p."summonerId" NULLS LAST
                    ON CONFLICT(puuid) DO UPDATE SET
                        summoner_id = COALESCE(EXCLUDED.summoner_id, match_players.summoner_id),
                        summoner_name = COALESCE(EXCLUDED.summoner_name, match_players.summoner_name),
                        updated_at = NOW()
                    "#,
                    &[&participant_payload],
                )
                .await
                .map_err(|error| format!("详情玩家缓存写入失败: {error}"))?;
        }

        transaction
            .execute(
                r#"
                INSERT INTO matches(
                    game_id, queue_id, mode_key, game_creation, source, fetched_at
                )
                VALUES($1, $2, $5, $3, $4, NOW())
                ON CONFLICT(game_id) DO UPDATE SET
                    mode_key = CASE WHEN matches.mode_key = 'unknown' OR matches.queue_id = 0 THEN EXCLUDED.mode_key ELSE matches.mode_key END,
                    queue_id = CASE
                        WHEN matches.queue_id = 0 THEN EXCLUDED.queue_id
                        ELSE matches.queue_id
                    END,
                    game_creation = CASE
                        WHEN matches.game_creation = 0 THEN EXCLUDED.game_creation
                        ELSE matches.game_creation
                    END,
                    source = CASE
                        WHEN matches.source = 'unknown' THEN EXCLUDED.source
                        ELSE matches.source
                    END,
                    fetched_at = NOW()
                "#,
                &[
                    &game_id,
                    &queue_id,
                    &game_creation_value,
                    &source_label,
                    &mode_key_for_queue(queue_id),
                ],
            )
            .await
            .map_err(|error| format!("详情父表 matches 写入失败: {error}"))?;

        // 原始载荷和字段化元数据必须在同一个事务中写入。此前详情写入
        // 与 SGP 载荷更新拆成两个事务，任意一步失败都会留下不完整缓存。
        transaction
            .execute(
                r#"
                INSERT INTO game_details(
                    game_id, game_creation, game_creation_date, game_duration,
                    game_mode, game_type, game_version, map_id, platform_id,
                    season_id, raw_payload, raw_payload_sgp, source, fetched_at
                )
                VALUES(
                    $1, $2, NULLIF($3::TEXT, '')::timestamptz, $4, $5, $6, $7, $8, $9, $10,
                    $11, $12, $13, NOW()
                )
                ON CONFLICT(game_id) DO UPDATE SET
                    game_creation = EXCLUDED.game_creation,
                    game_creation_date = EXCLUDED.game_creation_date,
                    game_duration = EXCLUDED.game_duration,
                    game_mode = EXCLUDED.game_mode,
                    game_type = EXCLUDED.game_type,
                    game_version = EXCLUDED.game_version,
                    map_id = EXCLUDED.map_id,
                    platform_id = EXCLUDED.platform_id,
                    season_id = EXCLUDED.season_id,
                    raw_payload = EXCLUDED.raw_payload,
                    raw_payload_sgp = COALESCE(
                        EXCLUDED.raw_payload_sgp,
                        game_details.raw_payload_sgp
                    ),
                    source = CASE
                        WHEN game_details.source LIKE 'sgp%'
                             AND EXCLUDED.source LIKE 'lcu%' THEN 'mixed'
                        ELSE EXCLUDED.source
                    END,
                    fetched_at = NOW()
                "#,
                &[
                    &game_id,
                    &game_creation_value,
                    &game_creation_date,
                    &game_duration,
                    &game_mode,
                    &game_type,
                    &game_version,
                    &map_id,
                    &platform_id,
                    &season_id,
                    &raw_payload,
                    &raw_payload_sgp,
                    &source_label,
                ],
            )
            .await
            .map_err(|error| format!("详情主表 game_details 写入失败: {error}"))?;

        transaction
            .execute(
                "DELETE FROM game_detail_participants WHERE game_id = $1",
                &[&game_id],
            )
            .await
            .map_err(|error| error.to_string())?;
        if !participant_rows.is_empty() {
            transaction
                .execute(
                    r#"
                    INSERT INTO game_detail_participants(
                        game_id, participant_id, puuid, team_id, champion_id,
                        spell1_id, spell2_id, champ_level, kills, deaths, assists,
                        win, item0, item1, item2, item3, item4, item5, item6,
                        gold_earned, gold_spent,
                        physical_damage_dealt_to_champions,
                        magic_damage_dealt_to_champions,
                        true_damage_dealt_to_champions,
                        total_damage_dealt_to_champions, total_damage_taken,
                        total_minions_killed, neutral_minions_killed, vision_score,
                        wards_placed, perk0, perk1, perk2, perk3, perk4, perk5,
                        perk_primary_style, perk_sub_style, first_blood_kill,
                        first_blood_assist, double_kills, triple_kills, quadra_kills,
                        penta_kills, largest_killing_spree, turret_kills, account_id,
                        summoner_id, summoner_name, profile_icon_id, game_name,
                        tag_line, raw_stats, raw_timeline, raw_identity
                    )
                    SELECT
                        $1, p."participantId", p.puuid, p."teamId", p."championId",
                        p."spell1Id", p."spell2Id", p."champLevel", p.kills,
                        p.deaths, p.assists, p.win, p.item0, p.item1, p.item2,
                        p.item3, p.item4, p.item5, p.item6, p."goldEarned",
                        p."goldSpent", p."physicalDamageDealtToChampions",
                        p."magicDamageDealtToChampions", p."trueDamageDealtToChampions",
                        p."totalDamageDealtToChampions", p."totalDamageTaken",
                        p."totalMinionsKilled", p."neutralMinionsKilled",
                        p."visionScore", p."wardsPlaced", p.perk0, p.perk1,
                        p.perk2, p.perk3, p.perk4, p.perk5, p."perkPrimaryStyle",
                        p."perkSubStyle", p."firstBloodKill", p."firstBloodAssist",
                        p."doubleKills", p."tripleKills", p."quadraKills",
                        p."pentaKills", p."largestKillingSpree", p."turretKills",
                        p."accountId", p."summonerId", p."summonerName",
                        p."profileIconId", p."gameName", p."tagLine", p."rawStats",
                        p."rawTimeline", p."rawIdentity"
                    FROM jsonb_to_recordset($2::jsonb) AS p(
                        "participantId" INTEGER, puuid TEXT, "teamId" INTEGER,
                        "championId" INTEGER, "spell1Id" INTEGER, "spell2Id" INTEGER,
                        "champLevel" INTEGER, kills INTEGER, deaths INTEGER,
                        assists INTEGER, win TEXT, item0 INTEGER, item1 INTEGER,
                        item2 INTEGER, item3 INTEGER, item4 INTEGER, item5 INTEGER,
                        item6 INTEGER, "goldEarned" INTEGER, "goldSpent" INTEGER,
                        "physicalDamageDealtToChampions" INTEGER,
                        "magicDamageDealtToChampions" INTEGER,
                        "trueDamageDealtToChampions" INTEGER,
                        "totalDamageDealtToChampions" INTEGER,
                        "totalDamageTaken" INTEGER, "totalMinionsKilled" INTEGER,
                        "neutralMinionsKilled" INTEGER, "visionScore" INTEGER,
                        "wardsPlaced" INTEGER, perk0 INTEGER, perk1 INTEGER,
                        perk2 INTEGER, perk3 INTEGER, perk4 INTEGER, perk5 INTEGER,
                        "perkPrimaryStyle" INTEGER, "perkSubStyle" INTEGER,
                        "firstBloodKill" BOOLEAN, "firstBloodAssist" BOOLEAN,
                        "doubleKills" INTEGER, "tripleKills" INTEGER,
                        "quadraKills" INTEGER, "pentaKills" INTEGER,
                        "largestKillingSpree" INTEGER, "turretKills" INTEGER,
                        "accountId" BIGINT, "summonerId" BIGINT,
                        "summonerName" TEXT, "profileIconId" INTEGER,
                        "gameName" TEXT, "tagLine" TEXT, "rawStats" JSONB,
                        "rawTimeline" JSONB, "rawIdentity" JSONB
                    )
                    "#,
                    &[&game_id, &participant_payload],
                )
                .await
                .map_err(|error| format!("详情参与者明细写入失败: {error}"))?;

            transaction
                .execute(
                    r#"
                    INSERT INTO match_participants(
                        game_id, puuid, summoner_id, summoner_name, team_id,
                        champion_id, position, kills, deaths, assists, win
                    )
                    SELECT
                        $1, p.puuid, p."summonerId", p."summonerName", p."teamId",
                        p."championId", p.position, COALESCE(p.kills, 0),
                        COALESCE(p.deaths, 0), COALESCE(p.assists, 0),
                        COALESCE(p."winBool", false)
                    FROM jsonb_to_recordset($2::jsonb) AS p(
                        puuid TEXT, "summonerId" BIGINT, "summonerName" TEXT,
                        "teamId" INTEGER, "championId" INTEGER, position TEXT,
                        kills INTEGER, deaths INTEGER, assists INTEGER,
                        "winBool" BOOLEAN
                    )
                    WHERE p.puuid IS NOT NULL AND p.puuid <> ''
                    ON CONFLICT(game_id, puuid) DO UPDATE SET
                        summoner_id = EXCLUDED.summoner_id,
                        summoner_name = EXCLUDED.summoner_name,
                        team_id = EXCLUDED.team_id,
                        champion_id = EXCLUDED.champion_id,
                        position = EXCLUDED.position,
                        kills = EXCLUDED.kills,
                        deaths = EXCLUDED.deaths,
                        assists = EXCLUDED.assists,
                        win = EXCLUDED.win
                    "#,
                    &[&game_id, &participant_payload],
                )
                .await
                .map_err(|error| format!("详情历史参与者写入失败: {error}"))?;
        }

        transaction
            .execute(
                "DELETE FROM game_detail_teams WHERE game_id = $1",
                &[&game_id],
            )
            .await
            .map_err(|error| format!("详情队伍旧明细清理失败: {error}"))?;
        if !team_rows.is_empty() {
            transaction
                .execute(
                    r#"
                    INSERT INTO game_detail_teams(
                        game_id, team_id, win, baron_kills, dragon_kills,
                        tower_kills, inhibitor_kills, rift_herald_kills,
                        first_baron, first_blood, first_inhibitor, first_tower,
                        horde_kills, vilemaw_kills, bans, objectives, feats
                    )
                    SELECT
                        $1, t."teamId", t.win, t."baronKills", t."dragonKills",
                        t."towerKills", t."inhibitorKills", t."riftHeraldKills",
                        t."firstBaron", t."firstBlood", t."firstInhibitor",
                        t."firstTower", t."hordeKills", t."vilemawKills",
                        t.bans, t.objectives, t.feats
                    FROM jsonb_to_recordset($2::jsonb) AS t(
                        "teamId" INTEGER, win BOOLEAN, "baronKills" INTEGER,
                        "dragonKills" INTEGER, "towerKills" INTEGER,
                        "inhibitorKills" INTEGER, "riftHeraldKills" INTEGER,
                        "firstBaron" BOOLEAN, "firstBlood" BOOLEAN,
                        "firstInhibitor" BOOLEAN, "firstTower" BOOLEAN,
                        "hordeKills" INTEGER, "vilemawKills" INTEGER,
                        bans JSONB, objectives JSONB, feats JSONB
                    )
                    "#,
                    &[&game_id, &team_payload],
                )
                .await
                .map_err(|error| format!("详情队伍明细写入失败: {error}"))?;
        }

        transaction.commit().await.map_err(|error| error.to_string())?;
        self.summary_cache.lock().await.take();

        tracing::info!(
            target: "db.cache",
            op = "cache_game_detail",
            purpose = "将对局详情（LCU + 可选 SGP）写入 PostgreSQL 缓存",
            game_id,
            has_sgp,
            participants = participant_rows.len(),
            teams = team_rows.len(),
            source = %source_label,
            duration_ms = started.elapsed().as_millis() as u64,
            "缓存对局详情已写入"
        );
        Ok(game_id)
    }

    pub async fn get_cached_game_detail(
        &self,
        game_id: i64,
    ) -> Result<Option<CachedGameDetail>, String> {
        if game_id <= 0 {
            return Ok(None);
        }
        let started = std::time::Instant::now();
        tracing::info!(
            target: "db.cache",
            op = "cached_game_detail",
            purpose = "读取 PostgreSQL 对局详情缓存",
            game_id,
            "读取对局详情缓存发起"
        );
        let client = self.require_client().await?;
        let row = client
            .query_opt(
                "SELECT game_id, game_creation, game_duration, game_mode, game_type,
                        game_version, map_id, platform_id, season_id,
                        raw_payload, raw_payload_sgp, source,
                        EXTRACT(EPOCH FROM fetched_at)::BIGINT AS fetched_at_epoch
                 FROM game_details WHERE game_id = $1",
                &[&game_id],
            )
            .await
            .map_err(|error| error.to_string())?;
        let result = match row {
            Some(row) => Some(CachedGameDetail {
                game_id: row.get("game_id"),
                game_creation: row.try_get("game_creation").ok(),
                game_duration: row.try_get("game_duration").ok(),
                game_mode: row.try_get("game_mode").ok(),
                game_type: row.try_get("game_type").ok(),
                game_version: row.try_get("game_version").ok(),
                map_id: row.try_get("map_id").ok(),
                platform_id: row.try_get("platform_id").ok(),
                season_id: row.try_get("season_id").ok(),
                raw_payload: row.get("raw_payload"),
                raw_payload_sgp: row.try_get("raw_payload_sgp").ok(),
                source: row.get("source"),
                fetched_at: row.get("fetched_at_epoch"),
            }),
            None => None,
        };
        match &result {
            Some(detail) => {
                tracing::info!(
                    target: "db.cache",
                    op = "cached_game_detail",
                    purpose = "读取 PostgreSQL 对局详情缓存",
                    game_id,
                    found = true,
                    source = %detail.source,
                    has_sgp = detail.raw_payload_sgp.is_some(),
                    fetched_at = detail.fetched_at,
                    duration_ms = started.elapsed().as_millis() as u64,
                    "读取对局详情缓存命中"
                );
            }
            None => tracing::info!(
                target: "db.cache",
                op = "cached_game_detail",
                purpose = "读取 PostgreSQL 对局详情缓存",
                game_id,
                found = false,
                duration_ms = started.elapsed().as_millis() as u64,
                "读取对局详情缓存未命中"
            ),
        }
        Ok(result)
    }
}
