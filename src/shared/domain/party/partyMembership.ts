import type { NormalizedHistoryGame } from "@/shared/domain/history/analysisHistory";
import type { RecentSumInfo } from "@/shared/types/queryTypes";
import { findPlayerParticipant } from "@/shared/domain/history/participantLookup";

let cache = new WeakMap<NormalizedHistoryGame, Map<string, string[]>>();
let evaluatedGames = 0;
export const partyMembershipStats = () => ({ evaluatedGames });
export const clearPartyMembershipCache = () => { cache = new WeakMap(); evaluatedGames = 0; };

/** 每个不可变比赛版本只匹配一次阵容，补齐时仅重新计算变化的比赛。 */
export const buildPartyMembership = (
  players: RecentSumInfo[], games: ReadonlyMap<number, NormalizedHistoryGame>,
): Map<string, number[]> => {
  if (players.length > 10) throw new RangeError("Unsupported roster size");
  const ordered = players.slice().sort((a, b) => a.puuid.localeCompare(b.puuid));
  const rosterKey = JSON.stringify(ordered.map(p => [p.puuid, p.summonerId, p.summonerName]));
  const result = new Map<string, number[]>();
  const keys = new Map<number, string>();
  for (const game of games.values()) {
    let rosters = cache.get(game);
    if (!rosters) { rosters = new Map(); cache.set(game, rosters); }
    let groups = rosters.get(rosterKey);
    if (!groups) {
      evaluatedGames++;
      groups = [];
      // 阵容是当前一队的至多五人。枚举各队掩码的子集，排除多个身份指向同一参与者的组合。
      const found = ordered.map(player => findPlayerParticipant(game, player));
      const teams = new Map<number, number>();
      found.forEach((p, i) => {
        if (p && p.teamId > 0) teams.set(p.teamId, (teams.get(p.teamId) ?? 0) | (1 << i));
      });
      for (const mask of teams.values()) {
        for (let bits = mask; bits; bits = (bits - 1) & mask) {
          if (!(bits & (bits - 1))) continue;
          const members: string[] = [];
          const cachedKey = keys.get(bits);
          let unique = true;
          for (let i = 0; i < found.length; i++) {
            if (!(bits & (1 << i))) continue;
            for (let j = 0; j < i; j++) {
              if ((bits & (1 << j)) && found[i] === found[j]) unique = false;
            }
            if (!cachedKey) members.push(ordered[i].puuid);
          }
          if (unique) {
            const key = cachedKey ?? members.sort().join("|");
            if (!cachedKey) keys.set(bits, key);
            groups.push(key);
          }
        }
      }
      rosters.set(rosterKey, groups);
    }
    for (const key of groups) {
      const ids = result.get(key);
      if (ids) ids.push(game.gameId);
      else result.set(key, [game.gameId]);
    }
  }
  return result;
};
