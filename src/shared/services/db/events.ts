import { gameDetailCache, gameSessionCache } from "./cacheCoordinator";
import { listen } from "@tauri-apps/api/event";
import { invalidateHistory, resetDatabaseCache } from "@/shared/services/db/databaseCache";
import { logger } from "@/utils/logger";

// 不按 revision 丢弃乱序消息，每个事务可能涉及不同玩家。
void listen<{ revision: number; players: string[] | null; detail?: number }>("history_changed", ({ payload }) => {
  if (payload.detail) gameDetailCache.delete(payload.detail);
  if (payload.players) invalidateHistory(payload.players);
  else resetDatabaseCache("database-reconnected");
}).catch(error => logger.warn({ tag: "db.cache", message: String(error) }));

void listen<number>("session_changed", ({payload}) => gameSessionCache.delete(payload))
  .catch(error => logger.warn({ tag: "db.cache", message: String(error) }));
