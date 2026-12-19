use chrono::{DateTime, Utc};
use deadpool_postgres::{Manager, ManagerConfig, Pool, RecyclingMethod};
use serde_json::{Map, Value};
use std::collections::{HashMap, HashSet};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Arc;
use std::time::{SystemTime, UNIX_EPOCH};
use tokio::sync::{Mutex, RwLock};
use tokio_postgres::{NoTls, Row};

fn mask_puuid(puuid: &str) -> String {
    if puuid.is_empty() {
        return String::new();
    }
    let len = puuid.chars().count();
    if len <= 8 {
        return "<puuid>".to_string();
    }
    let tail: String = puuid
        .chars()
        .rev()
        .take(8)
        .collect::<String>()
        .chars()
        .rev()
        .collect();
    format!("…{tail}")
}

mod analytics;
mod champions;
mod commands;
mod details;
mod history;
mod models;
mod moderation;
mod preferences;
pub use models::*;
mod players;
mod sessions;
pub use commands::*;

const SCHEMA: &str = include_str!("database/schema.sql");
const MIGRATIONS_TO_V5: &str = include_str!("database/migrations.sql");
const MIGRATION_V6: &str = include_str!("database/migration_v6.sql");

fn configured_database_url() -> Option<String> {
    std::env::var("FRANK_DATABASE_URL")
        .ok()
        .filter(|v| !v.trim().is_empty())
        .or_else(|| {
            let path = std::path::PathBuf::from(std::env::var_os("APPDATA")?)
                .join("local-test-lab/db.json");
            let config: Value = serde_json::from_slice(&std::fs::read(path).ok()?).ok()?;
            config
                .get("databaseUrl")
                .or_else(|| config.get("url"))?
                .as_str()
                .map(str::to_owned)
        })
}

pub struct DatabaseState {
    summary_cache: Mutex<Option<(std::time::Instant, DatabaseSummary)>>,
    /// 死号状态标：初始化失败时为 None，请求层短路返回错误。
    pool: RwLock<Option<Arc<Pool>>>,
    status: Arc<RwLock<DatabaseStatus>>,
    /// 建表失败时允许后续 IPC 请求自动重试，而不是永久处于不可用状态。
    schema_ready: Arc<AtomicBool>,
    schema_lock: Arc<Mutex<()>>,
}

impl DatabaseState {
    pub fn configured() -> Self {
        Self::from_url(configured_database_url())
    }

    fn from_url(url: Option<String>) -> Self {
        // Constructing the pool is local. The first schema check opens its connections.
        let pool = url
            .ok_or_else(|| {
                "请配置 FRANK_DATABASE_URL 或 %APPDATA%/local-test-lab/db.json，再点击重连数据库"
                    .to_owned()
            })
            .and_then(|url| {
                url.parse::<tokio_postgres::Config>()
                    .map_err(|_| "数据库连接配置格式有误".to_owned())
            })
            .and_then(|config| {
                let manager = Manager::from_config(
                    config,
                    NoTls,
                    ManagerConfig {
                        recycling_method: RecyclingMethod::Fast,
                    },
                );
                Pool::builder(manager)
                    .max_size(16)
                    .build()
                    .map_err(|error| format!("数据库连接池构建失败: {error}"))
            });
        let message = match &pool {
            Ok(_) => "正在连接 PostgreSQL".to_owned(),
            Err(error) => {
                tracing::error!(target: "db.cache", error = %error, "初始化连接池失败");
                error.clone()
            }
        };
        Self {
            summary_cache: Mutex::new(None),
            pool: RwLock::new(pool.ok().map(Arc::new)),
            status: Arc::new(RwLock::new(DatabaseStatus {
                available: false,
                message,
                checked_at: now_unix(),
            })),
            schema_ready: Arc::new(AtomicBool::new(false)),
            schema_lock: Arc::new(Mutex::new(())),
        }
    }

    async fn apply_schema(pool: &Arc<Pool>) -> Result<(), String> {
        let mut client = pool.get().await.map_err(|error| error.to_string())?;
        // The version row is committed atomically with its DDL and data backfill.
        const CURRENT: i32 = 6;
        const CHECK: &str = "SELECT version FROM schema_migrations WHERE version = $1";
        match client.query_opt(CHECK, &[&CURRENT]).await {
            Ok(Some(_)) => return Ok(()),
            Ok(None) => {}
            Err(error)
                if error.code() == Some(&tokio_postgres::error::SqlState::UNDEFINED_TABLE) => {}
            Err(error) => return Err(error.to_string()),
        }
        let transaction = client
            .transaction()
            .await
            .map_err(|error| error.to_string())?;
        transaction
            .batch_execute(
                "SELECT pg_advisory_xact_lock(72123016);
             CREATE TABLE IF NOT EXISTS schema_migrations (
                 version INTEGER PRIMARY KEY, applied_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
             );",
            )
            .await
            .map_err(|error| error.to_string())?;
        if transaction
            .query_opt(CHECK, &[&CURRENT])
            .await
            .map_err(|error| error.to_string())?
            .is_some()
        {
            return transaction
                .commit()
                .await
                .map_err(|error| error.to_string());
        }
        if transaction
            .query_opt(CHECK, &[&5_i32])
            .await
            .map_err(|error| error.to_string())?
            .is_none()
        {
            transaction
                .batch_execute(SCHEMA)
                .await
                .map_err(|error| error.to_string())?;
            transaction
                .batch_execute(MIGRATIONS_TO_V5)
                .await
                .map_err(|error| error.to_string())?;
        }
        transaction
            .batch_execute(MIGRATION_V6)
            .await
            .map_err(|error| error.to_string())?;
        transaction
            .commit()
            .await
            .map_err(|error| error.to_string())?;
        Ok(())
    }

    pub(crate) async fn ensure_schema(&self) -> Result<(), String> {
        if self.schema_ready.load(Ordering::Acquire) {
            return Ok(());
        }

        let _guard = self.schema_lock.lock().await;
        if self.schema_ready.load(Ordering::Acquire) {
            return Ok(());
        }

        let pool = self
            .pool
            .read()
            .await
            .clone()
            .ok_or_else(|| "数据库连接池未初始化".to_string())?;
        let result = tokio::time::timeout(
            std::time::Duration::from_secs(15),
            Self::apply_schema(&pool),
        )
        .await
        .map_err(|_| "数据库表结构初始化超时（15 秒）".to_string())
        .and_then(|result| result.map_err(|error| format!("数据库表结构初始化失败: {error}")));

        match result {
            Ok(()) => {
                self.schema_ready.store(true, Ordering::Release);
                let mut current = self.status.write().await;
                current.available = true;
                current.message = "PostgreSQL 已连接，缓存表已就绪".to_string();
                current.checked_at = now_unix();
                Ok(())
            }
            Err(error) => {
                let mut current = self.status.write().await;
                current.available = false;
                current.message = error.clone();
                current.checked_at = now_unix();
                tracing::error!(target: "db.cache", error = %error, "数据库表结构自动重试失败");
                Err(error)
            }
        }
    }

    async fn replace_pool(&self, fresh: Self) -> Result<DatabaseStatus, String> {
        let _guard = self.schema_lock.lock().await;
        let _ = fresh.ensure_schema().await;
        let status = fresh.status.read().await.clone();
        if !status.available {
            return Err(status.message);
        }
        *self.pool.write().await = fresh.pool.into_inner();
        *self.status.write().await = status.clone();
        self.schema_ready.store(true, Ordering::Release);
        self.summary_cache.lock().await.take();
        Ok(status)
    }

    pub async fn status(&self) -> DatabaseStatus {
        if !self.schema_ready.load(Ordering::Acquire) {
            let _ = self.ensure_schema().await;
        }
        let mut current = self.status.read().await.clone();
        if self.schema_ready.load(Ordering::Acquire) {
            let pool = self.pool.read().await.clone();
            let health = async {
                let pool = pool.ok_or_else(|| "数据库连接池未初始化".to_owned())?;
                let client = pool.get().await.map_err(|e| e.to_string())?;
                client
                    .query_one("SELECT 1", &[])
                    .await
                    .map_err(|e| e.to_string())
            }
            .await;
            current.available = health.is_ok();
            current.checked_at = now_unix();
            if let Err(error) = health {
                current.message = format!("PostgreSQL 查询失败: {error}");
            }
        }
        current
    }

    /// 从 deadpool_postgres::Pool 借出一条连接。失败时把最近一次
    /// status 文本带回调用方，便于在 IPC 层还原错误。
    async fn require_client(&self) -> Result<deadpool_postgres::Object, String> {
        self.ensure_schema().await?;
        let pool = self.pool.read().await.clone().ok_or_else(|| {
            // 这里不在 async 上下文里，需要先读出 status 文本再返回。
            // try_read 在写入锁持有时立即失败（不阻塞）—— 这里我们只读
            // 已有的 message，不会与初始化路径产生竞态。
            self.status
                .try_read()
                .ok()
                .map(|guard| guard.message.clone())
                .unwrap_or_else(|| "数据库连接池未初始化".to_string())
        })?;
        pool.get().await.map_err(|error| {
            tracing::warn!(
                target: "db.cache",
                error = %error,
                "数据库连接池获取连接失败"
            );
            format!("PostgreSQL 连接不可用: {error}")
        })
    }
}

/// 把 PostgreSQL NOTICE 翻译成中文（保留以便未来 NOTICE 来源接入时直接复用）。
/// 当前 tokio-postgres 0.7 未暴露 notice_handler，故通过 EnvFilter 直接压制
/// `tokio_postgres::connection` 的 info 级 NOTICE（仅英文 `relation X already exists`）。
#[allow(dead_code)]
fn translate_notice(msg: &str) -> String {
    if let Some(name) = extract_after(msg, "relation \"") {
        if msg.contains("already exists") {
            return format!("跳过建表 {}（已存在）", name.trim_end_matches('"'));
        }
    }
    if let Some(name) = extract_after(msg, "index \"") {
        if msg.contains("already exists") {
            return format!("跳过建索引 {}（已存在）", name.trim_end_matches('"'));
        }
    }
    msg.to_string()
}

#[allow(dead_code)]
fn extract_after<'a>(haystack: &'a str, prefix: &str) -> Option<&'a str> {
    let idx = haystack.find(prefix)?;
    Some(&haystack[idx + prefix.len()..])
}

fn now_unix() -> i64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|duration| duration.as_secs() as i64)
        .unwrap_or_default()
}

#[cfg(test)]
mod tests {
    use super::*;
    #[tokio::test]
    async fn failed_reconnect_preserves_pool_and_status() {
        let active = DatabaseState::from_url(Some("host=localhost dbname=fixture".into()));
        let pool = active.pool.read().await.clone().unwrap();
        active.schema_ready.store(true, Ordering::Release);
        active.status.write().await.available = true;
        let error = active
            .replace_pool(DatabaseState::from_url(None))
            .await
            .unwrap_err();
        assert!(error.contains("FRANK_DATABASE_URL"));
        assert!(Arc::ptr_eq(
            &pool,
            active.pool.read().await.as_ref().unwrap()
        ));
        assert!(active.status.read().await.available);
    }
    #[tokio::test]
    #[ignore = "requires a disposable PostgreSQL database"]
    async fn roster_query_plan() {
        let url = std::env::var("FRANK_QA_DATABASE_URL").unwrap();
        let db = DatabaseState::from_url(Some(url));
        db.ensure_schema().await.unwrap();
        let mut client = db.require_client().await.unwrap();
        let tx = client.transaction().await.unwrap();
        tx.batch_execute("
            INSERT INTO matches(game_id, queue_id, mode_key, game_creation, source)
            SELECT i, 420, 'ranked', i, 'qa' FROM generate_series(10001,15000) AS i;
            INSERT INTO match_participants(game_id, puuid, team_id, champion_id, position, win)
            SELECT i, CASE WHEN j = 0 THEN 'player-' || ((i-10001)/500)
                           ELSE 'other-' || i || '-' || j END,
                   CASE WHEN j < 5 THEN 100 ELSE 200 END, j+1, 'TOP', j < 5
              FROM generate_series(10001,15000) AS i CROSS JOIN generate_series(0,9) AS j;
            ANALYZE matches;
            ANALYZE match_participants;
        ").await.unwrap();
        let players: Vec<_> = (0..10).map(|i| format!("player-{i}")).collect();
        let sql = format!("EXPLAIN (ANALYZE, BUFFERS, FORMAT JSON) {}", include_str!("database/roster.sql"));
        let row = tx.query_one(&sql, &[&players, &"ranked", &None::<i32>, &500_i64, &0_i64]).await.unwrap();
        let result: Value = row.get(0);
        let plan = &result[0]["Plan"];
        assert_eq!(plan["Actual Rows"], 5000);
        println!("roster 5000 games, 50000 participants: {} ms, {} shared hits, {} temp blocks",
            result[0]["Execution Time"], plan["Shared Hit Blocks"], plan["Temp Written Blocks"]);
        tx.rollback().await.unwrap();
    }

    #[tokio::test]
    #[ignore = "requires a disposable PostgreSQL database"]
    async fn roster_history_limits_each_player_before_deduplication() {
        let url = std::env::var("FRANK_QA_DATABASE_URL").unwrap();
        let db = DatabaseState::from_url(Some(url));
        db.ensure_schema().await.unwrap();
        let request: CacheHistoryRequest = serde_json::from_value(serde_json::json!({
            "puuid":"qa-a", "modeKey":"ranked",
            "games": (1..=4).map(|id| serde_json::json!({
                "gameId":id, "gameCreation":id, "queueId":420, "modeKey":"ranked","source":"qa",
                "participants": (["qa-a","qa-b"]).iter().take(if id == 4 {1} else {2}).map(|p|
                    serde_json::json!({"puuid":p,"summonerName":"Original","summonerId":123,"teamId":100,"championId":1,"position":"TOP",
                        "kills":1,"deaths":2,"assists":3,"win":true})
                ).collect::<Vec<_>>()
            })).collect::<Vec<_>>()
        })).unwrap();
        db.cache_history(request.clone()).await.unwrap();
        let mut partial = request;
        partial.games.truncate(1);
        partial.games[0].queue_id = 0;
        partial.games[0].mode_key = "other".into();
        partial.games[0].game_creation = 0;
        partial.games[0].participants[0].summoner_id = Some(0);
        partial.games[0].participants[0].summoner_name = Some("   ".into());
        db.cache_history(partial).await.unwrap();
        let original = db.cached_history(CachedHistoryQuery {
            puuid: "qa-a".into(), mode_key: Some("ranked".into()), queue_id: Some(420), offset: 3, limit: 1,
        }).await.unwrap();
        assert_eq!(original[0].game_creation, 1);
        assert_eq!(original[0].participants[0].summoner_id, Some(123));
        assert_eq!(original[0].participants[0].summoner_name.as_deref(), Some("Original"));
        let games = db.cached_roster_history(CachedTeamHistoryQuery {
            puuids: vec!["qa-a".into(), "qa-b".into()], mode_key: Some("ranked".into()), limit: 2,
        }).await.unwrap();
        assert_eq!(games.iter().map(|g| g.game_id).collect::<Vec<_>>(), vec![4,3,2]);
        let page = db.cached_history(CachedHistoryQuery {
            puuid: "qa-b".into(), mode_key: None, queue_id: Some(420), offset: 1, limit: 1,
        }).await.unwrap();
        assert_eq!(page[0].game_id, 2);
    }

    #[tokio::test]
    #[ignore = "requires a disposable PostgreSQL database; run benchmark-startup.py"]
    async fn failed_auth_keeps_active_pool() {
        let url = std::env::var("FRANK_QA_DATABASE_URL").expect("disposable database required");
        let active = DatabaseState::from_url(Some(url.clone()));
        active.ensure_schema().await.unwrap();

        let mut rejected = reqwest::Url::parse(&url).unwrap();
        rejected
            .set_password(Some("invalid-test-password"))
            .unwrap();
        let candidate = DatabaseState::from_url(Some(rejected.to_string()));
        assert!(active.replace_pool(candidate).await.is_err());
        assert!(active.status().await.available);

        let client = active.require_client().await.unwrap();
        let version: i32 = client
            .query_one("SELECT MAX(version) FROM schema_migrations", &[])
            .await
            .unwrap()
            .get(0);
        assert_eq!(version, 6);
    }
}
