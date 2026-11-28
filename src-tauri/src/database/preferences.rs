use super::*;

impl DatabaseState {
    pub(super) async fn get_app_state(&self, key: String) -> Result<Option<Value>, String> {
        Ok(self
            .require_client()
            .await?
            .query_opt("SELECT value FROM app_state WHERE key=$1", &[&key])
            .await
            .map_err(|e| e.to_string())?
            .map(|r| r.get(0)))
    }

    pub(super) async fn set_app_state(&self, key: String, value: Value) -> Result<(), String> {
        self.require_client().await?.execute("INSERT INTO app_state(key,value) VALUES ($1,$2) ON CONFLICT(key) DO UPDATE SET value=EXCLUDED.value, updated_at=NOW()", &[&key,&value]).await.map_err(|e|e.to_string())?;
        Ok(())
    }
}
