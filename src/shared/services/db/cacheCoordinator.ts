import { Lru } from "@/utils/lru";
import { invoke } from "@tauri-apps/api/core";
import type { NormalizedHistoryGame } from "@/shared/domain/history/analysisHistory";
import type { HistoryAnalysisSnapshot } from "@/shared/types/queryTypes";
import { MatchModeKey } from "@/shared/domain/matchMode";
import { logger } from "@/utils/logger";
import { createTtlCache } from "@/shared/services/db/ttlCache";
import type { CachedHistoryQuery, CachedTeamHistoryQuery } from "./history";
import type { CachedPlayerSummary } from "./analytics";
import type { DatabaseSummary } from "./client";
import type { CachedSummonerRow, CachedSummonerSearchRow } from "./summoners";
import type { CachedGameDetail, CachedGameSession } from "./details";
import type { CachedChampionDetail } from "./champions";

// 客户端 TTL 缓存：避免切模式 tab / 翻页 / 切换玩家时反复打 LCU → Rust → PG
// 这条链路。日志里 db.summary / db.player_summary / db.cached_history 在单次
// 会话中常出现 8+ 次重复调用，返回完全相同的数据。把同一查询合并到 TTL 内
// 即可消除冗余，同时不破坏 cacheHistory 的写入语义。
export const SUMMARY_TTL_MS = 30_000;
export const PLAYER_SUMMARY_TTL_MS = 15_000;
export const HISTORY_TTL_MS = 10_000;
export const SUMMONER_TTL_MS = 30_000;
export const GAME_DETAIL_TTL_MS = 60_000;
export const GAME_SESSION_TTL_MS = 120_000;
export const HISTORY_ANALYSIS_TTL_MS = 30_000;
export const CHAMPION_DETAIL_TTL_MS = 7 * 24 * 60 * 60 * 1000; // 7 天 —— 英雄详情基本不变
export const SEARCH_TTL_MS = 5_000; // 搜索建议：同一 query 短时间内的重复输入复用结果

interface CachedEntry<T> {
  value: T;
  fetchedAt: number;
}

export const summaryCache: { current: CachedEntry<DatabaseSummary> | null } = {
  current: null,
};
export const playerSummaryCache = new Lru<string, CachedEntry<CachedPlayerSummary>>(256);
export const historyCache = new Lru<string, CachedEntry<NormalizedHistoryGame[]>>(64);
export const teamHistoryCache = new Lru<string, CachedEntry<NormalizedHistoryGame[]>>(12);
export const historyAnalysisCache = new Lru<
  string,
  CachedEntry<HistoryAnalysisSnapshot | null>
>(24);

// 写入后递增版本，防止旧查询完成时把失效数据重新放入缓存。
export let databaseCacheRevision = 0;
export let databaseEpoch = 0;
export const getDatabaseCacheRevision = () => databaseCacheRevision;
const databaseReadsInFlight = new Map<string, Promise<unknown>>();
export const shareDatabaseRead = <T>(key: string, read: () => Promise<T>): Promise<T> => {
  const versionedKey = `${databaseCacheRevision}|${key}`;
  const existing = databaseReadsInFlight.get(versionedKey);
  if (existing) return existing as Promise<T>;
  const request = read().finally(() => {
    if (databaseReadsInFlight.get(versionedKey) === request) {
      databaseReadsInFlight.delete(versionedKey);
    }
  });
  databaseReadsInFlight.set(versionedKey, request);
  return request;
};

// 召唤师字典的两个索引同步回填，其余实体按单一主键缓存。
export const summonerByIdCache = createTtlCache<number, CachedSummonerRow>({
    ttlMs: SUMMONER_TTL_MS,
    op: "get_cached_summoner_by_id",
    onFetched: value => summonerByPuuidCache.set(value.puuid, value),
    context: (summonerId) => ({ summoner_id: summonerId }),
    invoke: async (summonerId) => {
        const value = await invoke<CachedSummonerRow | null>(
            "get_cached_summoner_by_id",
            { summonerId },
        );
        return value;
    },
});
export const summonerByPuuidCache = createTtlCache<string, CachedSummonerRow>({
    ttlMs: SUMMONER_TTL_MS,
    op: "get_cached_summoner_by_puuid",
    onFetched: value => { if (value.summonerId > 0) summonerByIdCache.set(value.summonerId, value); },
    context: (puuid) => ({ puuid }),
    invoke: async (puuid) => {
        const value = await invoke<CachedSummonerRow | null>(
            "get_cached_summoner_by_puuid",
            { puuid },
        );
        return value;
    },
});
export const gameDetailCache = createTtlCache<number, CachedGameDetail>({
    ttlMs: GAME_DETAIL_TTL_MS,
    op: "get_cached_game_detail",
    context: (gameId) => ({ game_id: gameId }),
    invoke: (gameId) =>
        invoke<CachedGameDetail | null>("get_cached_game_detail", {
            gameId,
        }),
});
export const gameSessionCache = createTtlCache<number, CachedGameSession>({
    ttlMs: GAME_SESSION_TTL_MS,
    op: "get_cached_session_for_lcu_game_id",
    context: (lcuGameId) => ({ lcu_game_id: lcuGameId }),
    invoke: (lcuGameId) =>
        invoke<CachedGameSession | null>(
            "get_cached_session_for_lcu_game_id",
            { gameId: lcuGameId },
        ),
});
export const championDetailCache = createTtlCache<number, CachedChampionDetail>({
    ttlMs: CHAMPION_DETAIL_TTL_MS,
    op: "get_cached_champion_detail",
    context: (championId) => ({ champion_id: championId }),
    invoke: (championId) =>
        invoke<CachedChampionDetail | null>("get_cached_champion_detail", {
            championId,
        }),
});

// 搜索框建议：key 用 lowercase(query)|limit 形式，大小写不同但字面相同的输入
// 共享同一缓存，避免用户切大小写时出现 5s 内两次 invoke。
export const summonerSearchCache = createTtlCache<string, CachedSummonerSearchRow[]>({
    ttlMs: SEARCH_TTL_MS,
    op: "search_cached_summoners",
    context: (key) => ({ query: key }),
    invoke: async (key) => {
        const sepIdx = key.lastIndexOf("|");
        const query = sepIdx >= 0 ? key.slice(0, sepIdx) : key;
        const limit = sepIdx >= 0 ? Number(key.slice(sepIdx + 1)) || 20 : 20;
        return invoke<CachedSummonerSearchRow[] | null>("search_cached_summoners", {
            request: { query, limit },
        });
    },
});

export const dropSummonerCacheEntry = (row: CachedSummonerRow) => {
    summonerByIdCache.delete(row.summonerId);
    summonerByPuuidCache.delete(row.puuid);
};

export const isFresh = <T>(entry: CachedEntry<T> | undefined, ttl: number) =>
  entry !== undefined && Date.now() - entry.fetchedAt < ttl;

export const historyCacheKey = (query: CachedHistoryQuery) =>
  `${query.puuid}|${query.modeKey ?? ""}|${query.queueId ?? ""}|${query.offset ?? 0}|${query.limit}`;

export const teamHistoryCacheKey = (query: CachedTeamHistoryQuery) =>
  `${query.puuids.slice().sort().join("|")}|${query.modeKey ?? ""}|${query.limit}`;

export const playerSummaryCacheKey = (puuid: string, modeKey?: MatchModeKey | null, queueId?: number) =>
  `${puuid}|${modeKey ?? ""}|${queueId ?? ""}`;

/**
 * 清空客户端 TTL 缓存。手动刷新（数据库写入、切换账号、用户点击
 * refresh 按钮）时应调用，避免读到旧数据。
 */
export const resetDatabaseCache = (reason?: string) => {
  databaseCacheRevision += 1;
  databaseEpoch++;
  const before = {
    summary: summaryCache.current !== null ? 1 : 0,
    player_summary: playerSummaryCache.size,
    history: historyCache.size,
    team_history: teamHistoryCache.size,
    history_analysis: historyAnalysisCache.size,
    summoner_by_id: summonerByIdCache.size(),
    summoner_by_puuid: summonerByPuuidCache.size(),
    game_detail: gameDetailCache.size(),
    game_session: gameSessionCache.size(),
    champion_detail: championDetailCache.size(),
    summoner_search: summonerSearchCache.size(),
  };
  summaryCache.current = null;
  playerSummaryCache.clear();
  historyCache.clear();
  teamHistoryCache.clear();
  historyAnalysisCache.clear();
  summonerByIdCache.clear();
  summonerByPuuidCache.clear();
  gameDetailCache.clear();
  gameSessionCache.clear();
  championDetailCache.clear();
  summonerSearchCache.clear();
  logger.info({
    tag: "db.cache",
    message: "TTL 缓存已重置",
    context: {
      reason: reason ?? "unspecified",
      cleared_entries: before,
    },
  });
};

export function invalidateHistory(puuids: readonly string[]) {
  databaseCacheRevision++;
  const affected = new Set(puuids);
  summaryCache.current = null;
  teamHistoryCache.clear();
  for (const cache of [historyCache, playerSummaryCache, historyAnalysisCache]) {
    for (const key of Array.from(cache.keys())) {
      if (affected.has(key.split("|", 1)[0])) cache.delete(key);
    }
  }
}


export const bumpRevision = () => { databaseCacheRevision++; };
