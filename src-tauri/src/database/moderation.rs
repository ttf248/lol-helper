use super::*;

impl DatabaseState {
    pub(super) async fn get_cached_moderation(
        &self,
        platform_id: String,
        summoner_ids: Vec<i64>,
    ) -> Result<Vec<Value>, String> {
        let rows = self.require_client().await?.query("SELECT jsonb_build_object('summonerId',summoner_id,'available',true,'marked',marked,'reportCount',report_count,'blacklistCount',blacklist_count,'positiveCount',positive_count,'records',records) FROM moderation_cache WHERE platform_id=$1 AND summoner_id=ANY($2)", &[&platform_id,&summoner_ids]).await.map_err(|e|e.to_string())?;
        Ok(rows.iter().map(|r| r.get(0)).collect())
    }

    pub(super) async fn cache_moderation(
        &self,
        platform_id: String,
        rows: Value,
    ) -> Result<(), String> {
        self.require_client().await?.execute(r#"INSERT INTO moderation_cache(platform_id,summoner_id,marked,report_count,blacklist_count,positive_count,records)
        SELECT $1,"summonerId",marked,"reportCount","blacklistCount","positiveCount",records FROM jsonb_to_recordset($2) AS r("summonerId" BIGINT,marked BOOL,"reportCount" INT,"blacklistCount" INT,"positiveCount" INT,records JSONB)
        ON CONFLICT(platform_id,summoner_id) DO UPDATE SET marked=EXCLUDED.marked,report_count=EXCLUDED.report_count,blacklist_count=EXCLUDED.blacklist_count,positive_count=EXCLUDED.positive_count,records=EXCLUDED.records,fetched_at=NOW()"#, &[&platform_id,&rows]).await.map_err(|e|e.to_string())?;
        Ok(())
    }
}
