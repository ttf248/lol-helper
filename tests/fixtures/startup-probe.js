Object.defineProperty(navigator, 'onLine', { get: () => false });
const native = (cmd, args) => window.__TAURI_INTERNALS__.invoke(cmd, args);
native('qa_script', {});
let firstProfile = null, filing = false;
const observer = new MutationObserver(async () => {
    if (!firstProfile && document.body?.innerText.includes('Lv 1008')) {
        firstProfile = performance.now();
        native('qa_profile', {});
    }
    if (!firstProfile || filing || !document.querySelector('.match-history-list .n-list-item') || !document.querySelector('.query-header-bar input:not(:disabled)'))
        return;
    filing = true;
    try {
        const readyMs = Math.round(performance.now());
        await native('qa_ready', {});
        const m = await native('plugin:window|primary_monitor');
        const p = await native('get_cached_summoner_fallback', { puuid: 'qa-p1' });
        const ok = firstProfile > 0 && document.body.innerText.includes('离线模式') && p?.summonerName === 'QA team' && readOwn() && m?.workArea?.size?.width > 0;
        await native('qa_report', { metrics: { passed: !!ok, profileMs: Math.round(firstProfile), listMs: readyMs, primaryWorkArea: !!m?.workArea, playerFallback: p?.summonerName === 'QA team', restoredSelf: readOwn() } });
    }
    catch (e) {
        native('qa_report', { metrics: { passed: false, error: String(e).slice(0, 200) } });
    }
});
function readOwn() { return JSON.parse(localStorage.getItem('sumInfo') || '{}').puuid === 'qa-p0'; }
observer.observe(document, { childList: true, subtree: true, characterData: true });
setTimeout(() => native('qa_report', { metrics: { passed: false, profileMs: firstProfile, phase: document.querySelector('[data-phase]')?.dataset.phase } }), 18000);
