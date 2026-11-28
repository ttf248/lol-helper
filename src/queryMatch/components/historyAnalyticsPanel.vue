<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from "vue";
import {
  NAvatar,
  NButton,
  NButtonGroup,
  NCard,
  NEmpty,
  NProgress,
  NSpin,
  NTag,
} from "naive-ui";
import {
  CachedPlayerSummary,
  getHistoryAnalysisSnapshot,
  getCachedPlayerSummary,
  getDatabaseStatus,
  resetDatabaseCache,
  getDatabaseCacheRevision,
} from "@/recentMatch/utils/databaseCache";
import {
  MATCH_MODES,
  modeLabel,
} from "@/recentMatch/utils/matchMode";
import type { MatchModeKey } from "@/recentMatch/utils/matchMode";
import { loadPlayerCacheAnalysis } from "@/recentMatch/utils/recentAnalytics";
import {
  PlayerRecentAnalysis,
  PlayerAnalysisProgress,
  PartyGroupAnalysis,
  RecentSumInfo,
  TeammateSynergyStats,
  HistoryAnalysisSnapshot,
  HistoryResultFilter,
} from "@/recentMatch/utils/queryTypes";
import RecentNetworkGraph from "@/recentMatch/components/recentNetworkGraph.vue";
import DuoGroupCard from "@/recentMatch/components/DuoGroupCard.vue";
import { selectPartyGroups } from "@/recentMatch/utils/partyPresentation";
import {
  confidenceLabel,
  formatRate,
} from "@/recentMatch/utils/partyDisplay";
import { championName as championNameShared } from "@/recentMatch/utils/display";
import { positionLabel } from "@/lcu/utils";
import { getChampionImageUrl } from "@/utils/championImage";
import { useSummonerNavigation } from "@/queryMatch/composables/useSummonerNavigation";
import type { PartyMember, RecentNetworkNode } from "@/recentMatch/utils/queryTypes";
import { inferHistoryMode } from "@/queryMatch/utils/historyMode";

type PartyRankingMode = "frequency" | "winRate";
type HistoryWindowSize = 20 | 50 | 100 | 500;

const HISTORY_WINDOW_SIZES: readonly HistoryWindowSize[] = [20, 50, 100, 500];

const POSITION_LABEL_CACHE = new Map<string, string>();
const positionName = (position: string) => {
    const cached = POSITION_LABEL_CACHE.get(position);
    if (cached !== undefined) return cached;
    const label = positionLabel(position);
    POSITION_LABEL_CACHE.set(position, label);
    return label;
};

const CHAMPION_IMAGE_CACHE = new Map<number, string>();
const championImage = (championId: number) => {
    const cached = CHAMPION_IMAGE_CACHE.get(championId);
    if (cached !== undefined) return cached;
    const url = getChampionImageUrl(championId);
    CHAMPION_IMAGE_CACHE.set(championId, url);
    return url;
};

import { weekBuckets, inBucket, describeStreak } from "../utils/trend";
const emit = defineEmits<{ openDetail: [gameId: number] }>();
const props = defineProps<{ player: RecentSumInfo }>();
const selectedMode = ref<MatchModeKey>(inferHistoryMode(props.player));
const partyRankingMode = ref<PartyRankingMode>("frequency");
const analysis = ref<PlayerRecentAnalysis | null>(null);
const snapshot = ref<HistoryAnalysisSnapshot | null>(null);
const windowSize = ref<HistoryWindowSize>(50);
const selectedResult = ref<HistoryResultFilter>("all");
const snapshotLoading = ref(false);
const analysisProgress = ref<PlayerAnalysisProgress | null>(null);
const loading = ref(false);
const errorMessage = ref("");
let requestId = 0;
let analysisController: AbortController | null = null;
let snapshotTimer: ReturnType<typeof setTimeout> | undefined;
const refreshing = ref(false);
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
let databaseRequestId = 0;
let snapshotRequestId = 0;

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

const windowOptionLabel = (size: HistoryWindowSize) => {
  if (size !== 500) return `${size} 场`;
  const available = availableHistoryGames.value;
  return available !== null && available < size
    ? `500 场（实际 ${available} 场）`
    : "500 场";
};

const selectedWindowHint = computed(() => {
  if (windowSize.value !== 500) return "";
  const currentSnapshot = snapshot.value;
  const actualGames =
    currentSnapshot?.windowSize === 500
      ? currentSnapshot.actualGames
      : availableHistoryGames.value;
  if (actualGames === null || actualGames === undefined) {
    return "将读取最多 500 场";
  }
  return actualGames < 500
    ? `当前条件实际 ${actualGames} 场`
    : "当前条件将读取最近 500 场";
});

const { navigate } = useSummonerNavigation();
// 关系图节点保留了与 PartyMember 相同的玩家身份字段，直接复用跳转入口。
const navigateToNetworkNode = (node: RecentNetworkNode) =>
  navigate(node as PartyMember);

const snapshotGames = computed(() => snapshot.value?.actualGames ?? 0);
const relationTotalGames = computed(() => analysis.value?.actualGames ?? cachedPlayerSummary.value.matches);
const aram = computed(() => ["aram","hex-aram"].includes(selectedMode.value));
const coverageRate = computed(() => {
  if (snapshot.value) return snapshot.value.quality.detailCoverage;
  const coverage = analysis.value?.dataCoverage;
  if (!coverage || coverage.mergedGames === 0) return null;
  return Math.round((coverage.completeGames / coverage.mergedGames) * 1000) / 10;
});

const snapshotTrend = computed(() =>
  snapshot.value ? [...snapshot.value.trend].reverse() : [],
);

const snapshotMetricRows = computed(() => {
  const metrics = snapshot.value?.metrics;
  if (!metrics) return [];
  return [
    { key: "kda", label: "KDA", metric: metrics.kda, suffix: "" },
    {
      key: "damagePerMinute",
      label: "输出/分钟",
      metric: metrics.damagePerMinute,
      suffix: "",
    },
    {
      key: "goldPerMinute",
      label: "金币/分钟",
      metric: metrics.goldPerMinute,
      suffix: "",
    },
    {
      key: "csPerMinute",
      label: "补刀/分钟",
      metric: metrics.csPerMinute,
      suffix: "",
    },
    {
      key: "visionPerMinute",
      label: "视野/分钟",
      metric: metrics.visionPerMinute,
      suffix: "",
    },
    {
      key: "teamDamageShare",
      label: "团队输出占比",
      metric: metrics.teamDamageShare,
      suffix: "%",
    },
    {
      key: "teamObjectiveScore",
      label: "团队目标物",
      metric: metrics.teamObjectiveScore,
      suffix: "",
    },
    {
      key: "damageTakenPerMinute",
      label: "承伤/分钟",
      metric: metrics.damageTakenPerMinute,
      suffix: "",
    },
    {
      key: "firstTowerRate",
      label: "一塔率",
      metric: metrics.firstTowerRate,
      suffix: "%",
    },
  ];
});

const formatMetric = (value: number | null | undefined, suffix = "") =>
  value === null || value === undefined || !Number.isFinite(value)
    ? "--"
    : `${value.toFixed(1)}${suffix}`;

const formatMetricDelta = (value: number | null | undefined) => {
  if (value === null || value === undefined || !Number.isFinite(value)) return "暂无胜负差异";
  return `${value >= 0 ? "+" : ""}${value.toFixed(1)}`;
};

const streakLabel = computed(() => describeStreak(selectedResult.value, snapshot.value));

const insightTagType = (kind: string) => {
  if (kind === "quality") return "info";
  if (kind === "champion" || kind === "position") return "warning";
  return "success";
};

const trendClass = (win: boolean) => (win ? "trend-point--win" : "trend-point--loss");
const trendTitle = (point: HistoryAnalysisSnapshot["trend"][number]) =>
  `${point.win ? "胜" : "负"} · ${championName(point.championId)} · ${positionName(point.position)}`;
const selectWindow = (size: number) => {
  if (size === 20 || size === 50 || size === 100 || size === 500) {
    windowSize.value = size;
  }
};
const displayWindowSize = (current: HistoryAnalysisSnapshot) =>
  current.actualGames < current.windowSize
    ? current.actualGames
    : current.windowSize;
const selectResult = (result: string) => {
  if (result === "all" || result === "win" || result === "loss") {
    selectedResult.value = result;
  }
};

const showPartySubgroups = ref(false);
// 相同证据的子组默认折叠；频率和胜率是用户显式选择的历史排行。
const partyRankingSections = computed(() => {
  const groups = selectPartyGroups(analysis.value?.partyGroups || [], {
    showSubgroups: showPartySubgroups.value, mode: partyRankingMode.value,
  });
  const byFrequency = partyRankingMode.value === "frequency";
  return [2, 3, 4, 5].map((size) => {
    const matched = groups.filter(
      (group) =>
        group.members.length === size &&
        (byFrequency || group.games >= 5),
    );
    return {
      size,
      label: `${size}人组合`,
      total: matched.length,
      items: matched.slice(0, 5) as PartyGroupAnalysis[],
    };
  });
});

const championName = (championId: number) => championNameShared(championId);

const synergyChampionSummary = (item: TeammateSynergyStats) => {
  const champion = item.champions[0];
  return champion
    ? `${championName(champion.championId)} ${formatRate(champion.winRate)}`
    : "暂无英雄数据";
};

const synergyPositionSummary = (item: TeammateSynergyStats) => {
  const position = item.positions[0];
  return position
    ? `${positionName(position.position)} ${formatRate(position.winRate)}`
    : "暂无位置数据";
};

// 数据库汇总请求在组件内复用，分析任务通过 AbortController 停止后续阶段。
const databaseInFlight = new Map<
  string,
  Promise<{
    status: typeof databaseStatus.value;
    playerSummary: CachedPlayerSummary;
  }>
>();
const databaseKey = (puuid: string, modeKey: MatchModeKey) =>
  `${getDatabaseCacheRevision()}::${puuid}::${modeKey}`;

/**
 * 开黑关系趋势：取 size≥3 的 Top 5 主组，把每个组的 evidence 按 7
 * 天分桶，输出 (bucket × group) 矩阵。柱状条按时间段累加。
 */
const PARTY_TREND_PALETTE = [
  "#f97316", "#22c55e", "#06b6d4", "#a855f7", "#ec4899",
];
const includePairs = ref<boolean | null>(null);
const topPartyTrends = computed(() => {
  const buckets = weekBuckets(Date.now());
  const list = selectPartyGroups(analysis.value?.partyGroups || [], { showSubgroups: false, mode: "frequency" })
    .filter(g => g.evidence?.some(e => !e.isCurrentMatch && buckets.some(b => inBucket(e.gameCreation,b))));
  const pairs = includePairs.value ?? !list.some(g => g.members.length >= 3);
  return list.filter(g => pairs || g.members.length >= 3)
    .sort((a, b) => (b.historicalGames ?? b.games) - (a.historicalGames ?? a.games))
    .slice(0, PARTY_TREND_PALETTE.length)
    .map((group) => {
      const key = group.members
        .map((m) => m.puuid)
        .sort()
        .join("|");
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

const partyTrendBuckets = computed(() => {
  return weekBuckets(Date.now()).map(bucket => {
    const { start: bucketStart, end: bucketEnd } = bucket;
    const segments = topPartyTrends.value.map((trend, groupIndex) => {
      const count = trend.evidence.filter((evidence) => {
        if (evidence.isCurrentMatch) return false;
        return inBucket(evidence.gameCreation, bucket);
      }).length;
      return { count, groupIndex, label: trend.label };
    });
    const total = segments.reduce((sum, seg) => sum + seg.count, 0);
    const label = `${formatBucketLabel(bucketStart)} → ${formatBucketLabel(bucketEnd)}`;
    return { total, segments, label, shortLabel: formatBucketLabel(bucketStart) };
  });
});

// 共享纵轴比例，避免大量历史场次让柱子超出图表并遮挡其他卡片。
const partyTrendScale = computed(() =>
  180 / Math.max(10, ...partyTrendBuckets.value.map((bucket) => bucket.total)),
);

const formatBucketLabel = (timestamp: number) => {
  const date = new Date(timestamp);
  return `${date.getMonth() + 1}/${date.getDate()}`;
};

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
  const request = loadPlayerCacheAnalysis(player, modeKey, (progress) => {
    if (currentRequest !== requestId || controller.signal.aborted) return;
    analysisProgress.value = progress;
    if (progress.analysis) analysis.value = progress.analysis;
  }, controller.signal);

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
      if (databaseInFlight.get(key) === request) {
        databaseInFlight.delete(key);
      }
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
    // 快照与全量分析并行，只有分析期间发生数据写入才重新读取快照。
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
  // 最近窗口通常始终是 20 场，仅监听 length 会漏掉“旧局被新局
  // 替换”的刷新；对局 ID 序列变化才代表分析输入真的变了。
  () => [
    props.player.puuid,
    props.player.matchList.map((match) => match.gameId).join(","),
  ],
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
    <div class="analytics-heading">
      <div>
        <div class="font-medium">历史战绩分析</div>
        <div class="text-xs text-gray-500">
          {{ props.player.summonerName }} · 当前窗口 · {{ modeLabel(selectedMode) }} · 最近 {{ snapshotGames }} 场（本地缓存共 {{ cachedPlayerSummary.matches }} 场）
        </div>
      </div>
      <div class="flex items-center gap-2">
        <n-tag size="small" :type="databaseStatus.available ? 'success' : 'warning'" :bordered="false">
          {{ databaseStatus.available ? "PostgreSQL 已连接" : "实时数据模式" }}
        </n-tag>
        <n-button size="small" secondary :loading="refreshing" :disabled="loading" @click="refresh">刷新</n-button>
      </div>
    </div>

    <div class="analytics-controls">
      <span class="control-label">模式</span>
      <n-button-group size="small">
        <n-button
          v-for="mode in MATCH_MODES"
          :key="mode.key"
          :type="selectedMode === mode.key ? 'primary' : 'default'"
          @click="selectedMode = mode.key"
        >
          {{ mode.label }}
        </n-button>
      </n-button-group>
      <span class="control-label window-label">窗口</span>
      <n-button-group size="small">
        <n-button
          v-for="size in HISTORY_WINDOW_SIZES"
          :key="size"
          :type="windowSize === size ? 'primary' : 'default'"
          @click="selectWindow(size)"
        >
          {{ windowOptionLabel(size) }}
        </n-button>
      </n-button-group>
      <span v-if="selectedWindowHint" class="window-hint">
        {{ selectedWindowHint }}
      </span>
      <span class="control-label window-label">结果</span>
      <n-button-group size="small">
        <n-button
          v-for="result in [
            { key: 'all', label: '全部' },
            { key: 'win', label: '胜局' },
            { key: 'loss', label: '败局' },
          ]"
          :key="result.key"
          :type="selectedResult === result.key ? 'primary' : 'default'"
          @click="selectResult(result.key)"
        >
          {{ result.label }}
        </n-button>
      </n-button-group>
      <n-tag v-if="snapshotLoading" size="small" :bordered="false" type="info">
        正在更新复盘快照
      </n-tag>
    </div>

    <div class="history-query-plan">
      <span class="history-query-plan-label">数据策略</span>
      <span>{{ historyQueryPlan }}</span>
    </div>

    <div v-if="errorMessage" class="error-strip">
      {{ errorMessage }}
      <n-button size="tiny" text type="primary" @click="loadAnalysis">重试</n-button>
    </div>

    <div
      v-if="analysisProgress"
      class="analysis-progress"
      :class="analysisProgress.stage === 'done' ? 'analysis-progress-done' : ''"
    >
      <div class="analysis-progress-heading">
        <span>{{ analysisProgress.message }}</span>
        <span>{{ analysisProgress.percentage }}%</span>
      </div>
      <n-progress
        type="line"
        :percentage="analysisProgress.percentage"
        :show-indicator="false"
        :status="analysisProgress.stage === 'done' ? 'success' : 'default'"
        :height="6"
      />
      <div class="analysis-progress-text">
        <span v-if="analysisProgress.stage === 'cache'">正在按 gameCreation DESC 读取 PostgreSQL 本地缓存，按 500 场分页拉取。</span>
        <span v-else-if="analysisProgress.stage === 'personal'">正在汇总个人胜率、英雄与位置表现。</span>
        <span v-else-if="analysisProgress.stage === 'full'">正在补齐逐局参与者并刷新开黑组合。</span>
        <span v-else-if="analysisProgress.stage === 'relations'">正在计算共同对局、交手胜率和黑名单关联。</span>
        <span v-else>分析完成。</span>
      </div>
    </div>

    <n-spin :show="loading && !analysis && !snapshot">
      <template #description>{{ analysisProgress?.message || "正在读取历史数据" }}</template>

      <div v-if="analysis || snapshot" class="analysis-content">
        <div v-if="snapshot" class="decision-dashboard">
          <div class="dashboard-summary">
            <div class="summary-main">
              <div class="summary-eyebrow">复盘结论 · 最近 {{ displayWindowSize(snapshot) }} 场</div>
              <div class="summary-title">
                {{ snapshot.winRate === null ? "暂无有效样本" : `胜率 ${formatRate(snapshot.winRate)}` }}
              </div>
              <div class="summary-subtitle">
                {{ snapshot.wins }} 胜 {{ snapshot.losses }} 负 · {{ streakLabel }} · {{ snapshot.source }}
              </div>
            </div>
            <div class="summary-status">
              <n-tag size="small" :type="snapshot.quality.detailCoverage >= 70 ? 'success' : 'warning'">
                详情 {{ snapshot.quality.detailGames }}/{{ snapshot.actualGames }} 场
              </n-tag>
              <span>最近 10 场 {{ snapshot.recentWins }}/{{ snapshot.recentGames }}</span>
              <span v-if="snapshot.previousGames">前 10 场 {{ snapshot.previousWins }}/{{ snapshot.previousGames }}</span>
            </div>
          </div>

          <div class="decision-cards">
            <n-card size="small" :bordered="false">
              <div class="metric-label">近期状态</div>
              <div class="decision-value" :class="snapshot.recentWins >= snapshot.recentGames / 2 ? 'value-positive' : 'value-negative'">
                {{ snapshot.recentGames ? formatRate((snapshot.recentWins / snapshot.recentGames) * 100) : "--" }}
              </div>
              <div class="metric-sub">最近 10 场胜率</div>
            </n-card>
            <n-card size="small" :bordered="false">
              <div class="metric-label">最常用英雄</div>
              <div class="decision-value decision-value--text">
                {{ snapshot.champions[0] ? championName(snapshot.champions[0].championId) : "--" }}
              </div>
              <div class="metric-sub" v-if="snapshot.champions[0]">
                {{ snapshot.champions[0].games }} 场 · {{ formatRate(snapshot.champions[0].winRate) }}
              </div>
            </n-card>
            <n-card size="small" :bordered="false">
              <template v-if="aram"><div class="metric-label">场均输出/分</div><strong>{{ formatMetric(snapshot.metrics.damagePerMinute.average) }}</strong><div class="metric-sub">胜负差 {{ formatMetricDelta(snapshot.metrics.damagePerMinute.delta) }} 伤害/分</div></template>
              <template v-else><div class="metric-label">最佳位置</div>
              <div class="decision-value decision-value--text">
                {{ snapshot.positions[0] ? positionName(snapshot.positions[0].position) : "--" }}
              </div>
              <div class="metric-sub" v-if="snapshot.positions[0]">
                {{ snapshot.positions[0].games }} 场 · {{ formatRate(snapshot.positions[0].winRate) }}
              </div></template>
            </n-card>
            <n-card size="small" :bordered="false">
              <div class="metric-label">样本可信度</div>
              <div class="decision-value">{{ Math.round(snapshot.quality.detailCoverage) }}%</div>
              <div class="metric-sub">详情字段覆盖率</div>
            </n-card>
          </div>

          <div class="dashboard-grid">
            <n-card size="small" title="最近战绩趋势" :bordered="false">
              <div v-if="snapshotTrend.length" class="trend-strip">
                <button v-for="point in snapshotTrend" :key="point.gameId" class="trend-avatar" :class="trendClass(point.win)" :title="trendTitle(point)" @click="emit('openDetail',point.gameId)">
                  <img :src="championImage(point.championId)" width="28" height="28" /><small>{{ point.win ? "胜" : "负" }}</small>
                </button>
              </div>
              <n-empty v-else size="small" description="暂无趋势数据" />
              <div class="trend-caption">从左到右为较早到最近；绿色为胜局，红色为败局。</div>
            </n-card>

            <n-card size="small" title="复盘提示" :bordered="false">
              <div v-if="snapshot.insights.length" class="insight-list">
                <div v-for="insight in snapshot.insights.slice(0, 4)" :key="`${insight.kind}-${insight.title}`" class="insight-row">
                  <n-tag size="tiny" :type="insightTagType(insight.kind)">{{ insight.title }}</n-tag>
                  <span>{{ insight.championId ? championName(insight.championId) + insight.detail : insight.positionKey ? positionName(insight.positionKey) + insight.detail : insight.detail }}</span>
                </div>
              </div>
              <n-empty v-else size="small" description="暂无复盘提示" />
            </n-card>
          </div>

          <div class="dashboard-grid">
            <n-card size="small" title="胜局 / 败局关键差异" :bordered="false">
              <div class="metric-comparison-list">
                <div v-for="item in snapshotMetricRows" :key="item.key" class="metric-comparison-row">
                  <span class="comparison-label">{{ item.label }}</span>
                  <span class="comparison-value">胜 {{ formatMetric(item.metric.winAverage, item.suffix) }}</span>
                  <span class="comparison-value comparison-value--loss">负 {{ formatMetric(item.metric.lossAverage, item.suffix) }}</span>
                  <span class="comparison-delta">{{ formatMetricDelta(item.metric.delta) }}</span>
                </div>
              </div>
              <div class="coverage-caption">数值只统计有详情的对局；差值 = 胜局平均 − 败局平均。</div>
            </n-card>

            <n-card size="small" title="数据质量" :bordered="false">
              <div class="quality-grid">
                <div><span>基础样本</span><strong>{{ snapshot.quality.totalGames }} 场</strong></div>
                <div><span>详情样本</span><strong>{{ snapshot.quality.detailGames }} 场</strong></div>
                <div><span>完整 10 人</span><strong>{{ snapshot.quality.completeGames }} 场</strong></div>
                <div><span>详情覆盖</span><strong>{{ snapshot.quality.detailCoverage.toFixed(1) }}%</strong></div>
              </div>
              <div class="coverage-caption">缺少详情的对局仍计入基础胜率，但不会参与伤害、经济、补刀和视野指标。</div>
            </n-card>
          </div>

          <div class="dashboard-grid">
            <n-card :style="aram ? {gridColumn: '1/-1'} : {}" size="small" title="英雄表现" :bordered="false">
              <div v-if="snapshot.champions.length" class="analysis-table">
                <div class="analysis-table-head" :class="{'aram-hero':aram}"><span>英雄</span><span>场次</span><span>胜率</span><span>KDA</span><span>输出/分</span><template v-if="aram"><span>承伤/分</span><span>经济/分</span></template></div>
                <div v-for="hero in snapshot.champions.slice(0, aram ? 10 : 8)" :key="hero.championId" class="analysis-table-row" :class="{'aram-hero':aram}">
                  <span class="table-hero"><n-avatar :size="25" :src="championImage(hero.championId)" />{{ championName(hero.championId) }}</span>
                  <span>{{ hero.games }}</span>
                  <span :class="hero.winRate !== null && hero.winRate >= 50 ? 'value-positive' : 'value-negative'">{{ formatRate(hero.winRate) }}</span>
                  <span>{{ formatMetric(hero.averageKda) }}</span>
                  <span>{{ formatMetric(hero.damagePerMinute) }}</span><template v-if="aram"><span>{{ formatMetric(hero.damageTakenPerMinute) }}</span><span>{{ formatMetric(hero.goldPerMinute) }}</span></template>
                </div>
              </div>
              <n-empty v-else size="small" description="暂无英雄数据" />
            </n-card>

            <n-card v-if="!aram" size="small" title="位置表现" :bordered="false">
              <div v-if="snapshot.positions.length" class="analysis-table">
                <div class="analysis-table-head"><span>位置</span><span>场次</span><span>胜率</span><span>KDA</span><span>视野/分</span></div>
                <div v-for="item in snapshot.positions" :key="item.position" class="analysis-table-row">
                  <span>{{ positionName(item.position) }}</span>
                  <span>{{ item.games }}</span>
                  <span :class="item.winRate !== null && item.winRate >= 50 ? 'value-positive' : 'value-negative'">{{ formatRate(item.winRate) }}</span>
                  <span>{{ formatMetric(item.averageKda) }}</span>
                  <span>{{ formatMetric(item.visionPerMinute) }}</span>
                </div>
              </div>
              <n-empty v-else size="small" description="暂无位置数据" />
            </n-card>
          </div>
        </div>

        <div v-if="!snapshot" class="metric-grid">
          <n-card size="small" :bordered="false">
            <div class="metric-label">整体胜率</div>
            <div class="metric-value">{{ formatRate(analysis?.winRate) }}</div>
            <div class="metric-sub">
              {{ analysis?.wins || 0 }} 胜 / {{ analysis?.actualGames || 0 }} 场
            </div>
          </n-card>
          <n-card size="small" :bordered="false">
            <div class="metric-label">有效样本</div>
            <div class="metric-value">{{ analysis?.actualGames || 0 }}</div>
            <div class="metric-sub">
              缓存 {{ cachedPlayerSummary.matches }} 场 · 已分析 {{ analysis?.actualGames || 0 }} 场
            </div>
          </n-card>
          <n-card size="small" :bordered="false">
            <div class="metric-label">个人置信度</div>
            <div class="metric-value">{{ analysis?.confidence.score || 0 }}</div>
            <div class="metric-sub">
              {{ confidenceLabel(analysis?.confidence.level || "low") }} · 数据来源：PostgreSQL 本地缓存
            </div>
          </n-card>
          <n-card size="small" :bordered="false">
            <div class="metric-label">参与者完整度</div>
            <div class="metric-value">
              {{ coverageRate === null ? "--" : `${coverageRate}%` }}
            </div>
            <div class="metric-sub">
              缓存 {{ analysis?.dataCoverage?.cachedGames || 0 }} · 完整
              {{ analysis?.dataCoverage?.completeGames || 0 }}
            </div>
          </n-card>
        </div>

        <div v-if="!snapshot" class="two-columns">
          <n-card :style="aram ? {gridColumn: '1/-1'} : {}" size="small" title="英雄表现" :bordered="false">
            <div v-if="analysis?.champions.length" class="hero-list">
              <div
                v-for="hero in analysis?.champions.slice(0, 6)"
                :key="hero.championId"
                class="hero-row"
              >
                <n-avatar :size="28" :src="championImage(hero.championId)" />
                <span class="hero-name">{{ championName(hero.championId) }}</span>
                <span>{{ hero.games }}场 · {{ formatRate(hero.winRate) }}</span>
              </div>
            </div>
            <n-empty v-else size="small" description="暂无英雄数据" />
          </n-card>

          <n-card v-if="!aram" size="small" title="位置表现" :bordered="false">
            <div v-if="analysis?.positions.length" class="position-list">
              <div
                v-for="position in analysis?.positions"
                :key="position.position"
                class="position-row"
              >
                <span>{{ positionName(position.position) }}</span>
                <n-progress
                  type="line"
                  :percentage="position.winRate"
                  :show-indicator="false"
                  :height="8"
                />
                <span>{{ formatRate(position.winRate) }}</span>
              </div>
            </div>
            <n-empty v-else size="small" description="暂无位置数据" />
          </n-card>
        </div>

        <n-card v-if="analysis" size="small" title="队友协同表现" :bordered="false">
          <div class="party-ranking-caption">
            基于当前模式本地全量 {{ relationTotalGames }} 场记录，统计我与队友共同参赛时的表现。
          </div>
          <div v-if="analysis.teammateSynergy?.length" class="synergy-list">
            <div
              v-for="item in analysis.teammateSynergy.slice(0, 8)"
              v-memo="[item.games, item.winRate, item.champions[0]?.games, item.champions[0]?.winRate, item.champions[0]?.championId, item.positions[0]?.winRate, item.positions[0]?.position, item.teammate.summonerName, item.teammate.moderation?.marked, item.teammate.moderation?.reportCount]"
              :key="item.teammate.puuid"
              class="synergy-row"
            >
              <div
                class="synergy-name synergy-name--clickable"
                :title="item.teammate.summonerName"
                @click="navigate(item.teammate)"
              >
                {{ item.teammate.summonerName }}
                <n-tag v-if="item.teammate.moderation?.marked" size="tiny" type="error">
                  黑名单
                </n-tag>
                <n-tag
                  v-else-if="item.teammate.moderation?.reportCount"
                  size="tiny"
                  type="info"
                >
                  有举报
                </n-tag>
              </div>
              <div class="text-xs text-gray-500">
                一起 {{ item.games }} 场 · 我胜率 {{ formatRate(item.winRate) }} ·
                <img v-if="item.champions[0]" :src="championImage(item.champions[0].championId)" width="20" height="20" class="inline-block" /> 常用英雄 {{ synergyChampionSummary(item) }} ·
                <span v-if="!aram && item.positions[0] && positionName(item.positions[0].position) !== '未知'">常用位置 {{ synergyPositionSummary(item) }}</span>
              </div>
            </div>
          </div>
          <n-empty v-else size="small" description="暂无完整队友协同数据" />
        </n-card>

        <n-card v-if="analysis" size="small" title="我常和谁开黑 · 组合 Top 5" :bordered="false">
          <div class="party-ranking-caption">
            基于当前模式本地全量 {{ relationTotalGames }} 场历史记录；
            {{ partyRankingMode === "frequency" ? "常玩排行按共同同队场次排序" : "最佳胜率排行要求至少共同 5 场" }}。
          </div>
          <div class="party-ranking-toolbar">
            <n-button size="tiny" @click="showPartySubgroups = !showPartySubgroups">
              {{ showPartySubgroups ? '折叠相同证据子组合' : '展开全部子组合' }}
            </n-button>
            <span class="control-label">排行依据</span>
            <n-button-group size="tiny">
              <n-button
                :type="partyRankingMode === 'frequency' ? 'primary' : 'default'"
                @click="partyRankingMode = 'frequency'"
              >
                常玩排行
              </n-button>
              <n-button
                :type="partyRankingMode === 'winRate' ? 'primary' : 'default'"
                @click="partyRankingMode = 'winRate'"
              >
                最佳胜率
              </n-button>
            </n-button-group>
          </div>
          <div class="party-ranking-grid">
            <div
              v-for="section in partyRankingSections"
              :key="section.size"
              class="party-ranking-section"
            >
              <div class="party-ranking-heading">
                <span>{{ section.label }}</span>
                <span class="text-gray-500">{{ section.total }} 组</span>
              </div>
              <div v-if="section.items.length" class="party-ranking-list">
                <div
                  v-for="(group, index) in section.items"
                  :key="group.members.map((item) => item.puuid).join('-')"
                  class="party-ranking-row"
                >
                  <DuoGroupCard
                    :group="group"
                    :index="index + 1"
                    :self-puuid="props.player.puuid"
                    mode="full"
                    @summoner-click="navigate"
                  />
                </div>
              </div>
              <div v-else class="empty-note">暂无独立证据的达标组合（相同证据子组合可能已折叠）</div>
            </div>
          </div>
          <div class="party-ranking-note">
            判定门槛：双人至少共同同队 2 场，三/四/五人组合至少 3/4/5 场；
            只按同一局的 gameId、队伍归属和完整参与者判断，不按英雄或 KDA 猜测。
            历史关系不代表本局正在组队，证据强度不是组队概率。
            {{ analysis.partyCoverage?.status === 'insufficient' ? analysis.partyCoverage.message : '' }}
          </div>

          <div v-if="analysis?.opponents.length" class="opponent-list">
            <div class="relation-subtitle">历史交手</div>
            <div
              v-for="item in analysis.opponents.slice(0, 8)"
              v-memo="[item.games, item.winRate, item.opponent.summonerName, item.opponent.moderation?.marked, item.opponent.moderation?.reportCount]"
              :key="item.opponent.puuid"
              class="opponent-row"
            >
              <span
                class="opponent-name"
                :title="item.opponent.summonerName"
                @click.stop="navigate(item.opponent)"
              >{{ item.opponent.summonerName }}</span>
              <n-tag v-if="item.opponent.moderation?.marked" size="tiny" type="error">
                黑名单
              </n-tag>
              <n-tag
                v-else-if="item.opponent.moderation?.reportCount"
                size="tiny"
                type="info"
              >
                有举报
              </n-tag>
              <span>
                {{ item.games }} 次交手 · 我方胜率 {{ formatRate(item.winRate) }}
              </span>
            </div>
          </div>
        </n-card>

        <n-card v-if="analysis" size="small" title="开黑关系趋势 · 近 4 周（按周统计）" :bordered="false">
          <div class="party-trend-caption">
            <button @click="includePairs=true" :aria-pressed="includePairs === true">含双人组</button> / <button @click="includePairs=false" :aria-pressed="includePairs === false">仅 3+ 人组</button>
          </div>
          <div class="party-trend-legend">
            <span
              v-for="(trend, idx) in topPartyTrends"
              :key="trend.key"
              class="party-trend-legend-item"
            >
              <span class="party-trend-swatch" :style="{ background: PARTY_TREND_PALETTE[idx % PARTY_TREND_PALETTE.length] }"></span>
              <span>{{ trend.label }}</span>
            </span>
          </div>
          <n-empty v-if="!partyTrendBuckets.some(b => b.total)" description="近 4 周暂无符合条件的同队记录" />
          <div v-else class="party-trend-chart">
            <div
              v-for="(bucket, idx) in partyTrendBuckets"
              :key="idx"
              class="party-trend-bucket"
              :style="{ height: `${bucket.total * partyTrendScale}px` }"
              :title="bucket.label + ' · ' + bucket.segments.map(s => s.label + ' ' + s.count + ' 场').join(' / ')"
            >
              <b class="bucket-total">{{ bucket.total }}</b><div class="party-trend-stack">
                <div
                  v-for="(seg, segIdx) in bucket.segments"
                  :key="segIdx"
                  class="party-trend-segment"
                  :style="{
                    height: `${seg.count * partyTrendScale}px`,
                    background: PARTY_TREND_PALETTE[seg.groupIndex % PARTY_TREND_PALETTE.length],
                  }"
                  :title="`${seg.label} · ${seg.count} 场`"
                ></div>
              </div>
              <div class="party-trend-axis">{{ bucket.shortLabel }}</div>
            </div>
          </div>
        </n-card>

        <n-card v-if="analysis" size="small" title="历史对局关系图" :bordered="false">
          <recent-network-graph
            context-mode="history" :analysis="analysis.network || null"
            :on-node-click="navigateToNetworkNode"
          />
        </n-card>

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
  padding: 0.45rem 0.6rem 1rem;
}

.analytics-heading,
.analytics-controls,
.hero-row,
.position-row,
.relation-row,
.opponent-row {
  display: flex;
  align-items: center;
}

.analytics-heading {
  justify-content: space-between;
  margin-bottom: 0.4rem;
}

.analytics-controls {
  gap: 0.35rem;
  flex-wrap: wrap;
  margin-bottom: 0.4rem;
}

.history-query-plan {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 0.3rem;
  min-height: 1.65rem;
  padding: 0.25rem 0.45rem;
  margin-bottom: 0.4rem;
  border: 1px solid rgba(24, 160, 88, 0.16);
  border-radius: 0.3rem;
  background: rgba(24, 160, 88, 0.045);
  color: var(--text-secondary);
  font-size: 0.66rem;
}

.history-query-plan-label {
  color: var(--color-win);
  font-weight: 600;
}

.control-label,
.metric-label,
.metric-sub {
  font-size: 0.68rem;
  color: var(--text-secondary);
}

.error-strip {
  color: var(--color-loss);
  font-size: 0.75rem;
  margin: 0.35rem 0;
}

.analysis-progress {
  padding: 0.35rem 0.45rem;
  margin-bottom: 0.4rem;
  border: 1px solid rgba(24, 160, 88, 0.18);
  border-radius: 0.35rem;
  background: rgba(24, 160, 88, 0.05);
}

.analysis-progress-done {
  opacity: 0.8;
}

.analysis-progress-heading {
  display: flex;
  justify-content: space-between;
  gap: 0.5rem;
  color: var(--text-primary);
  font-size: 0.72rem;
  margin-bottom: 0.15rem;
}

.analysis-progress-text {
  color: var(--text-secondary);
  font-size: 0.66rem;
  margin-top: 0.15rem;
}

.analysis-content {
  display: flex;
  flex-direction: column;
  gap: 0.45rem;
}

.window-label {
  margin-left: 0.35rem;
}

.window-hint {
  color: var(--text-secondary);
  font-size: 0.68rem;
  white-space: nowrap;
}

.decision-dashboard {
  display: flex;
  flex-direction: column;
  gap: 0.45rem;
}

.dashboard-summary {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 0.75rem;
  padding: 0.65rem 0.75rem;
  border: 1px solid rgba(24, 160, 88, 0.22);
  border-radius: 0.45rem;
  background: linear-gradient(120deg, rgba(24, 160, 88, 0.1), rgba(24, 160, 88, 0.025));
}

.summary-eyebrow,
.summary-subtitle,
.summary-status,
.trend-caption,
.coverage-caption {
  color: var(--text-secondary);
  font-size: 0.66rem;
}

.summary-title {
  margin: 0.12rem 0;
  color: var(--text-primary);
  font-size: 1.35rem;
  font-weight: 700;
}

.summary-status {
  display: flex;
  align-items: flex-end;
  flex-direction: column;
  gap: 0.22rem;
  white-space: nowrap;
}

.decision-cards,
.dashboard-grid {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 0.45rem;
}

.decision-cards {
  grid-template-columns: repeat(4, minmax(0, 1fr));
}

.decision-value {
  margin: 0.15rem 0;
  color: var(--text-primary);
  font-size: 1.12rem;
  font-weight: 700;
}

.decision-value--text {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-size: 0.95rem;
}

.value-positive {
  color: var(--color-win);
}

.value-negative {
  color: var(--color-loss);
}

.trend-strip {
  display: flex;
  gap: 0.25rem;
  min-height: 3.3rem;
  overflow-x: auto;
  padding: 0.1rem 0 0.25rem;
}

.trend-point {
  display: flex;
  align-items: center;
  flex-direction: column;
  flex: 0 0 2.3rem;
  gap: 0.15rem;
  color: var(--text-secondary);
  font-size: 0.56rem;
}

.trend-dot {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 1.45rem;
  height: 1.45rem;
  border-radius: 50%;
  color: #fff;
  font-size: 0.62rem;
  font-weight: 600;
}

.trend-point--win .trend-dot {
  background: #18a058;
}

.trend-point--loss .trend-dot {
  background: #d03050;
}

.trend-champion {
  max-width: 2.5rem;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.trend-detail {
  color: var(--color-win);
  font-size: 0.5rem;
}

.trend-caption,
.coverage-caption {
  margin-top: 0.35rem;
  line-height: 1.45;
}

.insight-list {
  display: flex;
  flex-direction: column;
  gap: 0.4rem;
}

.insight-row {
  display: flex;
  align-items: flex-start;
  gap: 0.35rem;
  color: var(--text-secondary);
  font-size: 0.68rem;
  line-height: 1.45;
}

.metric-comparison-list {
  display: flex;
  flex-direction: column;
  gap: 0.35rem;
}

.metric-comparison-row {
  display: grid;
  grid-template-columns: minmax(4.2rem, 1fr) 4.3rem 4.3rem 3.4rem;
  align-items: center;
  gap: 0.25rem;
  color: var(--text-secondary);
  font-size: 0.66rem;
}

.comparison-label {
  color: var(--text-primary);
}

.comparison-value--loss {
  color: var(--color-loss);
}

.comparison-delta {
  color: var(--color-win);
  text-align: right;
}

.quality-grid {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 0.45rem;
}

.quality-grid > div {
  display: flex;
  justify-content: space-between;
  gap: 0.4rem;
  color: var(--text-secondary);
  font-size: 0.68rem;
}

.quality-grid strong {
  color: var(--text-primary);
  font-weight: 600;
}

.analysis-table {
  display: flex;
  flex-direction: column;
  gap: 0.08rem;
  font-size: 0.66rem;
}

.analysis-table-head,
.analysis-table-row {
  display: grid;
  grid-template-columns: minmax(5.5rem, 1.4fr) repeat(4, minmax(2.5rem, 0.75fr));
  align-items: center;
  gap: 0.25rem;
}

.analysis-table-head {
  padding-bottom: 0.25rem;
  color: var(--text-secondary);
  font-size: 0.6rem;
  border-bottom: 1px solid rgba(128, 128, 128, 0.14);
}

.analysis-table-row {
  min-height: 1.8rem;
  color: var(--text-secondary);
  border-bottom: 1px solid rgba(128, 128, 128, 0.08);
}

.table-hero {
  display: flex;
  align-items: center;
  min-width: 0;
  gap: 0.28rem;
}

.table-hero :deep(.n-avatar) {
  flex: 0 0 auto;
}

.metric-grid {
  display: grid;
  grid-template-columns: repeat(4, minmax(0, 1fr));
  gap: 0.35rem;
}

.metric-value {
  font-size: 1.15rem;
  font-weight: 600;
  margin: 0.1rem 0;
}

.hero-list,
.position-list,
.relation-list,
.opponent-list,
.synergy-list {
  display: flex;
  flex-direction: column;
  gap: 0.35rem;
}

.hero-row,
.position-row,
.relation-row,
.opponent-row {
  gap: 0.35rem;
  font-size: 0.72rem;
}

.synergy-row {
  padding: 0.3rem 0;
  border-bottom: 1px solid rgba(128, 128, 128, 0.12);
}

.synergy-row:last-child {
  border-bottom: 0;
}

.synergy-name {
  display: flex;
  align-items: center;
  gap: 0.25rem;
  min-width: 0;
  font-size: 0.72rem;
  font-weight: 600;
}

.synergy-name--clickable {
  cursor: pointer;
}

.synergy-name--clickable:hover {
  color: var(--color-win);
  text-decoration: underline dotted;
}

.position-row :deep(.n-progress) {
  flex: 1;
  min-width: 2rem;
}

.two-columns {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 0.45rem;
}

.hero-name {
  flex: 1;
}

.position-row > span:first-child {
  width: 2.5rem;
}

.position-row > span:last-child {
  width: 2.8rem;
  text-align: right;
}

.relation-row,
.opponent-row {
  display: block;
  padding: 0.25rem 0;
  border-bottom: 1px solid rgba(128, 128, 128, 0.12);
}

.opponent-name {
  cursor: pointer;
  margin-right: 0.4rem;
}

.opponent-name:hover {
  color: var(--color-loss);
  text-decoration: underline dotted;
}

.party-ranking-caption,
.party-ranking-note {
  color: var(--text-secondary);
  font-size: 0.68rem;
  line-height: 1.5;
}

.party-ranking-caption {
  margin-bottom: 0.45rem;
}

.party-trend-caption {
  font-size: 12px;
  color: var(--text-secondary);
  margin-bottom: 0.45rem;
}

.party-trend-legend {
  display: flex;
  flex-wrap: wrap;
  gap: 0.6rem;
  font-size: 11px;
  color: var(--text-secondary);
  margin-bottom: 0.5rem;
}

.party-trend-legend-item {
  display: inline-flex;
  align-items: center;
  gap: 0.25rem;
}

.party-trend-swatch {
  width: 10px;
  height: 10px;
  border-radius: 2px;
  display: inline-block;
}

.party-trend-chart {
  display: flex;
  align-items: flex-end;
  gap: 4px;
  height: 220px;
  box-sizing: border-box;
  overflow: hidden;
  padding-top: 8px;
  padding-bottom: 22px;
  border-bottom: 1px solid #e5e7eb;
  border-left: 1px solid #e5e7eb;
  position: relative;
}

.party-trend-bucket {
  flex: 1;
  display: flex;
  flex-direction: column;
  justify-content: flex-end;
  align-items: stretch;
  position: relative;
  min-width: 28px;
}

.party-trend-stack {
  display: flex;
  flex-direction: column-reverse;
  justify-content: flex-end;
  height: 100%;
  min-height: 0;
}

.party-trend-segment {
  flex-shrink: 0;
  width: 100%;
  border-radius: 2px;
  transition: filter 0.12s ease;
}

.party-trend-segment:hover {
  filter: brightness(1.08);
}

.party-trend-axis {
  position: absolute;
  bottom: -18px;
  left: 0;
  right: 0;
  text-align: center;
  font-size: 10px;
  color: #9ca3af;
}

.party-ranking-toolbar {
  display: flex;
  align-items: center;
  gap: 0.35rem;
  margin-bottom: 0.45rem;
}

.party-ranking-grid {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 0.45rem;
}

.party-ranking-section {
  min-width: 0;
  padding: 0.35rem;
  border: 1px solid rgba(128, 128, 128, 0.14);
  border-radius: 0.35rem;
}

.party-ranking-heading {
  display: flex;
  justify-content: space-between;
  gap: 0.35rem;
  padding-bottom: 0.25rem;
  font-size: 0.75rem;
  font-weight: 600;
  border-bottom: 1px solid rgba(128, 128, 128, 0.12);
}

.party-ranking-list {
  display: flex;
  flex-direction: column;
}

.party-ranking-row {
  display: flex;
  align-items: stretch;
  gap: 0.35rem;
  min-width: 0;
  padding: 0.35rem 0;
  border-bottom: 1px solid rgba(128, 128, 128, 0.1);
}

.party-ranking-row:last-child {
  border-bottom: 0;
}

.party-ranking-row > :deep(.duo-card) {
  flex: 1;
  min-width: 0;
}

.party-ranking-note {
  margin-top: 0.45rem;
}

.relation-subtitle {
  margin-top: 0.55rem;
  margin-bottom: 0.15rem;
  font-size: 0.75rem;
  font-weight: 600;
}

.opponent-list {
  margin-top: 0.4rem;
}

.cache-overview,
.cache-mode-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  font-size: 0.75rem;
}

.cache-mode-list {
  display: flex;
  flex-direction: column;
  gap: 0.3rem;
  margin-top: 0.45rem;
}

.empty-note {
  color: var(--text-secondary);
  font-size: 0.75rem;
}

@media (max-width: 760px) {
  .metric-grid {
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }

  .two-columns,
  .party-ranking-grid,
  .dashboard-grid {
    grid-template-columns: 1fr;
  }

  .decision-cards {
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }

  .dashboard-summary {
    align-items: flex-start;
    flex-direction: column;
  }

  .summary-status {
    align-items: flex-start;
  }
}
.analysis-table .aram-hero {grid-template-columns: 2fr repeat(6,1fr);}
.trend-avatar { width:32px; height:32px; position:relative; flex:none; border-radius:50%; overflow:hidden; border:2px solid var(--color-win); padding:0; }
.trend-avatar.trend-point--loss {border-color:var(--color-loss);}
.trend-avatar small {position:absolute; bottom:0; right:0; color:white; background:#1f2937; font-size:9px;}
.bucket-total {position:absolute; bottom:100%; width:100%; text-align:center;}
</style>
