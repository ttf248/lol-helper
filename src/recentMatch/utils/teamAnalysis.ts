import { PartyMember, PlayerModerationInfo, PlayerRecentAnalysis, RecentNetworkAnalysis, RecentNetworkEdge, RecentNetworkNode, RecentSumInfo } from "@/recentMatch/utils/queryTypes";
import { PARTY_RECENT_MATCH_COUNT, emptyModeration, type NormalizedHistoryGame, type PlayerHistorySnapshot } from "./analysisHistory";
import { buildHistoryEvidence } from "@/recentMatch/utils/historyEvidence";
import { findPlayerParticipant } from "@/recentMatch/utils/participantLookup";
import { applyPartyGroupOverlay, buildCurrentMatchGame, buildCurrentTeamPartyGroups, buildOpponentStats, buildPartyGroupsStructure, buildPlayerAnalysis, isCurrentMatchGame } from "./playerAndPartyStats";
import { historyGameQuality } from "@/recentMatch/utils/historyData";

export const buildNetworkAnalysis = (
  friendList: RecentSumInfo[],
  enemyList: RecentSumInfo[],
  snapshots: Map<string, PlayerHistorySnapshot>,
): RecentNetworkAnalysis => {
  const teams = [
    { list: friendList, team: "friend" as const },
    { list: enemyList, team: "enemy" as const },
  ];
  const nodes: RecentNetworkNode[] = teams.flatMap(({ list, team }) =>
    list.map((player, teamIndex) => ({
      puuid: player.puuid,
      summonerId: player.summonerId,
      summonerName: player.summonerName,
      team,
      teamIndex,
    })),
  );
  const players = [...friendList, ...enemyList];
  const edges: RecentNetworkEdge[] = [];
  const evidence = buildHistoryEvidence(snapshots);

  for (let leftIndex = 0; leftIndex < players.length; leftIndex++) {
    for (let rightIndex = leftIndex + 1; rightIndex < players.length; rightIndex++) {
      const left = players[leftIndex];
      const right = players[rightIndex];
      let sameTeamGames = 0;
      let opposedGames = 0;
      let sourceWins = 0;
      let sameTeamWins = 0;
      let targetWins = 0;
      for (const game of evidence.values()) {
        const source = game ? findPlayerParticipant(game, left) : undefined;
        const target = game ? findPlayerParticipant(game, right) : undefined;
        if (!source || !target) continue;
        if (source === target || source.teamId <= 0 || target.teamId <= 0) continue;
        if (source.teamId === target.teamId) {
          sameTeamGames += 1;
          if (source.win) sameTeamWins++;
        } else {
          opposedGames += 1;
        }
        sourceWins += source.win ? 1 : 0;
        targetWins += target.win ? 1 : 0;
      }
      const sharedGames = sameTeamGames + opposedGames;
      if (sharedGames === 0) continue;
      edges.push({
        source: left.puuid,
        target: right.puuid,
        sharedGames,
        sameTeamGames,
        opposedGames,
        sourceWins,
        sameTeamWins,
        targetWins,
      });
    }
  }

  const availableGames = evidence.size;
  return { nodes, edges, availableGames };
};

const getTeamPartyCoverage = (
  team: RecentSumInfo[],
  snapshots: Map<string, PlayerHistorySnapshot>,
  currentGame: NormalizedHistoryGame | null,
  localTeamEvidence?: Map<number, NormalizedHistoryGame>,
): NonNullable<PlayerRecentAnalysis["partyCoverage"]> => {
  const evidence = localTeamEvidence || buildHistoryEvidence(snapshots);
  const ready = team.length > 0 && team.every((player) => {
    const snapshot = snapshots.get(player.puuid);
    if (!snapshot?.recentHistoryVerified) return false;
    const window = Array.from(snapshot.games.values())
      .filter((game) => !currentGame || !isCurrentMatchGame(game, currentGame))
      .sort((a, b) => b.gameCreation - a.gameCreation || b.gameId - a.gameId)
      .slice(0, PARTY_RECENT_MATCH_COUNT - 1);
    return window.length === PARTY_RECENT_MATCH_COUNT - 1 && window.every((game) =>
      historyGameQuality(evidence.get(game.gameId) || game) === "complete",
    );
  });
  return {
    status: ready ? "ready" : "insufficient",
    message: ready
      ? "已核验当前模式各成员最近4场；历史统计限于已加载记录"
      : "近期窗口未刷新、场数不足或参与者缺失；暂无法排除组队关系",
  };
};

// 同一不可变快照的举报刷新只叠加附加信息；时间分桶避免跨分钟复用衰减分数。
export let teamAnalysisCache = new WeakMap<Map<string, PlayerHistorySnapshot>, {
  key: string; analyses: Map<string, PlayerRecentAnalysis>;
}>();

const overlayModeration = (
  analysis: PlayerRecentAnalysis, puuid: string, moderation: Map<string, PlayerModerationInfo>,
): PlayerRecentAnalysis => {
  const member = (value: PartyMember): PartyMember => ({ ...value, moderation: moderation.get(value.puuid) || emptyModeration() });
  return { ...analysis, moderation: moderation.get(puuid) || emptyModeration(),
    partyGroups: analysis.partyGroups.map(group => {
      const members = group.members.map(member);
      return { ...group, members,
        moderationAvailable: members.every(m => m.moderation?.available),
        blacklistedMembers: members.filter(m => m.moderation?.marked),
        reportedMembers: members.filter(m => (m.moderation?.reportCount || 0) > 0),
      };
    }),
    opponents: analysis.opponents.map(opponent => ({ ...opponent, opponent: member(opponent.opponent) })),
  };
};

export const applyTeamAnalysis = (
  friendList: RecentSumInfo[],
  enemyList: RecentSumInfo[],
  snapshotMap: Map<string, PlayerHistorySnapshot>,
  moderationMap: Map<string, PlayerModerationInfo>,
  queueId: number,
  currentGameId = 0,
  teamEvidence?: readonly [Map<number, NormalizedHistoryGame>, Map<number, NormalizedHistoryGame>],
) => {
  const now = Date.now();
  const key = JSON.stringify([queueId, currentGameId, Math.floor(now / 60_000),
    [friendList, enemyList].map(team => team.map(p => [p.puuid, p.summonerId, p.summonerName, p.champId]))]);
  const cached = teamAnalysisCache.get(snapshotMap);
  if (cached?.key === key) {
    for (const player of [...friendList, ...enemyList]) {
      const analysis = cached.analyses.get(player.puuid);
      if (analysis) player.recentAnalysis = overlayModeration(analysis, player.puuid, moderationMap);
    }
    return;
  }
  const analyses = new Map<string, PlayerRecentAnalysis>();
  const currentGame = buildCurrentMatchGame(
    friendList,
    enemyList,
    queueId,
    currentGameId,
  );
  for (const [team, opposingTeam, localEvidence] of [
    [friendList, enemyList, teamEvidence?.[0]],
    [enemyList, friendList, teamEvidence?.[1]],
  ] as const) {
    const partyCoverage = getTeamPartyCoverage(team, snapshotMap, currentGame, localEvidence);
    // 近期候选和历史关系独立保留，覆盖不足时明确标注，不能据此否定组队。
    const groups = currentGame
      ? buildCurrentTeamPartyGroups(
          team,
          snapshotMap,
          currentGame,
          moderationMap,
          localEvidence,
        )
      : buildPartyGroupsStructure(team, snapshotMap).map((structure) =>
          applyPartyGroupOverlay(structure, moderationMap, now),
        );
    for (const player of team) {
      const snapshot = snapshotMap.get(player.puuid);
      if (!snapshot) continue;
      player.recentAnalysis = buildPlayerAnalysis(
        player,
        snapshot,
        groups.filter((group) =>
          group.members.some((member) => member.puuid === player.puuid),
        ),
        buildOpponentStats(player, opposingTeam, snapshotMap, moderationMap),
        moderationMap.get(player.puuid) || emptyModeration(),
      );
      player.recentAnalysis.partyCoverage = partyCoverage;
      analyses.set(player.puuid, player.recentAnalysis);
    }
  }
  teamAnalysisCache.set(snapshotMap, { key, analyses });
};

export function clearTeamAnalysis() {
  teamAnalysisCache = new WeakMap();
}
