<script setup lang="ts">
import { NEmpty } from "naive-ui";

defineProps<{
  includePairs: boolean | null;
  legend: Array<{ key: string; label: string }>;
  buckets: Array<{
    total: number;
    label: string;
    shortLabel: string;
    segments: Array<{ count: number; groupIndex: number; label: string }>;
  }>;
  scale: number;
  palette: readonly string[];
}>();

const emit = defineEmits<{
  "update:includePairs": [value: boolean];
}>();
</script>

<template>
  <section class="trend-chart-card">
    <div class="chart-head">
      <strong>开黑关系趋势 · 近 4 周</strong>
      <div class="chart-toggle">
        <button
          type="button"
          :aria-pressed="includePairs === true"
          @click="emit('update:includePairs', true)"
        >
          含双人组
        </button>
        <button
          type="button"
          :aria-pressed="includePairs === false"
          @click="emit('update:includePairs', false)"
        >
          仅 3+ 人组
        </button>
      </div>
    </div>

    <div v-if="legend.length" class="chart-legend">
      <span v-for="(item, idx) in legend" :key="item.key" class="legend-item">
        <span class="legend-swatch" :style="{ background: palette[idx % palette.length] }" />
        <span>{{ item.label }}</span>
      </span>
    </div>

    <n-empty
      v-if="!buckets.some((b) => b.total)"
      size="small"
      description="近 4 周暂无符合条件的同队记录"
    />
    <div v-else class="trend-chart">
      <div
        v-for="(bucket, idx) in buckets"
        :key="idx"
        class="trend-bucket"
        :title="`${bucket.label} · ${bucket.segments.map((s) => `${s.label} ${s.count} 场`).join(' / ')}`"
      >
        <span class="bucket-total">{{ bucket.total }}</span>
        <div class="bucket-stack">
          <div
            v-for="(seg, segIdx) in bucket.segments"
            :key="segIdx"
            class="bucket-segment"
            :style="{
              height: `${seg.count * scale}px`,
              background: palette[seg.groupIndex % palette.length],
            }"
            :title="`${seg.label} · ${seg.count} 场`"
          />
        </div>
        <span class="bucket-axis">{{ bucket.shortLabel }}</span>
      </div>
    </div>
  </section>
</template>

<style scoped>
.trend-chart-card {
  display: flex;
  flex-direction: column;
  gap: 8px;
  padding: 12px;
  border-radius: var(--radius-md);
  border: 1px solid var(--border-subtle);
  background: var(--surface-card);
}

.chart-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  font-size: var(--text-sm);
}

.chart-toggle {
  display: inline-flex;
  gap: 4px;
  padding: 2px;
  border-radius: var(--radius-sm);
  background: var(--border-subtle);
}

.chart-toggle button {
  border: none;
  border-radius: var(--radius-xs);
  padding: 2px 8px;
  background: transparent;
  color: var(--text-secondary);
  font-size: var(--text-xs);
  cursor: pointer;
}

.chart-toggle button[aria-pressed="true"] {
  background: var(--surface-card);
  color: var(--color-ally);
  font-weight: 600;
}

.chart-legend {
  display: flex;
  flex-wrap: wrap;
  gap: 10px;
  font-size: var(--text-xs);
  color: var(--text-secondary);
}

.legend-item {
  display: inline-flex;
  align-items: center;
  gap: 5px;
}

.legend-swatch {
  width: 9px;
  height: 9px;
  border-radius: 2px;
}

.trend-chart {
  display: flex;
  align-items: flex-end;
  gap: 10px;
  height: 200px;
  padding: 22px 8px 24px;
  border-bottom: 1px solid var(--border-strong);
  border-left: 1px solid var(--border-strong);
  box-sizing: border-box;
}

.trend-bucket {
  flex: 1 1 0;
  position: relative;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: flex-end;
  height: 100%;
  min-width: 36px;
}

.bucket-total {
  font-size: var(--text-xs);
  font-weight: 600;
  color: var(--text-secondary);
  font-variant-numeric: tabular-nums;
  margin-bottom: 3px;
}

.bucket-stack {
  display: flex;
  flex-direction: column-reverse;
  width: min(44px, 70%);
}

.bucket-segment {
  width: 100%;
  border-radius: 2px;
  transition: filter 120ms ease-out;
}

.bucket-segment:hover {
  filter: brightness(1.12);
}

.bucket-axis {
  position: absolute;
  bottom: -20px;
  font-size: var(--text-xs);
  color: var(--text-muted);
  white-space: nowrap;
}
</style>
