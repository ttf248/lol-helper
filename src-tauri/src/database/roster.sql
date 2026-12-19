WITH selected_matches AS (
    SELECT DISTINCT page.*
    FROM unnest($1::TEXT[]) AS roster(puuid)
    CROSS JOIN LATERAL (
        SELECT m.game_id, m.game_creation, m.queue_id, m.mode_key, m.source
        FROM matches m
        JOIN match_participants target
          ON target.game_id = m.game_id
         AND target.puuid = roster.puuid
        WHERE (
               $2::TEXT IS NULL
            OR m.mode_key = $2
            OR ($2 = 'match' AND m.queue_id IN (400, 430, 490))
            OR ($2 = 'ranked' AND m.queue_id IN (420, 440))
            OR ($2 = 'aram' AND m.queue_id IN (450))
            OR ($2 = 'hex-aram' AND m.queue_id IN (2400, 2401))
            OR ($2 = 'other' AND m.queue_id NOT IN (400, 430, 490, 420, 440, 450, 2400, 2401))
        )
          AND ($3::INTEGER IS NULL OR m.queue_id = $3)
        ORDER BY m.game_creation DESC, m.game_id DESC
        LIMIT $4 OFFSET $5
    ) AS page
)
SELECT selected_matches.game_id, selected_matches.game_creation,
       selected_matches.queue_id, selected_matches.mode_key,
       selected_matches.source,
       EXISTS(SELECT 1 FROM game_details d WHERE d.game_id = selected_matches.game_id) AS detail_available,
       COALESCE(
           jsonb_agg(
               jsonb_build_object(
                   'puuid', p.puuid,
                   'summonerId', p.summoner_id,
                   'summonerName', p.summoner_name,
                   'teamId', p.team_id,
                   'championId', p.champion_id,
                   'position', p.position,
                   'kills', p.kills,
                   'deaths', p.deaths,
                   'assists', p.assists,
                   'win', p.win
               ) ORDER BY p.puuid
           ) FILTER (WHERE p.puuid IS NOT NULL),
           '[]'::jsonb
       ) AS participants
FROM selected_matches
JOIN match_participants p ON p.game_id = selected_matches.game_id
GROUP BY selected_matches.game_id, selected_matches.game_creation,
         selected_matches.queue_id, selected_matches.mode_key,
         selected_matches.source
ORDER BY selected_matches.game_creation DESC, selected_matches.game_id DESC
