# 架构说明

本文描述 **Local Test Lab（本地试验台）** 当前的前端分层、Tauri/Rust 宿主、窗口模型、权限与启动生命周期。

## 1. 总体拓扑

```text
Vite Dev Server（仅开发环境，http://localhost:1420）
        │
        ▼
Tauri 2 / local-test-lab.exe（Rust 宿主与后端）
  ├─ LcuConnectionManager（单宿主会话快照 + generation）
  ├─ PostgreSQL 连接池（deadpool-postgres, max_size=16, Schema v6）
  ├─ asset-cache://localhost 本地图片协议（上限 256 MiB）
  └─ tracing 日志与脱敏落地（<data_dir>/logs/app-YYYY-MM-DD.log）
        │  Tauri IPC（invoke / emit）
        ▼
WebView2 多窗口前端（Vue 3 + TypeScript + Pinia + Naive UI）
  ├─ mainWindow        主界面与设置抽屉
  ├─ background        隐藏后台协调页面（托盘、监听、热键、窗口创建）
  ├─ queryMatchWindow  独立查询与历史分析窗口
  └─ recentMatchWindow 全景战绩分析 / 实时与离线复盘面板
```

打包环境下前端产物位于 `dist/`，由 `local-test-lab.exe` 直接加载，不依赖 Node.js 或 Vite。

## 2. 前端分层

| 目录 | 职责 |
| --- | --- |
| `src/shared/` | 跨窗口共享内核：`styles/tokens.css`、类型契约、配置/HTTP/窗口桥接、`services/db/`、`domain/`（`teamMetrics`、`format`、`matchMode`、`analytics/trend`、`party`）、`components/matchBoard/MatchBoardPanel` |
| `src/main/` | 主窗口入口、离线空状态与分组设置抽屉 |
| `src/queryMatch/` | 召唤师搜索、战绩分页、单局详情、历史分析（`components/analytics/` 6 个子组件）与 `useMatchPartyAnalysis` |
| `src/recentMatch/` | 实时与离线复盘、分阶段加载历史、调度分析 Worker，Worker 不可用时在本地计算 |
| `src/shared/domain/history/` | 历史标准化、身份匹配与完整度判断 |
| `src/shared/domain/party/` | 对局证据、双通道组队判定、交手统计、关系评分与展示排序 |
| `src/shared/services/db/` | 保留 `databaseCache.ts` 入口，按历史、详情、档案、英雄与分析拆分读写，统一协调缓存和并发请求 |
| `src/background/` | 隐藏后台窗口：订阅游戏流程事件、维护托盘入口、创建/复用业务窗口 |
| `src/lcu/` | LCU 与 SGP REST 请求封装、Token 单飞刷新与 401 重试 |
| `src/utils/` | `lcuStatus`、脱敏日志桥接 `logBridge`、`lru`、导航与主题总线 `themeBus` |

依赖方向约束：`src/shared/` 不得反向依赖具体业务页面目录（如 `queryMatch/`、`recentMatch/`）；趋势计算已下沉至 `src/shared/domain/analytics/trend.ts`。

## 3. 窗口与启动生命周期

1. **主窗口优先**：Tauri 启动时先创建 `mainWindow`，不阻塞于 LCU 连接、登录状态或数据库迁移。
2. **后台延迟唤醒**：首屏战绩列表就绪后通过 `startup_milestone` 唤醒隐藏 `background`；空库或数据库不可用时由两秒定时器兜底启动。
3. **跨窗口复用**：`recentMatchWindow` 可从托盘独立打开，也可通过 `replayGameId` 参数离线复盘本地十人阵容。
4. **主题即时同步**：设置抽屉切换亮暗模式后广播 `theme_changed`，同步更新所有已打开窗口与 Naive UI 主题。

5. 主窗口和复盘窗口按可用宽度调整布局。装备栏按容器宽度分配七个格位，给查询按钮预留空间。

## 4. Rust 宿主核心职责

- **连接管理（`src-tauri/src/lcu/connection.rs`）**：唯一的 `LcuConnectionManager`。PID、端口、大区或凭证变化时替换会话、递增 `generation` 并切换 WebSocket 订阅；守护任务按 `2s -> 3s -> 5s` 退避轮询。
- **全局热键与窗口跟踪（`global_key.rs`、`lol_window_tracker.rs`）**：键盘监听在宿主进程内仅注册一次；可选跟踪 LOL 窗口位置并贴边停靠。
- **数据库管理（`src-tauri/src/database.rs` + `database/*.rs`）**：
  - 按 `FRANK_DATABASE_URL` → `%APPDATA%\local-test-lab\db.json`（`databaseUrl` / `url`）读取连接串；
  - 使用 `pg_advisory_xact_lock` 与 `schema_migrations` 原子迁移到 **Schema v6**；
  - 设置页重连数据库时先验证候选连接池并完成迁移，成功后再替换活动池，失败则保留原健康连接。
- **图片缓存（`src-tauri/src/asset_cache.rs`）**：拦截 `asset-cache://localhost`，写入按文件路径串行化，首次盘点后按字节差增量记账，超过 256 MiB 触发淘汰；离线缺失时回退内置 SVG 占位图。

阵容历史通过 `get_cached_roster_history` 批量读取。宿主写入后发送 `history_changed` 或 `session_changed`，各窗口按参与者和对局清理缓存。

## 5. 权限模型与开发启动

`src-tauri/build.rs` 为 Debug/Release 构建均声明 `requireAdministrator`，用于读取 `LeagueClientUx.exe` 命令行参数以提取 `--app-port` 与 `--remoting-auth-token`。

```powershell
.\.vscode\tauri-msvc.cmd tauri dev   # 推荐：自动请求 UAC 并启动 Vite + Tauri
pnpm run tauri build                 # 构建 Windows x64 安装包（msi / nsis）
```

如需升级旧版内置连接配置，可运行 `./scripts/migrate-db-config.ps1` 将连接参数写入 `%APPDATA%\local-test-lab\db.json`。

## 6. 维护约定

以下变更发生时需同步更新本文：

1. 新增、删除或重命名 Tauri 窗口标签或 Rust command；
2. 调整 `beforeDevCommand`、`devUrl` 或 `frontendDist`；
3. 更改提权策略或数据库迁移版本；
4. 改变 LCU/SGP 通信链路或 `src/shared/` 边界。
