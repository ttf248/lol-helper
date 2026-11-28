use serde::{Deserialize, Serialize};
use std::collections::HashMap;

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DatabaseStatus {
    pub available: bool,
    pub message: String,
    pub checked_at: i64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CachedParticipant {
    pub puuid: String,
    pub summoner_id: Option<i64>,
    pub summoner_name: Option<String>,
    pub team_id: i32,
    pub champion_id: i32,
    pub position: String,
    pub kills: i32,
    pub deaths: i32,
    pub assists: i32,
    pub win: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CachedMatchGame {
    #[serde(default)]
    pub detail_available: bool,
    pub game_id: i64,
    pub game_creation: i64,
    pub queue_id: i32,
    pub mode_key: String,
    pub source: String,
    pub participants: Vec<CachedParticipant>,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CacheHistoryRequest {
    pub puuid: String,
    pub summoner_id: Option<i64>,
    pub summoner_name: Option<String>,
    pub mode_key: String,
    pub games: Vec<CachedMatchGame>,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CachedHistoryQuery {
    pub puuid: String,
    pub queue_id: Option<i32>,
    pub mode_key: Option<String>,
    pub limit: i64,
    #[serde(default)]
    pub offset: i64,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DatabaseModeSummary {
    pub mode_key: String,
    pub matches: i64,
    pub participants: i64,
    pub latest_game_creation: Option<i64>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DatabaseSummary {
    pub total_matches: i64,
    pub total_participants: i64,
    pub total_players: i64,
    pub modes: Vec<DatabaseModeSummary>,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CachedPlayerSummaryQuery {
    pub queue_id: Option<i32>,
    pub puuid: String,
    pub mode_key: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DatabaseSourceSummary {
    pub source: String,
    pub matches: i64,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CachedPlayerSummary {
    pub puuid: String,
    pub mode_key: Option<String>,
    pub matches: i64,
    pub complete_matches: i64,
    pub wins: i64,
    pub latest_game_creation: Option<i64>,
    pub sources: Vec<DatabaseSourceSummary>,
}

/// 当前一支队伍的统一历史证据查询。一次从本地 PG 读取所有成员出现过的
/// 对局，避免前端把逐玩家历史拼接后产生来源顺序或展示上的歧义。
#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CachedTeamHistoryQuery {
    pub puuids: Vec<String>,
    pub mode_key: Option<String>,
    pub limit: i64,
}

/// 历史分析快照请求。分析窗口只允许读取有限数量的最近对局，避免把
/// PostgreSQL 中的长期缓存一次性搬到前端。
#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct HistoryAnalysisQuery {
    pub puuid: String,
    #[serde(default)]
    pub mode_key: Option<String>,
    pub window_size: i64,
    #[serde(default)]
    pub result: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct HistoryMetricStat {
    pub average: Option<f64>,
    pub win_average: Option<f64>,
    pub loss_average: Option<f64>,
    pub delta: Option<f64>,
    pub coverage: i64,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct HistoryMetricSummary {
    pub kda: HistoryMetricStat,
    pub damage_per_minute: HistoryMetricStat,
    pub gold_per_minute: HistoryMetricStat,
    pub cs_per_minute: HistoryMetricStat,
    pub vision_per_minute: HistoryMetricStat,
    pub team_damage_share: HistoryMetricStat,
    pub damage_taken_per_minute: HistoryMetricStat,
    pub team_objective_score: HistoryMetricStat,
    pub first_blood_rate: HistoryMetricStat,
    pub first_tower_rate: HistoryMetricStat,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct HistoryChampionStat {
    pub gold_per_minute: Option<f64>,
    pub damage_taken_per_minute: Option<f64>,
    pub champion_id: i32,
    pub games: i64,
    pub wins: i64,
    pub win_rate: Option<f64>,
    pub average_kda: Option<f64>,
    pub damage_per_minute: Option<f64>,
    pub cs_per_minute: Option<f64>,
    pub vision_per_minute: Option<f64>,
    pub detail_games: i64,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct HistoryPositionStat {
    pub position: String,
    pub games: i64,
    pub wins: i64,
    pub win_rate: Option<f64>,
    pub average_kda: Option<f64>,
    pub damage_per_minute: Option<f64>,
    pub cs_per_minute: Option<f64>,
    pub vision_per_minute: Option<f64>,
    pub detail_games: i64,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct HistoryTrendPoint {
    pub game_id: i64,
    pub game_creation: i64,
    pub champion_id: i32,
    pub position: String,
    pub win: bool,
    pub kda: f64,
    pub damage_per_minute: Option<f64>,
    pub cs_per_minute: Option<f64>,
    pub detail_available: bool,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct HistoryAnalysisInsight {
    pub kind: String,
    pub title: String,
    pub detail: String,
    pub metric: Option<String>,
    pub unit: Option<String>,
    pub champion_id: Option<i32>,
    pub position_key: Option<String>,
    pub delta: Option<f64>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct HistoryAnalysisQuality {
    pub total_games: i64,
    pub detail_games: i64,
    pub complete_games: i64,
    pub base_coverage: f64,
    pub detail_coverage: f64,
    pub metric_coverage: HashMap<String, i64>,
    pub sources: Vec<String>,
    pub latest_game_creation: Option<i64>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct HistoryAnalysisSnapshot {
    pub puuid: String,
    pub mode_key: Option<String>,
    pub window_size: i64,
    pub actual_games: i64,
    pub wins: i64,
    pub losses: i64,
    pub win_rate: Option<f64>,
    pub recent_wins: i64,
    pub recent_games: i64,
    pub previous_wins: i64,
    pub previous_games: i64,
    pub streak_type: String,
    pub streak_count: i64,
    pub trend: Vec<HistoryTrendPoint>,
    pub metrics: HistoryMetricSummary,
    pub champions: Vec<HistoryChampionStat>,
    pub positions: Vec<HistoryPositionStat>,
    pub insights: Vec<HistoryAnalysisInsight>,
    pub quality: HistoryAnalysisQuality,
    pub source: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LcuSummonerInfo {
    pub account_id: i64,
    #[serde(default)]
    pub display_name: String,
    #[serde(default)]
    pub game_name: String,
    #[serde(default)]
    pub internal_name: String,
    #[serde(default)]
    pub name_change_flag: bool,
    #[serde(default)]
    pub percent_complete_for_next_level: i32,
    #[serde(default)]
    pub privacy: String,
    pub profile_icon_id: i32,
    pub puuid: String,
    #[serde(default)]
    pub reroll_points: serde_json::Value,
    pub summoner_id: i64,
    pub summoner_level: i64,
    #[serde(default)]
    pub unnamed: bool,
    #[serde(default)]
    pub xp_since_last_level: i64,
    #[serde(default)]
    pub xp_until_next_level: i64,
    #[serde(default)]
    pub tag_line: String,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CacheSummonerRequest {
    pub summoners: Vec<LcuSummonerInfo>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CachedSummonerRow {
    pub puuid: String,
    pub summoner_id: i64,
    pub account_id: Option<i64>,
    pub display_name: Option<String>,
    pub internal_name: Option<String>,
    pub game_name: Option<String>,
    pub tag_line: Option<String>,
    pub summoner_name: Option<String>,
    pub profile_icon_id: Option<i32>,
    pub summoner_level: Option<i64>,
    pub xp_since_last_level: Option<i64>,
    pub xp_until_next_level: Option<i64>,
    pub percent_complete_for_next_level: Option<i32>,
    pub privacy: Option<String>,
    pub name_change_flag: Option<bool>,
    pub reroll_points: Option<serde_json::Value>,
    pub updated_at: i64,
}

/// 搜索框建议列表的入参。query 已在前端 trim + 小写归一化，
/// limit 默认 20，封顶 50 防止 IPC 单次回包过大。
#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SearchCachedSummonersQuery {
    pub query: String,
    #[serde(default)]
    pub limit: Option<i64>,
}

/// 搜索框建议列表的单条结果。similarity 仅用于数据库内排序，避免把
/// match_participants 的战绩统计带入每次搜索。
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CachedSummonerSearchRow {
    pub profile_source: String,
    pub puuid: String,
    pub summoner_id: i64,
    pub game_name: Option<String>,
    pub tag_line: Option<String>,
    pub display_name: Option<String>,
    pub summoner_name: Option<String>,
    pub summoner_level: Option<i64>,
    pub profile_icon_id: Option<i32>,
    pub similarity: f32,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CacheGameDetailRequest {
    /// LCU /games/{gameId} 的完整响应；作为 raw_payload 落库。
    /// SGP-only 写入时也用作 raw_payload（NOT NULL 约束），同时把 sgp_detail
    /// 同步写入 raw_payload_sgp，使读取路径直接命中 SGP 分支。
    pub detail: serde_json::Value,
    /// 可选：SGP 摘要响应；存在时作为 raw_payload_sgp 落库。
    #[serde(default)]
    pub sgp_detail: Option<serde_json::Value>,
    /// 写入来源标签。`'lcu-game-detail'`（默认）/ `'sgp-summary-full'` /
    /// `'sgp-summary'` 等。默认 `'lcu-game-detail'`。
    #[serde(default)]
    pub source: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CachedGameDetail {
    pub game_id: i64,
    pub game_creation: Option<i64>,
    pub game_duration: Option<i32>,
    pub game_mode: Option<String>,
    pub game_type: Option<String>,
    pub game_version: Option<String>,
    pub map_id: Option<i32>,
    pub platform_id: Option<String>,
    pub season_id: Option<i32>,
    /// LCU /games/{gameId} 完整响应（始终存在）。
    pub raw_payload: serde_json::Value,
    /// SGP 摘要响应（仅当调用方传入时存在）。
    #[serde(skip_serializing_if = "Option::is_none")]
    pub raw_payload_sgp: Option<serde_json::Value>,
    pub source: String,
    pub fetched_at: i64,
}

/// 单局对局内 10 人阵容快照请求。**只在 phase ∈ {PreEndOfGame, EndOfGame}
/// 时调用**，避免游戏中的 gameData.gameId 在切换阶段被改写导致 key 冲突。
#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CacheGameSessionRequest {
    pub game_id: i64,
    pub queue_id: i32,
    pub map_id: Option<i32>,
    pub platform_id: Option<String>,
    pub phase: String,
    pub picks: Vec<SessionPlayerPick>,
}

/// session_player_picks 单行。puuid 必填，其余字段允许 LCU 在加载阶段缺省。
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SessionPlayerPick {
    pub puuid: String,
    #[serde(default)]
    pub summoner_id: Option<i64>,
    #[serde(default)]
    pub summoner_name: Option<String>,
    #[serde(default)]
    pub game_name: Option<String>,
    #[serde(default)]
    pub tag_line: Option<String>,
    #[serde(default)]
    pub profile_icon_id: Option<i32>,
    #[serde(default)]
    pub champion_id: Option<i32>,
    #[serde(default)]
    pub spell1_id: Option<i32>,
    #[serde(default)]
    pub spell2_id: Option<i32>,
    #[serde(default)]
    pub team_id: Option<i32>,
}

/// 读取端返回的单局对局内阵容快照。前端按 teamOne / teamTwo 直接对接
/// SessionTypes.gameData（保持顺序：先 ORDER 后 CHAOS，与 LCU 一致）。
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CachedGameSession {
    pub game_id: i64,
    pub queue_id: i32,
    pub map_id: Option<i32>,
    pub platform_id: Option<String>,
    pub phase: String,
    pub started_at: i64,
    pub picks: Vec<SessionPlayerPickRow>,
}

/// session_player_picks 行的读出形态。team_id 用于前端分边。
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SessionPlayerPickRow {
    pub puuid: String,
    pub summoner_id: Option<i64>,
    pub summoner_name: Option<String>,
    pub game_name: Option<String>,
    pub tag_line: Option<String>,
    pub profile_icon_id: Option<i32>,
    pub champion_id: Option<i32>,
    pub spell1_id: Option<i32>,
    pub spell2_id: Option<i32>,
    pub team_id: Option<i32>,
}

/// 英雄详情请求：来自 `https://game.gtimg.cn/.../hero/{id}.js` 的整包 JSON。
/// `payload` 是网页 JS 响应 `{ hero: {...}, spells: [...] }` 的 JSON 形式。
#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CacheChampionDetailRequest {
    pub champion_id: i32,
    pub payload: serde_json::Value,
}

/// 英雄详情读取返回。`payload` 始终存在（NOT NULL）。
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CachedChampionDetail {
    pub champion_id: i32,
    pub payload: serde_json::Value,
    pub fetched_at: i64,
}
