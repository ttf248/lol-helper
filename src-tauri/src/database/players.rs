use super::*;

impl DatabaseState {
    /// 合并资料库与历史玩家候选。空关键词按最近出现时间读取。
    pub async fn search_cached_summoners(
        &self,
        request: SearchCachedSummonersQuery,
    ) -> Result<Vec<CachedSummonerSearchRow>, String> {
        let started = std::time::Instant::now();
        let query = request.query.trim();
        let limit = request.limit.unwrap_or(20).clamp(1, 50);

        tracing::info!(
            target: "db.cache",
            op = "search_cached_summoners",
            purpose = "召唤师模糊搜索",
            query_chars = query.chars().count(),
            limit,
            "召唤师模糊搜索发起"
        );

        let client = self.require_client().await?;
        let rows = if query.is_empty() {
            client
                .query(include_str!("recent_players.sql"), &[&limit])
                .await
        } else {
            client
                .query(include_str!("search_players.sql"), &[&query, &limit])
                .await
        }
        .map_err(|error| error.to_string())?;

        let result: Vec<CachedSummonerSearchRow> = rows
            .into_iter()
            .map(|row| CachedSummonerSearchRow {
                puuid: row.get("puuid"),
                summoner_id: row.get("summoner_id"),
                game_name: row.try_get("game_name").ok().flatten(),
                tag_line: row.try_get("tag_line").ok().flatten(),
                display_name: row.try_get("display_name").ok().flatten(),
                summoner_name: row.try_get("summoner_name").ok().flatten(),
                summoner_level: row.try_get("summoner_level").ok().flatten(),
                profile_icon_id: row.try_get("profile_icon_id").ok().flatten(),
                similarity: row.get("sim"),
                profile_source: row.get("profile_source"),
            })
            .collect();

        tracing::info!(
            target: "db.cache",
            op = "search_cached_summoners",
            purpose = "召唤师模糊搜索",
            query_chars = query.chars().count(),
            limit,
            count = result.len(),
            duration_ms = started.elapsed().as_millis() as u64,
            "召唤师模糊搜索完成"
        );
        Ok(result)
    }

    pub async fn cache_summoners(&self, request: CacheSummonerRequest) -> Result<usize, String> {
        let started = std::time::Instant::now();
        if request.summoners.is_empty() {
            return Ok(0);
        }
        tracing::info!(
            target: "db.cache",
            op = "cache_summoners",
            purpose = "将 LCU 召唤师信息写入 PostgreSQL 缓存",
            count = request.summoners.len(),
            "缓存召唤师写入发起"
        );

        let mut client = self.require_client().await?;
        let transaction = client
            .transaction()
            .await
            .map_err(|error| error.to_string())?;

        let payload: Value = serde_json::to_value(&request.summoners)
            .map_err(|error| format!("召唤师缓存序列化失败: {error}"))?;
        transaction
            .execute(
                r#"
                INSERT INTO summoners(
                    puuid, summoner_id, account_id, display_name, internal_name,
                    game_name, tag_line, summoner_name, profile_icon_id,
                    summoner_level, xp_since_last_level, xp_until_next_level,
                    percent_complete_for_next_level, privacy, name_change_flag,
                    reroll_points, updated_at
                )
                SELECT
                    s."puuid",
                    s."summonerId",
                    s."accountId",
                    NULLIF(s."displayName", ''),
                    NULLIF(s."internalName", ''),
                    NULLIF(s."gameName", ''),
                    NULLIF(s."tagLine", ''),
                    COALESCE(NULLIF(s."gameName", ''), NULLIF(s."displayName", ''), NULLIF(s."internalName", '')),
                    s."profileIconId",
                    s."summonerLevel",
                    s."xpSinceLastLevel",
                    s."xpUntilNextLevel",
                    s."percentCompleteForNextLevel",
                    NULLIF(s."privacy", ''),
                    s."nameChangeFlag",
                    s."rerollPoints",
                    NOW()
                FROM jsonb_to_recordset($1::jsonb) AS s(
                    "puuid" TEXT,
                    "summonerId" BIGINT,
                    "accountId" BIGINT,
                    "displayName" TEXT,
                    "internalName" TEXT,
                    "gameName" TEXT,
                    "tagLine" TEXT,
                    "profileIconId" INTEGER,
                    "summonerLevel" BIGINT,
                    "xpSinceLastLevel" BIGINT,
                    "xpUntilNextLevel" BIGINT,
                    "percentCompleteForNextLevel" INTEGER,
                    "privacy" TEXT,
                    "nameChangeFlag" BOOLEAN,
                    "rerollPoints" JSONB
                )
                ON CONFLICT(puuid) DO UPDATE SET
                    summoner_id = EXCLUDED.summoner_id,
                    account_id = EXCLUDED.account_id,
                    display_name = EXCLUDED.display_name,
                    internal_name = EXCLUDED.internal_name,
                    game_name = EXCLUDED.game_name,
                    tag_line = EXCLUDED.tag_line,
                    summoner_name = EXCLUDED.summoner_name,
                    profile_icon_id = EXCLUDED.profile_icon_id,
                    summoner_level = EXCLUDED.summoner_level,
                    xp_since_last_level = EXCLUDED.xp_since_last_level,
                    xp_until_next_level = EXCLUDED.xp_until_next_level,
                    percent_complete_for_next_level = EXCLUDED.percent_complete_for_next_level,
                    privacy = EXCLUDED.privacy,
                    name_change_flag = EXCLUDED.name_change_flag,
                    reroll_points = EXCLUDED.reroll_points,
                    updated_at = NOW()
                "#,
                &[&payload],
            )
            .await
            .map_err(|error| error.to_string())?;

        transaction
            .commit()
            .await
            .map_err(|error| error.to_string())?;
        self.summary_cache.lock().await.take();
        tracing::info!(
            target: "db.cache",
            op = "cache_summoners",
            purpose = "将 LCU 召唤师信息写入 PostgreSQL 缓存",
            count = request.summoners.len(),
            duration_ms = started.elapsed().as_millis() as u64,
            "缓存召唤师已写入"
        );
        Ok(request.summoners.len())
    }

    pub(super) fn parse_cached_summoner(
        row: &tokio_postgres::Row,
    ) -> Result<CachedSummonerRow, String> {
        Ok(CachedSummonerRow {
            puuid: row.get("puuid"),
            summoner_id: row.get("summoner_id"),
            account_id: row.try_get("account_id").ok(),
            display_name: row.try_get("display_name").ok(),
            internal_name: row.try_get("internal_name").ok(),
            game_name: row.try_get("game_name").ok(),
            tag_line: row.try_get("tag_line").ok(),
            summoner_name: row.try_get("summoner_name").ok(),
            profile_icon_id: row.try_get("profile_icon_id").ok(),
            summoner_level: row.try_get("summoner_level").ok(),
            xp_since_last_level: row.try_get("xp_since_last_level").ok(),
            xp_until_next_level: row.try_get("xp_until_next_level").ok(),
            percent_complete_for_next_level: row.try_get("percent_complete_for_next_level").ok(),
            privacy: row.try_get("privacy").ok(),
            name_change_flag: row.try_get("name_change_flag").ok(),
            reroll_points: row.try_get("reroll_points").ok(),
            updated_at: row.get("updated_at_epoch"),
        })
    }

    pub async fn get_cached_summoner_by_puuid(
        &self,
        puuid: String,
    ) -> Result<Option<CachedSummonerRow>, String> {
        if puuid.trim().is_empty() {
            return Ok(None);
        }
        let started = std::time::Instant::now();
        tracing::info!(
            target: "db.cache",
            op = "cached_summoner_by_puuid",
            purpose = "读取 PostgreSQL 召唤师缓存",
            puuid = %mask_puuid(&puuid),
            "读取召唤师缓存发起"
        );
        let client = self.require_client().await?;
        let row = client
            .query_opt(
                "SELECT puuid, summoner_id, account_id, display_name, internal_name,
                        game_name, tag_line, summoner_name, profile_icon_id,
                        summoner_level, xp_since_last_level, xp_until_next_level,
                        percent_complete_for_next_level, privacy, name_change_flag,
                        reroll_points,
                        EXTRACT(EPOCH FROM updated_at)::BIGINT AS updated_at_epoch
                 FROM summoners WHERE puuid = $1",
                &[&puuid],
            )
            .await
            .map_err(|error| error.to_string())?;
        let result = row.as_ref().map(Self::parse_cached_summoner).transpose()?;
        match &result {
            Some(row) => tracing::info!(
                target: "db.cache",
                op = "cached_summoner_by_puuid",
                purpose = "读取 PostgreSQL 召唤师缓存",
                puuid = %mask_puuid(&puuid),
                found = true,
                updated_at = row.updated_at,
                duration_ms = started.elapsed().as_millis() as u64,
                "读取召唤师缓存命中"
            ),
            None => tracing::info!(
                target: "db.cache",
                op = "cached_summoner_by_puuid",
                purpose = "读取 PostgreSQL 召唤师缓存",
                puuid = %mask_puuid(&puuid),
                found = false,
                duration_ms = started.elapsed().as_millis() as u64,
                "读取召唤师缓存未命中"
            ),
        }
        Ok(result)
    }

    pub async fn get_cached_summoner_by_id(
        &self,
        summoner_id: i64,
    ) -> Result<Option<CachedSummonerRow>, String> {
        if summoner_id <= 0 {
            return Ok(None);
        }
        let started = std::time::Instant::now();
        tracing::info!(
            target: "db.cache",
            op = "cached_summoner_by_id",
            purpose = "读取 PostgreSQL 召唤师缓存",
            summoner_id,
            "读取召唤师缓存发起"
        );
        let client = self.require_client().await?;
        let row = client
            .query_opt(
                "SELECT puuid, summoner_id, account_id, display_name, internal_name,
                        game_name, tag_line, summoner_name, profile_icon_id,
                        summoner_level, xp_since_last_level, xp_until_next_level,
                        percent_complete_for_next_level, privacy, name_change_flag,
                        reroll_points,
                        EXTRACT(EPOCH FROM updated_at)::BIGINT AS updated_at_epoch
                 FROM summoners WHERE summoner_id = $1",
                &[&summoner_id],
            )
            .await
            .map_err(|error| error.to_string())?;
        let result = row.as_ref().map(Self::parse_cached_summoner).transpose()?;
        match &result {
            Some(row) => tracing::info!(
                target: "db.cache",
                op = "cached_summoner_by_id",
                purpose = "读取 PostgreSQL 召唤师缓存",
                summoner_id,
                found = true,
                puuid = %mask_puuid(&row.puuid),
                updated_at = row.updated_at,
                duration_ms = started.elapsed().as_millis() as u64,
                "读取召唤师缓存命中"
            ),
            None => tracing::info!(
                target: "db.cache",
                op = "cached_summoner_by_id",
                purpose = "读取 PostgreSQL 召唤师缓存",
                summoner_id,
                found = false,
                duration_ms = started.elapsed().as_millis() as u64,
                "读取召唤师缓存未命中"
            ),
        }
        Ok(result)
    }
}

impl DatabaseState {
    pub(super) async fn get_cached_summoner_fallback(
        &self,
        puuid: Option<String>,
        summoner_id: Option<i64>,
    ) -> Result<Option<CachedSummonerRow>, String> {
        let db = self.require_client().await?;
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
        if let Some(row) = self.get_cached_summoner_by_puuid(id.clone()).await? {
            return Ok(Some(row));
        }
        let db = self.require_client().await?;
        let row = db.query_opt("SELECT puuid, COALESCE(summoner_id,0) AS summoner_id, game_name, tag_line, summoner_name, profile_icon_id, 0::BIGINT AS updated_at_epoch FROM (
        (SELECT puuid,summoner_id,game_name,tag_line,summoner_name,profile_icon_id,0 AS priority FROM game_detail_participants WHERE puuid=$1 ORDER BY game_id DESC LIMIT 1)
        UNION ALL SELECT puuid,summoner_id,NULL,NULL,summoner_name,NULL,1 FROM match_players WHERE puuid=$1
    ) profiles ORDER BY priority LIMIT 1", &[&id]).await.map_err(|e|e.to_string())?;
        row.as_ref()
            .map(DatabaseState::parse_cached_summoner)
            .transpose()
    }
}
