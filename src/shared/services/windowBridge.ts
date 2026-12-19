import { RecentMatchWindow } from "@/background/utils/creatWindow";

/**
 * 窗口桥接层：供 queryMatch 等业务页面按需打开全景分析窗口，
 * 避免业务组件直接依赖 `src/background/utils/creatWindow`。
 */
export function openPanoramaPanel(replayGameId?: number): Promise<void> {
  return RecentMatchWindow.ensure(replayGameId);
}
