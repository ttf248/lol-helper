SELECT * FROM (SELECT DISTINCT ON (puuid) * FROM (
SELECT summoner.puuid,
       summoner.summoner_id,
       summoner.game_name,
       summoner.tag_line,
       summoner.display_name,
       summoner.summoner_name,
       summoner.summoner_level,
       summoner.profile_icon_id,
       GREATEST(
           similarity(COALESCE(summoner.game_name, ''),     $1),
           similarity(COALESCE(summoner.tag_line, ''),      $1),
           similarity(
               COALESCE(summoner.game_name, '') ||
               CASE WHEN COALESCE(summoner.tag_line, '') = ''
                    THEN '' ELSE '#' || summoner.tag_line END,
               $1
           ),
           similarity(COALESCE(summoner.summoner_name, ''), $1),
           similarity(COALESCE(summoner.display_name, ''),  $1)
       )::REAL AS sim, 'summoner' AS profile_source, summoner.updated_at
  FROM summoners AS summoner
 WHERE (
       summoner.game_name         % $1
    OR summoner.tag_line          % $1
   OR (
       COALESCE(summoner.game_name, '') ||
       CASE WHEN COALESCE(summoner.tag_line, '') = ''
            THEN '' ELSE '#' || summoner.tag_line END
   ) % $1
   OR summoner.summoner_name     % $1
   OR summoner.display_name      % $1
   OR summoner.game_name         ILIKE '%' || $1 || '%'
   OR summoner.tag_line          ILIKE '%' || $1 || '%'
   OR (
       COALESCE(summoner.game_name, '') ||
       CASE WHEN COALESCE(summoner.tag_line, '') = ''
            THEN '' ELSE '#' || summoner.tag_line END
   ) ILIKE '%' || $1 || '%'
   OR summoner.summoner_name     ILIKE '%' || $1 || '%'
   OR summoner.display_name      ILIKE '%' || $1 || '%'
   )
 UNION ALL
 SELECT p.puuid, COALESCE(s.summoner_id,p.summoner_id,0), s.game_name, s.tag_line,
        s.display_name, p.summoner_name, s.summoner_level, s.profile_icon_id,
        similarity(p.summoner_name,$1), CASE WHEN s.puuid IS NULL THEN 'match_player' ELSE 'summoner' END,
        p.updated_at
 FROM (
     SELECT puuid, summoner_id, summoner_name, updated_at
     FROM match_players
     WHERE summoner_name % $1 OR summoner_name ILIKE '%' || $1 || '%'
     ORDER BY similarity(summoner_name,$1) DESC, updated_at DESC, puuid LIMIT $2
 ) p LEFT JOIN summoners s USING (puuid)
 ) hits ORDER BY puuid, profile_source DESC, sim DESC, updated_at DESC
 ) unique_hits ORDER BY sim DESC, updated_at DESC NULLS LAST, puuid
 LIMIT $2
