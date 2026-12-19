<script setup lang="ts">
import SharedDuoGroupCard from "@/shared/components/DuoGroupCard.vue";
import type { PartyGroupAnalysis, PartyMember } from "@/shared/types/analysis";

const props = withDefaults(
  defineProps<{
    group: PartyGroupAnalysis;
    mode?: "compact" | "inline" | "full";
    selfPuuid?: string;
    index?: number;
    expanded?: boolean;
    alwaysShowEvidence?: boolean;
    hideDefaultHistoryTag?: boolean;
  }>(),
  {
    mode: "compact",
    selfPuuid: undefined,
    index: undefined,
    expanded: false,
    alwaysShowEvidence: false,
    hideDefaultHistoryTag: false,
  },
);

const emit = defineEmits<{
  (e: "click", group: PartyGroupAnalysis): void;
  (e: "summoner-click", member: PartyMember): void;
}>();
</script>

<template>
  <SharedDuoGroupCard
    v-bind="props"
    @click="emit('click', $event)"
    @summoner-click="emit('summoner-click', $event)"
  >
    <template v-if="$slots.evidence" #evidence="slotProps">
      <slot name="evidence" v-bind="slotProps" />
    </template>
  </SharedDuoGroupCard>
</template>
