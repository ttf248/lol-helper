import { invoke } from "@tauri-apps/api/core";
import { logger } from "@/utils/logger";
import { historyAnalysisCache, gameDetailCache, gameSessionCache, bumpRevision } from "./cacheCoordinator";

/**
 * 单局对局详情在 PG `game_details` 表中的完整行。
 * raw_payload 始终是 LCU /games/{gameId} 的完整响应，
 * raw_payload_sgp 可选，仅当调用方传入 SGP 数据时存在。
 * 同时维护字段化参与者/队伍明细，供历史分析直接使用；原始载荷用于回放和兼容。
 */
export interface CachedGameDetail {
  gameId: number;
  gameCreation?: number | null;
  gameDuration?: number | null;
  gameMode?: string | null;
  gameType?: string | null;
  gameVersion?: string | null;
  mapId?: number | null;
  platformId?: string | null;
  seasonId?: number | null;
  rawPayload: unknown;
  rawPayloadSgp?: unknown;
  source: string;
  fetchedAt: number;
}

const dropGameDetailCacheEntry = (gameId: number) => {
  gameDetailCache.delete(gameId);
};

/**
 * 将单局 LCU /games/{gameId} 响应写入 PostgreSQL。
 * Rust 端在同一事务中维护父表、主详情、参与者和队伍；调用方等待结果，
 * 因此不会再出现“请求成功但详情写入还没完成/失败无人知晓”的竞态。
 * 当 source === 'sgp-summary-full' / 'sgp-summary' 时，将同一份载荷
 * 写入 raw_payload + raw_payload_sgp —— 既满足 NOT NULL，又保证读取
 * 路径走 SGP 分支。
 */
export const cacheGameDetail = async (
  detail: unknown,
  sgpDetail?: unknown,
  source?: string,
): Promise<boolean> => {
  if (!detail || typeof detail !== "object") {
    return false;
  }
  const gameId = (detail as { gameId?: unknown }).gameId;
  if (typeof gameId !== "number" || gameId <= 0) {
    return false;
  }
  const isSgpSource = source?.startsWith("sgp") ?? false;
  const sgpPayload = isSgpSource ? detail : sgpDetail;
  const startedAt = Date.now();
  try {
    await invoke<number>("cache_game_detail", {
      request: {
        detail,
        sgpDetail: sgpPayload ?? null,
        source: source ?? "lcu-game-detail",
      },
    });
    // 写完清除 TTL —— 下次读会重新走 invoke 拿到最新 payload。
    bumpRevision();
    historyAnalysisCache.clear();
    dropGameDetailCacheEntry(gameId);
    logger.info({
      tag: "db.cache",
      message: "写入对局详情缓存完成",
      context: {
        purpose: "将对局详情（LCU + 可选 SGP）写入 PostgreSQL 缓存",
        op: "cache_game_detail",
        game_id: gameId,
        has_sgp: sgpPayload !== undefined && sgpPayload !== null,
        source: source ?? "lcu-game-detail",
        duration_ms: Date.now() - startedAt,
      },
      durationMs: Date.now() - startedAt,
    });
    return true;
  } catch (error) {
    logger.warn({
      tag: "db.cache",
      message: "写入对局详情缓存失败",
      context: {
        op: "cache_game_detail",
        game_id: gameId,
        has_sgp: sgpPayload !== undefined && sgpPayload !== null,
        source: source ?? "lcu-game-detail",
        duration_ms: Date.now() - startedAt,
        error: String(error).slice(0, 500),
      },
    });
    return false;
  }
};

/**
 * 按 gameId 查 PG 中的对局详情；命中后回填 TTL 缓存并返回。
 * 失败或未命中返回 null，调用方应继续走 LCU/SGP 路径。
 */
export const getCachedGameDetail = async (
  gameId: number,
): Promise<CachedGameDetail | null> => {
  if (!Number.isFinite(gameId) || gameId <= 0) {
    return null;
  }
  return gameDetailCache.fetch(gameId);
};

/**
 * 单局对局内 10 人阵容快照在 PG `game_sessions` + `session_player_picks` 中的
 * 完整行。只在 phase ∈ {PreEndOfGame, EndOfGame} 时写入；前端不再用作当前对局
 * 的实时数据源（LCU gameflow 才是），主要用于历史战局的 10 人复盘。
 */
export interface CachedGameSession {
  gameId: number;
  queueId: number;
  mapId?: number | null;
  platformId?: string | null;
  phase: string;
  startedAt: number;
  picks: CachedSessionPlayerPick[];
}

export interface CachedSessionPlayerPick {
  puuid: string;
  summonerId?: number | null;
  summonerName?: string | null;
  gameName?: string | null;
  tagLine?: string | null;
  profileIconId?: number | null;
  championId?: number | null;
  spell1Id?: number | null;
  spell2Id?: number | null;
  teamId?: number | null;
}

/**
 * 将当前 gameflow session 的 10 人阵容快照写入 PG。
 * 仅当 phase ∈ {PreEndOfGame, EndOfGame} 时调用；其他阶段 gameData.gameId
 * 不稳定，强行持久化会导致 key 冲突。await（非 fire-and-forget）以确保
 * 一次性的"游戏结束"事件不会被静默丢失。
 */
export const cacheGameSession = async (
  gameId: number,
  queueId: number,
  mapId: number | null,
  platformId: string | null,
  phase: string,
  picks: CachedSessionPlayerPick[],
): Promise<boolean> => {
  if (!Number.isFinite(gameId) || gameId <= 0) {
    return false;
  }
  if (!Array.isArray(picks) || picks.length === 0) {
    return false;
  }
  const startedAt = Date.now();
  logger.info({
    tag: "db.cache",
    message: "写入对局内阵容缓存发起",
    context: {
      purpose: "将 PreEndOfGame 阵容快照写入 PostgreSQL 缓存",
      op: "cache_game_session",
      game_id: gameId,
      queue_id: queueId,
      phase,
      picks: picks.length,
    },
  });
  try {
    await invoke<number>("cache_game_session", {
      request: {
        gameId,
        queueId,
        mapId: mapId ?? null,
        platformId: platformId ?? null,
        phase,
        picks,
      },
    });
    gameSessionCache.delete(gameId);
    logger.info({
      tag: "db.cache",
      message: "写入对局内阵容缓存完成",
      context: {
        purpose: "将 PreEndOfGame 阵容快照写入 PostgreSQL 缓存",
        op: "cache_game_session",
        game_id: gameId,
        queue_id: queueId,
        phase,
        picks: picks.length,
        duration_ms: Date.now() - startedAt,
      },
      durationMs: Date.now() - startedAt,
    });
    return true;
  } catch (error) {
    logger.warn({
      tag: "db.cache",
      message: "写入对局内阵容缓存失败",
      context: {
        op: "cache_game_session",
        game_id: gameId,
        queue_id: queueId,
        phase,
        picks: picks.length,
        duration_ms: Date.now() - startedAt,
        error: String(error).slice(0, 500),
      },
    });
    return false;
  }
};

/**
 * 按 LCU gameId 读取 PG 中的对局内阵容快照；命中后回填 TTL 缓存并返回。
 * 失败或未命中返回 null，调用方应继续走 LCU gameflow 路径。
 */
export const getCachedSessionByLcuGameId = async (
  gameId: number,
): Promise<CachedGameSession | null> => {
  if (!Number.isFinite(gameId) || gameId <= 0) {
    return null;
  }
  return gameSessionCache.fetch(gameId);
};
