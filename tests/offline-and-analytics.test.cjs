const { test } = require('node:test');
const assert = require('node:assert/strict');
const { createLoader } = require('./load-ts.cjs');

const logger = { debug() {}, info() {}, warn() {}, error() {} };
const { positionLabel } = createLoader({
  '@/assets/svg/image.png': 'light', '@/assets/svg/imageDark.png': 'dark',
})('src/lcu/utils.ts');
const { weekBuckets, inBucket, nodePoint, edgePath, describeStreak } = createLoader()('src/queryMatch/utils/trend.ts');

test('position normalization accepts aliases and discards invalid lanes', () => {
  for (const lane of ['Invalid', ' APEX ', '', null]) assert.equal(positionLabel(lane), '未知');
  assert.equal(positionLabel(' top '), '上路');
  assert.equal(positionLabel('utility'), '辅助');
});

test('four weeks end at now and boundary games count only once', () => {
  const now = 36 * 86400000;
  const buckets = weekBuckets(now);
  assert.equal(buckets.length, 4);
  assert.equal(buckets[0].start, now - 28 * 86400000);
  for (const t of [...buckets.map(b => b.start), now]) {
    assert.equal(buckets.filter(b => inBucket(t,b)).length,1);
  }
  for (const t of [buckets[0].start - 1,now + 1]) assert.ok(!buckets.some(b => inBucket(t,b)));
});

test('short rows are centered and wider edges bow farther from their row', () => {
  assert.equal(nodePoint(0,2,true).x + nodePoint(1,2,true).x,1050);
  const start = nodePoint(0,5,true);
  assert.match(edgePath(start,nodePoint(1,5,true)), /Q195,91 /);
  assert.match(edgePath(start,nodePoint(4,5,true)), /Q525,37 /);
  assert.match(edgePath(nodePoint(0,5,false),nodePoint(4,5,false)), /Q525,303 /);
  assert.match(edgePath(start,nodePoint(3,5,false)), / C/);
});

test('offline identity uses saved profile then most frequent participant without an LCU call', async () => {
  const calls = [];
  let saved = 'previous';
  const db = {
    getAppState: async () => ({ puuid: saved }),
    getCachedSummonerFallback: async puuid => {
      calls.push(puuid);
      if (puuid === 'missing') return null;
      return { puuid: puuid || 'frequent', summonerId: 0, summonerName: '历史队友' };
    },
    summonerRowToLcuInfo: row => ({...row, gameName: row.summonerName}),
  };
  global.localStorage = {setItem() {}};
  const {querySummonerInfo} = createLoader({
    '@/utils/assetUrl': {assetUrl: () => ''}, '@/utils/localSumInfo': {readLocalSumInfo: () => ({ puuid:'missing' })},
    '@/utils/lcuStatus': { initLcuStatus: async () => {}, lcuStatus: { connected:false } },
    '@/shared/services/db/databaseCache': db, './index': {invokeLcu: () => assert.fail('offline network call')},
  })('src/lcu/aboutSummoner.ts');
  assert.equal((await querySummonerInfo()).puuid,'previous');
  saved = 'missing';
  assert.equal((await querySummonerInfo()).puuid,'frequent');
  const teammate = await querySummonerInfo(0, '历史队友', 'member');
  assert.equal(teammate.currentId,0);
  assert.equal(teammate.lv,'离线档案');
  assert.deepEqual(calls,['missing','previous','missing','missing',undefined,'member']);
});

test('a late offline database check cannot replace a newer profile, and online misses keep their own error', async () => {
  let beginCheck, finishCheck, checks = 0;
  const checking = new Promise(resolve => { beginCheck = resolve; });
  const health = new Promise(resolve => { finishCheck = resolve; });
  const lcuStatus = { connected: false };
  const cached = { puuid: 'teammate', currentId: 8, name: '历史队友' };
  const load = createLoader({
    '@/utils/lcuStatus': { lcuStatus },
    '@/utils/localSumInfo': { isCurrentSummoner: () => false },
    '@/utils/logger': { logger },
    '@/shared/services/db/databaseCache': {
      getDatabaseStatus() { checks++; beginCheck(); return health; },
    },
    './services': { baseMatch: {
      gerSummonerInfo: async (_id, _name, puuid) => puuid === cached.puuid ? { summonerInfo: cached } : null,
    } },
  });
  const { profileActions } = load('src/queryMatch/store/profile.ts');
  const { createMatchState } = load('src/queryMatch/store/state.ts');
  const state = { ...createMatchState(), ...profileActions, fetchAndProcessMatches: async () => true };
  const first = state.init();
  await checking;
  await state.init({ puuid: cached.puuid });
  finishCheck({ available: false });
  await first;
  assert.equal(state.sumInfo.info.puuid, cached.puuid);
  assert.equal(state.offlineProfileIssue, null);
  assert.equal(state.matchLoading, false);

  lcuStatus.connected = true;
  await state.init({ puuid: 'unknown' });
  assert.match(state.matchError, /Riot ID/);
  assert.equal(state.offlineProfileIssue, null);
  assert.equal(checks, 1);
});

test('cached details isolate totals, badges and zero-id player perspectives; memory precedes PG', async () => {
  let reads = 0;
  const makeGame = gameId => ({
    gameId, queueId: 450, gameCreation: 1000000, gameDuration: 1200,
    participantIdentities: Array.from({length:10}, (_,i) => ({participantId:i+1,player:{puuid:'p'+i,summonerId:0,gameName:'P'+i}})).reverse(),
    participants: Array.from({length:10}, (_,i) => ({
      participantId:i+1,teamId:i<5?100:200,championId:i+1,stats:{
        kills:i+1,assists:1,deaths:1,goldEarned:1000,totalDamageDealtToChampions:i,
        totalDamageTaken:i,visionScore:i,totalMinionsKilled:i,neutralMinionsKilled:0,turretKills:i,
        doubleKills:0,tripleKills:0,quadraKills:0,pentaKills:0,win:i<5,
      },
    })),
  });
  const Details = createLoader({
    "@/utils/lcuStatus": {lcuStatus:{connected:false}},
    '@/utils/logger': {logger}, '@/utils/championImage': {getChampionImageUrl: id => String(id)},
    '@/lcu/utils': {queryGameType: () => '大乱斗'}, '@/lcu': {invokeLcu: () => assert.fail('unexpected LCU')},
    '@/shared/services/db/databaseCache': {getCachedGameDetail: async id => { reads++; return {rawPayload:makeGame(id),rawPayloadSgp:null}; }},
  })('src/queryMatch/utils/matchDetails.ts').default;
  const details = new Details();
  for (let id=1; id<=5; id++) {
    const view = await details.queryGameDetail(id,0,'p0');
    assert.deepEqual(view.headerInfo.slice(-4),['15','40','5','5']);
    assert.ok(view.teamTwo[4].iconList.includes('kills'));
    assert.equal(view.teamOne.filter(p => p.isMvp).length,1);
    assert.equal(view.teamTwo.filter(p => p.isMvp).length,1);
  }
  await details.queryGameDetail(5,0,'p0');
  assert.equal(reads,5);
  const other = await details.queryGameDetail(5,0,'p6');
  assert.equal(reads,6);
  assert.deepEqual(other.headerInfo.slice(-4),['40','15','5','5']);
  assert.deepEqual([...other.teamOne,...other.teamTwo].filter(p => p.isCurSum).map(p=>p.puuid),['p6']);
});

test('streaks use the unfiltered ordered sample and disappear under a result filter', () => {
  assert.equal(describeStreak('all', null), '暂无连续结果');
  assert.equal(describeStreak('all', {streakType:'win',streakCount:2}), '2 场连胜');
  assert.equal(describeStreak('all', {streakType:'loss',streakCount:1}), '1 场连败');
  for (const result of ['win','loss']) assert.equal(describeStreak(result, {streakType:'win',streakCount:10}), '筛选结果不计算连续场次');
});

test('pagination keeps older PG games and discards a superseded count request', async () => {
  const lcuStatus = { connected:true };
  let finish;
  let getSummary = async () => ({matches:1052});
  const store = createLoader({
    'pinia': {defineStore: (_name, options) => options},
    '@/utils/lcuStatus': {lcuStatus},
    '@/queryMatch/utils/baseMatch': {default: class {}},
    '@/queryMatch/utils/matchDetails': {default: class {}},
    '@/shared/services/db/databaseCache': {getCachedPlayerSummary: () => getSummary()},
    '@/lcu/aboutMatch': {}, '@/utils/logger': {logger},
  })('src/queryMatch/store/index.ts').default;
  const state = {...store.state(), sumInfo:{info:{puuid:'owner'}}, matchTotalCount:500};
  const refresh = () => store.actions.refreshMatchAvailableCount.call(state,'owner');
  await refresh();
  assert.equal(state.matchAvailableCount,1052);
  lcuStatus.connected = false;
  state.matchTotalCount = 2000;
  await refresh();
  assert.equal(state.matchAvailableCount,1052);
  getSummary = () => new Promise(resolve => {finish = resolve;});
  const previous = refresh();
  state.pageRequestId++;
  finish({matches:1});
  await previous;
  assert.equal(state.matchPageCount,Math.ceil(1052 / 9));
});
