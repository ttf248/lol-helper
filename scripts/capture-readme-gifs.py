"""Capture animated GIF demos of core UI flows into docs/assets/ using Playwright + headless Edge + Pillow."""

from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from io import BytesIO
from pathlib import Path
from urllib.parse import unquote, urlparse
import mimetypes
import threading

from PIL import Image
from playwright.sync_api import sync_playwright

ROOT = Path(__file__).resolve().parents[1]
DIST = ROOT / "dist"
OUT = ROOT / "docs" / "assets"
OUT.mkdir(parents=True, exist_ok=True)


class Static(SimpleHTTPRequestHandler):
    def log_message(self, *args):
        pass


def snap(page, frames, duration_ms=900, width=960):
    raw = page.screenshot(type="png")
    img = Image.open(BytesIO(raw)).convert("RGB")
    height = round(img.height * width / img.width)
    img = img.resize((width, height), Image.Resampling.LANCZOS)
    frames.append((img, duration_ms))


def save_gif(frames, name):
    # Quantize each frame against a shared adaptive palette for clean, compact GIFs.
    first = frames[0][0].quantize(colors=128, method=Image.Quantize.MEDIANCUT)
    quantized = [first]
    for img, _ in frames[1:]:
        quantized.append(img.quantize(palette=first, dither=Image.Dither.NONE))
    durations = [d for _, d in frames]
    dest = OUT / name
    quantized[0].save(
        dest,
        save_all=True,
        append_images=quantized[1:],
        duration=durations,
        loop=0,
        optimize=True,
    )
    print(f"Saved {dest.relative_to(ROOT)} ({dest.stat().st_size // 1024} KB, {len(frames)} frames)", flush=True)


def main():
    server = ThreadingHTTPServer(("127.0.0.1", 0), partial(Static, directory=str(DIST)))
    threading.Thread(target=server.serve_forever, daemon=True).start()
    base = f"http://127.0.0.1:{server.server_port}"
    mock = (ROOT / "tests/fixtures/desktop-ipc.js").read_text(encoding="utf-8")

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
            f = DIST / path
            if f.is_file():
                ctype = (
                    "text/javascript"
                    if f.suffix == ".js"
                    else (mimetypes.guess_type(str(f))[0] or "application/octet-stream")
                )
                route.fulfill(body=f.read_bytes(), content_type=ctype)
            else:
                route.fulfill(status=404, body="")

        context.route(base + "/**", dist_route)
        context.set_offline(True)
        context.route(
            "**/asset-cache.localhost/**",
            lambda r: r.fulfill(
                body=(
                    '<svg xmlns="http://www.w3.org/2000/svg" width="48" height="48">'
                    '<rect width="48" height="48" rx="8" fill="#334155"/>'
                    '<text x="24" y="29" text-anchor="middle" fill="#cbd5e1" '
                    'font-family="sans-serif" font-size="14">LOL</text></svg>'
                ),
                content_type="image/svg+xml",
            ),
        )
        context.set_default_timeout(12000)

        page = context.new_page()
        page.goto(base + "/src/main/index.html")
        page.get_by_text("Lv 1008", exact=True).first.wait_for(timeout=20000)
        page.get_by_text("全景分析视角", exact=False).first.wait_for(timeout=12000)
        page.wait_for_timeout(350)

        # 1. 主界面、对局详情切换与队友搜索视角
        frames = []
        snap(page, frames, 1200)
        for i in (1, 2):
            page.locator(".match-history-list .n-list-item__main > div").nth(i).click()
            page.wait_for_timeout(300)
            snap(page, frames, 1000)
        search = page.get_by_placeholder("离线 · 搜索本地玩家")
        search.fill("历史队友")
        page.wait_for_timeout(250)
        snap(page, frames, 900)
        page.locator(".candidate-name", has_text="历史队友").first.click()
        page.get_by_role("button", name="返回本人").wait_for()
        page.wait_for_timeout(400)
        snap(page, frames, 1300)
        page.get_by_role("button", name="返回本人").click()
        page.get_by_text("Lv 1008", exact=True).first.wait_for()
        page.wait_for_timeout(300)
        snap(page, frames, 900)
        save_gif(frames, "match-details.gif")

        # 2. 历史分析面板与趋势抽屉
        frames = []
        page.locator(".mode-select").click()
        page.wait_for_timeout(200)
        page.locator(".n-base-select-option", has_text="海克斯大乱斗").click()
        page.wait_for_timeout(350)
        page.get_by_text("历史分析", exact=True).first.click()
        page.wait_for_timeout(400)
        page.get_by_role("button", name="海克斯大乱斗", exact=True).click()
        page.locator(".trend-strip button").first.wait_for()
        page.wait_for_timeout(400)
        snap(page, frames, 1400)
        page.locator(".trend-strip button").first.click()
        page.locator(".n-drawer").first.wait_for()
        page.wait_for_timeout(450)
        snap(page, frames, 1400)
        page.keyboard.press("Escape")
        page.wait_for_timeout(300)
        snap(page, frames, 900)
        save_gif(frames, "history-analytics.gif")

        # 3. 设置抽屉与亮暗主题切换
        frames = []
        page.get_by_role("button", name="打开设置").click()
        page.wait_for_timeout(400)
        snap(page, frames, 1200)
        page.locator("input[type=radio][value=dark]").click()
        page.wait_for_timeout(400)
        snap(page, frames, 1300)
        page.keyboard.press("Escape")
        page.wait_for_timeout(350)
        snap(page, frames, 1200)
        # Switch back to light for contrast
        page.get_by_role("button", name="打开设置").click()
        page.wait_for_timeout(300)
        page.locator("input[type=radio][value=light]").click()
        page.wait_for_timeout(350)
        page.keyboard.press("Escape")
        page.wait_for_timeout(300)
        snap(page, frames, 900)
        save_gif(frames, "theme-settings.gif")

        # 4. 全景分析 / 复盘对局面板 + 历史对局关系图
        page.get_by_text("对局详情", exact=True).first.click()
        page.wait_for_timeout(300)
        page.get_by_role("button", name="全景分析视角").first.click()
        page.wait_for_function("window.__qaCreated.some(o=>o.url?.includes('replayGameId='))")
        replay_url = page.evaluate(
            "window.__qaCreated.find(o=>o.url?.includes('replayGameId=')).url"
        )
        page.close()

        replay = context.new_page()
        replay.goto(base + "/" + replay_url)
        replay.locator(".team-player").first.wait_for(timeout=15000)
        replay.wait_for_timeout(500)
        frames = []
        snap(replay, frames, 1400)
        replay.get_by_role("button", name="打开关系图").click()
        graph = replay.locator("svg[aria-label=历史对局关系图]")
        graph.locator("path").first.wait_for()
        replay.wait_for_timeout(400)
        snap(replay, frames, 1200)
        graph.locator("path").first.dispatch_event("mouseenter")
        replay.wait_for_timeout(350)
        snap(replay, frames, 1400)
        replay.keyboard.press("Escape")
        replay.wait_for_timeout(450)
        replay.locator(".player-expand-button").first.click()
        replay.wait_for_function(
            "document.querySelectorAll('.history-grid button').length === 20",
            timeout=10000,
        )
        replay.wait_for_timeout(400)
        snap(replay, frames, 1200)
        replay.locator(".history-grid button").nth(0).click()
        replay.locator(".n-drawer").first.wait_for(timeout=6000)
        replay.wait_for_timeout(400)
        snap(replay, frames, 1500)
        save_gif(frames, "panoramic-replay.gif")

        replay.close()
        browser.close()
    server.shutdown()


if __name__ == "__main__":
    main()
