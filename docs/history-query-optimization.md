# 历史查询与分析优化

本文总结已落地的查询、并发与计算优化措施及当前边界。

## 1. Rust / PostgreSQL 层

- **批量单事务写入**：`cache_history` 与 `cache_game_detail` 使用 `jsonb_to_recordset` 一次展开整批对局和参与者，并保持 `match_players -> matches` 一致锁顺序避免死锁。
- **防降级 upsert**：`match_participants` 冲突更新使用 `COALESCE` 与非 `UNKNOWN` 条件保护已有高质量字段；`game_details.source` 双向保留 `sgp <-> lcu` 为 `'mixed'`。
- **稳定分页与驱动方向**：`cached_history` / `cached_team_history` 均按 `m.game_creation DESC, m.game_id DESC` 排序；`cached_team_history` 通过 `candidate_games` CTE 先从 `match_participants WHERE puuid = ANY($1)` 取候选再 `JOIN matches`，避免在冷门玩家场景下全量倒序扫描 `matches`。
- **最近玩家索引（Schema v6）**：为 `summoners` 与 `match_players` 增加 `(updated_at DESC, puuid)` 索引，空输入候选查询从超时降至亚毫秒级（见 [architecture-validation.md](architecture-validation.md)）。
- **完整性口径对齐**：`player_summary.complete_matches` 与 `analytics.rs` 的 `complete_games` 均收紧为 10 名唯一参与者、两队各 5 人。

## 2. 前端并发与缓存层

- **单飞请求合并**：`databaseCache.ts` 按 `databaseCacheRevision + 查询参数` 合并并发读取；写入递增版本号后，旧响应不能回填缓存。
- **全局汇总同步失效**：`cacheHistory` 写入成功后同步置空前端 `summaryCache.current`，与 Rust `summary_cache` 失效保持一致。
- **可取消与分片让出**：历史分析支持 `AbortController`；关系扫描每 100 场让出事件循环，窗口与筛选变更防抖 200ms。
- **补齐重试控制**：`queueHydration` 在失败或 `recentHistoryVerified === false` 时立即删除缓存条目以便重试；历史分析补齐尝试按数据指纹记录 5 分钟重试间隔。

## 3. 分析算法层

- **关系图单遍扫描**：`buildNetworkAnalysis` 从 `O(P² × G)` 改为单遍扫描每场证据并更新在场玩家连线。
- **预分配与缓存复用**：`buildPlayerPartyGroups` 循环外预构 `observedGames`；`buildPartyGroupsStructure` 消除 `flatMap` 查找当前局，并在滑动窗口松弛中避免重复构建 `Set`/边界值；`historyEvidence`、`partyMembership`、`participantLookup` 基于不可变对象做 `WeakMap` 增量复用。
- **举报刷新零重扫**：`loadModerationMap` 远端更新完成后经回调触发 `applyTeamAnalysis`，仅重新叠加 overlay。

## 4. 当前边界

- 首次未命中缓存的大样本（5,000 唯一对局）关系分析仍在前端主线程/异步切片中执行。
- `AbortController` 可阻止后续异步步骤，但已发出的单次原生 SQL / 网络请求仍需等待其返回。
- `databaseCacheRevision` 仅在当前 WebView 内生效，跨窗口写入依赖缓存 TTL 或手动刷新。
