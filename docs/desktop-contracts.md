# 桌面接口与回归基线

基线提交为 `38d912b`。下表记录 Rust 注册的业务命令及前端字面量调用所在模块。动态调用或兼容入口以注册表为准。

| Tauri command | 前端模块 |
|---|---|
| `get_lcu_status` | src/utils/lcuStatus.ts |
| `reconnect_lcu` | src/utils/lcuStatus.ts |
| `get_lol_region` | 宿主注册入口 |
| `start_listener` | 宿主注册入口 |
| `invoke_lcu` | src/lcu/index.ts |
| `fetch_sgp_match_history` | src/lcu/sgpMatch.ts |
| `get_match_list` | 宿主注册入口 |
| `is_game_start` | src/background/background.ts, src/background/gameFlow.ts |
| `get_ingame_players` | src/recentMatch/utils/querySummoner.ts |
| `init_keyboard` | src/background/background.ts |
| `listen_for_client_start` | src/background/background.ts |
| `launch_lol` | 宿主注册入口 |
| `start_tracking_loop` | src/background/utils/creatWindow.ts |
| `sync_tracker_config` | src/main/common/setting.vue, src/background/utils/creatWindow.ts |
| `set_borderless_mode` | 宿主注册入口 |
| `check_borderless_mode` | 宿主注册入口 |
| `get_app_state` | src/recentMatch/utils/databaseCache.ts, src/background/utils/config.ts |
| `set_app_state` | src/recentMatch/utils/databaseCache.ts, src/background/utils/config.ts |
| `get_cached_summoner_fallback` | src/recentMatch/utils/databaseCache.ts |
| `reconnect_database` | src/main/common/setting.vue |
| `get_cached_moderation` | src/recentMatch/utils/databaseCache.ts |
| `cache_moderation` | src/recentMatch/utils/databaseCache.ts |
| `asset_cache_size` | src/main/common/setting.vue |
| `clear_asset_cache` | src/main/common/setting.vue |
| `database_status` | src/recentMatch/utils/databaseCache.ts |
| `cache_match_history` | src/recentMatch/utils/databaseCache.ts |
| `get_cached_match_history` | src/recentMatch/utils/databaseCache.ts |
| `get_cached_team_match_history` | src/recentMatch/utils/databaseCache.ts |
| `database_summary` | src/recentMatch/utils/databaseCache.ts |
| `get_cached_player_summary` | src/recentMatch/utils/databaseCache.ts |
| `get_history_analysis_snapshot` | src/recentMatch/utils/databaseCache.ts |
| `cache_summoners` | src/recentMatch/utils/databaseCache.ts |
| `get_cached_summoner_by_puuid` | src/recentMatch/utils/databaseCache.ts |
| `get_cached_summoner_by_id` | src/recentMatch/utils/databaseCache.ts |
| `cache_game_detail` | src/recentMatch/utils/databaseCache.ts |
| `get_cached_game_detail` | src/recentMatch/utils/databaseCache.ts |
| `cache_game_session` | src/recentMatch/utils/databaseCache.ts |
| `get_cached_session_for_lcu_game_id` | src/recentMatch/utils/databaseCache.ts |
| `cache_champion_detail` | src/recentMatch/utils/databaseCache.ts |
| `get_cached_champion_detail` | src/recentMatch/utils/databaseCache.ts |
| `search_cached_summoners` | src/recentMatch/utils/databaseCache.ts |
| `write_frontend_log` | src/utils/logBridge.ts |

## 事件与样本

连接管理器发布 `lcu_connection_changed` 和 `lcu_account_changed`。游戏阶段经 `client_status` 投递给后台。主窗口消费 `navigate_summoner`，后台消费 `open_main_window`，对局窗口消费 `load_replay_game` 与 `recent_match_reload`。

已有匿名样本覆盖离线本人、历史队友、十人阵容、缺失详情、重复账号 ID 和过期分页请求。运行 `node --test tests/*.test.cjs` 和 `cargo test --manifest-path src-tauri/Cargo.toml`。重整前通过 55 项 Node 测试和 10 项 Rust 测试。原生进程至档案显示的三次基线为 2253、1996、1980 毫秒。


此次重整保留以上 42 个业务命令，另增 `startup_milestone({stage})`。它记录宿主就绪、主脚本执行、资料显示和列表显示的耗时。列表就绪也会唤醒等待启动的后台窗口。
