<script setup lang="ts">
import { assetPlaceholder } from "@/utils/assetUrl";
import {
  NAvatar,
  useMessage,
  NCard,
  NProgress,
  NTag,
  NEllipsis,
  NCollapse,
  NCollapseItem,
  NSkeleton,
} from "naive-ui";
import { computed, ref, watch } from "vue";
import { summonerInfo } from "@/lcu/types/SummonerTypes";
import MatchAnalysis from "@/queryMatch/components/matchAnalysisSummary.vue";
import useMatchStore from "@/queryMatch/store";
import {
  getCachedPlayerSummary,
  getDatabaseStatus,
  getDatabaseSummary,
  type CachedPlayerSummary,
  type DatabaseSummary,
} from "@/recentMatch/utils/databaseCache";
import { MATCH_MODES, modeForQueue, modeLabel } from "@/recentMatch/utils/matchMode";

const { sumInfo } = defineProps<{
  sumInfo: { info: summonerInfo };
}>();

const message = useMessage();
async function copyId() {
  const id = [sumInfo.info.name, sumInfo.info.tagLine].filter(Boolean).join("#");
  try {
    await navigator.clipboard.writeText(id);
    message.success("已复制 " + id);
  } catch {
    message.error("复制失败，请选择 Riot ID 后复制");
  }
}

const matchStore = useMatchStore();

const databaseStatus = ref({ available: false, message: "正在检查 PostgreSQL" });
const databaseSummary = ref<DatabaseSummary>({
  totalMatches: 0,
  totalParticipants: 0,
  totalPlayers: 0,
  modes: [],
});
const cachedPlayerSummary = ref<CachedPlayerSummary>({
  puuid: "",
  modeKey: "match",
  matches: 0,
  completeMatches: 0,
  wins: 0,
  latestGameCreation: null,
  sources: [],
});
const cacheLoading = ref(false);
// 默认仅展开本玩家派生总览，全库缓存总览默认折叠以保留核心视野
const expandedCacheNames = ref<string[]>(["player-cache"]);
const cacheModeKey = computed(() =>
  modeForQueue(Number(matchStore.matchList?.[0]?.queueId || 0)),
);

const formatNumber = (value: number) => value.toLocaleString("zh-CN");
const formatRate = (value: number | null) =>
  value === null ? "--" : `${Math.round(value * 10) / 10}%`;
const formatCacheTime = (timestamp: number | null | undefined) => {
  if (!timestamp) return "暂无";
  const normalized = timestamp < 1_000_000_000_000 ? timestamp * 1000 : timestamp;
  const date = new Date(normalized);
  return Number.isNaN(date.getTime())
    ? "时间未知"
    : date.toLocaleString("zh-CN", {
        month: "2-digit",
        day: "2-digit",
        hour: "2-digit",
        minute: "2-digit",
      });
};

const cachedPlayerWinRate = computed(() =>
  cachedPlayerSummary.value.matches > 0
    ? (cachedPlayerSummary.value.wins / cachedPlayerSummary.value.matches) * 100
    : null,
);

const cacheModeSummary = (modeKey: string) => {
  const mode = databaseSummary.value.modes.find((item) => item.modeKey === modeKey);
  return mode
    ? `${formatNumber(mode.matches)} 场 · ${formatNumber(mode.participants)} 人次`
    : "暂无缓存";
};

const loadCacheOverview = async () => {
  const puuid = sumInfo.info.puuid;
  if (!puuid) return;
  cacheLoading.value = true;
  try {
    const [status, summary, playerSummary] = await Promise.all([
      getDatabaseStatus(),
      getDatabaseSummary(),
      getCachedPlayerSummary(puuid, cacheModeKey.value),
    ]);
    databaseStatus.value = status;
    databaseSummary.value = summary;
    cachedPlayerSummary.value = playerSummary;
  } finally {
    cacheLoading.value = false;
  }
};

watch(
  () => [sumInfo.info.puuid, cacheModeKey.value],
  () => void loadCacheOverview(),
  { immediate: true },
);
</script>

<template>
  <div class="summoner-panel">
    <n-card size="small" class="profile-card" content-style="padding: 12px">
      <div class="profile-header">
        <n-avatar
          round
          :bordered="false"
          :size="50"
          :src="sumInfo.info.imgUrl"
          :fallback-src="assetPlaceholder"
          class="profile-avatar"
        />
        <div class="profile-meta">
          <div class="profile-name-row">
            <span class="profile-name" data-copyable>
              <n-ellipsis style="max-width: 146px">
                {{ sumInfo.info.name }}
              </n-ellipsis>
            </span>
            <button
              type="button"
              class="copy-id"
              @click="copyId"
              title="复制 Riot ID"
              aria-label="复制 Riot ID"
            >
              ⧉
            </button>
          </div>
          <div v-if="sumInfo.info.tagLine" class="profile-tag">#{{ sumInfo.info.tagLine }}</div>
          <div class="profile-level-bar">
            <n-progress
              class="level-progress"
              type="line"
              :show-indicator="false"
              :percentage="sumInfo.info.xp"
              color="var(--color-accent)"
              rail-color="var(--color-accent-soft)"
              :height="5"
            />
            <span class="level-label">Lv {{ sumInfo.info.lv }}</span>
          </div>
        </div>
      </div>
    </n-card>

    <n-card size="small" class="profile-analysis-card" content-style="padding: 12px">
      <div v-if="matchStore.matchLoading" class="loading-skeletons">
        <n-skeleton height="14px" width="90px" />
        <div class="skeleton-row">
          <n-skeleton v-for="index in 3" :key="index" height="48px" width="48px" :sharp="false" />
        </div>
        <n-skeleton height="14px" width="110px" />
        <n-skeleton height="56px" />
      </div>

      <match-analysis
        v-if="matchStore.analysisData && !matchStore.matchLoading"
        :analysis-data="matchStore.analysisData"
        :pageType="1"
      />

      <div v-if="!matchStore.matchLoading" class="cache-overview-stack">
        <n-collapse v-model:expanded-names="expandedCacheNames" arrow-placement="right">
          <n-collapse-item name="player-cache">
            <template #header>
              <span class="collapse-title">本玩家缓存派生总览</span>
            </template>
            <div class="player-kpis">
              <div>
                <b>{{ formatNumber(cachedPlayerSummary.matches) }}</b>
                <small>{{ modeLabel(cacheModeKey) }}</small>
              </div>
              <div>
                <b>{{ formatNumber(cachedPlayerSummary.completeMatches) }}</b>
                <small>完整阵容</small>
              </div>
              <div>
                <b
                  :style="{
                    color:
                      (cachedPlayerWinRate ?? 0) >= 50
                        ? 'var(--color-win)'
                        : 'var(--color-loss)',
                  }"
                >
                  {{ formatRate(cachedPlayerWinRate) }}
                </b>
                <small>缓存胜率</small>
              </div>
            </div>
            <div class="cache-note">
              更新：{{ formatCacheTime(cachedPlayerSummary.latestGameCreation) }} ·
              {{ cacheLoading ? "查询中…" : "按 gameId 去重" }}
            </div>
          </n-collapse-item>

          <n-collapse-item name="database-cache">
            <template #header>
              <span class="collapse-title">本地缓存总览</span>
              <n-tag size="tiny" :bordered="false" :type="databaseStatus.available ? 'success' : 'warning'" class="ml-2">
                {{ databaseStatus.available ? "已连接" : "不可用" }}
              </n-tag>
            </template>
            <div class="cache-overview">
              <span>对局 <b>{{ formatNumber(databaseSummary.totalMatches) }}</b></span>
              <span>参赛 <b>{{ formatNumber(databaseSummary.totalParticipants) }}</b></span>
              <span>玩家 <b>{{ formatNumber(databaseSummary.totalPlayers) }}</b></span>
            </div>
            <div class="cache-mode-list">
              <div v-for="mode in MATCH_MODES" :key="mode.key" class="cache-mode-row">
                <span>{{ mode.label }}</span>
                <span>{{ cacheModeSummary(mode.key) }}</span>
              </div>
            </div>
            <div class="cache-note">{{ databaseStatus.message }}</div>
          </n-collapse-item>
        </n-collapse>
      </div>
    </n-card>
  </div>
</template>

<style scoped>
.summoner-panel {
  display: flex;
  flex: 0 0 260px;
  flex-direction: column;
  width: 260px;
  min-height: 0;
  gap: 10px;
}

.profile-card,
.profile-analysis-card {
  flex-shrink: 0;
  margin: 0;
  box-shadow: var(--shadow-card);
  border-radius: var(--radius-md);
}

.profile-analysis-card {
  flex: 1 1 auto;
  min-height: 0;
}

.profile-analysis-card :deep(.n-card__content) {
  height: 100%;
  min-height: 0;
  box-sizing: border-box;
  overflow-y: auto;
}

.profile-header {
  display: flex;
  align-items: center;
  gap: 10px;
}

.profile-avatar {
  flex: 0 0 auto;
  border: 2px solid var(--border-subtle);
}

.profile-meta {
  display: flex;
  flex: 1 1 auto;
  flex-direction: column;
  gap: 3px;
  min-width: 0;
}

.profile-name-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 4px;
  min-width: 0;
}

.profile-name {
  min-width: 0;
  font-size: var(--text-md);
  font-weight: 700;
  color: var(--text-primary);
  user-select: text;
}

.profile-tag {
  font-size: var(--text-xs);
  color: var(--text-muted);
  line-height: 1;
}

.copy-id {
  flex: 0 0 auto;
  border: none;
  background: transparent;
  color: var(--text-muted);
  cursor: pointer;
  padding: 2px 4px;
  border-radius: var(--radius-xs);
  opacity: 0.45;
  transition: opacity 120ms ease-out, background-color 120ms ease-out;
}

.copy-id:hover,
.copy-id:focus-visible {
  opacity: 1;
  background: var(--surface-subtle);
  color: var(--text-primary);
}

.profile-level-bar {
  display: flex;
  align-items: center;
  gap: 8px;
  margin-top: 2px;
}

.level-progress {
  flex: 1 1 auto;
  min-width: 48px;
}

.level-label {
  flex: 0 0 auto;
  white-space: nowrap;
  font-size: var(--text-xs);
  font-weight: 600;
  font-variant-numeric: tabular-nums;
  color: var(--color-accent);
}

.loading-skeletons {
  display: flex;
  flex-direction: column;
  gap: 10px;
}

.skeleton-row {
  display: flex;
  justify-content: space-between;
  gap: 8px;
}

.cache-overview-stack {
  display: flex;
  flex-direction: column;
  gap: 8px;
  margin-top: 12px;
  padding-top: 10px;
  border-top: 1px solid var(--border-subtle);
}

.collapse-title {
  font-size: var(--text-sm);
  font-weight: 600;
  color: var(--text-primary);
}

.cache-overview,
.cache-mode-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 6px;
  font-size: var(--text-xs);
  color: var(--text-secondary);
  font-variant-numeric: tabular-nums;
}

.cache-mode-list {
  display: flex;
  flex-direction: column;
  gap: 4px;
  margin-top: 8px;
}

.cache-note {
  margin-top: 6px;
  color: var(--text-muted);
  font-size: var(--text-xs);
  line-height: 1.45;
}

.player-kpis {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 6px;
}

.player-kpis div {
  display: grid;
  gap: 2px;
  text-align: center;
  background: var(--surface-subtle);
  padding: 6px 4px;
  border-radius: var(--radius-sm);
}

.player-kpis b {
  font-size: var(--text-md);
  font-variant-numeric: tabular-nums;
  color: var(--text-primary);
}

.player-kpis small {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-size: var(--text-xs);
  color: var(--text-muted);
}
</style>
