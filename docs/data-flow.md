# 数据流与缓存说明

Vue 窗口通过 Tauri IPC 访问同一个 Rust 宿主。PostgreSQL 提供离线身份、战绩、单局详情与分析快照；LCU 与 SGP 在客户端连接期间提供增量同步。

```mermaid
flowchart LR
    Client[League Client] -->|进程参数 / WebSocket| Manager[LcuConnectionManager]
    Manager -->|连接与账号事件| Views[主窗口 / 对局面板]
    Views -->|身份 / 分页 / 快照| PG[(PostgreSQL)]
    Views -->|最新 20 场| REST[LCU REST 客户端]
    REST --> Client
    REST -->|参与者缺失时回退| SGP[SGP 区域服务]
    SGP -->|完整十人数据| PG
    REST -->|批量防降级写入| PG
    Views -->|图片请求| Assets[asset-cache://]
    Assets --> Disk[(本地图片缓存)]
```

## 1. 身份解析与搜索

- **默认账号**：在线时读取 `/lol-summoner/v1/current-summoner` 并写入 `summoners`、`app_state.last_local_summoner` 与 `localStorage.sumInfo`；离线时依次回退本地快照、`app_state` 最近账号，以及参赛次数最多的玩家。
- **指定玩家**：依次在 `summoners`、最近 `game_detail_participants` 与 `match_players` 中按 PUUID → `summonerId` → 名称解析；仅有参赛记录（ID 为 0）的玩家按 PUUID 只读展示。
- **搜索候选**：空关键词分别取 `summoners` 和 `match_players` 按 `updated_at DESC, puuid` 排名的前 N 项后合并去重（由 v6 索引加速）；非空关键词以 PUUID 合并两张来源表并标注来源。在线时可继续向 LCU 查询新玩家。
- **跨窗口导航**：跳转玩家时先持久化带请求 ID 的目标再发送 `navigate_summoner`，主窗口注册监听后消费最新目标。重连期间不覆盖用户主动切换的队友视角。

## 2. 首屏渲染与增量同步

宿主建池与窗口加载并行执行，首个数据库请求等待同一次 Schema v6 检查完成。

1. **首屏读取**：按 PUUID 并行查询本地分页战绩与玩家汇总，立即展示第一页。
2. **分页排序**：PostgreSQL 按 `m.game_creation DESC, m.game_id DESC` 稳定排序（防止同时间戳翻页重复/漏页），按实际匹配总数计算页数。
3. **后台增量**：在线时按 `当前账号 LCU -> 指定 PUUID LCU -> 区域 SGP` 检查最新一页（20 场），检测到新对局后通过单事务 `jsonb_to_recordset` 写入 PG；写入时使用 `COALESCE` / `CASE` 防止摘要字段覆盖已有的完整字段。
4. **SGP 凭证**：通过 LCU 获取 entitlements token 并按会话单飞共享，遇到 401 刷新重试一次；重连、退出或换号时清空凭证与区域路由。
5. **单局详情**：先查以 `(gameId, 视角玩家)` 为键的内存缓存，再读 PG 原始载荷；缺失且在线时调用 `/lol-match-history/v1/games/{gameId}` 写回。

## 3. 分析、面板与举报刷新

- **历史分析**：窗口快照（Rust `history_analysis_snapshot`）与全量关系分析并行读取。仅在 `result = 'all'` 时展示连续胜负；`game_duration < 300s` 的对局不计入每分钟指标；`cs_per_minute` 在 `total_minions` 存在时将缺失的 `neutral_minions` 视为 `0`；位置统计同时检查查询模式与单局自身队列，自动跳过 ARAM/海克斯大乱斗。
- **实时与复盘面板**：实时对局优先读 `gameflow` 会话，缺失时回退本机 Live Client Data；传入 `replayGameId` 时先读 `game_sessions`，再从 PG 十人详情重建。队伍胜率由 `src/shared/domain/teamMetrics.ts` 的 `computeTeamSummary` 统一计算。
- 阵容历史先批量读取本地分页和双方证据。后续阶段复用 Worker 中未变化的比赛，只传递增量。切换复盘时取消旧任务，过期结果不能覆盖当前阵容。
- 个人样本最多取 500 场。近期表现单列最近 20 场，历史加权指标使用已加载样本。共享对局不增加玩家的个人样本数。
- **举报数据**：优先读取 PG 缓存；在线且允许远端刷新时异步请求举报服务，写入 PG 后通过 `onUpdated` 回调触发 `overlayModeration` 更新展示，沿用已有评分。连续失败 2 次后暂停远端更新 10 分钟。

## 4. 缓存层级与失效规则

| 缓存 | 位置 | 上限 / TTL | 失效策略 |
| --- | --- | --- | --- |
| `summaryCache` | `cacheCoordinator.ts` | 1 项 / 30s | `cacheHistory` 写入成功或 `resetDatabaseCache` 时置空（与 Rust `summary_cache` 对齐） |
| `historyCache` | `cacheCoordinator.ts` | 64 项 / 10s | 按受影响参与者的 `puuid` 前缀失效；写入时递增 `databaseCacheRevision` |
| `teamHistoryCache` | `cacheCoordinator.ts` | 12 项 / 10s | `cacheHistory` 写入后清空 |
| `historyAnalysisCache` | `cacheCoordinator.ts` | 24 项 / 30s | 按受影响参与者的 `puuid` 前缀失效 |
| `playerAnalysisCache` | `recentAnalytics.ts` | 12 项 / 5min | `databaseCacheRevision` 变更或分析期间发生写入时不缓存 |
| `queueHydration` | `analysisSources.ts` | 64 项 | 失败或 `recentHistoryVerified === false` 时立即移除以允许重试 |
| `matchPartyCache` / `analysisResultCache` | `useMatchPartyAnalysis.ts` | 50 项 | `databaseCacheRevision` 变更时清空，key 含 `modeKey` 与 `excludeGameId` |
| `historyEvidence` / `partyMembership` / `participantLookup` | `shared/domain/party/` 与 `shared/domain/history/` | `WeakMap` | 快照及对局对象不可变；替换对象自动回收 |
