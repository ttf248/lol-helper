import { invoke } from "@tauri-apps/api/core";
import { WebviewWindow } from "@tauri-apps/api/webviewWindow";
import { window } from "@tauri-apps/api";
import { emitTo } from "@tauri-apps/api/event";
import { readConfigSetting } from "./config";
import { ConfigSettingTypes } from "../types";

const MAIN_WINDOW_SIZE = { width: 1220, height: 780, minWidth: 1080, minHeight: 680 };
// 对局内面板需要同时容纳双方各 5 名玩家；固定窗口过窄时，
// 玩家卡片会被压缩，历史战绩也无法保持同一条基线。
async function recentMatchWindowSize() {
	// The JS monitor wrapper drops workArea. The native result includes it in physical pixels.
	const monitor = await invoke<{
		workArea: { size: { width: number; height: number } };
		scaleFactor: number;
	} | null>("plugin:window|primary_monitor").catch(() => null);
	const size = monitor?.workArea?.size;
	const hasWorkArea = monitor && monitor.scaleFactor > 0 && size && size.width > 0 && size.height > 0;
	const width = hasWorkArea ? Math.floor(size.width / monitor.scaleFactor) : screen.availWidth;
	const height = hasWorkArea ? Math.floor(size.height / monitor.scaleFactor) : screen.availHeight;
	return {
		width: Math.max(1120, Math.min(1440, width - 48)),
		height: Math.max(660, Math.min(820, height - 64)),
		minWidth: 1120,
		minHeight: 660,
	};
}

export class MainWindow {
	constructor() {
		const webview = new WebviewWindow("mainWindow", {
			title: "本地试验台 - 我的战绩",
			url: "src/main/index.html",
			...MAIN_WINDOW_SIZE,
			visible: false,
			resizable: true,
			decorations: false,
			center: true,
			transparent: true,
		});
		webview.once("tauri://created", async function () {
			webview.show();
			const isTracker: ConfigSettingTypes = readConfigSetting();

			const enabled = isTracker.lolTracker > 0;
			const side = isTracker.lolTracker === 1 ? "Left" : "Right";
			// 1. 同步配置到后端状态
			await invoke("sync_tracker_config", { enabled, side });

			// 2. 尝试启动循环（内部有锁，不怕多次执行）
			await invoke("start_tracking_loop");
		});
	}
}

export class RecentMatchWindow {
	private static creating = false;

	private static async create(replayGameId?: number) {
		const size = await recentMatchWindowSize();
		const webview = new WebviewWindow("recentMatchWindow", {
			title: "对局详情",
			url: "src/recentMatch/index.html" + (replayGameId ? `?replayGameId=${replayGameId}` : ""),
			...size,
			resizable: true,
			decorations: false,
			center: true,
			visible: false,
			skipTaskbar: true,
			alwaysOnTop: true,
			transparent: true,
		});
		webview.once("tauri://created", async function () {
			try {
				await webview.show();
			} finally {
				RecentMatchWindow.creating = false;
			}
		});
		webview.once("tauri://error", () => {
			RecentMatchWindow.creating = false;
		});
	}

	public static async ensure(replayGameId?: number) {
		const existing = await window.Window.getByLabel("recentMatchWindow");
		if (existing !== null) {
			await emitTo("recentMatchWindow", replayGameId ? "load_replay_game" : "recent_match_reload", replayGameId ?? null);
			await existing.show();
			return;
		}

		if (RecentMatchWindow.creating) return;
		RecentMatchWindow.creating = true;
		try {
			await RecentMatchWindow.create(replayGameId);
		} catch (error) {
			RecentMatchWindow.creating = false;
			throw error;
		}
	}
}
