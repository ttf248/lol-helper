import { invoke } from "@tauri-apps/api/core";
import { logger } from "@/utils/logger";
import type { lcuSummonerInfo } from "@/lcu/types/SummonerTypes";
import { summonerByIdCache, summonerByPuuidCache, summonerSearchCache, dropSummonerCacheEntry } from "./cacheCoordinator";

/**
 * 单个召唤师在 PostgreSQL `summoners` 表中的完整行。
 * 所有字段都为可空，因为旧版本 LCU 可能不回填部分字段；
 * 写回 PG 后服务端会保持原值（LCU "Win"/"Fail" 字符串不归一化）。
 */
export interface CachedSummonerRow {
  puuid: string;
  summonerId: number;
  accountId?: number | null;
  displayName?: string | null;
  internalName?: string | null;
  gameName?: string | null;
  tagLine?: string | null;
  summonerName?: string | null;
  profileIconId?: number | null;
  summonerLevel?: number | null;
  xpSinceLastLevel?: number | null;
  xpUntilNextLevel?: number | null;
  percentCompleteForNextLevel?: number | null;
  privacy?: string | null;
  nameChangeFlag?: boolean | null;
  rerollPoints?: unknown;
  updatedAt: number;
}

/**
 * 搜索框召唤师建议的单条结果。后端只在 summoners 表内做 pg_trgm 模糊匹配，
 * `similarity` 数值（0-1）仅供数据库排序。
 */
export interface CachedSummonerSearchRow {
  profileSource: "summoner" | "match_player";
  puuid: string;
  summonerId: number;
  gameName?: string | null;
  tagLine?: string | null;
  displayName?: string | null;
  summonerName?: string | null;
  summonerLevel?: number | null;
  profileIconId?: number | null;
  similarity: number;
}

/**
 * 召唤师模糊搜索：query 经 trim + lowercase 后走 summoners 表的 pg_trgm
 * GIN 索引；5s TTL 合并同一 query 的多次输入。
 */
export const searchCachedSummoners = async (
  query: string,
  limit = 20,
): Promise<CachedSummonerSearchRow[]> => {
  const trimmed = query.trim();
  const cacheKey = `${trimmed.toLowerCase()}|${limit}`;
  const cached = await summonerSearchCache.fetch(cacheKey);
  return cached ?? [];
};

/**
 * 将刚通过 LCU 拿到的召唤师信息写入 PostgreSQL。
 * 调用方等待结果，避免应用退出或页面切换时把一次性写入静默丢掉；
 * 写入失败仍返回 false，不影响本次已经从 LCU 获取到的数据。
 */
export const cacheSummoner = async (
  info: lcuSummonerInfo,
): Promise<boolean> => {
  if (!info || typeof info.summonerId !== "number" || !info.puuid) {
    return false;
  }
  const startedAt = Date.now();
  try {
    await invoke<number>("cache_summoners", {
      request: { summoners: [info] },
    });
    // 写入成功后清掉本地 TTL 缓存，避免出现"刚刚写入 → 旧 TTL 命中 → 看不到新值"的延迟。
    dropSummonerCacheEntry({
      puuid: info.puuid,
      summonerId: info.summonerId,
      updatedAt: Math.floor(Date.now() / 1000),
    });
    logger.info({
      tag: "db.cache",
      message: "写入召唤师缓存完成",
      context: {
        purpose: "将 LCU 召唤师信息写入 PostgreSQL 缓存",
        op: "cache_summoners",
        puuid: info.puuid,
        summoner_id: info.summonerId,
        duration_ms: Date.now() - startedAt,
      },
      durationMs: Date.now() - startedAt,
    });
    return true;
  } catch (error) {
    logger.warn({
      tag: "db.cache",
      message: "写入召唤师缓存失败",
      context: {
        op: "cache_summoners",
        puuid: info.puuid,
        summoner_id: info.summonerId,
        duration_ms: Date.now() - startedAt,
        error: String(error).slice(0, 500),
      },
    });
    return false;
  }
};

/**
 * 按 summoner_id 查 PG 中的召唤师行，命中后回填两层 TTL 缓存并返回。
 * 失败或未命中返回 null，调用方应继续走 LCU 路径。
 */
export const getCachedSummonerById = async (
  summonerId: number,
): Promise<CachedSummonerRow | null> => {
  if (!Number.isFinite(summonerId) || summonerId <= 0) {
    return null;
  }
  return summonerByIdCache.fetch(summonerId);
};

export const getCachedSummonerByPuuid = async (
  puuid: string,
): Promise<CachedSummonerRow | null> => {
  if (!puuid || puuid.trim() === "") {
    return null;
  }
  return summonerByPuuidCache.fetch(puuid);
};

/**
 * 把 PG 行还原回 LCU `lcuSummonerInfo` 形状，便于复用现有 `querySummonerInfo`
 * 调用点或写入 `cacheSummoner()` 触发重新落库。
 */
export const summonerRowToLcuInfo = (
  row: CachedSummonerRow,
): lcuSummonerInfo => ({
  accountId: row.accountId ?? 0,
  displayName: row.displayName ?? "",
  gameName: row.gameName || row.summonerName || "",
  internalName: row.internalName ?? "",
  nameChangeFlag: row.nameChangeFlag ?? false,
  percentCompleteForNextLevel: row.percentCompleteForNextLevel ?? 0,
  privacy: row.privacy ?? "",
  profileIconId: row.profileIconId ?? 0,
  puuid: row.puuid,
  rerollPoints:
    (row.rerollPoints as lcuSummonerInfo["rerollPoints"]) ?? {
      currentPoints: 0,
      maxRolls: 0,
      numberOfRolls: 0,
      pointsCostToRoll: 0,
      pointsToReroll: 0,
    },
  summonerId: row.summonerId,
  summonerLevel: row.summonerLevel ?? 0,
  unnamed: false,
  xpSinceLastLevel: row.xpSinceLastLevel ?? 0,
  xpUntilNextLevel: row.xpUntilNextLevel ?? 0,
  tagLine: row.tagLine ?? "",
});

export const getCachedSummonerFallback = (puuid?: string, summonerId?: number) =>
    invoke<CachedSummonerRow | null>("get_cached_summoner_fallback", { puuid, summonerId }).catch(() => null);

type ModerationRow = import("@/shared/types/queryTypes").PlayerModerationInfo & { summonerId: number };
export const getCachedModeration = (platformId: string, summonerIds: number[]) =>
    invoke<ModerationRow[]>("get_cached_moderation", { platformId, summonerIds }).catch(() => []);
export const cacheModeration = (platformId: string, rows: ModerationRow[]) =>
    invoke<void>("cache_moderation", { platformId, rows });
