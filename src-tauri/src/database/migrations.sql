CREATE TABLE IF NOT EXISTS schema_migrations (
    version INTEGER PRIMARY KEY,
    applied_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

ALTER TABLE game_details
    ADD COLUMN IF NOT EXISTS raw_payload_sgp JSONB;

ALTER TABLE game_details
    ALTER COLUMN game_duration DROP NOT NULL;

CREATE INDEX IF NOT EXISTS idx_game_details_game_creation
    ON game_details(game_creation DESC);
CREATE INDEX IF NOT EXISTS idx_detail_participants_game_id
    ON game_detail_participants(game_id);

-- SGP 只返回 gameCreation（Unix 毫秒），历史详情已经有主时间戳时，
-- 也要补齐冗余的 TIMESTAMPTZ 字段，避免旧数据永久为空。
UPDATE game_details
SET game_creation_date = to_timestamp(game_creation / 1000.0)
WHERE game_creation_date IS NULL
  AND game_creation > 0;

INSERT INTO schema_migrations(version)
VALUES (2), (3)
ON CONFLICT(version) DO NOTHING;

-- ── v4：召唤师模糊搜索索引 ────────────────────────────────────────
-- 搜索只读取 summoners 表；不再为了候选排序统计 match_participants。
-- pg_trgm GIN 索引支持 % (相似度阈值) 操作符下的 WHERE 子句索引命中。
CREATE INDEX IF NOT EXISTS idx_summoners_game_name_trgm
    ON summoners USING GIN (game_name gin_trgm_ops);
CREATE INDEX IF NOT EXISTS idx_summoners_tag_line_trgm
    ON summoners USING GIN (tag_line gin_trgm_ops);
CREATE INDEX IF NOT EXISTS idx_summoners_summoner_name_trgm
    ON summoners USING GIN (summoner_name gin_trgm_ops);

INSERT INTO schema_migrations(version)
VALUES (4)
ON CONFLICT(version) DO NOTHING;
-- v5: 完全离线支撑迁移 ─────────────────────────────────────────────
-- 1. 修复 game_sessions 缺失 phase 列（与 cache_game_session / 读取 SQL 对齐）
ALTER TABLE game_sessions
    ADD COLUMN IF NOT EXISTS phase TEXT NOT NULL DEFAULT 'EndOfGame';

-- 2. 应用级元数据与默认离线账号持久化（摆脱对 localStorage 单点依赖）
CREATE TABLE IF NOT EXISTS app_state (
    key TEXT PRIMARY KEY,
    value JSONB NOT NULL,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 3. 历史玩家搜索补齐：给 match_players 建 pg_trgm 索引，让 25 万+ 历史玩家全部可离线检索
CREATE INDEX IF NOT EXISTS idx_match_players_summoner_name_trgm
    ON match_players USING GIN (summoner_name gin_trgm_ops);
CREATE INDEX IF NOT EXISTS idx_summoners_display_name_trgm
    ON summoners USING GIN (display_name gin_trgm_ops);

-- 4. 修复已有 matches.mode_key = 'unknown' 的脏数据（按 queue_id 回填）
UPDATE matches
SET mode_key = CASE
    WHEN queue_id IN (400, 430, 490) THEN 'match'
    WHEN queue_id IN (420, 440) THEN 'ranked'
    WHEN queue_id = 450 THEN 'aram'
    WHEN queue_id IN (2400, 2401) THEN 'hex-aram'
    ELSE 'other'
END
WHERE mode_key = 'unknown' AND queue_id > 0;

-- 5. 本地黑名单/举报记录缓存表（支持离线读取，联网时异步刷新）
CREATE TABLE IF NOT EXISTS moderation_cache (
    platform_id TEXT NOT NULL,
    summoner_id BIGINT NOT NULL,
    marked BOOLEAN NOT NULL DEFAULT FALSE,
    report_count INTEGER NOT NULL DEFAULT 0,
    blacklist_count INTEGER NOT NULL DEFAULT 0,
    positive_count INTEGER NOT NULL DEFAULT 0,
    records JSONB NOT NULL DEFAULT '[]'::jsonb,
    fetched_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    PRIMARY KEY (platform_id, summoner_id)
);

-- 6. 玩家统计物化视图/辅助索引：加速离线分页、按模式筛选与玩家总览
CREATE INDEX IF NOT EXISTS idx_participants_game_puuid
    ON match_participants(game_id, puuid);
CREATE INDEX IF NOT EXISTS idx_game_detail_participants_puuid_game
    ON game_detail_participants(puuid, game_id DESC);

INSERT INTO schema_migrations(version)
VALUES (5)
ON CONFLICT(version) DO NOTHING;

-- v6: recent player suggestions read the first page of each source by recency.
CREATE INDEX IF NOT EXISTS idx_summoners_recent
    ON summoners(updated_at DESC, puuid);
CREATE INDEX IF NOT EXISTS idx_match_players_recent
    ON match_players(updated_at DESC, puuid);

INSERT INTO schema_migrations(version) VALUES (6) ON CONFLICT(version) DO NOTHING;
