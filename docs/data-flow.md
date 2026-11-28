# 战绩查询与复盘的数据流

Vue 窗口通过 Tauri IPC 访问同一个 Rust 宿主。PostgreSQL 提供离线身份、战绩、单局详情、阵容与分析数据。LCU 和 SGP 在客户端连接期间提供增量数据。

```mermaid
flowchart LR
    Client[League Client] -->|进程与 WebSocket| Manager[LCU 连接管理器]
    Manager -->|状态和账号事件| Views[主窗口与对局面板]
    Views -->|身份、分页、快照| PG[(PostgreSQL)]
    Views -->|最新 20 场| REST[当前会话的 REST 客户端]
    REST --> Client
    REST -->|历史缺失时使用区域服务| SGP[SGP]
    SGP -->|完整参与者数据| PG
    REST -->|写入新增对局| PG
    Views -->|图片请求| Assets[asset-cache 协议]
    Assets --> Disk[(本地图片目录)]
```

## 身份与搜索

默认账号在线时从 `/lol-summoner/v1/current-summoner` 读取，并写入 `summoners`、`app_state.last_local_summoner` 及本地快照。离线时先用本地快照和数据库保存的最近账号，再尝试参赛次数最多的玩家。指定玩家按 PUUID、召唤师 ID 或名称查找，在 `summoners`、最近的 `game_detail_participants`、`match_players` 中依次解析。仅有参赛记录且 ID 为 0 的资料始终按 PUUID 只读展示。

搜索以 PUUID 合并 `summoners` 和 `match_players`。候选项标明“资料库”或“历史玩家”。在线时可向 LCU 补查新身份。清空 WebView 本地存储后，后台可从 `app_state` 恢复设置和最近登录账号。

## 首屏与增量同步

宿主创建连接池后，窗口加载与 PostgreSQL 表结构检查并行进行。首次需要数据库的请求等待同一次迁移完成，再读取缓存。

1. 首页按 PUUID 并行读取本地战绩与汇总，先展示已有的最近 20 场中的第一页。翻页或切换模式时，按 `limit`、`offset`、`modeKey` 或 `queueId` 在 PostgreSQL 查询，以实际匹配总数计算页数。
2. 在线时后台核对服务器最近 20 场。历史来源依次尝试当前账号 LCU、指定 PUUID 的 LCU 和区域 SGP。检测到新增对局后写入数据库并刷新仍在查看的第一页。主动回填以 20 场一页，最多 25 页。较早的本地历史仍可翻阅。
3. SGP 通过 LCU 获取 entitlements token，在同一会话内共享进行中的取证请求。401 可刷新凭证重试一次。重连、退出和换号会使前端凭证与区域路由失效，后端复用 HTTPS 连接池。
4. 单局详情先读以对局和玩家视角为键的有界内存缓存，再读 PG 内的 SGP / LCU 原始详情。在线且缺失时调用 `/lol-match-history/v1/games/{gameId}` 并写回。每次组装独立计算击杀、经济、最高值与 MVP。

## 分析与面板

- 历史分析将窗口统计与当前模式全量关系分开。胜负混合的时间序列用于计算当前连续结果，按胜或负筛选时隐藏该指标。对局时长不足 300 秒的样本跳过每分钟指标。大乱斗系列隐藏位置分析。
- 开黑趋势采用截至当前时刻的四个七日区间，边界对局只计一次。关系分析按同队和对手区分，开黑小组在两队内独立识别，四人核心与完整五人组的共场数用于判断“4 黑 + 1”。
- 实时面板从 gameflow session 获取阵容，缺失时尝试本机 Live Client Data。结束阶段根据有效 gameId 写入 `game_sessions` 和 `session_player_picks`。托盘可直接开启面板，刷新只重载当前视图。
- 历史面板传入 `replayGameId` 时先读取结束阵容，再尝试从 PG 的十人详情重建。面板按玩家读取近期记录，队伍胜率取有样本玩家各自最近最多 20 场胜率的算术平均值。展开卡片可打开单局详情，也可联动主窗口查看历史玩家。
- 举报数据先读取 PG，开启远程设置且客户端在线时才异步更新。连续两次请求失败后暂停远程更新十分钟。
