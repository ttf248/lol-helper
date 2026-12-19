import { invoke } from "@tauri-apps/api/core";
import { logger } from "@/utils/logger";
import { championDetailCache } from "./cacheCoordinator";

/**
 * 英雄详情在 PG `champion_details` 表中的完整行。
 * payload 是 gtimg.com `{ hero, spells }` 整包 JSON，原样保留以备后续
 * UI 字段扩展时直接读取。
 */
export interface CachedChampionDetail {
  championId: number;
  payload: unknown;
  fetchedAt: number;
}

/**
 * 将刚拉到的 gtimg.com 英雄详情写入 PostgreSQL。
 * 同一英雄再次打开时直接从 PG 读，省掉跨域 HTTPS 请求。
 */
export const cacheChampionDetail = async (
  championId: number,
  payload: unknown,
): Promise<boolean> => {
  if (!Number.isFinite(championId) || championId <= 0) {
    return false;
  }
  if (!payload || typeof payload !== "object") {
    return false;
  }
  const startedAt = Date.now();
  try {
    await invoke<number>("cache_champion_detail", {
      request: { championId, payload },
    });
    championDetailCache.delete(championId);
    logger.info({
      tag: "db.cache",
      message: "写入英雄详情缓存完成",
      context: {
        purpose: "将 gtimg.com 英雄详情写入 PostgreSQL 缓存",
        op: "cache_champion_detail",
        champion_id: championId,
        duration_ms: Date.now() - startedAt,
      },
      durationMs: Date.now() - startedAt,
    });
    return true;
  } catch (error) {
    logger.warn({
      tag: "db.cache",
      message: "写入英雄详情缓存失败",
      context: {
        op: "cache_champion_detail",
        champion_id: championId,
        duration_ms: Date.now() - startedAt,
        error: String(error).slice(0, 500),
      },
    });
    return false;
  }
};

/**
 * 按 championId 读取 PG 中的英雄详情；命中后回填 TTL 缓存并返回。
 * 失败或未命中返回 null，调用方应继续走 gtimg.com 路径。
 */
export const getCachedChampionDetail = async (
  championId: number,
): Promise<CachedChampionDetail | null> => {
  if (!Number.isFinite(championId) || championId <= 0) {
    return null;
  }
  return championDetailCache.fetch(championId);
};
