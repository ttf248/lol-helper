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
    ORDER BY page.game_creation DESC, page.game_id DESC
)
SELECT selected_matches.game_id, selected_matches.game_creation,
       selected_matches.queue_id, selected_matches.mode_key,
       selected_matches.source,
       EXISTS(SELECT 1 FROM game_details d WHERE d.game_id = selected_matches.game_id) AS detail_available,
       roster.participants
FROM selected_matches
CROSS JOIN LATERAL (
    SELECT json_agg(roster_row) AS participants
    FROM (
        SELECT p.puuid, p.summoner_id AS "summonerId",
               p.summoner_name AS "summonerName", p.team_id AS "teamId",
               p.champion_id AS "championId", p.position,
               p.kills, p.deaths, p.assists, p.win
        FROM match_participants p
        WHERE p.game_id = selected_matches.game_id
        ORDER BY p.puuid
    ) AS roster_row
) AS roster
ORDER BY selected_matches.game_creation DESC, selected_matches.game_id DESC
