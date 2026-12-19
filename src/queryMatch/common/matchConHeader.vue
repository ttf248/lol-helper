<script setup lang="ts">
import { NPopover } from "naive-ui";
import { RecentMatchWindow } from "@/background/utils/creatWindow";

defineProps<{
  titleList: string[];
  selected: number;
  won: boolean;
  gameId?: number;
  sourceListLabel?: string | null;
  sourceDetailLabel?: string | null;
  sourceTitle?: string;
}>();

const emit = defineEmits<{ select: [index: number] }>();
const metrics = ["输出", "承伤", "经济", "视野", "补刀"];
</script>

<template>
  <header class="overview">
    <div class="overview-top">
      <div class="metadata">
        <strong class="mode-title">{{ titleList[2] }}</strong>
        <span class="meta-sep">·</span>
        <span class="meta-time">{{ titleList[0] }} {{ titleList[1] }}</span>
        <span class="meta-sep">·</span>
        <span>{{ titleList[3] }} 分钟</span>
      </div>
      <div class="overview-actions">
        <n-popover
          v-if="sourceListLabel || sourceDetailLabel"
          trigger="hover"
          placement="bottom-end"
          :show-arrow="false"
        >
          <template #trigger>
            <button type="button" class="source-btn" aria-label="查看数据来源" title="数据来源">
              来源
            </button>
          </template>
          <div class="source-popover" :title="sourceTitle">
            <div v-if="sourceListLabel">列表：{{ sourceListLabel }}</div>
            <div v-if="sourceDetailLabel">详情：{{ sourceDetailLabel }}</div>
          </div>
        </n-popover>
        <button
          v-if="gameId"
          type="button"
          class="panorama-btn"
          @click="RecentMatchWindow.ensure(gameId)"
        >
          全景分析视角 ↗
        </button>
      </div>
    </div>

    <div class="overview-bottom">
      <div class="score">
        <b class="ally">我方 · {{ won ? "胜利" : "失败" }} {{ titleList[4] }}</b>
        <span class="score-slash">/</span>
        <b class="enemy">{{ titleList[5] }} 对方 · {{ won ? "失败" : "胜利" }}</b>
        <span class="gold-diff">经济差 {{ Math.abs(Number(titleList[6]) - Number(titleList[7])).toFixed(1) }} K</span>
      </div>

      <nav class="metric-segmented" aria-label="对局指标">
        <button
          v-for="(metric, i) in metrics"
          :key="metric"
          type="button"
          :aria-pressed="selected === i"
          @click="emit('select', i)"
        >
          {{ metric }}
        </button>
      </nav>
    </div>
  </header>
</template>

<style scoped>
.overview {
  background: var(--surface-subtle);
  border: 1px solid var(--border-subtle);
  padding: 8px 12px;
  border-radius: var(--radius-md);
  display: flex;
  flex-direction: column;
  gap: 6px;
  color: var(--text-primary);
}

.overview-top,
.overview-bottom {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  flex-wrap: wrap;
}

.metadata {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  font-size: var(--text-sm);
  color: var(--text-secondary);
}

.mode-title {
  color: var(--text-primary);
  font-size: var(--text-md);
  font-weight: 700;
}

.meta-sep {
  color: var(--border-strong);
}

.meta-time {
  font-variant-numeric: tabular-nums;
}

.overview-actions {
  display: inline-flex;
  align-items: center;
  gap: 6px;
}

.source-btn {
  padding: 2px 8px;
  border: 1px solid var(--border-subtle);
  border-radius: var(--radius-xs);
  background: var(--surface-card);
  color: var(--text-muted);
  font-size: var(--text-xs);
  cursor: pointer;
}

.source-btn:hover {
  color: var(--text-primary);
  border-color: var(--border-strong);
}

.source-popover {
  display: flex;
  flex-direction: column;
  gap: 3px;
  font-size: var(--text-xs);
  color: var(--text-primary);
}

.panorama-btn {
  padding: 3px 10px;
  border: 1px solid color-mix(in srgb, var(--color-ally) 35%, transparent);
  border-radius: var(--radius-xs);
  background: var(--color-ally-soft);
  color: var(--color-ally);
  font-size: var(--text-xs);
  font-weight: 600;
  cursor: pointer;
  transition: background-color 120ms ease-out;
}

.panorama-btn:hover {
  background: color-mix(in srgb, var(--color-ally) 18%, transparent);
}

.score {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  font-size: var(--text-sm);
  font-variant-numeric: tabular-nums;
}

.ally {
  color: var(--color-ally);
}

.enemy {
  color: var(--color-enemy);
}

.score-slash {
  color: var(--text-muted);
}

.gold-diff {
  margin-left: 8px;
  color: var(--text-secondary);
}

.metric-segmented {
  display: inline-flex;
  align-items: center;
  gap: 2px;
  padding: 2px;
  border-radius: var(--radius-sm);
  background: var(--border-subtle);
}

.metric-segmented button {
  padding: 2px 10px;
  border: none;
  border-radius: var(--radius-xs);
  background: transparent;
  color: var(--text-secondary);
  font-size: var(--text-xs);
  font-weight: 500;
  cursor: pointer;
  transition: background-color 120ms ease-out, color 120ms ease-out;
}

.metric-segmented button:hover {
  color: var(--text-primary);
}

.metric-segmented button[aria-pressed="true"] {
  background: var(--surface-card);
  color: var(--color-ally);
  font-weight: 600;
  box-shadow: 0 1px 2px rgba(15, 23, 42, 0.08);
}
</style>
