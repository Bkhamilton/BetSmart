\set ON_ERROR_STOP on
-- Use only with a disposable local PostgreSQL database.
do $$ begin
  if not exists (select 1 from pg_roles where rolname = 'anon') then create role anon; end if;
  if not exists (select 1 from pg_roles where rolname = 'authenticated') then create role authenticated; end if;
  if not exists (select 1 from pg_roles where rolname = 'service_role') then create role service_role; end if;
end $$;
create table public."Seasons" (id bigint primary key, "leagueId" bigint, season text);
create table public."Teams" (id bigint primary key, "leagueId" bigint);
create table public."Games" (
  id bigint generated always as identity primary key,
  "gameId" text not null unique, "seasonId" bigint not null,
  date date not null, timestamp timestamptz not null,
  "homeTeamId" bigint not null, "awayTeamId" bigint not null
);
create table public."BetTargets" (
  id bigint generated always as identity primary key, "gameId" text, "targetType" text, "targetName" text, "teamId" bigint
);
create table public."BetMarkets" (
  id bigint generated always as identity primary key, "gameId" text, "marketType" text,
  timestamp timestamptz, value text, odds text, "overUnder" text, "betTargetId" bigint, "bookieId" bigint
);
insert into public."Seasons" values (1, 1, '2026');
insert into public."Teams" values (1, 1), (2, 1), (3, 1), (4, 1);
\ir ../services/game-identity.sql
\ir ../services/market-refresh.sql

do $$
declare
  g jsonb := '{"seasonId":1,"date":"2026-12-01","timestamp":"2026-12-01T01:00:00Z","homeTeamId":1,"awayTeamId":2}';
  odds jsonb;
  result text;
  n integer;
begin
  result := public.resolve_provider_game('sportsdb', '101', g);
  if result <> 'sportsdb:101' then raise exception 'Schedule game not created'; end if;
  odds := g || '{"gameId":"odds-101"}';
  n := public.refresh_game_markets(odds, 'Away vs Home',
    '[{"gameId":"odds-101","marketType":"totals","timestamp":"2026-11-30T00:00:00Z","value":"200","odds":"-110","overUnder":"Over","bookieId":1}]');
  if n <> 1 or not exists (select 1 from public."BetMarkets" where "gameId" = 'sportsdb:101') then
    raise exception 'Odds were not attached to canonical schedule game';
  end if;
  if (select count(*) from public."Games") <> 1 then raise exception 'Duplicate game'; end if;
  result := public.resolve_provider_game('sportsdb', '101',
    g || '{"date":"2026-12-04","timestamp":"2026-12-04T01:00:00Z"}');
  if result <> 'sportsdb:101' or not exists (select 1 from public."Games" where "gameId" = result and date = '2026-12-04') then
    raise exception 'Reschedule lost identity';
  end if;
  result := public.resolve_provider_game('odds', 'odds-101', odds);
  if result <> 'sportsdb:101' then raise exception 'Rescheduled odds lost identity'; end if;

  insert into public."Games" ("gameId", "seasonId", date, timestamp, "homeTeamId", "awayTeamId")
  values ('existing-odds', 1, '2026-12-02', '2026-12-02T01:00:00Z', 3, 4);
  result := public.resolve_provider_game('sportsdb', '102',
    '{"seasonId":1,"date":"2026-12-02","timestamp":"2026-12-02T01:00:00Z","homeTeamId":3,"awayTeamId":4}');
  if result <> 'existing-odds' then raise exception 'Existing odds identity not preserved'; end if;
  begin
    perform public.resolve_provider_game('odds', 'different-odds',
      '{"seasonId":1,"date":"2026-12-02","timestamp":"2026-12-02T03:00:00Z","homeTeamId":3,"awayTeamId":4}');
    raise exception 'Expected ambiguous doubleheader rejection';
  exception when raise_exception then
    if sqlerrm not like 'Ambiguous game:%' then raise; end if;
  end;
  result := public.resolve_provider_game('odds', 'existing-odds',
    '{"seasonId":1,"date":"2026-12-02","timestamp":"2026-12-02T01:00:00Z","homeTeamId":3,"awayTeamId":4}');
  if result <> 'existing-odds' then raise exception 'Existing odds ID was not mapped'; end if;
  begin
    perform public.resolve_provider_game('sportsdb', '101',
      '{"seasonId":1,"date":"2026-12-04","timestamp":"2026-12-04T01:00:00Z","homeTeamId":3,"awayTeamId":4}');
    raise exception 'Expected conflicting mapping rejection';
  exception when raise_exception then
    if sqlerrm <> 'Provider mapping conflicts with existing game' then raise; end if;
  end;
  if not exists (select 1 from public.bs_game_provider_ids where provider = 'sportsdb' and provider_id = '101' and game_id = 'sportsdb:101') then
    raise exception 'Conflict changed existing mapping';
  end if;
  if (select count(*) from public."Games") <> 2 then raise exception 'Ambiguous game was created'; end if;
  if has_function_privilege('anon', 'public.resolve_provider_game(text,text,jsonb)', 'execute') then
    raise exception 'Anonymous execution allowed';
  end if;
end $$;
