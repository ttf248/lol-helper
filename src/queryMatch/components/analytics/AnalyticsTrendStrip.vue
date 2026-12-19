<script setup lang="ts">
import { NEmpty } from "naive-ui";
import { getChampionImageUrl } from "@/utils/championImage";
import { championName as championNameShared } from "@/shared/domain/display";
import { positionLabel } from "@/lcu/utils";
import type { HistoryAnalysisSnapshot } from "@/shared/types/analysis";

defineProps<{
  trend: HistoryAnalysisSnapshot["trend"];
}>();

const emit = defineEmits<{
  openDetail: [gameId: number];
}>();

const titleOf = (point: HistoryAnalysisSnapshot["trend"][number]) =>
  `${point.win ? "胜" : "负"} · ${championNameShared(point.championId)} · ${positionLabel(point.position)}`;
</script>

<template>
  <section class="trend-card">
    <div class="trend-head">
      <strong>最近战绩趋势</strong>
      <span>较早 → 最近（点击头像查看单局详情）</span>
    </div>

    <div v-if="trend.length" class="trend-strip">
      <button
        v-for="point in trend"
        :key="point.gameId"
        type="button"
        class="trend-avatar"
        :class="point.win ? 'trend-point--win' : 'trend-point--loss'"
        :title="titleOf(point)"
        @click="emit('openDetail', point.gameId)"
      >
        <img :src="getChampionImageUrl(point.championId)" width="34" height="34" alt="" />
        <span class="trend-result-bar">{{ point.win ? "胜" : "负" }}</span>
      </button>
    </div>
    <n-empty v-else size="small" description="暂无趋势数据" />
  </section>
</template>

<style scoped>
.trend-card {
  display: flex;
  flex-direction: column;
  gap: 8px;
  padding: 10px 12px;
  border-radius: var(--radius-md);
  border: 1px solid var(--border-subtle);
  background: var(--surface-card);
}

.trend-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  font-size: var(--text-sm);
}

.trend-head span {
  font-size: var(--text-xs);
  color: var(--text-muted);
}

.trend-strip {
  display: flex;
  gap: 6px;
  overflow-x: auto;
  padding: 2px 0 6px;
}

.trend-avatar {
  display: flex;
  flex-direction: column;
  align-items: center;
  flex: 0 0 38px;
  padding: 0;
  border: 1px solid var(--border-subtle);
  border-radius: var(--radius-sm);
  background: var(--surface-subtle);
  overflow: hidden;
  cursor: pointer;
  transition: transform 120ms ease-out, border-color 120ms ease-out;
}

.trend-avatar:hover {
  transform: translateY(-2px);
}

.trend-avatar img {
  display: block;
  width: 36px;
  height: 36px;
}

.trend-result-bar {
  width: 100%;
  text-align: center;
  font-size: 11px;
  font-weight: 600;
  line-height: 15px;
  color: #ffffff;
}

.trend-point--win {
  border-color: color-mix(in srgb, var(--color-win) 55%, transparent);
}

.trend-point--win .trend-result-bar {
  background: var(--color-win);
}

.trend-point--loss {
  border-color: color-mix(in srgb, var(--color-loss) 55%, transparent);
}

.trend-point--loss .trend-result-bar {
  background: var(--color-loss);
}
</style>
