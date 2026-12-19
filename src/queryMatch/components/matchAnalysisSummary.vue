<script setup lang="ts">
import {
  NAvatar,
  NIcon,
  NProgress,
  NCollapse,
  NCollapseItem,
} from "naive-ui";
import { ref } from "vue";
import { Crown } from "@vicons/tabler";
import { RecentDataAnalysisTypes, RoleCountMapTypes } from "../utils/analysisTypes";
import { posRate } from "@/resources/otherList";
import { getChampionImageUrl } from "@/utils/championImage";

const { analysisData, pageType } = defineProps<{
  analysisData: RecentDataAnalysisTypes;
  pageType: number;
}>();

const roles = analysisData.roleCountMap;
const usedRole = Object.keys(roles).reduce((left, right) =>
  roles[left as keyof typeof roles] > roles[right as keyof typeof roles]
    ? left
    : right,
);
const width = pageType === 0 ? 54 : 48;
const expandedNames = ref<string[]>([]);

const getImg = (champId: number) => getChampionImageUrl(champId);

const getPercent = (value: number, total: number) =>
  total > 0 ? Math.round((value / total) * 100) : 0;

const getRoleRate = (key: string) =>
  getPercent(
    analysisData.roleCountMap[key as keyof RoleCountMapTypes],
    analysisData.totalChampions,
  );
</script>

<template>
  <div class="analysis-summary">
    <section class="summary-section">
      <div class="section-head">
        <n-icon size="14" class="section-icon"><Crown /></n-icon>
        <span>近期使用英雄</span>
      </div>
      <div class="champ-grid">
        <div
          v-for="champ in analysisData.top3Champions"
          :key="champ.champId"
          class="champ-item"
        >
          <n-avatar
            class="champ-avatar"
            :size="width"
            :src="getImg(champ.champId)"
          />
          <span class="champ-count">{{ champ.count }}/{{ analysisData.totalChampions }}</span>
        </div>
      </div>
    </section>

    <n-collapse v-model:expanded-names="expandedNames" arrow-placement="right" class="position-collapse">
      <n-collapse-item name="positions">
        <template #header>
          <span class="collapse-label">近期位置偏好</span>
        </template>
        <div class="pos-grid">
          <div v-for="pos in posRate" :key="pos.key" class="pos-item">
            <n-progress
              class="pos-ring"
              :style="{ width: `${width}px` }"
              type="circle"
              :stroke-width="9"
              :percentage="getRoleRate(pos.key)"
              :color="usedRole === pos.key ? 'var(--color-accent)' : 'var(--color-win)'"
              :rail-color="usedRole === pos.key ? 'var(--color-accent-soft)' : 'var(--color-win-soft)'"
            />
            <div class="pos-meta">
              <img :src="pos.imgUrl" class="pos-icon" :alt="pos.name" />
              <span>{{ pos.name }}</span>
            </div>
          </div>
        </div>
      </n-collapse-item>
    </n-collapse>
  </div>
</template>

<style scoped>
.analysis-summary {
  display: flex;
  flex-direction: column;
  gap: 10px;
}

.summary-section {
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.section-head {
  display: flex;
  align-items: center;
  gap: 6px;
  font-size: var(--text-sm);
  font-weight: 600;
  color: var(--text-primary);
}

.section-icon {
  color: var(--color-accent);
}

.champ-grid {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 8px;
}

.champ-item {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 4px;
}

.champ-avatar {
  display: block;
  border-radius: var(--radius-sm);
  border: 1px solid var(--border-subtle);
}

.champ-count {
  font-size: var(--text-xs);
  font-variant-numeric: tabular-nums;
  color: var(--text-secondary);
  background: var(--surface-subtle);
  padding: 1px 6px;
  border-radius: 999px;
}

.position-collapse {
  border-top: 1px solid var(--border-subtle);
  padding-top: 8px;
}

.collapse-label {
  font-size: var(--text-sm);
  font-weight: 600;
  color: var(--text-primary);
}

.pos-grid {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 10px 6px;
  padding-top: 4px;
}

.pos-item {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 4px;
}

.pos-ring :deep(.n-progress-text) {
  font-size: 11px !important;
  font-variant-numeric: tabular-nums;
}

.pos-meta {
  display: inline-flex;
  align-items: center;
  gap: 3px;
  font-size: var(--text-xs);
  color: var(--text-secondary);
}

.pos-icon {
  width: 14px;
  height: 14px;
}
</style>
