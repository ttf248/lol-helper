import { HISTORY_PANEL_PREVIEW_COUNT } from "@/shared/domain/historyConfig";
import { HistoryCoverageInfo, PlayerModerationInfo, RecentSumInfo } from "@/shared/types/queryTypes";
import type { MatchHistoryGame } from "@/lcu/aboutMatch";
import { GamesBySgp } from "@/lcu/types/queryMatchSgpGameTypes";
import { Games } from "@/lcu/types/queryMatchLcuTypes";
import { MatchModeKey, isModeQueue } from "@/shared/domain/matchMode";
import { findPlayerParticipant } from "@/shared/domain/history/participantLookup";
import { historyGameQuality, mergeHistoryGames } from "@/shared/domain/history/historyData";

export const RECENT_DEFAULT_GAME_COUNT = HISTORY_PANEL_PREVIEW_COUNT;

export const RECENT_ACTIVITY_DAYS = 30;

export const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * 对局内开黑初筛窗口：当前对局 + 最近 4 场已结束对局。
 * 同队次数至少 3 次才进入历史分析；历史分析通道仍会独立保留。
 */
export const PARTY_RECENT_MATCH_COUNT = 5;

export const PARTY_RECENT_MIN_TEAM_GAMES = 3;

export const CURRENT_MATCH_SOURCE = "current-match";

export interface NormalizedHistoryParticipant {
  puuid: string;
  summonerId?: number;
  summonerName?: string;
  /** Riot ID 的游戏昵称，不使用 PUUID 作为展示名。 */
  gameName?: string;
  tagLine?: string;
  teamId: number;
  championId: number;
  position: string;
  kills: number;
  deaths: number;
  assists: number;
  win: boolean;
}

// LCU / SGP / 内联 participantIdentities 三种来源的并集形状。
// 只列出归一化链路会读取的字段，其余一概忽略。
interface RawParticipantStats {
  kills?: unknown;
  deaths?: unknown;
  assists?: unknown;
  win?: unknown;
}

interface RawIdentityPlayer {
  puuid?: unknown;
  summonerId?: unknown;
  summonerName?: unknown;
  gameName?: unknown;
  tagLine?: unknown;
}

interface RawParticipant {
  puuid?: unknown;
  summonerId?: unknown;
  summonerName?: unknown;
  gameName?: unknown;
  tagLine?: unknown;
  riotIdGameName?: unknown;
  riotIdTagline?: unknown;
  teamId?: unknown;
  championId?: unknown;
  participantId?: unknown;
  individualPosition?: unknown;
  teamPosition?: unknown;
  role?: unknown;
  lane?: unknown;
  timeline?: {
    role?: unknown;
    lane?: unknown;
  };
  stats?: RawParticipantStats;
}

interface RawParticipantIdentity {
  participantId: number;
  player: RawIdentityPlayer;
}

export interface NormalizedHistoryGame {
  detailAvailable?: boolean;
  gameId: number;
  gameCreation: number;
  queueId: number;
  participants: NormalizedHistoryParticipant[];
  source?: string;
}

export interface PlayerHistorySnapshot {
  puuid: string;
  games: Map<number, NormalizedHistoryGame>;
  source: string;
  sourceEndpoints: string[];
  complete: boolean;
  dataCoverage?: HistoryCoverageInfo;
  /** 本次面板生命周期已成功刷新历史摘要；缓存本身不证明窗口最新。 */
  recentHistoryVerified?: boolean;
}

export interface RecentAnalysisProgress {
  stage: "cache" | "recent" | "full" | "done";
  completed: number;
  total: number;
  message: string;
}

export const asNumber = (value: unknown, fallback = 0): number => {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : fallback;
};

const asOptionalNumber = (value: unknown): number | undefined => {
  if (value === undefined || value === null || value === "") {
    return undefined;
  }
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : undefined;
};

export const roundRate = (wins: number, games: number): number | null =>
  games > 0 ? Math.round((wins / games) * 1000) / 10 : null;

const normalizePosition = (rawPosition: unknown): string => {
  const value = String(rawPosition || "").trim().toUpperCase();
  switch (value) {
    case "TOP":
      return "TOP";
    case "JUNGLE":
    case "JG":
      return "JUNGLE";
    case "MIDDLE":
    case "MID":
      return "MIDDLE";
    case "BOTTOM":
    case "BOT":
    case "ADC":
    case "DUO_CARRY":
      return "BOTTOM";
    case "SUPPORT":
    case "UTILITY":
    case "DUO_SUPPORT":
      return "SUPPORT";
    default:
      return "UNKNOWN";
  }
};

const getPosition = (participant: RawParticipant): string => {
  const lcuTimeline = participant?.timeline;
  const candidates = [
    participant?.individualPosition,
    participant?.teamPosition,
    participant?.role,
    participant?.lane,
    lcuTimeline?.role,
    lcuTimeline?.lane,
  ].filter((value) => {
    const normalized = String(value || "").trim().toUpperCase();
    return normalized && normalized !== "INVALID" && normalized !== "NONE";
  });
  for (const candidate of candidates) {
    const normalized = normalizePosition(candidate);
    if (normalized !== "UNKNOWN") {
      return normalized;
    }
  }
  return "UNKNOWN";
};

const normalizeIdentityName = (name: unknown): string =>
  String(name || "").trim().toLocaleLowerCase();

export const normalizedText = (value: unknown): string | undefined => {
  const text = String(value ?? "").trim();
  return text || undefined;
};

/**
 * LCU 使用 gameName/tagLine，SGP 使用 riotIdGameName/riotIdTagline，
 * 老接口才可能只提供 summonerName。统一成可读的 Riot 游戏昵称，
 * 绝不把 PUUID 当成用户名称写入分析结果。
 */
const getParticipantDisplayName = (
  participant: RawParticipant,
  identityPlayer?: RawIdentityPlayer,
): { gameName?: string; tagLine?: string; summonerName?: string } => {
  const gameName = normalizedText(
    participant?.gameName ??
      participant?.riotIdGameName ??
      identityPlayer?.gameName,
  );
  const tagLine = normalizedText(
    participant?.tagLine ??
      participant?.riotIdTagline ??
      identityPlayer?.tagLine,
  );
  const legacyName = normalizedText(
    participant?.summonerName ?? identityPlayer?.summonerName,
  );
  if (gameName) {
    const hasTagLine = tagLine &&
      gameName.toLocaleLowerCase().endsWith(`#${tagLine.toLocaleLowerCase()}`);
    return {
      gameName,
      tagLine,
      summonerName: hasTagLine ? gameName : `${gameName}${tagLine ? `#${tagLine}` : ""}`,
    };
  }
  return { summonerName: legacyName };
};

const getIdentityKey = (
  puuid: unknown,
  summonerId: number | undefined,
  summonerName: unknown,
): string => {
  const normalizedPuuid = String(puuid || "").trim();
  if (normalizedPuuid) return normalizedPuuid;
  if (summonerId !== undefined && summonerId > 0) {
    return `summoner-id:${summonerId}`;
  }
  const normalizedName = normalizeIdentityName(summonerName);
  return normalizedName ? `summoner-name:${normalizedName}` : "";
};

const participantStats = (
  participant: RawParticipant,
  stats: RawParticipantStats | RawParticipant | undefined,
  identity?: RawParticipantIdentity,
): NormalizedHistoryParticipant | null => {
  const identityPlayer = identity?.player;
  const summonerId = asOptionalNumber(
    participant?.summonerId ?? identityPlayer?.summonerId,
  );
  const display = getParticipantDisplayName(participant, identityPlayer);
  const summonerName = display.summonerName;
  const puuid = getIdentityKey(
    participant?.puuid || identityPlayer?.puuid,
    summonerId,
    summonerName,
  );
  if (!puuid) {
    return null;
  }

  // LCU 的 stats 嵌在 participant.stats，SGP / 纯 participants 模式下
  // 直接挂在 participant 上。两种情况分别取后再走统一归一化。
  const source = (stats && typeof stats === "object" && "kills" in stats
    ? stats
    : participant) as RawParticipantStats;
  return {
    puuid,
    summonerId,
    summonerName,
    gameName: display.gameName,
    tagLine: display.tagLine,
    teamId: asNumber(participant?.teamId),
    championId: asNumber(participant?.championId),
    position: getPosition(participant),
    kills: asNumber(source?.kills),
    deaths: asNumber(source?.deaths),
    assists: asNumber(source?.assists),
    win: Boolean(source?.win),
  };
};

export const combinations = <T>(items: T[], size: number): T[][] => {
  if (size === 0) return [[]];
  if (items.length < size) return [];
  if (size === 1) return items.map((item) => [item]);
  const result: T[][] = [];
  for (let index = 0; index <= items.length - size; index++) {
    for (const tail of combinations(items.slice(index + 1), size - 1)) {
      result.push([items[index], ...tail]);
    }
  }
  return result;
};

/** 将 LCU/SGP 的不同 participant 结构转换成分析层使用的统一结构。 */
export const normalizeHistoryGame = (
  game: MatchHistoryGame,
  source = "interface",
): NormalizedHistoryGame | null => {
  if (
    !game ||
    typeof game.gameId !== "number" ||
    typeof game.gameCreation !== "number" ||
    !Array.isArray(game.participants)
  ) {
    return null;
  }

  const participants = (game as GamesBySgp).participants
    .map((participant: RawParticipant) => {
      if ("participantIdentities" in game) {
        const identity = (game as Games).participantIdentities?.find(
          (item: RawParticipantIdentity) =>
            item.participantId === participant.participantId,
        );
        return participantStats(participant, participant.stats, identity);
      }
      return participantStats(participant, participant);
    })
    .filter(
      (participant): participant is NormalizedHistoryParticipant =>
        participant !== null,
    );

  if (participants.length === 0) {
    return null;
  }

  return {
    gameId: game.gameId,
    gameCreation: game.gameCreation,
    queueId: game.queueId,
    participants,
    source,
  };
};

export const uniqueGames = (
  games: MatchHistoryGame[],
  modeKey: MatchModeKey,
  player: RecentSumInfo,
  source = "interface",
): Map<number, NormalizedHistoryGame> => {
  const result = new Map<number, NormalizedHistoryGame>();
  for (const rawGame of games) {
    if (!isModeQueue(rawGame.queueId, modeKey)) {
      continue;
    }
    const game = normalizeHistoryGame(rawGame, source);
    if (!game || !findPlayerParticipant(game, player)) {
      continue;
    }
    result.set(game.gameId, game);
  }
  return new Map(
    Array.from(result.entries()).sort(
      ([, left], [, right]) => right.gameCreation - left.gameCreation,
    ),
  );
};

export const sortGames = (games: NormalizedHistoryGame[]) =>
  mergeHistoryGames([], games, Math.max(games.length, 1)).games;

// 只有同一局至少包含一支完整队伍时，才能用于同队/对手关系分析。
// 普通战绩接口可能只缓存目标玩家一个 participant，这种数据仍可计算
// 个人胜率，但不能误判为“没有共同对局”。
export const hasParticipantRoster = (games: NormalizedHistoryGame[]): boolean =>
  games.length > 0 &&
  games.every((game) => historyGameQuality(game) === "complete");

export const emptyModeration = (): PlayerModerationInfo => ({
  available: false,
  marked: false,
  reportCount: 0,
  blacklistCount: 0,
  positiveCount: 0,
  records: [],
});
