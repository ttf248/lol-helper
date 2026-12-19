import { RecentMatchWindow } from "@/shared/services/windows";

/**
 * 窗口桥接层：供 queryMatch 等业务页面按需打开全景分析窗口，
 * 避免业务组件直接依赖 窗口创建逻辑。
 */
export function openPanoramaPanel(replayGameId?: number): Promise<void> {
  return RecentMatchWindow.ensure(replayGameId);
}
