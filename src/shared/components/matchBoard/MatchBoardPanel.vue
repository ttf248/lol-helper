<script setup lang="ts">
import type { MatchBoardVariant } from "@/shared/types/matchBoard";

withDefaults(
  defineProps<{
    variant?: MatchBoardVariant;
  }>(),
  { variant: "scouting" },
);
</script>

<template>
  <section class="match-board" :class="`match-board--${variant}`">
    <div v-if="$slots['ally-header'] || $slots['enemy-header']" class="board-row-headers">
      <div class="board-cell"><slot name="ally-header" /></div>
      <div class="board-cell"><slot name="enemy-header" /></div>
    </div>

    <div v-if="$slots['ally-party'] || $slots['enemy-party']" class="board-row-party">
      <div class="board-cell"><slot name="ally-party" /></div>
      <div class="board-cell"><slot name="enemy-party" /></div>
    </div>

    <div class="board-row-body">
      <div class="board-team-col"><slot name="ally-body" /></div>
      <div class="board-team-col"><slot name="enemy-body" /></div>
    </div>
  </section>
</template>

<style scoped>
.match-board {
  display: flex;
  flex-direction: column;
  gap: 8px;
  flex: 1 1 auto;
  min-width: 0;
  min-height: 0;
}

.board-row-headers,
.board-row-party,
.board-row-body {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 12px;
  min-width: 0;
}

.board-row-headers,
.board-row-party {
  flex: 0 0 auto;
  align-items: stretch;
}

.board-row-body {
  flex: 1 1 auto;
  min-height: 0;
  overflow-y: auto;
  padding-right: 2px;
}

.board-cell,
.board-team-col {
  display: flex;
  flex-direction: column;
  min-width: 0;
}

.board-team-col {
  gap: 7px;
}

.match-board--compact-drawer .board-row-headers,
.match-board--compact-drawer .board-row-party,
.match-board--compact-drawer .board-row-body {
  grid-template-columns: 1fr;
}

.match-board--scouting .board-team-col {
  display: grid;
  grid-auto-rows: minmax(60px, 1fr);
  gap: clamp(5px, 1vh, 12px);
}
.match-board--scouting .board-row-body { grid-template-rows: minmax(min-content, 1fr); }
@media (max-width: 899px) {
  .match-board--scouting { overflow-y: auto; }
  .match-board--scouting .board-row-body { flex: none; overflow: visible; }
  .board-row-headers,
  .board-row-party,
  .board-row-body {
    grid-template-columns: 1fr;
  }
}
</style>
