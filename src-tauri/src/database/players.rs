use super::*;

impl DatabaseState {

    /// 召唤师模糊搜索：只查询 summoners 表，通过 pg_trgm 的 similarity
    /// 操作符匹配 game_name / tag_line / Riot ID 组合 / summoner_name /
    /// display_name。搜索候选不读取 match_participants，也不计算战绩场数。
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
            query = %query,
            limit,
            "召唤师模糊搜索发起"
        );

        let client = self.require_client().await?;
        let rows = client
            .query(
                r#"
                SELECT * FROM (SELECT DISTINCT ON (puuid) * FROM (
                SELECT summoner.puuid,
                       summoner.summoner_id,
                       summoner.game_name,
                       summoner.tag_line,
                       summoner.display_name,
                       summoner.summoner_name,
                       summoner.summoner_level,
                       summoner.profile_icon_id,
                       GREATEST(
                           similarity(COALESCE(summoner.game_name, ''),     $1),
                           similarity(COALESCE(summoner.tag_line, ''),      $1),
                           similarity(
                               COALESCE(summoner.game_name, '') ||
                               CASE WHEN COALESCE(summoner.tag_line, '') = ''
                                    THEN '' ELSE '#' || summoner.tag_line END,
                               $1
                           ),
                           similarity(COALESCE(summoner.summoner_name, ''), $1),
                           similarity(COALESCE(summoner.display_name, ''),  $1)
                       )::REAL AS sim, 'summoner' AS profile_source, summoner.updated_at
                  FROM summoners AS summoner
                 WHERE (
                       $1 = ''
                    OR summoner.game_name         % $1
                    OR summoner.tag_line          % $1
                   OR (
                       COALESCE(summoner.game_name, '') ||
                       CASE WHEN COALESCE(summoner.tag_line, '') = ''
                            THEN '' ELSE '#' || summoner.tag_line END
                   ) % $1
                   OR summoner.summoner_name     % $1
                   OR summoner.display_name      % $1
                   OR summoner.game_name         ILIKE '%' || $1 || '%'
                   OR summoner.tag_line          ILIKE '%' || $1 || '%'
                   OR (
                       COALESCE(summoner.game_name, '') ||
                       CASE WHEN COALESCE(summoner.tag_line, '') = ''
                            THEN '' ELSE '#' || summoner.tag_line END
                   ) ILIKE '%' || $1 || '%'
                   OR summoner.summoner_name     ILIKE '%' || $1 || '%'
                   OR summoner.display_name      ILIKE '%' || $1 || '%'
                   )
                 UNION ALL
                 SELECT p.puuid, COALESCE(s.summoner_id,p.summoner_id,0), s.game_name, s.tag_line,
                        s.display_name, p.summoner_name, s.summoner_level, s.profile_icon_id,
                        similarity(p.summoner_name,$1), CASE WHEN s.puuid IS NULL THEN 'match_player' ELSE 'summoner' END,
                        p.updated_at
                 FROM match_players p LEFT JOIN summoners s USING (puuid)
                 WHERE ($1 = '' OR p.summoner_name % $1 OR p.summoner_name ILIKE '%' || $1 || '%')
                 ) hits ORDER BY puuid, profile_source DESC, sim DESC
                 ) unique_hits ORDER BY sim DESC, updated_at DESC NULLS LAST, puuid
                 LIMIT $2
                "#,
                &[&query, &limit],
            )
            .await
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
            query = %query,
            limit,
            count = result.len(),
            duration_ms = started.elapsed().as_millis() as u64,
            "召唤师模糊搜索完成"
        );
        Ok(result)
    }

    pub async fn cache_summoners(
        &self,
        request: CacheSummonerRequest,
    ) -> Result<usize, String> {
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

        transaction.commit().await.map_err(|error| error.to_string())?;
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

    pub(super) fn parse_cached_summoner(row: &tokio_postgres::Row) -> Result<CachedSummonerRow, String> {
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
            percent_complete_for_next_level: row
                .try_get("percent_complete_for_next_level")
                .ok(),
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
            puuid = %puuid,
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
        let result = row
            .as_ref()
            .map(Self::parse_cached_summoner)
            .transpose()?;
        match &result {
            Some(row) => tracing::info!(
                target: "db.cache",
                op = "cached_summoner_by_puuid",
                purpose = "读取 PostgreSQL 召唤师缓存",
                puuid = %puuid,
                found = true,
                updated_at = row.updated_at,
                duration_ms = started.elapsed().as_millis() as u64,
                "读取召唤师缓存命中"
            ),
            None => tracing::info!(
                target: "db.cache",
                op = "cached_summoner_by_puuid",
                purpose = "读取 PostgreSQL 召唤师缓存",
                puuid = %puuid,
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
        let result = row
            .as_ref()
            .map(Self::parse_cached_summoner)
            .transpose()?;
        match &result {
            Some(row) => tracing::info!(
                target: "db.cache",
                op = "cached_summoner_by_id",
                purpose = "读取 PostgreSQL 召唤师缓存",
                summoner_id,
                found = true,
                puuid = %row.puuid,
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
