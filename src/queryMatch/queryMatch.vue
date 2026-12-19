<script setup lang="ts">
import QueryHeader from "./components/queryHeader.vue";
import SummonerInfoView from "./components/summonerInfoView.vue";
import MatchMain from "./components/matchMain.vue";
import HistorySyncStrip from "./components/historySyncStrip.vue";
import useMatchStore from "@/queryMatch/store";
import {
    NSkeleton,
    NCard,
    NResult,
    NDrawer,
    NDrawerContent,
    NButton,
    NTabs,
    NTabPane,
} from "naive-ui";
import MatchErr from "@/queryMatch/components/matchErr.vue";
import {
    computed,
    defineAsyncComponent,
    onBeforeMount,
    onBeforeUnmount,
    onMounted,
    Ref,
    ref,
} from "vue";
import { ParticipantsInfo } from "@/queryMatch/utils/MatchDetail";
// 对局详情抽屉组件链路上挂着 matchDetails / matchDrawer / matchDetailsFighter
// / matchConHeader + 30KB 的 matchDetails.ts。仅在用户实际打开抽屉时按需拉取，
// 避免把首屏主战绩列表的 JS 体积拖累几个数量级。
const MatchContent = defineAsyncComponent(
    () => import("@/queryMatch/common/matchContent.vue"),
);
import { takeProfile, type ProfileTarget } from "@/utils/profileNavigation";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { initLcuStatus, lcuStatus, onLcuConnection, onLcuAccountChange } from "@/utils/lcuStatus";
import { querySummonerInfo } from "@/lcu/aboutSummoner";
import { resetDatabaseCache } from "@/recentMatch/utils/databaseCache";
import { readLocalSumInfo } from "@/utils/localSumInfo";
import {
    MatchItemTypes,
    RecentSumInfo,
} from "@/recentMatch/utils/queryTypes";
import { listen } from "@tauri-apps/api/event";
import { useWindowFocusRefresh } from "@/queryMatch/composables/useWindowFocusRefresh";

const matchStore = useMatchStore();
const offlineProfileMessages = {
    "no-default-profile": {
        status: "info",
        title: "暂无可显示的离线玩家档案",
        description: "可以搜索本地已缓存的玩家，或连接 League 客户端同步当前玩家的档案和战绩。",
    },
    "player-not-cached": {
        status: "info",
        title: "本地没有这位玩家的档案",
        description: "可以搜索其他已缓存的玩家，或在 League 客户端连接后重新查询这位玩家。",
    },
    "database-unavailable": {
        status: "warning",
        title: "无法连接本地数据库",
        description: "请在设置中检查 PostgreSQL 状态，点击「重连数据库」后重新读取档案。",
    },
} as const;
const offlineProfileMessage = computed(() => {
    const issue = matchStore.offlineProfileIssue;
    return issue ? offlineProfileMessages[issue.kind] : null;
});
function retryOfflineProfile() {
    const issue = matchStore.offlineProfileIssue;
    if (issue) void matchStore.init(issue.target, issue.locSumId);
}
// 监听 mainWindow 焦点，重新获得焦点且超过 5 分钟节流窗口时自动
// 触发一次完整 init()，避免长时间失焦后看到旧战绩。
useWindowFocusRefresh();
// 历史分析包含图表、数据库统计和较大的分析依赖，仅在用户打开该页签
// 时加载，避免影响主战绩列表的首屏体积和启动时间。
const HistoryAnalyticsPanel = defineAsyncComponent(
    () => import("@/queryMatch/components/historyAnalyticsPanel.vue"),
);
const blackMatchDrawer = ref(false);
const blackMatchDetails: Ref<[ParticipantsInfo, number] | null> = ref(null);
// activeTab 提升到 store 里，让历史分析面板里的可点击玩家 ID
// 在切换召唤师后能直接写回 "matches"。
const stops: (() => void)[] = [];
let disposed = false;
let accountVersion = 0;

const historicalMatches = computed<MatchItemTypes[]>(() => {
    const matches =
        matchStore.recentMatchList20.length > 0
            ? matchStore.recentMatchList20
            : matchStore.matchList || [];
    return matches.map((match) => ({
        champImg: match.champImgUrl,
        championId: match.champId,
        kills: match.kills,
        deaths: match.deaths,
        assists: match.assists,
        isWin: match.isWin,
        gameId: match.gameId,
        queueId: match.queueId,
    }));
});

const analysisPlayer = computed<RecentSumInfo | null>(() => {
    const info = matchStore.sumInfo?.info;
    if (!info) return null;
    // 个人战绩分析只接收已经查询到的历史记录。当前对局的 10 名玩家
    // 以及当前英雄等信息只存在于 recentMatch 游戏内面板，不在这里混入。
    return {
        summonerId: info.currentId,
        summonerName: info.name,
        puuid: info.puuid,
        championUrl: info.imgUrl,
        champId: 0,
        teamParticipantId: 0,
        matchList: historicalMatches.value,
    };
});

onBeforeMount(() => {
    // 判断是否从其它窗口启动的此窗口
    const isQueryRecord = localStorage.getItem("queSumMatch");

    if (isQueryRecord === null) {
        matchStore.init();
    } else {
        handleBlackListMatch(isQueryRecord).then(() => {
            localStorage.removeItem("queSumMatch");
        });
    }
});

onMounted(async () => {
    await initLcuStatus();
    if (disposed) return;
    const navigate = (p: { puuid?: string; summonerId?: number; summonerName?: string }) => {
        matchStore.setActiveTab("matches");
        return matchStore.init({ ...p, fallbackName: p.summonerName });
    };
    const consume = (event?: ProfileTarget) => {
        const target = takeProfile(event);
        if (target) void navigate(target);
    };
    if (getCurrentWindow().label === "mainWindow") {
        const stop = await listen<ProfileTarget>("navigate_summoner", ({payload}) => consume(payload));
        if (disposed) { stop(); return; }
        stops.push(stop);
        consume();
    }
    const refreshAccount = async () => {
        const version = ++accountVersion;
        if (!lcuStatus.connected) return;
        const previous = readLocalSumInfo();
        const requestId = matchStore.queryRequestId;
        const current = await querySummonerInfo(undefined, undefined, undefined, true);
        if (!current || version !== accountVersion || !lcuStatus.connected) return;
        if (previous.puuid !== current.puuid || previous.newPlatformId !== lcuStatus.region || !matchStore.sumInfo) {
            const [{clearMatchPartyCache}, {clearRecentAnalysisCache}] = await Promise.all([
                import("./composables/useMatchPartyAnalysis"),
                import("@/recentMatch/utils/recentAnalytics"),
            ]);
            if (version !== accountVersion || disposed) return;
            clearMatchPartyCache("account changed");
            clearRecentAnalysisCache();
            resetDatabaseCache("account changed");
            matchStore.localSumId = current.currentId;
            if (requestId === matchStore.queryRequestId && matchStore.viewingSelf) {
                await matchStore.init();
            }
        } else if (current.puuid === matchStore.sumInfo.info.puuid && !matchStore.matchLoading && matchStore.page === 1 && !matchStore.filter) {
            await matchStore.refreshFirstPage(current.puuid, matchStore.queryRequestId);
        }
    };
    stops.push(onLcuConnection(phase => {
        if (phase === "connected") void refreshAccount();
        else {
            ++accountVersion;
            const puuid = matchStore.sumInfo?.info.puuid;
            if (phase === "disconnected" && puuid && matchStore.filter === 0) {
                void matchStore.refreshMatchAvailableCount(puuid);
            }
        }
    }));
    stops.push(onLcuAccountChange(refreshAccount));
});
onBeforeUnmount(() => {
    disposed = true;
    ++accountVersion;
    stops.forEach(stop => stop());
});
let trendRequest = 0;
async function openTrend(gameId: number) {
    const request = ++trendRequest;
    const id = matchStore.summonerId, puuid = matchStore.sumInfo?.info.puuid;
    const detail = await matchStore.queryMatchDetail(gameId, id, puuid);
    if (detail && request === trendRequest && puuid === matchStore.sumInfo?.info.puuid) {
        blackMatchDetails.value = [detail,id]; blackMatchDrawer.value = true;
    }
}

const handleBlackListMatch = async (isQueryRecord: string) => {
    const localSumInfo = readLocalSumInfo();
    const locSumId = Number(localSumInfo.summonerId || 0);
    const queSumMatchInfo = isQueryRecord.split("-");
    if (queSumMatchInfo[1] !== "") {
        const participantsInfo = await matchStore.queryMatchDetail(
            Number(queSumMatchInfo[1]),
            Number(queSumMatchInfo[0]),
        );
        if (participantsInfo === null) {
            return;
        }
        blackMatchDetails.value = [
            participantsInfo,
            Number(queSumMatchInfo[0]),
        ];
        blackMatchDrawer.value = true;
    }
    await matchStore.init(Number(queSumMatchInfo[0]), locSumId);
};
const clearBlackMatch = () => {
    blackMatchDetails.value = null;
    blackMatchDrawer.value = false;
};
</script>

<template>
    <div class="main bg-neutral-100 dark:bg-neutral-900">
        <div data-tauri-drag-region class="dragDiv"></div>

        <query-header class="query-header" />

        <div class="query-workspace">
            <summoner-info-view
                v-if="matchStore.sumInfo"
                :key="matchStore.sumInfo.info.puuid"
                :sum-info="matchStore.sumInfo"
                class="query-profile"
            />
            <div class="query-profile" v-else></div>
            <div class="query-results">
                <n-card
                    v-if="!matchStore.matchLoading || matchStore.matchList?.length"
                    class="query-result-card shadow"
                    size="small"
                    content-style="padding:0 0 0 12px"
                >
                    <div v-if="offlineProfileMessage" class="w-full h-full flex justify-center items-center">
                        <n-result
                            :status="offlineProfileMessage.status"
                            :title="offlineProfileMessage.title"
                            :description="offlineProfileMessage.description"
                        >
                            <template #footer>
                                <n-button @click="retryOfflineProfile">重新读取档案</n-button>
                            </template>
                        </n-result>
                    </div>
                    <n-tabs
                        v-else
                        :value="matchStore.activeTab"
                        @update:value="matchStore.setActiveTab"
                        class="match-tabs"
                        type="line"
                        size="small"
                    >
                        <n-tab-pane display-directive="show:lazy" name="matches" tab="对局详情">
                            <match-err
                                v-if="matchStore.matchList === null"
                                :message="matchStore.matchError || undefined"
                            />
                            <match-main
                                v-else-if="matchStore.matchList.length !== 0"
                                :summoner-id="matchStore.summonerId"
                            />
                            <div
                                v-else-if="!matchStore.matchLoading"
                                class="w-full h-full flex justify-center items-center"
                            >
                                <n-result
                                    size="large"
                                    status="404"
                                    title="没有可展示的战绩"
                                    :description="
                                        matchStore.matchError ||
                                        '此页不存在数据，请返回前一页'
                                    "
                                >
                                    <template #footer>
                                        <n-button type="error">
                                            生活总归带点荒谬
                                        </n-button>
                                    </template>
                                </n-result>
                            </div>
                        </n-tab-pane>
                        <n-tab-pane display-directive="show:lazy" name="analytics" tab="历史分析">
                            <history-analytics-panel
                                v-if="analysisPlayer"
                                :key="analysisPlayer.puuid"
                                :player="analysisPlayer" @open-detail="openTrend"
                            />
                            <div
                                v-else
                                class="w-full h-full flex justify-center items-center"
                            >
                                <n-result
                                    status="info"
                                    title="正在读取当前玩家"
                                    description="查询到召唤师信息后即可开始历史分析"
                                />
                            </div>
                        </n-tab-pane>
                    </n-tabs>
                </n-card>
                <n-card
                    v-else
                    class="query-result-card shadow"
                    size="small"
                    content-style="padding:0 0 0 12px"
                >
                    <div class="p-3 grid gap-2"><n-skeleton v-for="row in 8" :key="row" height="42px" /></div>
                </n-card>
            </div>
        </div>
    </div>

    <n-drawer
        v-model:show="blackMatchDrawer"
        @after-leave="clearBlackMatch"
        style="border-radius: 0.5rem"
        :width="658"
        placement="right"
    >
        <n-drawer-content
            body-content-style="padding:24px 12px"
            v-if="blackMatchDetails"
        >
            <match-content
                :game-id="blackMatchDetails[0].gameId" :queue-id="blackMatchDetails[0].queueId"
                :header-info="blackMatchDetails[0].headerInfo"
                :team-two="blackMatchDetails[0].teamTwo"
                :summoner-id="blackMatchDetails[1]"
                :is-game-in="true"
                :team-one="blackMatchDetails[0].teamOne"
            />
        </n-drawer-content>
    </n-drawer>

    <history-sync-strip />
</template>

<style scoped>
.main {
    /* 主窗口现在直接承载战绩工作区，不再为旧的底部导航预留空白。 */
    padding-bottom: 10px;
}

.match-tabs {
    height: 100%;
}

.match-tabs :deep(.n-tabs-pane-wrapper) {
    flex: 1;
    min-height: 0;
}

.match-tabs :deep(.n-tab-pane) {
    height: 100%;
    padding: 0;
}
</style>
