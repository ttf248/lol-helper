const { test } = require('node:test');
const assert = require('node:assert/strict');
const { createLoader } = require('./load-ts.cjs');

const { computeTeamSummary } = createLoader()('src/shared/domain/teamMetrics.ts');

test('computeTeamSummary prefers recentAnalysis and produces identical weighted totals', () => {
  const players = [
    {
      puuid: 'p1',
      matchList: [{ gameId: 1, isWin: true }],
      recentAnalysis: { actualGames: 100, wins: 50 },
    },
    {
      puuid: 'p2',
      matchList: [{ gameId: 2, isWin: false }],
      recentAnalysis: { actualGames: 20, wins: 4 },
    },
  ];
  const summary = computeTeamSummary(players);
  assert.equal(summary.sampleSource, 'analysis');
  assert.equal(summary.analyzedPlayers, 2);
  assert.equal(summary.totalPlayers, 2);
  assert.equal(summary.totalWins, 54);
  assert.equal(summary.totalGames, 120);
  assert.equal(summary.weightedWinRate, 45);
  assert.equal(summary.equalWeightWinRate, 35);
});

test('computeTeamSummary falls back to deduped matchList preview before analysis arrives', () => {
  const players = [
    {
      puuid: 'p1',
      matchList: [
        { gameId: 10, isWin: true, gameCreation: 100 },
        { gameId: 10, isWin: true, gameCreation: 200 },
        { gameId: 11, isWin: false, gameCreation: 90 },
      ],
    },
    { puuid: 'p2', matchList: [] },
  ];
  const summary = computeTeamSummary(players);
  assert.equal(summary.sampleSource, 'preview');
  assert.equal(summary.analyzedPlayers, 1);
  assert.equal(summary.totalWins, 1);
  assert.equal(summary.totalGames, 2);
  assert.equal(summary.weightedWinRate, 50);
});

test('computeTeamSummary returns null rates and zero totals when no samples exist', () => {
  const summary = computeTeamSummary([{ puuid: 'p1', matchList: [] }]);
  assert.equal(summary.sampleSource, 'empty');
  assert.equal(summary.totalWins, 0);
  assert.equal(summary.totalGames, 0);
  assert.equal(summary.weightedWinRate, null);
  assert.equal(summary.equalWeightWinRate, null);
  assert.ok(!Number.isNaN(summary.weightedWinRate));
});

test('highlights require an absolute signal, team separation and enough games', () => {
  const {selectTeamHighlights: pick} = createLoader()('src/shared/domain/teamMetrics.ts');
  const p = (wins,actualGames=20) => ({recentAnalysis:{wins,actualGames}});
  for (const team of [[p(20),p(10,10)], [p(0),p(0)], [p(3,3),p(0)]]) {
    assert.deepEqual(pick(team), {best:null,risk:null});
  }
  const best=p(18),risk=p(2);
  assert.deepEqual(pick([p(3,3),best,risk]),{best,risk});
});

test('recent form uses newest streak, excludes game 21 and guards zero deaths', () => {
  const {formStats, recentTeamSummary} = createLoader()('src/shared/domain/teamMetrics.ts');
  const matches = Array.from({length:21},(_,i)=>({gameId:i,isWin:i<3,kills:1,deaths:0,assists:1}));
  assert.deepEqual(formStats(matches), {kda:'40.0',streak:'3连胜'});
  assert.equal(recentTeamSummary([{matchList:matches}]).totalGames,20);
});
