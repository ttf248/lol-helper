import { clearAnalysisSources, queueHydration } from "./analysisSources";
import { clearTeamAnalysis } from "./teamAnalysis";
import { PlayerModerationInfo, PlayerRecentAnalysis, RecentNetworkAnalysis, RecentSumInfo } from "@/recentMatch/utils/queryTypes";
import { emptyModeration, hasParticipantRoster, sortGames, type NormalizedHistoryGame, type PlayerHistorySnapshot, type RecentAnalysisProgress, uniqueGames } from "./analysisHistory";
import { HISTORY_CONCURRENCY, historyKey, hydratePlayerQueueHistory, loadModerationMap, loadPlayerHistory, mapWithConcurrency, type PlayerAnalysisProgressHandler, type QueueHydrationResult } from "./analysisSources";
import { clearParticipantLookupCache, findPlayerParticipant, participantMatchesPlayer } from "@/recentMatch/utils/participantLookup";
import { buildOpponentStats, buildPlayerAnalysis, buildPlayerPartyGroups, buildTeammateSynergy, participantToRecentPlayer } from "./playerAndPartyStats";
import { applyTeamAnalysis, buildNetworkAnalysis } from "./teamAnalysis";
import { MatchModeKey, modeForQueue } from "@/recentMatch/utils/matchMode";
import { cacheHistory, getCachedHistory, getCachedPlayerSummary, getCachedTeamHistory, getDatabaseCacheRevision } from "@/recentMatch/utils/databaseCache";
import { logger } from "@/utils/logger";
import { HISTORY_CACHE_PAGE_SIZE, HISTORY_FRIEND_FALLBACK_LIMIT, HISTORY_PLAYER_MAX_GAMES } from "@/recentMatch/utils/historyConfig";
import { lcuStatus } from "@/utils/lcuStatus";
import { queryMatchHistoryFullWithSource } from "@/lcu/aboutMatch";
import { mergeHistoryGames } from "@/recentMatch/utils/historyData";
import { buildHistoryEvidence, clearHistoryEvidenceCache } from "@/recentMatch/utils/historyEvidence";
import { clearPartyMembershipCache } from "@/recentMatch/utils/partyMembership";

const computePlayerRelations = async (
  player: RecentSumInfo,
  snapshot: PlayerHistorySnapshot,
  baseAnalysis: PlayerRecentAnalysis,
  onProgress?: PlayerAnalysisProgressHandler,
  signal?: AbortSignal,
): Promise<PlayerRecentAnalysis> => {
  // 单个用户的默认面板也需要展示关系分析。历史详情已经包含每局的
  // participant，因此可以从同一份缓存构造共同对局快照，不必为每个队友
  // 再发起一次历史接口请求。
  const related = new Map<
    string,
    {
      player: RecentSumInfo;
      sameTeamGames: number;
      opposedGames: number;
      games: Map<number, NormalizedHistoryGame>;
      sourceEndpoints: string[];
    }
  >();
  let scannedGames = 0;
  for (const game of snapshot.games.values()) {
    if (++scannedGames % 100 === 0) {
      await new Promise<void>((resolve) => setTimeout(resolve, 0));
      checkAnalysisSignal(signal);
    }
    const ownParticipant = findPlayerParticipant(game, player);
    if (!ownParticipant || ownParticipant.teamId <= 0) continue;
    for (const participant of game.participants) {
      if (participant === ownParticipant || participantMatchesPlayer(participant, player)) continue;
      if (participant.teamId <= 0) continue;
      const existing = related.get(participant.puuid) || {
        player: participantToRecentPlayer(participant),
        sameTeamGames: 0,
        opposedGames: 0,
        games: new Map<number, NormalizedHistoryGame>(),
        sourceEndpoints: snapshot.sourceEndpoints,
      };
      existing.games.set(game.gameId, game);
      if (participant.teamId === ownParticipant.teamId) {
        existing.sameTeamGames += 1;
      } else {
        existing.opposedGames += 1;
      }
      related.set(participant.puuid, existing);
    }
  }

  onProgress?.({
    stage: "relations",
    completed: 1,
    total: 2,
    percentage: 82,
    message: `已扫描 ${snapshot.games.size} 场，正在统计同队与历史交手`,
  });

  const relatedEntries = Array.from(related.values());
  const partyPlayers = relatedEntries
    .filter((item) => item.sameTeamGames > 0)
    .sort((left, right) => right.sameTeamGames - left.sameTeamGames)
    .slice(0, 10)
    .map((item) => item.player);
  const opponentPlayers = relatedEntries
    .filter((item) => item.opposedGames > 0)
    .sort((left, right) => right.opposedGames - left.opposedGames)
    .slice(0, 10)
    .map((item) => item.player);
  const selectedPlayers = [
    player,
    ...partyPlayers,
    ...opponentPlayers.filter(
      (opponent) => !partyPlayers.some((item) => item.puuid === opponent.puuid),
    ),
  ];
  const snapshots = new Map<string, PlayerHistorySnapshot>([
    [player.puuid, snapshot],
  ]);
  selectedPlayers.slice(1).forEach((item) => {
    const itemSnapshot = related.get(item.puuid);
    if (itemSnapshot) {
      snapshots.set(item.puuid, {
        puuid: item.puuid,
        games: itemSnapshot.games,
        source: snapshot.source,
        sourceEndpoints: itemSnapshot.sourceEndpoints,
        complete: snapshot.complete,
      });
    }
  });
  checkAnalysisSignal(signal);
  const moderationMap = await loadModerationMap(selectedPlayers);
  checkAnalysisSignal(signal);

  onProgress?.({
    stage: "relations",
    completed: 2,
    total: 2,
    percentage: 94,
    message: `关系分析完成，正在合并 ${selectedPlayers.length} 名玩家的举报/黑名单记录`,
  });

  const playerAnalysis = buildPlayerAnalysis(
    player,
    snapshot,
    buildPlayerPartyGroups(player, snapshot, moderationMap),
    buildOpponentStats(player, opponentPlayers, snapshots, moderationMap),
    moderationMap.get(player.puuid) || emptyModeration(),
  );
  // 保留 baseAnalysis 中已经填好的指标字段（胜率、英雄、位置等），
  // 只覆盖由 computePlayerRelations 计算的关系字段。
  return {
    ...baseAnalysis,
    partyGroups: playerAnalysis.partyGroups,
    opponents: playerAnalysis.opponents,
    teammateSynergy: buildTeammateSynergy(player, snapshot, moderationMap),
    network: buildNetworkAnalysis(
      [player, ...partyPlayers.slice(0, 5)],
      opponentPlayers.slice(0, 5),
      snapshots,
    ),
    moderation: moderationMap.get(player.puuid) || emptyModeration(),
  };
};

/**
 * 首页"历史分析"专用入口：优先按 gameCreation DESC 读取 PostgreSQL
 * 本地缓存；发现参与者不完整时，补拉完整队伍并回写同一批对局。
 */
const playerAnalysisCache = new Map<string, {
  revision: number; fetchedAt: number; value: PlayerRecentAnalysis;
}>();

const hydrationAttempts = new Map<string, { fingerprint: string; attemptedAt: number }>();

const ANALYSIS_CACHE_TTL_MS = 5 * 60 * 1000;

const HYDRATION_RETRY_MS = 5 * 60 * 1000;

const checkAnalysisSignal = (signal?: AbortSignal) => {
  if (signal?.aborted) throw new DOMException("历史分析任务已取消", "AbortError");
};

export const loadPlayerCacheAnalysis = async (
  player: RecentSumInfo,
  modeKey: MatchModeKey,
  onProgress?: PlayerAnalysisProgressHandler,
  signal?: AbortSignal,
): Promise<PlayerRecentAnalysis> => {
  checkAnalysisSignal(signal);
  const key = `${player.puuid}|${modeKey}|${player.summonerName}`;
  const revision = getDatabaseCacheRevision();
  const cached = playerAnalysisCache.get(key);
  if (cached && cached.revision === revision && Date.now() - cached.fetchedAt < ANALYSIS_CACHE_TTL_MS) {
    onProgress?.({ stage: "done", completed: 1, total: 1, percentage: 100,
      message: `已复用历史分析：${cached.value.actualGames} 场`, analysis: cached.value });
    return cached.value;
  }
  const value = await computePlayerCacheAnalysis(player, modeKey, onProgress, signal);
  checkAnalysisSignal(signal);
  // 分析期间发生写入时不缓存结果，避免与并发新增数据混用。
  if (revision === getDatabaseCacheRevision()) {
    playerAnalysisCache.delete(key);
    playerAnalysisCache.set(key, { revision, fetchedAt: Date.now(), value });
    while (playerAnalysisCache.size > 12) {
      playerAnalysisCache.delete(playerAnalysisCache.keys().next().value!);
    }
  }
  return value;
};

const computePlayerCacheAnalysis = async (
  player: RecentSumInfo,
  modeKey: MatchModeKey,
  onProgress?: PlayerAnalysisProgressHandler,
  signal?: AbortSignal,
): Promise<PlayerRecentAnalysis> => {
  const startedAt = Date.now();
  logger.info({
    tag: "recent.analysis.cache_first",
    message: "首页历史分析发起（本地优先）",
    context: {
      purpose: "按 puuid + mode_key 全量读取本地缓存并做预定分析",
      puuid: player.puuid,
      summoner_id: player.summonerId ?? null,
      summoner_name: player.summonerName ?? null,
      mode_key: modeKey,
    },
  });

  const summary = await getCachedPlayerSummary(player.puuid, modeKey);
  checkAnalysisSignal(signal);
  const totalCached = summary.matches;

  onProgress?.({
    stage: "cache",
    completed: 0,
    total: Math.max(totalCached, 1),
    percentage: 10,
    message:
      totalCached > 0
        ? `本地缓存命中 ${totalCached} 场，正在分页读取`
        : "本地暂无缓存，等待首次同步",
  });

  // 按 PAGE=500 分页读取，避免单次 invoke 拉超过 PG 索引阈值的数据。
  const PAGE = HISTORY_CACHE_PAGE_SIZE;
  const collected: NormalizedHistoryGame[] = [];
  for (let offset = 0; offset < totalCached; offset += PAGE) {
    checkAnalysisSignal(signal);
    const limit = Math.min(PAGE, totalCached - offset);
    if (limit <= 0) break;
    const games = await getCachedHistory({
      puuid: player.puuid,
      modeKey,
      limit,
      offset,
    });
    checkAnalysisSignal(signal);
    collected.push(...games);
    if (games.length === 0) throw new Error("历史分页读取中断，请稍后刷新重试");
    onProgress?.({
      stage: "cache",
      completed: Math.min(collected.length, totalCached),
      total: Math.max(totalCached, 1),
      percentage:
        10 +
        Math.round((40 * Math.min(collected.length, totalCached)) / Math.max(totalCached, 1)),
      message: `已读取 ${collected.length}/${totalCached} 场`,
    });
  }

  // 把列表转成 PlayerHistorySnapshot。snapshot.source 固定为本地缓存。
  const gamesMap = new Map<number, NormalizedHistoryGame>();
  collected.forEach((game) => gamesMap.set(game.gameId, game));
  let snapshot: PlayerHistorySnapshot = {
    puuid: player.puuid,
    games: gamesMap,
    source: "PostgreSQL 本地缓存",
    sourceEndpoints: [],
    complete:
      gamesMap.size > 0 && hasParticipantRoster(Array.from(gamesMap.values())),
  };

  onProgress?.({
    stage: "personal",
    completed: snapshot.games.size,
    total: Math.max(totalCached, 1),
    percentage: 55,
    message: `已合并 ${gamesMap.size} 场本地缓存，准备个人统计`,
  });

  checkAnalysisSignal(signal);
  const personalAnalysis = buildPlayerAnalysis(
    player,
    snapshot,
    [],
    [],
    emptyModeration(),
  );
  onProgress?.({
    stage: "personal",
    completed: personalAnalysis.actualGames,
    total: Math.max(totalCached, 1),
    percentage: 70,
    message: `个人统计完成：${personalAnalysis.actualGames} 场`,
    analysis: personalAnalysis,
  });

  // 历史分析不能把“只含当前玩家的摘要缓存”当作完整数据。旧版本的
  // 冷启动同步已经把 498 场摘要写入 PG，所以这里在发现参与者不完整时
  // 主动补拉完整 participant；成功后立即回写同一批 gameId，后续分析和
  // 下一次打开页面都只需读取 PG。
  let relationBaseAnalysis = personalAnalysis;
  const hydrationKey = `${player.puuid}|${modeKey}`;
  const fingerprint = `${summary.matches}|${summary.completeMatches}|${summary.latestGameCreation}`;
  const previousAttempt = hydrationAttempts.get(hydrationKey);
  const recentGamesIncomplete = !hasParticipantRoster(collected.slice(0, HISTORY_PLAYER_MAX_GAMES));
  const shouldHydrate = !previousAttempt || previousAttempt.fingerprint !== fingerprint ||
    Date.now() - previousAttempt.attemptedAt >= HYDRATION_RETRY_MS;
  if (lcuStatus.connected && snapshot.games.size > 0 && recentGamesIncomplete && shouldHydrate) {
    checkAnalysisSignal(signal);
    hydrationAttempts.set(hydrationKey, { fingerprint, attemptedAt: Date.now() });
    if (hydrationAttempts.size > 100) hydrationAttempts.delete(hydrationAttempts.keys().next().value!);
    const hydrateStartedAt = Date.now();
    onProgress?.({
      stage: "full",
      completed: 0,
      total: 1,
      percentage: 74,
      message: `发现部分对局只有单人摘要，正在补齐最近 ${HISTORY_PLAYER_MAX_GAMES} 场参与者`,
    });
    logger.info({
      tag: "recent.analysis.cache_first",
      message: "本地历史参与者不完整，开始补齐",
      context: {
        purpose: "历史分析前补拉完整 participants 并回写 PostgreSQL",
        puuid: player.puuid,
        mode_key: modeKey,
        cached_games: snapshot.games.size,
        server_limit: HISTORY_PLAYER_MAX_GAMES,
      },
    });

    const fullResult = await queryMatchHistoryFullWithSource(
      player.puuid,
      0,
      HISTORY_PLAYER_MAX_GAMES,
    );
    checkAnalysisSignal(signal);
    const fullGames = uniqueGames(
      fullResult?.games ?? [],
      modeKey,
      player,
      fullResult?.source || "interface-full",
    );
    const merged = mergeHistoryGames(
      Array.from(snapshot.games.values()),
      Array.from(fullGames.values()),
      Math.max(snapshot.games.size + fullGames.size, HISTORY_CACHE_PAGE_SIZE),
      { puuid: player.puuid, modeKey },
    );
    const mergedMap = new Map(merged.games.map((game) => [game.gameId, game]));
    const hydratedComplete =
      mergedMap.size > 0 && hasParticipantRoster(Array.from(mergedMap.values()));

    if (fullGames.size > 0) {
      const source = fullResult?.source || "历史接口完整参与者";
      await cacheHistory({
        puuid: player.puuid,
        summonerId: player.summonerId,
        summonerName: player.summonerName,
        modeKey,
        source,
        games: Array.from(fullGames.values()),
      });
      checkAnalysisSignal(signal);
      snapshot = {
        ...snapshot,
        games: mergedMap,
        source,
        sourceEndpoints: fullResult?.endpoints || snapshot.sourceEndpoints,
        complete: hydratedComplete,
        dataCoverage: merged.coverage,
      };
      relationBaseAnalysis = buildPlayerAnalysis(
        player,
        snapshot,
        [],
        [],
        emptyModeration(),
      );
      onProgress?.({
        stage: "full",
        completed: 1,
        total: 1,
        percentage: 82,
        message: hydratedComplete
          ? `参与者补齐完成：${merged.games.length} 场可用于开黑分析`
          : `已补回 ${fullGames.size} 场，仍有部分历史缺少参与者`,
        analysis: relationBaseAnalysis,
      });
    } else {
      onProgress?.({
        stage: "full",
        completed: 1,
        total: 1,
        percentage: 82,
        message: "完整参与者接口暂不可用，继续使用本地摘要分析",
        analysis: personalAnalysis,
      });
    }

    logger.info({
      tag: "recent.analysis.cache_first",
      message: "本地历史参与者补齐完成",
      context: {
        purpose: "历史分析前补拉完整 participants 并回写 PostgreSQL",
        puuid: player.puuid,
        mode_key: modeKey,
        cached_games: snapshot.games.size,
        full_games: fullGames.size,
        complete: snapshot.complete,
        duration_ms: Date.now() - hydrateStartedAt,
      },
      durationMs: Date.now() - hydrateStartedAt,
    });
  }

  checkAnalysisSignal(signal);
  const finalAnalysis = await computePlayerRelations(
    player,
    snapshot,
    relationBaseAnalysis,
    onProgress,
    signal,
  );

  checkAnalysisSignal(signal);
  onProgress?.({
    stage: "done",
    completed: 1,
    total: 1,
    percentage: 100,
    message: `历史分析完成：${finalAnalysis.actualGames} 场个人样本，${finalAnalysis.partyGroups.length} 组开黑关系`,
    analysis: finalAnalysis,
  });

  logger.info({
    tag: "recent.analysis.cache_first",
    message: "首页历史分析完成",
    context: {
      puuid: player.puuid,
      mode_key: modeKey,
      total_cached: totalCached,
      loaded: snapshot.games.size,
      party_groups: finalAnalysis.partyGroups.length,
      duration_ms: Date.now() - startedAt,
    },
    durationMs: Date.now() - startedAt,
  });

  return finalAnalysis;
};

/** 当前一边队伍统一从本地 PostgreSQL 取证；个人历史仍负责最近窗口和战绩。 */
const loadTeamPartyEvidence = async (
  team: RecentSumInfo[],
  queueId: number,
): Promise<Map<number, NormalizedHistoryGame>> => {
  const games = await getCachedTeamHistory({
    puuids: team.map((player) => player.puuid),
    modeKey: modeForQueue(queueId),
    limit: HISTORY_CACHE_PAGE_SIZE,
  });
  return new Map(games.map((game) => [game.gameId, game]));
};

export const loadRecentTeamAnalysis = async (
  friendList: RecentSumInfo[],
  enemyList: RecentSumInfo[],
  queueId: number,
  currentGameId = 0,
  onProgress?: (progress: RecentAnalysisProgress) => void,
  localOnly = !lcuStatus.connected,
): Promise<RecentNetworkAnalysis> => {
  const players = Array.from(
    new Map(
      [...friendList, ...enemyList].map((player) => [player.puuid, player]),
    ).values(),
  );
  const startedAt = Date.now();
  logger.info({
    tag: "recent.analysis",
    message: "近期团队分析发起",
    context: {
      purpose: "对局内面板：双方全员近期分析（团队/开黑关系 + 个人统计）",
      queue_id: queueId,
      mode_key: modeForQueue(queueId),
      friends: friendList.length,
      enemies: enemyList.length,
      players: players.length,
      player_puuids: players.map((p) => p.puuid),
    },
  });

  if (players.length === 0) {
    onProgress?.({
      stage: "done",
      completed: 0,
      total: 0,
      message: "暂无可分析的本局玩家",
    });
    logger.info({
      tag: "recent.analysis",
      message: "近期团队分析完成（无玩家）",
      context: {
        purpose: "对局内面板：双方全员近期分析（团队/开黑关系 + 个人统计）",
        queue_id: queueId,
        players: 0,
        duration_ms: Date.now() - startedAt,
      },
      durationMs: Date.now() - startedAt,
    });
    return buildNetworkAnalysis(friendList, enemyList, new Map());
  }

  logger.info({
    tag: "recent.analysis",
    message: "近期分析阶段：读取本地缓存",
    context: {
      purpose: "对局内面板：双方全员近期分析（团队/开黑关系 + 个人统计）",
      stage: "cache",
      queue_id: queueId,
      players: players.length,
    },
  });
  onProgress?.({
    stage: "cache",
    completed: 0,
    total: players.length,
    message: "正在读取本地历史缓存",
  });

  // 举报记录不是首屏最近 10 场分析的前置条件，与缓存读取并行执行；
  // 远端刷新完成后仅叠加 overlay，避免重新扫描历史。
  let activeSnapshotMap: Map<string, PlayerHistorySnapshot> | null = null;
  let activeTeamEvidence: readonly [Map<number, NormalizedHistoryGame>, Map<number, NormalizedHistoryGame>] | undefined;
  let latestModerationMap: Map<string, PlayerModerationInfo> | null = null;
  const moderationPromise = loadModerationMap(players, !localOnly, (updatedMap) => {
    latestModerationMap = updatedMap;
    if (activeSnapshotMap) {
      applyTeamAnalysis(
        friendList,
        enemyList,
        activeSnapshotMap,
        updatedMap,
        queueId,
        currentGameId,
        activeTeamEvidence,
      );
    }
  });
  const teamEvidencePromise = Promise.all([
    loadTeamPartyEvidence(friendList, queueId),
    loadTeamPartyEvidence(enemyList, queueId),
  ] as const);
  const snapshots = await mapWithConcurrency(
    players,
    HISTORY_CONCURRENCY,
    (player) => loadPlayerHistory(player, queueId, localOnly),
    (index) => {
      onProgress?.({
        stage: "cache",
        completed: index + 1,
        total: players.length,
        message: "正在读取本地历史缓存",
      });
    },
  );
  const snapshotMap = new Map(
    players.map((player, index) => [player.puuid, snapshots[index]]),
  );
  const initialTeamEvidence = await teamEvidencePromise;
  activeSnapshotMap = snapshotMap;
  activeTeamEvidence = initialTeamEvidence;

  // 第一阶段先基于当前对局 + 最近 4 场完成开黑初筛，个人统计仍沿用
  // 缓存中的近期样本；先使用空的举报结果，避免外部举报服务拖慢首屏。
  applyTeamAnalysis(
    friendList,
    enemyList,
    snapshotMap,
    latestModerationMap || new Map(players.map((player) => [player.puuid, emptyModeration()])),
    queueId,
    currentGameId,
    initialTeamEvidence,
  );
  logger.info({
    tag: "recent.analysis",
    message: "近期分析阶段：缓存历史关系分析完成，待核验最新窗口",
    context: { stage: "recent", queue_id: queueId, players: players.length },
  });
  onProgress?.({
    stage: "recent",
    completed: players.length,
    total: players.length,
    message: "缓存历史关系已分析，正在核验当前模式最近5局",
  });

  const hydrationEntries = (localOnly ? [] : players)
    .map((player) => {
      const modeKey = modeForQueue(queueId);
      const entry = queueHydration.get(historyKey(player.puuid, modeKey));
      if (!entry) {
        return {
          player,
          request: hydratePlayerQueueHistory(
            player,
            modeKey,
            [],
            HISTORY_FRIEND_FALLBACK_LIMIT,
          ),
        };
      }
      if (entry.serverLimit >= HISTORY_FRIEND_FALLBACK_LIMIT) {
        return { player, request: entry.request };
      }
      return {
        player,
        request: entry.request.then((result) =>
          hydratePlayerQueueHistory(
            player,
            modeKey,
            result.games,
            HISTORY_FRIEND_FALLBACK_LIMIT,
          ),
        ),
      };
    })
    .filter(
      (
        entry,
      ): entry is {
        player: RecentSumInfo;
        request: Promise<QueueHydrationResult>;
      } => entry !== null,
    );

  if (hydrationEntries.length > 0) {
      onProgress?.({
        stage: "full",
        completed: 0,
        total: hydrationEntries.length,
        message: `正在查询服务器最近 1 页（最多 ${HISTORY_FRIEND_FALLBACK_LIMIT} 场）并合并本地缓存`,
      });
  }

  const hydratedResultsByPlayer = new Map<string, QueueHydrationResult>();
  let hydratedCount = 0;
  const hydratedGamesPromise = Promise.all(
    hydrationEntries.map(async ({ player, request }) => {
      const hydratedResult = await request;
      hydratedResultsByPlayer.set(player.puuid, hydratedResult);
      hydratedCount += 1;
      onProgress?.({
        stage: "full",
        completed: hydratedCount,
        total: hydrationEntries.length,
        message: `正在查询服务器最近 1 页（最多 ${HISTORY_FRIEND_FALLBACK_LIMIT} 场）并合并本地缓存`,
      });
    }),
  );

  const moderationMap = await moderationPromise;
  latestModerationMap = latestModerationMap || moderationMap;
  // 举报记录完成后刷新最近 5 局初筛和已有的个人结果，不影响历史补全任务。
  applyTeamAnalysis(
    friendList,
    enemyList,
    snapshotMap,
    latestModerationMap,
    queueId,
    currentGameId,
    initialTeamEvidence,
  );

  if (hydrationEntries.length === 0) {
    const network = buildNetworkAnalysis(friendList, enemyList, snapshotMap);
    logger.info({
      tag: "recent.analysis",
      message: "近期分析阶段：完成（无补全）",
      context: { stage: "done", queue_id: queueId, players: players.length, hydrated: 0 },
    });
    onProgress?.({
      stage: "done",
      completed: players.length,
      total: players.length,
      message: "近期分析已完成",
    });
    return network;
  }

  await hydratedGamesPromise;
  const hydratedSnapshots = players.map((player, index) => {
      const initialSnapshot = snapshots[index];
      const hydratedResult = hydratedResultsByPlayer.get(player.puuid);
      const hydratedGames = hydratedResult?.games;
      // hydratePlayerQueueHistory 已经返回了合并后的完整结果，并负责写入
      // PostgreSQL。这里直接复用结果，避免补全结束后再为每个玩家重复读
      // 一次数据库（十名玩家会额外产生十次串行 SQL）。
      if (!hydratedGames) {
        return initialSnapshot;
      }
      const mergedGames = sortGames([
        ...initialSnapshot.games.values(),
        ...hydratedGames,
      ]).slice(0, HISTORY_CACHE_PAGE_SIZE);
      return {
        puuid: player.puuid,
        games: new Map(mergedGames.map((game) => [game.gameId, game])),
        source:
          hasParticipantRoster(mergedGames) && hydratedGames.length > 0
            ? hydratedResult?.source || "历史接口完整参与者"
            : "PostgreSQL 本地缓存",
        sourceEndpoints:
          hydratedResult && hydratedResult.sourceEndpoints.length > 0
            ? hydratedResult.sourceEndpoints
            : initialSnapshot.sourceEndpoints,
        complete:
          mergedGames.length >= HISTORY_CACHE_PAGE_SIZE &&
          hasParticipantRoster(mergedGames),
        dataCoverage: hydratedResult?.coverage,
        recentHistoryVerified: hydratedResult?.recentHistoryVerified ?? false,
      };
    });
  const hydratedSnapshotMap = new Map(
    players.map((player, index) => [player.puuid, hydratedSnapshots[index]]),
  );
  buildHistoryEvidence(hydratedSnapshotMap, snapshotMap);
  const hydratedTeamEvidence = await Promise.all([
    loadTeamPartyEvidence(friendList, queueId),
    loadTeamPartyEvidence(enemyList, queueId),
  ] as const);
  activeSnapshotMap = hydratedSnapshotMap;
  activeTeamEvidence = hydratedTeamEvidence;
  applyTeamAnalysis(
    friendList,
    enemyList,
    hydratedSnapshotMap,
    latestModerationMap || moderationMap,
    queueId,
    currentGameId,
    hydratedTeamEvidence,
  );
  const network = buildNetworkAnalysis(friendList, enemyList, hydratedSnapshotMap);
  logger.info({
    tag: "recent.analysis",
    message: "近期分析阶段：已加载历史分析完成",
    context: {
      purpose: "对局内面板：双方全员近期分析（团队/开黑关系 + 个人统计）",
      stage: "done",
      queue_id: queueId,
      mode_key: modeForQueue(queueId),
      players: players.length,
      hydrated: hydrationEntries.length,
      nodes: network.nodes.length,
      edges: network.edges.length,
      available_games: network.availableGames,
      duration_ms: Date.now() - startedAt,
    },
    durationMs: Date.now() - startedAt,
  });
  onProgress?.({
    stage: "done",
    completed: hydrationEntries.length,
    total: hydrationEntries.length,
    message: "当前模式已加载历史分析完成",
  });
  return network;
};

export const clearRecentAnalysisCache = () => {
  clearAnalysisSources();
  clearTeamAnalysis();
  playerAnalysisCache.clear();
  hydrationAttempts.clear();
  clearHistoryEvidenceCache();
  clearPartyMembershipCache();
  clearParticipantLookupCache();
};
export { RECENT_DEFAULT_GAME_COUNT } from "./analysisHistory";
export { PARTY_RECENT_MATCH_COUNT } from "./analysisHistory";
export { PARTY_RECENT_MIN_TEAM_GAMES } from "./analysisHistory";
export type { NormalizedHistoryParticipant } from "./analysisHistory";
export type { NormalizedHistoryGame } from "./analysisHistory";
export type { RecentAnalysisProgress } from "./analysisHistory";
export { normalizeHistoryGame } from "./analysisHistory";
export { applyFastRecentAnalysis } from "./playerAndPartyStats";
export type { StructuralPartyGroup } from "./playerAndPartyStats";
export { computePairCounts } from "./playerAndPartyStats";
export { buildPartyGroupsStructure } from "./playerAndPartyStats";
export { applyPartyGroupOverlay } from "./playerAndPartyStats";
