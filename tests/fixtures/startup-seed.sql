INSERT INTO summoners(puuid,summoner_id,game_name,tag_line,summoner_level,profile_icon_id) VALUES('qa-p0',1,'QA local','QA',1008,1);
INSERT INTO app_state(key,value) VALUES('last_local_summoner','{"puuid":"qa-p0","summonerId":1,"name":"QA local"}');
INSERT INTO match_players(puuid,summoner_id,summoner_name) VALUES('qa-p1',NULL,'QA team');
INSERT INTO matches(game_id,queue_id,mode_key,game_creation,source) VALUES(9010,2400,'hex-aram',1730000000000,'fixture');
INSERT INTO match_participants(game_id,puuid,summoner_id,summoner_name,team_id,champion_id,position,kills,deaths,assists,win) VALUES(9010,'qa-p0',1,'QA local',100,1,'UNKNOWN',2,1,7,true);
