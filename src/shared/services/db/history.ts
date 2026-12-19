import { invoke } from "@tauri-apps/api/core";
import type { NormalizedHistoryGame } from "@/shared/domain/history/analysisHistory";
import { MatchModeKey } from "@/shared/domain/matchMode";
import { logger } from "@/utils/logger";
import { HISTORY_TTL_MS, historyCache, teamHistoryCache, databaseEpoch, databaseCacheRevision, shareDatabaseRead, isFresh, historyCacheKey, teamHistoryCacheKey, invalidateHistory } from "./cacheCoordinator";

export interface CachedHistoryQuery {
  puuid: string;
  queueId?: number;
  modeKey?: MatchModeKey;
  limit: number;
  offset?: number;
}

export interface CachedTeamHistoryQuery {
  puuids: string[];
  modeKey?: MatchModeKey;
  limit: number;
}

interface CachedParticipant {
  puuid: string;
  summonerId?: number;
  summonerName?: string;
  teamId: number;
  championId: number;
  position: string;
  kills: number;
  deaths: number;
  assists: number;
  win: boolean;
}

interface CachedGame {
  detailAvailable?: boolean;
  gameId: number;
  gameCreation: number;
  queueId: number;
  modeKey: MatchModeKey;
  source: string;
  participants: CachedParticipant[];
}

const normalizeCachedGames = (games: CachedGame[]): NormalizedHistoryGame[] =>
  games.map((game) => ({
    gameId: game.gameId,
    gameCreation: game.gameCreation,
    queueId: game.queueId,
    source: game.source || "postgres",
    detailAvailable: game.detailAvailable,
    participants: game.participants.map((participant) => ({
      puuid: participant.puuid,
      summonerId: participant.summonerId,
      summonerName: participant.summonerName,
      teamId: participant.teamId,
      championId: participant.championId,
      position: participant.position,
      kills: participant.kills,
      deaths: participant.deaths,
      assists: participant.assists,
      win: participant.win,
    })),
  }));

export const getCachedHistory = (query: CachedHistoryQuery): Promise<NormalizedHistoryGame[]> =>
  shareDatabaseRead(`getCachedHistory|${historyCacheKey(query)}`, () => getCachedHistoryRead(query));

const getCachedHistoryRead = async (
  query: CachedHistoryQuery,
): Promise<NormalizedHistoryGame[]> => {
  const revision = databaseCacheRevision;
  const cacheKey = historyCacheKey(query);
  const cached = historyCache.get(cacheKey);
  if (isFresh(cached, HISTORY_TTL_MS)) {
    logger.debug({
      tag: "db.cache",
      message: "TTL 命中，跳过 invoke",
      context: {
        op: "get_cached_match_history",
        puuid: query.puuid?.slice(-8) ?? "",
        mode_key: query.modeKey,
        age_ms: Date.now() - (cached?.fetchedAt ?? 0),
      },
    });
    return cached!.value;
  }
  const startedAt = Date.now();
  logger.info({
    tag: "db.cache",
    message: "读取缓存历史发起",
    context: {
      purpose: "读取 PostgreSQL 缓存历史",
      op: "get_cached_match_history",
      puuid: query.puuid,
      queue_id: query.queueId ?? null,
      mode_key: query.modeKey ?? null,
      limit: query.limit,
      offset: query.offset ?? 0,
      request: query,
    },
  });
  try {
    const games = await invoke<CachedGame[]>("get_cached_match_history", {
      request: query,
    });
    const value = normalizeCachedGames(games || []);
    if (revision === databaseCacheRevision) historyCache.set(cacheKey, { value, fetchedAt: Date.now() });
    logger.info({
      tag: "db.cache",
      message: "读取缓存历史完成",
      context: {
        purpose: "读取 PostgreSQL 缓存历史",
        op: "get_cached_match_history",
        puuid: query.puuid,
        mode_key: query.modeKey ?? null,
        queue_id: query.queueId ?? null,
        limit: query.limit,
        offset: query.offset ?? 0,
        count: value.length,
        duration_ms: Date.now() - startedAt,
      },
      durationMs: Date.now() - startedAt,
    });
    return value;
  } catch (error) {
    logger.warn({
      tag: "db.cache",
      message: "读取 PostgreSQL 历史缓存失败",
      context: {
        op: "get_cached_match_history",
        puuid: query.puuid,
        mode_key: query.modeKey ?? null,
        duration_ms: Date.now() - startedAt,
        error: String(error).slice(0, 500),
      },
    });
    return [];
  }
};

/** SQL 对每人分别限量，按时间倒序返回并集。个人页与团队页复用同一份对局对象。 */
export async function preloadRosterHistory(teams: string[][], modeKey: MatchModeKey, limit: number) {
  const puuids = Array.from(new Set(teams.flat().filter(Boolean)));
  if (!puuids.length || puuids.length > 10) return;
  const revision = databaseCacheRevision;
  try {
    const rows = await invoke<CachedGame[]>("get_cached_roster_history", {
      request: { puuids, modeKey, limit },
    });
    if (revision !== databaseCacheRevision || !Array.isArray(rows)) return;
    const games = normalizeCachedGames(rows);
    const fetchedAt = Date.now();
    const pages = new Map(puuids.map(id => [id, [] as NormalizedHistoryGame[]]));
    for (const game of games) {
      for (const participant of game.participants) {
        const page = pages.get(participant.puuid);
        if (page && page.length < limit) page.push(game);
      }
    }
    for (const [puuid, value] of pages) {
      historyCache.set(historyCacheKey({puuid, modeKey, limit}), {value, fetchedAt});
    }
    for (const team of teams) {
      const ids = new Set(team.filter(Boolean));
      const value = games.filter(game => game.participants.some(p => ids.has(p.puuid))).slice(0, limit);
      teamHistoryCache.set(teamHistoryCacheKey({puuids: [...ids], modeKey, limit}), {value, fetchedAt});
    }
  } catch (error) {
    logger.warn({tag:"db.roster", message:String(error)});
  }
}

/** 当前一支队伍统一使用的本地历史证据，避免前端拼接逐玩家历史。 */
export const getCachedTeamHistory = async (
  query: CachedTeamHistoryQuery,
): Promise<NormalizedHistoryGame[]> => {
  const puuids = Array.from(new Set(query.puuids.filter(Boolean))).sort();
  if (puuids.length < 2) return [];
  const request = { ...query, puuids, limit: Math.min(500, Math.max(1, query.limit)) };
  const cacheKey = teamHistoryCacheKey(request);
  const cached = teamHistoryCache.get(cacheKey);
  if (isFresh(cached, HISTORY_TTL_MS)) return cached!.value;
  const revision = databaseCacheRevision;
  return shareDatabaseRead("team|" + cacheKey, async () => {
    try {
      const games = await invoke<CachedGame[]>("get_cached_team_match_history", { request });
      const value = normalizeCachedGames(games || []);
      if (revision === databaseCacheRevision) teamHistoryCache.set(cacheKey, { value, fetchedAt: Date.now() });
      return value;
    } catch (error) {
      logger.warn({
        tag: "db.cache",
        message: "读取团队统一历史失败",
        context: { players: puuids.length, mode_key: query.modeKey, error: String(error).slice(0, 200) },
      });
      return [];
    }
  });
};

/** 按"时间倒序 + 偏移"读取缓存中的某一页历史。 */
export const getCachedHistoryPage = async (
  puuid: string,
  offset: number,
  limit: number,
): Promise<NormalizedHistoryGame[]> => {
  if (limit <= 0) return [];
  const safeOffset = Math.max(0, offset);
  const games = await getCachedHistory({
    puuid,
    offset: safeOffset,
    limit,
  });
  return games;
};

interface HistoryWrite {
  puuid: string;
  summonerId?: number;
  summonerName?: string;
  modeKey: MatchModeKey;
  source: string;
  games: NormalizedHistoryGame[];
}

const pending = new Map<string, { content: string; result: Promise<boolean> }>();

/** 同玩家同模式串行写入。仅相邻且完整内容相同的在途请求复用结果，补全阵容不能按 ID 跳过。 */
export function cacheHistory(request: HistoryWrite): Promise<boolean> {
  const epoch = databaseEpoch;
  const key = JSON.stringify([epoch, request.puuid, request.modeKey]);
  const content = JSON.stringify(request);
  const previous = pending.get(key);
  if (previous?.content === content) return previous.result;
  const result = (previous ? previous.result.then(() => epoch === databaseEpoch ? persistHistory(request) : false) : persistHistory(request))
    .finally(() => {
      if (pending.get(key)?.result === result) pending.delete(key);
    });
  pending.set(key, {content, result});
  return result;
}

async function persistHistory(request: HistoryWrite): Promise<boolean> {
  const startedAt = Date.now();
  const payload = {
    puuid: request.puuid,
    summonerId: request.summonerId,
    summonerName: request.summonerName,
    modeKey: request.modeKey,
    games: request.games.map((game) => ({
      gameId: game.gameId,
      gameCreation: game.gameCreation,
      queueId: game.queueId,
      modeKey: request.modeKey,
      source: request.source,
      participants: game.participants,
    })),
  };
  logger.info({
    tag: "db.cache",
    message: "写入缓存历史发起",
    context: {
      purpose: "将归一化后的历史写入 PostgreSQL 缓存",
      op: "cache_match_history",
      puuid: request.puuid,
      mode_key: request.modeKey,
      source: request.source,
      games_count: request.games.length,
    },
  });
  try {
    await invoke("cache_match_history", { request: payload });
    invalidateHistory([request.puuid, ...request.games.flatMap(game => game.participants.map(p => p.puuid))]);
    logger.info({
      tag: "db.cache",
      message: "写入缓存历史完成",
      context: {
        purpose: "将归一化后的历史写入 PostgreSQL 缓存",
        op: "cache_match_history",
        puuid: request.puuid,
        mode_key: request.modeKey,
        source: request.source,
        games_count: request.games.length,
        duration_ms: Date.now() - startedAt,
      },
      durationMs: Date.now() - startedAt,
    });
    return true;
  } catch (error) {
    logger.warn({
      tag: "db.cache",
      message: "写入 PostgreSQL 历史缓存失败",
      context: {
        op: "cache_match_history",
        puuid: request.puuid,
        mode_key: request.modeKey,
        games_count: request.games.length,
        duration_ms: Date.now() - startedAt,
        error: String(error).slice(0, 500),
      },
    });
    return false;
  }
};
