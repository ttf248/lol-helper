"""Serve the production dist locally and exercise isolated Edge with fixture-only IPC. Requires Playwright and Edge."""

import mimetypes
from urllib.parse import urlparse, unquote
import os, sys, json, time, threading
from pathlib import Path
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from functools import partial
from playwright.sync_api import sync_playwright


class Static(SimpleHTTPRequestHandler):
    def log_message(self, *args):
        pass


server = ThreadingHTTPServer(("127.0.0.1", 0), partial(Static, directory="dist"))
threading.Thread(target=server.serve_forever, daemon=True).start()
base = "http://127.0.0.1:" + str(server.server_port)
mock = (
    Path(__file__).resolve().parents[1] / "tests/fixtures/desktop-ipc.js"
).read_text(encoding="utf-8")

with sync_playwright() as pw:
    browser = pw.chromium.launch(
        channel="msedge",
        headless=True,
        args=["--disable-gpu", "--disable-background-networking"],
    )
    context = browser.new_context(viewport={"width": 1220, "height": 780})
    context.add_init_script(mock)

    def dist_route(route):
        path = unquote(urlparse(route.request.url).path).lstrip("/")
        f = Path("dist") / path
        if f.is_file():
            route.fulfill(
                body=f.read_bytes(),
                content_type="text/javascript"
                if f.suffix == ".js"
                else (mimetypes.guess_type(str(f))[0] or "application/octet-stream"),
            )
        else:
            route.fulfill(status=404, body="")

    context.route(base + "/**", dist_route)
    context.set_offline(True)
    context.route(
        "**/asset-cache.localhost/**",
        lambda r: r.fulfill(
            body='<svg xmlns="http://www.w3.org/2000/svg" width="40" height="40"><rect width="40" height="40" fill="gray"/></svg>',
            content_type="image/svg+xml",
        ),
    )
    errors = []
    context.set_default_timeout(8000)
    page = context.new_page()
    page.on("pageerror", lambda e: errors.append(str(e)))
    page.goto(base + "/src/main/index.html")
    try:
        page.get_by_text("Lv 1008", exact=True).first.wait_for(timeout=20000)
        page.get_by_text("全景分析视角", exact=False).first.wait_for(timeout=12000)
        assert page.evaluate(
            "navigator.onLine === false && JSON.parse(localStorage.sumInfo).puuid==='p0' && window.__qaCalls.includes('get_app_state')"
        )
        print(
            "Offline Edge profile rendered at %.0f ms since navigation"
            % page.evaluate("window.__qaFirstProfile"),
            flush=True,
        )

        def connection(phase):
            page.evaluate(
                "(phase)=>window.__TAURI_INTERNALS__.invoke('plugin:event|emit',{event:'lcu_connection_changed',payload:{phase,generation:0,updatedAt:Date.now(),reason:'test'}})",
                phase,
            )
            page.locator(".lcu-status-dot[data-phase=" + phase + "]").wait_for()

        connection("connecting")
        dot = page.locator(".lcu-status-dot")
        assert dot.evaluate(
            "e=>getComputedStyle(e).animationName.includes('reconnect-pulse')"
        )
        page.emulate_media(reduced_motion="reduce")
        assert dot.evaluate("e=>getComputedStyle(e).animationName==='none'")
        connection("disconnected")
        assert page.get_by_role("status").get_by_text("离线模式").count()
        assert page.locator(".player-kpis > div").count() == 3
        for i in range(5):
            page.locator(".match-history-list .n-list-item__main > div").nth(i).click()
            expected = "蓝方 · 胜利 | 总击杀 %d | 总经济 %.1fK" % (
                15 + 5 * i,
                5 + i * 0.5,
            )
            page.get_by_text(expected, exact=True).wait_for()
            assert (
                str(40 + 5 * i)
                in page.locator(".match-details-column > strong").nth(1).inner_text()
            )
            assert ("%.1f K" % (i * 0.5)) in page.locator(
                ".score span"
            ).first.inner_text()
        search = page.get_by_placeholder("离线 · 搜索本地玩家")
        search.fill("历史队友")
        page.locator(".candidate-name", has_text="历史队友").first.click()
        page.get_by_role("button", name="返回本人").wait_for()
        page.wait_for_function(
            "document.querySelector('.match-details-column > strong')?.textContent.includes('红方')"
        )
        assert page.locator(".currentSumColor").first.inner_text() == "测试玩家7"
        assert page.get_by_role("button", name="返回本人").locator("svg").count()
        page.get_by_role("button", name="返回本人").click()
        page.get_by_text("Lv 1008", exact=True).first.wait_for()
        print(
            "Main: five cached details, ally/enemy totals and identity switch verified",
            flush=True,
        )
        print("main: offline profile, Lv 1008, cache detail loaded", flush=True)
        for w,h in [(960,560),(1024,600),(1080,680),(1220,780),(1366,768),(1920,1080)]:
            page.set_viewport_size({"width": w, "height": h})
            page.wait_for_timeout(150)
            if os.getenv("FRANK_UI_SCREENSHOTS"):
                page.screenshot(path=str(Path(os.environ["FRANK_UI_SCREENSHOTS"]) / f"frank-main-{w}.png"))
            assert page.evaluate(
                "document.documentElement.scrollWidth <= innerWidth+1"
            ), ("overflow", w)
            assert page.locator(".item-build-strip").count() == 10
            assert page.locator(".item-build-strip").evaluate_all(
                "strips=>strips.every(s=>s.scrollWidth<=s.clientWidth+1 && s.children.length===7)"
            ), ("equipment overflow", w)
        print("main: document width verified from 960 to 1920", flush=True)
        page.get_by_role("button", name="打开设置").click()
        page.locator("input[type=radio][value=dark]").click()
        assert page.evaluate("document.documentElement.classList.contains('dark')")
        page.keyboard.press("Escape")
        page.locator(".match-pagination").get_by_text("2", exact=True).click()
        page.wait_for_function("window.__qaHistory.some(r=>r.offset>0)")
        page.locator(".mode-select").click()
        page.locator(".n-base-select-option", has_text="海克斯大乱斗").click()
        page.wait_for_function("window.__qaHistory.some(r=>r.modeKey==='hex-aram')")
        page.get_by_text("历史分析", exact=True).first.click()
        page.get_by_role("button", name="海克斯大乱斗", exact=True).click()
        page.locator(".trend-strip button").first.wait_for()
        assert page.get_by_text("27 胜 23 负", exact=False).count()
        assert not page.get_by_text("最佳位置", exact=True).count()
        page.locator(".trend-strip button").first.click()
        page.locator(".n-drawer").first.wait_for()
        print(
            "main: theme switched in-place, ARAM 50-game streak and clickable trend verified",
            flush=True,
        )
        page.keyboard.press("Escape")
        page.get_by_text("对局详情", exact=True).first.click()
        page.get_by_role("button", name="全景分析视角").first.click()
        page.wait_for_function(
            "window.__qaCreated.some(o=>o.url?.includes('replayGameId='))"
        )
        replay_url = page.evaluate(
            "window.__qaCreated.find(o=>o.url?.includes('replayGameId=')).url"
        )
        main_calls = page.evaluate("window.__qaCalls")
        from collections import Counter

        print("main calls:", dict(Counter(main_calls)), flush=True)
        page.close()
        bg = context.new_page()
        bg.on("pageerror", lambda e: errors.append(str(e)))
        bg.goto(base + "/src/background/index.html")
        bg.wait_for_function(
            "window.__qaTrayItem && window.__qaCalls.includes('listen_for_client_start')"
        )
        bg.evaluate("()=>window.__qaTrayItem.handler.onmessage('matchDetail')")
        bg.wait_for_function(
            "window.__qaCreated.some(o=>o.label==='recentMatchWindow')"
        )
        cfg = bg.evaluate("window.__qaCreated.find(o=>o.label==='recentMatchWindow')")
        assert cfg["width"] == 1232 and cfg["height"] == 736 and cfg["resizable"]
        solo = context.new_page()
        solo.goto(base + "/" + cfg["url"])
        solo.get_by_text("无法读取对局", exact=True).wait_for()
        print(
            "Tray callback opened standalone panel with main page closed; offline empty state available",
            flush=True,
        )
        solo.close()
        replay = context.new_page()
        replay.on("pageerror", lambda e: errors.append(str(e)))
        replay.add_init_script("""
            window.__workerResults = 0;
            window.Worker = class extends Worker {
                constructor(...args) {
                    super(...args);
                    this.addEventListener('message', () => window.__workerResults++);
                }
            };
        """)
        replay.goto(base + "/" + replay_url)
        replay.locator(".team-player").first.wait_for(timeout=15000)
        assert replay.locator(".team-player").count() == 10
        replay.wait_for_function("window.__workerResults > 0")
        assert "100.0%" in replay.locator(".comparison .ally").inner_text()
        assert "0.0%" in replay.locator(".comparison .enemy").inner_text()
        assert replay.locator(".mini-match").count() == 100
        assert replay.locator(".header-pill--risk,.header-pill--good").count() == 0
        for w,h in [(900,540),(1024,600),(1120,660),(1280,720),(1366,768),(1440,820)]:
            replay.set_viewport_size({"width": w, "height": h})
            replay.wait_for_timeout(150)
            if os.getenv("FRANK_UI_SCREENSHOTS"):
                replay.screenshot(path=str(Path(os.environ["FRANK_UI_SCREENSHOTS"]) / f"frank-{w}.png"))
            assert replay.locator(".team-player").evaluate_all(
                "rows=>rows.every(r=>r.scrollWidth<=r.clientWidth+1)"
            ), ("card overflow", w)
            assert replay.evaluate(
                "document.documentElement.scrollWidth <= innerWidth+1"
            )
            assert replay.locator(".player-expand-button").evaluate_all(
                "(buttons)=>buttons.every(b=>b.getBoundingClientRect().bottom<=b.closest('.team-player').getBoundingClientRect().bottom+1)"
            )
        replay.get_by_role("button", name="打开关系图").click()
        graph = replay.locator("svg[aria-label=历史对局关系图]")
        graph.locator("path").first.wait_for()
        assert graph.locator('path[d*="Q"]').count() > 1
        graph.locator("path").first.dispatch_event("mouseenter")
        assert graph.locator('path[opacity="0.92"]').count() == 1
        assert graph.locator('path[opacity="0.12"]').count() > 0
        replay.keyboard.press("Escape")
        replay_calls = Counter(replay.evaluate("window.__qaCalls"))
        assert replay_calls["get_cached_roster_history"] == 1
        assert not replay_calls["get_cached_match_history"] and not replay_calls["get_cached_team_match_history"]
        print("replay: graph curves and single-edge hover verified", flush=True)
        replay.locator(".player-expand-button").first.click()
        replay.wait_for_function(
            "document.querySelectorAll('.history-grid button').length === 20",
            timeout=10000,
        )
        assert replay.locator(".evidence-grid").count() == 1
        assert replay.locator(".evidence-timeline button").count() == 8
        replay.locator(".history-grid button").nth(19).click()
        replay.locator(".n-drawer").first.wait_for(timeout=6000)
        assert not any(
            c in ("invoke_lcu", "fetch_sgp_match_history")
            for c in main_calls + replay.evaluate("window.__qaCalls")
        )
        print(
            "replay calls:",
            dict(Counter(replay.evaluate("window.__qaCalls"))),
            flush=True,
        )
        print(
            "replay: ten player cards, twentieth match drawer, no live LCU/SGP calls",
            flush=True,
        )
        replay.evaluate("""async () => {
            for (let index = 0; index < 10; index++) {
                await window.__TAURI_INTERNALS__.invoke('plugin:event|emit', {
                    event:'load_replay_game', payload:10001 + index,
                });
                await new Promise(resolve => setTimeout(resolve, 8));
            }
        }""")
        replay.wait_for_function("""document.body.textContent.includes('#10010') &&
            document.querySelectorAll('.team-player').length===10 &&
            window.__workerResults>=2 && document.querySelector('.dashboard-loading')?.textContent.includes('10/10')""")
        replay.locator(".n-drawer:visible").first.wait_for(state="hidden")
        assert replay.locator(".team-player").count() == 10
        print("replay: latest of ten rapid switches rendered", flush=True)
        rounds = int(os.getenv("FRANK_UI_REPLAYS", "0"))
        if rounds:
            cdp = context.new_cdp_session(replay)
            for i in range(rounds):
                game_id = 11000 + i
                before = replay.evaluate("window.__workerResults")
                replay.evaluate("""id => window.__TAURI_INTERNALS__.invoke('plugin:event|emit', {
                    event:'load_replay_game', payload:id,
                })""", game_id)
                replay.wait_for_function("""([id, before]) => document.body.textContent.includes('#' + id) &&
                    window.__workerResults > before && document.querySelectorAll('.team-player').length === 10 &&
                    document.querySelector('.dashboard-loading')?.textContent.includes('10/10')""",
                    arg=[game_id, before], timeout=15000)
                if (i + 1) % 10 == 0 or i == rounds - 1:
                    replay.wait_for_timeout(350)
                    cdp.send("HeapProfiler.collectGarbage")
                    heap = cdp.send("Runtime.getHeapUsage")["usedSize"] / 1048576
                    dom = cdp.send("Memory.getDOMCounters")
                    print(f"Replay {i+1}: heap={heap:.2f} MiB, DOM={dom}, workers={len(replay.workers)}", flush=True)
                    assert len(replay.workers) <= 1, "stale analysis workers"
            cdp.detach()
        session = context.new_page()
        session.on("pageerror", lambda e: errors.append(str(e)))
        session.goto(base + "/src/main/index.html")
        session.get_by_text("Lv 1008", exact=True).first.wait_for()
        session.evaluate(
            "()=>{window.__qaHoldTeammate=true;window.__qaSwitchAccount=true}"
        )
        session.get_by_placeholder("离线 · 搜索本地玩家").fill("历史队友")
        session.locator(".candidate-name", has_text="历史队友").first.click()
        session.wait_for_function("Boolean(window.__qaReleaseTeammate)")
        session.evaluate("""()=>window.__TAURI_INTERNALS__.invoke('plugin:event|emit',{event:'lcu_connection_changed',
        payload:{phase:'connected',generation:1,updatedAt:Date.now(),region:'TEST',reason:'fixture'}})""")
        session.wait_for_function("JSON.parse(localStorage.sumInfo).puuid==='p2'")
        session.evaluate(
            "()=>{window.__qaHoldTeammate=false;window.__qaReleaseTeammate()}"
        )
        session.get_by_role("button", name="返回本人").wait_for()
        session.wait_for_function(
            "document.querySelector('.currentSumColor')?.textContent==='测试玩家7'"
        )
        print(
            "Reconnected with a different local account while teammate lookup was pending; teammate still selected",
            flush=True,
        )
        for cache, title in (
            ("empty", "暂无可显示的离线玩家档案"),
            ("unavailable", "无法连接本地数据库"),
        ):
            boundary = context.new_page()
            boundary.on("pageerror", lambda e: errors.append(str(e)))
            boundary.add_init_script("localStorage.removeItem('sumInfo')")
            boundary.goto(base + "/src/main/index.html?profileCache=" + cache)
            result = boundary.locator(".n-result")
            result.get_by_text(title, exact=True).wait_for()
            assert "登录状态" not in result.inner_text()
            if cache == "empty":
                open_teammate = """() => window.__TAURI_INTERNALS__.invoke('plugin:event|emit', {
                    event: 'navigate_summoner', payload: {puuid: 'p7', summonerId: 8}
                })"""
                boundary.evaluate(open_teammate)
                result.get_by_text("本地没有这位玩家的档案", exact=True).wait_for()
                boundary.get_by_role("button", name="返回本人").click()
                result.get_by_text(title, exact=True).wait_for()
                boundary.evaluate(open_teammate)
                result.get_by_text("本地没有这位玩家的档案", exact=True).wait_for()
                boundary.evaluate("window.__qaProfileCache = null")
                expected_player = "历史队友"
            else:
                assert "重连数据库" in result.inner_text()
                boundary.get_by_role("button", name="打开设置").click()
                boundary.get_by_text("PostgreSQL 连接失败", exact=True).wait_for()
                boundary.get_by_role("button", name="重连数据库").click()
                boundary.get_by_text("PostgreSQL 已连接", exact=True).wait_for()
                boundary.keyboard.press("Escape")
                expected_player = "测试召唤师"
            boundary.get_by_role("button", name="重新读取档案").click()
            boundary.locator(".query-profile").get_by_text(expected_player, exact=True).wait_for()
            boundary.locator(".match-history-list .n-list-item").first.wait_for()
            calls = boundary.evaluate("window.__qaCalls")
            assert "invoke_lcu" not in calls and "fetch_sgp_match_history" not in calls
            boundary.close()
        print("Offline empty cache, missing teammate and unavailable database recovered on retry", flush=True)
        assert not errors, errors[:4]
    except Exception:
        for p in context.pages:
            print(
                "view:",
                p.url,
                "text:",
                p.locator("body").inner_text()[:420],
                "last IPC:",
                p.evaluate("window.__qaCalls.slice(-12)"),
            )
        print("page errors", errors[:8])
        raise
    finally:
        browser.close()
        server.shutdown()
