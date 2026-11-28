import { reactive, watch } from "vue";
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
    accountRevision: 0, port: null as string | null, updatedAt: 0, reason: "startup", get connected() { return this.phase === "connected"; },
});
let initialization: Promise<void> | undefined;
const apply = (snapshot: LcuSnapshot) => {
    if (snapshot.generation > lcuStatus.generation ||
        (snapshot.generation === lcuStatus.generation && snapshot.updatedAt >= lcuStatus.updatedAt)) {
        Object.assign(lcuStatus, snapshot);
    }
};
export const initLcuStatus = () => initialization ??= (async () => {
    const stops = [];
    try {
        stops.push(await listen<LcuSnapshot>("lcu_connection_changed", ({payload}) => apply(payload)));
        stops.push(await listen("lcu_account_changed", () => { lcuStatus.accountRevision++; }));
        apply(await invoke<LcuSnapshot>("get_lcu_status"));
    } catch {
        stops.forEach(stop => stop());
        initialization = undefined;
    }
})();
export const onLcuConnection = (handler: (phase: LcuSnapshot["phase"]) => void, immediate = true) =>
    watch(() => [lcuStatus.phase, lcuStatus.generation] as const,
        ([phase]) => handler(phase), { immediate });
export const onLcuAccountChange = (handler: () => void) =>
    watch(() => lcuStatus.accountRevision, handler);
export const reconnectLcu = async () => apply(await invoke<LcuSnapshot>("reconnect_lcu"));
