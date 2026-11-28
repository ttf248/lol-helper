use chrono::{DateTime, Utc};
use deadpool_postgres::{Manager, ManagerConfig, Pool, RecyclingMethod};
use serde_json::{Map, Value};
use std::collections::{HashMap, HashSet};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Arc;
use std::time::{SystemTime, UNIX_EPOCH};
use tokio::sync::{Mutex, RwLock};
use tokio_postgres::{NoTls, Row};

pub const DATABASE_URL: &str =
    "postgres://lol:helper@127.0.0.1/lol?sslmode=disable";

/// 始终只打印 puuid 末 8 位，避免完整 puuid 进入日志。
/// 开发环境不再调用此函数（直接打印 puuid 原值，便于排错）。
/// 函数保留以备生产环境回滚后复用。
#[allow(dead_code)]
fn mask_puuid(puuid: &str) -> String {
    if puuid.is_empty() {
        return String::new();
    }
    let len = puuid.chars().count();
    if len <= 8 {
        return puuid.to_string();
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
pub use models::*;
mod players;
mod sessions;
pub use commands::*;

const SCHEMA: &str = include_str!("database/schema.sql");
const MIGRATIONS: &str = include_str!("database/migrations.sql");

#[derive(Debug, Clone)]
struct SelectedHistoryGame {
    game_id: i64,
    game_creation: i64,
    source: String,
    game_duration: Option<i32>,
    champion_id: i32,
    position: String,
    kills: i32,
    deaths: i32,
    assists: i32,
    win: bool,
}

#[derive(Debug, Clone)]
struct DetailHistoryParticipant {
    puuid: String,
    team_id: i32,
    champion_id: i32,
    position: String,
    kills: Option<i32>,
    deaths: Option<i32>,
    assists: Option<i32>,
    win: bool,
    gold_earned: Option<i32>,
    total_damage_to_champions: Option<i32>,
    total_damage_taken: Option<i32>,
    total_minions: Option<i32>,
    neutral_minions: Option<i32>,
    vision_score: Option<i32>,
    first_blood_kill: Option<bool>,
}

#[derive(Debug, Clone)]
struct DetailHistoryTeam {
    team_id: i32,
    dragon_kills: Option<i32>,
    baron_kills: Option<i32>,
    tower_kills: Option<i32>,
    rift_herald_kills: Option<i32>,
    first_tower: Option<bool>,
}

#[derive(Debug, Clone, Default)]
struct MetricAccumulator {
    total: f64,
    count: i64,
    win_total: f64,
    win_count: i64,
    loss_total: f64,
    loss_count: i64,
}

impl MetricAccumulator {
    fn add(&mut self, value: Option<f64>, win: bool) {
        let Some(value) = value.filter(|value| value.is_finite()) else {
            return;
        };
        self.total += value;
        self.count += 1;
        if win {
            self.win_total += value;
            self.win_count += 1;
        } else {
            self.loss_total += value;
            self.loss_count += 1;
        }
    }

    fn average(total: f64, count: i64) -> Option<f64> {
        (count > 0).then(|| total / count as f64)
    }

    fn finish(&self) -> HistoryMetricStat {
        let average = Self::average(self.total, self.count);
        let win_average = Self::average(self.win_total, self.win_count);
        let loss_average = Self::average(self.loss_total, self.loss_count);
        HistoryMetricStat {
            average,
            win_average,
            loss_average,
            delta: win_average.zip(loss_average).map(|(win, loss)| win - loss),
            coverage: self.count,
        }
    }
}

#[derive(Debug, Clone, Default)]
struct HistoryDimensionAccumulator {
    gold: MetricAccumulator,
    taken: MetricAccumulator,
    games: i64,
    wins: i64,
    kda: MetricAccumulator,
    damage_per_minute: MetricAccumulator,
    cs_per_minute: MetricAccumulator,
    vision_per_minute: MetricAccumulator,
    detail_games: i64,
}

impl HistoryDimensionAccumulator {
    fn add(&mut self, win: bool, metrics: &HistoryGameMetrics) {
        self.gold.add(metrics.gold_per_minute,win);
        self.taken.add(metrics.damage_taken_per_minute,win);
        self.games += 1;
        self.wins += i64::from(win);
        self.kda.add(Some(metrics.kda), win);
        self.damage_per_minute.add(metrics.damage_per_minute, win);
        self.cs_per_minute.add(metrics.cs_per_minute, win);
        self.vision_per_minute.add(metrics.vision_per_minute, win);
        if metrics.detail_available {
            self.detail_games += 1;
        }
    }

    fn finish_champion(&self, champion_id: i32) -> HistoryChampionStat {
        HistoryChampionStat {
            gold_per_minute: self.gold.finish().average,
            damage_taken_per_minute: self.taken.finish().average,
            champion_id,
            games: self.games,
            wins: self.wins,
            win_rate: rate(self.wins, self.games),
            average_kda: self.kda.finish().average,
            damage_per_minute: self.damage_per_minute.finish().average,
            cs_per_minute: self.cs_per_minute.finish().average,
            vision_per_minute: self.vision_per_minute.finish().average,
            detail_games: self.detail_games,
        }
    }

    fn finish_position(&self, position: String) -> HistoryPositionStat {
        HistoryPositionStat {
            position,
            games: self.games,
            wins: self.wins,
            win_rate: rate(self.wins, self.games),
            average_kda: self.kda.finish().average,
            damage_per_minute: self.damage_per_minute.finish().average,
            cs_per_minute: self.cs_per_minute.finish().average,
            vision_per_minute: self.vision_per_minute.finish().average,
            detail_games: self.detail_games,
        }
    }
}

#[derive(Debug, Clone, Default)]
struct HistoryGameMetrics {
    kda: f64,
    damage_per_minute: Option<f64>,
    gold_per_minute: Option<f64>,
    cs_per_minute: Option<f64>,
    vision_per_minute: Option<f64>,
    team_damage_share: Option<f64>,
    damage_taken_per_minute: Option<f64>,
    team_objective_score: Option<f64>,
    first_blood_rate: Option<f64>,
    first_tower_rate: Option<f64>,
    detail_available: bool,
}

fn rate(wins: i64, games: i64) -> Option<f64> {
    (games > 0).then(|| (wins as f64 / games as f64) * 100.0)
}

fn row_opt_i32(row: &Row, column: &str) -> Option<i32> {
    row.try_get::<_, Option<i32>>(column).ok().flatten()
}

fn row_opt_bool(row: &Row, column: &str) -> Option<bool> {
    row.try_get::<_, Option<bool>>(column).ok().flatten()
}

fn parse_detail_win(value: Option<&str>) -> bool {
    matches!(
        value.map(|value| value.trim().to_ascii_lowercase()).as_deref(),
        Some("true") | Some("win") | Some("success")
    )
}

fn round_metric(value: Option<f64>) -> Option<f64> {
    value.map(|value| (value * 10.0).round() / 10.0)
}

fn number_value(object: &Value, key: &str) -> Option<i64> {
    object.get(key).and_then(|value| {
        value
            .as_i64()
            .or_else(|| value.as_u64().and_then(|number| i64::try_from(number).ok()))
    })
}

fn string_value(object: &Value, key: &str) -> Option<String> {
    object
        .get(key)
        .and_then(Value::as_str)
        .map(str::trim)
        .filter(|value| !value.is_empty())
        .map(ToString::to_string)
}

fn game_creation_date_value(
    detail: &Value,
    sgp_detail: Option<&Value>,
    game_creation: Option<i64>,
) -> Option<String> {
    string_value(detail, "gameCreationDate")
        .or_else(|| sgp_detail.and_then(|value| string_value(value, "gameCreationDate")))
        .or_else(|| {
            game_creation.and_then(|milliseconds| {
                DateTime::<Utc>::from_timestamp_millis(milliseconds)
                    .map(|date| date.to_rfc3339())
            })
        })
}

fn bool_value(object: &Value, key: &str) -> Option<bool> {
    object.get(key).and_then(|value| {
        value.as_bool().or_else(|| {
            value.as_str().and_then(|text| match text.trim().to_ascii_lowercase().as_str() {
                "true" | "win" | "success" => Some(true),
                "false" | "fail" | "failure" => Some(false),
                _ => None,
            })
        })
    })
}

fn nested_number(object: &Value, parent: &str, key: &str) -> Option<i64> {
    object.get(parent).and_then(|value| number_value(value, key))
}

fn nested_bool(object: &Value, parent: &str, key: &str) -> Option<bool> {
    object.get(parent).and_then(|value| bool_value(value, key))
}

fn nested_nested_number(
    object: &Value,
    parent: &str,
    child: &str,
    key: &str,
) -> Option<i64> {
    object
        .get(parent)
        .and_then(|value| value.get(child))
        .and_then(|value| number_value(value, key))
}

fn nested_nested_bool(
    object: &Value,
    parent: &str,
    child: &str,
    key: &str,
) -> Option<bool> {
    object
        .get(parent)
        .and_then(|value| value.get(child))
        .and_then(|value| bool_value(value, key))
}

fn number_json(value: Option<i64>) -> Value {
    value.map(Value::from).unwrap_or(Value::Null)
}

fn string_json(value: Option<String>) -> Value {
    value.map(Value::String).unwrap_or(Value::Null)
}

fn bool_json(value: Option<bool>) -> Value {
    value.map(Value::Bool).unwrap_or(Value::Null)
}

fn participant_number(participant: &Value, stats: &Value, key: &str) -> Value {
    number_json(number_value(participant, key).or_else(|| number_value(stats, key)))
}

fn participant_bool(participant: &Value, stats: &Value, key: &str) -> Option<bool> {
    bool_value(stats, key).or_else(|| bool_value(participant, key))
}

fn participant_rows(detail: &Value, sgp_detail: Option<&Value>) -> Vec<Value> {
    let payload = sgp_detail.unwrap_or(detail);
    let participants = payload
        .get("participants")
        .and_then(Value::as_array)
        .cloned()
        .unwrap_or_default();
    let identity_map: HashMap<i64, &Value> = payload
        .get("participantIdentities")
        .and_then(Value::as_array)
        .into_iter()
        .flatten()
        .filter_map(|identity| {
            number_value(identity, "participantId").map(|id| (id, identity))
        })
        .collect();

    participants
        .iter()
        .enumerate()
        .filter_map(|(index, participant)| {
            let stats = participant.get("stats").unwrap_or(participant);
            let participant_id = number_value(participant, "participantId")
                .or_else(|| number_value(stats, "participantId"))
                .unwrap_or((index + 1) as i64);
            let identity = identity_map.get(&participant_id).copied();
            let identity_player = identity
                .and_then(|value| value.get("player"))
                .unwrap_or(&Value::Null);
            let puuid = string_value(participant, "puuid")
                .or_else(|| string_value(identity_player, "puuid"))?;
            let team_id = number_value(participant, "teamId")
                .or_else(|| number_value(stats, "teamId"))?;
            let champion_id = number_value(participant, "championId")
                .or_else(|| number_value(stats, "championId"))?;
            let summoner_id = number_value(participant, "summonerId")
                .or_else(|| number_value(identity_player, "summonerId"));
            let account_id = number_value(participant, "accountId")
                .or_else(|| number_value(identity_player, "accountId"));
            let profile_icon_id = number_value(participant, "profileIcon")
                .or_else(|| number_value(participant, "profileIconId"))
                .or_else(|| number_value(identity_player, "profileIcon"));
            let game_name = string_value(participant, "riotIdGameName")
                .or_else(|| string_value(participant, "gameName"))
                .or_else(|| string_value(identity_player, "gameName"));
            let tag_line = string_value(participant, "riotIdTagline")
                .or_else(|| string_value(participant, "tagLine"))
                .or_else(|| string_value(identity_player, "tagLine"));
            let legacy_name = string_value(participant, "summonerName")
                .or_else(|| string_value(identity_player, "summonerName"));
            let summoner_name = game_name
                .as_ref()
                .map(|name| match tag_line.as_ref() {
                    Some(tag) if !name.to_ascii_lowercase().ends_with(
                        &format!("#{}", tag.to_ascii_lowercase()),
                    ) => format!("{name}#{tag}"),
                    _ => name.clone(),
                })
                .or(legacy_name);
            let position = string_value(participant, "teamPosition")
                .or_else(|| string_value(participant, "individualPosition"))
                .or_else(|| string_value(participant, "role"))
                .or_else(|| {
                    participant
                        .get("timeline")
                        .and_then(|timeline| string_value(timeline, "role"))
                })
                .unwrap_or_else(|| "UNKNOWN".to_string());
            let win_bool = participant_bool(participant, stats, "win").unwrap_or(false);
            let puuid_for_identity = puuid.clone();
            let summoner_name_for_identity = summoner_name.clone();

            let mut row = Map::new();
            row.insert("participantId".to_string(), Value::from(participant_id));
            row.insert("puuid".to_string(), Value::String(puuid));
            row.insert("teamId".to_string(), Value::from(team_id));
            row.insert("championId".to_string(), Value::from(champion_id));
            row.insert(
                "spell1Id".to_string(),
                participant_number(participant, stats, "spell1Id"),
            );
            row.insert(
                "spell2Id".to_string(),
                participant_number(participant, stats, "spell2Id"),
            );
            row.insert("accountId".to_string(), number_json(account_id));
            row.insert("summonerId".to_string(), number_json(summoner_id));
            row.insert("profileIconId".to_string(), number_json(profile_icon_id));
            row.insert("summonerName".to_string(), string_json(summoner_name));
            row.insert("gameName".to_string(), string_json(game_name));
            row.insert("tagLine".to_string(), string_json(tag_line));
            row.insert("position".to_string(), Value::String(position));
            row.insert("win".to_string(), Value::String(if win_bool {
                "Win".to_string()
            } else {
                "Fail".to_string()
            }));
            row.insert("winBool".to_string(), Value::Bool(win_bool));

            for key in [
                "champLevel",
                "kills",
                "deaths",
                "assists",
                "item0",
                "item1",
                "item2",
                "item3",
                "item4",
                "item5",
                "item6",
                "goldEarned",
                "goldSpent",
                "physicalDamageDealtToChampions",
                "magicDamageDealtToChampions",
                "trueDamageDealtToChampions",
                "totalDamageDealtToChampions",
                "totalDamageTaken",
                "totalMinionsKilled",
                "neutralMinionsKilled",
                "visionScore",
                "wardsPlaced",
                "perk0",
                "perk1",
                "perk2",
                "perk3",
                "perk4",
                "perk5",
                "perkPrimaryStyle",
                "perkSubStyle",
                "doubleKills",
                "tripleKills",
                "quadraKills",
                "pentaKills",
                "largestKillingSpree",
                "turretKills",
            ] {
                row.insert(key.to_string(), participant_number(participant, stats, key));
            }
            for key in ["firstBloodKill", "firstBloodAssist"] {
                row.insert(
                    key.to_string(),
                    bool_json(participant_bool(participant, stats, key)),
                );
            }

            row.insert(
                "rawStats".to_string(),
                if stats.is_object() {
                    stats.clone()
                } else {
                    Value::Object(Map::new())
                },
            );
            row.insert(
                "rawTimeline".to_string(),
                participant.get("timeline").cloned().unwrap_or(Value::Null),
            );
            row.insert(
                "rawIdentity".to_string(),
                if identity_player.is_object() {
                    identity_player.clone()
                } else {
                    let mut identity_row = Map::new();
                    identity_row.insert(
                        "puuid".to_string(),
                        Value::String(puuid_for_identity),
                    );
                    if let Some(id) = summoner_id {
                        identity_row.insert("summonerId".to_string(), Value::from(id));
                    }
                    if let Some(name) = summoner_name_for_identity {
                        identity_row.insert("summonerName".to_string(), Value::String(name));
                    }
                    Value::Object(identity_row)
                },
            );
            Some(Value::Object(row))
        })
        .collect()
}

fn team_rows(detail: &Value, sgp_detail: Option<&Value>) -> Vec<Value> {
    let payload = sgp_detail.unwrap_or(detail);
    payload
        .get("teams")
        .and_then(Value::as_array)
        .into_iter()
        .flatten()
        .filter_map(|team| {
            let team_id = number_value(team, "teamId")?;
            let mut row = Map::new();
            row.insert("teamId".to_string(), Value::from(team_id));
            row.insert(
                "win".to_string(),
                bool_json(bool_value(team, "win")),
            );
            for (key, objective, objective_key) in [
                ("baronKills", "baron", "kills"),
                ("dragonKills", "dragon", "kills"),
                ("towerKills", "tower", "kills"),
                ("inhibitorKills", "inhibitor", "kills"),
                ("riftHeraldKills", "riftHerald", "kills"),
                ("hordeKills", "horde", "kills"),
                ("vilemawKills", "vilemaw", "kills"),
            ] {
                row.insert(
                    key.to_string(),
                    number_json(number_value(team, key).or_else(|| {
                        nested_nested_number(team, "objectives", objective, objective_key)
                            .or_else(|| nested_number(team, objective, objective_key))
                    })),
                );
            }
            for (key, objective) in [
                ("firstBaron", "baron"),
                ("firstBlood", "champion"),
                ("firstInhibitor", "inhibitor"),
                ("firstTower", "tower"),
            ] {
                row.insert(
                    key.to_string(),
                    bool_json(bool_value(team, key).or_else(|| {
                        nested_nested_bool(team, "objectives", objective, "first")
                            .or_else(|| nested_bool(team, objective, "first"))
                    })),
                );
            }
            row.insert(
                "bans".to_string(),
                team.get("bans")
                    .cloned()
                    .unwrap_or_else(|| Value::Array(Vec::new())),
            );
            row.insert(
                "objectives".to_string(),
                team.get("objectives")
                    .cloned()
                    .unwrap_or_else(|| Value::Object(Map::new())),
            );
            row.insert(
                "feats".to_string(),
                team.get("feats")
                    .cloned()
                    .unwrap_or_else(|| Value::Object(Map::new())),
            );
            Some(Value::Object(row))
        })
        .collect()
}

fn mode_key_for_queue(queue: i32) -> &'static str {
    match queue { 400|430|490 => "match", 420|440 => "ranked", 450 => "aram", 2400|2401 => "hex-aram", _ => "other" }
}
fn supports_position(mode: Option<&str>) -> bool { !matches!(mode, Some("aram" | "hex-aram")) }

#[derive(Default)]
struct Streak { first: Option<bool>, ended: bool, count: i64 }
impl Streak {
    fn record(&mut self, win: bool) {
        self.ended |= *self.first.get_or_insert(win) != win;
        if !self.ended { self.count += 1; }
    }
    fn label(&self) -> &'static str {
        match self.first { Some(true) => "win", Some(false) => "loss", None => "none" }
    }
}

fn configured_database_url() -> String {
    std::env::var("FRANK_DATABASE_URL").ok().filter(|v| !v.trim().is_empty()).or_else(|| {
        let path = std::path::PathBuf::from(std::env::var_os("APPDATA")?).join("local-test-lab/db.json");
        let config: Value = serde_json::from_slice(&std::fs::read(path).ok()?).ok()?;
        config.get("databaseUrl").or_else(|| config.get("url"))?.as_str().map(str::to_owned)
    }).unwrap_or_else(|| DATABASE_URL.into())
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
        // Constructing the pool is local. The first schema check opens its connections.
        let pool = configured_database_url()
            .parse::<tokio_postgres::Config>()
            .map_err(|error| format!("DATABASE_URL 解析失败: {error}"))
            .and_then(|config| {
                let manager = Manager::from_config(config, NoTls, ManagerConfig {
                    recycling_method: RecyclingMethod::Fast,
                });
                Pool::builder(manager).max_size(16).build()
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
        let transaction = client
            .transaction()
            .await
            .map_err(|error| error.to_string())?;
        transaction
            .batch_execute(SCHEMA)
            .await
            .map_err(|error| error.to_string())?;
        transaction
            .batch_execute(MIGRATIONS)
            .await
            .map_err(|error| error.to_string())?;
        transaction.commit().await.map_err(|error| error.to_string())?;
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

        let pool = self.pool.read().await.clone()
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

    pub async fn status(&self) -> DatabaseStatus {
        if !self.schema_ready.load(Ordering::Acquire) {
            let _ = self.ensure_schema().await;
        }
        let mut current = self.status.read().await.clone();
        if current.available {
            if let Some(pool) = self.pool.read().await.clone() {
                match pool.get().await {
                    Ok(client) => {
                        if let Err(error) = client.query_one("SELECT 1", &[]).await {
                            tracing::warn!(
                                target: "db.cache",
                                error = %error,
                                "数据库健康探测失败"
                            );
                            current.available = false;
                            current.message = format!("PostgreSQL 查询失败: {error}");
                            current.checked_at = now_unix();
                            *self.status.write().await = current.clone();
                        }
                    }
                    Err(error) => {
                        tracing::warn!(
                            target: "db.cache",
                            error = %error,
                            "数据库连接获取失败"
                        );
                        current.available = false;
                        current.message = format!("PostgreSQL 连接池耗尽: {error}");
                        current.checked_at = now_unix();
                        *self.status.write().await = current.clone();
                    }
                }
            } else {
                current.available = false;
                current.message = "数据库连接池未初始化".to_string();
                current.checked_at = now_unix();
                *self.status.write().await = current.clone();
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
    #[test] fn streak_stops_at_first_result_flip() {
        for (games,count,label) in [(vec![],0,"none"),(vec![true,true,false,true,true],2,"win"),(vec![false,true,true],1,"loss")] {
            let mut streak = Streak::default();
            for win in games { streak.record(win); }
            assert_eq!((streak.count,streak.label()),(count,label));
        }
    }
    #[test] fn mode_key_inferred_from_queue_id() {
        assert_eq!([2400,420,450].map(mode_key_for_queue),["hex-aram","ranked","aram"]);
    }
    #[test] fn aram_skips_position_insights() {
        assert!(!supports_position(Some("aram"))); assert!(!supports_position(Some("hex-aram"))); assert!(supports_position(Some("ranked")));
    }
}
