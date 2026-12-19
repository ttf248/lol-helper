export interface TeamWinRateSummary {
  analyzedPlayers: number;
  totalPlayers: number;
  totalWins: number;
  totalGames: number;
  weightedWinRate: number | null;
  equalWeightWinRate: number | null;
  sampleSource: "analysis" | "preview" | "empty";
  totalKills?: number;
  totalGold?: number;
}

export interface PartyChipMeta {
  groupKey: string;
  title: string;
  detail: string;
}

export interface VisiblePlayerChip {
  key: string;
  label: string;
  detail: string;
  tone: "party" | "danger" | "warn" | "info";
}

interface MinimalMatchItem {
  gameId?: number;
  isWin?: boolean;
  gameCreation?: number;
}

interface MinimalPlayerInput {
  puuid?: string;
  matchList?: readonly MinimalMatchItem[];
  historyStatus?: {
    kind?: string;
    title?: string;
    detail?: string;
  };
  recentAnalysis?: {
    actualGames?: number;
    wins?: number;
    winRate?: number | null;
    moderation?: {
      marked?: boolean;
      reportCount?: number;
    };
  };
}

function dedupeMatches(
  matches: readonly MinimalMatchItem[],
  maxPreviewGames: number,
): MinimalMatchItem[] {
  const unique = new Map<string | number, MinimalMatchItem>();
  matches.forEach((match, index) => {
    const hasValidId =
      typeof match.gameId === "number" && Number.isFinite(match.gameId);
    const key = hasValidId ? match.gameId! : `__idx_${index}`;
    const prev = unique.get(key);
    if (!prev || Number(match.gameCreation || 0) > Number(prev.gameCreation || 0)) {
      unique.set(key, match);
    }
  });
  return Array.from(unique.values()).slice(0, maxPreviewGames);
}

/**
 * 统一计算团队胜率摘要（单一真实数据源）。
 * 优先采用每名玩家已就绪的 `recentAnalysis` 加权样本；
 * 尚未完成分析但已有 `matchList` 时，回退至按 gameId 去重的最近战绩预览，
 * 并通过 `sampleSource` 明确标识，消除顶栏与队内摘要口径分裂（如 —% 0/0 vs 46.8%）。
 */
export function computeTeamSummary(
  players: readonly MinimalPlayerInput[],
  options: { maxPreviewGames?: number } = {},
): TeamWinRateSummary {
  const maxPreviewGames = options.maxPreviewGames ?? 20;
  let analyzedPlayers = 0;
  let totalWins = 0;
  let totalGames = 0;
  let rateSum = 0;
  let usedAnalysis = false;
  let usedPreview = false;

  for (const player of players) {
    const analysis = player.recentAnalysis;
    const analysisGames = Number(analysis?.actualGames ?? 0);
    if (analysis && analysisGames > 0) {
      const wins = Math.max(0, Math.min(analysisGames, Number(analysis.wins ?? 0)));
      analyzedPlayers += 1;
      totalWins += wins;
      totalGames += analysisGames;
      rateSum += wins / analysisGames;
      usedAnalysis = true;
      continue;
    }

    const preview = Array.isArray(player.matchList)
      ? dedupeMatches(player.matchList, maxPreviewGames)
      : [];
    if (preview.length > 0) {
      const wins = preview.filter((g) => Boolean(g.isWin)).length;
      analyzedPlayers += 1;
      totalWins += wins;
      totalGames += preview.length;
      rateSum += wins / preview.length;
      usedPreview = true;
    }
  }

  return {
    analyzedPlayers,
    totalPlayers: players.length,
    totalWins,
    totalGames,
    weightedWinRate: totalGames > 0 ? (totalWins / totalGames) * 100 : null,
    equalWeightWinRate:
      analyzedPlayers > 0 ? (rateSum / analyzedPlayers) * 100 : null,
    sampleSource: usedAnalysis ? "analysis" : usedPreview ? "preview" : "empty",
  };
}

/**
 * 计算玩家卡片上应展示的真实信号芯片。
 * 默认在全景分析中抑制正常命中 `cache-fallback` 的“本地缓存”重复黄标，
 * 仅保留错误/身份不匹配/无数据/同队小组/黑名单/举报等高信噪比信息。
 */
export function resolveVisiblePlayerChips(
  player: MinimalPlayerInput,
  partyMeta: PartyChipMeta | null,
  options: { suppressCacheFallback?: boolean; statusLabel?: (kind: string, title?: string) => string } = {},
): VisiblePlayerChip[] {
  const chips: VisiblePlayerChip[] = [];
  const suppressCacheFallback = options.suppressCacheFallback ?? true;
  const status = player.historyStatus;

  if (status && status.kind && status.kind !== "ready") {
    const isCacheFallback = status.kind === "cache-fallback";
    if (!suppressCacheFallback || !isCacheFallback) {
      const label = options.statusLabel
        ? options.statusLabel(status.kind, status.title)
        : status.title || status.kind;
      const tone: VisiblePlayerChip["tone"] =
        status.kind === "error" || status.kind === "identity-mismatch"
          ? "danger"
          : isCacheFallback
            ? "warn"
            : "info";
      chips.push({
        key: `status-${status.kind}`,
        label,
        detail: status.detail || label,
        tone,
      });
    }
  }

  if (partyMeta) {
    chips.push({
      key: `party-${partyMeta.groupKey}`,
      label: partyMeta.title,
      detail: partyMeta.detail,
      tone: "party",
    });
  }

  const moderation = player.recentAnalysis?.moderation;
  if (moderation?.reportCount) {
    const label = moderation.marked ? "黑名单" : "举报";
    chips.push({
      key: moderation.marked ? "moderation-blacklist" : "moderation-report",
      label,
      detail: `${label} · ${moderation.reportCount} 次举报`,
      tone: moderation.marked ? "danger" : "warn",
    });
  }

  return chips;
}

/** 以 10 场五五开为先验。原始胜率仅用于展示，同胜率不因样本量拉开标签。 */
export function selectTeamHighlights<T extends MinimalPlayerInput>(players: readonly T[]) {
  const rows = players.flatMap(player => {
    const a = player.recentAnalysis;
    const n = a?.actualGames ?? 0;
    if (n < 5 || !Number.isFinite(a?.wins)) return [];
    const wins = a!.wins!;
    return [{ player, rate: wins / n, score: (wins + 5) / (n + 10) }];
  }).sort((a, b) => b.score - a.score);
  if (rows.length < 2) return { best: null, risk: null };
  const mean = rows.reduce((sum, r) => sum + r.score, 0) / rows.length;
  const rawMean = rows.reduce((sum, r) => sum + r.rate, 0) / rows.length;
  const top = rows[0], last = rows[rows.length - 1];
  return {
    best: top.score >= Math.max(0.55, mean + 0.05) && top.rate >= rawMean + 0.05 ? top.player : null,
    risk: last.score <= Math.min(0.45, mean - 0.05) && last.rate <= rawMean - 0.05 ? last.player : null,
  };
}

export function formStats(matches: readonly {isWin: boolean; kills: number; deaths: number; assists: number}[]) {
  const recent = matches.slice(0, 20);
  let kills = 0, deaths = 0, assists = 0, streak = 0;
  recent.forEach((match, i) => {
    kills += match.kills;
    deaths += match.deaths;
    assists += match.assists;
    if (i === streak && match.isWin === recent[0].isWin) streak++;
  });
  return {
    kda: recent.length ? ((kills + assists) / Math.max(1, deaths)).toFixed(1) : "—",
    streak: streak > 1 ? String(streak) + (recent[0].isWin ? "连胜" : "连败") : "",
  };
}

export function recentTeamSummary(players: readonly MinimalPlayerInput[]) {
  return computeTeamSummary(players.map(({ matchList }) => ({ matchList })));
}
