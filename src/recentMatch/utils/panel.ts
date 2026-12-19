import type { RecentSumInfo, RecentAllSumInfo, PartyGroupAnalysis } from "@/shared/types/queryTypes";
import type { CachedSessionPlayerPick } from "@/shared/services/db/databaseCache";
import { getChampionImageUrl } from "@/utils/championImage";

export function teamWinRate(players: RecentSumInfo[]) {
    let wins = 0, games = 0, sum = 0, samples = 0;
    for (const player of players) {
        const recent = player.matchList.slice(0,20);
        if (!recent.length) continue;
        const won = recent.filter(g => g.isWin).length;
        wins += won; games += recent.length; samples++;
        sum += won / recent.length;
    }
    return { wins, games, rate: samples ? 100 * sum / samples : null };
}
export function fourPlusOne(group: PartyGroupAnalysis, roster: RecentSumInfo[], candidates: PartyGroupAnalysis[]) {
    if (roster.length !== 5 || group.members.length !== 4 || group.games < 3) return false;
    const team = new Set(roster.map(p => p.puuid));
    if (!group.members.every(p => team.has(p.puuid))) return false;
    const five = candidates.find(g => g.members.length === 5 && g.members.every(p => team.has(p.puuid)));
    return (group.fullTeamGames ?? five?.games ?? 0) <= 1;
}
export function replayRoster(gameId: number, queueId: number, picks: CachedSessionPlayerPick[], self?: string): RecentAllSumInfo | null {
    const roster = picks.filter(p => p.puuid && (p.teamId === 100 || p.teamId === 200));
    const friend = roster.find(p => p.puuid === self)?.teamId ?? 100;
    const side = (ally: boolean) => roster.filter(p => (p.teamId === friend) === ally).map((p,i) => ({
        puuid: p.puuid, summonerId: p.summonerId || 0, summonerName: p.gameName || p.summonerName || p.puuid,
        champId: p.championId || 0, championUrl: getChampionImageUrl(p.championId || 0), teamParticipantId: i, matchList: [],
    }));
    const friendList = side(true), enemyList = side(false);
    return friendList.length === 5 && enemyList.length === 5 ? { friendList, enemyList, queueId, currentGameId: gameId } : null;
}

export async function resolvePanelRoster(id: number | null, replay: (id: number) => Promise<RecentAllSumInfo | null>, live: () => Promise<RecentAllSumInfo | null>) {
    return id ? replay(id) : live();
}
