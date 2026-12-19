# 项目使用的协议与接口

本文汇总应用外部接口与内部通信协议，明确各类接口的稳定性与边界。

## 结论摘要

- **LCU** 是 League Client 本机接口，并非 Riot 正式承诺稳定性的公共开发者 API。
- **SGP** 是 Riot 区域战绩服务接口，依赖客户端 entitlements token，作为 LCU 的补充数据源。
- **Live Client Data API** 运行在 `https://127.0.0.1:2999`，为 Riot 官方文档化的游戏内只读接口。
- 项目不使用 Riot Developer Portal API Key，也不调用 `https://{region}.api.riotgames.com`。

## 1. LCU（League Client Update API）

启动时通过读取 `LeagueClientUx.exe` 命令行参数获取：

- `--app-port`：动态本地端口
- `--remoting-auth-token`：本地认证 Token（仅保留在 Rust 宿主，不透传给前端）
- `--rso_platform_id`：大区平台标识

主要 REST 路径：

```text
GET /lol-summoner/v1/current-summoner
GET /lol-summoner/v1/summoners
GET /lol-summoner/v1/summoners/{id}
GET /lol-match-history/v1/products/lol/current-summoner/matches
GET /lol-match-history/v1/products/lol/{puuid}/matches
GET /lol-match-history/v1/games/{gameId}
GET /lol-gameflow/v1/session
GET /entitlements/v1/token
```

WebSocket 订阅：

```text
/lol-gameflow/v1/gameflow-phase
```

实现位置：`src-tauri/src/shaco/rest.rs`、`src-tauri/src/shaco/ws.rs`、`src-tauri/src/lcu/connection.rs`、`src-tauri/src/lcu/listener.rs`、`src/lcu/aboutMatch.ts`。

## 2. SGP 区域战绩服务

主要路径：

```text
GET /match-history-query/v1/products/lol/player/{puuid}/SUMMARY
```

区域服务器配置见 `src/resources/areaList.ts`（例如 `https://xxx-sgp.lol.qq.com:21019`、`https://xxx.sgp.pvp.net`）。认证方式为通过 LCU 获取 entitlements token 并携带 `Authorization: Bearer <token>` 与 `x-akari-token-type: entitlements`。

实现位置：`src/lcu/sgpMatch.ts`（Token 单飞与 401 重试）、`src-tauri/src/lcu.rs`（Rust 侧 HTTPS 代理与域名/路径限制）。

## 3. Live Client Data API

当客户端进入游戏且 `gameflow` 会话缺少阵容数据时，Rust 宿主通过 `https://127.0.0.1:2999` 读取本机游戏内实时数据（`src-tauri/src/shaco/ingame.rs`），包括 `/GetLiveclientdataAllgamedata`、`/GetLiveclientdataPlayerlist`、`/GetLiveclientdataGamestats` 等端点。

## 4. 内部通信与本地资源协议

- **Tauri IPC**：前端通过 `invoke()` 调用 Rust 命令，通过事件监听状态变更；完整清单见 [desktop-contracts.md](desktop-contracts.md)。
- **PostgreSQL**：通过 `FRANK_DATABASE_URL` 或 `%APPDATA%\local-test-lab\db.json` 连接，保存离线真值缓存。
- **`asset-cache://localhost`**：Rust 宿主提供的本地图片协议，缓存上限 256 MiB，离线缺失返回内置 SVG。

## 5. 其他外部 HTTP 服务

| 服务 | 用途 |
| --- | --- |
| `http://121.40.58.64:8412` | 黑名单/举报附加信息查询 |
| `https://game.gtimg.cn` | 英雄、装备、技能等静态资源 |
| `https://wegame.gtimg.com` | 召唤师头像等静态资源 |
| `https://raw.communitydragon.org` | 社区英雄图标等资源 |

## 6. 合规与安全约定

1. LCU Token、SGP entitlements token 仅用于本机通信，日志中严格脱敏。
2. 客户端升级后优先排查进程参数、LCU 路径与字段变化。
3. 外部举报服务连续失败两次后自动熔断 10 分钟，不影响核心战绩与组队分析功能。
