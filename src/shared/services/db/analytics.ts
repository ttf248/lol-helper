import { invoke } from "@tauri-apps/api/core";
import type { HistoryAnalysisSnapshot, HistoryResultFilter } from "@/shared/types/queryTypes";
import { MatchModeKey } from "@/shared/domain/matchMode";
import { logger } from "@/utils/logger";
import { PLAYER_SUMMARY_TTL_MS, HISTORY_ANALYSIS_TTL_MS, playerSummaryCache, historyAnalysisCache, databaseCacheRevision, shareDatabaseRead, isFresh, playerSummaryCacheKey } from "./cacheCoordinator";
import type { DatabaseSourceSummary } from "./client";

const historyAnalysisKey = (
  puuid: string,
  modeKey: MatchModeKey | undefined,
  windowSize: number,
  result: HistoryResultFilter,
) => `${puuid}|${modeKey ?? ""}|${windowSize}|${result}`;

/**
 * 读取 Rust/PostgreSQL 生成的历史分析快照。快照失败时返回 null，调用方
 * 可以继续使用 recentAnalytics 的基础分析，不让数据库详情缺失阻塞页面。
 */
export const getHistoryAnalysisSnapshot = (puuid: string, modeKey: MatchModeKey | undefined, windowSize: number, result: HistoryResultFilter = "all"): Promise<HistoryAnalysisSnapshot | null> =>
  shareDatabaseRead(`getHistoryAnalysisSnapshot|${historyAnalysisKey(puuid, modeKey, Math.min(500, Math.max(1, Math.round(windowSize))), result)}`, () => getHistoryAnalysisSnapshotRead(puuid, modeKey, windowSize, result));

const getHistoryAnalysisSnapshotRead = async (
  puuid: string,
  modeKey: MatchModeKey | undefined,
  windowSize: number,
  result: HistoryResultFilter = "all",
): Promise<HistoryAnalysisSnapshot | null> => {
  const revision = databaseCacheRevision;
  const safeWindow = Math.min(500, Math.max(1, Math.round(windowSize)));
  const key = historyAnalysisKey(puuid, modeKey, safeWindow, result);
  const cached = historyAnalysisCache.get(key);
  if (isFresh(cached, HISTORY_ANALYSIS_TTL_MS)) {
    return cached!.value;
  }
  try {
    const value = await invoke<HistoryAnalysisSnapshot>(
      "get_history_analysis_snapshot",
      {
        request: {
          puuid,
          modeKey: modeKey ?? null,
          windowSize: safeWindow,
          result: result === "all" ? null : result,
        },
      },
    );
    if (revision === databaseCacheRevision) historyAnalysisCache.set(key, { value, fetchedAt: Date.now() });
    logger.info({
      tag: "db.cache",
      message: "历史分析快照读取完成",
      context: {
        op: "get_history_analysis_snapshot",
        puuid,
        mode_key: modeKey ?? null,
        window_size: safeWindow,
        result,
        actual_games: value?.actualGames ?? 0,
        detail_games: value?.quality?.detailGames ?? 0,
      },
    });
    return value ?? null;
  } catch (error) {
    logger.warn({
      tag: "db.cache",
      message: "历史分析快照读取失败，回退到基础分析",
      context: {
        op: "get_history_analysis_snapshot",
        puuid,
        mode_key: modeKey ?? null,
        window_size: safeWindow,
        result,
        error: String(error).slice(0, 500),
      },
    });
    if (revision === databaseCacheRevision) historyAnalysisCache.set(key, { value: null, fetchedAt: Date.now() });
    return null;
  }
};

export interface CachedPlayerSummary {
  puuid: string;
  modeKey?: MatchModeKey | null;
  matches: number;
  completeMatches: number;
  wins: number;
  latestGameCreation?: number | null;
  sources: DatabaseSourceSummary[];
}

export const getCachedPlayerSummary = (puuid: string, modeKey?: MatchModeKey, queueId?: number): Promise<CachedPlayerSummary> =>
  shareDatabaseRead(`getCachedPlayerSummary|${playerSummaryCacheKey(puuid, modeKey, queueId)}`, () => getCachedPlayerSummaryRead(puuid, modeKey, queueId));

const getCachedPlayerSummaryRead = async (
  puuid: string,
  modeKey?: MatchModeKey,
  queueId?: number,
): Promise<CachedPlayerSummary> => {
  const revision = databaseCacheRevision;
  const cacheKey = playerSummaryCacheKey(puuid, modeKey, queueId);
  const cached = playerSummaryCache.get(cacheKey);
  if (isFresh(cached, PLAYER_SUMMARY_TTL_MS)) {
    logger.debug({
      tag: "db.cache",
      message: "TTL 命中，跳过 invoke",
      context: {
        op: "get_cached_player_summary",
        puuid: puuid?.slice(-8) ?? "",
        mode_key: modeKey,
        age_ms: Date.now() - (cached?.fetchedAt ?? 0),
      },
    });
    return cached!.value;
  }
  const empty: CachedPlayerSummary = {
    puuid,
    modeKey: modeKey || null,
    matches: 0,
    completeMatches: 0,
    wins: 0,
    latestGameCreation: null,
    sources: [],
  };
  const startedAt = Date.now();
  logger.info({
    tag: "db.cache",
    message: "读取玩家汇总发起",
    context: {
      purpose: "读取玩家级 PostgreSQL 缓存汇总",
      op: "get_cached_player_summary",
      puuid,
      mode_key: modeKey ?? null,
    },
  });
  try {
    const value = await invoke<CachedPlayerSummary>("get_cached_player_summary", {
      request: { puuid, modeKey: modeKey || null, queueId },
    });
    if (revision === databaseCacheRevision) playerSummaryCache.set(cacheKey, { value, fetchedAt: Date.now() });
    logger.info({
      tag: "db.cache",
      message: "读取玩家汇总完成",
      context: {
        purpose: "读取玩家级 PostgreSQL 缓存汇总",
        op: "get_cached_player_summary",
        puuid,
        mode_key: modeKey ?? null,
        matches: value.matches,
        complete_matches: value.completeMatches,
        wins: value.wins,
        latest_game_creation: value.latestGameCreation ?? null,
        sources_count: value.sources.length,
        duration_ms: Date.now() - startedAt,
      },
      durationMs: Date.now() - startedAt,
    });
    return value;
  } catch (error) {
    logger.warn({
      tag: "db.cache",
      message: "读取玩家汇总缓存失败",
      context: {
        op: "get_cached_player_summary",
        puuid,
        mode_key: modeKey ?? null,
        duration_ms: Date.now() - startedAt,
        error: String(error).slice(0, 500),
      },
    });
    return empty;
  }
};
