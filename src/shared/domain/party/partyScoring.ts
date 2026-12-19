import type { NormalizedHistoryGame } from "@/shared/domain/history/analysisHistory";
import type { PartyEvidence, RecentSumInfo } from "@/shared/types/queryTypes";
import { findPlayerParticipant, isStrongPuuid } from "@/shared/domain/history/participantLookup";
import { historyGameQuality } from "@/shared/domain/history/historyData";
import { Lru } from "@/utils/lru";

const DAY_MS = 86_400_000;

function observe(players: RecentSumInfo[], game: NormalizedHistoryGame) {
  let present = 0, strong = 0, blue = 0, red = 0;
  players.forEach((player, i) => {
    const p = findPlayerParticipant(game, player);
    if (p) present |= 1 << i;
    if (p?.teamId === 100) blue |= 1 << i;
    if (p?.teamId === 200) red |= 1 << i;
    if (p && isStrongPuuid(p.puuid)) strong |= 1 << i;
  });
  return { game, present, strong, blue, red, complete: historyGameQuality(game) === "complete" };
}

// 位序取决于传入阵容顺序。仅复用不可变对局的观察值，时间衰减每轮重算。
const observations = new Lru<string, WeakMap<NormalizedHistoryGame, ReturnType<typeof observe>>>(16);
export function indexObservations(players: RecentSumInfo[], games: NormalizedHistoryGame[]) {
  const bits = new Map(players.map((player, i) => [player.puuid, 1 << i]));
  const key = JSON.stringify(players.map(p => [p.puuid, p.summonerId, p.summonerName]));
  let byGame = observations.get(key);
  if (!byGame) {
    byGame = new WeakMap();
    observations.set(key, byGame);
  }
  const timeline = [];
  for (const game of games) {
    if (game.source === "current-match") continue;
    let item = byGame.get(game);
    if (!item) {
      item = observe(players, game);
      byGame.set(game, item);
    }
    timeline.push(item);
  }
  timeline.sort((a, b) => b.game.gameCreation - a.game.gameCreation || b.game.gameId - a.game.gameId);
  return { bits, timeline, summaries: new WeakMap<PartyEvidence[], ReturnType<typeof summarizeEvidence>>() };
}

function summarizeEvidence(evidence: PartyEvidence[], now: number) {
  const historical = evidence.filter((item) => !item.isCurrentMatch);
  const ids = new Set(historical.map((item) => item.gameId));
  let latestGameAt = 0;
  let weightedGames = 0;
  let recentGames = 0;
  const recentCutoff = now - 30 * DAY_MS;
  for (const item of historical) {
    if (item.gameCreation > latestGameAt) latestGameAt = item.gameCreation;
    weightedGames += 2 ** (-Math.max(0, (now - item.gameCreation) / DAY_MS) / 30);
    if (item.gameCreation >= recentCutoff) recentGames += 1;
  }
  return { now, historical, ids, latestGameAt, weightedGames, recentGames, recentCutoff };
}

/** 封顶证据场数随组合规模缩放：size=2 需 ≥4，size=5 需 ≥10。 */
const weightedGamesCap = (groupSize: number): number => Math.max(4, groupSize * 2);
/** 最小成员频次封顶：size=2 需 ≥3，size=5 需 ≥7.5。 */
const memberFrequencyCap = (groupSize: number): number => Math.max(3, groupSize * 1.5);

/**
 * 可解释的证据强度，不代表经过校准的组队概率；胜负和举报均不参与。
 *
 * 三层稳定性设计，避免"4 黑 + 1 路人"或单场路人把整组分数错扣：
 *
 * 1. **consecutive**：保留为"窗口内最长连续前缀"，反映真正的连续活动。
 * 2. **windowRatio**：窗口内 evidence 占总观察数的比例。路人场不再是 0 分。
 * 3. **weightedGames** 与 **consecutive** 都按 groupSize 缩放，size=2 不会无意义地压过 size=5。
 * 4. **minMemberFrequency**：组合内每位成员作为同队成员出现的最少场次；
 *    路人只同队 1-2 场时，size=5 组合该项封顶 ~13%，size=4 子组合会自然胜出。
 */
export const scorePartyEvidence = (
  members: RecentSumInfo[],
  evidence: PartyEvidence[],
  observedGames: NormalizedHistoryGame[],
  now: number,
  /** 该组合每位成员作为同队成员出现的最少场次。调用方传 undefined 时回退到 historical.length。 */
  minMemberFrequency?: number,
  index = indexObservations(members, observedGames),
) => {
  const mask = members.reduce((value, p) => value | index.bits.get(p.puuid)!, 0);
  let summary = index.summaries.get(evidence);
  if (!summary || summary.now !== now) {
    summary = summarizeEvidence(evidence, now);
    index.summaries.set(evidence, summary);
  }
  const { historical, ids, latestGameAt, weightedGames, recentGames, recentCutoff } = summary;
  const age = latestGameAt ? Math.max(0, (now - latestGameAt) / DAY_MS) : Infinity;
  const decay = 2 ** (-age / 30);
  let opposedGames = 0;
  let observed = 0, complete = 0, recentObserved = 0, consecutive = 0, shared = 0, strong = 0;
  for (const item of index.timeline) {
    if (!(item.present & mask)) continue;
    observed++;
    if ((item.strong & mask) === mask && ((item.blue | item.red) & mask) === mask &&
        (item.blue & mask) && (item.red & mask)) opposedGames++;
    if (item.complete) complete++;
    if (item.game.gameCreation >= recentCutoff) recentObserved++;
    if (!ids.has(item.game.gameId)) continue;
    shared++;
    if (consecutive + 1 === observed) consecutive++;
    for (let value = item.strong & mask; value; value &= value - 1) strong++;
  }
  const ratio = recentObserved ? Math.min(1, recentGames / recentObserved) : 0;
  const windowRatio = observed ? shared / observed : 0;
  const completeCoverage = observed ? complete / observed : 0;
  const identityCoverage = shared ? strong / (shared * members.length) : 0;
  const groupSize = Math.max(2, members.length);
  const weightedGamesCapValue = weightedGamesCap(groupSize);
  const memberFrequencyCapValue = memberFrequencyCap(groupSize);
  const effectiveMinFrequency = minMemberFrequency ?? historical.length;
  return {
    latestGameAt,
    recentGames,
    opposedGames,
    consecutiveGames: consecutive,
    stabilityScore: Math.round(
      40 * Math.min(weightedGames / weightedGamesCapValue, 1) +
      20 * ratio * decay +
      20 * Math.min(
        0.5 * Math.min(consecutive / 5, 1) + 0.5 * windowRatio,
        1,
      ) * decay +
      20 * Math.min(effectiveMinFrequency / memberFrequencyCapValue, 1) * decay,
    ),
    confidenceScore: Math.round(60 * Math.min(historical.length / 10, 1) +
      20 * completeCoverage + 20 * identityCoverage),
    completeCoverage: Math.round(completeCoverage * 100),
    identityCoverage: Math.round(identityCoverage * 100),
  };
};

/** Wilson 95% 下界避免少数连胜被渲染成高胜率警报。 */
export const hasHighWinRateEvidence = (wins: number, games: number): boolean => {
  if (games < 10 || wins / games < 0.65) return false;
  const z = 1.96, p = wins / games;
  const lower = (p + z * z / (2 * games) -
    z * Math.sqrt(p * (1 - p) / games + z * z / (4 * games * games))) / (1 + z * z / games);
  return lower > 0.5;
};