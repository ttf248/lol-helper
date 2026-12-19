# 本地试验台架构与开发运行说明

> 本文用于维护本地试验台的前端、Tauri/Rust 后端、窗口和开发启动方式。

## 1. 总体结构

协议和数据接口的详细说明见：[项目使用的协议与接口](protocols.md)。

本地试验台是一个 Tauri 2 桌面应用。项目在职责上分为前端和后端，但开发时不应把它理解成两个需要分别手动启动的网络服务。

```text
Vite / Node.js（仅开发环境）
        │  http://localhost:1420、HMR
        ▼
Tauri / local-test-lab.exe（Rust 宿主与后端）
        │  Tauri IPC：invoke / emit
        ▼
Vue WebView 页面通过 IPC 调用 Rust
        │  Rust 发起 HTTP / WebSocket
        ▼
League Client（LCU 服务）
```

开发时通常可以观察到以下进程：

| 进程或运行时 | 是否只在开发环境存在 | 主要职责 |
| --- | --- | --- |
| Vite / Node.js | 是 | 提供前端页面、TypeScript/Vue 构建和热更新，监听 `http://localhost:1420` |
| Tauri CLI | 是 | 启动 `pnpm dev`、编译并运行 Rust 应用，负责开发编排 |
| `local-test-lab.exe` | 否 | Tauri 宿主、Rust 后端、系统能力和 LCU 通信 |
| WebView2 | 否 | 在桌面窗口中渲染 Vue 页面；具体实现可能包含 WebView2 子进程 |
| League Client | 外部程序 | 提供本地试验台使用的 LCU REST/WebSocket 接口 |

打包环境不会启动 Vite。前端先构建到 `dist`，然后由 `local-test-lab.exe` 加载；WebView2 仍负责渲染页面。

## 2. 前端职责

前端代码位于 `src/`，负责：

- Vue 页面、组件、交互和状态管理；
- 主界面、查询战绩（包括本地搜索召唤师）、战绩分析和最近对局等窗口；
- 通过 `invoke()` 调用 Rust 命令；
- 通过 Tauri 事件接收客户端启动、游戏流程等状态变化；
- 在隐藏的 `background` 页面中协调监听、快捷键和窗口创建。

`background` 不是 Rust 后端服务，而是一个隐藏的 Vue/WebView 页面。它负责在前端侧维持后台逻辑，并调用 Rust 后端。

主要入口：

- `src/background/background.ts`：后台页面的事件和游戏流程协调；
- `src/background/utils/creatWindow.ts`：创建和管理 Tauri WebView 窗口；
- `src/main/`：主界面与设置抽屉；
- `src/queryMatch/`：查询对局与历史分析工作区（包含本地搜索召唤师与拆分后的 `analytics/` 子组件）；
- `src/recentMatch/`：全景战绩分析 / 实时与离线复盘对局面板；
- `src/shared/`：跨窗口共享层（设计令牌消费、类型契约、配置/HTTP/窗口桥接、按域拆分的数据库门面 `services/db/`、`domain/teamMetrics.ts`、`domain/format.ts` 与统一面板 `components/matchBoard/`）。

## 3. Tauri 窗口模型

Tauri 首先创建主窗口；首屏列表就绪后创建隐藏后台，空库或数据库不可用时由两秒计时器启动。首次打开主窗口不依赖后台监听、登录状态或数据库检查完成。托盘重开和其他业务窗口由后台创建。

| 窗口标签 | 页面 | 用途 |
| --- | --- | --- |
| `background` | `src/background/index.html` | 隐藏后台协调页面 |
| `mainWindow` | `src/main/index.html` | 主界面 |
| `queryMatchWindow` | `src/queryMatch/index.html` | 查询对局 |
| `recentMatchWindow` | `src/recentMatch/index.html` | 全景战绩分析 / 实时与离线复盘对局面板 |

这些页面是多个前端 WebView 窗口，不是多个独立的 Rust 后端服务。它们共享同一个 `local-test-lab.exe` 进程中的 Tauri/Rust 后端状态。

相关代码：

- `src-tauri/tauri.conf.json`：声明初始窗口和开发前端地址；
- `src/background/utils/creatWindow.ts`：创建窗口；
- `src-tauri/src/lib.rs`：注册窗口插件、状态和 Tauri commands。

## 4. Rust 后端职责

Rust 代码位于 `src-tauri/src/`，由 `local-test-lab.exe` 承载，主要负责：

- 读取 `LeagueClientUx.exe` 的启动参数，获取 LCU 端口、Token 和区域；
- 通过 LCU REST/WebSocket 接口查询召唤师、对局和游戏状态；
- 监听 League Client 启动以及游戏流程事件；
- 监听全局键盘事件；
- 查找并跟踪 LOL 窗口位置，调整本地试验台窗口停靠位置；
- 启动 LOL；
- 读取和修改游戏配置，例如窗口模式；
- 管理跨窗口共享状态，并把事件发送回前端。

Rust 后端本身不是一个单独监听 HTTP 端口的 Web 服务。前端通过 Tauri IPC 调用 Rust commands，Rust 再访问 League Client 的 LCU 服务。

主要实现：

- `src-tauri/src/lib.rs`：应用入口、共享状态、commands 和插件注册；
- `src-tauri/src/lcu.rs`：LCU 通信、客户端监听、游戏流程和配置操作；
- `src-tauri/src/shaco/utils/process_info.rs`：读取 League Client 进程参数；
- `src-tauri/src/lol_window_tracker.rs`：LOL 窗口跟踪和停靠。

## 5. 前后端通信

前端调用 Rust 的典型路径是：

```text
Vue 页面
  └─ invoke("invoke_lcu", ...)
       └─ Tauri IPC
            └─ Rust command
                 └─ LCU REST / WebSocket
```

Rust 侧使用 `#[tauri::command]` 暴露命令，并在 `src-tauri/src/lib.rs` 的 `generate_handler!` 中注册。Rust 侧还可以通过 `emit`/`emit_to` 向指定 WebView 页面发送事件。

主窗口首先按 PUUID 从 PostgreSQL 读取资料与战绩。搜索候选覆盖资料库和历史参赛玩家。登录期间可以按 Riot ID 调用 LCU 查询新玩家。单局详情与分析使用相同的本地缓存，当前查看的玩家决定阵营视角。

### 连接、缓存和窗口生命周期

- Rust 宿主管理唯一的 `LcuConnectionManager`。每个 REST 请求使用当前会话快照。进程 PID、端口、大区或凭证变化时，管理器替换连接、递增 `generation` 并切换 WebSocket 订阅。守护任务从 2 秒、3 秒退避到 5 秒，持续等候客户端启动。
- WebView 初始化时先订阅 `lcu_connection_changed`，再读取 `get_lcu_status`。连接代数与时间戳共同约束状态更新。登录身份变化通过 `lcu_account_changed` 广播，SGP 凭证及区域路由随会话失效。键盘监听在宿主进程中只注册一次。
- Windows 宿主沿用现有提权清单以读取客户端进程参数。若后续改用 League 的 lockfile，应先验证不同安装路径、分区与权限下的发现和重连行为，再评估降低权限。日志仅记凭证长度、请求状态与耗时。
- PostgreSQL 连接串按 `FRANK_DATABASE_URL`、`%APPDATA%\local-test-lab\db.json` 的 `databaseUrl` 或 `url` 字段的顺序选择。设置面板可查看状态、重新连接并管理图片缓存。启动时迁移到 v6，账号和设置存于 `app_state`，举报结果存于 `moderation_cache`。
- 图片协议 `asset-cache://localhost` 由 Rust 处理。WebView2 使用对应的 HTTP 协议主机。本地文件位于 `%LOCALAPPDATA%\local-test-lab\asset-cache`。同一文件的写入串行化，缓存上限为 256 MiB。离线缺失的图标以内置 SVG 显示。
- 主窗口与对局面板均可缩放。`recentMatchWindow` 可从托盘独立打开，也可接收 `replayGameId` 查看本地十人阵容。亮暗主题通过 `theme_changed` 即时同步至各窗口与 Naive UI。

## 6. 开发启动方式

### 推荐：同时启动前端和后端

```powershell
.\.vscode\tauri-msvc.cmd tauri dev
```

`src-tauri/tauri.conf.json` 中的 `beforeDevCommand` 会自动执行 `pnpm dev`，因此不需要另外打开终端手动启动前端。

VS Code 中使用：

- `Local Test Lab: Tauri Dev (auto UAC)`：启动 Vite、Tauri 和 Rust 后端，普通 VS Code 可用；包装脚本会自动请求 UAC，并支持前端热更新；
- `Local Test Lab: Rust Backend (MSVC, Administrator)`：使用 MSVC 调试器启动 Rust 后端，前端使用预先构建的 `dist`，适合定位 Rust 代码；由于目标程序自身要求提权，建议以管理员身份运行 VS Code。

### 只启动前端

```powershell
pnpm dev
```

这只能验证 Vue/Vite 页面。页面中的 Tauri `invoke()`、窗口创建和 Rust 功能不会正常工作，因为没有 `local-test-lab.exe` 宿主。

### 正式构建

```powershell
pnpm run tauri build
```

该命令会先执行 `pnpm build`，再编译并打包 Tauri 应用。

## 7. 权限模式

`src-tauri/build.rs` 为 Debug/Release 构建都声明了 `requireAdministrator`。原因是 Rust 后端需要读取 `LeagueClientUx.exe` 的命令行，以获得 LCU 端口和认证 Token；Windows 可能拒绝普通权限进程访问这些信息。

VS Code 本身不必管理员运行。`.vscode/tauri-msvc.cmd` 检测到当前终端未提升时，会通过 `.vscode/elevate-tauri.ps1` 请求一次 UAC，并在提升后的进程中启动 Tauri。这样前端 Vite 和 Rust/Tauri 后端仍由同一个 `tauri dev` 流程启动，但日志可能显示在 UAC 启动的新控制台窗口中。

如果某个功能需要写入受保护目录，仍可能遇到额外的文件权限限制。LCU 属于随 League
客户端提供的本地接口，Riot 官方文档明确说明它不承诺完整文档、稳定性或变更通知；因此
召唤师搜索和战绩查询应视为本地辅助功能，接口字段变化时需要同步调整 `src/lcu/`。

## 8. 维护约定

发生以下改动时，应同步更新本文：

1. 新增或删除 Tauri 窗口标签；
2. 新增、删除或重命名 Rust command；
3. 修改 `beforeDevCommand`、`devUrl` 或 `frontendDist`；
4. 修改 Debug/Release 权限策略；
5. 改变前端与 LCU 的通信方式；
6. 改变 VS Code 的启动任务或调试配置。

## 配置已有数据库

首次升级旧版且原先使用内置连接的开发机，在仓库执行 `./scripts/migrate-db-config.ps1`。脚本从旧提交读取连接参数，仅在用户尚无配置时写入 `%APPDATA%/local-test-lab/db.json`。安装包用户可设置当前用户的 `FRANK_DATABASE_URL`，或在该 JSON 文件的 `databaseUrl` 字段填写自己的 PostgreSQL 连接串，随后在设置中点击“重连数据库”。新池校验失败时，设置显示此次错误和当前连接的健康状态。
