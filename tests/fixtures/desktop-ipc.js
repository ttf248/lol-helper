(() => {
    const label = location.pathname.includes('recentMatch') ? 'recentMatchWindow' : 'mainWindow';
    const callbacks = new Map(), listeners = new Map();
    let n = 0;
    const profile = { puuid: 'p0', gameName: '测试召唤师', summonerId: 1, summonerLevel: 1008, tagLine: 'QA', profileIconId: 1, xpSinceLastLevel: 20, xpUntilNextLevel: 100 };
    const roster = Array.from({ length: 10 }, (_, i) => ({ puuid: 'p' + i, summonerId: i + 1, gameName: '测试玩家' + i, summonerName: '测试玩家' + i, championId: i + 1, teamId: i < 5 ? 100 : 200, kills: i + 1, deaths: 2, assists: 3, position: 'UNKNOWN', win: i < 5 }));
    const history = Array.from({ length: 60 }, (_, i) => ({ gameId: 9000 - i, gameCreation: Date.now() - i * 3600000, queueId: 2400, modeKey: 'hex-aram', source: 'lcu-puuid', detailAvailable: true, participants: roster }));
    const game = id => ({ queueId: 2400, gameId: id, gameCreation: Date.now(), gameDuration: 1200, participantIdentities: roster.map((p, i) => ({ participantId: i + 1, player: p })), participants: roster.map((p, i) => ({ ...p, participantId: i + 1, spell1Id: 4, spell2Id: 14, stats: { kills: p.kills + (9000 - id), assists: 3, deaths: 2, goldEarned: 1000 + (i < 5 ? 100 * (9000 - id) : 0), totalDamageDealtToChampions: 3000, totalDamageTaken: 1000, visionScore: i, totalMinionsKilled: 3, neutralMinionsKilled: 0, turretKills: i, doubleKills: 0, tripleKills: 0, quadraKills: 0, pentaKills: 0, win: p.win } })) });
    const summary = { matches: 60, completeMatches: 60, wins: 30, sources: [], latestGameCreation: Date.now() };
    localStorage.setItem('configSetting', JSON.stringify({ theme: 'light', isGameInTips: true, isGameInWindow: true }));
    const teammate = { ...profile, puuid: 'p7', summonerId: 8, gameName: '历史队友', summonerLevel: 0 };
    const observer = new MutationObserver(() => { if (!window.__qaFirstProfile && document.body?.textContent.includes('Lv 1008')) {
        window.__qaFirstProfile = performance.now();
        observer.disconnect();
    } });
    observer.observe(document, { childList: true, subtree: true, characterData: true });
    window.__qaCalls = [];
    window.__qaCreated = [];
    window.__qaHistory = [];
    window.__qaProfileCache = new URLSearchParams(location.search).get('profileCache');
    window.__TAURI_EVENT_PLUGIN_INTERNALS__ = { unregisterListener() { } };
    window.__TAURI_INTERNALS__ = { metadata: { currentWindow: { label }, currentWebview: { windowLabel: label, label } }, transformCallback(fn) { callbacks.set(++n, fn); return n; }, unregisterCallback(id) { callbacks.delete(id); }, convertFileSrc(p) { return p; }, invoke: async (cmd, args = {}) => {
            window.__qaCalls.push(cmd);
            if (cmd === 'reconnect_database') {
                window.__qaProfileCache = null;
                return;
            }
            if (cmd === 'database_status') {
                const available = window.__qaProfileCache !== 'unavailable';
                return { available, message: available ? 'PostgreSQL 已连接' : 'PostgreSQL 连接失败' };
            }
            if (window.__qaProfileCache && ['get_app_state', 'get_cached_summoner_fallback', 'get_cached_summoner_by_id', 'search_cached_summoners'].includes(cmd)) {
                if (window.__qaProfileCache === 'unavailable') throw Error('PostgreSQL 连接失败');
                return cmd === 'search_cached_summoners' ? [] : null;
            }
            if (cmd === 'plugin:menu|new') {
                window.__qaTrayItem = args.options.items.find(i => i.id === 'matchDetail');
                return [1, 'menu'];
            }
            if (cmd === 'plugin:tray|new')
                return [2, 'tray'];
            if (cmd === 'plugin:window|primary_monitor')
                return { scaleFactor: 1.5, workArea: { size: { width: 1920, height: 1200 } } };
            if (cmd === 'plugin:webview|create_webview_window') {
                window.__qaCreated.push(args.options);
                return;
            }
            if (cmd === 'get_cached_match_history')
                window.__qaHistory.push(args.request);
            if (cmd === 'plugin:event|listen') {
                const ids = listeners.get(args.event) || [];
                ids.push(args.handler);
                listeners.set(args.event, ids);
                return args.handler;
            }
            if (cmd === 'plugin:event|emit' || cmd === 'plugin:event|emit_to') {
                for (const id of listeners.get(args.event) || [])
                    callbacks.get(id)?.({ event: args.event, id, payload: args.payload });
                return;
            }
            if (cmd === 'get_lcu_status')
                return { phase: 'disconnected', generation: 0, region: null, pid: null, port: null, updatedAt: Date.now(), reason: 'clientExited' };
            if (cmd === 'get_app_state' && args.key === 'last_local_summoner')
                return { puuid: profile.puuid, summonerId: 1, name: profile.gameName };
            if (cmd === 'get_cached_summoner_fallback' && args.puuid === 'p7' && window.__qaHoldTeammate)
                await new Promise(resolve => window.__qaReleaseTeammate = resolve);
            if (cmd === 'invoke_lcu' && args.uri === '/lol-summoner/v1/current-summoner' && window.__qaSwitchAccount)
                return { ...profile, puuid: 'p2', summonerId: 3, gameName: '替换账号' };
            if (cmd === 'get_cached_summoner_fallback')
                return args.puuid === 'p7' ? teammate : profile;
            if (cmd === 'database_summary')
                return { totalMatches: 60, totalPlayers: 10, totalParticipants: 600, modes: [] };
            if (cmd === 'get_cached_player_summary')
                return { ...summary, puuid: args.request.puuid, modeKey: args.request.modeKey ?? null };
            if (cmd === 'get_history_analysis_snapshot') {
                const m = { average: 100, delta: 10, winAverage: 105, lossAverage: 95, samples: 50 };
                return { ...summary, actualGames: 50, windowSize: 50, winRate: 54, wins: 27, losses: 23, streakType: 'win', streakCount: 2, source: 'postgres', quality: { detailCoverage: 100, completeGames: 50, detailGames: 50, totalGames: 50, metricCoverage: {}, sources: [] }, recentGames: 10, recentWins: 7, previousGames: 10, previousWins: 4, metrics: Object.fromEntries(['kda', 'damagePerMinute', 'goldPerMinute', 'csPerMinute', 'visionPerMinute', 'teamDamageShare', 'teamObjectiveScore', 'damageTakenPerMinute', 'firstTowerRate', 'firstBloodRate'].map(k => [k, m])), champions: [], positions: [], insights: [], trend: history.slice(0, 20).map(g => ({ ...g, championId: 1, kda: 3, win: true, position: 'UNKNOWN' })) };
            }
            if (cmd === 'get_cached_roster_history') return history;
            if (cmd === 'get_cached_match_history')
                return history.slice(args.request?.offset ?? 0, (args.request?.offset ?? 0) + (args.request?.limit ?? 20));
            if (cmd === 'get_cached_game_detail')
                return { rawPayload: game(args.gameId), rawPayloadSgp: null };
            if (cmd === 'get_cached_session_for_lcu_game_id')
                return { lcuGameId: args.gameId, queueId: 2400, picks: roster };
            if (cmd === 'search_cached_summoners')
                return [{ ...teammate, profileSource: 'match_player' }];
            if (cmd === 'get_cached_moderation')
                return [];
            if (cmd === 'get_cached_team_match_history')
                return [];
            if (cmd === 'plugin:window|get_all_windows')
                return [label];
            if (cmd === 'plugin:webview|get_all_webviews')
                return [{ label, windowLabel: label }];
            if (cmd === 'asset_cache_size')
                return 0;
            if (cmd === 'invoke_lcu' || cmd === 'fetch_sgp_match_history')
                throw Error('Offline test made network IPC: ' + cmd);
            return null;
        } };
})();
