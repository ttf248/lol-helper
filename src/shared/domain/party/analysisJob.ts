import type { NormalizedHistoryGame, PlayerHistorySnapshot } from "@/shared/domain/history/analysisHistory";
import type { RecentSumInfo, RecentNetworkAnalysis, PlayerRecentAnalysis } from "@/shared/types/queryTypes";
import { applyTeamAnalysis, buildNetworkAnalysis } from "@/shared/domain/party/teamAnalysis";

export type AnalysisJob = {
  teams: [RecentSumInfo[], RecentSumInfo[]];
  snapshots: Map<string, PlayerHistorySnapshot>;
  evidence: readonly [Map<number, NormalizedHistoryGame>, Map<number, NormalizedHistoryGame>];
  queueId: number;
  gameId: number;
};
export type AnalysisResult = {
  analyses: Map<string, PlayerRecentAnalysis>;
  network: RecentNetworkAnalysis;
};
export function analyze(job: AnalysisJob): AnalysisResult {
  const { teams, snapshots, evidence, queueId, gameId } = job;
  applyTeamAnalysis(...teams, snapshots, new Map(), queueId, gameId, evidence);
  const analyses = new Map<string, PlayerRecentAnalysis>();
  for (const player of teams.flat()) {
    if (player.recentAnalysis) analyses.set(player.puuid, player.recentAnalysis);
  }
  return { analyses, network: buildNetworkAnalysis(...teams, snapshots, gameId) };
}

// 一次面板加载内串行执行初筛与补全。相同 gameId 可有多种质量版本，按玩家和对象引用复用。
export function packJob(job: AnalysisJob, previous?: AnalysisJob) {
  const snapshots = Array.from(job.snapshots, ([puuid, {games, ...meta}]) => {
    const known = previous?.snapshots.get(puuid)?.games;
    const entries = Array.from(games, ([id, game]) => known?.get(id) === game ? id : game);
    return { puuid, meta, entries };
  });
  return { ...job, snapshots, evidence: previous?.evidence === job.evidence ? undefined : job.evidence };
}

export function unpackJob(packet: ReturnType<typeof packJob>, previous?: AnalysisJob): AnalysisJob {
  const evidence = packet.evidence ?? previous?.evidence;
  if (!evidence) throw new Error("Missing initial team evidence");
  const snapshots: AnalysisJob["snapshots"] = new Map();
  for (const {puuid, meta, entries} of packet.snapshots) {
    const previousGames = previous?.snapshots.get(puuid)?.games;
    // 只有对局版本和迭代顺序都不变时，才能沿用个人统计。
    if (previousGames && previousGames.size === entries.length) {
      const ids = previousGames.keys();
      if (entries.every(entry => typeof entry === "number" && ids.next().value === entry)) {
        snapshots.set(puuid, { ...meta, games: previousGames });
        continue;
      }
    }
    const games = new Map<number, NormalizedHistoryGame>();
    for (const item of entries) {
      const game = typeof item === "number" ? previousGames?.get(item) : item;
      if (!game) throw new Error("Missing previous history game");
      games.set(game.gameId, game);
    }
    snapshots.set(puuid, { ...meta, games });
  }
  return { ...packet, snapshots, evidence };
}
