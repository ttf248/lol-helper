<script setup lang="ts">
import { computed, ref } from "vue";
import { NAvatar, NEmpty, NInput } from "naive-ui";
import { formatMetric, formatRate } from "@/shared/domain/format";
import { championName as championNameShared } from "@/shared/domain/display";
import { getChampionImageUrl } from "@/utils/championImage";
import type { HistoryAnalysisSnapshot } from "@/shared/types/analysis";

type SortKey = "games" | "winRate" | "averageKda" | "damagePerMinute" | "damageTakenPerMinute" | "goldPerMinute";

const props = defineProps<{
  champions: HistoryAnalysisSnapshot["champions"];
  aram: boolean;
}>();

const search = ref("");
const sortKey = ref<SortKey>("games");
const sortDesc = ref(true);

const toggleSort = (key: SortKey) => {
  if (sortKey.value === key) {
    sortDesc.value = !sortDesc.value;
  } else {
    sortKey.value = key;
    sortDesc.value = true;
  }
};

const filteredRows = computed(() => {
  const q = search.value.trim().toLowerCase();
  const list = props.champions.filter((hero) =>
    !q || championNameShared(hero.championId).toLowerCase().includes(q),
  );
  return list
    .slice()
    .sort((a, b) => {
      const av = Number((a as unknown as Record<string, unknown>)[sortKey.value] ?? 0);
      const bv = Number((b as unknown as Record<string, unknown>)[sortKey.value] ?? 0);
      return sortDesc.value ? bv - av : av - bv;
    })
    .slice(0, props.aram ? 12 : 10);
});

const arrow = (key: SortKey) =>
  sortKey.value !== key ? "" : sortDesc.value ? " ↓" : " ↑";
</script>

<template>
  <section class="hero-table-card">
    <div class="table-toolbar">
      <strong>英雄表现</strong>
      <n-input
        v-model:value="search"
        size="tiny"
        clearable
        placeholder="筛选英雄…"
        class="hero-search"
      />
    </div>

    <div v-if="filteredRows.length" class="analysis-table">
      <div class="table-head" :class="{ 'table-grid--aram': aram }">
        <span>英雄</span>
        <button type="button" @click="toggleSort('games')">场次{{ arrow("games") }}</button>
        <button type="button" @click="toggleSort('winRate')">胜率{{ arrow("winRate") }}</button>
        <button type="button" @click="toggleSort('averageKda')">KDA{{ arrow("averageKda") }}</button>
        <button type="button" @click="toggleSort('damagePerMinute')">输出/分{{ arrow("damagePerMinute") }}</button>
        <template v-if="aram">
          <button type="button" @click="toggleSort('damageTakenPerMinute')">承伤/分{{ arrow("damageTakenPerMinute") }}</button>
          <button type="button" @click="toggleSort('goldPerMinute')">经济/分{{ arrow("goldPerMinute") }}</button>
        </template>
      </div>

      <div
        v-for="hero in filteredRows"
        :key="hero.championId"
        class="table-row"
        :class="{ 'table-grid--aram': aram }"
      >
        <span class="table-hero">
          <n-avatar :size="24" :src="getChampionImageUrl(hero.championId)" />
          <span class="hero-label">{{ championNameShared(hero.championId) }}</span>
        </span>
        <span class="num-cell">{{ hero.games }}</span>
        <span class="win-cell">
          <strong :class="(hero.winRate ?? 0) >= 50 ? 'text-win' : 'text-loss'">
            {{ formatRate(hero.winRate) }}
          </strong>
          <span class="mini-bar">
            <i
              :class="(hero.winRate ?? 0) >= 50 ? 'bar-win' : 'bar-loss'"
              :style="{ width: `${Math.min(100, Math.max(0, hero.winRate ?? 0))}%` }"
            />
          </span>
        </span>
        <span class="num-cell">{{ formatMetric(hero.averageKda) }}</span>
        <span class="num-cell">{{ formatMetric(hero.damagePerMinute) }}</span>
        <template v-if="aram">
          <span class="num-cell">{{ formatMetric(hero.damageTakenPerMinute) }}</span>
          <span class="num-cell">{{ formatMetric(hero.goldPerMinute) }}</span>
        </template>
      </div>
    </div>
    <n-empty v-else size="small" description="暂无匹配的英雄数据" />
  </section>
</template>

<style scoped>
.hero-table-card {
  display: flex;
  flex-direction: column;
  gap: 8px;
  padding: 10px 12px;
  border-radius: var(--radius-md);
  border: 1px solid var(--border-subtle);
  background: var(--surface-card);
}

.table-toolbar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  font-size: var(--text-sm);
}

.hero-search {
  width: 150px;
}

.analysis-table {
  display: flex;
  flex-direction: column;
}

.table-head,
.table-row {
  display: grid;
  grid-template-columns: minmax(120px, 1.5fr) 56px 96px repeat(2, minmax(64px, 0.85fr));
  align-items: center;
  gap: 8px;
  font-size: var(--text-xs);
}

.table-grid--aram {
  grid-template-columns: minmax(120px, 1.5fr) 56px 96px repeat(4, minmax(64px, 0.85fr));
}

.table-head {
  padding: 4px 6px 6px;
  color: var(--text-muted);
  border-bottom: 1px solid var(--border-subtle);
}

.table-head button {
  border: none;
  background: transparent;
  color: inherit;
  font: inherit;
  text-align: right;
  cursor: pointer;
  padding: 0;
}

.table-head button:hover {
  color: var(--text-primary);
}

.table-row {
  min-height: 34px;
  padding: 3px 6px;
  border-bottom: 1px solid var(--border-subtle);
  color: var(--text-secondary);
  font-variant-numeric: tabular-nums;
  border-radius: var(--radius-xs);
}

.table-row:last-child {
  border-bottom: 0;
}

.table-row:hover {
  background: var(--surface-subtle);
}

.table-hero {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  min-width: 0;
}

.hero-label {
  color: var(--text-primary);
  font-weight: 500;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.num-cell {
  text-align: right;
}

.win-cell {
  display: flex;
  flex-direction: column;
  align-items: flex-end;
  gap: 2px;
}

.mini-bar {
  position: relative;
  width: 68px;
  height: 4px;
  border-radius: 999px;
  background: var(--border-subtle);
  overflow: hidden;
}

.mini-bar i {
  display: block;
  height: 100%;
  border-radius: 999px;
}

.bar-win {
  background: var(--color-win);
}

.bar-loss {
  background: var(--color-loss);
}

.text-win {
  color: var(--color-win);
}

.text-loss {
  color: var(--color-loss);
}
</style>
