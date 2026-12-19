# LOL Helper（Local Test Lab / 本地试验台）

面向 Windows 的 League Client 桌面辅助与离线复盘工具，基于 **Tauri 2 + Rust + Vue 3 + TypeScript + PostgreSQL** 构建。提供本机 LCU/SGP 战绩查询、跨场次历史分析、组队关系启发式推断，以及可独立运行的十人全景复盘面板。

[下载最新版本](https://github.com/ttf248/lol-helper/releases/latest) · [查看源码](https://github.com/ttf248/lol-helper) · [文档目录](docs/)

> 本项目依赖 League Client 本机接口（LCU）与区域战绩服务（SGP），二者均不属于 Riot 公共开发者 API，客户端升级可能导致字段或路径变化。

## 核心功能演示

> 以下动态 GIF 均由 `python scripts/capture-readme-gifs.py` 基于生产构建与匿名离线 IPC 样本自动录制。

### 1. 离线档案、对局详情与队友视角切换

首屏优先从本地 PostgreSQL 恢复账号与最近对局；点击任意对局切换详情，搜索本地历史玩家即可切换视角查看红/蓝方数据并随时“返回本人”。

![主界面与对局详情动态演示](docs/assets/match-details.gif)

### 2. 历史分析与趋势抽屉

按模式（排位、匹配、大乱斗、海克斯大乱斗等）回顾胜率趋势、连胜/连败、常用英雄、位置分布与胜负差异洞察；点击趋势点可直接拉出单局详情抽屉。

![历史分析与趋势抽屉动态演示](docs/assets/history-analytics.gif)

### 3. 设置抽屉与亮暗主题即时切换

集中管理数据库连接状态与重连、本地图片缓存清理、窗口跟随策略以及亮暗主题即时切换（跨窗口同步 `theme_changed`）。

![设置抽屉与亮暗主题切换动态演示](docs/assets/theme-settings.gif)

### 4. 全景分析 / 复盘对局面板与关系图

支持实时对局与历史 `replayGameId` 离线复盘：展示十人阵容、近期战绩卡片、疑似开黑组合、展开 20 场历史记录，并通过 SVG 历史对局关系图直观查看同队/交手连线。

![全景分析与关系图动态演示](docs/assets/panoramic-replay.gif)

## 功能特性

- **LCU / SGP 双源查询**：单宿主 `LcuConnectionManager` 管理会话与重连代数，优先查询 LCU，缺失时自动通过区域 SGP 补全完整 10 人阵容。
- **PostgreSQL 离线真值库**：单事务 `jsonb_to_recordset` 批量写入并防止低质量摘要覆盖高质量字段；断网或未登录客户端时仍可搜索本地玩家、翻阅分页战绩与复盘历史对局。
- **双通道组队关系分析**：结合“近期窗口（当前对局 + 最近 4 场）”与“历史共享证据”，分离关系强度（时间衰减 + 连续前缀 + 窗口占比 + 最小成员频次）与证据强度，胜负与举报信息独立叠加。
- **跨窗口一致体验**：主窗口、查询/分析工作区与全景复盘面板共享 `src/shared/` 设计令牌、数据契约与 `MatchBoardPanel` 内核。

## 快速开始

### 1. 安装应用

从 [GitHub Releases](https://github.com/ttf248/lol-helper/releases/latest) 下载 Windows x64 安装包（`.msi` 或 NSIS `.exe`）。应用需要管理员权限以读取 `LeagueClientUx.exe` 的启动参数，启动时会弹出 UAC 提示。

### 2. 配置 PostgreSQL 缓存

应用按以下顺序读取数据库连接串：

1. 环境变量 `FRANK_DATABASE_URL`
2. 配置文件 `%APPDATA%\local-test-lab\db.json` 中的 `databaseUrl` 或 `url` 字段

首次使用可在 PostgreSQL 中创建账号和数据库：

```sql
CREATE ROLE lol LOGIN PASSWORD 'helper';
CREATE DATABASE lol OWNER lol;
```

应用连接后会自动建表并迁移至 **Schema v6**。若连接失败，可在设置抽屉查看原因并在修正配置后点击**重连数据库**（新连接验证通过前不会替换当前健康连接池）。

## 从源码开发与构建

### 环境要求

- Windows 10/11 x64
- Node.js 22、pnpm 9（仓库锁定 `pnpm@9.15.9`）
- Rust stable（MSVC 工具链）、Visual Studio C++ Build Tools、Windows SDK
- WebView2 Runtime
- 打包所需：WiX Toolset 3 与 NSIS
- 可选（自动化验收与录制 GIF）：Python 3.10+、Playwright、Pillow、Microsoft Edge

### 常用命令

```powershell
pnpm install --frozen-lockfile   # 安装依赖
pnpm run tauri dev               # 启动桌面端开发模式（会自动请求 UAC）
pnpm test                        # 运行 Node 单元测试
pnpm exec vue-tsc --noEmit       # 全量 TypeScript 类型检查
pnpm run build                   # 构建前端生产产物
cargo test --manifest-path src-tauri/Cargo.toml  # 运行 Rust 单元测试
pnpm run bench:party             # 组队分析基准测试
python scripts/verify-desktop-ui.py       # Edge 离线 UI 端到端验收
python scripts/capture-readme-gifs.py     # 重新录制 README 动态 GIF 截图
pnpm run tauri build             # 打包 Windows .msi / NSIS 安装包
```

> 单独运行 `pnpm dev` 仅启动前端页面，不含 Rust 宿主、LCU 通信与数据库能力。

## 项目结构

```text
src/
├─ background/    隐藏后台协调页面（客户端监听、游戏流程、托盘与窗口创建）
├─ lcu/           LCU / SGP REST 接口封装
├─ main/          主窗口与分组设置抽屉
├─ queryMatch/    召唤师搜索、战绩分页、单局详情与历史分析（含 analytics/ 子组件）
├─ recentMatch/   全景战绩分析 / 实时与离线复盘面板（组队引擎位于 shared/domain/party）
├─ shared/        跨窗口共享层（tokens、types、services/db、domain、MatchBoardPanel）
└─ utils/         LCU 状态、日志桥接、LRU、资源 URL 与导航工具
src-tauri/src/
├─ database/      PostgreSQL 连接池、v6 迁移、批量 upsert、历史/详情/分析查询
├─ lcu/           LcuConnectionManager、WebSocket 监听与全局热键
├─ shaco/         LCU REST/WS 与 Live Client Data 客户端
├─ asset_cache.rs 本地图片协议 asset-cache://（上限 256 MiB）
└─ observability/ tracing 日志落地与脱敏
docs/             架构、数据流、算法、协议、日志与验收文档
scripts/          构建、基准测试、UI 验收与 GIF 录制脚本
tests/            Node 单元测试与匿名 IPC fixtures
```

## 文档导航

| 文档 | 内容 |
| --- | --- |
| [架构说明](docs/architecture.md) | 进程与窗口模型、Rust 宿主职责、分层与启动生命周期 |
| [数据流说明](docs/data-flow.md) | 身份解析、增量同步、单局详情组装、缓存与失效机制 |
| [组队关系分析](docs/party-analysis.md) | 双通道判定口径、评分公式、缓存约束与验证指标 |
| [协议与接口](docs/protocols.md) | LCU、SGP、Live Client Data、`asset-cache://` 与外部服务边界 |
| [桌面接口契约](docs/desktop-contracts.md) | Tauri commands 清单、跨窗口事件与回归基线 |
| [历史分析路线图](docs/history-analysis-roadmap.md) | 统一事实口径、页面职责与后续规划 |
| [历史查询优化](docs/history-query-optimization.md) | 并发去重、revision 防竞态、SQL 优化与当前边界 |
| [日志规范](docs/logging-spec.md) | 文件滚动、单行格式、Tag 表、脱敏规则与排查命令 |
| [架构验收记录](docs/architecture-validation.md) | 索引实验、端到端验证、启动基准与复验命令 |
| [发布规则](docs/release-policy.md) | 发版门槛、SemVer 递增、自动发布与重发流程 |

## 自动发布

发版门槛与版本递增方式见[发布规则](docs/release-policy.md)。CNB 将 `main` 分支同步到 GitHub 后，工作流只在应用版本高于最新 Release 时构建并创建新的 `v<version>` Release；版本未递增时跳过打包。版本号必须在 `package.json` 与 `src-tauri/tauri.conf.json` 中保持一致。匹配版本号的 `v*` 标签或 GitHub Actions 手动运行可用于重发。

两个版本号不一致或版本号回退时，发布检查会失败并在 Actions 日志中说明原因。

## 许可

本项目采用 [MIT License](LICENSE)。
