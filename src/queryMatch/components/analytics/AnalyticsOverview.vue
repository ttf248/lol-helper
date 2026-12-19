<script setup lang="ts">
import { NTag } from "naive-ui";
import { computed } from "vue";
import { formatMetric, formatRate } from "@/shared/domain/format";
import { championName as championNameShared } from "@/shared/domain/display";
import { positionLabel } from "@/lcu/utils";
import type { HistoryAnalysisSnapshot } from "@/shared/types/analysis";

const props = defineProps<{
  snapshot: HistoryAnalysisSnapshot;
  streakLabel: string;
  aram: boolean;
}>();

const displayWindow = computed(() =>
  props.snapshot.actualGames < props.snapshot.windowSize
    ? props.snapshot.actualGames
    : props.snapshot.windowSize,
);

const winPercent = computed(() =>
  props.snapshot.actualGames > 0
    ? (props.snapshot.wins / props.snapshot.actualGames) * 100
    : 50,
);

const metricRows = computed(() => {
  const m = props.snapshot.metrics;
  return [
    { key: "kda", label: "KDA", metric: m.kda, suffix: "" },
    { key: "damagePerMinute", label: "输出/分", metric: m.damagePerMinute, suffix: "" },
    { key: "goldPerMinute", label: "金币/分", metric: m.goldPerMinute, suffix: "" },
    { key: "csPerMinute", label: "补刀/分", metric: m.csPerMinute, suffix: "" },
    { key: "visionPerMinute", label: "视野/分", metric: m.visionPerMinute, suffix: "" },
    { key: "teamDamageShare", label: "输出占比", metric: m.teamDamageShare, suffix: "%" },
    { key: "damageTakenPerMinute", label: "承伤/分", metric: m.damageTakenPerMinute, suffix: "" },
    { key: "firstTowerRate", label: "一塔率", metric: m.firstTowerRate, suffix: "%" },
  ];
});

const deltaText = (value: number | null | undefined) => {
  if (value === null || value === undefined || !Number.isFinite(value)) return "--";
  return `${value >= 0 ? "+" : ""}${value.toFixed(1)}`;
};
</script>

<template>
  <section class="overview-stack">
    <div class="hero-summary">
      <div class="hero-main">
        <div class="hero-eyebrow">复盘结论 · 最近 {{ displayWindow }} 场</div>
        <div
          class="hero-rate"
          :class="(snapshot.winRate ?? 0) >= 50 ? 'text-win' : 'text-loss'"
        >
          {{ snapshot.winRate === null ? "暂无样本" : `胜率 ${formatRate(snapshot.winRate)}` }}
        </div>
        <div class="hero-meta">
          {{ snapshot.wins }} 胜 {{ snapshot.losses }} 负 · {{ streakLabel }} · {{ snapshot.source }}
        </div>
        <div class="win-ratio-bar">
          <span class="win-ratio-fill" :style="{ width: `${winPercent}%` }" />
        </div>
      </div>

      <div class="hero-kpis">
        <div class="kpi-card">
          <span class="kpi-label">近期状态</span>
          <strong
            class="kpi-value"
            :class="snapshot.recentWins >= snapshot.recentGames / 2 ? 'text-win' : 'text-loss'"
          >
            {{ snapshot.recentGames ? formatRate((snapshot.recentWins / snapshot.recentGames) * 100) : "--" }}
          </strong>
          <small class="kpi-sub">近 10 场 {{ snapshot.recentWins }}/{{ snapshot.recentGames }}</small>
        </div>

        <div class="kpi-card">
          <span class="kpi-label">最常用英雄</span>
          <strong class="kpi-value kpi-value--text">
            {{ snapshot.champions[0] ? championNameShared(snapshot.champions[0].championId) : "--" }}
          </strong>
          <small v-if="snapshot.champions[0]" class="kpi-sub">
            {{ snapshot.champions[0].games }} 场 · {{ formatRate(snapshot.champions[0].winRate) }}
          </small>
        </div>

        <div class="kpi-card">
          <template v-if="aram">
            <span class="kpi-label">场均输出/分</span>
            <strong class="kpi-value">{{ formatMetric(snapshot.metrics.damagePerMinute.average) }}</strong>
            <small class="kpi-sub">胜负差 {{ deltaText(snapshot.metrics.damagePerMinute.delta) }}</small>
          </template>
          <template v-else>
            <span class="kpi-label">最佳位置</span>
            <strong class="kpi-value kpi-value--text">
              {{ snapshot.positions[0] ? positionLabel(snapshot.positions[0].position) : "--" }}
            </strong>
            <small v-if="snapshot.positions[0]" class="kpi-sub">
              {{ snapshot.positions[0].games }} 场 · {{ formatRate(snapshot.positions[0].winRate) }}
            </small>
          </template>
        </div>

        <div class="kpi-card">
          <span class="kpi-label">样本可信度</span>
          <strong class="kpi-value">{{ Math.round(snapshot.quality.detailCoverage) }}%</strong>
          <small class="kpi-sub">
            详情 {{ snapshot.quality.detailGames }}/{{ snapshot.actualGames }} 场
          </small>
        </div>
      </div>
    </div>

    <div class="diff-quality-grid">
      <div class="panel-card">
        <div class="card-title">胜局 / 败局关键差异</div>
        <div class="diff-grid">
          <div v-for="item in metricRows" :key="item.key" class="diff-item">
            <span class="diff-label">{{ item.label }}</span>
            <span class="diff-win">{{ formatMetric(item.metric.winAverage, item.suffix) }}</span>
            <span class="diff-loss">{{ formatMetric(item.metric.lossAverage, item.suffix) }}</span>
            <span
              class="diff-delta"
              :class="(item.metric.delta ?? 0) >= 0 ? 'text-win' : 'text-loss'"
            >
              {{ deltaText(item.metric.delta) }}
            </span>
          </div>
        </div>
      </div>

      <div class="panel-card quality-card">
        <div class="card-title">
          数据质量
          <n-tag size="tiny" :bordered="false" :type="snapshot.quality.detailCoverage >= 70 ? 'success' : 'warning'">
            {{ snapshot.quality.detailCoverage.toFixed(1) }}%
          </n-tag>
        </div>
        <div class="quality-list">
          <div><span>基础样本</span><strong>{{ snapshot.quality.totalGames }} 场</strong></div>
          <div><span>详情样本</span><strong>{{ snapshot.quality.detailGames }} 场</strong></div>
          <div><span>完整 10 人</span><strong>{{ snapshot.quality.completeGames }} 场</strong></div>
          <div v-if="snapshot.previousGames">
            <span>前 10 场</span><strong>{{ snapshot.previousWins }}/{{ snapshot.previousGames }}</strong>
          </div>
        </div>
        <div class="quality-note">差值 = 胜局平均 − 败局平均；缺详情对局仅计入基础胜率。</div>
      </div>
    </div>
  </section>
</template>

<style scoped>
.overview-stack {
  display: flex;
  flex-direction: column;
  gap: 10px;
}

.hero-summary {
  display: grid;
  grid-template-columns: minmax(220px, 1.15fr) minmax(0, 2fr);
  gap: 12px;
  padding: 12px 14px;
  border-radius: var(--radius-md);
  border: 1px solid var(--border-subtle);
  background: var(--surface-subtle);
}

.hero-main {
  display: flex;
  flex-direction: column;
  justify-content: center;
  gap: 4px;
}

.hero-eyebrow,
.hero-meta {
  font-size: var(--text-xs);
  color: var(--text-secondary);
}

.hero-rate {
  font-size: var(--text-xl);
  font-weight: 700;
  line-height: 1.2;
  font-variant-numeric: tabular-nums;
}

.win-ratio-bar {
  margin-top: 6px;
  height: 6px;
  border-radius: 999px;
  background: var(--color-loss-soft);
  overflow: hidden;
}

.win-ratio-fill {
  display: block;
  height: 100%;
  background: var(--color-win);
  border-radius: 999px;
}

.hero-kpis {
  display: grid;
  grid-template-columns: repeat(4, minmax(0, 1fr));
  gap: 8px;
}

.kpi-card {
  display: flex;
  flex-direction: column;
  justify-content: center;
  gap: 3px;
  padding: 8px 10px;
  border-radius: var(--radius-sm);
  border: 1px solid var(--border-subtle);
  background: var(--surface-card);
  min-width: 0;
}

.kpi-label,
.kpi-sub {
  font-size: var(--text-xs);
  color: var(--text-muted);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.kpi-value {
  font-size: var(--text-lg);
  font-weight: 700;
  color: var(--text-primary);
  font-variant-numeric: tabular-nums;
}

.kpi-value--text {
  font-size: var(--text-md);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.diff-quality-grid {
  display: grid;
  grid-template-columns: minmax(0, 1.8fr) minmax(220px, 1fr);
  gap: 10px;
  align-items: stretch;
}

.panel-card {
  display: flex;
  flex-direction: column;
  gap: 8px;
  padding: 10px 12px;
  border-radius: var(--radius-md);
  border: 1px solid var(--border-subtle);
  background: var(--surface-card);
}

.card-title {
  display: flex;
  align-items: center;
  justify-content: space-between;
  font-size: var(--text-sm);
  font-weight: 600;
  color: var(--text-primary);
}

.diff-grid {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 6px 14px;
}

.diff-item {
  display: grid;
  grid-template-columns: minmax(48px, 1fr) 48px 48px 44px;
  align-items: center;
  gap: 4px;
  font-size: var(--text-xs);
  font-variant-numeric: tabular-nums;
}

.diff-label {
  color: var(--text-primary);
}

.diff-win {
  color: var(--color-win);
  text-align: right;
}

.diff-loss {
  color: var(--color-loss);
  text-align: right;
}

.diff-delta {
  text-align: right;
  font-weight: 600;
}

.quality-list {
  display: grid;
  gap: 5px;
  font-size: var(--text-xs);
}

.quality-list > div {
  display: flex;
  justify-content: space-between;
  color: var(--text-secondary);
  font-variant-numeric: tabular-nums;
}

.quality-list strong {
  color: var(--text-primary);
}

.quality-note {
  margin-top: auto;
  font-size: var(--text-xs);
  color: var(--text-muted);
}

.text-win {
  color: var(--color-win);
}

.text-loss {
  color: var(--color-loss);
}

@media (max-width: 960px) {
  .hero-summary,
  .diff-quality-grid,
  .diff-grid {
    grid-template-columns: 1fr;
  }

  .hero-kpis {
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }
}
</style>
