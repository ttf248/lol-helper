const { test } = require('node:test');
const assert = require('node:assert/strict');
const { createLoader } = require('./load-ts.cjs');
const { teamWinRate, fourPlusOne, replayRoster, resolvePanelRoster } = createLoader({
  '@/utils/championImage': { getChampionImageUrl: String },
})('src/recentMatch/utils/panel.ts');

test('win-rate comparison weights players with valid samples equally and uses at most twenty games', () => {
  const player = (wins,n) => ({matchList:Array.from({length:n}, (_,i)=>({isWin:i<wins}))});
  const a = teamWinRate([player(10,20),player(0,10),player(0,0)]);
  const b = teamWinRate([player(9,10)]);
  assert.equal(a.rate,25);
  assert.ok(a.wins>b.wins && a.rate<b.rate);
  assert.equal(teamWinRate([player(15,40)]).games,20);
  assert.equal(teamWinRate([]).rate,null);
});

test('four regulars plus one requires evidence from both group sizes', () => {
  const roster = Array.from({length:5},(_,i)=>({puuid:'p'+i}));
  const g4 = {members:roster.slice(0,4),games:3};
  assert.ok(fourPlusOne(g4,roster,[{members:roster,games:1}]));
  assert.ok(!fourPlusOne({...g4,games:2},roster,[]));
  assert.ok(!fourPlusOne({...g4,fullTeamGames:2},roster,[]));
  assert.ok(!fourPlusOne(g4,roster,[{members:roster,games:2}]));
});
test('panel selects a live roster independently and restores a complete replay without contacting LCU', async () => {
  const picks = Array.from({length:10}, (_,i)=>({puuid:'p'+i, teamId:i<5?100:200,championId:i+1}));
  const live = {friendList:[],enemyList:[],queueId:450};
  assert.equal(await resolvePanelRoster(null,assert.fail,async()=>live),live);
  const replay = await resolvePanelRoster(42,async id=>replayRoster(id,2400,picks,'p7'),assert.fail);
  assert.equal(replay.currentGameId,42);
  assert.equal(replay.friendList[2].puuid,'p7');
  assert.equal(replay.enemyList.length,5);
  assert.equal(replayRoster(42,450,picks.slice(1)),null);
});

function panelWindowFixture(primaryMonitor) {
  const created = [];
  const events = [];
  let existing = null;
  const windowClass = class {
    constructor(label, options) {
      this.label = label;
      this.options = options;
      this.listeners = {};
      created.push(this);
    }
    once(event, listener) { this.listeners[event] = listener; }
    async show() { existing = this; }
  };
  const { RecentMatchWindow } = createLoader({
    '@tauri-apps/api/core': { invoke: (command) => {
      assert.equal(command, 'plugin:window|primary_monitor');
      return primaryMonitor();
    } },
    '@tauri-apps/api/webviewWindow': { WebviewWindow: windowClass },
    '@tauri-apps/api': { window: { Window: { getByLabel: async () => existing } } },
    '@tauri-apps/api/event': { emitTo: async (...args) => events.push(args) },
    './config': {},
  })('src/background/utils/creatWindow.ts');
  return { open: RecentMatchWindow.ensure, created, events };
}

test('panel uses the primary work area in logical pixels and reuses the window', async () => {
  let calls = 0;
  const panel = panelWindowFixture(async () => {
    calls++;
    return { scaleFactor: 1.5, workArea: { size: { width: 1920, height: 1200 } } };
  });
  await Promise.all([panel.open(42), panel.open(42)]);
  assert.equal(panel.created.length, 1);
  const [view] = panel.created;
  assert.equal(view.options.width, 1232);
  assert.equal(view.options.height, 736);
  assert.equal(view.options.resizable, true);
  assert.match(view.options.url, /replayGameId=42$/);
  await view.listeners['tauri://created']();
  await panel.open(43);
  await panel.open();
  assert.equal(calls, 1);
  assert.deepEqual(panel.events, [
    ['recentMatchWindow', 'load_replay_game', 43],
    ['recentMatchWindow', 'recent_match_reload', null],
  ]);
});

test('panel falls back to the invoking screen if monitor discovery fails and can retry a failed creation', async (t) => {
  const original = Object.getOwnPropertyDescriptor(globalThis, 'screen');
  Object.defineProperty(globalThis, 'screen', { configurable: true, value: {availWidth: 1920, availHeight: 1080} });
  t.after(() => original ? Object.defineProperty(globalThis, 'screen', original) : delete globalThis.screen);
  let failed = true;
  const panel = panelWindowFixture(async () => {
    if (failed) throw new Error('no monitor');
    return {scaleFactor: 2, workArea: {size: {width: 2048, height: 1280}}};
  });
  await panel.open();
  assert.equal(panel.created[0].options.width, 1440);
  assert.equal(panel.created[0].options.height, 820);
  panel.created[0].listeners['tauri://error']();
  failed = false;
  await panel.open();
  assert.equal(panel.created[1].options.width, 1000);
  assert.equal(panel.created[1].options.height, 600);
  assert.ok(panel.created[1].options.minWidth <= 1024);
  assert.ok(panel.created[1].options.minHeight <= 640);
});
