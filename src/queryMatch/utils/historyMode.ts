import { modeForQueue, type MatchModeKey } from "@/shared/domain/matchMode";
import type { RecentSumInfo } from "@/shared/types/queryTypes";

/** Pick the history mode matching the player's newest supported match. */
export const inferHistoryMode = (
  player: Pick<RecentSumInfo, "matchList">,
): MatchModeKey => {
  for (const match of player.matchList || []) {
    const queueId = Number(match.queueId);
    if (!Number.isFinite(queueId)) continue;

    const mode = modeForQueue(queueId);
    if (mode !== "other") return mode;
  }

  return "match";
};
