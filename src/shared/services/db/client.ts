import { invoke } from "@tauri-apps/api/core";
import { logger } from "@/utils/logger";
import { SUMMARY_TTL_MS, summaryCache, databaseCacheRevision, isFresh } from "./cacheCoordinator";

export const getDatabaseStatus = async () => {
  try {
    return await invoke<{
      available: boolean;
      message: string;
      checkedAt: number;
    }>("database_status");
  } catch (error) {
    return {
      available: false,
      message: String(error),
      checkedAt: 0,
    };
  }
};

export interface DatabaseModeSummary {
  modeKey: string;
  matches: number;
  participants: number;
  latestGameCreation?: number | null;
}

export interface DatabaseSummary {
  totalMatches: number;
  totalParticipants: number;
  totalPlayers: number;
  modes: DatabaseModeSummary[];
}

export interface DatabaseSourceSummary {
  source: string;
  matches: number;
}

export const getDatabaseSummary = async (): Promise<DatabaseSummary> => {
  const revision = databaseCacheRevision;
  if (isFresh(summaryCache.current ?? undefined, SUMMARY_TTL_MS)) {
    logger.debug({
      tag: "db.cache",
      message: "TTL 命中，跳过 invoke",
      context: { op: "database_summary" },
    });
    return summaryCache.current!.value;
  }
  const startedAt = Date.now();
  logger.info({
    tag: "db.cache",
    message: "读取全局汇总发起",
    context: {
      purpose: "读取 PostgreSQL 全局汇总",
      op: "database_summary",
    },
  });
  try {
    const value = await invoke<DatabaseSummary>("database_summary");
    if (revision === databaseCacheRevision) summaryCache.current = { value, fetchedAt: Date.now() };
    logger.info({
      tag: "db.cache",
      message: "读取全局汇总完成",
      context: {
        purpose: "读取 PostgreSQL 全局汇总",
        op: "database_summary",
        total_matches: value.totalMatches,
        total_participants: value.totalParticipants,
        total_players: value.totalPlayers,
        modes_count: value.modes.length,
        duration_ms: Date.now() - startedAt,
      },
      durationMs: Date.now() - startedAt,
    });
    return value;
  } catch (error) {
    logger.warn({
      tag: "db.cache",
      message: "读取 PostgreSQL 缓存汇总失败",
      context: {
        op: "database_summary",
        duration_ms: Date.now() - startedAt,
        error: String(error).slice(0, 500),
      },
    });
    return {
      totalMatches: 0,
      totalParticipants: 0,
      totalPlayers: 0,
      modes: [],
    };
  }
};

export const getAppState = <T>(key: string) => invoke<T | null>("get_app_state", { key }).catch(() => null);
export const setAppState = (key: string, value: unknown) => invoke<void>("set_app_state", { key, value });
