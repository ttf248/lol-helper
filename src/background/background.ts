import { Window as AppWindow } from "@tauri-apps/api/window";
import { initLcuStatus, type LcuSnapshot } from "@/utils/lcuStatus";
import "./utils/tray.ts";
import { GameFlow } from "./gameFlow.ts";
import { invoke } from "@tauri-apps/api/core";
import { emitTo, listen } from "@tauri-apps/api/event";
import { MainWindow } from "./utils/creatWindow.ts";
import { TaskTracker } from "./utils/TaskTracker.ts";
import { configInit, getClientPath } from "@/background/utils/config.ts";
import { installLogBridge } from "@/utils/logBridge";
import { installGlobalErrorHandlers, logger } from "@/utils/logger";

class Background {
	private gameFlow: GameFlow;
	private taskTracker: TaskTracker;

	constructor() {
		new MainWindow();
		this.gameFlow = new GameFlow();
		this.taskTracker = new TaskTracker();
		void this.initializeListeners();
	}

	private async initializeListeners() {
		// 先注册监听，再启动 Rust 侧客户端探测，避免客户端已经运行时丢失首个事件。
		await listen("open_main_window", async () => { if (!await AppWindow.getByLabel("mainWindow")) new MainWindow(); });
        await initLcuStatus();
        await listen<LcuSnapshot>("lcu_connection_changed", async ({ payload }) => {
            if (payload.phase === "connected") {
                await invoke("init_keyboard");
                await getClientPath();
                await this.gameFlow.recoverGameInWindow();
            } else if (payload.phase === "disconnected" && !await invoke<boolean>("is_game_start")) {
                await emitTo("recentMatchWindow", "hide_live_panel");
            }
        });
        await listen<string>("client_status", (event) => {
			logger.debug({
				tag: "background.client_status",
				message: "收到 client_status 事件",
				context: { payload: event.payload },
			});
			void this.handleClientStatus(event.payload);
		});
		await listen("recoverGameWindow", () => {
			void this.gameFlow.recoverGameInWindow();
		});

		try {
			await invoke("listen_for_client_start");
		} catch (error) {
			logger.error({
				tag: "background.listen_for_client_start",
				message: "启动客户端状态监听失败",
				context: { error: String(error).slice(0, 200) },
			});
		}
	}

	private handleClientStatus(status: string) {
		switch (status) {
			case "GameStart":
				this.gameFlow.showHideMainWin(false, "GameStart");
				void this.gameFlow.initGameInWindow();
				break;
			case "EndOfGame":
                void this.gameFlow.writeGameInfo();
                break;
            case "PreEndOfGame":
                void this.gameFlow.writeGameInfo();
				void emitTo("recentMatchWindow", "hide_live_panel");
				this.gameFlow.showHideMainWin(true, "EndOfGame");
				this.taskTracker.completeTask();
				break;
			case "Matchmaking":
				this.gameFlow.sendMesToMain("Matchmaking");
				break;
			case "ReadyCheck":
				void this.gameFlow.writeGameInfo();
				break;
			case "Lobby":
				this.gameFlow.sendMesToMain("Lobby");
				break;
			case "None":
				this.gameFlow.sendMesToMain("None");
				break;
		}
	}

}

// background 窗口是唯一的日志聚合点。先完成监听注册，再创建其它窗口和
// 启动业务，避免首批前端日志在桥接器尚未就绪时丢失。
const bootstrap = async () => {
  try {
    await installLogBridge();
  } catch {
    // 日志桥是可选能力，不能因为事件监听失败而阻止主业务启动。
  }
  installGlobalErrorHandlers();
  await configInit();
  new Background();
  logger.info({
    tag: "background.bootstrap",
    message: "后台窗口已就绪",
  });
};

void bootstrap();
