<script setup lang="ts">
import { computed, defineAsyncComponent, onMounted, onBeforeUnmount, reactive, ref, Ref } from "vue";
import QuerySummoner from "@/recentMatch/utils/querySummoner";
import Dashboard from "@/recentMatch/components/dashboard.vue";
import TeamScoutingBoard from "@/recentMatch/components/TeamScoutingBoard.vue";
import {
    ChampInfoTypes,
    ChampTinyTypes,
    MatchItemTypes,
    RecentAllSumInfo,
    RecentNetworkAnalysis,
    RecentHistoryStatus,
    RecentSumInfo,
    RecentMatchLoadingState,
} from "@/shared/types/queryTypes";
import { logger } from "@/utils/logger";
import QueryMatch from "@/recentMatch/utils/queryMatch";
// 对局详情抽屉组件链路上挂着 matchDetails / matchDrawer / matchDetailsFighter
// / matchConHeader + 30KB 的 matchDetails.ts。仅在用户打开抽屉时按需拉取，
// 对局内面板首屏只需要渲染 dashboard + TeamScoutingBoard。
const MatchContent = defineAsyncComponent(
    () => import("@/queryMatch/common/matchContent.vue"),
);
import MatchDetails from "@/queryMatch/utils/matchDetails";
import type { ParticipantsInfo } from "@/shared/types/match";
import { NDrawer, NResult, NSkeleton, NButton, NSpin } from "naive-ui";
import { replayRoster, resolvePanelRoster } from "./utils/panel";
import { recentTeamSummary } from "@/shared/domain/teamMetrics";
import { readLocalSumInfo } from "@/utils/localSumInfo";
import { assetUrl } from "@/utils/assetUrl";
import { modeForQueue } from "@/shared/domain/matchMode";
import { HISTORY_CACHE_PAGE_SIZE } from "@/shared/domain/historyConfig";
import { preloadRosterHistory, getCachedSessionByLcuGameId, getCachedGameDetail, type CachedSessionPlayerPick } from "@/shared/services/db/databaseCache";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { listen } from "@tauri-apps/api/event";
import ChampInfo from "@/recentMatch/components/champInfo.vue";
import { requestFetch } from "@/shared/services/http";
import {
    cacheChampionDetail,
    getCachedChampionDetail,
} from "@/shared/services/db/databaseCache";
import { applyFastRecentAnalysis } from "@/shared/domain/party/playerAndPartyStats";
import { clearRecentAnalysisCache, loadRecentTeamAnalysis } from "@/recentMatch/utils/recentAnalytics";
import { RecentAnalysisProgress } from "@/shared/domain/history/analysisHistory";
import {
    HISTORY_FRIEND_FALLBACK_LIMIT,
    HISTORY_PANEL_PREVIEW_COUNT,
} from "@/shared/domain/historyConfig";
import type { CurrentMatchProgress } from "@/recentMatch/utils/querySummoner";
import RecentNetworkGraph from "@/recentMatch/components/recentNetworkGraph.vue";
import { MATCH_HISTORY_ENDPOINT_LABELS } from "@/lcu/aboutMatch";

import { createAnalysisSession } from "./utils/runAnalysis";
import { historyTasks } from "@/shared/services/taskQueue";
let controller = new AbortController();
const querySummoner = new QuerySummoner();
const queryMatch = new QueryMatch();

const viewState = ref<"loading" | "ready" | "error" | "replay">("loading");
const replayGameId = ref<number | null>(Number(new URLSearchParams(location.search).get("replayGameId")) || null);
let generation = 0, detailVersion = 0;
const detailLoading = ref(false);
const friendList: Ref<RecentSumInfo[]> = ref([]);
const enemyList: Ref<RecentSumInfo[]> = ref([]);
const queueId: Ref<number> = ref(0);
const winCount = computed(() => ({
    friend: recentTeamSummary(friendList.value),
    enemy: recentTeamSummary(enemyList.value),
}));
const recentAnalysisLoading = ref(false);
const isNetworkModal = ref(false);
const networkAnalysis: Ref<RecentNetworkAnalysis | null> = ref(null);
const loadingState = reactive<RecentMatchLoadingState>({
    stage: "players",
    completed: 0,
    total: 10,
    message: "正在读取本局玩家",
    detail: "正在连接游戏数据接口…",
});

const setLoadingState = (next: Partial<RecentMatchLoadingState>) => {
    Object.assign(loadingState, next);
};

const historySourceLabels = computed(() => {
    const endpoints = new Set(
        [...friendList.value, ...enemyList.value].flatMap(
            (player) => player.historyStatus?.sourceEndpoints || [],
        ),
    );
    return Array.from(endpoints).map(
        (endpoint) =>
            MATCH_HISTORY_ENDPOINT_LABELS[
                endpoint as keyof typeof MATCH_HISTORY_ENDPOINT_LABELS
            ] || endpoint,
    );
});

const currentId = ref(0);
const matchDetials = new MatchDetails();
const isDetailModal = ref(false);
const isDetailModalLeft = ref(true);
const participantsInfo: Ref<ParticipantsInfo | null> = ref(null);
const isChampInfo = ref(false);
const champInfo: Ref<{ info: null | ChampTinyTypes; list: ChampInfoTypes[] }> =
    ref({ info: null, list: [] });

const stops: (() => void)[] = [];
onMounted(async () => {
    stops.push(await listen<number>("load_replay_game", ({payload}) => { replayGameId.value = payload; init(); }));
    stops.push(await listen("recent_match_reload", () => { replayGameId.value = null; init(); }));
    stops.push(await listen("hide_live_panel", () => { if (!replayGameId.value) void getCurrentWindow().hide(); }));
    init();
});
onBeforeUnmount(() => { controller.abort(); ++generation; stops.forEach(stop => stop()); });

async function loadReplay(gameId: number) {
    const self = readLocalSumInfo().puuid;
    const session = await getCachedSessionByLcuGameId(gameId);
    const fromSession = session && replayRoster(gameId, session.queueId, session.picks, self);
    if (fromSession) return fromSession;
    const detail = await getCachedGameDetail(gameId);
    for (const payload of [detail?.rawPayloadSgp, detail?.rawPayload]) {
        type Participant = CachedSessionPlayerPick & { participantId: number; riotIdGameName?: string };
        const game = payload as { queueId: number; participants?: Participant[]; participantIdentities?: {participantId: number; player: Participant}[] } | null;
        if (!Array.isArray(game?.participants)) continue;
        const picks = game.participants.map(p => ({
            ...game.participantIdentities?.find(i => i.participantId === p.participantId)?.player,
            ...p, gameName: p.riotIdGameName || p.gameName || game.participantIdentities?.find(i => i.participantId === p.participantId)?.player.gameName,
        }));
        const roster = replayRoster(gameId, game.queueId, picks, self);
        if (roster) return roster;
    }
    return null;
}

const queryAllSumInfo = async (version: number): Promise<RecentAllSumInfo | null> =>
    querySummoner.fromLcuQuery((progress: CurrentMatchProgress) => {
        if (version !== generation) return;
        setLoadingState({
            stage: "players",
            completed: progress.loaded,
            total: progress.total,
            message: progress.message,
            detail: progress.loaded >= progress.total
                ? "正在准备读取最近战绩…"
                : "游戏加载阶段可能暂时缺少玩家，已识别的数据会先显示。",
        });
    });

const normalizeMatchList = (matches: MatchItemTypes[]): MatchItemTypes[] => {
    const unique = new Map<number, MatchItemTypes>();
    for (const match of matches) {
        if (!Number.isFinite(match.gameId)) continue;
        const previous = unique.get(match.gameId);
        const currentCreation = Number(match.gameCreation || 0);
        const previousCreation = Number(previous?.gameCreation || 0);
        if (!previous || currentCreation > previousCreation) {
            unique.set(match.gameId, match);
        }
    }

    return Array.from(unique.values()).sort(
        (left, right) =>
            Number(right.gameCreation || 0) - Number(left.gameCreation || 0),
    );
};

const commitHistoryResult = (
    summoner: RecentSumInfo,
    result: [RecentSumInfo["matchList"], number, RecentHistoryStatus],
    isFri: boolean,
    onComplete?: () => void,
) => {
    const targetList = isFri ? friendList.value : enemyList.value;
    const oldIndex = targetList.findIndex((item) => item.puuid === summoner.puuid);
    const matchList = normalizeMatchList(result[0]).slice(0, HISTORY_PANEL_PREVIEW_COUNT);

    // 胜场和总场次始终从去重后的最终列表重算，不能信任不同数据源
    // 合并前的数量，否则边界重复会污染顶部的队伍胜率。
    const updated = { ...summoner, matchList, historyStatus: result[2] };
    if (oldIndex >= 0) targetList[oldIndex] = updated;
    else targetList.push(updated);
    targetList.sort((left, right) => left.teamParticipantId - right.teamParticipantId);
    onComplete?.();
};

const init = () => {
    // 面板刷新时清理上一轮结果，避免胜场和进度重复累计。
    // 历史分析缓存也必须在新一局重新建立，避免复用上一局的玩家快照。
    controller.abort();
    controller = new AbortController();
    const version = ++generation;
    const replay = replayGameId.value;
    viewState.value = "loading";
    isDetailModal.value = false;
    ++detailVersion;
    clearRecentAnalysisCache();
    friendList.value = [];
    enemyList.value = [];
    networkAnalysis.value = null;
    recentAnalysisLoading.value = false;
    setLoadingState({
        stage: "players",
        completed: 0,
        total: 10,
        message: replay ? "正在读取复盘阵容" : "正在读取本局玩家",
        detail: replay ? "正在读取本地对局缓存…" : "正在连接游戏数据接口…",
    });

    void (async () => {
        try {
            const allSumInfo = await resolvePanelRoster(replay, loadReplay, () => queryAllSumInfo(version));
            if (version !== generation) return;
            if (allSumInfo === null) {
                viewState.value = "error";
                setLoadingState({
                    stage: "error",
                    message: "本局玩家读取失败",
                    detail: replay ? "本地缓存缺少完整十人阵容。" : "未取得 LCU 对局数据，请确认游戏仍在加载或已进入对局。",
                });
                return;
            }

            viewState.value = replay ? "replay" : "ready";
            queueId.value = allSumInfo.queueId;
            // 先把当前已识别的玩家渲染出来，历史接口不再阻塞本局阵容显示。
            friendList.value = allSumInfo.friendList;
            enemyList.value = allSumInfo.enemyList;
            const playerTotal = friendList.value.length + enemyList.value.length;
            setLoadingState({
                stage: "history",
                completed: 0,
                total: Math.max(playerTotal, 10),
                message: replay ? "正在读取本地战绩" : "正在读取缓存并校验服务器最新战绩",
                detail: replay ? "按复盘阵容读取每名玩家的本地战绩。" : playerTotal < 10
                    ? `当前已识别 ${playerTotal}/10 人，先显示已有玩家。`
                    : `每名玩家仅消费本地 PG 缓存；本地无缓存时拉取服务器最近 1 页（最多 ${HISTORY_FRIEND_FALLBACK_LIMIT} 场）作为兜底。`,
            });

            let completedHistory = 0;
            const onHistoryComplete = () => {
                completedHistory += 1;
                setLoadingState({
                    stage: "history",
                    completed: completedHistory,
                    total: Math.max(playerTotal, 10),
                    message: replay ? "正在读取本地战绩" : "正在读取缓存并校验服务器最新战绩",
                    detail: `${completedHistory}/${playerTotal} 名玩家的基础战绩已完成。`,
                });
            };

            // 每个玩家都必须按自己的 PUUID + 模式读取历史。旧的主面板
            // simpleMatchList 只有 summonerId 索引，无法证明记录属于当前
            // 队友，不能再作为队友历史的快捷数据源。
            await preloadRosterHistory(
                [allSumInfo.friendList, allSumInfo.enemyList].map(team => team.map(p => p.puuid)),
                modeForQueue(allSumInfo.queueId), HISTORY_CACHE_PAGE_SIZE,
            );
            if (version !== generation) return;
            await Promise.all([
                getCompleteSumInfo(
                    allSumInfo.friendList,
                    allSumInfo.queueId,
                    true,
                    version, Boolean(replay), onHistoryComplete,
                ),
                getCompleteSumInfo(
                    allSumInfo.enemyList,
                    allSumInfo.queueId,
                    false,
                    version, Boolean(replay), onHistoryComplete,
                ),
            ]);

            if (version !== generation) return;
            applyFastRecentAnalysis([
                ...friendList.value,
                ...enemyList.value,
            ]);
            recentAnalysisLoading.value = true;
            const session = createAnalysisSession(controller.signal);
            void loadRecentTeamAnalysis(
                friendList.value,
                enemyList.value,
                allSumInfo.queueId,
                allSumInfo.currentGameId,
                (progress: RecentAnalysisProgress) => {
                    if (version !== generation) return;
                    setLoadingState({
                        stage: progress.stage === "cache" ? "history" : progress.stage,
                        completed: progress.completed,
                        total: progress.total,
                        message: progress.message,
                        detail: progress.stage === "full"
                            ? `${progress.completed}/${progress.total} 名玩家已完成战绩汇总。`
                            : `最近 ${HISTORY_PANEL_PREVIEW_COUNT} 场个人战绩已可查看；组队初筛使用当前模式最近5局（含当前），后台继续核验最新窗口。`,
                    });
                }, Boolean(replay), controller.signal, session.run,
            )
                .then((analysis) => {
                    if (version === generation) networkAnalysis.value = analysis;
                })
                .catch((error) => {
                    if (version !== generation) return;
                    logger.error({
                        tag: "recent.analysis_panel",
                        message: "加载最近团队分析失败",
                        context: { error: String(error).slice(0, 200) },
                    });
                    setLoadingState({
                        stage: "error",
                        message: "最近历史分析部分失败",
                        detail: `最近 ${HISTORY_PANEL_PREVIEW_COUNT} 场仍可查看，团队分析合并失败，可稍后重试。`,
                    });
                })
                .finally(() => {
                    session.close();
                    if (version === generation) recentAnalysisLoading.value = false;
                });
        } catch (error) {
            if (version !== generation) return;
            logger.error({
                tag: "recent.analysis_panel",
                message: "初始化最近对局面板失败",
                context: { error: String(error).slice(0, 200) },
            });
            viewState.value = "error";
            setLoadingState({
                stage: "error",
                message: "对局数据加载失败",
                detail: "请确认 League 客户端和游戏进程正常运行后重试。",
            });
        }
    })();
};

const getCompleteSumInfo = async (
    sumInfos: RecentSumInfo[],
    queueId: number,
    isFri: boolean,
    version: number, localOnly: boolean,
    onComplete?: () => void,
) => {
    await Promise.all(
        sumInfos.map(async (summoner) => {
            const result = await historyTasks.schedule(0, () => queryMatch.queryMatchHistory(
                summoner.puuid,
                queueId,
                summoner.summonerId,
                localOnly,
            ), controller.signal);
            if (version !== generation) return;
            commitHistoryResult(summoner, result, isFri, onComplete);
        }),
    );
};

const openDetailDrawer = async (
    gameId: number,
    summonerId: number,
    isFri: boolean,
    champId: number, puuid?: string,
) => {
    const request = ++detailVersion;
    isChampInfo.value = false;
    participantsInfo.value = null;
    detailLoading.value = false;
    isDetailModalLeft.value = isFri;
    if (gameId === 0 && summonerId === 0) {
        isChampInfo.value = true;
        isDetailModal.value = true;
        champInfo.value = {info: null, list: []};
        await getChampInfoList(champId, request);
        return;
    }

    detailLoading.value = true;
    isDetailModal.value = true;
    const matchInfo = await matchDetials.queryGameDetail(gameId, summonerId, puuid, !!replayGameId.value).catch(() => null);
    if (request !== detailVersion) return;
    detailLoading.value = false;
    if (matchInfo !== null) {
        currentId.value = summonerId;
        participantsInfo.value = matchInfo;
    }
    isDetailModal.value = true;
};

interface ChampPayload {
    hero: { name: string; title: string; alias: string; roles: string[] };
    spells: ChampInfoTypes[];
}

const applyChampPayload = (payload: ChampPayload) => {
    if (!payload?.spells) return false;
    const info: ChampTinyTypes = {
        name: payload.hero.name + " " + payload.hero.title,
        alias: assetUrl("champion", `${payload.hero.alias}.png`),
        roles: payload.hero.roles,
    };
    champInfo.value.info = info;
    // 定义排序顺序
    const order = ["q", "w", "e", "r", "passive"];
    // 对数组进行排序（slice() 防止 sort 原地修改 payload）
    champInfo.value.list = payload.spells
        .slice()
        .sort(
            (a: ChampInfoTypes, b: ChampInfoTypes) =>
                order.indexOf(a.spellKey) - order.indexOf(b.spellKey),
        );
    return true;
};

const getChampInfoList = async (champId: number, request: number) => {
    try {
        // PG 优先：点过的英雄不再走 gtimg.com 跨域 HTTPS。
        const cached = await getCachedChampionDetail(champId);
        if (request !== detailVersion) return;
        if (cached && applyChampPayload(cached.payload as ChampPayload)) {
            return;
        }
        if (replayGameId.value || navigator.onLine === false) return;
        const url = `https://game.gtimg.cn/images/lol/act/img/js/hero/${champId}.js?ts=2893692`;
        const res = await requestFetch<unknown>(url, "GET");
        if (res !== null && (res as { spells?: unknown })?.spells) {
            if (request === detailVersion) applyChampPayload(res as ChampPayload);
            await cacheChampionDetail(champId, res);
        }
    } catch (error) {
        logger.error({
            tag: "recent.champ_info",
            message: "加载英雄信息列表失败",
            context: { champId, error: String(error).slice(0, 200) },
        });
    }
};

</script>

<template>
    <div class="main recent-page bg-neutral-100 dark:bg-neutral-900">
        <dashboard
            class="recent-dashboard"
            @open-network="isNetworkModal = true"
            :win-count="winCount"
            :replay-game-id="replayGameId" @refresh="init"
            :queue-id="queueId"
            :analysis-loading="recentAnalysisLoading"
            :loading-state="loadingState"
            :history-source-labels="historySourceLabels"
        />

        <div v-if="viewState === 'loading'" class="roster-skeleton"><n-skeleton v-for="i in 10" :key="i" height="210px" /></div>
        <n-result v-else-if="viewState === 'error'" status="info" title="无法读取对局" :description="loadingState.detail">
            <template #footer><n-button @click="init">重试</n-button></template>
        </n-result>

        <div v-else class="team-columns">
            <team-scouting-board
                @show-detail="openDetailDrawer"
                :ally-list="friendList"
                :enemy-list="enemyList"
                :analysis-loading="recentAnalysisLoading"
                :loading-state="loadingState"
            />
        </div>
    </div>

    <n-drawer
        style="border-radius: 0.5rem"
        v-model:show="isDetailModal"
        :placement="!isDetailModalLeft ? 'left' : 'right'"
        :auto-focus="false"
        :on-after-leave="
            () => {
                isChampInfo = false;
                champInfo = { info: null, list: [] };
            }
        "
        width="632px"
    >
        <div
            class="bg-white text-neutral-900 p-3 h-full box-border rounded-lg dark:bg-zinc-900 dark:text-neutral-200"
        >
            <champ-info
                v-if="isChampInfo"
                :champ-info-list="champInfo.list"
                :champ-tiny="champInfo.info"
            />

            <n-spin v-else-if="detailLoading" description="正在读取对局详情" />
            <match-content
                :game-id="participantsInfo?.gameId"
                v-else-if="participantsInfo !== null"
                :header-info="participantsInfo.headerInfo"
                :team-one="participantsInfo.teamOne"
                :team-two="participantsInfo.teamTwo"
                :queue-id="participantsInfo.queueId"
                :summoner-id="currentId"
                :is-game-in="true"
            />
            <div
                class="w-full h-full flex justify-center items-center"
                v-else-if="!isChampInfo && participantsInfo === null"
            >
                <n-result
                    size="large"
                    status="418"
                    title="获取当前战绩数据异常"
                    description="请切换其它战绩, 尝试再次获取数据..."
                >
                </n-result>
            </div>
        </div>
    </n-drawer>

    <n-drawer
        v-model:show="isNetworkModal"
        placement="bottom"
        height="420px"
        :auto-focus="false"
    >
        <div
            class="bg-white text-neutral-900 p-4 h-full box-border dark:bg-zinc-900 dark:text-neutral-200"
        >
            <recent-network-graph :analysis="networkAnalysis" />
        </div>
    </n-drawer>
</template>
