const { test } = require('node:test');
const assert = require('node:assert/strict');
const { createLoader } = require('./load-ts.cjs');

const loader = createLoader();
const { formatMatchDateTime, formatCompactNumber, formatRate, formatMetric } =
  loader('src/shared/domain/format.ts');
const { resolveVisiblePlayerChips } = loader('src/shared/domain/teamMetrics.ts');

test('formatMatchDateTime separates date and time without missing-field artifacts', () => {
  assert.equal(formatMatchDateTime('12-19', '03:04'), '12-19 03:04');
  assert.equal(formatMatchDateTime('12-19', ''), '12-19');
  assert.equal(formatMatchDateTime(undefined, '03:04'), '03:04');
  assert.equal(formatMatchDateTime(undefined, undefined), '');
});

test('formatCompactNumber formats large values cleanly and guards non-finite inputs', () => {
  assert.equal(formatCompactNumber(123456), '123K');
  assert.equal(formatCompactNumber(80965), '81.0K');
  assert.equal(formatCompactNumber(9420), '9,420');
  assert.equal(formatCompactNumber(null), '--');
  assert.equal(formatCompactNumber(NaN), '--');
  assert.equal(formatRate(46.34), '46.3%');
  assert.equal(formatRate(null), '--');
  assert.equal(formatMetric(2604.44, ''), '2604.4');
  assert.equal(formatMetric(undefined, '%'), '--');
});

test('resolveVisiblePlayerChips suppresses repeated cache-fallback pills while keeping real signals', () => {
  const player = {
    puuid: 'p1',
    historyStatus: { kind: 'cache-fallback', title: '本地缓存', detail: '命中 PG' },
    recentAnalysis: { moderation: { marked: true, reportCount: 3 } },
  };
  const party = { groupKey: 'g1', title: '敌方近期同队小组①', detail: '2人' };
  const chips = resolveVisiblePlayerChips(player, party, {
    suppressCacheFallback: true,
    statusLabel: (_k, t) => t,
  });
  assert.deepEqual(
    chips.map((c) => c.key),
    ['party-g1', 'moderation-blacklist'],
  );

  const errorChips = resolveVisiblePlayerChips(
    { historyStatus: { kind: 'error', title: '读取失败', detail: 'timeout' } },
    null,
    { suppressCacheFallback: true, statusLabel: (_k, t) => t },
  );
  assert.equal(errorChips.length, 1);
  assert.equal(errorChips[0].tone, 'danger');
});
