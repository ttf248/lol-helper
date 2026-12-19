import { PartyMember, PlayerModerationInfo, PlayerRecentAnalysis, RecentNetworkAnalysis, RecentNetworkEdge, RecentNetworkNode, RecentSumInfo } from "@/shared/types/queryTypes";
import { PARTY_RECENT_MATCH_COUNT, emptyModeration, type NormalizedHistoryGame, type PlayerHistorySnapshot } from "@/shared/domain/history/analysisHistory";
import { buildHistoryEvidence, preferCompleteGame } from "@/shared/domain/party/historyEvidence";
import { findPlayerParticipant } from "@/shared/domain/history/participantLookup";
import { applyPartyGroupOverlay, buildCurrentMatchGame, buildCurrentTeamPartyGroups, buildRosterMatchups, buildPartyGroupsStructure, buildPlayerAnalysis, buildTeammateSynergy, isCurrentMatchGame } from "@/shared/domain/party/playerAndPartyStats";
import { historyGameQuality } from "@/shared/domain/history/historyData";

export const buildNetworkAnalysis = (
  friendList: RecentSumInfo[],
  enemyList: RecentSumInfo[],
  snapshots: Map<string, PlayerHistorySnapshot>,
  excludeGameId = 0,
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
  const evidence = buildHistoryEvidence(snapshots);
  const edgeMap = new Map<number, RecentNetworkEdge>();
  let availableGames = 0;

  // 单遍扫描每场证据，找出在场的 ≤10 名玩家后更新 ≤45 条边，避免 O(P² × G) 重复查表。
  for (const game of evidence.values()) {
    if (excludeGameId > 0 && game.gameId === excludeGameId) continue;
    availableGames++;
    const present: Array<{ index: number; puuid: string; teamId: number; win: boolean; participant: unknown }> = [];
    for (let i = 0; i < players.length; i++) {
      const participant = findPlayerParticipant(game, players[i]);
      if (!participant || participant.teamId <= 0) continue;
      present.push({ index: i, puuid: players[i].puuid, teamId: participant.teamId, win: participant.win, participant });
    }
    for (let a = 0; a < present.length; a++) {
      for (let b = a + 1; b < present.length; b++) {
        const left = present[a];
        const right = present[b];
        if (left.participant === right.participant) continue;
        const key = left.index * players.length + right.index;
        let edge = edgeMap.get(key);
        if (!edge) {
          edge = {
            source: left.puuid,
            target: right.puuid,
            sharedGames: 0,
            sameTeamGames: 0,
            opposedGames: 0,
            sourceWins: 0,
            sameTeamWins: 0,
            targetWins: 0,
          };
          edgeMap.set(key, edge);
        }
        edge.sharedGames += 1;
        if (left.teamId === right.teamId) {
          edge.sameTeamGames += 1;
          if (left.win) edge.sameTeamWins += 1;
        } else {
          edge.opposedGames += 1;
        }
        if (left.win) edge.sourceWins += 1;
        if (right.win) edge.targetWins += 1;
      }
    }
  }

  const edges = Array.from(edgeMap.values());
  return { nodes, edges, availableGames };
};

const getTeamPartyCoverage = (
  team: RecentSumInfo[],
  snapshots: Map<string, PlayerHistorySnapshot>,
  currentGame: NormalizedHistoryGame | null,
  localTeamEvidence?: Map<number, NormalizedHistoryGame>,
): NonNullable<PlayerRecentAnalysis["partyCoverage"]> => {
  const evidence = buildHistoryEvidence(snapshots);
  const ready = team.length > 0 && team.every((player) => {
    const snapshot = snapshots.get(player.puuid);
    if (!snapshot?.recentHistoryVerified) return false;
    const window = Array.from(snapshot.games.values())
      .filter((game) => !currentGame || !isCurrentMatchGame(game, currentGame))
      .sort((a, b) => b.gameCreation - a.gameCreation || b.gameId - a.gameId)
      .slice(0, PARTY_RECENT_MATCH_COUNT - 1);
    return window.length === PARTY_RECENT_MATCH_COUNT - 1 && window.every((game) => {
      const shared = preferCompleteGame(evidence.get(game.gameId), game);
      return historyGameQuality(preferCompleteGame(localTeamEvidence?.get(game.gameId), shared)) === "complete";
    });
  });
  return {
    status: ready ? "ready" : "insufficient",
    message: ready
      ? "已核验当前模式各成员最近4场；历史统计限于已加载记录"
      : "近期窗口未刷新、场数不足或参与者缺失；暂无法排除组队关系",
  };
};

// 同一不可变快照的举报刷新只叠加附加信息；从生成时起最多复用一分钟。
export let teamAnalysisCache = new WeakMap<Map<string, PlayerHistorySnapshot>, {
  evidence?: readonly [Map<number, NormalizedHistoryGame>, Map<number, NormalizedHistoryGame>];
  createdAt: number; key: string; analyses: Map<string, PlayerRecentAnalysis>;
}>();

export const overlayModeration = (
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
    teammateSynergy: analysis.teammateSynergy?.map(item => ({ ...item, teammate: member(item.teammate) })),
    opponents: analysis.opponents.map(opponent => ({ ...opponent, opponent: member(opponent.opponent) })),
  };
};

let synergyCache = new WeakMap<PlayerHistorySnapshot["games"], {
  identity: string;
  rows: ReturnType<typeof buildTeammateSynergy>;
}>();

function recentTeammates(player: RecentSumInfo, snapshot: PlayerHistorySnapshot, moderation: Map<string, PlayerModerationInfo>) {
  const identity = JSON.stringify([player.puuid, player.summonerId, player.summonerName]);
  let cached = synergyCache.get(snapshot.games);
  if (cached?.identity !== identity) {
    cached = { identity, rows: buildTeammateSynergy(player, snapshot, new Map(), 2).slice(0, 5) };
    synergyCache.set(snapshot.games, cached);
  }
  return cached.rows.map(item => ({
    ...item, teammate: { ...item.teammate, moderation: moderation.get(item.teammate.puuid) || emptyModeration() },
  }));
}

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
  const key = JSON.stringify([queueId, currentGameId,
    [friendList, enemyList].map(team => team.map(p => [p.puuid, p.summonerId, p.summonerName, p.champId]))]);
  const cached = teamAnalysisCache.get(snapshotMap);
  if (cached?.key === key && now >= cached.createdAt && now - cached.createdAt < 60_000 &&
      cached.evidence?.[0] === teamEvidence?.[0] && cached.evidence?.[1] === teamEvidence?.[1]) {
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
  const matchups = buildRosterMatchups(friendList, enemyList, snapshotMap, moderationMap, currentGameId);
  for (const [team, localEvidence] of [
    [friendList, teamEvidence?.[0]],
    [enemyList, teamEvidence?.[1]],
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
        matchups.get(player) ?? [],
        moderationMap.get(player.puuid) || emptyModeration(),
      );
      player.recentAnalysis.partyCoverage = partyCoverage;
      player.recentAnalysis.teammateSynergy = recentTeammates(player, snapshot, moderationMap);
      analyses.set(player.puuid, player.recentAnalysis);
    }
  }
  teamAnalysisCache.set(snapshotMap, { createdAt: Date.now(), key, analyses, evidence: teamEvidence });
};

export function clearTeamAnalysis() {
  teamAnalysisCache = new WeakMap();
  synergyCache = new WeakMap();
}
