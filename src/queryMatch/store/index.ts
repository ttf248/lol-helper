import { lcuStatus } from "@/utils/lcuStatus";
import type { MatchModeKey } from "@/recentMatch/utils/matchMode";
export interface SummonerInitTarget { summonerId?: number; puuid?: string; fallbackName?: string; locSumId?: number; }
import { defineStore } from "pinia";
import { ParticipantsInfo } from "@/queryMatch/utils/MatchDetail";
import { summonerInfo } from "@/lcu/types/SummonerTypes";
import BaseMatch from "@/queryMatch/utils/baseMatch";
import { SimpleMatchDetailsTypes } from "@/lcu/types/queryMatchLcuTypes";
import MatchDetails from "@/queryMatch/utils/matchDetails";
import { RecentDataAnalysisTypes } from "@/queryMatch/utils/analysisTypes";
import { findTopChamp } from "@/queryMatch/utils/analysisSummary";
import { MatchHistoryEndpoint, MatchHistorySource } from "@/lcu/aboutMatch";
import { isCurrentSummoner } from "@/utils/localSumInfo";
import { logger } from "@/utils/logger";
import {
	HISTORY_COLD_START_PAGES,
	HISTORY_HOMEPAGE_PAGE_SIZE,
	HISTORY_PLAYER_MAX_GAMES,
	HISTORY_SERVER_PAGE_SIZE,
} from "@/recentMatch/utils/historyConfig";
import { getCachedPlayerSummary, getCachedHistoryPage } from "@/recentMatch/utils/databaseCache";
import type { HistoryCacheSyncStatus } from "@/recentMatch/utils/queryTypes";

const baseMatch = new BaseMatch();
const matchDetials = new MatchDetails();

const createIdleHistoryCacheSync = (): HistoryCacheSyncStatus => ({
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

const useMatchStore = defineStore("useMatchStore", {
	state: () => {
		return {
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
	},
	actions: {
		setActiveTab(tab: "matches" | "analytics") {
			this.activeTab = tab;
		},
		async init(target?: number | SummonerInitTarget, locSumId?: number) {
            const {summonerId, puuid, fallbackName} = typeof target === "object" ? target : { summonerId: target, puuid: undefined, fallbackName: undefined };
            locSumId ??= typeof target === "object" ? target.locSumId : undefined;
            this.filter = 0;
            this.page = 1;
            ++this.pageRequestId;
			const queryRequestId = ++this.queryRequestId;
			// 新的召唤师查询会让旧的详情请求失效，避免旧响应覆盖新页面。
			++this.detailRequestId;
			this.matchLoading = true;
			this.detailLoading = false;
			this.matchError = null;
			this.matchSource = null;
			this.matchSourceEndpoints = [];
			this.matchLocalCacheUsed = false;
			this.historyCacheSync = createIdleHistoryCacheSync();
			this.historyCacheFull = false;
			this.participantsInfo = null;
			try {
				const sumResult = await baseMatch.gerSummonerInfo(summonerId, fallbackName, puuid);
				if (queryRequestId !== this.queryRequestId) {
					return;
				}
				if (sumResult === null) {
					this.matchList = null;
					this.matchError =
						"无法读取该召唤师信息，请确认 Riot ID 正确且客户端仍处于登录状态。";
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
				this.recentMatchList20 = [];
				this.analysisData = null;
				this.matchAvailableCount = 0;
				this.matchTotalCount = null;
				this.matchPageCount = 1;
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
		async refreshFirstPage(puuid: string, requestId: number) {
            const changed = await baseMatch.refreshFirstPage(puuid, this.recentMatchList20.map(g => g.gameId), this.sumInfo?.info.name || "");
            if (changed && requestId === this.queryRequestId && this.filter === 0 && this.page === 1) {
                await this.fetchAndProcessMatches(puuid, requestId);
            }
        },
        async getMatchList(page = 1) {
            const request = ++this.pageRequestId;
            this.page = page;
			if (this.sumInfo === null) {
				return false;
			}
			const puuid = this.sumInfo.info.puuid;
			const pageSize = HISTORY_HOMEPAGE_PAGE_SIZE;
			const offset = (page - 1) * pageSize;

			// 第 1 页：优先用首屏已经拿到的 20 场，避免重复请求
			if (
				page === 1 &&
				this.recentMatchList20.length >= pageSize
			) {
				this.matchList = this.recentMatchList20.slice(0, pageSize);
				if (this.matchList.length === 0) {
					this.matchError = "该页没有可展示的对局数据。";
					return false;
				}
				await this.getMatchDetail(this.matchList[0].gameId);
				return true;
			}

			// 任意页：先查本地 PG。若目标页尚未缓存，按服务器 20 场一页
			// 补齐到目标偏移；主动缓存负责配置窗口，之后仍可由翻页
			// 按需读取，不把主动缓存上限误当成分页上限。
			let cached = await getCachedHistoryPage(puuid, offset, pageSize);
			let reachedEnd = false;
			if (lcuStatus.connected && cached.length < pageSize) {
				const targetEnd = Math.min(
					offset + pageSize,
					HISTORY_PLAYER_MAX_GAMES,
				);
				if (offset >= HISTORY_PLAYER_MAX_GAMES) {
					reachedEnd = true;
				}
				const lastServerPage = Math.floor(
					(targetEnd - 1) / HISTORY_SERVER_PAGE_SIZE,
				);
				for (
					let serverPage = 0;
					serverPage <= lastServerPage && !reachedEnd;
					serverPage += 1
				) {
					const result = await baseMatch.fetchAndCacheSinglePage(
						puuid,
						serverPage,
					);
					if (result.reachedEnd) {
						reachedEnd = true;
						break;
					}
				}
				cached = await getCachedHistoryPage(puuid, offset, pageSize);
			}
			if (request !== this.pageRequestId) return false;
			this.matchList = baseMatch.getSimpleMatchList(cached, puuid);
			if (reachedEnd && offset < HISTORY_PLAYER_MAX_GAMES && this.matchTotalCount === null) {
				// 服务器已明确到末尾时，撤销“未知总数”场景下
				// 为了允许继续翻页而临时多展示的页。
				this.matchAvailableCount = Math.min(
					HISTORY_PLAYER_MAX_GAMES,
					offset + this.matchList.length,
				);
				this.matchPageCount = Math.max(
					1,
					Math.ceil(
						this.matchAvailableCount / HISTORY_HOMEPAGE_PAGE_SIZE,
					),
				);
			} else {
				await this.refreshMatchAvailableCount(
					puuid,
					offset + this.matchList.length,
				);
			}

			if (request !== this.pageRequestId) return false;
			if (this.matchList.length === 0) {
				this.matchError = "本地暂无更早战绩。";
				return false;
			}
			await this.getMatchDetail(this.matchList[0].gameId);
			return true;
		},
		async refreshMatchAvailableCount(puuid: string, minimumCount = 0, pageVersion?: number) {
            pageVersion ??= this.pageRequestId;
            const summary = await getCachedPlayerSummary(puuid);
            if (pageVersion !== this.pageRequestId || puuid !== this.sumInfo?.info.puuid) return;
            this.matchAvailableCount = Math.max(minimumCount, summary.matches, lcuStatus.connected ? this.matchTotalCount ?? 0 : 0);
			this.matchPageCount = Math.max(
				1,
				Math.ceil(
					this.matchAvailableCount / HISTORY_HOMEPAGE_PAGE_SIZE,
				),
			);
		},
		async fetchAndProcessMatches(
			puuid: string,
			requestId?: number,
		) {
			const queryRequestId = requestId ?? this.queryRequestId;
            const pageVersion = this.pageRequestId;
			// 主窗口首屏只拉最近 20 场，避免首屏等待更早历史；后台同步
			// 会继续补齐当前玩家的主动同步窗口。
			const matchResult = await baseMatch.dealMatchHistoryWithSource(
				puuid,
				0,
				HISTORY_SERVER_PAGE_SIZE,
				HISTORY_SERVER_PAGE_SIZE,
			);
			if (queryRequestId !== this.queryRequestId || pageVersion !== this.pageRequestId) {
				return false;
			}
			if (matchResult === null) {
				this.matchList = null;
				this.recentMatchList20 = [];
				this.analysisData = null;
				this.matchError =
					"战绩接口没有返回数据，请检查该账号是否公开战绩，或稍后重试。";
				return false;
			}

			this.matchSource = matchResult.source;
			this.matchSourceEndpoints = matchResult.sourceEndpoints;
			this.matchLocalCacheUsed = matchResult.localCacheUsed;
			const matchResults = matchResult.matches;
			this.recentMatchList20 = matchResults;
			this.matchTotalCount = matchResult.totalCount;
			this.matchAvailableCount = Math.max(matchResult.totalCount ?? 0, matchResult.availableCount, matchResults.length);
			this.matchPageCount = Math.max(
				1,
				Math.ceil(this.matchAvailableCount / HISTORY_HOMEPAGE_PAGE_SIZE),
			);
			this.matchList = this.recentMatchList20.slice(0, HISTORY_HOMEPAGE_PAGE_SIZE);
			this.analysisData =
				this.recentMatchList20.length === 0
					? null
					: findTopChamp(this.recentMatchList20 as any);
			if (this.matchList.length === 0) {
				this.matchError = "该召唤师没有可展示的公开战绩。";
				return false;
			}

			// 先交付列表，首场详情单独加载。详情接口慢或失败时不能遮住
			// 已经成功返回的战绩列表。
			void this.getMatchDetail(this.matchList[0].gameId);

			return true;
		},
		async syncCurrentUserHistory(
			puuid: string,
			requestId: number,
			summonerName = "",
			options?: { forceRefresh?: boolean },
		) {
			// 给底部进度条组件一个唯一 rowId，让它能把定时器和具体行绑定。
			// 时间戳 + 随机后缀足以保证短时间内不会撞 id。
			const rowId = Date.now() * 1000 + Math.floor(Math.random() * 1000);
			const initialRow: HistoryCacheSyncStatus = {
				kind: "syncing",
				currentPage: 0,
				totalPages: null,
				totalCount: null,
				maxPages: HISTORY_COLD_START_PAGES,
				cachedGames: 0,
				downloadedGames: 0,
				message: options?.forceRefresh
					? "强制全量同步"
					: "准备开始同步",
				detail: "",
				summonerName,
				rowId,
			};
			// 先更新主状态再进入第一个异步 IPC，避免这段时间内窗口
			// 聚焦触发自动 init，把正在启动的同步误判成 idle 并取消掉。
			this.historyCacheSync = initialRow;
			this.historySyncStripRows = [
				...this.historySyncStripRows,
				initialRow,
			];

			const updateRow = (next: HistoryCacheSyncStatus) => {
				if (requestId !== this.queryRequestId) return;
				this.historyCacheSync = next;
				this.historySyncStripRows = this.historySyncStripRows.map(
					(row) => (row.rowId === rowId ? { ...next, summonerName, rowId } : row),
				);
			};

			const result = await baseMatch.syncCurrentUserHistory(
				puuid,
				(progress) => updateRow(progress),
				() => requestId === this.queryRequestId && lcuStatus.connected,
				{ forceRefresh: options?.forceRefresh === true },
			);

			if (requestId !== this.queryRequestId) {
				// 被新的 init 抢占：本行标记为 cancelled，组件会过滤掉不显示。
				this.historySyncStripRows = this.historySyncStripRows.map(
					(row) =>
						row.rowId === rowId
							? { ...row, kind: "cancelled" }
							: row,
				);
				return;
			}

			updateRow(result);

			// 缓存命中 / 全量下载完成的两种情况都视为本地缓存已对齐服务器。
			// 顶部 "强制同步" 按钮的可见性就靠这个开关控制。
			if (result.kind === "complete") {
				this.historyCacheFull = true;
			}
			// 主动缓存有明确窗口，但这不应把服务器总量误当成缓存页数。
			// 只要服务器报告总数，顶部页数就严格按服务器总数计算；
			// 没有总数时才回退到当前已缓存数量。
            if (this.filter !== 0) return;
			if (result.totalCount !== null) {
				this.matchTotalCount = result.totalCount;
				this.matchAvailableCount = Math.max(this.matchAvailableCount, result.totalCount);
				this.matchPageCount = Math.max(
					1,
					Math.ceil(
						this.matchAvailableCount / HISTORY_HOMEPAGE_PAGE_SIZE,
					),
				);
				return;
			}

			if (this.matchTotalCount === null) {
				const availableCount = Math.max(
					result.cachedGames,
					this.matchAvailableCount,
				);
				this.matchAvailableCount = availableCount;
				this.matchPageCount = Math.max(
						1,
						Math.ceil(
							this.matchAvailableCount / HISTORY_HOMEPAGE_PAGE_SIZE,
						),
						result.kind === "limited"
							? Math.ceil(
								this.matchAvailableCount / HISTORY_HOMEPAGE_PAGE_SIZE,
							) + 1
							: 1,
				);
			}
		},
		dismissHistorySyncStripRow(rowId: number) {
			this.historySyncStripRows = this.historySyncStripRows.filter(
				(row) => row.rowId !== rowId,
			);
		},
		async forceRefreshHistoryCache() {
            if (!lcuStatus.connected) return;
			// 用户主动要求忽略缓存重新拉最近 25 页。逻辑上 bump 一个新的
			// queryRequestId，让任何进行中的旧同步走 cancelled 收尾，
			// 然后用新的 requestId 触发强制同步。同步进行中再点按钮
			// 是幂等的：会再次 bump 取消前一次、再起一次。
			const puuid = this.sumInfo?.info?.puuid;
			if (!puuid) return;
			const name = this.sumInfo?.info?.name ?? "";
			this.queryRequestId += 1;
			const requestId = this.queryRequestId;
			this.historyCacheFull = false;
			await this.syncCurrentUserHistory(puuid, requestId, name, {
				forceRefresh: true,
			});
		},
		/**
		 * 窗口重新获得焦点时由 useWindowFocusRefresh 触发。
		 * 命中任一前置守卫时直接返回原因字符串，便于调用方做日志分流；
		 * 仅在通过所有守卫时才会写入 lastAutoRefreshedAt 并跑一次 init()。
		 * 复用现有 queryRequestId 自增与 matchLoading 状态，UI 那边会自动
		 * 走 <loading-anime /> 反馈，不需要额外 toast。
		 */
		async maybeAutoRefreshOnFocus(): Promise<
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
        async getSpecialMatchList(filter: number | MatchModeKey, puuid?: string, page = 1) {
            puuid ??= this.sumInfo?.info.puuid;
            this.filter = filter;
            this.page = page;
            if (!puuid) return;
            const version = ++this.pageRequestId;
            if (!filter) {
                await this.refreshMatchAvailableCount(puuid, 0, version);
                if (version !== this.pageRequestId) return;
                await this.getMatchList(page);
                return;
            }
            const result = await baseMatch.querySpecialMatchWithSource(puuid, filter, (page - 1) * HISTORY_HOMEPAGE_PAGE_SIZE, HISTORY_HOMEPAGE_PAGE_SIZE);
            if (version !== this.pageRequestId) return;
            this.matchList = result.matches;
            this.matchSource = result.source;
            this.matchLocalCacheUsed = true;
            this.matchSourceEndpoints = [];
            this.matchAvailableCount = result.availableCount;
            this.matchPageCount = Math.max(1, Math.ceil(result.availableCount / HISTORY_HOMEPAGE_PAGE_SIZE));
            this.matchError = result.matches.length ? null : "该模式暂无本地战绩。";
            if (result.matches.length) await this.getMatchDetail(result.matches[0].gameId);
            else { ++this.detailRequestId; this.participantsInfo = null; this.detailLoading = false; }
        },
		async getMatchDetail(gameId: number) {
			const detailRequestId = ++this.detailRequestId;
			this.detailLoading = true;
			this.participantsInfo = null;
			this.matchError = null;
			try {
				const participantsInfo = await matchDetials.queryGameDetail(
					gameId,
					this.summonerId,
					this.sumInfo?.info.puuid,
				);
				if (detailRequestId !== this.detailRequestId) {
					return false;
				}
				if (participantsInfo === null) {
					this.matchError =
						"对局列表已返回，但详情接口没有返回可展示的数据。";
					return false;
				}
				this.participantsInfo = participantsInfo;
				return true;
			} catch (error) {
				if (detailRequestId !== this.detailRequestId) {
					return false;
				}
				logger.error({
					tag: "queryMatch.fetch_details",
					message: "加载对局详情失败",
					context: {
						detailRequestId,
						error: String(error).slice(0, 200),
					},
				});
				this.participantsInfo = null;
				this.matchError =
					"对局详情查询失败，请切换其它对局重试；如果接口无数据，页面会保留当前提示。";
				return false;
			} finally {
				if (detailRequestId === this.detailRequestId) {
					this.detailLoading = false;
				}
			}
		},
		async queryMatchDetail(gameId: number, summonerId: number, puuid?: string) {
			return await matchDetials.queryGameDetail(
				gameId,
				summonerId,
				puuid,
			);
		},

		},
});

export default useMatchStore;
