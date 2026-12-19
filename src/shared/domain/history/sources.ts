export type MatchHistorySource =
	| "lcu-current"
	| "lcu-puuid"
	| "sgp"
	| "postgres"
	| "mixed";

/**
 * 历史数据实际命中的接口。source 只用于兼容旧的聚合标签，
 * endpoints 才是界面展示和排查问题时应该信任的明细。
 */
export type MatchHistoryEndpoint =
	| "lcu-current-summoner"
	| "lcu-puuid"
	| "sgp-summary"
	| "sgp-summary-full"
	| "lcu-game-detail"
	| "postgres";

export const MATCH_HISTORY_SOURCE_LABELS: Record<MatchHistorySource, string> = {
	"lcu-current": "LCU（当前召唤师）",
	"lcu-puuid": "LCU（PUUID）",
	sgp: "SGP（区域服务）",
	postgres: "PostgreSQL 本地缓存",
	mixed: "LCU + SGP（混合）",
};

export const MATCH_HISTORY_ENDPOINT_LABELS: Record<MatchHistoryEndpoint, string> = {
	"lcu-current-summoner": "LCU 当前召唤师历史接口",
	"lcu-puuid": "LCU PUUID 历史接口",
	"sgp-summary": "SGP SUMMARY 历史接口",
	"sgp-summary-full": "SGP SUMMARY 完整参与者接口",
	"lcu-game-detail": "LCU 对局详情接口",
	postgres: "PostgreSQL 详情缓存",
};

export const MATCH_HISTORY_ENDPOINT_PATHS: Record<MatchHistoryEndpoint, string> = {
	"lcu-current-summoner":
		"/lol-match-history/v1/products/lol/current-summoner/matches?begIndex={start}&endIndex={end}",
	"lcu-puuid":
		"/lol-match-history/v1/products/lol/{puuid}/matches?begIndex={start}&endIndex={end}",
	"sgp-summary":
		"/match-history-query/v1/products/lol/player/{puuid}/SUMMARY?startIndex={start}&count={count}",
	"sgp-summary-full":
		"/match-history-query/v1/products/lol/player/{puuid}/SUMMARY?startIndex={start}&count={count}",
	"lcu-game-detail": "/lol-match-history/v1/games/{gameId}",
	postgres: "postgres://frank@localhost:5432/frank/game_details/{game_id}",
};
