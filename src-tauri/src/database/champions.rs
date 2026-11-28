use super::*;

impl DatabaseState {
    pub async fn cache_champion_detail(
        &self,
        request: CacheChampionDetailRequest,
    ) -> Result<i32, String> {
        let started = std::time::Instant::now();
        let champion_id = request.champion_id;
        if champion_id <= 0 {
            return Err("缓存英雄详情缺少合法 championId".to_string());
        }

        tracing::info!(
            target: "db.cache",
            op = "cache_champion_detail",
            purpose = "将 gtimg.com 英雄详情写入 PostgreSQL 缓存",
            champion_id,
            "缓存英雄详情写入发起"
        );

        let client = self.require_client().await?;
        client
            .execute(
                r#"
                INSERT INTO champion_details(champion_id, payload, fetched_at)
                VALUES($1, $2, NOW())
                ON CONFLICT(champion_id) DO UPDATE SET
                    payload = EXCLUDED.payload,
                    fetched_at = NOW()
                "#,
                &[&champion_id, &request.payload],
            )
            .await
            .map_err(|error| error.to_string())?;

        tracing::info!(
            target: "db.cache",
            op = "cache_champion_detail",
            purpose = "将 gtimg.com 英雄详情写入 PostgreSQL 缓存",
            champion_id,
            duration_ms = started.elapsed().as_millis() as u64,
            "缓存英雄详情已写入"
        );
        Ok(champion_id)
    }

    pub async fn get_cached_champion_detail(
        &self,
        champion_id: i32,
    ) -> Result<Option<CachedChampionDetail>, String> {
        if champion_id <= 0 {
            return Ok(None);
        }
        let started = std::time::Instant::now();
        tracing::info!(
            target: "db.cache",
            op = "cached_champion_detail",
            purpose = "读取 PostgreSQL 英雄详情缓存",
            champion_id,
            "读取英雄详情缓存发起"
        );
        let client = self.require_client().await?;
        let row = client
            .query_opt(
                "SELECT payload,
                        EXTRACT(EPOCH FROM fetched_at)::BIGINT AS fetched_at_epoch
                   FROM champion_details WHERE champion_id = $1",
                &[&champion_id],
            )
            .await
            .map_err(|error| error.to_string())?;
        let result = match row {
            Some(row) => Some(CachedChampionDetail {
                champion_id,
                payload: row.get("payload"),
                fetched_at: row.get("fetched_at_epoch"),
            }),
            None => None,
        };
        match &result {
            Some(detail) => {
                tracing::info!(
                    target: "db.cache",
                    op = "cached_champion_detail",
                    purpose = "读取 PostgreSQL 英雄详情缓存",
                    champion_id,
                    found = true,
                    fetched_at = detail.fetched_at,
                    duration_ms = started.elapsed().as_millis() as u64,
                    "读取英雄详情缓存完成"
                );
            }
            None => {
                tracing::info!(
                    target: "db.cache",
                    op = "cached_champion_detail",
                    purpose = "读取 PostgreSQL 英雄详情缓存",
                    champion_id,
                    found = false,
                    duration_ms = started.elapsed().as_millis() as u64,
                    "读取英雄详情缓存完成（未命中）"
                );
            }
        }
        Ok(result)
    }
}
