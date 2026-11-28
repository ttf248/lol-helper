-- v6: recent player suggestions read the first page of each source by recency.
CREATE INDEX IF NOT EXISTS idx_summoners_recent
    ON summoners(updated_at DESC, puuid);
CREATE INDEX IF NOT EXISTS idx_match_players_recent
    ON match_players(updated_at DESC, puuid);

INSERT INTO schema_migrations(version) VALUES (6) ON CONFLICT(version) DO NOTHING;
