import type { MatchModeKey } from "@/recentMatch/utils/matchMode";
import { ParticipantsInfo } from "@/queryMatch/utils/MatchDetail";
import { summonerInfo } from "@/lcu/types/SummonerTypes";
import { SimpleMatchDetailsTypes } from "@/lcu/types/queryMatchLcuTypes";
import { RecentDataAnalysisTypes } from "@/queryMatch/utils/analysisTypes";
import { MatchHistoryEndpoint, MatchHistorySource } from "@/lcu/aboutMatch";
import { HISTORY_COLD_START_PAGES } from "@/recentMatch/utils/historyConfig";
import type { HistoryCacheSyncStatus } from "@/recentMatch/utils/queryTypes";

export interface SummonerInitTarget { summonerId?: number; puuid?: string; fallbackName?: string; locSumId?: number; }
export interface OfflineProfileIssue {
    kind: "no-default-profile" | "player-not-cached" | "database-unavailable";
    target?: number | SummonerInitTarget;
    locSumId?: number;
}
export const createIdleHistoryCacheSync = (): HistoryCacheSyncStatus => ({
	kind: "idle",
	currentPage: 0,
	totalPages: null,
	totalCount: null,
	maxPages: HISTORY_COLD_START_PAGES,
	cachedGames: 0,
	downloadedGames: 0,
	message: "",
	detail: "",
});


export const createMatchState = () => {
		return {
			viewingSelf: true,
			summonerId: -1,
			localSumId: -1,
			matchList: [] as SimpleMatchDetailsTypes[] | null,
			recentMatchList20: [] as SimpleMatchDetailsTypes[],
			filter: 0 as number | MatchModeKey,
            page: 1,
            pageRequestId: 0,
			matchAvailableCount: 0,
			matchTotalCount: null as number | null,
			matchPageCount: 1,
			participantsInfo: null as null | ParticipantsInfo,
			sumInfo: null as { info: summonerInfo } | null,
			matchLoading: true,
			detailLoading: false,
			matchError: null as string | null,
			offlineProfileIssue: null as OfflineProfileIssue | null,
			matchSource: null as MatchHistorySource | null,
			matchSourceEndpoints: [] as MatchHistoryEndpoint[],
			matchLocalCacheUsed: false,
			historyCacheSync: createIdleHistoryCacheSync(),
			// 底部进度条区域用的同步状态队列；每个元素代表一行进度。
			// cancelled 行会被组件过滤掉不显示，complete / limited /
			// error 行由组件定时器或用户手动关闭后移除。
			historySyncStripRows: [] as HistoryCacheSyncStatus[],
			// 当前召唤师的本地缓存是否已覆盖 500 场完整窗口；用于显示
			// "强制同步" 按钮。
			historyCacheFull: false,
			analysisData: null as RecentDataAnalysisTypes | null,
			// 页面首次加载和搜索可以同时触发，只有最后一次查询允许提交结果。
			queryRequestId: 0,
			detailRequestId: 0,
			// queryMatch.vue 工作区内的活动页签，提升到 store 便于外部组件
			// （历史战绩面板里的可点击玩家 ID）切换回 matches。
			activeTab: "matches" as "matches" | "analytics",
			// 上次因窗口聚焦自动触发 init 的时间戳 (ms)，5 分钟节流。
			// 手动 "返回本人" / "强制同步" 不写入此字段，避免污染自动刷新窗口。
			lastAutoRefreshedAt: 0,
		};
	};

export type MatchWorkspace = ReturnType<typeof createMatchState> & {
    init(target?: number | SummonerInitTarget, locSumId?: number): Promise<unknown>;
    fetchAndProcessMatches(puuid: string, requestId?: number): Promise<boolean>;
    getMatchDetail(gameId: number): Promise<boolean>;
    getMatchList(page: number): Promise<unknown>;
    refreshFirstPage(puuid: string, requestId: number): Promise<unknown>;
    refreshMatchAvailableCount(puuid: string, minimum?: number, version?: number): Promise<void>;
    syncCurrentUserHistory(puuid: string, requestId: number, name?: string, options?: {forceRefresh?: boolean}): Promise<unknown>;
};
