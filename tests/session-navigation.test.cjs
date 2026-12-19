const { test } = require('node:test');
const assert = require('node:assert/strict');
const { createLoader } = require('./load-ts.cjs');

test('the main window consumes the newest navigation once, including when opened later', () => {
    const entries = new Map();
    const previous = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
    Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: {
        getItem: k => entries.get(k) ?? null,
        setItem: (k,v) => entries.set(k,v),
        removeItem: k => entries.delete(k),
    }});
    try {
        const {queueProfile, takeProfile} = createLoader()('src/utils/profileNavigation.ts');
        const old = queueProfile({puuid:'team-a'});
        const current = queueProfile({puuid:'team-b',summonerId:0});
        assert.equal(takeProfile(old), undefined);
        assert.deepEqual(takeProfile(), current);
        assert.equal(takeProfile(current), undefined);
    } finally {
        if (previous) Object.defineProperty(globalThis, 'localStorage', previous);
        else delete globalThis.localStorage;
    }
});

test('an offline or unready live identity check leaves the cached identity untouched', async () => {
    const lcuStatus = {connected:true,generation:2,accountRevision:3};
    let finish;
    const {querySummonerInfo} = createLoader({
        '@/utils/lcuStatus': {lcuStatus,initLcuStatus:async()=>{}},
        '@/utils/assetUrl': {}, '@/utils/localSumInfo': {},
        './index': {invokeLcu:()=>new Promise(resolve=>{finish=resolve})},
        '@/shared/services/db/databaseCache': {},
    })('src/lcu/aboutSummoner.ts');
    const p = querySummonerInfo(undefined,undefined,undefined,true);
    await Promise.resolve();
    lcuStatus.accountRevision++;
    finish({puuid:'stale',summonerId:7});
    assert.equal(await p,null);
    lcuStatus.connected=false;
    assert.equal(await querySummonerInfo(undefined,undefined,undefined,true),null);
});

test('logging strips credentials and response bodies before IPC', () => {
    const { maskContext, redactText, maskBody } = createLoader()('src/utils/mask.ts');
    const input = { body: 'private', nested: { token: 'session', puuid: 'short' } };
    assert.deepEqual(maskContext(input), { body: '<redacted>', nested: {token:'<redacted>', puuid:'<puuid>'} });
    assert.deepEqual(maskBody('private'), {len:7});
    assert.equal(redactText('postgresql://user:pass@localhost/db'), 'postgresql://<redacted>@localhost/db');
});
