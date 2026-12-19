<script setup lang="ts">
import { NTag } from "naive-ui";
import type { PartyGroupAnalysis } from "@/shared/types/analysis";
import { partyGroupKindLabel, partyGroupTitle } from "@/shared/domain/party";

defineProps<{
  sideLabel: "友方" | "敌方";
  groups: readonly PartyGroupAnalysis[];
  fourPlusOneKeys?: ReadonlySet<string>;
}>();

const emit = defineEmits<{
  memberClick: [puuid: string];
}>();

const keyOf = (group: PartyGroupAnalysis) =>
  group.members.map((m) => m.puuid).sort().join("|");
</script>

<template>
  <div v-if="groups.length" class="party-strip" :aria-label="`${sideLabel}同队小组`">
    <div
      v-for="(group, index) in groups"
      :key="keyOf(group)"
      class="party-strip-item"
    >
      <span class="party-strip-title">
        {{ partyGroupTitle(group, sideLabel, index + 1) }}
      </span>
      <n-tag
        size="tiny"
        :bordered="false"
        :type="group.relationKind === 'recent' ? 'success' : 'default'"
      >
        {{ partyGroupKindLabel(group) }}
      </n-tag>
      <n-tag
        v-if="fourPlusOneKeys?.has(keyOf(group))"
        size="tiny"
        :bordered="false"
        type="warning"
      >
        4黑+1路人
      </n-tag>
      <span class="party-strip-members">
        <button
          v-for="member in group.members"
          :key="member.puuid"
          type="button"
          class="party-member-btn"
          :title="`查看 ${member.summonerName} 的个人分析`"
          @click="emit('memberClick', member.puuid)"
        >
          {{ member.summonerName }}
        </button>
      </span>
    </div>
  </div>
  <div v-else class="party-strip party-strip--empty">
    <span class="party-empty-text">暂无已识别同队小组</span>
  </div>
</template>

<style scoped>
.party-strip {
  display: flex;
  flex-direction: column;
  gap: 4px;
  min-height: 30px;
  max-height: 90px;
  overflow-y: auto;
  padding: 6px 9px;
  border-radius: var(--radius-sm);
  border: 1px solid color-mix(in srgb, var(--color-party) 22%, transparent);
  background: var(--color-party-soft);
  font-size: var(--text-xs);
}

.party-strip--empty {
  justify-content: center;
  border-color: var(--border-subtle);
  background: var(--surface-subtle);
}

.party-empty-text {
  color: var(--text-muted);
}

.party-strip-item {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 6px;
  min-width: 0;
}

.party-strip-title {
  font-weight: 600;
  color: var(--color-party);
}

.party-strip-members {
  display: inline-flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 4px;
}

.party-member-btn {
  border: 1px solid color-mix(in srgb, var(--color-party) 26%, transparent);
  border-radius: 999px;
  padding: 1px 7px;
  background: var(--surface-card);
  color: var(--text-primary);
  font: inherit;
  font-size: var(--text-xs);
  cursor: pointer;
  transition: border-color 120ms ease-out;
}

.party-member-btn:hover {
  border-color: var(--color-party);
}
.party-member-btn { max-width: 105px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
@media (max-width: 1180px) { .party-strip-members { display: none; } }
</style>
