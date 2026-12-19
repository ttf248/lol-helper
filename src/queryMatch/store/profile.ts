import { lcuStatus } from "@/utils/lcuStatus";
import { isCurrentSummoner } from "@/utils/localSumInfo";
import { logger } from "@/utils/logger";
import { getDatabaseStatus } from "@/shared/services/db/databaseCache";
import type { MatchWorkspace, SummonerInitTarget } from "./state";
import { createIdleHistoryCacheSync } from "./state";
import { baseMatch } from "./services";

export const profileActions = {
    setActiveTab(this: MatchWorkspace, tab: "matches" | "analytics") {
			this.activeTab = tab;
		},
		async init(this: MatchWorkspace, target?: number | SummonerInitTarget, locSumId?: number) {
            const {summonerId, puuid, fallbackName} = typeof target === "object" ? target : { summonerId: target, puuid: undefined, fallbackName: undefined };
            locSumId ??= typeof target === "object" ? target.locSumId : undefined;
            this.viewingSelf = target === undefined || (puuid ? isCurrentSummoner(puuid) : Boolean(summonerId && summonerId === this.localSumId));
            this.filter = 0;
            this.page = 1;
            ++this.pageRequestId;
			const queryRequestId = ++this.queryRequestId;
			// 新的召唤师查询会让旧的详情请求失效，避免旧响应覆盖新页面。
			++this.detailRequestId;
			this.matchLoading = true;
			this.detailLoading = false;
			this.matchError = null;
			this.offlineProfileIssue = null;
			this.matchSource = null;
			this.matchSourceEndpoints = [];
			this.matchLocalCacheUsed = false;
			this.historyCacheSync = createIdleHistoryCacheSync();
			this.historyCacheFull = false;
			this.participantsInfo = null;
			try {
				const sumResult = await baseMatch.gerSummonerInfo(summonerId, fallbackName, puuid);
				const checkDatabase = sumResult === null && !lcuStatus.connected && queryRequestId === this.queryRequestId;
				const database = checkDatabase ? await getDatabaseStatus() : null;
				if (queryRequestId !== this.queryRequestId) {
					return;
				}
				this.recentMatchList20 = [];
				this.analysisData = null;
				this.matchAvailableCount = 0;
				this.matchTotalCount = null;
				this.matchPageCount = 1;
				if (sumResult === null) {
					this.sumInfo = null;
					this.summonerId = -1;
					this.matchList = null;
					if (database && !lcuStatus.connected) {
						const missingProfile = (puuid || summonerId || fallbackName) ? "player-not-cached" : "no-default-profile";
						this.offlineProfileIssue = {
							kind: database.available ? missingProfile : "database-unavailable",
							target,
							locSumId,
						};
					} else {
						this.matchError = "无法读取该召唤师信息，请确认 Riot ID 正确且客户端仍处于登录状态。";
					}
					return;
				}
				if (target === undefined && locSumId === undefined) {
					this.localSumId = sumResult.summonerInfo.currentId;
				} else if (locSumId !== undefined) {
					this.localSumId = locSumId;
				}
				this.sumInfo = {
					info: sumResult.summonerInfo,
				};
				this.summonerId = sumResult.summonerInfo.currentId;
				const targetSummonerName = sumResult.summonerInfo.name;
				this.matchList = [];
				await this.fetchAndProcessMatches(
					this.sumInfo.info.puuid,
					queryRequestId,
				);
				// 任何召唤师的 500 场同步都触发，让历史分析面板在切换
				// 到他人时也能基于完整的本地缓存工作。
				if (queryRequestId === this.queryRequestId && lcuStatus.connected) {
                    const id = this.sumInfo.info.puuid;
                    if (this.matchLocalCacheUsed) void this.refreshFirstPage(id, queryRequestId);
                    void this.syncCurrentUserHistory(
						this.sumInfo.info.puuid,
						queryRequestId,
						targetSummonerName,
					);
				}
			} catch (error) {
				if (queryRequestId !== this.queryRequestId) {
					return;
				}
				logger.error({
					tag: "queryMatch.fetch_history",
					message: "初始化历史战绩失败",
					context: {
						queryRequestId,
						error: String(error).slice(0, 200),
					},
				});
				this.matchList = null;
				this.recentMatchList20 = [];
				this.analysisData = null;
				this.matchAvailableCount = 0;
				this.matchTotalCount = null;
				this.matchPageCount = 1;
				this.matchError =
					"战绩接口请求失败，请稍后重试；如果该账号没有公开战绩，客户端不会返回对局数据。";
			} finally {
				if (queryRequestId === this.queryRequestId) {
					this.matchLoading = false;
				}
			}
		},
		/**
		 * 窗口重新获得焦点时由 useWindowFocusRefresh 触发。
		 * 命中任一前置守卫时直接返回原因字符串，便于调用方做日志分流；
		 * 仅在通过所有守卫时才会写入 lastAutoRefreshedAt 并跑一次 init()。
		 * 复用现有 queryRequestId 自增与 matchLoading 状态，UI 那边会自动
		 * 走 <loading-anime /> 反馈，不需要额外 toast。
		 */
		async maybeAutoRefreshOnFocus(this: MatchWorkspace): Promise<
			| "no-summoner"
			| "loading"
			| "syncing"
			| "cross-window-nav"
			| "throttled"
			| "refreshed"
		> {
			if (this.sumInfo === null) return "no-summoner";
			if (this.matchLoading) return "loading";
			if (this.historyCacheSync.kind === "syncing") return "syncing";
			if (localStorage.getItem("queSumMatch") !== null) {
				return "cross-window-nav";
			}
			const AUTO_REFRESH_MIN_INTERVAL_MS = 5 * 60 * 1000;
			const now = Date.now();
			if (now - this.lastAutoRefreshedAt < AUTO_REFRESH_MIN_INTERVAL_MS) {
				return "throttled";
			}
			// init() 不带参数代表“查询当前登录用户”。当前页面看的是本人
			// 时保留这个语义，便于登录账号变化后重新读取正确的本人信息；
			// 查看其他玩家时则必须带上原目标，否则自动刷新会悄悄切回本人。
			const isViewingLocalSummoner =
				isCurrentSummoner(this.sumInfo.info.puuid);
			this.lastAutoRefreshedAt = now;
			if (isViewingLocalSummoner) {
				await this.init();
			} else {
				await this.init({summonerId: this.summonerId, puuid: this.sumInfo.info.puuid, locSumId: this.localSumId});
			}
			return "refreshed";
		},
};
