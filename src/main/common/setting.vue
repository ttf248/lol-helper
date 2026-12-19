<script setup lang="ts">
import { Ref, ref, onMounted } from "vue";
import type { ConfigSettingTypes } from "@/shared/types/config";
import {
  NDrawerContent,
  NButton,
  NSwitch,
  NRadio,
  NScrollbar,
} from "naive-ui";
import { relaunch } from "@tauri-apps/plugin-process";
import { invoke } from "@tauri-apps/api/core";
import { theme, setTheme } from "@/utils/themeBus";
import { readConfigSetting, saveConfigSetting } from "@/shared/services/config";
import { getDatabaseStatus } from "@/shared/services/db";

const config: Ref<ConfigSettingTypes> = ref(readConfigSetting());
const database = ref("正在连接 PostgreSQL");
const reconnectError = ref("");
const size = ref(0);

async function updateStorage() {
  database.value = (await getDatabaseStatus()).message;
  size.value = await invoke<number>("asset_cache_size");
}

async function reconnect() {
  reconnectError.value = "";
  try {
    await invoke("reconnect_database");
  } catch (error) {
    reconnectError.value = String(error);
  }
  await updateStorage();
}

async function clearImages() {
  await invoke("clear_asset_cache");
  await updateStorage();
}

onMounted(updateStorage);

declare const __APP_VERSION__: string;
const version = __APP_VERSION__;

const saveConfig = () => {
  saveConfigSetting(config.value);
};

const changeTheme = (value: "light" | "dark") => {
  config.value.theme = value;
  saveConfig();
  void setTheme(value);
};

const changeAutoAdhere = async (key: number) => {
  config.value.lolTracker = key;
  saveConfig();
  const enabled = key > 0;
  const side = key === 1 ? "Left" : "Right";
  await invoke("sync_tracker_config", { enabled, side });
};

const restart = async () => {
  await relaunch();
};
</script>

<template>
  <n-drawer-content
    title="设置"
    closable
    body-style="padding: 0"
    body-content-style="padding: 0"
  >
    <n-scrollbar style="max-height: 416px" content-style="padding: 12px 18px 16px">
      <div class="settings-grid">
        <section class="settings-group">
          <h3 class="group-title">外观与窗口</h3>

          <div class="setting-row">
            <div class="setting-copy">
              <strong>主题样式</strong>
              <span>切换亮色与深色界面并同步至全部窗口</span>
            </div>
            <div class="setting-control">
              <n-radio
                :checked="theme === 'light'"
                value="light"
                name="theme-mode"
                @click="changeTheme('light')"
              >
                白羽清风
              </n-radio>
              <n-radio
                :checked="theme === 'dark'"
                value="dark"
                name="theme-mode"
                @click="changeTheme('dark')"
              >
                幽黑星空
              </n-radio>
            </div>
          </div>

          <div class="setting-row">
            <div class="setting-copy">
              <strong>窗口吸附</strong>
              <span>跟随游戏客户端边缘自动停靠</span>
            </div>
            <div class="setting-control">
              <n-radio
                :checked="config.lolTracker === 0"
                :value="0"
                name="lol-tracker"
                @click="changeAutoAdhere(0)"
              >
                关闭
              </n-radio>
              <n-radio
                :checked="config.lolTracker === 1"
                :value="1"
                name="lol-tracker"
                @click="changeAutoAdhere(1)"
              >
                左侧
              </n-radio>
              <n-radio
                :checked="config.lolTracker === 2"
                :value="2"
                name="lol-tracker"
                @click="changeAutoAdhere(2)"
              >
                右侧
              </n-radio>
            </div>
          </div>

          <div class="setting-row">
            <div class="setting-copy">
              <strong>自动打开游戏内面板</strong>
              <span>进入对局后自动弹出，快捷键 Shift+Tab 显示/隐藏</span>
            </div>
            <n-switch v-model:value="config.isGameInWindow" @update:value="saveConfig" />
          </div>
        </section>

        <section class="settings-group">
          <h3 class="group-title">数据与缓存</h3>

          <div class="setting-row">
            <div class="setting-copy">
              <strong>{{ database }}</strong>
              <span v-if="reconnectError" class="text-error">最近重连失败：{{ reconnectError }}</span>
              <span v-else>本地战绩与对局详情缓存引擎</span>
            </div>
            <n-button size="small" @click="reconnect">重连数据库</n-button>
          </div>

          <div class="setting-row">
            <div class="setting-copy">
              <strong>离线图片缓存</strong>
              <span>已使用 {{ (size / 1048576).toFixed(1) }} MiB</span>
            </div>
            <n-button size="small" @click="clearImages">清理缓存</n-button>
          </div>
        </section>

        <section class="settings-group">
          <h3 class="group-title">隐私与服务</h3>

          <div class="setting-row">
            <div class="setting-copy">
              <strong>启用远程黑名单服务</strong>
              <span>仅在客户端在线时刷新远端举报/黑名单记录</span>
            </div>
            <n-switch v-model:value="config.enableRemoteModeration" @update:value="saveConfig" />
          </div>
        </section>

        <section class="settings-group settings-footer">
          <div class="version-meta">
            <strong>本地试验台</strong>
            <span>版本 {{ version }} · 仅本机运行</span>
          </div>
          <n-button size="small" secondary @click="restart">重启应用</n-button>
        </section>
      </div>
    </n-scrollbar>
  </n-drawer-content>
</template>

<style scoped>
.settings-grid {
  display: flex;
  flex-direction: column;
  gap: 14px;
}

.settings-group {
  display: flex;
  flex-direction: column;
  gap: 8px;
  padding: 10px 12px;
  border-radius: var(--radius-md);
  border: 1px solid var(--border-subtle);
  background: var(--surface-subtle);
}

.group-title {
  margin: 0;
  font-size: var(--text-xs);
  font-weight: 700;
  color: var(--text-muted);
  letter-spacing: 0.04em;
}

.setting-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  padding: 6px 0;
  border-bottom: 1px solid var(--border-subtle);
}

.setting-row:last-child {
  border-bottom: 0;
  padding-bottom: 2px;
}

.setting-copy {
  display: flex;
  flex-direction: column;
  gap: 2px;
  min-width: 0;
}

.setting-copy strong {
  font-size: var(--text-sm);
  color: var(--text-primary);
}

.setting-copy span {
  font-size: var(--text-xs);
  color: var(--text-muted);
}

.setting-control {
  display: inline-flex;
  align-items: center;
  gap: 12px;
  flex-shrink: 0;
}

.text-error {
  color: var(--color-loss) !important;
}

.settings-footer {
  flex-direction: row;
  align-items: center;
  justify-content: space-between;
}

.version-meta {
  display: flex;
  flex-direction: column;
  gap: 2px;
}

.version-meta strong {
  font-size: var(--text-sm);
  color: var(--text-primary);
}

.version-meta span {
  font-size: var(--text-xs);
  color: var(--text-muted);
}
</style>
