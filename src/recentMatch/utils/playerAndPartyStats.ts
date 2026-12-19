import { CURRENT_MATCH_SOURCE, DAY_MS, PARTY_RECENT_MATCH_COUNT, PARTY_RECENT_MIN_TEAM_GAMES, RECENT_ACTIVITY_DAYS, RECENT_DEFAULT_GAME_COUNT, asNumber, combinations, emptyModeration, hasParticipantRoster, normalizedText, roundRate, type NormalizedHistoryGame, type NormalizedHistoryParticipant, type PlayerHistorySnapshot } from "./analysisHistory";
import { ChampionRecentStats, ConfidenceInfo, ConfidenceLevel, MatchItemTypes, OpponentMatchupStats, PartyEvidence, PartyGroupAnalysis, PartyMember, PlayerModerationInfo, PlayerRecentAnalysis, PositionRecentStats, RecentSumInfo, TeammateSynergyStats } from "@/recentMatch/utils/queryTypes";
import { findPlayerParticipant, participantMatchesPlayer } from "@/recentMatch/utils/participantLookup";
import { MatchModeKey, isModeQueue } from "@/recentMatch/utils/matchMode";
import { buildHistoryEvidence, preferCompleteGame } from "@/recentMatch/utils/historyEvidence";
import { buildPartyMembership } from "@/recentMatch/utils/partyMembership";
import { hasHighWinRateEvidence, scorePartyEvidence } from "@/recentMatch/utils/partyScoring";
import { historyGameQuality } from "@/recentMatch/utils/historyData";
import { comparePartyGroups } from "@/recentMatch/utils/partyPresentation";
import { HISTORY_CACHE_PAGE_SIZE } from "@/recentMatch/utils/historyConfig";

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

const confidenceLevel = (score: number): ConfidenceLevel =>
  score >= 80 ? "high" : score >= 50 ? "medium" : "low";

const confidenceInfo = (score: number, reasons: string[]): ConfidenceInfo => ({
  level: confidenceLevel(score),
  score: Math.max(0, Math.min(100, Math.round(score))),
  reasons,
});

const toPartyMember = (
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

export const buildOpponentStats = (
  player: RecentSumInfo,
  opponents: RecentSumInfo[],
  snapshots: Map<string, PlayerHistorySnapshot>,
  moderationMap: Map<string, PlayerModerationInfo>,
): OpponentMatchupStats[] => {
  const evidence = buildHistoryEvidence(snapshots);

  return opponents
    .map((opponent) => {
      let games = 0;
      let wins = 0;
      let opponentWins = 0;
      for (const game of evidence.values()) {
        const ownParticipant = game
          ? findPlayerParticipant(game, player)
          : undefined;
        const opponentParticipant = game
          ? findPlayerParticipant(game, opponent)
          : undefined;
        if (!ownParticipant || !opponentParticipant) continue;
        if (ownParticipant === opponentParticipant || ownParticipant.teamId <= 0 || opponentParticipant.teamId <= 0) continue;
        if (ownParticipant.teamId === opponentParticipant.teamId) continue;
        games += 1;
        wins += ownParticipant.win ? 1 : 0;
        opponentWins += opponentParticipant.win ? 1 : 0;
      }
      if (games === 0) return null;
      return {
        opponent: toPartyMember(opponent, moderationMap),
        games,
        wins,
        opponentWins,
        winRate: roundRate(wins, games) ?? 0,
      };
    })
    .filter((item): item is OpponentMatchupStats => item !== null)
    .sort((left, right) => right.games - left.games || right.winRate - left.winRate);
};

/**
 * 「疑似开黑」检测结构层中间结果。
 *
 * 与 `PartyGroupAnalysis` 相比，不依赖举报/黑名单信息（moderationMap），
 * 先用于最近窗口初筛，再用于候选组合的完整历史统计；举报结果只在
 * overlay 阶段叠加。
 */
export type StructuralPartyGroup = {
  fullTeamGames?: number;
  confidenceScore: number;
  completeCoverage: number;
  identityCoverage: number;
  members: RecentSumInfo[];
  requiredGames: number;
  /** 结构层总同队次数；对局内结果包含当前对局。 */
  games: number;
  /** 排除当前对局后的已结束对局次数。 */
  historicalGames: number;
  /** 当前对局次数，当前对局结果未知时不参与胜率。 */
  currentMatchGames: number;
  /** 初筛窗口内的同队次数，仅在初筛结构上填充。 */
  recentWindowGames?: number;
  wins: number;
  winRate: number;
  latestGameAt: number;
  recentGames: number;
  /** 关系强度：时间衰减、近期共同占比与连续同队，排除胜负。 */
  stabilityScore: number;
  /** 仅依赖结构层数据，可提前计算避免在 overlay 阶段再判一次。 */
  highWinRateAlert: boolean;
  evidence: PartyEvidence[];
  /**
   * 组合内每位成员作为同队成员出现的最少场次。`buildPlayerPartyGroups`
   * 调用时天然等于 group.games（每位成员都参与了所有同场）；
   * `buildPartyGroupsStructure` 调用时同样等于 historicalGames +
   * currentMatchGames。UI 用此判断"4 黑 + 路人"模式下路人是否拉低了
   * 整个组合的可信度。
   */
  minMemberFrequency?: number;
};

interface PartyGroupStructureOptions {
  /** 近期窗口必须逐成员确认比赛归属，历史证据则允许单来源。 */
  requireWindowMembership?: boolean;
  evidence?: Map<number, NormalizedHistoryGame>;
  /** 只计算已经通过最近窗口初筛的成员集合。 */
  allowedGroupKeys?: ReadonlySet<string>;
  /** 结构至少需要多少场；默认沿用人数门槛。 */
  minimumGames?: number;
  /** 写入结果的门槛，当前对局初筛固定为 3。 */
  requiredGames?: number;
  /**
   * 凝聚力门槛：当 size-based 门槛（≥N 场同队）未达成时启用。任一 PUUID
   * 对的同队次数低于此值即视为不凝聚，整组被剔除。
   *
   * 默认 2。传 `Infinity` 关闭凝聚力检查，回到严格 size-based 门槛
   * （用于回归测试与关闭新逻辑）。
   */
  cohesionPairThreshold?: number;
  /**
   * 连续同队松弛：3+ 人组队时，2 场"对所有成员都连续"的同队即视为开黑。
   * 关闭后只剩 size-based 门槛 + 凝聚力 fallback。
   *
   * 默认 2。设 `Infinity` 关闭连续松弛（用于回归测试）。
   */
  consecutiveRelaxationThreshold?: number;
  /**
   * 连通分量剪枝（Louvain 简化版）：枚举 size≥2 子集前先检查每对
   * PUUID 是否至少同队过 1 次，否则整组直接跳过。
   *
   * 默认 true。设 false 关闭剪枝，等价于原算法。
   */
  enableGroupPruning?: boolean;
  /**
   * 预计算的 pair-count 矩阵（key = sorted puuid pair, value = 同队次数）。
   * 调用方已计算过时可传入，跳过函数内重新计算，让增量更新场景
   * （同组玩家共享已计算好的 pairCounts）受益。
   *
   * 传 undefined 时函数内自计算。
   */
  precomputedPairCounts?: Map<string, number>;
}

/**
 * 对一组玩家 × 各自历史的快照，枚举所有 size≥2 同队组合并返回
 * 结构层结果（不含 moderation/置信度字段；调用方需通过
 * `applyPartyGroupOverlay` 叠加）。已在前端对局内面板和首页历史分析
 * 使用；首页战绩查询面板也通过 `useMatchPartyAnalysis` 复用本函数。
 */
const partyGroupKey = (members: RecentSumInfo[]): string =>
  members
    .map((member) => member.puuid)
    .sort()
    .join("|");

/**
 * 计算 `players` 列表中所有 PUUID 对在 `allGames` 里的同队次数。
 * 抽出来作为 export 让 `useMatchPartyAnalysis` 等调用方缓存复用，
 * 同一组玩家在不同 gameId 下的多次分析只算一次 pairCounts。
 *
 * 计算时只把 `players` 里的人在 allGames 中命中的部分纳入，避免其
 * 他 5 个陌生玩家把 pair count 撑高造成假凝聚。
 */
export const computePairCounts = (
  players: RecentSumInfo[],
  allGames: ReadonlyMap<number, NormalizedHistoryGame>,
): Map<string, number> => {
  const pairCounts = new Map<string, number>();
  for (const game of allGames.values()) {
    const teamMembers = new Map<number, string[]>();
    for (const player of players) {
      const participant = findPlayerParticipant(game, player);
      if (!participant || participant.teamId <= 0) continue;
      if (!teamMembers.has(participant.teamId)) {
        teamMembers.set(participant.teamId, []);
      }
      teamMembers.get(participant.teamId)!.push(player.puuid);
    }
    for (const members of teamMembers.values()) {
      for (let i = 0; i < members.length; i += 1) {
        for (let j = i + 1; j < members.length; j += 1) {
          const key = [members[i], members[j]].sort().join("|");
          pairCounts.set(key, (pairCounts.get(key) ?? 0) + 1);
        }
      }
    }
  }
  return pairCounts;
};

export const buildPartyGroupsStructure = (
  players: RecentSumInfo[],
  snapshots: Map<string, PlayerHistorySnapshot>,
  options: PartyGroupStructureOptions = {},
): StructuralPartyGroup[] => {
  const structures: StructuralPartyGroup[] = [];
  const now = Date.now();
  const evidenceIndex = options.evidence || buildHistoryEvidence(snapshots);
  // 当前局仅供显式近期窗口使用，不进入共享历史证据。
  let current: NormalizedHistoryGame | undefined;
  for (const snapshot of snapshots.values()) {
    for (const game of snapshot.games.values()) {
      if (game.source === CURRENT_MATCH_SOURCE) {
        current = game;
        break;
      }
    }
    if (current) break;
  }
  const allGames = new Map(evidenceIndex);
  if (current) allGames.set(current.gameId, current);
  const memberships = buildPartyMembership(players, allGames);
  const observedGames = Array.from(allGames.values());
  const fullTeamGames = players.length === 5 ? memberships.get(partyGroupKey(players))?.length ?? 0 : undefined;
  // 凝聚力检查：预计算"每对 PUUID 在 allGames 中同队的次数"。枚举
  // 阶段若 size 门槛未达成，再用这个 map 判断整组是否凝聚。
  // 计算时只把 `players` 里的人在 allGames 中命中的部分纳入，避免其
  // 他 5 个陌生玩家把 pair count 撑高造成假凝聚。
  //
  // 调用方已计算时（precomputedPairCounts）跳过此步骤，让跨调用场景
  // （同一组玩家的多次开黑分析）复用 pairCounts。
  const pairCounts =
    options.precomputedPairCounts ?? computePairCounts(players, allGames);
  for (let size = 2; size <= players.length; size++) {
    for (const group of combinations(players, size)) {
      if (
        options.allowedGroupKeys &&
        !options.allowedGroupKeys.has(partyGroupKey(group))
      ) {
        continue;
      }
      // 连通分量剪枝（Louvain 简化）：若子集里有任何一对 PUUID 的同队
      // 次数为 0，整组一定没共队记录，直接跳过；这对大量"陌生人"互
      // 相混在 players 列表里的场景（跨 rank 玩家复盘）尤其有效。
      // 关闭开关：cohesionPairThreshold 与 enabledGroupPruning 配合。
      if (options.enableGroupPruning !== false) {
        let connected = true;
        for (let i = 0; i < group.length && connected; i += 1) {
          for (let j = i + 1; j < group.length; j += 1) {
            const key = [group[i].puuid, group[j].puuid].sort().join("|");
            if (!pairCounts.has(key)) {
              connected = false;
              break;
            }
          }
        }
        if (!connected) continue;
      }
      const commonGameIds = (memberships.get(partyGroupKey(group)) || []).filter((gameId) =>
        !options.requireWindowMembership || group.every((player) =>
          snapshots.get(player.puuid)?.games.has(gameId),
        ),
      );

      let games = 0;
      let historicalGames = 0;
      let currentMatchGames = 0;
      let wins = 0;
      const evidence: PartyEvidence[] = [];
      for (const gameId of commonGameIds) {
        const game = allGames.get(gameId);
        if (!game) continue;
        const participants = group.map((player) =>
          findPlayerParticipant(game, player),
        );
        if (
          participants.some(
            (participant) =>
              participant === undefined || participant.teamId <= 0,
          )
        ) {
          continue;
        }
        if (new Set(participants).size !== group.length) continue;
        const teamId = participants[0]!.teamId;
        if (
          participants.some(
            (participant) => participant!.teamId !== teamId,
          )
        ) {
          continue;
        }
        games += 1;
        const isCurrentMatch = game.source === CURRENT_MATCH_SOURCE;
        if (isCurrentMatch) {
          currentMatchGames += 1;
        } else {
          historicalGames += 1;
          wins += participants[0]!.win ? 1 : 0;
        }
        evidence.push({
          gameId: game.gameId,
          gameCreation: game.gameCreation,
          isCurrentMatch,
        });
      }

      // 对局内的候选门槛由调用方明确传入：当前对局 + 最近 4 场中，
      // 同队次数至少 3 次。历史阶段只负责丰富近期候选；旧的完整历史
      // 通道由调用方另外执行并在最后合并。
      //
      // 默认门槛封顶在 3：size=2 需 2 场，size≥3 一律按 3 场算。原本
      // size=4 需 4 场、size=5 需 5 场，对真实开黑过严 —— 5 人协调同
      // 队已是强信号，5 行门槛不合理。
      const defaultRequiredGames = Math.max(2, Math.min(group.length, 3));
      const requiredGames = options.requiredGames ?? defaultRequiredGames;
      const minimumGames = options.minimumGames ?? requiredGames;
      if (games < minimumGames) {
        // 三段式 fallback（从最强证据到最弱）：
        //
        // 1. 连续同队松弛：size≥3 的组只要有 N 场"对所有成员都连续"
        //    的同队 → 视为真组队。这是"3+ 人连续 2 局就判定开黑"的
        //    实现。"连续"=对每个成员，这两场之间没打过别的对局。
        //
        // 2. 凝聚力 fallback：size-based 门槛未达成时启用，每对 PUUID
        //    都已至少同队 cohesionPairThreshold 次 → 视为真组队。
        //    修复 "4-黑 只打了 2-3 场被拆成 2+2" 的关键。
        //
        // 3. 否则拒绝。
        //
        // 仅在调用方没显式覆盖 requiredGames（用了 size-based 默认值）
        // 时启用 fallback。近期窗口初筛传 requiredGames=3 是有意压
        // 高门槛、不希望被 fallback 削弱。
        if (requiredGames !== defaultRequiredGames) continue;
        let passesFallback = false;

        // 第 1 段：连续同队松弛
        const consecutiveThreshold =
          options.consecutiveRelaxationThreshold ?? 2;
        if (
          group.length >= 3 &&
          consecutiveThreshold !== Infinity &&
          games >= consecutiveThreshold &&
          evidence.length >= consecutiveThreshold
        ) {
          // 按时间戳降序扫描滑动窗口，只要存在任意连续 N 场对所有成员都连续即可
          const sortedEvidence = [...evidence].sort(
            (left, right) => right.gameCreation - left.gameCreation,
          );
          for (let start = 0; start <= sortedEvidence.length - consecutiveThreshold; start += 1) {
            const window = sortedEvidence.slice(start, start + consecutiveThreshold);
            const windowGameIds = new Set(window.map((item) => item.gameId));
            if (windowGameIds.size < consecutiveThreshold) continue;
            const minCreation = window[window.length - 1].gameCreation;
            const maxCreation = window[0].gameCreation;
            let allConsecutive = true;
            outerConsecutive: for (const member of group) {
              const snapshot = snapshots.get(member.puuid);
              if (!snapshot) continue;
              for (const game of snapshot.games.values()) {
                if (windowGameIds.has(game.gameId)) continue;
                if (game.gameCreation > minCreation && game.gameCreation < maxCreation) {
                  allConsecutive = false;
                  break outerConsecutive;
                }
              }
            }
            if (allConsecutive) {
              passesFallback = true;
              break;
            }
          }
        }

        // 第 2 段：凝聚力 fallback
        if (!passesFallback) {
          const cohesionThreshold = options.cohesionPairThreshold ?? 2;
          if (cohesionThreshold === Infinity) continue;
          let cohesive = true;
          outer: for (let i = 0; i < group.length; i += 1) {
            for (let j = i + 1; j < group.length; j += 1) {
              const key = [group[i].puuid, group[j].puuid].sort().join("|");
              if ((pairCounts.get(key) ?? 0) < cohesionThreshold) {
                cohesive = false;
                break outer;
              }
            }
          }
          if (!cohesive) continue;
        }
      }
      const winRate = roundRate(wins, historicalGames) ?? 0;
      // 各对成员的同队集合都包含整组的共同场次。只在有额外场次时才合并去重。
      const groupAppearances = memberships.get(partyGroupKey(group))?.length ?? 0;
      let minMemberFrequency = Infinity;
      for (const member of group) {
        const pairs = group.filter(peer => peer !== member)
          .map(peer => memberships.get(partyGroupKey([member, peer])) ?? []);
        if (pairs.every(ids => ids.length === groupAppearances)) {
          minMemberFrequency = groupAppearances;
          break;
        }
        const shared = new Set<number>();
        for (const ids of pairs) for (const id of ids) shared.add(id);
        minMemberFrequency = Math.min(minMemberFrequency, shared.size);
      }
      const scores = scorePartyEvidence(
        group,
        evidence,
        observedGames,
        now,
        minMemberFrequency,
      );
      structures.push({
        fullTeamGames,
        members: group,
        requiredGames,
        games,
        historicalGames,
        currentMatchGames,
        wins,
        winRate,
        ...scores,
        highWinRateAlert: hasHighWinRateEvidence(wins, historicalGames),
        evidence: evidence.sort(
          (left, right) => right.gameCreation - left.gameCreation,
        ),
        minMemberFrequency,
      });
    }
  }

  return structures.sort(
    (left, right) =>
      Number(right.highWinRateAlert) - Number(left.highWinRateAlert) ||
      right.members.length - left.members.length ||
      right.stabilityScore - left.stabilityScore ||
      right.games - left.games,
  );
};

/**
 * 把结构层结果叠加 moderation/黑名单/置信度等 UI 字段。
 * 纯函数：给定相同输入（structure + moderationMap + now）总返回相同结果。
 */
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
  const historicalEvidence = new Map(buildHistoryEvidence(snapshots));
  for (const [gameId, game] of localTeamEvidence || []) {
    if (!isCurrentMatchGame(game, currentGame)) {
      historicalEvidence.set(gameId, preferCompleteGame(historicalEvidence.get(gameId), game));
    }
  }

  // 旧算法独立保留完整历史关系，避免近期窗口过滤掉远期但稳定的组合。
  const legacyStructures = buildPartyGroupsStructure(team, snapshots, {
    evidence: historicalEvidence,
  });
  const mergedStructures = new Map<string, StructuralPartyGroup>(
    legacyStructures.map((group) => [partyGroupKey(group.members), group]),
  );

  // 新算法只看当前对局 + 每名玩家最近 4 场，并要求窗口内至少 3 次
  // 同队；requireWindowMembership 防止某一个人的历史替另一个人补证据。
  const recentSnapshots = buildRecentPartySnapshots(team, snapshots, currentGame);
  const recentStructures = buildPartyGroupsStructure(team, recentSnapshots, {
    requireWindowMembership: true,
    evidence: historicalEvidence,
    minimumGames: PARTY_RECENT_MIN_TEAM_GAMES,
    requiredGames: PARTY_RECENT_MIN_TEAM_GAMES,
  });
  if (recentStructures.length > 0) {
    const candidateKeys = new Set(
      recentStructures.map((group) => partyGroupKey(group.members)),
    );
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

export const buildTeammateSynergy = (
  player: RecentSumInfo,
  snapshot: PlayerHistorySnapshot,
  moderationMap: Map<string, PlayerModerationInfo>,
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
  const confidenceScore =
    sampleScore + (snapshot.complete ? 20 : 0);
  const confidenceReasons = [
    `已使用本地缓存全部 ${actualGames} 场`,
    snapshot.complete
      ? "本地缓存包含完整参与者"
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
