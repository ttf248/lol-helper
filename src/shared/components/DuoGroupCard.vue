<script setup lang="ts">
import { NPopover, NTag } from "naive-ui";
import { computed } from "vue";
import type { PartyGroupAnalysis, PartyMember } from "@/shared/types/analysis";
import {
  confidenceLabel,
  formatRate,
  lastActiveLabel,
  partyGroupNames,
  partyEvidenceTime,
  partyRelationLabel,
  winRateTagType,
} from "@/shared/domain/party";

const props = withDefaults(
  defineProps<{
    group: PartyGroupAnalysis;
    mode?: "compact" | "inline" | "full";
    selfPuuid?: string;
    index?: number;
    expanded?: boolean;
    alwaysShowEvidence?: boolean;
    /** 上层区块已统一说明“历史同队”时可隐藏重复的默认黄标 */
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

defineEmits<{
  (e: "click", group: PartyGroupAnalysis): void;
  (e: "summoner-click", member: PartyMember): void;
}>();

const names = computed(() => partyGroupNames(props.group, props.selfPuuid));
const isCompact = computed(() => props.mode === "compact");
const isInline = computed(() => props.mode === "inline");
const showRank = computed(() => props.mode === "full" && props.index !== undefined);

const gamesCount = computed(() => props.group.historicalGames ?? props.group.games);
const winRateTone = computed<"win" | "loss" | "neutral">(() => {
  if (gamesCount.value < 5 || props.group.winRate === null || props.group.winRate === undefined) {
    return "neutral";
  }
  if (props.group.winRate >= 60) return "win";
  if (props.group.winRate < 40) return "loss";
  return "neutral";
});

const tagType = computed(() =>
  props.group.highWinRateAlert
    ? "warning"
    : winRateTagType(props.group.winRate),
);

const headerTagText = computed(() => partyRelationLabel(props.group));
const showRelationTag = computed(
  () => !(props.hideDefaultHistoryTag && props.group.relationKind !== "recent"),
);
</script>

<template>
  <div
    class="duo-card"
    :class="[
      `duo-card--tone-${winRateTone}`,
      {
        'duo-card-compact': isCompact,
        'duo-card-inline': isInline,
        'duo-card-full': mode === 'full',
        'duo-card-expanded': expanded,
      },
    ]"
  >
    <span v-if="showRank" class="duo-card-rank">{{ index }}</span>

    <div class="duo-card-main">
      <div
        v-if="showRelationTag || group.highWinRateAlert || group.blacklistedMembers.length || group.reportedMembers.length"
        class="duo-card-top"
      >
        <n-tag v-if="showRelationTag" size="tiny" :type="tagType" :bordered="false">
          {{ headerTagText }}
        </n-tag>
        <n-tag v-if="group.highWinRateAlert" size="tiny" type="warning" :bordered="false">
          高胜率
        </n-tag>
        <n-tag v-if="group.blacklistedMembers.length" size="tiny" type="error" :bordered="false">
          含黑名单
        </n-tag>
        <n-tag v-if="group.reportedMembers.length" size="tiny" type="info" :bordered="false">
          含举报
        </n-tag>
      </div>

      <div class="duo-card-body">
        <div class="duo-card-names" :title="names">
          <template v-for="(member, idx) in group.members" :key="member.puuid">
            <button
              v-if="!(selfPuuid && member.puuid === selfPuuid)"
              type="button"
              class="duo-name-chip"
              :title="member.summonerName"
              @click.stop="$emit('summoner-click', member)"
            >
              {{ member.summonerName?.trim() || "未知玩家" }}
            </button>
            <span v-else class="duo-name-self">我</span>
            <span v-if="idx < group.members.length - 1" class="duo-name-sep">+</span>
          </template>
        </div>

        <div class="duo-card-metric-row">
          <span class="duo-card-metric-primary" :class="`tone-text-${winRateTone}`">
            {{ formatRate(group.winRate) }}
          </span>
          <span class="duo-card-metric-sep">·</span>
          <span class="duo-card-metric">{{ gamesCount }}场已结束</span>
          <span v-if="mode !== 'compact'" class="duo-card-metric-sep">·</span>
          <span v-if="mode !== 'compact'" class="duo-card-metric">
            关系强度 {{ group.stabilityScore }}
          </span>
        </div>

        <div v-if="mode === 'full'" class="duo-card-submetric-row">
          <template v-if="group.recentWindowGames !== undefined">
            最近5局同队 {{ group.recentWindowGames }} 次 · 历史 {{ group.historicalGames || 0 }} 场 ·
          </template>
          <template v-else>近30天 {{ group.recentGames }} 场 ·</template>
          最近 {{ lastActiveLabel(group) }} · 证据 {{ confidenceLabel(group.confidence) }}
        </div>
      </div>
    </div>

    <template v-if="alwaysShowEvidence">
      <div class="duo-card-evidence">
        <slot name="evidence" :group="group">
          <div class="duo-card-evidence-inner">
            <div class="evidence-title">{{ partyRelationLabel(group) }}的依据</div>
            <div class="evidence-names">{{ names }}</div>
            <div>
              <template v-if="group.recentWindowGames !== undefined">
                当前模式最近5局同队 {{ group.recentWindowGames }} 次（含当前） · 历史共同 {{ group.historicalGames || 0 }} 场
              </template>
              <template v-else>
                共同同队 {{ group.games }} 场 · 近30天 {{ group.recentGames }} 场
              </template>
            </div>
            <div v-if="group.evidence.length" class="evidence-list">
              <div v-for="evidence in group.evidence.slice(0, 6)" :key="evidence.gameId">
                {{ evidence.isCurrentMatch ? "当前对局" : partyEvidenceTime(evidence.gameCreation) }} · 对局
                {{ evidence.isCurrentMatch ? "本局" : evidence.gameId }}
              </div>
            </div>
          </div>
        </slot>
      </div>
    </template>

    <n-popover v-else trigger="hover" placement="top-start" style="max-width: 360px">
      <template #trigger>
        <button
          type="button"
          class="duo-card-trigger"
          :aria-label="`开黑组合 ${names}`"
          @click.stop="$emit('click', group)"
        >
          <span class="sr-only">查看开黑组合详情</span>
        </button>
      </template>
      <slot name="evidence" :group="group">
        <div class="duo-card-evidence-inner">
          <div class="evidence-title">{{ partyRelationLabel(group) }}的依据</div>
          <div class="evidence-names">{{ names }}</div>
          <div>
            <template v-if="group.recentWindowGames !== undefined">
              当前模式最近5局同队 {{ group.recentWindowGames }} 次（含当前） · 历史共同 {{ group.historicalGames || 0 }} 场 ·
            </template>
            <template v-else>近30天 {{ group.recentGames }} 场 ·</template>
            胜率 {{ formatRate(group.winRate) }}
          </div>
          <div v-for="evidence in group.evidence.slice(0, 3)" :key="evidence.gameId" class="evidence-item">
            证据 {{ evidence.isCurrentMatch ? "当前对局" : partyEvidenceTime(evidence.gameCreation) }} · 对局
            {{ evidence.isCurrentMatch ? "本局" : evidence.gameId }}
          </div>
          <div class="evidence-note">
            近期关系要求最近4场加本局同队至少3次；历史关系不代表本局正在组队，证据强度并非组队概率。
          </div>
        </div>
      </slot>
    </n-popover>
  </div>
</template>

<style scoped>
.duo-card {
  position: relative;
  display: flex;
  align-items: stretch;
  gap: 8px;
  min-width: 0;
  border: 1px solid var(--border-subtle);
  border-left: 3px solid var(--color-party);
  border-radius: var(--radius-sm);
  background: var(--surface-card);
  color: var(--text-primary);
  font-size: var(--text-xs);
  line-height: 1.4;
  padding: 7px 10px;
  transition: border-color 120ms ease-out, background-color 120ms ease-out;
}

.duo-card:hover {
  background: var(--surface-hover);
  border-color: var(--border-strong);
}

.duo-card--tone-win {
  border-left-color: var(--color-win);
}

.duo-card--tone-loss {
  border-left-color: var(--color-loss);
}

.duo-card--tone-neutral {
  border-left-color: var(--color-party);
}

.duo-card-expanded {
  border-color: var(--color-ally);
  box-shadow: 0 0 0 1px color-mix(in srgb, var(--color-ally) 25%, transparent);
}

.duo-card-main {
  flex: 1 1 auto;
  display: flex;
  flex-direction: column;
  gap: 3px;
  min-width: 0;
}

.duo-card-top {
  display: flex;
  flex-wrap: wrap;
  gap: 4px;
}

.duo-card-body {
  display: flex;
  flex-direction: column;
  gap: 2px;
  min-width: 0;
}

.duo-card-names {
  font-size: var(--text-sm);
  font-weight: 600;
  color: var(--text-primary);
  display: -webkit-box;
  -webkit-line-clamp: 2;
  -webkit-box-orient: vertical;
  overflow: hidden;
  min-width: 0;
}

.duo-name-chip {
  background: transparent;
  border: 0;
  padding: 0;
  margin: 0;
  color: inherit;
  font: inherit;
  cursor: pointer;
}

.duo-name-chip:hover,
.duo-name-chip:focus-visible {
  color: var(--color-ally);
  text-decoration: underline dotted;
  outline: none;
}

.duo-name-self {
  color: var(--text-secondary);
}

.duo-name-sep {
  color: var(--text-muted);
  font-weight: 400;
  padding: 0 3px;
}

.duo-card-metric-row {
  display: flex;
  align-items: baseline;
  gap: 4px;
  flex-wrap: wrap;
  font-variant-numeric: tabular-nums;
}

.duo-card-metric {
  color: var(--text-secondary);
}

.duo-card-metric-primary {
  font-weight: 700;
  font-size: var(--text-sm);
}

.tone-text-win {
  color: var(--color-win);
}

.tone-text-loss {
  color: var(--color-loss);
}

.tone-text-neutral {
  color: var(--text-primary);
}

.duo-card-metric-sep {
  color: var(--border-strong);
}

.duo-card-submetric-row {
  color: var(--text-muted);
  font-size: var(--text-xs);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.duo-card-rank {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  flex: 0 0 20px;
  width: 20px;
  height: 20px;
  border-radius: 999px;
  background: var(--surface-subtle);
  color: var(--text-secondary);
  font-size: var(--text-xs);
  font-weight: 600;
  margin-top: 1px;
}

.duo-card-compact {
  padding: 5px 8px;
  flex-direction: column;
}

.duo-card-compact .duo-card-trigger {
  position: absolute;
  inset: 0;
  background: transparent;
  border: 0;
  cursor: pointer;
  padding: 0;
  z-index: 1;
}

.duo-card-inline {
  flex-direction: row;
  align-items: center;
  flex-wrap: wrap;
  padding: 4px 8px;
  gap: 4px;
}

.duo-card-inline .duo-card-body {
  flex: 1 1 0;
  flex-direction: row;
  align-items: baseline;
  gap: 6px;
}

.duo-card-inline .duo-card-submetric-row {
  display: none;
}

.duo-card-full {
  padding: 8px 10px;
  flex-direction: row;
  align-items: flex-start;
}

.duo-card-evidence {
  width: 100%;
  margin-top: 6px;
  padding-top: 6px;
  border-top: 1px dashed var(--border-subtle);
}

.duo-card-evidence-inner {
  font-size: var(--text-xs);
  line-height: 1.5;
  color: var(--text-secondary);
}

.evidence-title,
.evidence-names {
  font-weight: 600;
  color: var(--text-primary);
}

.evidence-list,
.evidence-item,
.evidence-note {
  color: var(--text-muted);
  margin-top: 2px;
}

.duo-card-trigger {
  display: none;
}

.sr-only {
  position: absolute;
  width: 1px;
  height: 1px;
  padding: 0;
  margin: -1px;
  overflow: hidden;
  clip: rect(0, 0, 0, 0);
  white-space: nowrap;
  border: 0;
}
</style>
