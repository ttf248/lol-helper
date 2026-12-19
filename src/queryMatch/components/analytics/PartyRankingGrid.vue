<script setup lang="ts">
import { NButton, NButtonGroup } from "naive-ui";
import DuoGroupCard from "@/shared/components/DuoGroupCard.vue";
import type { PartyGroupAnalysis, PartyMember } from "@/shared/types/analysis";

defineProps<{
  totalGames: number;
  rankingMode: "frequency" | "winRate";
  showSubgroups: boolean;
  sections: Array<{
    size: number;
    label: string;
    total: number;
    items: PartyGroupAnalysis[];
  }>;
  selfPuuid: string;
  coverageNote?: string;
}>();

const emit = defineEmits<{
  "update:rankingMode": [mode: "frequency" | "winRate"];
  "toggle-subgroups": [];
  navigate: [member: PartyMember];
}>();
</script>

<template>
  <section class="party-grid-card">
    <div class="party-head">
      <div>
        <strong class="party-title">我常和谁开黑 · 组合 Top 5</strong>
        <div class="party-caption">
          基于本地全量 {{ totalGames }} 场历史同队记录；
          {{ rankingMode === "frequency" ? "按共同同队场次排序" : "最佳胜率要求至少共同 5 场" }}。
        </div>
      </div>
      <div class="party-toolbar">
        <n-button size="tiny" @click="emit('toggle-subgroups')">
          {{ showSubgroups ? "折叠相同证据子组合" : "展开全部子组合" }}
        </n-button>
        <n-button-group size="tiny">
          <n-button
            :type="rankingMode === 'frequency' ? 'primary' : 'default'"
            @click="emit('update:rankingMode', 'frequency')"
          >
            常玩排行
          </n-button>
          <n-button
            :type="rankingMode === 'winRate' ? 'primary' : 'default'"
            @click="emit('update:rankingMode', 'winRate')"
          >
            最佳胜率
          </n-button>
        </n-button-group>
      </div>
    </div>

    <div class="party-sections-grid">
      <div
        v-for="section in sections"
        :key="section.size"
        class="party-section"
      >
        <div class="section-head">
          <span>{{ section.label }}</span>
          <span class="section-count">{{ section.total }} 组</span>
        </div>

        <div v-if="section.items.length" class="section-list">
          <DuoGroupCard
            v-for="(group, index) in section.items"
            :key="group.members.map((item) => item.puuid).join('-')"
            :group="group"
            :index="index + 1"
            :self-puuid="selfPuuid"
            mode="full"
            hide-default-history-tag
            @summoner-click="emit('navigate', $event)"
          />
        </div>
        <div v-else class="section-empty">暂无独立证据的达标组合</div>
      </div>
    </div>

    <div class="party-footnote">
      判定门槛：2人 ≥ 2场，3/4/5人 ≥ 3/4/5场；历史关系不代表本局正在组队，证据强度不是组队概率。
      {{ coverageNote || "" }}
    </div>
  </section>
</template>

<style scoped>
.party-grid-card {
  display: flex;
  flex-direction: column;
  gap: 10px;
  padding: 12px;
  border-radius: var(--radius-md);
  border: 1px solid var(--border-subtle);
  background: var(--surface-card);
}

.party-head {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 10px;
  flex-wrap: wrap;
}

.party-title {
  font-size: var(--text-sm);
  color: var(--text-primary);
}

.party-caption,
.party-footnote {
  font-size: var(--text-xs);
  color: var(--text-muted);
  line-height: 1.45;
}

.party-toolbar {
  display: inline-flex;
  align-items: center;
  gap: 8px;
}

.party-sections-grid {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 10px;
  align-items: start;
}

.party-section {
  display: flex;
  flex-direction: column;
  gap: 6px;
  padding: 8px;
  border-radius: var(--radius-sm);
  border: 1px solid var(--border-subtle);
  background: var(--surface-subtle);
  min-width: 0;
}

.section-head {
  display: flex;
  justify-content: space-between;
  font-size: var(--text-xs);
  font-weight: 600;
  color: var(--text-primary);
  padding-bottom: 4px;
  border-bottom: 1px solid var(--border-subtle);
}

.section-count {
  color: var(--text-muted);
  font-weight: 500;
}

.section-list {
  display: flex;
  flex-direction: column;
  gap: 6px;
}

.section-empty {
  color: var(--text-muted);
  font-size: var(--text-xs);
  padding: 8px 2px;
}

@media (max-width: 860px) {
  .party-sections-grid {
    grid-template-columns: 1fr;
  }
}
</style>
