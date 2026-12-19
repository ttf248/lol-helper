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
  return { analyses, network: buildNetworkAnalysis(...teams, snapshots) };
}
