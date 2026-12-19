<script setup lang="ts">
import { NTag } from "naive-ui";
import { formatRate } from "@/shared/domain/format";

defineProps<{
  side: "ally" | "enemy";
  title: string;
  winRate?: number | null;
  totalGames?: number;
  statusText?: string;
  statusType?: "default" | "success" | "warning" | "error" | "info";
  bestLabel?: string | null;
  riskLabel?: string | null;
  warningText?: string | null;
}>();
</script>

<template>
  <header class="team-header-bar" :class="`team-header-bar--${side}`">
    <div class="team-header-top">
      <strong class="team-header-title">{{ title }}</strong>
      <div v-if="totalGames !== undefined" class="team-header-stats">
        <span class="stat-pill">
          <span class="stat-label" title="所有人胜场合计除以战绩人次，同一局可能计入多名玩家">加权胜率</span>
          <strong class="stat-value">{{ formatRate(winRate) }}</strong>
        </span>
        <span class="stat-pill">
          <span class="stat-label">样本</span>
          <strong class="stat-value">{{ totalGames }} 人次</strong>
        </span>
      </div>
      <n-tag v-if="statusText" size="tiny" :bordered="false" :type="statusType || 'default'">
        {{ statusText }}
      </n-tag>
    </div>

    <div v-if="bestLabel || riskLabel || warningText" class="team-header-pills">
      <span v-if="bestLabel" class="header-pill header-pill--good">{{ bestLabel }}</span>
      <span v-if="riskLabel" class="header-pill header-pill--risk">{{ riskLabel }}</span>
      <span v-if="warningText" class="header-pill header-pill--warn" :title="warningText">
        {{ warningText }}
      </span>
    </div>
  </header>
</template>

<style scoped>
.team-header-bar {
  display: flex;
  flex-direction: column;
  gap: 5px;
  padding: 8px 10px;
  border-radius: var(--radius-sm);
  border: 1px solid var(--border-subtle);
  font-size: var(--text-xs);
}

.team-header-bar--ally {
  background: var(--color-ally-soft);
  border-color: color-mix(in srgb, var(--color-ally) 20%, transparent);
}

.team-header-bar--enemy {
  background: var(--color-enemy-soft);
  border-color: color-mix(in srgb, var(--color-enemy) 20%, transparent);
}

.team-header-top {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  min-width: 0;
}

.team-header-title {
  font-size: var(--text-sm);
  font-weight: 700;
  white-space: nowrap;
}

.team-header-bar--ally .team-header-title {
  color: var(--color-ally);
}

.team-header-bar--enemy .team-header-title {
  color: var(--color-enemy);
}

.team-header-stats {
  display: inline-flex;
  align-items: center;
  gap: 10px;
  flex: 1 1 auto;
  min-width: 0;
  font-variant-numeric: tabular-nums;
}

.stat-pill {
  display: inline-flex;
  align-items: baseline;
  gap: 4px;
}

.stat-label {
  color: var(--text-secondary);
}

.stat-value {
  color: var(--text-primary);
  font-size: var(--text-sm);
}

.team-header-pills {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 5px;
}

.header-pill {
  display: inline-flex;
  align-items: center;
  max-width: 100%;
  padding: 2px 7px;
  border-radius: 999px;
  font-size: var(--text-xs);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.header-pill--good {
  color: var(--color-win);
  background: var(--color-win-soft);
}

.header-pill--risk {
  color: var(--color-accent);
  background: var(--color-accent-soft);
}

.header-pill--warn {
  color: var(--color-loss);
  background: var(--color-loss-soft);
}
</style>
