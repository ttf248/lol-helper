<script setup lang="ts">
import type { PostgameMetricKey } from "@/shared/types/matchBoard";

defineProps<{
  selected: PostgameMetricKey;
}>();

const emit = defineEmits<{
  select: [key: PostgameMetricKey];
}>();

const metrics: Array<{ key: PostgameMetricKey; label: string }> = [
  { key: "totalDamageDealtToChampions", label: "输出" },
  { key: "totalDamageTaken", label: "承伤" },
  { key: "goldEarned", label: "经济" },
  { key: "visionScore", label: "视野" },
  { key: "totalMinionsKilled", label: "补刀" },
];
</script>

<template>
  <nav class="metric-switch" aria-label="对局指标">
    <button
      v-for="item in metrics"
      :key="item.key"
      type="button"
      :aria-pressed="selected === item.key"
      @click="emit('select', item.key)"
    >
      {{ item.label }}
    </button>
  </nav>
</template>

<style scoped>
.metric-switch {
  display: inline-flex;
  align-items: center;
  gap: 2px;
  padding: 2px;
  border-radius: var(--radius-sm);
  background: var(--border-subtle);
}

.metric-switch button {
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

.metric-switch button:hover {
  color: var(--text-primary);
}

.metric-switch button[aria-pressed="true"] {
  background: var(--surface-card);
  color: var(--color-ally);
  font-weight: 600;
  box-shadow: 0 1px 2px rgba(15, 23, 42, 0.08);
}
</style>
