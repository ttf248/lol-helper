import { historyTasks } from "@/shared/services/taskQueue";
import { Lru } from "@/utils/lru";
import { RECENT_DEFAULT_GAME_COUNT, emptyModeration, hasParticipantRoster, sortGames, type NormalizedHistoryGame, type PlayerHistorySnapshot, uniqueGames } from "@/shared/domain/history/analysisHistory";
import { HistoryCoverageInfo, ModerationRecord, PlayerAnalysisProgress, PlayerModerationInfo, RecentSumInfo } from "@/shared/types/queryTypes";
import { MatchModeKey, isModeQueue, modeForQueue } from "@/shared/domain/matchMode";
import { HISTORY_CACHE_PAGE_SIZE, HISTORY_FRIEND_FALLBACK_LIMIT } from "@/shared/domain/historyConfig";
import { logger } from "@/utils/logger";
import { queryMatchHistoryFullWithSource, queryMatchHistoryWithSource } from "@/lcu/aboutMatch";
import { historyGameQuality, mergeHistoryGames } from "@/shared/domain/history/historyData";
import { cacheHistory, cacheModeration, getCachedHistory, getCachedModeration } from "@/shared/services/db/databaseCache";
import { quickMatchToGame } from "@/shared/domain/party/playerAndPartyStats";
import { readLocalSumInfo } from "@/utils/localSumInfo";
import { canRefreshModeration } from "@/shared/services/http";
import BlackList from "@/main/views/record/blackList";

export const HISTORY_CONCURRENCY = 5;

export const historyCache = new Lru<string, Promise<PlayerHistorySnapshot>>(64);

export interface QueueHydrationResult {
  games: NormalizedHistoryGame[];
  source: string;
  sourceEndpoints: string[];
  coverage: HistoryCoverageInfo;
  recentHistoryVerified: boolean;
}

interface QueueHydrationEntry {
  serverLimit: number;
  request: Promise<QueueHydrationResult>;
}

export const queueHydration = new Lru<string, QueueHydrationEntry>(64);

export const historyKey = (puuid: string, modeKey: MatchModeKey) =>
  `${puuid}:${modeKey}`;

const syncPlayerModeGames = async (
  player: RecentSumInfo,
  modeKey: MatchModeKey,
  existingGames: NormalizedHistoryGame[],
  serverLimit = HISTORY_FRIEND_FALLBACK_LIMIT,
  signal?: AbortSignal,
): Promise<{
  games: NormalizedHistoryGame[];
  source: string;
  sourceEndpoints: string[];
  coverage: HistoryCoverageInfo;
  recentHistoryVerified: boolean;
}> => {
  const startedAt = Date.now();
  const boundedServerLimit = Math.min(
    HISTORY_FRIEND_FALLBACK_LIMIT,
    Math.max(1, serverLimit),
  );
  logger.info({
    tag: "recent.analysis",
    message: "玩家历史同步发起",
    context: {
      purpose: "单玩家单模式历史同步：摘要接口 + 完整参与者接口 + 缓存合并",
      puuid: player.puuid,
      summoner_id: player.summonerId ?? null,
      summoner_name: player.summonerName ?? null,
      mode_key: modeKey,
      server_limit: boundedServerLimit,
      cached_games: existingGames.length,
    },
  });

  // 先走和战绩分页相同的轻量摘要接口。当前模式没有记录时，
  // 不再继续进入完整参与者/SGP 链路。
  const summaryResult = await queryMatchHistoryWithSource(
    player.puuid,
    0,
    boundedServerLimit,
  );
  const summaryGames = uniqueGames(
    summaryResult?.games ?? [],
    modeKey,
    player,
    summaryResult?.source || "interface",
  );
  const summaryMerged = mergeHistoryGames(
    existingGames,
    Array.from(summaryGames.values()),
    HISTORY_CACHE_PAGE_SIZE,
    { puuid: player.puuid, modeKey },
  );

  // 只检查本次请求可覆盖的窗口；旧缓存数量不能掩盖新摘要缺少参与者。
  const latestWindow = summaryMerged.games.slice(0, boundedServerLimit);
  const needsFullParticipants = latestWindow.some((game) => historyGameQuality(game) !== "complete");

  let finalGames = summaryMerged.games;
  let finalSource =
    summaryResult?.source ||
    (existingGames.length > 0 ? "PostgreSQL 本地缓存" : "unavailable");
  let finalEndpoints = summaryResult?.endpoints || [];
  let finalCoverage = summaryMerged.coverage;
  const fullRequested =
    needsFullParticipants &&
    (summaryGames.size > 0 || existingGames.length > 0);

  if (fullRequested) {
    // 只有确认当前模式有数据（或已有本地样本）后，才进入较慢的完整参与者链路。
    signal?.throwIfAborted();
    const fullResult = await queryMatchHistoryFullWithSource(
      player.puuid,
      0,
      boundedServerLimit,
    );
    const fullGames = uniqueGames(
      fullResult?.games ?? [],
      modeKey,
      player,
      fullResult?.source || "interface-full",
    );
    const merged = mergeHistoryGames(
      existingGames,
      [...summaryGames.values(), ...fullGames.values()],
      HISTORY_CACHE_PAGE_SIZE,
      { puuid: player.puuid, modeKey },
    );
    finalGames = merged.games;
    finalCoverage = merged.coverage;
    finalSource = fullResult?.source || summaryResult?.source || finalSource;
    finalEndpoints = Array.from(
      new Set([
        ...(summaryResult?.endpoints || []),
        ...(fullResult?.endpoints || []),
      ]),
    );
  }

  logger.info({
    tag: "recent.analysis",
    message: "玩家历史同步完成",
    context: {
      purpose: "单玩家单模式历史同步：摘要接口 + 完整参与者接口 + 缓存合并",
      puuid: player.puuid,
      summoner_id: player.summonerId ?? null,
      summoner_name: player.summonerName ?? null,
      mode_key: modeKey,
      server_limit: boundedServerLimit,
      cached_games: existingGames.length,
      summary_games: summaryGames.size,
      merged_games: finalGames.length,
      full_requested: fullRequested,
      final_source: finalSource,
      final_endpoints: finalEndpoints,
      duration_ms: Date.now() - startedAt,
    },
    durationMs: Date.now() - startedAt,
  });

  return {
    games: finalGames,
    source: finalSource,
    sourceEndpoints: finalEndpoints,
    coverage: finalCoverage,
    recentHistoryVerified: summaryResult !== null && summaryResult !== undefined,
  };
};

export const hydratePlayerQueueHistory = (
  player: RecentSumInfo,
  modeKey: MatchModeKey,
  existingGames: NormalizedHistoryGame[],
  serverLimit = HISTORY_FRIEND_FALLBACK_LIMIT,
  signal?: AbortSignal,
): Promise<QueueHydrationResult> => {
  const key = historyKey(player.puuid, modeKey);
  const boundedServerLimit = Math.min(
    HISTORY_FRIEND_FALLBACK_LIMIT,
    Math.max(1, serverLimit),
  );
  const existing = queueHydration.get(key);
  if (existing && existing.serverLimit >= boundedServerLimit) {
    return existing.request;
  }

  let request!: Promise<QueueHydrationResult>;
  request = (async (): Promise<QueueHydrationResult> => {
    const synced = await historyTasks.schedule(2, () => syncPlayerModeGames(
      player, modeKey, existingGames, boundedServerLimit, signal,
    ), signal);
    signal?.throwIfAborted();
    const games = synced.games;
    // mergeHistoryGames 保留旧记录的对象引用。只持久化这次请求实际提供并胜出的版本。
    const cached = new Set(existingGames);
    const changed = games.filter(game => !cached.has(game));
    if (changed.length > 0) {
      await cacheHistory({
        puuid: player.puuid,
        summonerId: player.summonerId,
        summonerName: player.summonerName,
        modeKey,
        source: synced.source,
        games: changed,
      });
    }
    const result: QueueHydrationResult = {
      games,
      source: synced.source,
      sourceEndpoints: synced.sourceEndpoints,
      coverage: synced.coverage,
      recentHistoryVerified: synced.recentHistoryVerified,
    };
    if (!result.recentHistoryVerified && queueHydration.get(key)?.request === request) {
      queueHydration.delete(key);
    }
    return result;
  })().catch((error) => {
    if (queueHydration.get(key)?.request === request) {
      queueHydration.delete(key);
    }
    logger.warn({
      tag: "recent.analysis",
      message: "服务器历史补全失败",
      context: { error: String(error).slice(0, 200) },
    });
    return {
      games: existingGames,
      source: "PostgreSQL 本地缓存",
      sourceEndpoints: [],
      coverage: mergeHistoryGames(
        existingGames,
        [],
        HISTORY_CACHE_PAGE_SIZE,
      ).coverage,
      recentHistoryVerified: false,
    };
  });
  queueHydration.set(key, {
    serverLimit: boundedServerLimit,
    request,
  });
  // 任务结果保留在当前面板生命周期内，保证极快返回的完整历史也能被
  // loadRecentTeamAnalysis 捕获并刷新 UI。新一局开始时由
  // clearRecentAnalysisCache 一并清理，避免跨对局复用。
  return request;
};

export const loadPlayerHistory = async (
  player: RecentSumInfo,
  queueId: number,
  localOnly: boolean,
  signal?: AbortSignal,
): Promise<PlayerHistorySnapshot> => {
  signal?.throwIfAborted();
  const modeKey = modeForQueue(queueId);
  const key = historyKey(player.puuid, modeKey);
  const cached = historyCache.get(key);
  if (cached) {
    return cached;
  }

  const request = (async (): Promise<PlayerHistorySnapshot> => {
    const cachedGames = await getCachedHistory({
      puuid: player.puuid,
      modeKey,
      limit: HISTORY_CACHE_PAGE_SIZE,
    });
    signal?.throwIfAborted();
    if (localOnly || cachedGames.length > 0) {
      // 本地样本与最新窗口分开处理，服务器仅同步最近一页；
      // 合并时通过 gameId 去重并让接口的完整 participant 覆盖旧缓存。
      if (!localOnly) void hydratePlayerQueueHistory(player, modeKey, cachedGames, HISTORY_FRIEND_FALLBACK_LIMIT, signal);
      const limitedGames = new Map(
        cachedGames.slice(0, HISTORY_CACHE_PAGE_SIZE).map((game) => [
          game.gameId,
          game,
        ]),
      );
      return {
        puuid: player.puuid,
        games: limitedGames,
        source: "PostgreSQL 本地缓存",
        sourceEndpoints: player.historyStatus?.sourceEndpoints || [],
        complete:
          limitedGames.size >= HISTORY_CACHE_PAGE_SIZE &&
          hasParticipantRoster(Array.from(limitedGames.values())),
        dataCoverage: mergeHistoryGames(
          cachedGames,
          [],
          HISTORY_CACHE_PAGE_SIZE,
        ).coverage,
      };
    }

    // PostgreSQL 不可用或首次缓存尚未写入时，直接复用首屏已取得的
    // 最近 10 场。本地无缓存时服务器兜底拉取最近 1 页（20 场），不能阻塞对局面板首屏。
    const quickGames = sortGames(
      (Array.isArray(player.matchList) ? player.matchList : [])
        .filter((match) => isModeQueue(match.queueId, modeKey))
        .slice(0, RECENT_DEFAULT_GAME_COUNT)
        .map((match, index) => quickMatchToGame(match, player, index)),
    );
    if (quickGames.length > 0) {
      void hydratePlayerQueueHistory(player, modeKey, quickGames, HISTORY_FRIEND_FALLBACK_LIMIT, signal);
      return {
        puuid: player.puuid,
        games: new Map(quickGames.map((game) => [game.gameId, game])),
        source: "当前面板已加载的最近战绩",
        sourceEndpoints: player.historyStatus?.sourceEndpoints || [],
        complete: false,
        dataCoverage: mergeHistoryGames([], quickGames, RECENT_DEFAULT_GAME_COUNT)
          .coverage,
      };
    }

    // 没有首屏摘要时也不要让一个玩家阻塞其它玩家的最近 10 场分析。
    // 由统一的后台任务异步基于本地缓存刷新整队分析。
    void hydratePlayerQueueHistory(player, modeKey, [], HISTORY_FRIEND_FALLBACK_LIMIT, signal);
    return {
      puuid: player.puuid,
      games: new Map(),
      source: "后台查询中",
      sourceEndpoints: player.historyStatus?.sourceEndpoints || [],
      complete: false,
    };
  })();

  historyCache.set(key, request);
  return request;
};

export type PlayerAnalysisProgressHandler = (
  progress: PlayerAnalysisProgress,
) => void;

export const mapWithConcurrency = async <T, R>(
  items: T[],
  limit: number,
  worker: (item: T) => Promise<R>,
  onItem?: (index: number, result: R) => void,
): Promise<R[]> => {
  const results = new Array<R>(items.length);
  let nextIndex = 0;

  const run = async () => {
    while (nextIndex < items.length) {
      const currentIndex = nextIndex++;
      results[currentIndex] = await worker(items[currentIndex]);
      onItem?.(currentIndex, results[currentIndex]);
    }
  };

  await Promise.all(
    Array.from(
      { length: Math.min(limit, Math.max(items.length, 1)) },
      () => run(),
    ),
  );
  return results;
};

interface RawModerationRecord {
    gameId?: unknown;
    punisherId?: unknown;
    punisherName?: unknown;
    offenderId?: unknown;
    offenderName?: unknown;
    offense?: unknown;
    createdAt?: unknown;
    source?: unknown;
    tag?: unknown;
    content?: unknown;
    isShow?: unknown;
    UpdatedAt?: unknown;
    updatedAt?: unknown;
    playerSumName?: unknown;
}

const toModerationRecord = (record: RawModerationRecord): ModerationRecord => ({
  tag: String(record?.tag || "未分类"),
  content: String(record?.content || ""),
  isShow: Boolean(record?.isShow),
  updatedAt: String(record?.UpdatedAt || record?.updatedAt || ""),
  playerSumName: String(record?.playerSumName || ""),
});

export const loadModerationMap = async (
  players: RecentSumInfo[],
  allowRemote = true,
  onUpdated?: (updatedMap: Map<string, PlayerModerationInfo>) => void,
  signal?: AbortSignal,
): Promise<Map<string, PlayerModerationInfo>> => {
  const result = new Map<string, PlayerModerationInfo>();
  players.forEach((player) => result.set(player.puuid, emptyModeration()));

  const sumIds = players
    .map((player) => player.summonerId)
    .filter((summonerId) => Number.isFinite(summonerId) && summonerId > 0)
    .map(String);
  if (sumIds.length === 0) {
    return result;
  }

  const platform = readLocalSumInfo().platformId;
  if (!platform) return result;
  const rows = await getCachedModeration(platform, sumIds.map(Number));
  for (const player of players) {
    const row = rows.find(r => r.summonerId === player.summonerId);
    if (row) result.set(player.puuid, row);
  }
  if (!signal?.aborted && allowRemote && canRefreshModeration()) void (async () => {
    const haterList = await new BlackList().querySumDetails(sumIds, false);
    if (!haterList || signal?.aborted) return;
    const updated = new Map<number, PlayerModerationInfo>();
    const updatedByPuuid = new Map(result);
    for (const player of players) {
      const hater = haterList.find(
        (item) => String(item.sumId) === String(player.summonerId),
      );
      const records = (hater?.blacklist || []).map(toModerationRecord);
      if (player.summonerId > 0) {
        const info: PlayerModerationInfo = {
          available: true,
          marked: records.some((record) => record.isShow),
          reportCount: records.length,
          blacklistCount: records.filter((record) => record.isShow).length,
          positiveCount: records.filter((record) => !record.isShow).length,
          records,
        };
        updated.set(player.summonerId, info);
        updatedByPuuid.set(player.puuid, info);
      }
    }
    await cacheModeration(platform, [...updated].map(([summonerId, info]) => ({ ...info, summonerId })));
    onUpdated?.(updatedByPuuid);
  })().catch(error => {
    logger.warn({
      tag: "recent.analysis.moderation",
      message: "举报记录加载失败",
      context: { error: String(error).slice(0, 200) },
    });
  });

  return result;
};

export function clearAnalysisSources() {
  historyCache.clear();
  queueHydration.clear();
}
