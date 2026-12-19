<script setup lang="ts">
import { assetPlaceholder } from "@/utils/assetUrl";
import { NAvatar } from "naive-ui";

defineProps<{
  avatarUrl: string;
  name: string;
  subtitle?: string;
  level?: number;
  side: "ally" | "enemy";
  partyColor?: string;
  highlighted?: boolean;
}>();

const emit = defineEmits<{
  avatarClick: [];
}>();
</script>

<template>
  <article
    class="board-player-row"
    :class="{
      'board-player-row--grouped': !!partyColor,
      'board-player-row--highlighted': !!highlighted,
    }"
    :style="partyColor ? { '--party-color': partyColor } : undefined"
  >
    <div class="row-avatar-wrap" @click.stop="emit('avatarClick')">
      <n-avatar
        :size="40"
        :src="avatarUrl"
        :fallback-src="assetPlaceholder"
        class="row-avatar"
      />
      <span v-if="level !== undefined" class="row-level" :class="`row-level--${side}`">
        {{ level }}
      </span>
    </div>

    <div class="row-identity">
      <div class="row-name-line">
        <span class="row-name" :title="name" data-copyable>{{ name }}</span>
        <slot name="badges" />
      </div>
      <div v-if="subtitle" class="row-subtitle" :title="subtitle">
        {{ subtitle }}
      </div>
    </div>

    <div class="row-metrics">
      <slot name="metrics" />
    </div>

    <div class="row-trailing">
      <slot name="trailing" />
    </div>
  </article>
</template>

<style scoped>
.board-player-row {
  display: flex;
  align-items: center;
  gap: 10px;
  min-width: 0;
  padding: 8px 10px;
  border-radius: var(--radius-sm);
  border: 1px solid var(--border-subtle);
  border-left: 3px solid transparent;
  background: var(--surface-card);
  transition: background-color 120ms ease-out, border-color 120ms ease-out;
}

.board-player-row:hover {
  background: var(--surface-hover);
}

.board-player-row--grouped {
  border-left-color: var(--party-color);
  background: color-mix(in srgb, var(--party-color) 7%, var(--surface-card));
}

.board-player-row--highlighted {
  border-color: color-mix(in srgb, var(--color-accent) 45%, transparent);
}

.row-avatar-wrap {
  position: relative;
  flex: 0 0 auto;
  cursor: pointer;
}

.row-avatar {
  display: block;
  border-radius: var(--radius-sm);
  border: 1px solid var(--border-subtle);
}

.row-level {
  position: absolute;
  bottom: -2px;
  right: -2px;
  min-width: 18px;
  height: 18px;
  padding: 0 3px;
  box-sizing: border-box;
  border-radius: var(--radius-xs);
  border: 1.5px solid var(--surface-card);
  color: #ffffff;
  font-size: 11px;
  font-weight: 600;
  line-height: 15px;
  text-align: center;
  font-variant-numeric: tabular-nums;
}

.row-level--ally {
  background: var(--color-ally);
}

.row-level--enemy {
  background: var(--color-enemy);
}

.row-identity {
  display: flex;
  flex: 1 1 140px;
  flex-direction: column;
  gap: 2px;
  min-width: 0;
}

.row-name-line {
  display: flex;
  align-items: center;
  gap: 6px;
  min-width: 0;
}

.row-name {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-size: var(--text-base);
  font-weight: 600;
  color: var(--text-primary);
}

.row-subtitle {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-size: var(--text-xs);
  color: var(--text-muted);
}

.row-metrics {
  display: flex;
  align-items: center;
  gap: 8px;
  flex: 0 1 auto;
  min-width: 0;
}

.row-trailing {
  display: flex;
  align-items: center;
  gap: 6px;
  flex: 0 0 auto;
}
</style>
