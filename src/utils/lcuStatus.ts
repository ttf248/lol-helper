import { reactive } from "vue";
import { listen } from "@tauri-apps/api/event";
import { invoke } from "@tauri-apps/api/core";

export interface LcuSnapshot {
    phase: "connected" | "connecting" | "disconnected";
    generation: number;
    region: string | null;
    pid: number | null;
    port: string | null;
    updatedAt: number;
    reason: string;
}
export const lcuStatus = reactive({
    phase: "disconnected" as LcuSnapshot["phase"], generation: 0, region: null as string | null,
    port: null as string | null, updatedAt: 0, reason: "startup", get connected() { return this.phase === "connected"; },
});
let initialization: Promise<void> | undefined;
const apply = (snapshot: LcuSnapshot) => {
    if (snapshot.generation >= lcuStatus.generation && snapshot.updatedAt >= lcuStatus.updatedAt) Object.assign(lcuStatus, snapshot);
};
export const initLcuStatus = () => initialization ??= (async () => {
    await listen<LcuSnapshot>("lcu_connection_changed", ({ payload }) => apply(payload));
    apply(await invoke<LcuSnapshot>("get_lcu_status"));
})().catch(() => { initialization = undefined; });
export const reconnectLcu = async () => apply(await invoke<LcuSnapshot>("reconnect_lcu"));
