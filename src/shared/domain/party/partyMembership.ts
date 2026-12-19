import type { NormalizedHistoryGame } from "@/shared/domain/history/analysisHistory";
import type { RecentSumInfo } from "@/shared/types/queryTypes";
import { findPlayerParticipant } from "@/shared/domain/history/participantLookup";
import { Lru } from "@/utils/lru";

// 按阵容复用掩码，避免在每场对局中重复存储阵容和子组字符串。
const cache = new Lru<string, WeakMap<NormalizedHistoryGame, number[]>>(16);
let evaluatedGames = 0;
export const partyMembershipStats = () => ({ evaluatedGames });
export const clearPartyMembershipCache = () => { cache.clear(); evaluatedGames = 0; };

/** 每个不可变比赛版本只匹配一次阵容，补齐时仅重新计算变化的比赛。 */
export const buildPartyMembership = (
  players: RecentSumInfo[], games: ReadonlyMap<number, NormalizedHistoryGame>,
): Map<string, number[]> => {
  if (players.length > 10) throw new RangeError("Unsupported roster size");
  const ordered = players.slice().sort((a, b) => a.puuid.localeCompare(b.puuid));
  const rosterKey = JSON.stringify(ordered.map(p => [p.puuid, p.summonerId, p.summonerName]));
  let byGame = cache.get(rosterKey);
  if (!byGame) {
    byGame = new WeakMap();
    cache.set(rosterKey, byGame);
  }
  const matches: number[][] = [];
  for (const game of games.values()) {
    let groups = byGame.get(game);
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
          let unique = true;
          for (let i = 0; i < found.length; i++) {
            if (!(bits & (1 << i))) continue;
            for (let j = 0; j < i; j++) {
              if ((bits & (1 << j)) && found[i] === found[j]) unique = false;
            }
          }
          if (unique) groups.push(bits);
        }
      }
      byGame.set(game, groups);
    }
    for (const mask of groups) {
      (matches[mask] ??= []).push(game.gameId);
    }
  }
  const result = new Map<string, number[]>();
  matches.forEach((ids, mask) => {
    const key = ordered.filter((_, i) => mask & (1 << i)).map(player => player.puuid).sort().join("|");
    result.set(key, ids);
  });
  return result;
};
