import type {
  PartyGroupAnalysis,
  RecentMatchLoadingState,
  RecentSumInfo,
} from "./analysis";
import type { SummonerDetailInfo } from "./match";

export type MatchBoardVariant = "postgame" | "scouting" | "compact-drawer";

export type PostgameMetricKey =
  | "totalDamageDealtToChampions"
  | "totalDamageTaken"
  | "goldEarned"
  | "visionScore"
  | "totalMinionsKilled";

export interface PartyVisualMeta {
  groupKey: string;
  ordinal: number;
  colorVar: string;
  kindLabel: string;
  memberCount: number;
  isFourPlusOne: boolean;
}

export interface MatchBoardPostgameProps {
  variant: "postgame" | "compact-drawer";
  gameId?: number;
  queueId: number;
  headerInfo: string[];
  teamOne: SummonerDetailInfo[];
  teamTwo: SummonerDetailInfo[];
  focusSummonerId: number;
  selectedMetric: PostgameMetricKey;
  partyGroups: PartyGroupAnalysis[];
  allowNavigation: boolean;
}

export interface MatchBoardScoutingProps {
  variant: "scouting";
  queueId: number;
  replayGameId: number | null;
  allyPlayers: RecentSumInfo[];
  enemyPlayers: RecentSumInfo[];
  allyPartyGroups: PartyGroupAnalysis[];
  enemyPartyGroups: PartyGroupAnalysis[];
  analysisLoading: boolean;
  loadingState: RecentMatchLoadingState;
}
