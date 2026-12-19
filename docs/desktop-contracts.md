# 桌面接口契约

本文记录 Rust 宿主注册的 Tauri commands、跨窗口事件与回归基线。

## 1. Tauri Commands

| 命令 | 主要调用方 | 用途 |
| --- | --- | --- |
| `get_lcu_status` / `reconnect_lcu` | `src/utils/lcuStatus.ts` | 查询或手动重连 LCU 会话 |
| `invoke_lcu` | `src/lcu/index.ts` | 经 Rust 代理调用 LCU REST |
| `fetch_sgp_match_history` | `src/lcu/sgpMatch.ts` | 经 Rust 代理请求 SGP 战绩 |
| `is_game_start` | `src/background/` | 判断是否进入游戏 |
| `get_ingame_players` | `src/recentMatch/utils/querySummoner.ts` | 读取 Live Client Data 玩家列表 |
| `init_keyboard` / `listen_for_client_start` | `src/background/background.ts` | 全局热键与客户端启动监听 |
| `start_tracking_loop` / `sync_tracker_config` | `src/main/main.ts`、`src/main/common/setting.vue` | LOL 窗口跟踪与贴边配置 |
| `get_lol_region` / `start_listener` / `get_match_list` / `launch_lol` / `set_borderless_mode` / `check_borderless_mode` | 宿主注册入口 | 区域、监听、启动与无边框模式兼容入口 |
| `startup_milestone` | 启动探针 | 记录宿主就绪、主脚本、资料与首屏列表耗时并唤醒后台 |
| `database_status` / `reconnect_database` | `databaseCache.ts`、`setting.vue` | 数据库健康探测与安全重连 |
| `database_summary` / `get_cached_player_summary` | `databaseCache.ts` | 全局与单人缓存汇总 |
| `cache_match_history` / `get_cached_match_history` / `get_cached_team_match_history` | `databaseCache.ts` | 单人/团队战绩读写（防降级 upsert） |
| `get_cached_roster_history` | `shared/services/db/history.ts` | 一次读取阵容中各玩家的分页历史和双方共享证据 |
| `get_history_analysis_snapshot` | `databaseCache.ts` | 生成单人历史分析快照 |
| `cache_summoners` / `get_cached_summoner_by_puuid` / `get_cached_summoner_by_id` / `get_cached_summoner_fallback` / `search_cached_summoners` | `databaseCache.ts` | 召唤师档案缓存与搜索 |
| `cache_game_detail` / `get_cached_game_detail` | `databaseCache.ts` | 单局详情缓存 |
| `cache_game_session` / `get_cached_session_for_lcu_game_id` | `databaseCache.ts` | 结束阵容会话快照 |
| `cache_champion_detail` / `get_cached_champion_detail` | `databaseCache.ts` | 英雄详情缓存 |
| `get_cached_moderation` / `cache_moderation` | `databaseCache.ts` | 举报/黑名单本地缓存 |
| `get_app_state` / `set_app_state` | `databaseCache.ts`、`background/utils/config.ts` | 持久化设置与最近登录账号 |
| `asset_cache_size` / `clear_asset_cache` | `setting.vue` | 本地图片缓存统计与清理 |
| `write_frontend_log` | `src/utils/logBridge.ts` | 前端日志转发至宿主日志文件 |

## 2. 跨窗口事件

| 事件 | 发送方 | 消费方 | 说明 |
| --- | --- | --- | --- |
| `history_changed` | Rust 数据库命令 | 各业务窗口 | `{ revision, players, detail }`，按参与者数组和可选详情 ID 失效。重连成功时 `players=null`，清空缓存。乱序事件仍要逐条处理 |
| `session_changed` | Rust 数据库命令 | 各业务窗口 | 按数字对局 ID 清除会话缓存 |
| `lcu_connection_changed` | Rust 连接管理器 | 各业务窗口 | 含 `phase`、`generation`、`updatedAt`、`region` |
| `lcu_account_changed` | Rust 连接管理器 | 主窗口 / 后台 | 登录账号变化时刷新身份与 SGP 凭证 |
| `client_status` | Rust 监听任务 | `background` | 推送 gameflow 阶段变化 |
| `navigate_summoner` | 对局面板 / 搜索 | `mainWindow` | 跳转查看指定玩家（带请求 ID） |
| `open_main_window` | 托盘 / 面板 | `background` | 唤起主窗口 |
| `load_replay_game` / `recent_match_reload` | 主窗口 / 托盘 | `recentMatchWindow` | 加载指定 `replayGameId` 或刷新面板 |
| `theme_changed` | 设置抽屉 | 所有窗口 | 亮暗主题即时同步 |

## 3. 离线与异常契约

- 空库：展示“暂无可显示的离线玩家档案”，支持查看队友缺失提示与重试。
- 数据库不可用：展示“无法连接本地数据库”，提供打开设置与重连入口；重连失败保留原连接池。
- 离线模式：`navigator.onLine === false` 或 LCU 未连接时不发起 `invoke_lcu` / `fetch_sgp_match_history`。

## 4. 回归测试基线

- `pnpm test`：92 项 Node 单元测试通过。
- `cargo test --manifest-path src-tauri/Cargo.toml`：12 项默认 Rust 单元测试通过（另有 5 项默认跳过，隔离环境验证其中 4 项，在线 LCU 测试单独运行）。
- `pnpm exec vue-tsc --noEmit` & `pnpm run build`：零错误通过。
