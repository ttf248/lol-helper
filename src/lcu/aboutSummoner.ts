import { TencentRsoPlatformId } from "@/resources/areaList";
import { assetUrl } from "@/utils/assetUrl";
import { initLcuStatus, lcuStatus } from "@/utils/lcuStatus";
import { readLocalSumInfo } from "@/utils/localSumInfo";
import { invokeLcu } from "./index";
import {
	lcuSummonerInfo,
	summonerInfo,
} from "./types/SummonerTypes";
import {
	cacheSummoner,
	getCachedSummonerById,
	getAppState, setAppState, getCachedSummonerFallback, searchCachedSummoners,
	summonerRowToLcuInfo,
} from "@/shared/services/db/databaseCache";

const buildSummonerInfo = (info: lcuSummonerInfo): summonerInfo => {
	const xpRatio =
		info.xpUntilNextLevel > 0
			? (info.xpSinceLastLevel / info.xpUntilNextLevel) * 100
			: 0;
	const xp = Number.isFinite(xpRatio)
		? Math.min(100, Math.max(0, Math.trunc(xpRatio)))
		: 0;

	return {
		privacy: info.privacy,
		puuid: info.puuid,
		tagLine: info.tagLine,
		name:
			info.gameName ||
			info.displayName ||
			info.internalName,
		currentId: info.summonerId,
		lv: info.summonerLevel ? "Lv " + info.summonerLevel : "离线档案",
		xp,
		imgUrl: assetUrl("usericon", `${info.profileIconId}.png`),
	};
};

const normalizeLookupName = (value: string | null | undefined) =>
	(value || "").trim().toLocaleLowerCase();

const cachedSummonerMatchesName = (
	row: {
		gameName?: string | null;
		tagLine?: string | null;
		displayName?: string | null;
		internalName?: string | null;
		summonerName?: string | null;
	},
	requestedName: string,
) => {
	const requested = normalizeLookupName(requestedName);
	if (!requested) return false;
	const riotId =
		row.gameName && row.tagLine
			? `${row.gameName}#${row.tagLine}`
			: "";
	return [
		riotId,
		row.gameName,
		row.displayName,
		row.internalName,
		row.summonerName,
	].some((candidate) => normalizeLookupName(candidate) === requested);
};

// 查询本地召唤师信息
export const querySummonerInfo = async (
	summonerId?: number | string,
	summonerName?: string,
    puuid?: string,
    requireLive = false,
): Promise<summonerInfo | null> => {
    await initLcuStatus();
    const id = Number(summonerId) || 0;
    const isLocal = !id && !summonerName && !puuid;
    if (!isLocal) {
        let cached = puuid ? await getCachedSummonerFallback(puuid) : null;
        if (!cached && id) cached = await getCachedSummonerById(id) ?? await getCachedSummonerFallback(undefined, id);
        if (!cached && summonerName) {
            const rows = await searchCachedSummoners(summonerName);
            const row = rows.find(row => cachedSummonerMatchesName(row, summonerName));
            if (row) cached = await getCachedSummonerFallback(row.puuid);
        }
        if (cached) return buildSummonerInfo(summonerRowToLcuInfo(cached));
    }
    if (lcuStatus.connected) {
        const endpoint = isLocal ? "/lol-summoner/v1/current-summoner"
            : id ? `/lol-summoner/v1/summoners/${id}`
            : puuid ? `/lol-summoner/v2/summoners/puuid/${encodeURIComponent(puuid)}`
            : `/lol-summoner/v1/summoners?${new URLSearchParams({ name: summonerName!.trim() })}`;
        const {generation, accountRevision} = lcuStatus;
        const info = await invokeLcu<lcuSummonerInfo>("get", endpoint);
        if (info?.puuid && info.summonerId > 0 && lcuStatus.connected && generation === lcuStatus.generation && accountRevision === lcuStatus.accountRevision) {
            if (isLocal) {
                const previous = readLocalSumInfo();
                const region = lcuStatus.region || (previous.puuid === info.puuid ? previous.newPlatformId : "") || "";
                const identity = { name: info.gameName || info.displayName, summonerId: info.summonerId, puuid: info.puuid,
                    newPlatformId: region, platformId: TencentRsoPlatformId[region] || region };
                localStorage.setItem("sumInfo", JSON.stringify(identity));
                void setAppState("last_local_summoner", identity).catch(() => undefined);
            }
            await cacheSummoner(info);
            return buildSummonerInfo(info);
        }
    }
    if (!isLocal || requireLive) return null;
    const previous = readLocalSumInfo();
    let cached = previous.puuid ? await getCachedSummonerFallback(previous.puuid) : null;
    if (!cached) {
        const saved = await getAppState<typeof previous>("last_local_summoner");
        if (saved?.puuid) {
            cached = await getCachedSummonerFallback(saved.puuid);
            if (cached) localStorage.setItem("sumInfo", JSON.stringify(saved));
        }
    }
    cached ??= await getCachedSummonerFallback();
    if (!cached) return null;
    const profile = buildSummonerInfo(summonerRowToLcuInfo(cached));
    if (readLocalSumInfo().puuid !== profile.puuid) {
        localStorage.setItem("sumInfo", JSON.stringify({puuid: profile.puuid, name: profile.name, summonerId: profile.currentId}));
    }
    return profile;
};

export const querySummonerByPuuid = (puuid: string, fallbackName?: string) =>
    querySummonerInfo(undefined, fallbackName, puuid);
