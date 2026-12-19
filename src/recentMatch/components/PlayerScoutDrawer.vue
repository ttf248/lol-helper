<script setup lang="ts">
import { NButton, NDrawer, NDrawerContent, NTag } from "naive-ui";
import type {
  ChampionRecentStats,
  OpponentMatchupStats,
  PartyGroupAnalysis,
  PositionRecentStats,
  RecentSumInfo,
} from "@/shared/types/analysis";
import {
  confidenceLabel,
  formatRate,
  evidenceLabel,
  partyGroupTeammates,
  partyGroupTitle,
} from "@/shared/domain/party";
import {
  championName as championNameShared,
  historySourceLabel as sharedHistorySourceLabel,
  sourceEndpointSummary,
  sourceEndpointTitle,
} from "@/shared/domain/display";
import { positionLabel as positionLabelShared } from "@/lcu/utils";

defineProps<{
  show: boolean;
  player: RecentSumInfo | null;
  isFri: boolean;
  analysisLoading: boolean;
  partyGroup?: { group: PartyGroupAnalysis; ordinal: number; title: string; kind: string };
}>();

const emit = defineEmits<{
  "update:show": [value: boolean];
  showDetail: [gameId: number, summonerId: number, isFri: boolean, champId: number, puuid?: string];
  openProfile: [player: RecentSumInfo];
}>();

const championComparison = (player: RecentSumInfo) => {
  const a = player.recentAnalysis, champ = a?.currentChampion;
  if (!champ || champ.games < 5 || a?.winRate == null || champ.winRate == null) return "当前英雄样本不足 5 场";
  const gap = champ.winRate - a.winRate;
  return "当前英雄比个人整体" + (gap >= 0 ? "高 " : "低 ") + Math.abs(gap).toFixed(1) + " 个百分点";
};
const getChampionName = (championId: number) => championNameShared(championId);
const positionLabel = (position: string) =>
  position === "UNKNOWN" ? "未知位置" : positionLabelShared(position);
const opponentSummary = (opponent: OpponentMatchupStats) =>
  `${opponent.games}场 · 我${opponent.wins}胜 / 对手${opponent.opponentWins}胜 · ${formatRate(opponent.winRate)}`;
const positionSummary = (position: PositionRecentStats) =>
  `${position.games}场 · ${formatRate(position.winRate)}`;
const positionHeroSummary = (position: PositionRecentStats) =>
  position.champions
    .slice(0, 4)
    .map((c: ChampionRecentStats) => `${getChampionName(c.championId)} ${formatRate(c.winRate)}`)
    .join(" · ");
const historySourceLabel = (source: string) => sharedHistorySourceLabel(source);
</script>

<template>
  <n-drawer
    :show="show && !!player"
    :placement="isFri ? 'right' : 'left'"
    :width="560"
    :auto-focus="false"
    @update:show="emit('update:show', $event)"
  >
    <n-drawer-content
      v-if="player"
      closable
      :title="`${player.summonerName} · 近期 ${player.recentAnalysis?.actualGames || 0} 场分析`"
      body-content-style="padding: 12px 14px;"
    >
      <div class="scout-drawer-body">
        <section class="drawer-section">
          <div class="section-head">
            <strong>完整历史记录（最近 20 场）</strong>
            <n-button size="tiny" secondary type="info" @click="emit('openProfile', player)">
              在主窗口查看完整档案
            </n-button>
          </div>
          <div class="history-grid">
            <button
              v-for="match in player.matchList.slice(0, 20)"
              :key="match.gameId"
              type="button"
              class="history-grid-btn"
              :class="match.isWin ? 'history-grid-btn--win' : 'history-grid-btn--loss'"
              @click="emit('showDetail', match.gameId, player.summonerId, isFri, 0, player.puuid)"
            >
              <img :src="match.champImg" width="22" height="22" alt="" />
              <span class="history-result">{{ match.isWin ? "胜" : "负" }}</span>
              <span class="history-kda">{{ match.kills }}/{{ match.deaths }}/{{ match.assists }}</span>
            </button>
          </div>
        </section>

        <template v-if="player.recentAnalysis">
          <div class="kpi-row">
            <div class="kpi-box">
              <span>样本</span>
              <strong>{{ player.recentAnalysis.actualGames }} 场</strong>
            </div>
            <div class="kpi-box">
              <span>胜场</span>
              <strong>{{ player.recentAnalysis.wins }}</strong>
            </div>
            <div class="kpi-box">
              <span>总体胜率</span>
              <strong>{{ formatRate(player.recentAnalysis.winRate) }}</strong>
            </div>
            <div class="kpi-box">
              <span>数据源</span>
              <strong
                class="kpi-truncate"
                :title="sourceEndpointTitle(player.recentAnalysis.sourceEndpoints) || player.recentAnalysis.source"
              >
                {{ historySourceLabel(player.recentAnalysis.source) }}
              </strong>
              <small v-if="player.recentAnalysis.sourceEndpoints?.length" class="kpi-truncate">
                {{ sourceEndpointSummary(player.recentAnalysis.sourceEndpoints) }}
              </small>
            </div>
          </div>

          <section v-if="partyGroup" class="party-info-box">
            <div class="party-info-head">
              <strong>{{ partyGroupTitle(partyGroup.group, isFri ? "友方" : "敌方", partyGroup.ordinal) }}</strong>
              <n-tag size="tiny" :bordered="false" :type="partyGroup.group.relationKind === 'recent' ? 'success' : 'default'">
                {{ evidenceLabel(partyGroup.group, player.recentAnalysis.partyCoverage?.status === 'ready') }}
              </n-tag>
            </div>
            <div class="evidence-grid">
              <span>近五局同队 {{ partyGroup.group.recentWindowGames ?? "—" }}</span>
              <span>连续同队 {{ partyGroup.group.consecutiveGames }} 场</span>
              <span>分属两队 {{ partyGroup.group.opposedGames }} 场</span>
              <span>历史同队 {{ partyGroup.group.historicalGames ?? partyGroup.group.games }} 场</span>
              <span>共同胜率 {{ formatRate(partyGroup.group.winRate) }}</span>
              <span>阵容完整 {{ partyGroup.group.evidenceCoverage.complete }}%</span>
              <span>强身份覆盖 {{ partyGroup.group.evidenceCoverage.identity }}%</span>
              <span>稳定度 {{ partyGroup.group.stabilityScore }}/100</span>
              <span>最近同队 {{ partyGroup.group.lastActiveDays == null ? "—" : partyGroup.group.lastActiveDays + " 天前" }}</span>
            </div>
            <div class="evidence-timeline" aria-label="最近共同对局">
              <button v-for="item in partyGroup.group.evidence.filter(e => !e.isCurrentMatch).slice(0, 8)"
                :key="item.gameId" :title="new Date(item.gameCreation).toLocaleString()"
                @click="emit('showDetail', item.gameId, player.summonerId, isFri, 0, player.puuid)">
                {{ new Date(item.gameCreation).toLocaleDateString('zh-CN', {month:'numeric', day:'numeric'}) }}
              </button>
            </div>
            <div class="party-info-members">
              同组成员：{{ partyGroupTeammates(partyGroup.group, player.puuid) }}
            </div>
          </section>

          <section class="drawer-section">
            <div class="section-title">个人置信度：{{ confidenceLabel(player.recentAnalysis.confidence) }}</div>
            <div class="muted-text">{{ player.recentAnalysis.confidence.reasons.join("；") }}</div>
          </section>

          <section class="drawer-section">
            <div class="section-title">英雄胜率</div>
            <div class="muted-text">{{ championComparison(player) }}</div>
            <div class="two-col-list">
              <div
                v-for="champion in player.recentAnalysis.champions"
                :key="champion.championId"
                class="stat-list-row"
              >
                <span class="truncate">{{ getChampionName(champion.championId) }}</span>
                <span class="stat-num">
                  {{ champion.games }}场 · {{ champion.wins }}胜 · {{ formatRate(champion.winRate) }}
                </span>
              </div>
            </div>
          </section>

          <div class="two-col-sections">
            <section class="drawer-section">
              <div class="section-title">按位置统计</div>
              <div
                v-for="position in player.recentAnalysis.positions"
                :key="position.position"
                class="stat-block-row"
              >
                <div class="stat-list-row">
                  <span>{{ positionLabel(position.position) }}</span>
                  <span class="stat-num">{{ positionSummary(position) }}</span>
                </div>
                <div v-if="position.champions.length" class="muted-text truncate">
                  {{ positionHeroSummary(position) }}
                </div>
              </div>
              <div v-if="!player.recentAnalysis.positions.length" class="muted-text">暂无位置数据</div>
            </section>

            <section class="drawer-section">
              <div class="section-title">历史交手</div>
              <div
                v-for="opponent in player.recentAnalysis.opponents.slice(0, 6)"
                :key="opponent.opponent.puuid"
                class="stat-list-row"
              >
                <span class="truncate">{{ opponent.opponent.summonerName }}</span>
                <span class="stat-num">{{ opponentSummary(opponent) }}</span>
              </div>
              <div v-if="!player.recentAnalysis.opponents.length" class="muted-text">暂无历史交手数据</div>
            </section>
          </div>

          <section v-if="player.recentAnalysis.teammateSynergy?.length" class="drawer-section">
            <div class="section-title">常见队友 · 至少同队两场</div>
            <div v-for="item in player.recentAnalysis.teammateSynergy" :key="item.teammate.puuid" class="stat-list-row">
              <span class="truncate">{{ item.teammate.summonerName }}</span>
              <span>{{ item.games }} 场 · {{ item.wins }} 胜 · {{ formatRate(item.winRate) }}</span>
            </div>
          </section>
          <div v-if="player.recentAnalysis.partyCoverage" class="muted-text">{{ player.recentAnalysis.partyCoverage.message }}</div>
          <section v-if="player.recentAnalysis.moderation.reportCount" class="drawer-section">
            <div class="section-title">黑名单 / 举报记录</div>
            <div class="muted-text">
              黑名单 {{ player.recentAnalysis.moderation.blacklistCount }} 条，
              其它记录 {{ player.recentAnalysis.moderation.positiveCount }} 条
            </div>
            <div
              v-for="record in player.recentAnalysis.moderation.records.slice(0, 3)"
              :key="`${record.updatedAt}-${record.tag}-${record.content}`"
              class="moderation-row"
            >
              <span :class="record.isShow ? 'text-loss' : 'text-win'">{{ record.tag }}</span>
              <span v-if="record.content"> · {{ record.content }}</span>
            </div>
          </section>
        </template>
        <div v-else class="muted-text empty-center">
          {{ analysisLoading ? "正在基于本地缓存计算团队分析…" : "当前无法取得完整历史数据。" }}
        </div>
      </div>
    </n-drawer-content>
  </n-drawer>
</template>

<style scoped>
.scout-drawer-body {
  display: flex;
  flex-direction: column;
  gap: 12px;
  font-size: var(--text-xs);
  color: var(--text-primary);
}

.drawer-section {
  display: flex;
  flex-direction: column;
  gap: 6px;
}

.section-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}

.section-title {
  font-size: var(--text-sm);
  font-weight: 600;
  color: var(--text-primary);
}

.history-grid {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 5px;
}

.history-grid-btn {
  display: flex;
  align-items: center;
  gap: 6px;
  padding: 4px 7px;
  border: 1px solid var(--border-subtle);
  border-left: 3px solid var(--color-win);
  border-radius: var(--radius-xs);
  background: var(--surface-subtle);
  color: var(--text-primary);
  font-size: var(--text-xs);
  font-variant-numeric: tabular-nums;
  cursor: pointer;
  transition: background-color 120ms ease-out;
}

.history-grid-btn--loss {
  border-left-color: var(--color-loss);
}

.history-grid-btn:hover {
  background: var(--surface-hover);
}

.history-grid-btn img {
  border-radius: 3px;
  flex: 0 0 auto;
}

.history-result {
  font-weight: 600;
}

.history-kda {
  margin-left: auto;
  color: var(--text-secondary);
}

.kpi-row {
  display: grid;
  grid-template-columns: repeat(4, minmax(0, 1fr));
  gap: 6px;
}

.kpi-box {
  display: flex;
  flex-direction: column;
  gap: 2px;
  padding: 7px 8px;
  border-radius: var(--radius-sm);
  background: var(--surface-subtle);
  min-width: 0;
}

.kpi-box span,
.kpi-box small {
  color: var(--text-muted);
  font-size: var(--text-xs);
}

.kpi-box strong {
  font-size: var(--text-sm);
  font-variant-numeric: tabular-nums;
}

.kpi-truncate {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.party-info-box {
  padding: 8px 10px;
  border-radius: var(--radius-sm);
  border: 1px solid color-mix(in srgb, var(--color-party) 26%, transparent);
  background: var(--color-party-soft);
}

.party-info-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 6px;
}

.party-info-members {
  margin-top: 4px;
  color: var(--text-secondary);
}

.two-col-list,
.two-col-sections {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 6px 12px;
}

.stat-list-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  padding: 3px 0;
  border-bottom: 1px solid var(--border-subtle);
  min-width: 0;
}

.stat-block-row {
  padding: 2px 0;
}

.stat-num {
  flex: 0 0 auto;
  color: var(--text-secondary);
  font-variant-numeric: tabular-nums;
}

.truncate {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  min-width: 0;
}

.muted-text {
  color: var(--text-muted);
}

.moderation-row {
  padding: 5px 8px;
  border-radius: var(--radius-xs);
  background: var(--surface-subtle);
}

.text-loss {
  color: var(--color-loss);
  font-weight: 600;
}

.text-win {
  color: var(--color-win);
  font-weight: 600;
}

.empty-center {
  text-align: center;
  padding: 24px 0;
}
.evidence-grid { display: grid; grid-template-columns: repeat(3,1fr); gap: 6px; margin-block: 8px; }
.evidence-timeline { display: flex; flex-wrap: wrap; gap: 6px; margin-bottom: 6px; }
.evidence-timeline button { color: var(--color-ally); padding: 2px 6px; background: var(--surface-card); border-radius: 4px; }
</style>
