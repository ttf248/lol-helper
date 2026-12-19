<script setup lang="ts">
import { NButton, NButtonGroup, NPopover, NProgress, NTag } from "naive-ui";
import { MATCH_MODES } from "@/shared/domain/matchMode";
import type { MatchModeKey } from "@/shared/domain/matchMode";
import type {
  HistoryResultFilter,
  PlayerAnalysisProgress,
} from "@/shared/types/analysis";

type HistoryWindowSize = 20 | 50 | 100 | 500;
const WINDOW_SIZES: readonly HistoryWindowSize[] = [20, 50, 100, 500];

const props = defineProps<{
  playerName: string;
  selectedMode: MatchModeKey;
  windowSize: HistoryWindowSize;
  selectedResult: HistoryResultFilter;
  availableGames: number | null;
  databaseAvailable: boolean;
  databaseMessage: string;
  refreshing: boolean;
  snapshotLoading: boolean;
  queryPlan: string;
  analysisProgress: PlayerAnalysisProgress | null;
  errorMessage: string;
}>();

const emit = defineEmits<{
  "update:mode": [mode: MatchModeKey];
  "update:window": [size: HistoryWindowSize];
  "update:result": [result: HistoryResultFilter];
  refresh: [];
}>();

const windowLabel = (size: HistoryWindowSize) => {
  if (size !== 500) return `${size} 场`;
  return props.availableGames !== null && props.availableGames < size
    ? `500 场（实际 ${props.availableGames}）`
    : "500 场";
};
</script>

<template>
  <header class="analytics-toolbar">
    <div class="toolbar-row toolbar-row--top">
      <div class="toolbar-title-group">
        <strong class="toolbar-title">历史战绩分析</strong>
        <span class="toolbar-subtitle">{{ playerName }}</span>
        <n-popover trigger="hover" placement="bottom-start" style="max-width: 340px">
          <template #trigger>
            <button type="button" class="strategy-hint-btn" aria-label="查看数据策略">
              策略说明
            </button>
          </template>
          <div class="strategy-popover">{{ queryPlan }}</div>
        </n-popover>
      </div>

      <div class="toolbar-actions">
        <span
          v-if="analysisProgress && analysisProgress.stage === 'done'"
          class="done-summary-pill"
          :title="analysisProgress.message"
        >
          {{ analysisProgress.message }}
        </span>
        <n-tag
          size="small"
          :bordered="false"
          :type="databaseAvailable ? 'success' : 'warning'"
          :title="databaseMessage"
        >
          {{ databaseAvailable ? "PostgreSQL 已连接" : "PostgreSQL 不可用" }}
        </n-tag>
        <n-button size="small" :loading="refreshing" @click="emit('refresh')">
          刷新
        </n-button>
      </div>
    </div>

    <div class="toolbar-row toolbar-row--filters">
      <div class="filter-group">
        <span class="filter-label">模式</span>
        <n-button-group size="small">
          <n-button
            v-for="mode in MATCH_MODES"
            :key="mode.key"
            :type="selectedMode === mode.key ? 'primary' : 'default'"
            @click="emit('update:mode', mode.key)"
          >
            {{ mode.label }}
          </n-button>
        </n-button-group>
      </div>

      <div class="filter-group">
        <span class="filter-label">窗口</span>
        <n-button-group size="small">
          <n-button
            v-for="size in WINDOW_SIZES"
            :key="size"
            :type="windowSize === size ? 'primary' : 'default'"
            @click="emit('update:window', size)"
          >
            {{ windowLabel(size) }}
          </n-button>
        </n-button-group>
      </div>

      <div class="filter-group">
        <span class="filter-label">结果</span>
        <n-button-group size="small">
          <n-button
            v-for="item in [
              { key: 'all', label: '全部' },
              { key: 'win', label: '胜局' },
              { key: 'loss', label: '败局' },
            ] as const"
            :key="item.key"
            :type="selectedResult === item.key ? 'primary' : 'default'"
            @click="emit('update:result', item.key)"
          >
            {{ item.label }}
          </n-button>
        </n-button-group>
      </div>

      <n-tag v-if="snapshotLoading" size="small" :bordered="false" type="info">
        更新快照…
      </n-tag>
    </div>

    <!-- 仅在分析进行中展开完整进度条，完成后收起为顶部单行摘要 -->
    <div
      v-if="analysisProgress && analysisProgress.stage !== 'done'"
      class="progress-strip"
    >
      <div class="progress-head">
        <span>{{ analysisProgress.message }}</span>
        <span>{{ analysisProgress.percentage }}%</span>
      </div>
      <n-progress
        type="line"
        :percentage="analysisProgress.percentage"
        :show-indicator="false"
        :height="5"
      />
    </div>

    <div v-if="errorMessage" class="error-strip">
      <span>{{ errorMessage }}</span>
      <n-button size="tiny" text type="primary" @click="emit('refresh')">重试</n-button>
    </div>
  </header>
</template>

<style scoped>
.analytics-toolbar {
  position: sticky;
  top: 0;
  z-index: 10;
  display: flex;
  flex-direction: column;
  gap: 8px;
  padding: 8px 12px;
  margin-bottom: 10px;
  background: color-mix(in srgb, var(--surface-card) 94%, transparent);
  backdrop-filter: blur(8px);
  border-bottom: 1px solid var(--border-subtle);
}

.toolbar-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  flex-wrap: wrap;
}

.toolbar-title-group,
.toolbar-actions,
.filter-group {
  display: inline-flex;
  align-items: center;
  gap: 8px;
}

.toolbar-title {
  font-size: var(--text-md);
  color: var(--text-primary);
}

.toolbar-subtitle {
  font-size: var(--text-xs);
  color: var(--text-muted);
}

.strategy-hint-btn {
  border: 1px solid var(--border-subtle);
  border-radius: 999px;
  padding: 1px 8px;
  background: var(--surface-subtle);
  color: var(--text-secondary);
  font-size: var(--text-xs);
  cursor: pointer;
}

.strategy-hint-btn:hover {
  color: var(--text-primary);
  border-color: var(--border-strong);
}

.strategy-popover {
  font-size: var(--text-xs);
  color: var(--text-secondary);
  line-height: 1.5;
}

.done-summary-pill {
  font-size: var(--text-xs);
  color: var(--text-muted);
  white-space: nowrap;
}

.toolbar-row--filters {
  justify-content: flex-start;
  gap: 14px;
}

.filter-label {
  font-size: var(--text-xs);
  color: var(--text-muted);
  font-weight: 500;
}

.progress-strip {
  display: flex;
  flex-direction: column;
  gap: 4px;
  padding: 6px 8px;
  border-radius: var(--radius-sm);
  background: var(--color-win-soft);
}

.progress-head {
  display: flex;
  justify-content: space-between;
  font-size: var(--text-xs);
  color: var(--text-primary);
  font-variant-numeric: tabular-nums;
}

.error-strip {
  display: flex;
  align-items: center;
  gap: 8px;
  font-size: var(--text-xs);
  color: var(--color-loss);
}
</style>
