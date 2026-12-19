import { listen } from "@tauri-apps/api/event";
import { invalidateHistory, resetDatabaseCache } from "@/shared/services/db/databaseCache";
import { logger } from "@/utils/logger";

// 不按 revision 丢弃乱序消息，每个事务可能涉及不同玩家。
void listen<{ revision: number; players: string[] | null }>("history_changed", ({ payload }) => {
  if (payload.players) invalidateHistory(payload.players);
  else resetDatabaseCache("database-reconnected");
}).catch(error => logger.warn({ tag: "db.cache", message: String(error) }));
