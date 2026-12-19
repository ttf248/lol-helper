<script setup lang="ts">
import { computed } from "vue";
import { NTag, NPopover } from "naive-ui";
import { SummonerDetailInfo } from "@/queryMatch/utils/MatchDetail";
import { getspellImgUrl } from "@/lcu/utils";
import MatchSumDetails from "@/queryMatch/common/matchSumDetails.vue";
import { getIconImg } from "@/queryMatch/utils/tools";
import type { PartyGroupAnalysis } from "@/recentMatch/utils/queryTypes";
import { partyGroupStableKey } from "@/recentMatch/utils/partyDisplay";

const { summonerList, summonerId, isOne, showMode, partyGroups, allowNavigation } = defineProps<{
  summonerList: SummonerDetailInfo[];
  summonerId: number;
  isOne: boolean;
  showMode: string;
  allowNavigation?: boolean;
  partyGroups?: PartyGroupAnalysis[];
}>();

const emits = defineEmits(["openDrawer", "navigate"]);

const showSumDetails = (summonerId: number, puuid: string) => {
  emits("openDrawer", summonerId, puuid);
};

const getMetricRaw = (summoner: SummonerDetailInfo, key: string): number =>
  Number((summoner as unknown as Record<string, unknown>)[key] ?? 0);

const formatCompactMetric = (value: number): string => {
  if (!Number.isFinite(value)) return "--";
  if (value >= 100_000) return `${Math.round(value / 1000)}K`;
  if (value >= 10_000) return `${(value / 1000).toFixed(1)}K`;
  return value.toLocaleString("zh-CN");
};

const getMetricWidth = (summoner: SummonerDetailInfo, key: string) =>
  (summoner.showDataDict as unknown as Record<string, string>)[key] ?? "0%";

const PARTY_PALETTE = [
  "var(--party-1)",
  "var(--party-2)",
  "var(--party-3)",
  "var(--party-4)",
  "var(--party-5)",
  "var(--party-6)",
];

const hashStableKey = (key: string): number => {
  let hash = 5381;
  for (let i = 0; i < key.length; i += 1) {
    hash = ((hash << 5) + hash + key.charCodeAt(i)) | 0;
  }
  return Math.abs(hash);
};

interface PartyMeta {
  group: PartyGroupAnalysis;
  ordinal: number;
  color: string;
}

const partyMetaByPuuid = computed<Map<string, PartyMeta>>(() => {
  const map = new Map<string, PartyMeta>();
  if (!partyGroups || partyGroups.length === 0) return map;
  partyGroups.forEach((group, index) => {
    const ordinal = index + 1;
    const stableKey = partyGroupStableKey(group);
    const color = PARTY_PALETTE[hashStableKey(stableKey) % PARTY_PALETTE.length];
    for (const member of group.members) {
      if (!member.puuid || map.has(member.puuid)) continue;
      map.set(member.puuid, { group, ordinal, color });
    }
  });
  return map;
});

const partyMetaFor = (puuid: string): PartyMeta | null =>
  partyMetaByPuuid.value.get(puuid) ?? null;
</script>

<template>
  <div class="match-details-column">
    <strong
      v-if="summonerList.length"
      class="team-column-heading"
      :style="{ color: isOne ? 'var(--color-ally)' : 'var(--color-enemy)' }"
    >
      {{ summonerList[0].teamType === 100 ? "蓝方" : "红方" }} ·
      {{ summonerList[0].isWin ? "胜利" : "失败" }} | 总击杀
      {{ summonerList.reduce((n, p) => n + p.kills, 0) }} | 总经济
      {{ (summonerList.reduce((n, p) => n + p.goldEarned, 0) / 1000).toFixed(1) }}K
    </strong>

    <div class="party-rows-stack">
      <div
        v-for="summoner in summonerList"
        :key="summoner.puuid || summoner.accountId"
        class="party-row"
        :class="{ 'party-row--grouped': !!partyMetaFor(summoner.puuid) }"
        :style="
          partyMetaFor(summoner.puuid)
            ? { '--party-color': partyMetaFor(summoner.puuid)!.color }
            : undefined
        "
      >
        <div class="party-row-head">
          <match-sum-details
            class="party-row-main"
            @click="showSumDetails(summoner.accountId, summoner.puuid)"
            :summoner="summoner"
            :summoner-id="summonerId"
            :is-one="isOne"
            :party-group="partyMetaFor(summoner.puuid)?.group ?? null"
            :self-puuid="summoner.puuid"
            :party-color="partyMetaFor(summoner.puuid)?.color"
            :party-ordinal="partyMetaFor(summoner.puuid)?.ordinal"
          />
          <button
            v-if="allowNavigation"
            type="button"
            class="query-player"
            title="查询该玩家战绩"
            @click.stop="emits('navigate', { puuid: summoner.puuid, summonerId: summoner.accountId })"
          >
            ↗
          </button>
        </div>

        <div class="progressDivP">
          <n-tag
            class="metric-value-tag"
            size="small"
            :bordered="false"
            :title="getMetricRaw(summoner, showMode).toLocaleString('zh-CN')"
          >
            {{ formatCompactMetric(getMetricRaw(summoner, showMode)) }}
          </n-tag>
          <div class="metric-right">
            <div class="matchIconImgDiv">
              <img class="itemClassSecond" :src="getspellImgUrl(summoner.spell1Id)" alt="" />
              <img class="itemClassSecond" :src="getspellImgUrl(summoner.spell2Id)" alt="" />
              <n-popover
                v-for="(icon, idx) in getIconImg(summoner.iconList, summoner.isMvp, summoner.isWin)"
                :key="`${idx}-${icon[0]}`"
                :show-arrow="false"
                style="padding: 2px 6px; font-size: 12px"
                trigger="hover"
              >
                <template #trigger>
                  <img class="matchIconImg" :src="icon[1]" :alt="icon[0]" />
                </template>
                <span>{{ icon[0] }}</span>
              </n-popover>
            </div>
            <div class="progress-track">
              <p
                :style="{ width: getMetricWidth(summoner, showMode) }"
                :key="showMode"
                :class="
                  isOne
                    ? 'scale-in-hor-left champAvatarColorBlue progressP'
                    : 'scale-in-hor-left champAvatarColorRed progressP'
                "
              />
            </div>
          </div>
        </div>
      </div>
    </div>
  </div>
</template>

<style scoped>
.match-details-column {
  display: flex;
  flex: 1 1 0;
  flex-direction: column;
  min-width: 0;
  gap: 8px;
}

.team-column-heading {
  font-size: var(--text-sm);
  font-weight: 600;
  font-variant-numeric: tabular-nums;
  padding: 2px 0;
}

.party-rows-stack {
  display: flex;
  flex: 1 1 auto;
  flex-direction: column;
  justify-content: space-between;
  gap: 8px;
}

.party-row {
  display: flex;
  flex-direction: column;
  gap: 5px;
  padding: 7px 8px 7px 10px;
  border-left: 3px solid transparent;
  border-radius: var(--radius-sm);
  background: var(--surface-subtle);
  transition: background-color 120ms ease-out;
}

.party-row:hover {
  background: var(--surface-hover);
}

.party-row--grouped {
  border-left-color: var(--party-color);
  background-color: color-mix(in srgb, var(--party-color) 8%, var(--surface-card));
}

.party-row-head {
  display: flex;
  align-items: center;
  gap: 4px;
  min-width: 0;
}

.party-row-main {
  flex: 1 1 auto;
  min-width: 0;
}

.query-player {
  flex: 0 0 22px;
  height: 22px;
  border: 1px solid transparent;
  border-radius: var(--radius-xs);
  background: transparent;
  color: var(--color-ally);
  font-size: var(--text-sm);
  line-height: 1;
  cursor: pointer;
  opacity: 0.35;
  transition: opacity 120ms ease-out, background-color 120ms ease-out;
}

.party-row:hover .query-player,
.query-player:focus-visible {
  opacity: 1;
  background: var(--surface-card);
  border-color: var(--border-subtle);
}

.progressDivP {
  width: 100%;
  display: flex;
  align-items: flex-end;
  gap: 8px;
}

.metric-value-tag {
  flex: 0 0 56px;
  height: 22px;
  justify-content: center;
  font-size: var(--text-xs);
  font-variant-numeric: tabular-nums;
  color: var(--text-secondary);
}

.metric-right {
  flex: 1 1 auto;
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 4px;
}

.matchIconImgDiv {
  display: flex;
  align-items: center;
  gap: 4px;
  flex-wrap: nowrap;
  overflow: hidden;
}

.matchIconImg {
  height: 13px;
  flex: 0 0 auto;
}

.itemClassSecond {
  width: 15px;
  height: 15px;
  border-radius: 3px;
  flex: 0 0 auto;
}

.progress-track {
  width: 100%;
  height: 5px;
  border-radius: 999px;
  background: var(--border-subtle);
  overflow: hidden;
}

.progressP {
  height: 100%;
  border-radius: 999px;
  margin: 0;
}
</style>
