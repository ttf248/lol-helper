import { invoke } from "@tauri-apps/api/core";

export interface LcuError {
    code: "CLIENT_OFFLINE" | "AUTH_EXPIRED" | "HTTP_ERROR" | "TIMEOUT" | "NETWORK" | "INVALID_METHOD";
    status: number | null;
    message: string;
    retriable: boolean;
}
export const invokeLcuDetailed = async <T>(method: string, uri: string, body = "") => {
    try { return { ok: true as const, data: await invoke<T>("invoke_lcu", { method, uri, body }) }; }
    catch (cause) {
        const error: LcuError = typeof cause === "object" && cause !== null && "code" in cause
            ? cause as LcuError : { code: "NETWORK", message: String(cause), status: null, retriable: true };
        return { ok: false as const, error };
    }
};
export const invokeLcu = async <T>(method: string, uri: string, body = ""): Promise<T | null> => {
    const result = await invokeLcuDetailed<T>(method, uri, body);
    return result.ok ? result.data : null;
};
