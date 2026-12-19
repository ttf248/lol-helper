import type { ConfigSettingTypes } from "@/shared/types/config";
import { invoke } from "@tauri-apps/api/core";
import { invokeLcu } from "@/lcu";

const DEFAULT_CONFIG: ConfigSettingTypes = {
  theme: "light",
  enableRemoteModeration: false,
  isGameInWindow: true,
  isGameInTips: false,
  lolTracker: 0,
  shouldCloseLOL: true,
};

export const readConfigSetting = (): ConfigSettingTypes => {
  try {
    const parsed = JSON.parse(localStorage.getItem("configSetting") || "{}");
    return { ...DEFAULT_CONFIG, ...parsed };
  } catch {
    return { ...DEFAULT_CONFIG };
  }
};

export const saveConfigSetting = (setting: ConfigSettingTypes) => {
  const saved = JSON.parse(JSON.stringify(setting)) as ConfigSettingTypes;
  localStorage.setItem("configSetting", JSON.stringify(saved));
  void invoke("set_app_state", { key: "config_setting", value: saved }).catch(() => undefined);
};

export async function configInit() {
  const saved = localStorage.getItem("configSetting")
    ? readConfigSetting()
    : await invoke<ConfigSettingTypes | null>("get_app_state", { key: "config_setting" }).catch(() => null);
  const config = localStorage.getItem("configSetting")
    ? readConfigSetting()
    : { ...DEFAULT_CONFIG, ...saved };
  config.theme = localStorage.getItem("theme") ?? config.theme;
  localStorage.setItem("theme", config.theme);
  localStorage.setItem("configSetting", JSON.stringify(config));
  return config;
}

export const getClientPath = async () => {
  const clientPath = await invokeLcu<string | null>(
    "get",
    "/data-store/v1/install-dir",
  );
  if (clientPath === null) return false;
  const storedPath = localStorage.getItem("clientPath");
  const updatedPath = clientPath.replace("LeagueClient", "TCLS\\client.exe");
  if (storedPath?.toLowerCase() !== updatedPath.toLowerCase()) {
    localStorage.setItem("clientPath", updatedPath);
  }
  return true;
};
