<script setup lang="ts">
import { computed, ref } from "vue";
import { emitTo } from "@tauri-apps/api/event";
import { Window } from "@tauri-apps/api/window";
import { NButton } from "naive-ui";
import { queueProfile } from "@/utils/profileNavigation";
import { fourPlusOne } from "../utils/panel";
import MatchBoardPanel from "@/shared/components/matchBoard/MatchBoardPanel.vue";
import TeamHeaderBar from "@/shared/components/matchBoard/TeamHeaderBar.vue";
import PartyBadgeStrip from "@/shared/components/matchBoard/PartyBadgeStrip.vue";
import TeamPlayerRow from "@/shared/components/matchBoard/TeamPlayerRow.vue";
import PlayerScoutDrawer from "./PlayerScoutDrawer.vue";
import {
  computeTeamSummary, selectTeamHighlights, formStats,
  resolveVisiblePlayerChips,
} from "@/shared/domain/teamMetrics";
import {
  confidenceLabel,
  formatRate,
  partyGroupKindLabel,
  partyGroupTeammates,
  partyGroupTitle,
} from "@/shared/domain/party";
import { selectPrimaryPartyGroups } from "@/shared/domain/party/partyPresentation";
import {
  championName as championNameShared,
  historyStatusLabel as initialStatusLabel,
} from "@/shared/domain/display";
import type {
  ChampionRecentStats,
  PartyGroupAnalysis,
  RecentHistoryStatus,
  RecentMatchLoadingState,
  RecentSumInfo,
} from "@/shared/types/analysis";

const props = defineProps<{
  allyList: RecentSumInfo[];
  enemyList: RecentSumInfo[];
  analysisLoading: boolean;
  loadingState: RecentMatchLoadingState;
}>();

const emits = defineEmits<{
  showDetail: [gameId: number, summonerId: number, isFri: boolean, champId: number, puuid?: string];
}>();

const PARTY_COLORS = [
  "var(--party-1)",
  "var(--party-2)",
  "var(--party-3)",
  "var(--party-4)",
  "var(--party-5)",
  "var(--party-6)",
];

const selected = ref<{ puuid: string; isFri: boolean } | null>(null);

function deriveTeamData(sumList: RecentSumInfo[], isFri: boolean) {
  const summary = computeTeamSummary(sumList);
  const { best, risk } = selectTeamHighlights(sumList);

  const groupMap = new Map<string, PartyGroupAnalysis>();
  const currentTeam = new Set(sumList.map((p) => p.puuid));
  for (const player of sumList) {
    for (const group of player.recentAnalysis?.partyGroups || []) {
      if (!group.members.every((m) => currentTeam.has(m.puuid))) continue;
      const key = group.members.map((m) => m.puuid).sort().join("|");
      const prev = groupMap.get(key);
      if (!prev || group.games > prev.games) groupMap.set(key, group);
    }
  }
  const groups = selectPrimaryPartyGroups(Array.from(groupMap.values()));
  const sideLabel = isFri ? "友方" : "敌方";
  const partyEntries = groups.map((group, index) => ({
    group,
    ordinal: index + 1,
    color: PARTY_COLORS[index % PARTY_COLORS.length],
    title: partyGroupTitle(group, sideLabel, index + 1),
    kind: partyGroupKindLabel(group),
    key: group.members.map((m) => m.puuid).sort().join("|"),
  }));
  const partyByPuuid = new Map<string, (typeof partyEntries)[number]>();
  for (const entry of partyEntries) {
    for (const member of entry.group.members) partyByPuuid.set(member.puuid, entry);
  }
  const fourPlusOneKeys = new Set(
    partyEntries.filter((e) => fourPlusOne(e.group, sumList, groups)).map((e) => e.key),
  );

  const warningText =
    fourPlusOneKeys.size > 0
      ? `${sideLabel}含 4-黑 + 路人`
      : risk &&
          (risk.recentAnalysis?.actualGames || 0) >= 5 &&
          (risk.recentAnalysis?.winRate ?? 100) < 35
        ? `${risk.summonerName} 近 ${risk.recentAnalysis?.actualGames} 局胜率 ${formatRate(risk.recentAnalysis?.winRate)}`
        : null;

  return {
    summary,
    best,
    risk: risk && risk.puuid !== best?.puuid ? risk : null,
    warningText,
    groups,
    partyEntries,
    partyByPuuid,
    fourPlusOneKeys,
  };
}

const allyData = computed(() => deriveTeamData(props.allyList, true));
const enemyData = computed(() => deriveTeamData(props.enemyList, false));

const sides = computed(() => [
  { slot: "ally-body", name: "ally", ally: true, players: props.allyList, data: allyData.value },
  { slot: "enemy-body", name: "enemy", ally: false, players: props.enemyList, data: enemyData.value },
] as const);

const selectedPlayer = computed(() => {
  if (!selected.value) return null;
  const list = selected.value.isFri ? props.allyList : props.enemyList;
  return list.find((p) => p.puuid === selected.value!.puuid) || null;
});

const selectedParty = computed(() => {
  if (!selected.value) return undefined;
  const data = selected.value.isFri ? allyData.value : enemyData.value;
  return data.partyByPuuid.get(selected.value.puuid);
});

const openAnalysis = (puuid: string, isFri: boolean) => {
  if (selected.value?.puuid === puuid && selected.value.isFri === isFri) {
    selected.value = null;
  } else {
    selected.value = { puuid, isFri };
  }
};

const chipsFor = (player: RecentSumInfo, isFri: boolean) => {
  const party = (isFri ? allyData.value : enemyData.value).partyByPuuid.get(player.puuid);
  return resolveVisiblePlayerChips(
    player,
    party
      ? {
          groupKey: party.key,
          title: ["①","②","③","④","⑤","⑥"][party.ordinal - 1] ?? String(party.ordinal),
          detail: `${party.title} · ${partyGroupTeammates(party.group, player.puuid)}`,
        }
      : null,
    {
      suppressCacheFallback: true,
      statusLabel: (kind, title) =>
        initialStatusLabel(kind as RecentHistoryStatus["kind"], title ?? ""),
    },
  );
};

const heroSummary = (champ: ChampionRecentStats) =>
  `${champ.games}场 · ${formatRate(champ.winRate)}`;

async function openProfile(player: RecentSumInfo) {
  const target = queueProfile({
    puuid: player.puuid,
    summonerId: player.summonerId,
    summonerName: player.summonerName,
  });
  const main = await Window.getByLabel("mainWindow");
  if (main) {
    await main.show();
    await emitTo("mainWindow", "navigate_summoner", target);
  } else {
    await emitTo("background", "open_main_window");
  }
}
</script>

<template>
  <MatchBoardPanel variant="scouting" class="scouting-board">
    <template #ally-header>
      <TeamHeaderBar
        side="ally"
        title="友方历史摘要"
        :win-rate="allyData.summary.weightedWinRate"
        :total-games="allyData.summary.totalGames"
        :status-text="analysisLoading ? '补齐中' : `${allyData.summary.analyzedPlayers}/${allyData.summary.totalPlayers}人`"
        :status-type="analysisLoading ? 'warning' : allyData.summary.analyzedPlayers ? 'success' : 'default'"
        :best-label="allyData.best ? `优势 ${allyData.best.summonerName} · ${formatRate(allyData.best.recentAnalysis?.winRate)}` : null"
        :risk-label="allyData.risk ? `风险 ${allyData.risk.summonerName} · ${formatRate(allyData.risk.recentAnalysis?.winRate)}` : null"
        :warning-text="allyData.warningText"
      />
    </template>

    <template #enemy-header>
      <TeamHeaderBar
        side="enemy"
        title="敌方历史摘要"
        :win-rate="enemyData.summary.weightedWinRate"
        :total-games="enemyData.summary.totalGames"
        :status-text="analysisLoading ? '补齐中' : `${enemyData.summary.analyzedPlayers}/${enemyData.summary.totalPlayers}人`"
        :status-type="analysisLoading ? 'warning' : enemyData.summary.analyzedPlayers ? 'success' : 'default'"
        :best-label="enemyData.best ? `优势 ${enemyData.best.summonerName} · ${formatRate(enemyData.best.recentAnalysis?.winRate)}` : null"
        :risk-label="enemyData.risk ? `风险 ${enemyData.risk.summonerName} · ${formatRate(enemyData.risk.recentAnalysis?.winRate)}` : null"
        :warning-text="enemyData.warningText"
      />
    </template>

    <template #ally-party>
      <PartyBadgeStrip
        side-label="友方"
        :groups="allyData.groups"
        :four-plus-one-keys="allyData.fourPlusOneKeys"
        @member-click="openAnalysis($event, true)"
      />
    </template>

    <template #enemy-party>
      <PartyBadgeStrip
        side-label="敌方"
        :groups="enemyData.groups"
        :four-plus-one-keys="enemyData.fourPlusOneKeys"
        @member-click="openAnalysis($event, false)"
      />
    </template>

    <template v-for="side in sides" :key="side.slot" #[side.slot]>
      <TeamPlayerRow
        v-for="player in side.players"
        :key="player.puuid"
        class="team-player"
        @click="openAnalysis(player.puuid, side.ally)"
        :side="side.name"
        :avatar-url="player.championUrl"
        :name="player.summonerName"
        :subtitle="
          player.recentAnalysis?.currentChampion
            ? `${championNameShared(player.champId)} · ${heroSummary(player.recentAnalysis.currentChampion)}`
            : championNameShared(player.champId)
        "
        :party-color="side.data.partyByPuuid.get(player.puuid)?.color"
        @avatar-click="emits('showDetail', 0, 0, side.ally, player.champId)"
      >
        <template #badges>
          <span
            v-for="chip in chipsFor(player, side.ally).slice(0, 2)"
            :key="chip.key"
            class="signal-chip"
            :class="`signal-chip--${chip.tone}`"
            :title="chip.detail"
          >
            {{ chip.label }}
          </span>
        </template>

        <template #metrics>
          <div v-if="player.recentAnalysis && player.recentAnalysis.actualGames > 0" class="scout-kpi">
            <strong
              class="scout-rate"
              :class="(player.recentAnalysis.winRate ?? 0) >= 50 ? 'rate-win' : 'rate-loss'"
            >
              {{ formatRate(player.recentAnalysis.winRate) }}
            </strong>
            <span class="scout-sub" :title="confidenceLabel(player.recentAnalysis.confidence)">
              {{ player.recentAnalysis.wins }}/{{ player.recentAnalysis.actualGames }} 胜
            </span>
          </div>
          <div v-else class="scout-empty">
            {{ loadingState.stage === "history" || analysisLoading ? "分析中…" : "暂无样本" }}
          </div>

          <div v-if="player.matchList.length" class="form" title="最近最多20场总击杀与助攻之和除以总死亡数，零死亡按1计算">
            <span>KDA {{ formStats(player.matchList).kda }}</span>
            <span>{{ formStats(player.matchList).streak }}</span>
          </div>
          <div v-if="player.matchList.length" class="mini-history" aria-label="最近战绩，从新到旧">
            <button
              v-for="match in player.matchList.slice(0, 10)"
              :key="match.gameId"
              type="button"
              class="mini-match"
              :class="match.isWin ? 'mini-match--win' : 'mini-match--loss'"
              :title="`${match.isWin ? '胜' : '负'} ${match.kills}-${match.deaths}-${match.assists}`"
              @click.stop="emits('showDetail', match.gameId, player.summonerId, side.ally, 0, player.puuid)"
            >
              {{ match.isWin ? "胜" : "负" }}
            </button>
          </div>
        </template>

        <template #trailing>
          <n-button
            size="tiny"
            secondary
            class="player-expand-button"
            @click.stop="openAnalysis(player.puuid, side.ally)"
          >
            {{ selected?.puuid === player.puuid && selected.isFri === side.ally ? "收起" : `展开${player.matchList.length > 5 ? `(${player.matchList.length})` : ""}` }}
          </n-button>
        </template>
      </TeamPlayerRow>
    </template>

  </MatchBoardPanel>

  <PlayerScoutDrawer
    :show="!!selected"
    :player="selectedPlayer"
    :is-fri="selected?.isFri ?? true"
    :analysis-loading="analysisLoading"
    :party-group="selectedParty"
    @update:show="(v) => { if (!v) selected = null; }"
    @show-detail="(gameId, summonerId, isFri, champId, puuid) => emits('showDetail', gameId, summonerId, isFri, champId, puuid)"
    @open-profile="openProfile"
  />
</template>

<style scoped>
.scouting-board {
  height: 100%;
  min-height: 0;
  padding: 2px 0;
}

.signal-chip {
  flex: 0 0 auto;
  padding: 1px 6px;
  border-radius: 999px;
  font-size: var(--text-xs);
  line-height: 15px;
  white-space: nowrap;
}

.signal-chip--party {
  color: var(--color-party);
  background: var(--color-party-soft);
}

.signal-chip--danger {
  color: var(--color-loss);
  background: var(--color-loss-soft);
}

.signal-chip--warn {
  color: var(--color-accent);
  background: var(--color-accent-soft);
}

.signal-chip--info {
  color: var(--text-secondary);
  background: var(--color-neutral-soft);
}

.scout-kpi {
  display: flex;
  flex-direction: column;
  align-items: flex-end;
  min-width: 78px;
  font-variant-numeric: tabular-nums;
}

.scout-rate {
  font-size: var(--text-md);
  line-height: 18px;
  font-weight: 700;
}

.rate-win {
  color: var(--color-win);
}

.rate-loss {
  color: var(--color-loss);
}

.scout-sub,
.scout-empty {
  font-size: var(--text-xs);
  color: var(--text-muted);
  white-space: nowrap;
}

.mini-history {
  display: inline-flex;
  align-items: center;
  gap: 3px;
}

.team-player { cursor: pointer; }
.team-player :deep(.row-metrics) { flex-shrink: 0; }
.form { display: grid; width: 64px; font-size: 12px; font-variant-numeric: tabular-nums; }
.form span + span { color: var(--text-muted); }
.mini-history { display: grid; grid-template-columns: repeat(5, 19px); width: 107px; }
.mini-match {
  width: 19px; height: 19px; border: 0; padding: 0; cursor: pointer;
  border-radius: 4px; background: var(--color-win-soft);
  color: var(--color-win); font-size: 11px; font-weight: 600;
}
.mini-match--loss { background: var(--color-loss-soft); color: var(--color-loss); }
.mini-match:hover { outline: 1px solid currentColor; }
@media (min-height: 740px) and (min-width: 1180px) {
  .team-player :deep(.row-name), .scout-rate { font-size: 16px; }
  .team-player :deep(.row-subtitle), .scout-sub { font-size: 13px; }
  .team-player :deep(.row-identity) { gap: 6px; }
}
@media (min-width: 1400px) {
  .mini-history { grid-template-columns: repeat(10, 19px); width: 217px; }
}
@media (min-width: 900px) and (max-width: 1179px) {
  .form { display: none; }
  .mini-history { grid-template-columns: repeat(5, 16px); width: 92px; }
  .mini-match { width: 16px; height: 17px; font-size: 10px; }
  .scout-kpi { min-width: 64px; }
}
@media (max-width: 560px) { .mini-history, .form { display: none; } }
</style>
