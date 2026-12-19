import { CURRENT_MATCH_SOURCE, DAY_MS, PARTY_RECENT_MATCH_COUNT, PARTY_RECENT_MIN_TEAM_GAMES, RECENT_ACTIVITY_DAYS, combinations, roundRate, type NormalizedHistoryGame, type NormalizedHistoryParticipant, type PlayerHistorySnapshot } from "@/shared/domain/history/analysisHistory";
import { PartyEvidence, PartyGroupAnalysis, PlayerModerationInfo, RecentSumInfo } from "@/shared/types/queryTypes";
import { findPlayerParticipant, participantMatchesPlayer } from "@/shared/domain/history/participantLookup";
import { buildHistoryEvidence, preferCompleteGame } from "@/shared/domain/party/historyEvidence";
import { hasHighWinRateEvidence, scorePartyEvidence } from "@/shared/domain/party/partyScoring";
import { historyGameQuality } from "@/shared/domain/history/historyData";
import { comparePartyGroups } from "@/shared/domain/party/partyPresentation";
import { partyGroupKey, buildPartyGroupsStructure, type StructuralPartyGroup } from "./groupStructure";
import { toPartyMember, confidenceLevel, confidenceInfo, participantToRecentPlayer } from "./playerStats";

/**
 * 把结构层结果叠加 moderation/黑名单/置信度等 UI 字段。
 * 纯函数：给定相同输入（structure + moderationMap + now）总返回相同结果。
 * 已在前端对局内面板和首页历史分析使用；首页战绩查询面板也通过
 * `useMatchPartyAnalysis` 复用本函数。
 */
export const applyPartyGroupOverlay = (
  structure: StructuralPartyGroup,
  moderationMap: Map<string, PlayerModerationInfo>,
  now: number,
): PartyGroupAnalysis => {
  const members = structure.members.map((player) =>
    toPartyMember(player, moderationMap),
  );
  const blacklistedMembers = members.filter(
    (member) => member.moderation?.marked === true,
  );
  const reportedMembers = members.filter(
    (member) => (member.moderation?.reportCount || 0) > 0,
  );
  const moderationAvailable = members.every(
    (member) => member.moderation?.available === true,
  );
  const historicalGames = structure.historicalGames;
  const recentWindowGames = structure.recentWindowGames;
  const lastActiveDays = structure.latestGameAt
    ? Math.max(0, Math.floor((now - structure.latestGameAt) / DAY_MS))
    : null;
  return {
    members,
    relationKind: recentWindowGames === undefined ? "historical" : "recent",
    opposedGames: structure.opposedGames,
    consecutiveGames: structure.consecutiveGames,
    evidenceCoverage: { complete: structure.completeCoverage, identity: structure.identityCoverage },
    requiredGames: structure.requiredGames,
    recentWindowGames,
    historicalGames,
    currentMatchGames: structure.currentMatchGames,
    games: structure.games,
    fullTeamGames: structure.fullTeamGames,
    wins: structure.wins,
    winRate: structure.winRate,
    latestGameAt: structure.latestGameAt,
    recentGames: structure.recentGames,
    lastActiveDays,
    stabilityScore: structure.stabilityScore,
    stabilityLevel: confidenceLevel(structure.stabilityScore),
    highWinRateAlert: structure.highWinRateAlert,
    confidence: confidenceInfo(structure.confidenceScore, [
      ...(recentWindowGames === undefined
        ? [`共同对局 ${structure.games} 场`]
        : [
            `当前模式最近${PARTY_RECENT_MATCH_COUNT}局共同同队 ${recentWindowGames} 次（含当前对局）`,
            `初筛门槛：同队次数至少 3 次`,
          ]),
      `历史共同同队 ${historicalGames} 场`,
      `近${RECENT_ACTIVITY_DAYS}天共同对局 ${structure.recentGames} 场`,
      recentWindowGames === undefined ? "历史同队关系，不代表本局正在组队" : "近期疑似组队，历史记录用于补充证据",
      `阵容完整覆盖 ${structure.completeCoverage}% · 强身份覆盖 ${structure.identityCoverage}%`,
      "证据强度不是组队概率；关系强度不使用胜负或举报信息",
    ]),
    moderationAvailable,
    blacklistedMembers,
    reportedMembers,
    evidence: structure.evidence,
    minMemberFrequency: structure.minMemberFrequency,
  };
};

const toCurrentMatchParticipant = (
  player: RecentSumInfo,
  teamId: number,
): NormalizedHistoryParticipant => ({
  puuid: player.puuid,
  summonerId: player.summonerId,
  summonerName: player.summonerName,
  teamId,
  championId: player.champId,
  position: "UNKNOWN",
  kills: 0,
  deaths: 0,
  assists: 0,
  // 当前对局尚未结算；结构分析会通过 source 排除它的胜负数据。
  win: false,
});

/** 把当前阵容变成只用于关系分析的临时完整对局。 */
export const buildCurrentMatchGame = (
  friendList: RecentSumInfo[],
  enemyList: RecentSumInfo[],
  queueId: number,
  currentGameId = 0,
): NormalizedHistoryGame | null => {
  const participants = [
    ...friendList.map((player) => toCurrentMatchParticipant(player, 100)),
    ...enemyList.map((player) => toCurrentMatchParticipant(player, 200)),
  ].filter((participant) => participant.puuid);
  if (participants.length === 0) return null;

  return {
    // session gameId 缺失时使用 0；source 仍能保证它与历史数据区分。
    gameId:
      Number.isFinite(currentGameId) && currentGameId > 0 ? currentGameId : 0,
    gameCreation: Date.now(),
    queueId,
    participants,
    source: CURRENT_MATCH_SOURCE,
  };
};

export const isCurrentMatchGame = (
  game: NormalizedHistoryGame,
  currentGame: NormalizedHistoryGame,
): boolean =>
  game.source === CURRENT_MATCH_SOURCE ||
  (currentGame.gameId > 0 && game.gameId === currentGame.gameId);

/** 给完整历史快照补入当前对局，但不改变缓存中的原始快照。 */
const appendCurrentMatchToSnapshots = (
  snapshots: Map<string, PlayerHistorySnapshot>,
  players: RecentSumInfo[],
  currentGame: NormalizedHistoryGame,
): Map<string, PlayerHistorySnapshot> => {
  const result = new Map<string, PlayerHistorySnapshot>();
  for (const player of players) {
    const snapshot = snapshots.get(player.puuid);
    if (!snapshot) continue;
    const games = new Map(
      Array.from(snapshot.games.entries()).filter(
        ([, game]) => !isCurrentMatchGame(game, currentGame),
      ),
    );
    games.set(currentGame.gameId, currentGame);
    result.set(player.puuid, { ...snapshot, games });
  }
  return result;
};

/**
 * 当前对局初筛只取每名玩家最近 4 场已结束对局，再把当前对局放到窗口中。
 * 这样历史缓存即使有 100/500 场，也不会让远期同队记录越过本局初筛。
 */
const buildRecentPartySnapshots = (
  players: RecentSumInfo[],
  snapshots: Map<string, PlayerHistorySnapshot>,
  currentGame: NormalizedHistoryGame,
): Map<string, PlayerHistorySnapshot> => {
  const result = new Map<string, PlayerHistorySnapshot>();
  const historicalLimit = PARTY_RECENT_MATCH_COUNT - 1;
  for (const player of players) {
    const snapshot = snapshots.get(player.puuid);
    if (!snapshot) continue;
    const recentHistory = Array.from(snapshot.games.values())
      .filter((game) => !isCurrentMatchGame(game, currentGame))
      .sort(
        (left, right) =>
          right.gameCreation - left.gameCreation || right.gameId - left.gameId,
      )
      .slice(0, historicalLimit);
    // 接口校验失败时，只要本地缓存已经有足够的完整近期对局，仍可
    // 用于“最近三局同队”的结构判断；胜率和覆盖率仍按接口校验状态展示。
    const completeCachedWindow =
      recentHistory.length >= PARTY_RECENT_MIN_TEAM_GAMES - 1 &&
      recentHistory.every((game) => historyGameQuality(game) === "complete");
    if (!snapshot.recentHistoryVerified && !completeCachedWindow) continue;
    const games = new Map<number, NormalizedHistoryGame>([
      [currentGame.gameId, currentGame],
      ...recentHistory.map((game) => [game.gameId, game] as const),
    ]);
    result.set(player.puuid, { ...snapshot, games });
  }
  return result;
};

/**
 * 对局内开黑分析的双通道入口：
 * 1. 当前对局 + 最近 4 场，按同队次数至少 3 次生成近期候选；
 * 2. 历史门槛独立保留；两条通道复用一次历史统计，不重复扫描所有比赛。
 */
export const buildCurrentTeamPartyGroups = (
  team: RecentSumInfo[],
  snapshots: Map<string, PlayerHistorySnapshot>,
  currentGame: NormalizedHistoryGame,
  moderationMap: Map<string, PlayerModerationInfo>,
  localTeamEvidence?: Map<number, NormalizedHistoryGame>,
): PartyGroupAnalysis[] => {
  // 团队级缓存是完整历史的加速来源，但不能替代逐玩家快照：数据库
  // 暂不可用、缓存为空或参与者版本不一致时，仍要保留旧算法能看到的证据。
  const shared = buildHistoryEvidence(snapshots);
  const excludeCurrent = currentGame.gameId > 0 && shared.has(currentGame.gameId);
  const historicalEvidence = localTeamEvidence?.size || excludeCurrent ? new Map(shared) : shared;
  for (const [gameId, game] of localTeamEvidence || []) {
    if (!isCurrentMatchGame(game, currentGame)) {
      historicalEvidence.set(gameId, preferCompleteGame(historicalEvidence.get(gameId), game));
    }
  }

  if (excludeCurrent) historicalEvidence.delete(currentGame.gameId);

  // 新算法只看当前对局 + 每名玩家最近 4 场，并要求窗口内至少 3 次
  // 同队；requireWindowMembership 防止某一个人的历史替另一个人补证据。
  const recentSnapshots = buildRecentPartySnapshots(team, snapshots, currentGame);
  const recentEvidence = new Map<number, NormalizedHistoryGame>();
  for (const snapshot of recentSnapshots.values()) {
    for (const id of snapshot.games.keys()) {
      const game = historicalEvidence.get(id);
      if (game) recentEvidence.set(id, game);
    }
  }
  const recentStructures = buildPartyGroupsStructure(team, recentSnapshots, {
    requireWindowMembership: true,
    evidence: recentEvidence,
    minimumGames: PARTY_RECENT_MIN_TEAM_GAMES,
    requiredGames: PARTY_RECENT_MIN_TEAM_GAMES,
  });
  // 近期候选在含本局的历史快照上统一评分，其他组合保留独立历史门槛。
  const candidateKeys = new Set(recentStructures.map(group => partyGroupKey(group.members)));
  const mergedStructures = new Map<string, StructuralPartyGroup>();
  const combinationsCount = 2 ** team.length - team.length - 1;
  if (candidateKeys.size < combinationsCount) {
    for (const group of buildPartyGroupsStructure(team, snapshots, {
      evidence: historicalEvidence, excludedGroupKeys: candidateKeys,
    })) mergedStructures.set(partyGroupKey(group.members), group);
  }
  if (recentStructures.length > 0) {
    const historicalSnapshots = appendCurrentMatchToSnapshots(
      snapshots,
      team,
      currentGame,
    );
    const historicalStructures = buildPartyGroupsStructure(
      team,
      historicalSnapshots,
      {
        allowedGroupKeys: candidateKeys,
        evidence: historicalEvidence,
        // 近期候选已经完成判定，这里只负责补全完整历史统计。
        minimumGames: 1,
        requiredGames: PARTY_RECENT_MIN_TEAM_GAMES,
      },
    );
    const historicalByKey = new Map(
      historicalStructures.map((group) => [partyGroupKey(group.members), group]),
    );

    // 相同成员集合只保留一条结果：历史统计作为主体，近期窗口次数
    // 作为近期证据叠加，避免两个通道重复计数。
    for (const recentStructure of recentStructures) {
      const key = partyGroupKey(recentStructure.members);
      const historicalStructure = historicalByKey.get(key);
      mergedStructures.set(key, {
        ...(historicalStructure || recentStructure),
        requiredGames: PARTY_RECENT_MIN_TEAM_GAMES,
        recentWindowGames: recentStructure.games,
      });
    }
  }

  const now = Date.now();
  return Array.from(mergedStructures.values())
    .map((structure) => applyPartyGroupOverlay(structure, moderationMap, now))
    .sort(comparePartyGroups);
};

/**
 * 从当前玩家自己的完整历史逐局枚举组合。
 *
 * 旧实现先截取高频队友再做全排列，可能漏掉“单独看不高频、但一起出现很
 * 稳定”的三/四人组合。这里直接取每局目标玩家所在队伍的队友，枚举该局
 * 出现过的 2/3/4/5 人组合，再按成员集合合并，数据来源就是 PostgreSQL
 * 缓存的完整 participants。
 */
export const buildPlayerPartyGroups = (
  player: RecentSumInfo,
  snapshot: PlayerHistorySnapshot,
  moderationMap: Map<string, PlayerModerationInfo>,
): PartyGroupAnalysis[] => {
  interface GroupAccumulator {
    teammates: NormalizedHistoryParticipant[];
    games: number;
    wins: number;
    latestGameAt: number;
    recentGames: number;
    evidence: PartyEvidence[];
  }

  const groups = new Map<string, GroupAccumulator>();
  const now = Date.now();

  for (const game of snapshot.games.values()) {
    const ownParticipant = findPlayerParticipant(game, player);
    if (!ownParticipant || ownParticipant.teamId <= 0) continue;
    if (game.source === CURRENT_MATCH_SOURCE) continue;

    const teammates = Array.from(
      new Map(
        game.participants
          .filter(
            (participant) =>
              participant.teamId === ownParticipant.teamId &&
              participant.teamId > 0 &&
              participant !== ownParticipant && !participantMatchesPlayer(participant, player),
          )
          .map((participant) => [participant.puuid, participant]),
      ).values(),
    );

    // 一局 5 人队伍最多生成 15 个组合，100 场也只有 1500 次合并，
    // 比基于所有历史队友做全排列稳定得多。
    for (let teammateCount = 1; teammateCount <= teammates.length; teammateCount++) {
      for (const selectedTeammates of combinations(teammates, teammateCount)) {
        const memberKeys = [player.puuid, ...selectedTeammates.map((item) => item.puuid)]
          .sort();
        const key = memberKeys.join("|");
        const existing = groups.get(key) || {
          teammates: selectedTeammates,
          games: 0,
          wins: 0,
          latestGameAt: 0,
          recentGames: 0,
          evidence: [],
        };
        existing.games += 1;
        existing.wins += ownParticipant.win ? 1 : 0;
        existing.latestGameAt = Math.max(existing.latestGameAt, game.gameCreation);
        if (game.gameCreation >= now - RECENT_ACTIVITY_DAYS * DAY_MS) {
          existing.recentGames += 1;
        }
        existing.evidence.push({
          gameId: game.gameId,
          gameCreation: game.gameCreation,
        });
        groups.set(key, existing);
      }
    }
  }

  const observedGames = Array.from(snapshot.games.values());
  return Array.from(groups.values())
    .map((group) => {
      const memberCount = group.teammates.length + 1;
      const requiredGames = Math.max(2, Math.min(memberCount, 5));
      if (group.games < requiredGames) return null;

      const winRate = roundRate(group.wins, group.games) ?? 0;
      const members = [
        player,
        ...group.teammates.map(participantToRecentPlayer),
      ];
      return applyPartyGroupOverlay({
        members,
        requiredGames,
        games: group.games,
        historicalGames: group.games,
        currentMatchGames: 0,
        wins: group.wins,
        winRate,
        ...scorePartyEvidence(
          members,
          group.evidence,
          observedGames,
          now,
          group.games,
        ),
        highWinRateAlert: hasHighWinRateEvidence(group.wins, group.games),
        evidence: group.evidence.sort(
          (left, right) => right.gameCreation - left.gameCreation,
        ),
        minMemberFrequency: group.games,
      }, moderationMap, now);
    })
    .filter((group): group is PartyGroupAnalysis => group !== null)
    .sort(
      (left, right) =>
        right.games - left.games ||
        right.stabilityScore - left.stabilityScore ||
        right.winRate - left.winRate,
    );
};
