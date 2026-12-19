<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from "vue";
import { NEmpty, NSpin, NTag } from "naive-ui";
import {
  type CachedPlayerSummary,
  getHistoryAnalysisSnapshot,
  getCachedPlayerSummary,
  getDatabaseStatus,
  resetDatabaseCache,
  getDatabaseCacheRevision,
} from "@/shared/services/db";
import type { MatchModeKey } from "@/shared/domain/matchMode";
import { loadPlayerCacheAnalysis } from "@/recentMatch/utils/recentAnalytics";
import type {
  PlayerRecentAnalysis,
  PlayerAnalysisProgress,
  PartyGroupAnalysis,
  RecentSumInfo,
  TeammateSynergyStats,
  HistoryAnalysisSnapshot,
  HistoryResultFilter,
  PartyMember,
  RecentNetworkNode,
} from "@/shared/types/analysis";
import RecentNetworkGraph from "@/shared/components/RecentNetworkGraph.vue";
import { selectPartyGroups } from "@/shared/domain/party/partyPresentation";
import { formatRate } from "@/shared/domain/format";
import { championName as championNameShared } from "@/shared/domain/display";
import { positionLabel } from "@/lcu/utils";
import { getChampionImageUrl } from "@/utils/championImage";
import { useSummonerNavigation } from "@/queryMatch/composables/useSummonerNavigation";
import { inferHistoryMode } from "@/queryMatch/utils/historyMode";
import { weekBuckets, inBucket, describeStreak } from "@/shared/domain/analytics/trend";

import AnalyticsToolbar from "./analytics/AnalyticsToolbar.vue";
import AnalyticsOverview from "./analytics/AnalyticsOverview.vue";
import AnalyticsTrendStrip from "./analytics/AnalyticsTrendStrip.vue";
import ChampionStatsTable from "./analytics/ChampionStatsTable.vue";
import PartyRankingGrid from "./analytics/PartyRankingGrid.vue";
import PartyTrendChart from "./analytics/PartyTrendChart.vue";

type PartyRankingMode = "frequency" | "winRate";
type HistoryWindowSize = 20 | 50 | 100 | 500;

const PARTY_TREND_PALETTE = [
  "var(--party-1)",
  "var(--party-2)",
  "var(--party-3)",
  "var(--party-4)",
  "var(--party-5)",
];

const emit = defineEmits<{ openDetail: [gameId: number] }>();
const props = defineProps<{ player: RecentSumInfo }>();

const selectedMode = ref<MatchModeKey>(inferHistoryMode(props.player));
const partyRankingMode = ref<PartyRankingMode>("frequency");
const showPartySubgroups = ref(false);
const includePairs = ref<boolean | null>(null);
const analysis = ref<PlayerRecentAnalysis | null>(null);
const snapshot = ref<HistoryAnalysisSnapshot | null>(null);
const windowSize = ref<HistoryWindowSize>(50);
const selectedResult = ref<HistoryResultFilter>("all");
const snapshotLoading = ref(false);
const analysisProgress = ref<PlayerAnalysisProgress | null>(null);
const loading = ref(false);
const refreshing = ref(false);
const errorMessage = ref("");

let requestId = 0;
let analysisController: AbortController | null = null;
let snapshotTimer: ReturnType<typeof setTimeout> | undefined;
let databaseRequestId = 0;
let snapshotRequestId = 0;

const databaseStatus = ref({
  available: false,
  message: "正在检查 PostgreSQL",
  checkedAt: 0,
});
const cachedPlayerSummary = ref<CachedPlayerSummary>({
  puuid: "",
  modeKey: selectedMode.value,
  matches: 0,
  completeMatches: 0,
  wins: 0,
  latestGameCreation: null,
  sources: [],
});

const { navigate } = useSummonerNavigation();
const navigateToNetworkNode = (node: RecentNetworkNode) => navigate(node as PartyMember);

const availableHistoryGames = computed<number | null>(() => {
  if (
    cachedPlayerSummary.value.modeKey === selectedMode.value &&
    cachedPlayerSummary.value.matches > 0
  ) {
    return cachedPlayerSummary.value.matches;
  }
  const analysisGames = analysis.value?.actualGames || 0;
  return analysisGames > 0 ? analysisGames : null;
});

const relationTotalGames = computed(
  () => analysis.value?.actualGames ?? cachedPlayerSummary.value.matches,
);
const aram = computed(() => ["aram", "hex-aram"].includes(selectedMode.value));
const snapshotTrend = computed(() =>
  snapshot.value ? [...snapshot.value.trend].reverse() : [],
);
const streakLabel = computed(() => describeStreak(selectedResult.value, snapshot.value));

const insightTagType = (kind: string) => {
  if (kind === "quality") return "info";
  if (kind === "champion" || kind === "position") return "warning";
  return "success";
};

const partyRankingSections = computed(() => {
  const groups = selectPartyGroups(analysis.value?.partyGroups || [], {
    showSubgroups: showPartySubgroups.value,
    mode: partyRankingMode.value,
  });
  const byFrequency = partyRankingMode.value === "frequency";
  return [2, 3, 4, 5].map((size) => {
    const matched = groups.filter(
      (group) => group.members.length === size && (byFrequency || group.games >= 5),
    );
    return {
      size,
      label: `${size}人组合`,
      total: matched.length,
      items: matched.slice(0, 5) as PartyGroupAnalysis[],
    };
  });
});

const synergyChampionSummary = (item: TeammateSynergyStats) => {
  const champion = item.champions[0];
  return champion
    ? `${championNameShared(champion.championId)} ${formatRate(champion.winRate)}`
    : "暂无英雄数据";
};

const synergyPositionSummary = (item: TeammateSynergyStats) => {
  const position = item.positions[0];
  return position
    ? `${positionLabel(position.position)} ${formatRate(position.winRate)}`
    : "暂无位置数据";
};

const topPartyTrends = computed(() => {
  const buckets = weekBuckets(Date.now());
  const list = selectPartyGroups(analysis.value?.partyGroups || [], {
    showSubgroups: false,
    mode: "frequency",
  }).filter((g) => g.evidence?.some((e) => !e.isCurrentMatch && buckets.some((b) => inBucket(e.gameCreation, b))));
  const pairs = includePairs.value ?? !list.some((g) => g.members.length >= 3);
  return list
    .filter((g) => pairs || g.members.length >= 3)
    .sort((a, b) => (b.historicalGames ?? b.games) - (a.historicalGames ?? a.games))
    .slice(0, PARTY_TREND_PALETTE.length)
    .map((group) => {
      const key = group.members.map((m) => m.puuid).sort().join("|");
      const selfPuuid = props.player.puuid;
      const label =
        group.members.length === 1
          ? group.members[0]?.summonerName ?? "未知"
          : group.members
              .map((m) => (m.puuid === selfPuuid ? "我" : m.summonerName ?? "?"))
              .filter(Boolean)
              .join(" + ");
      return { key, label, evidence: group.evidence ?? [] };
    });
});

const formatBucketLabel = (timestamp: number) => {
  const date = new Date(timestamp);
  return `${date.getMonth() + 1}/${date.getDate()}`;
};

const partyTrendBuckets = computed(() =>
  weekBuckets(Date.now()).map((bucket) => {
    const segments = topPartyTrends.value.map((trend, groupIndex) => ({
      count: trend.evidence.filter((e) => !e.isCurrentMatch && inBucket(e.gameCreation, bucket)).length,
      groupIndex,
      label: trend.label,
    }));
    return {
      total: segments.reduce((sum, seg) => sum + seg.count, 0),
      segments,
      label: `${formatBucketLabel(bucket.start)} → ${formatBucketLabel(bucket.end)}`,
      shortLabel: formatBucketLabel(bucket.start),
    };
  }),
);

const partyTrendScale = computed(
  () => 140 / Math.max(8, ...partyTrendBuckets.value.map((bucket) => bucket.total)),
);

const databaseInFlight = new Map<
  string,
  Promise<{ status: typeof databaseStatus.value; playerSummary: CachedPlayerSummary }>
>();
const databaseKey = (puuid: string, modeKey: MatchModeKey) =>
  `${getDatabaseCacheRevision()}::${puuid}::${modeKey}`;

const loadSnapshot = async () => {
  clearTimeout(snapshotTimer);
  snapshotTimer = undefined;
  const currentRequest = ++snapshotRequestId;
  snapshotLoading.value = true;
  try {
    const result = await getHistoryAnalysisSnapshot(
      props.player.puuid,
      selectedMode.value,
      windowSize.value,
      selectedResult.value,
    );
    if (currentRequest === snapshotRequestId) snapshot.value = result;
  } finally {
    if (currentRequest === snapshotRequestId) snapshotLoading.value = false;
  }
};

const loadAnalysis = () => {
  const player = props.player;
  const modeKey = selectedMode.value;
  analysisController?.abort();
  const controller = new AbortController();
  analysisController = controller;
  ++snapshotRequestId;
  const currentRequest = ++requestId;
  loading.value = true;
  analysis.value = null;
  snapshot.value = null;
  analysisProgress.value = {
    stage: "cache",
    completed: 0,
    total: 1,
    percentage: 0,
    message: "准备读取本地缓存",
  };
  errorMessage.value = "";

  const initialRevision = getDatabaseCacheRevision();
  const snapshotRequest = loadSnapshot();
  const request = loadPlayerCacheAnalysis(
    player,
    modeKey,
    (progress) => {
      if (currentRequest !== requestId || controller.signal.aborted) return;
      analysisProgress.value = progress;
      if (progress.analysis) analysis.value = progress.analysis;
    },
    controller.signal,
  );

  return request
    .then(async (result) => {
      if (currentRequest === requestId) {
        analysis.value = result;
        await snapshotRequest;
        if (currentRequest === requestId && initialRevision !== getDatabaseCacheRevision()) {
          await loadSnapshot();
        }
      }
    })
    .catch((error) => {
      if (currentRequest !== requestId || controller.signal.aborted) return;
      analysis.value = null;
      analysisProgress.value = null;
      errorMessage.value = `历史战绩分析失败：${String(error)}`;
    })
    .finally(() => {
      if (currentRequest === requestId) loading.value = false;
    });
};

const loadDatabaseInfo = () => {
  const puuid = props.player.puuid;
  const modeKey = selectedMode.value;
  const key = databaseKey(puuid, modeKey);
  const currentRequest = ++databaseRequestId;
  let request = databaseInFlight.get(key);
  if (!request) {
    request = Promise.all([
      getDatabaseStatus(),
      getCachedPlayerSummary(puuid, modeKey),
    ]).then(([status, playerSummary]) => ({ status, playerSummary }));
    databaseInFlight.set(key, request);
    const cleanup = () => {
      if (databaseInFlight.get(key) === request) databaseInFlight.delete(key);
    };
    void request.then(cleanup, cleanup);
  }
  return request.then(({ status, playerSummary }) => {
    if (currentRequest !== databaseRequestId) return;
    databaseStatus.value = status;
    cachedPlayerSummary.value = playerSummary;
  });
};

const refresh = async () => {
  if (refreshing.value) return;
  refreshing.value = true;
  resetDatabaseCache("history-analysis-refresh");
  try {
    await Promise.all([loadDatabaseInfo(), loadAnalysis()]);
  } finally {
    refreshing.value = false;
  }
};

const historyQueryPlan =
  "优先读取 PostgreSQL 全部缓存；发现摘要参与者不完整时，补拉最近 500 场完整队伍并回写缓存。";

watch(selectedMode, () => {
  void loadAnalysis();
  if (selectedMode.value !== cachedPlayerSummary.value.modeKey) {
    void loadDatabaseInfo();
  }
});

watch([windowSize, selectedResult], () => {
  ++snapshotRequestId;
  clearTimeout(snapshotTimer);
  snapshotTimer = setTimeout(() => {
    snapshotTimer = undefined;
    void loadSnapshot();
  }, 200);
});

watch(
  () => [props.player.puuid, props.player.matchList.map((m) => m.gameId).join(",")],
  () => {
    const inferredMode = inferHistoryMode(props.player);
    if (selectedMode.value !== inferredMode) {
      selectedMode.value = inferredMode;
      return;
    }
    analysis.value = null;
    snapshot.value = null;
    void loadAnalysis();
    void loadDatabaseInfo();
  },
);

onMounted(() => {
  void loadDatabaseInfo();
  void loadAnalysis();
});

onBeforeUnmount(() => {
  ++requestId;
  ++databaseRequestId;
  ++snapshotRequestId;
  analysisController?.abort();
  clearTimeout(snapshotTimer);
});
</script>

<template>
  <div class="analytics-panel">
    <AnalyticsToolbar
      :player-name="props.player.summonerName"
      :selected-mode="selectedMode"
      :window-size="windowSize"
      :selected-result="selectedResult"
      :available-games="availableHistoryGames"
      :database-available="databaseStatus.available"
      :database-message="databaseStatus.message"
      :refreshing="refreshing"
      :snapshot-loading="snapshotLoading"
      :query-plan="historyQueryPlan"
      :analysis-progress="analysisProgress"
      :error-message="errorMessage"
      @update:mode="selectedMode = $event"
      @update:window="windowSize = $event"
      @update:result="selectedResult = $event"
      @refresh="refresh"
    />

    <n-spin :show="loading && !analysis && !snapshot">
      <template #description>{{ analysisProgress?.message || "正在读取历史数据" }}</template>

      <div v-if="analysis || snapshot" class="analytics-body">
        <AnalyticsOverview
          v-if="snapshot"
          :snapshot="snapshot"
          :streak-label="streakLabel"
          :aram="aram"
        />

        <div v-if="snapshot" class="trend-insight-grid">
          <AnalyticsTrendStrip
            :trend="snapshotTrend"
            @open-detail="emit('openDetail', $event)"
          />

          <section class="insight-card">
            <strong class="card-heading">复盘提示</strong>
            <div v-if="snapshot.insights.length" class="insight-list">
              <div
                v-for="insight in snapshot.insights.slice(0, 4)"
                :key="`${insight.kind}-${insight.title}`"
                class="insight-row"
              >
                <n-tag size="tiny" :bordered="false" :type="insightTagType(insight.kind)">
                  {{ insight.title }}
                </n-tag>
                <span>
                  {{
                    insight.championId
                      ? championNameShared(insight.championId) + insight.detail
                      : insight.positionKey
                        ? positionLabel(insight.positionKey) + insight.detail
                        : insight.detail
                  }}
                </span>
              </div>
            </div>
            <n-empty v-else size="small" description="暂无复盘提示" />
          </section>
        </div>

        <ChampionStatsTable
          v-if="snapshot"
          :champions="snapshot.champions"
          :aram="aram"
        />

        <section v-if="analysis" class="synergy-card">
          <div class="card-head-block">
            <strong class="card-heading">队友协同表现</strong>
            <span class="card-meta">基于当前模式本地全量 {{ relationTotalGames }} 场记录</span>
          </div>
          <div v-if="analysis.teammateSynergy?.length" class="synergy-list">
            <div
              v-for="item in analysis.teammateSynergy.slice(0, 8)"
              :key="item.teammate.puuid"
              class="synergy-row"
            >
              <button
                type="button"
                class="synergy-name"
                :title="item.teammate.summonerName"
                @click="navigate(item.teammate)"
              >
                {{ item.teammate.summonerName }}
                <n-tag v-if="item.teammate.moderation?.marked" size="tiny" type="error" :bordered="false">
                  黑名单
                </n-tag>
                <n-tag v-else-if="item.teammate.moderation?.reportCount" size="tiny" type="info" :bordered="false">
                  有举报
                </n-tag>
              </button>
              <div class="synergy-meta">
                一起 {{ item.games }} 场 · 我胜率 {{ formatRate(item.winRate) }} ·
                <img
                  v-if="item.champions[0]"
                  :src="getChampionImageUrl(item.champions[0].championId)"
                  width="18"
                  height="18"
                  alt=""
                  class="synergy-champ"
                />
                {{ synergyChampionSummary(item) }}
                <span v-if="!aram && item.positions[0] && positionLabel(item.positions[0].position) !== '未知'">
                  · {{ synergyPositionSummary(item) }}
                </span>
              </div>
            </div>
          </div>
          <n-empty v-else size="small" description="暂无完整队友协同数据" />
        </section>

        <PartyRankingGrid
          v-if="analysis"
          :total-games="relationTotalGames"
          :ranking-mode="partyRankingMode"
          :show-subgroups="showPartySubgroups"
          :sections="partyRankingSections"
          :self-puuid="props.player.puuid"
          :coverage-note="analysis.partyCoverage?.status === 'insufficient' ? analysis.partyCoverage.message : ''"
          @update:ranking-mode="partyRankingMode = $event"
          @toggle-subgroups="showPartySubgroups = !showPartySubgroups"
          @navigate="navigate"
        />

        <PartyTrendChart
          v-if="analysis"
          :include-pairs="includePairs"
          :legend="topPartyTrends"
          :buckets="partyTrendBuckets"
          :scale="partyTrendScale"
          :palette="PARTY_TREND_PALETTE"
          @update:include-pairs="includePairs = $event"
        />

        <section v-if="analysis" class="network-card">
          <RecentNetworkGraph
            context-mode="history"
            :analysis="analysis.network || null"
            :on-node-click="navigateToNetworkNode"
          />
        </section>
      </div>

      <n-empty v-else-if="!loading && !snapshot" description="暂无可用历史战绩" />
    </n-spin>
  </div>
</template>

<style scoped>
.analytics-panel {
  height: 100%;
  min-height: 0;
  box-sizing: border-box;
  overflow-y: auto;
  padding: 0 12px 16px 0;
}

.analytics-body {
  display: flex;
  flex-direction: column;
  gap: 10px;
}

.trend-insight-grid {
  display: grid;
  grid-template-columns: minmax(0, 1.35fr) minmax(240px, 1fr);
  gap: 10px;
  align-items: stretch;
}

.insight-card,
.synergy-card,
.network-card {
  display: flex;
  flex-direction: column;
  gap: 8px;
  padding: 10px 12px;
  border-radius: var(--radius-md);
  border: 1px solid var(--border-subtle);
  background: var(--surface-card);
}

.card-head-block {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  gap: 8px;
}

.card-heading {
  font-size: var(--text-sm);
  color: var(--text-primary);
}

.card-meta {
  font-size: var(--text-xs);
  color: var(--text-muted);
}

.insight-list {
  display: flex;
  flex-direction: column;
  gap: 6px;
}

.insight-row {
  display: flex;
  align-items: flex-start;
  gap: 6px;
  font-size: var(--text-xs);
  color: var(--text-secondary);
  line-height: 1.45;
}

.synergy-list {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 6px 14px;
}

.synergy-row {
  display: flex;
  flex-direction: column;
  gap: 2px;
  padding: 6px 8px;
  border-radius: var(--radius-sm);
  background: var(--surface-subtle);
  min-width: 0;
}

.synergy-name {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  border: none;
  padding: 0;
  background: transparent;
  color: var(--text-primary);
  font-size: var(--text-xs);
  font-weight: 600;
  cursor: pointer;
  text-align: left;
}

.synergy-name:hover {
  color: var(--color-ally);
}

.synergy-meta {
  display: inline-flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 4px;
  font-size: var(--text-xs);
  color: var(--text-secondary);
  font-variant-numeric: tabular-nums;
}

.synergy-champ {
  border-radius: 3px;
}

@media (max-width: 960px) {
  .trend-insight-grid,
  .synergy-list {
    grid-template-columns: 1fr;
  }
}
</style>
