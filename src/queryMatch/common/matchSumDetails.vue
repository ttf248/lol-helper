<script setup lang="ts">
import { computed } from "vue";
import { assetPlaceholder } from "@/utils/assetUrl";
import { getItemImgUrl } from "@/lcu/utils";
import { NAvatar, NEllipsis, NPopover, NTag } from "naive-ui";
import { SummonerDetailInfo } from "@/queryMatch/utils/MatchDetail";
import type { PartyGroupAnalysis } from "@/recentMatch/utils/queryTypes";
import {
  partyGroupKindLabel,
  partyGroupNames,
  partyGroupTeammates,
  winRateTagType,
} from "@/recentMatch/utils/partyDisplay";

const { summoner, isOne, partyGroup, selfPuuid, partyColor, partyOrdinal } = defineProps<{
  summoner: SummonerDetailInfo;
  summonerId?: number;
  isOne?: boolean;
  partyGroup?: PartyGroupAnalysis | null;
  selfPuuid?: string;
  partyColor?: string;
  partyOrdinal?: number;
}>();

const itemSlots = computed(() => {
  const raw = Array.isArray(summoner.items) ? summoner.items : [];
  return Array.from({ length: 7 }, (_, idx) => Number(raw[idx] || 0));
});

const handleItemError = (event: Event) => {
  const img = event.target as HTMLImageElement | null;
  if (img && img.src !== assetPlaceholder) {
    img.src = assetPlaceholder;
  }
};

const partyTagType = () => {
  if (!partyGroup) return "default";
  if (partyGroup.highWinRateAlert) return "warning";
  if (partyColor) return "default";
  return winRateTagType(partyGroup.winRate ?? 0);
};

const partyTagText = () =>
  partyGroup ? partyGroupKindLabel(partyGroup) : "";

const partyOrdinalLabel = () => {
  if (!partyGroup) return "";
  const ordinal = partyOrdinal ?? 0;
  const size = partyGroup.members.length;
  return `本场第 ${ordinal} 组 · 共 ${size} 人`;
};
</script>

<template>
  <div class="sum-detail-row">
    <div class="avatar-wrap cursor-pointer">
      <n-avatar
        :bordered="false"
        :size="42"
        :src="summoner.champImgUrl"
        :fallback-src="assetPlaceholder"
        class="champ-avatar"
      />
      <div
        :class="
          isOne
            ? 'champAvatarColorBlue champLevel'
            : 'champAvatarColorRed champLevel'
        "
      >
        {{ summoner.champLevel }}
      </div>
    </div>

    <div class="sum-detail-main">
      <div class="item-strip">
        <template v-for="(itemId, idx) in itemSlots" :key="`${idx}-${itemId}`">
          <img
            v-if="itemId > 0"
            class="itemClass"
            :class="{ 'item-trinket': idx === 6 }"
            :src="getItemImgUrl(itemId)"
            loading="lazy"
            alt=""
            @error="handleItemError"
          />
          <span
            v-else
            class="item-empty-slot"
            :class="{ 'item-trinket': idx === 6 }"
            aria-hidden="true"
          ></span>
        </template>
      </div>

      <div class="name-kda-row">
        <span
          class="nameDiv"
          :class="summoner.isCurSum ? 'currentSumColor slideSum' : 'nameDiv--normal'"
          data-copyable
        >
          <n-ellipsis style="max-width: 170px">
            {{ summoner.name }}
          </n-ellipsis>
        </span>
        <n-tag class="kdaDiv" size="tiny" :bordered="false">
          {{ summoner.kills }}-{{ summoner.deaths }}-{{ summoner.assists }}
        </n-tag>
      </div>

      <div v-if="partyGroup" class="party-chip-row">
        <n-popover
          trigger="hover"
          placement="top-start"
          :show-arrow="false"
          style="max-width: 320px"
        >
          <template #trigger>
            <n-tag
              size="tiny"
              :type="partyTagType()"
              :bordered="false"
              class="party-chip"
              :class="{ 'party-chip-colored': !!partyColor }"
              :style="partyColor ? { '--party-color': partyColor } : undefined"
            >
              开黑 {{ partyTagText() }}
            </n-tag>
          </template>
          <div class="party-chip-popover">
            <div class="popover-title">
              {{ partyGroupNames(partyGroup, selfPuuid) }}
            </div>
            <div class="popover-meta">
              同组 {{ partyGroupTeammates(partyGroup, summoner.puuid) }}
            </div>
            <div class="popover-meta">
              {{ partyOrdinalLabel() }}
            </div>
          </div>
        </n-popover>
      </div>
    </div>
  </div>
</template>

<style scoped>
.sum-detail-row {
  display: flex;
  align-items: center;
  gap: 10px;
  width: 100%;
  min-width: 0;
}

.avatar-wrap {
  position: relative;
  flex: 0 0 auto;
}

.champ-avatar {
  display: block;
  border-radius: var(--radius-sm);
}

.sum-detail-main {
  display: flex;
  flex: 1 1 auto;
  flex-direction: column;
  justify-content: center;
  gap: 4px;
  min-width: 0;
}

.item-strip {
  display: flex;
  align-items: center;
  gap: 3px;
}

.itemClass,
.item-empty-slot {
  width: 24px;
  height: 24px;
  border-radius: var(--radius-xs);
  flex: 0 0 24px;
}

.item-empty-slot {
  background: var(--surface-subtle);
  border: 1px solid var(--border-subtle);
  box-sizing: border-box;
}

.item-trinket {
  margin-left: 4px;
  border-radius: 50%;
}

.name-kda-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 6px;
  min-width: 0;
}

.currentSumColor {
  color: var(--color-accent);
  font-weight: 600;
}

.nameDiv {
  min-width: 0;
  font-size: var(--text-base);
  line-height: 18px;
}

.nameDiv--normal {
  color: var(--text-primary);
}

.champLevel {
  position: absolute;
  display: flex;
  justify-content: center;
  align-items: center;
  font-size: 11px;
  font-weight: 600;
  font-variant-numeric: tabular-nums;
  line-height: 16px;
  min-width: 18px;
  height: 18px;
  padding: 0 3px;
  box-sizing: border-box;
  bottom: -2px;
  right: -2px;
  color: #ffffff;
  border-radius: var(--radius-xs);
  border: 1.5px solid var(--surface-card);
}

.kdaDiv {
  flex: 0 0 auto;
  min-width: 62px;
  justify-content: center;
  font-variant-numeric: tabular-nums;
}

.party-chip-row {
  display: flex;
  align-items: center;
}

.party-chip {
  font-size: var(--text-xs);
  line-height: 14px;
  cursor: default;
}

.party-chip-colored {
  background-color: color-mix(in srgb, var(--party-color) 16%, transparent);
  color: var(--party-color);
  border: 1px solid color-mix(in srgb, var(--party-color) 36%, transparent);
}

.party-chip-popover {
  color: var(--text-primary);
  line-height: 1.5;
  padding: 2px 4px;
}

.popover-title {
  font-weight: 600;
  margin-bottom: 2px;
}

.popover-meta {
  font-size: var(--text-xs);
  color: var(--text-secondary);
}

.champAvatarColorBlue {
  background-color: var(--color-ally);
}

.champAvatarColorRed {
  background-color: var(--color-enemy);
}
</style>
