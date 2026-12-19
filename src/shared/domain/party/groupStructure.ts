import { CURRENT_MATCH_SOURCE, combinations, roundRate, type NormalizedHistoryGame, type PlayerHistorySnapshot } from "@/shared/domain/history/analysisHistory";
import { PartyEvidence, RecentSumInfo } from "@/shared/types/queryTypes";
import { findPlayerParticipant } from "@/shared/domain/history/participantLookup";
import { buildHistoryEvidence } from "@/shared/domain/party/historyEvidence";
import { buildPartyMembership } from "@/shared/domain/party/partyMembership";
import { indexObservations, hasHighWinRateEvidence, scorePartyEvidence } from "@/shared/domain/party/partyScoring";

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
  opposedGames: number;
  consecutiveGames: number;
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
  excludedGroupKeys?: ReadonlySet<string>;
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
export const partyGroupKey = (members: RecentSumInfo[]): string =>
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
  return countsFromMembership(players, buildPartyMembership(players, allGames));
};

function countsFromMembership(players: RecentSumInfo[], memberships: Map<string, number[]>) {
  const counts = new Map<string, number>();
  for (const pair of combinations(players, 2)) {
    const key = partyGroupKey(pair);
    const games = memberships.get(key);
    if (games) counts.set(key, games.length);
  }
  return counts;
}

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
  const allGames = current ? new Map(evidenceIndex) : evidenceIndex;
  if (current) allGames.set(current.gameId, current);
  const memberships = buildPartyMembership(players, allGames);
  const schedules = new Map<number, {
    ids: number[];
    evidence: PartyEvidence[];
    currentMatchGames: number;
    wins: Map<RecentSumInfo, number>;
  }>();
  const observedGames = Array.from(allGames.values());
  let observations: ReturnType<typeof indexObservations> | undefined;
  const fullTeamGames = players.length === 5 ? memberships.get(partyGroupKey(players))?.length ?? 0 : undefined;
  // 凝聚力检查：预计算"每对 PUUID 在 allGames 中同队的次数"。枚举
  // 阶段若 size 门槛未达成，再用这个 map 判断整组是否凝聚。
  // 计算时只把 `players` 里的人在 allGames 中命中的部分纳入，避免其
  // 他 5 个陌生玩家把 pair count 撑高造成假凝聚。
  //
  // 调用方已计算时（precomputedPairCounts）跳过此步骤，让跨调用场景
  // （同一组玩家的多次开黑分析）复用 pairCounts。
  const pairCounts =
    options.precomputedPairCounts ?? countsFromMembership(players, memberships);
  for (let size = 2; size <= players.length; size++) {
    for (const group of combinations(players, size)) {
      if (options.excludedGroupKeys?.has(partyGroupKey(group))) continue;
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
      const memberGames = memberships.get(partyGroupKey(group)) ?? [];
      const commonGameIds = options.requireWindowMembership
        ? memberGames.filter(id => group.every(player => snapshots.get(player.puuid)?.games.has(id)))
        : memberGames;

      // 多个子组常有完全相同的赛程。逐项确认 ID 后共享证据，胜负仍按各组首位成员读取。
      const previous = schedules.get(commonGameIds.length);
      let schedule = previous && commonGameIds.every((id, i) => previous.ids[i] === id)
        ? previous : undefined;
      if (!schedule) {
        const evidence = commonGameIds.map(id => {
          const game = allGames.get(id)!;
          return { gameId: id, gameCreation: game.gameCreation, isCurrentMatch: game.source === CURRENT_MATCH_SOURCE };
        });
        schedule = {
          ids: commonGameIds,
          evidence: evidence.sort((a, b) => b.gameCreation - a.gameCreation),
          currentMatchGames: evidence.filter(item => item.isCurrentMatch).length,
          wins: new Map(),
        };
        schedules.set(commonGameIds.length, schedule);
      }
      const { evidence, currentMatchGames } = schedule;
      const games = evidence.length;
      const historicalGames = games - currentMatchGames;
      let wins = schedule.wins.get(group[0]);
      if (wins === undefined) {
        wins = 0;
        for (const item of evidence) {
          if (!item.isCurrentMatch && findPlayerParticipant(allGames.get(item.gameId)!, group[0])?.win) wins++;
        }
        schedule.wins.set(group[0], wins);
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
        if (options.requiredGames !== undefined || options.minimumGames !== undefined ||
            options.requireWindowMembership || games < 2) continue;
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
          const sortedEvidence = evidence;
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
      const groupAppearances = memberGames.length;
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
        observations ??= indexObservations(players, observedGames),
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
        evidence,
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
