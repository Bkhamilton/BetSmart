-- Read-only inspection; run only against the explicitly confirmed target.
select
  (select count(*) from (select "gameId" from public."Games" group by "gameId" having count(*) > 1) d) as duplicate_game_ids,
  (select count(*) from public."Games" where "gameId" is null or "seasonId" is null
    or "homeTeamId" is null or "awayTeamId" is null or timestamp is null or date is null) as incomplete_games,
  (select count(*) from (
    select "seasonId", "homeTeamId", "awayTeamId", timestamp
    from public."Games" group by "seasonId", "homeTeamId", "awayTeamId", timestamp having count(*) > 1
  ) d) as duplicate_fixtures,
  (select jsonb_agg(jsonb_build_object('league', l."leagueName", 'season', s.season,
    'type', s."seasonType", 'start', s."startDate", 'end', s."endDate")
    order by l."leagueName", s."startDate")
   from public."Seasons" s join public."Leagues" l on l.id = s."leagueId"
   where l."leagueName" in ('NBA', 'NFL', 'MLB', 'NHL')
     and s."endDate" >= current_date - 7 and s."startDate" <= current_date + 370) as seasons,
  (select count(*) from pg_catalog.pg_proc p join pg_catalog.pg_namespace n on n.oid = p.pronamespace
   where n.nspname = 'public' and p.proname = 'refresh_game_markets') as market_refresh_functions,
  (select jsonb_agg(jsonb_build_object('table', c.relname, 'name', con.conname,
    'definition', pg_catalog.pg_get_constraintdef(con.oid)) order by c.relname, con.conname)
   from pg_catalog.pg_constraint con
   join pg_catalog.pg_class c on c.oid = con.conrelid
   join pg_catalog.pg_namespace n on n.oid = c.relnamespace
   where n.nspname = 'public' and c.relname in ('Games', 'BetTargets', 'BetMarkets')) as constraints,
  (select jsonb_agg(jsonb_build_object('table', table_name, 'default', column_default, 'identity', is_identity))
   from information_schema.columns where table_schema = 'public'
     and table_name in ('Games', 'BetTargets', 'BetMarkets') and column_name = 'id') as id_defaults;
