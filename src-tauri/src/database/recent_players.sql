WITH recent AS (
    (SELECT puuid, updated_at FROM summoners ORDER BY updated_at DESC, puuid LIMIT $1)
    UNION ALL
    (SELECT puuid, updated_at FROM match_players ORDER BY updated_at DESC, puuid LIMIT $1)
), candidates AS (
    SELECT puuid, MAX(updated_at) AS last_seen FROM recent GROUP BY puuid
    ORDER BY last_seen DESC, puuid LIMIT $1
)
SELECT c.puuid, COALESCE(s.summoner_id, p.summoner_id, 0) AS summoner_id,
       s.game_name, s.tag_line, s.display_name, COALESCE(s.summoner_name,p.summoner_name) AS summoner_name,
       s.summoner_level, s.profile_icon_id, 0::REAL AS sim,
       CASE WHEN s.puuid IS NULL THEN 'match_player' ELSE 'summoner' END AS profile_source
FROM candidates c
LEFT JOIN summoners s USING (puuid)
LEFT JOIN match_players p USING (puuid)
ORDER BY c.last_seen DESC, c.puuid
