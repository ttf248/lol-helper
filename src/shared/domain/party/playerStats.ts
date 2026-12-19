import { RECENT_DEFAULT_GAME_COUNT, asNumber, emptyModeration, hasParticipantRoster, normalizedText, roundRate, type NormalizedHistoryGame, type NormalizedHistoryParticipant, type PlayerHistorySnapshot } from "@/shared/domain/history/analysisHistory";
import { ChampionRecentStats, ConfidenceInfo, ConfidenceLevel, MatchItemTypes, OpponentMatchupStats, PartyGroupAnalysis, PartyMember, PlayerModerationInfo, PlayerRecentAnalysis, PositionRecentStats, RecentSumInfo, TeammateSynergyStats } from "@/shared/types/queryTypes";
import { findPlayerParticipant, participantMatchesPlayer } from "@/shared/domain/history/participantLookup";
import { MatchModeKey, isModeQueue } from "@/shared/domain/matchMode";
import { buildHistoryEvidence } from "@/shared/domain/party/historyEvidence";
import { HISTORY_CACHE_PAGE_SIZE } from "@/shared/domain/historyConfig";

const buildChampionStats = (
  games: NormalizedHistoryGame[],
  player: RecentSumInfo,
): ChampionRecentStats[] => {
  const byChampion = new Map<number, ChampionRecentStats>();
  for (const game of games) {
    const participant = findPlayerParticipant(game, player);
    if (!participant) continue;

    const current = byChampion.get(participant.championId) || {
      championId: participant.championId,
      games: 0,
      wins: 0,
      winRate: 0,
      kills: 0,
      deaths: 0,
      assists: 0,
    };
    current.games += 1;
    current.wins += participant.win ? 1 : 0;
    current.kills += participant.kills;
    current.deaths += participant.deaths;
    current.assists += participant.assists;
    current.winRate = roundRate(current.wins, current.games) ?? 0;
    byChampion.set(participant.championId, current);
  }

  return Array.from(byChampion.values()).sort(
    (left, right) =>
      right.games - left.games ||
      right.winRate - left.winRate ||
      left.championId - right.championId,
  );
};

const buildPositionStats = (
  games: NormalizedHistoryGame[],
  player: RecentSumInfo,
): PositionRecentStats[] => {
  const byPosition = new Map<string, NormalizedHistoryGame[]>();
  for (const game of games) {
    const participant = findPlayerParticipant(game, player);
    if (!participant) continue;
    const current = byPosition.get(participant.position) || [];
    current.push(game);
    byPosition.set(participant.position, current);
  }

  return Array.from(byPosition.entries())
    .map(([position, positionGames]) => {
      const playerParticipants = positionGames
        .map((game) => findPlayerParticipant(game, player))
        .filter(Boolean) as NormalizedHistoryParticipant[];
      const wins = playerParticipants.filter((participant) => participant.win).length;
      return {
        position,
        games: playerParticipants.length,
        wins,
        winRate: roundRate(wins, playerParticipants.length) ?? 0,
        champions: buildChampionStats(positionGames, player),
      };
    })
    .sort(
      (left, right) =>
        right.games - left.games || right.winRate - left.winRate,
    );
};

export const quickMatchToGame = (
  match: MatchItemTypes,
  player: RecentSumInfo,
  index: number,
): NormalizedHistoryGame => ({
  gameId: match.gameId,
  // 首屏摘要现在携带接口/数据库的真实时间。只有兼容旧数据时才
  // 使用递减时间，避免把不同玩家的摘要按“请求完成时间”重新排序。
  gameCreation:
    Number.isFinite(match.gameCreation) && Number(match.gameCreation) > 0
      ? Number(match.gameCreation)
      : Date.now() - index,
  queueId: match.queueId,
  source: "current-panel",
  participants: [
    {
      puuid: player.puuid,
      summonerId: player.summonerId,
      summonerName: player.summonerName,
      teamId: 100,
      championId: asNumber(match.championId),
      position: "UNKNOWN",
      kills: asNumber(match.kills),
      deaths: asNumber(match.deaths),
      assists: asNumber(match.assists),
      win: Boolean(match.isWin),
    },
  ],
});

const buildQuickPlayerAnalysis = (
  player: RecentSumInfo,
  modeKey?: MatchModeKey,
  requestedGames = RECENT_DEFAULT_GAME_COUNT,
): PlayerRecentAnalysis => {
  const quickMatches = (Array.isArray(player.matchList) ? player.matchList : [])
    .filter((match) =>
      modeKey === undefined || isModeQueue(Number(match.queueId), modeKey),
    )
    .slice(0, requestedGames);
  const games = quickMatches.map((match, index) =>
    quickMatchToGame(match, player, index),
  );
  const playerGames = games
    .map((game) => findPlayerParticipant(game, player))
    .filter(
      (participant): participant is NormalizedHistoryParticipant =>
        participant !== undefined,
    );
  const wins = playerGames.filter((participant) => participant.win).length;
  const champions = buildChampionStats(games, player);
  const actualGames = playerGames.length;
  const confidenceScore = Math.min(actualGames / requestedGames, 1) * 70;

  return {
    actualGames,
    wins,
    winRate: roundRate(wins, actualGames),
    currentChampion:
      champions.find((item) => item.championId === player.champId) || null,
    champions,
    positions: [],
    opponents: [],
    partyGroups: [],
    confidence: confidenceInfo(confidenceScore, [
      `面板已加载当前模式最近 ${actualGames}/${requestedGames} 场`,
      "位置、交手和组合关系将在后台继续补齐",
    ]),
    moderation: emptyModeration(),
    source: "当前面板已加载的最近战绩",
    sourceEndpoints: player.historyStatus?.sourceEndpoints || [],
    historyComplete: false,
  };
};

/** 先使用面板已有的最近 10 场，避免完整历史接口阻塞首屏。 */
export const applyFastRecentAnalysis = (players: RecentSumInfo[]) => {
  players.forEach((player) => {
    player.recentAnalysis = buildQuickPlayerAnalysis(player);
  });
};

export const confidenceLevel = (score: number): ConfidenceLevel =>
  score >= 80 ? "high" : score >= 50 ? "medium" : "low";

export const confidenceInfo = (score: number, reasons: string[]): ConfidenceInfo => ({
  level: confidenceLevel(score),
  score: Math.max(0, Math.min(100, Math.round(score))),
  reasons,
});

export const toPartyMember = (
  player: RecentSumInfo,
  moderationMap: Map<string, PlayerModerationInfo>,
): PartyMember => ({
  puuid: player.puuid,
  summonerId: player.summonerId,
  summonerName: normalizedText(player.summonerName) || "未知玩家",
  moderation: moderationMap.get(player.puuid) || emptyModeration(),
});

const participantDisplayName = (
  participant: NormalizedHistoryParticipant,
): string =>
  normalizedText(
    participant.summonerName ||
      participant.gameName ||
      "",
  ) || "未知玩家";

export const participantToRecentPlayer = (
  participant: NormalizedHistoryParticipant,
): RecentSumInfo => ({
  summonerId: participant.summonerId || 0,
  summonerName: participantDisplayName(participant),
  puuid: participant.puuid,
  championUrl: "",
  champId: participant.championId,
  teamParticipantId: 0,
  matchList: [],
});

// 每局只解析一次双方阵容。双方胜场独立记录，允许历史记录缺失胜负。
export const buildRosterMatchups = (
  friends: RecentSumInfo[],
  enemies: RecentSumInfo[],
  snapshots: Map<string, PlayerHistorySnapshot>,
  moderation: Map<string, PlayerModerationInfo>,
  excludeGameId = 0,
) => {
  const players = [...friends, ...enemies];
  const rows = players.map((): OpponentMatchupStats[] => []);
  const pairs = friends.map(() => enemies.map(() => ({ games: 0, wins: 0, opponentWins: 0 })));
  for (const game of buildHistoryEvidence(snapshots).values()) {
    if (excludeGameId > 0 && game.gameId === excludeGameId) continue;
    const participants = players.map(player => findPlayerParticipant(game, player));
    for (let i = 0; i < friends.length; i++) {
      const left = participants[i];
      if (!left || left.teamId <= 0) continue;
      for (let j = 0; j < enemies.length; j++) {
        const right = participants[friends.length + j];
        if (!right || right.teamId <= 0 || left.teamId === right.teamId) continue;
        const pair = pairs[i][j];
        pair.games++;
        if (left.win) pair.wins++;
        if (right.win) pair.opponentWins++;
      }
    }
  }
  pairs.forEach((row, i) => row.forEach(({ games, wins, opponentWins }, j) => {
    if (!games) return;
    rows[i].push({
      opponent: toPartyMember(enemies[j], moderation), games, wins, opponentWins,
      winRate: roundRate(wins, games) ?? 0,
    });
    rows[friends.length + j].push({
      opponent: toPartyMember(friends[i], moderation), games, wins: opponentWins, opponentWins: wins,
      winRate: roundRate(opponentWins, games) ?? 0,
    });
  }));
  return new Map(players.map((player, i) => [
    player, rows[i].sort((a, b) => b.games - a.games || b.winRate - a.winRate),
  ] as const));
};

export const buildOpponentStats = (
  player: RecentSumInfo,
  opponents: RecentSumInfo[],
  snapshots: Map<string, PlayerHistorySnapshot>,
  moderationMap: Map<string, PlayerModerationInfo>,
) => buildRosterMatchups([player], opponents, snapshots, moderationMap).get(player) ?? [];

export const buildTeammateSynergy = (
  player: RecentSumInfo,
  snapshot: PlayerHistorySnapshot,
  moderationMap: Map<string, PlayerModerationInfo>,
  minimumGames = 1,
): TeammateSynergyStats[] => {
  const teammateGames = new Map<
    string,
    { player: RecentSumInfo; games: NormalizedHistoryGame[] }
  >();

  for (const game of snapshot.games.values()) {
    const ownParticipant = findPlayerParticipant(game, player);
    if (!ownParticipant || ownParticipant.teamId <= 0) continue;

    for (const participant of game.participants) {
      if (
        participant.teamId !== ownParticipant.teamId ||
        participant.teamId <= 0 ||
        participant === ownParticipant ||
        participantMatchesPlayer(participant, player)
      ) {
        continue;
      }

      const existing = teammateGames.get(participant.puuid) || {
        player: participantToRecentPlayer(participant),
        games: [],
      };
      existing.games.push(game);
      teammateGames.set(participant.puuid, existing);
    }
  }

  return Array.from(teammateGames.values())
    .filter(({ games }) => games.length >= minimumGames)
    .map(({ player: teammate, games }) => {
      const ownParticipants = games
        .map((game) => findPlayerParticipant(game, player))
        .filter(
          (participant): participant is NormalizedHistoryParticipant =>
            participant !== undefined,
        );
      const wins = ownParticipants.filter((participant) => participant.win).length;
      return {
        teammate: toPartyMember(teammate, moderationMap),
        games: ownParticipants.length,
        wins,
        winRate: roundRate(wins, ownParticipants.length) ?? 0,
        champions: buildChampionStats(games, player),
        positions: buildPositionStats(games, player),
        latestGameAt: Math.max(...games.map((game) => game.gameCreation)),
      } satisfies TeammateSynergyStats;
    })
    .sort(
      (left, right) =>
        right.games - left.games ||
        right.winRate - left.winRate ||
        right.latestGameAt - left.latestGameAt,
    );
};

export const buildPlayerAnalysis = (
  player: RecentSumInfo,
  snapshot: PlayerHistorySnapshot,
  partyGroups: PartyGroupAnalysis[],
  opponents: OpponentMatchupStats[],
  moderation: PlayerModerationInfo,
): PlayerRecentAnalysis => {
  const games = Array.from(snapshot.games.values());
  const playerGames = games
    .map((game) => findPlayerParticipant(game, player))
    .filter(
      (participant): participant is NormalizedHistoryParticipant =>
        participant !== undefined,
    );
  const wins = playerGames.filter((participant) => participant.win).length;
  const actualGames = playerGames.length;
  const champions = buildChampionStats(games, player);
  // 缓存驱动；不再按窗口裁剪，confidence 反映「样本量与完整度」。
  const sampleScore = Math.min(actualGames / HISTORY_CACHE_PAGE_SIZE, 1) * 80;
  const fullRoster = hasParticipantRoster(games);
  const confidenceScore = sampleScore + (fullRoster ? 20 : 0);
  const confidenceReasons = [
    `已使用本地缓存全部 ${actualGames} 场`,
    fullRoster
      ? "已加载对局均有完整阵容"
      : "部分对局仅含单人摘要，关系分析不完整",
    "统计基于完整 participant 身份关联",
  ];

  return {
    actualGames,
    wins,
    winRate: roundRate(wins, actualGames),
    currentChampion:
      champions.find((item) => item.championId === player.champId) || null,
    champions,
    positions: buildPositionStats(games, player),
    opponents,
    partyGroups,
    partyCoverage: {
      status: games.length > 0 && hasParticipantRoster(games) ? "ready" : "insufficient",
      message: games.length > 0 && hasParticipantRoster(games)
        ? "已检查当前已加载的历史记录"
        : "参与者数据不足，未发现组合不代表没有组队关系",
    },
    confidence: confidenceInfo(confidenceScore, confidenceReasons),
    moderation,
    source: snapshot.source,
    sourceEndpoints: snapshot.sourceEndpoints,
    historyComplete: snapshot.complete,
    dataCoverage: snapshot.dataCoverage,
  };
};
