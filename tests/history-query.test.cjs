const { test } = require('node:test');
const assert = require('node:assert/strict');
const { createLoader } = require('./load-ts.cjs');
const logger = { debug() {}, info() {}, warn() {} };
const deferred = () => {
  let resolve;
  const promise = new Promise(r => { resolve = r; });
  return { promise, resolve };
};
const loadDatabase = invoke => createLoader({
  '@tauri-apps/api/core': { invoke },
  '@/utils/logger': { logger },
})('src/shared/services/db/databaseCache.ts');
const player = { puuid: 'self', summonerId: 0, summonerName: 'Self', champId: 1, matchList: [] };
const game = id => ({ gameId: id, gameCreation: id, queueId: 420, source: 'postgres',
  participants: Array.from({ length: 10 }, (_, i) => ({
    puuid: i ? `other${i}` : 'self', summonerId: 0, summonerName: `Player${i}`,
    teamId: i < 5 ? 100 : 200, championId: 1, position: 'UNKNOWN',
    kills: 1, deaths: 1, assists: 1, win: i < 5,
  })),
});
const loadAnalytics = (database, api = {}) => createLoader({
  '@/utils/logger': { logger },
  '@/lcu/aboutMatch': api,
  '@/utils/lcuStatus': { lcuStatus: { connected: true } },
  '@/shared/services/http': { canRefreshModeration: () => false },
  '@/main/views/record/blackList': { default: class {} },
  '@/shared/services/db/databaseCache': database,
})('src/recentMatch/utils/recentAnalytics.ts');

test('concurrent summary, history and snapshot reads each issue one native request', async () => {
  for (const read of [
    db => db.getCachedPlayerSummary('self', 'ranked'),
    db => db.getCachedHistory({ puuid: 'self', modeKey: 'ranked', limit: 500 }),
    db => db.getHistoryAnalysisSnapshot('self', 'ranked', 50),
  ]) {
    const pending = deferred();
    let calls = 0;
    const db = loadDatabase(() => { calls++; return pending.promise; });
    const first = read(db), second = read(db);
    assert.equal(calls, 1);
    pending.resolve([]);
    await Promise.all([first, second]);
    await read(db);
    assert.equal(calls, 1);
  }
});

test('write during a read prevents stale cache refill and starts a fresh request', async () => {
  const old = deferred();
  let reads = 0;
  const db = loadDatabase(async command => {
    if (command === 'cache_match_history') return;
    if (++reads === 1) return old.promise;
    return { matches: 2, sources: [] };
  });
  const first = db.getCachedPlayerSummary('self', 'ranked');
  await db.cacheHistory({ puuid: 'self', modeKey: 'ranked', source: 'test', games: [] });
  assert.equal((await db.getCachedPlayerSummary('self', 'ranked')).matches, 2);
  old.resolve({ matches: 1, sources: [] });
  assert.equal((await first).matches, 1);
  assert.equal((await db.getCachedPlayerSummary('self', 'ranked')).matches, 2);
  assert.equal(reads, 2);
});

test('complete analysis is reused until the database revision changes', async () => {
  let revision = 0, pages = 0;
  const api = loadAnalytics({
    getDatabaseCacheRevision: () => revision,
    getCachedPlayerSummary: async () => ({ matches: 1, completeMatches: 1, latestGameCreation: 1 }),
    getCachedHistory: async () => { pages++; return [game(1)]; },
  });
  const first = await api.loadPlayerCacheAnalysis(player, 'ranked');
  assert.equal(first.actualGames, 1);
  assert.equal(await api.loadPlayerCacheAnalysis(player, 'ranked'), first);
  assert.equal(pages, 1);
  revision++;
  await api.loadPlayerCacheAnalysis(player, 'ranked');
  assert.equal(pages, 2);
});

test('aborting a pending page stops additional pages and relation work', async () => {
  const pending = deferred();
  let pages = 0;
  const api = loadAnalytics({
    getDatabaseCacheRevision: () => 0,
    getCachedPlayerSummary: async () => ({ matches: 1000 }),
    getCachedHistory: () => { pages++; return pending.promise; },
  });
  const controller = new AbortController();
  const result = api.loadPlayerCacheAnalysis(player, 'ranked', undefined, controller.signal);
  await Promise.resolve();
  controller.abort();
  pending.resolve([game(1)]);
  await assert.rejects(result, { name: 'AbortError' });
  assert.equal(pages, 1);
});

test('unavailable hydration is not repeated on unchanged data within retry interval', async () => {
  let revision = 0, hydrationCalls = 0;
  const incomplete = game(1);
  incomplete.participants = incomplete.participants.slice(0, 1);
  const api = loadAnalytics({
    getDatabaseCacheRevision: () => revision,
    getCachedPlayerSummary: async () => ({ matches: 1, completeMatches: 0, latestGameCreation: 1 }),
    getCachedHistory: async () => [incomplete],
  }, {
    queryMatchHistoryFullWithSource: async () => { hydrationCalls++; return { games: [] }; },
  });
  await api.loadPlayerCacheAnalysis(player, 'ranked');
  revision++;
  await api.loadPlayerCacheAnalysis(player, 'ranked');
  assert.equal(hydrationCalls, 1);
});


test('hydration preserves more than 500 cached games and writes only fetched games', async () => {
  const games = Array.from({ length: 501 }, (_, i) => game(501 - i));
  games[0] = { ...games[0], participants: games[0].participants.slice(0, 1) };
  let written;
  const api = loadAnalytics({
    getDatabaseCacheRevision: () => 0,
    getCachedPlayerSummary: async () => ({ matches: 501, completeMatches: 500, latestGameCreation: 501 }),
    getCachedHistory: async ({ offset, limit }) => games.slice(offset, offset + limit),
    cacheHistory: async request => { written = request.games; return true; },
  }, {
    queryMatchHistoryFullWithSource: async () => ({ games: [game(501)] }),
  });
  const result = await api.loadPlayerCacheAnalysis(player, 'ranked');
  assert.equal(result.actualGames, 501);
  assert.deepEqual(written.map(g => g.gameId), [501]);
});

test('an invalidated team query cannot replace the result of a newer shared read', async () => {
  const calls = [];
  const db = loadDatabase(async () => {
    const job = deferred();
    calls.push(job);
    return job.promise;
  });
  const q = {puuids:['self','other1'],limit:20};
  const old = db.getCachedTeamHistory(q);
  db.resetDatabaseCache('account change');
  const fresh = db.getCachedTeamHistory(q);
  const shared = db.getCachedTeamHistory(q);
  assert.equal(calls.length,2);
  calls[1].resolve([game(2)]);
  await Promise.all([fresh,shared]);
  calls[0].resolve([game(1)]);
  await old;
  assert.equal((await db.getCachedTeamHistory(q))[0].gameId,2);
  assert.equal(calls.length,2);
});

test('a completed old profile read cannot refill the alternate identity key after reset', async () => {
  const pending = deferred();
  const commands = [];
  const db = loadDatabase(async command => {
    commands.push(command);
    if (command === 'get_cached_summoner_by_id') return pending.promise;
    return { puuid: 'profile', summonerId: 7, summonerName: 'new' };
  });
  const old = db.getCachedSummonerById(7);
  db.resetDatabaseCache('new session');
  pending.resolve({ puuid: 'profile', summonerId: 7, summonerName: 'old' });
  await old;
  assert.equal((await db.getCachedSummonerByPuuid('profile')).summonerName, 'new');
  assert.deepEqual(commands, ['get_cached_summoner_by_id', 'get_cached_summoner_by_puuid']);
});

test('one write invalidates every participant and preserves unrelated cached pages', async () => {
  let reads = 0;
  const db = loadDatabase(async op => op === 'get_cached_match_history' ? [game(++reads)] : 1);
  const read = puuid => db.getCachedHistory({ puuid, limit: 1 });
  await read('other1'); await read('stranger');
  await db.cacheHistory({puuid:'self', modeKey:'ranked', source:'test', games:[game(1)]});
  await read('other1'); await read('stranger');
  assert.equal(reads, 3);
});
test('partial team evidence cannot replace a complete individual game', () => {
  const {preferCompleteGame} = createLoader({'@/utils/logger':{logger}})('src/shared/domain/party/historyEvidence.ts');
  const full = game(1), partial = {...full,participants: full.participants.slice(0,8)};
  assert.equal(preferCompleteGame(full,partial),full);
  assert.equal(preferCompleteGame(partial,full),full);
});

test('interactive tasks overtake queued work and cancelled tasks never start', async () => {
  const {TaskQueue} = createLoader()('src/shared/services/taskQueue.ts');
  const queue = new TaskQueue(1), gate = deferred(), order = [];
  const controller = new AbortController();
  const running = queue.schedule(0, () => gate.promise);
  const low = queue.schedule(4, async () => order.push('low'));
  const cancelled = queue.schedule(1, async () => order.push('cancelled'), controller.signal);
  const high = queue.schedule(0, async () => order.push('high'));
  controller.abort();
  await assert.rejects(cancelled, { name: 'AbortError' });
  gate.resolve();
  await Promise.all([running, low, high]);
  assert.deepEqual(order,['high','low']);
});

test('batch applies a per-player cap, shares games and seeds team history', async () => {
  const only = id => ({...game(id),participants:game(id).participants.slice(0,1)});
  const calls = [];
  const db = loadDatabase(async op => {calls.push(op); return [only(4),game(3),game(2)];});
  await db.preloadRosterHistory([['self','other1']], 'ranked', 2);
  const read = puuid => db.getCachedHistory({puuid,modeKey:'ranked',limit:2});
  const a = await read('self'), b = await read('other1');
  assert.deepEqual(a.map(g=>g.gameId),[4,3]);
  assert.deepEqual(b.map(g=>g.gameId),[3,2]);
  assert.equal(a[1],b[0]);
  const team = await db.getCachedTeamHistory({puuids:['other1','self'],modeKey:'ranked',limit:2});
  assert.deepEqual(team,a);
  assert.deepEqual(calls,['get_cached_roster_history']);
});

test('parallel identical history writes share work while a roster upgrade waits its turn', async () => {
  const gate = deferred(), sizes = [];
  const db = loadDatabase(async (_, {request}) => {
    sizes.push(request.games[0].participants.length);
    await gate.promise;
    return 1;
  });
  const full = game(1);
  const write = games => db.cacheHistory({puuid:'self',modeKey:'ranked',source:'qa',games});
  const partial = [{...full, participants:full.participants.slice(0,1)}];
  const a = write(partial), b = write(partial), c = write([full]);
  assert.equal(a,b);
  assert.deepEqual(sizes,[1]);
  gate.resolve();
  assert.deepEqual(await Promise.all([a,b,c]),[true,true,true]);
  assert.deepEqual(sizes,[1,10]);
});

test('a queued write from a discarded database session cannot reach the new connection', async () => {
  const gate = deferred(), ids = [];
  const db = loadDatabase(async (_, {request}) => {
    ids.push(request.games[0].gameId);
    await gate.promise;
  });
  const write = id => db.cacheHistory({puuid:'self',modeKey:'ranked',source:'qa',games:[game(id)]});
  const first = write(1), old = write(2);
  db.resetDatabaseCache('database-reconnected');
  const latest = write(3);
  gate.resolve();
  assert.deepEqual(await Promise.all([first,old,latest]),[true,false,true]);
  assert.deepEqual(ids,[1,3]);
});
