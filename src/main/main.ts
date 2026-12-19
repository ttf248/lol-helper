import "@/shared/services/db/events";
import { invoke } from "@tauri-apps/api/core";
import { configInit } from "@/background/utils/config";
import { setTheme } from "@/utils/themeBus";
import './style.css';
// @ts-ignore
import App from './main.vue';
import router from './router';
import useMatchStore from '@/queryMatch/store';
import { createApp, watch } from 'vue';
import { createPinia } from 'pinia';
import { logger, installGlobalErrorHandlers } from '@/utils/logger';

void invoke("startup_milestone", { stage: "main-script" });
installGlobalErrorHandlers();

const app = createApp(App);
app.config.errorHandler = (err, _vm, info) => {
  logger.error({
    tag: 'vue.error',
    message: String(err instanceof Error ? err.message : err),
    context: { info, stack: err instanceof Error ? err.stack : undefined },
  });
};
app.use(router).use(createPinia()).mount('#app')
// Initial creation and tray reopens use the same window entry point.
void configInit().then(async config => {
    await setTheme(config.theme === "dark" ? "dark" : "light");
    await invoke("sync_tracker_config", { enabled: config.lolTracker > 0, side: config.lolTracker === 1 ? "Left" : "Right" });
    await invoke("start_tracking_loop");
}).catch(error => logger.warn({tag: "window.settings", message: String(error)}));

const workspace = useMatchStore();
for (const [stage, ready] of [
    ["profile-rendered", () => Boolean(workspace.sumInfo)],
    ["list-rendered", () => Boolean(workspace.matchList?.length)],
] as const) {
    const stop = watch(ready, visible => {
        if (visible) {
            stop();
            requestAnimationFrame(() => void invoke("startup_milestone", {stage}));
        }
    }, {flush: "post"});
}
