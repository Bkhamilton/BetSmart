-- Apply only after inspecting the target reference schema and backing up data.
-- Run in one transaction so the old market RPC is never left partially upgraded.
begin;

create table if not exists public.bs_game_provider_ids (
  provider text not null check (provider in ('sportsdb', 'odds')),
  provider_id text not null,
  game_id text not null,
  primary key (provider, provider_id),
  unique (provider, game_id)
);
revoke all on public.bs_game_provider_ids from public, anon, authenticated;
grant select, insert, update on public.bs_game_provider_ids to service_role;

create table if not exists public.bs_sportsdb_team_ids (
  sportsdb_team_id text primary key,
  team_id bigint not null unique
);
revoke all on public.bs_sportsdb_team_ids from public, anon, authenticated;
grant select on public.bs_sportsdb_team_ids to service_role;

create or replace function public.resolve_provider_game(p_provider text, p_provider_id text, p_game jsonb)
returns text
language plpgsql
security invoker
set search_path = ''
as $$
declare
  incoming public."Games";
  existing public."Games";
  canonical text;
  league_id bigint;
  candidate_count integer;
begin
  if p_provider not in ('sportsdb', 'odds') or p_provider_id is null or p_provider_id = ''
     or jsonb_typeof(p_game) <> 'object' then
    raise exception 'Invalid game identity input';
  end if;
  incoming := jsonb_populate_record(null::public."Games", p_game);
  if incoming."seasonId" is null or incoming."homeTeamId" is null or incoming."awayTeamId" is null
     or incoming.date is null or incoming.timestamp is null
     or incoming."homeTeamId" = incoming."awayTeamId" then
    raise exception 'Incomplete game identity input';
  end if;
  select s."leagueId" into strict league_id from public."Seasons" s where s.id = incoming."seasonId";
  if not exists (select 1 from public."Teams" t where t.id = incoming."homeTeamId" and t."leagueId" = league_id)
     or not exists (select 1 from public."Teams" t where t.id = incoming."awayTeamId" and t."leagueId" = league_id) then
    raise exception 'Teams do not belong to league';
  end if;

  perform pg_catalog.pg_advisory_xact_lock(190711, pg_catalog.hashtext(p_provider || ':' || p_provider_id));
  -- Both ingestion paths acquire the same league lock before checking candidates.
  perform pg_catalog.pg_advisory_xact_lock(190712, league_id::integer);
  select m.game_id into canonical from public.bs_game_provider_ids m
  where m.provider = p_provider and m.provider_id = p_provider_id;

  if canonical is null and p_provider = 'odds' then
    select g."gameId" into canonical from public."Games" g where g."gameId" = p_provider_id;
  end if;

  if canonical is null then
    select count(*) into candidate_count
    from public."Games" g join public."Seasons" s on s.id = g."seasonId"
    where s."leagueId" = league_id
      and g."homeTeamId" = incoming."homeTeamId" and g."awayTeamId" = incoming."awayTeamId"
      and g.timestamp::timestamptz = incoming.timestamp::timestamptz;
    if candidate_count > 1 then
      raise exception 'Ambiguous game: multiple exact candidates';
    elsif candidate_count = 1 then
      select g."gameId" into canonical
      from public."Games" g join public."Seasons" s on s.id = g."seasonId"
      where s."leagueId" = league_id
        and g."homeTeamId" = incoming."homeTeamId" and g."awayTeamId" = incoming."awayTeamId"
        and g.timestamp::timestamptz = incoming.timestamp::timestamptz;
    else
      if exists (
        select 1 from public."Games" g
        join public."Seasons" s on s.id = g."seasonId"
        join public."Seasons" current_season on current_season.id = incoming."seasonId"
        where s."leagueId" = league_id and s.season = current_season.season
          and g."homeTeamId" = incoming."homeTeamId" and g."awayTeamId" = incoming."awayTeamId"
          and not exists (select 1 from public.bs_game_provider_ids m where m.provider = p_provider and m.game_id = g."gameId")
      ) then
        raise exception 'Ambiguous game: unmatched same-season fixture has a different start time';
      end if;
      canonical := case when p_provider = 'odds' then p_provider_id else 'sportsdb:' || p_provider_id end;
      if exists (select 1 from public."Games" g where g."gameId" = canonical) then
        raise exception 'Canonical game ID already exists';
      end if;
      insert into public."Games" ("gameId", "seasonId", date, timestamp, "homeTeamId", "awayTeamId")
      values (canonical, incoming."seasonId", incoming.date, incoming.timestamp, incoming."homeTeamId", incoming."awayTeamId");
    end if;
  end if;

  select * into strict existing from public."Games" g where g."gameId" = canonical;
  if existing."homeTeamId" <> incoming."homeTeamId" or existing."awayTeamId" <> incoming."awayTeamId"
     or not exists (select 1 from public."Seasons" s where s.id = existing."seasonId" and s."leagueId" = league_id) then
    raise exception 'Provider mapping conflicts with existing game';
  end if;
  if exists (select 1 from public.bs_game_provider_ids m
             where m.provider = p_provider and m.game_id = canonical and m.provider_id <> p_provider_id) then
    raise exception 'Game already has a different provider ID';
  end if;
  if exists (
    select 1 from public."Games" g join public."Seasons" s on s.id = g."seasonId"
    where g."gameId" <> canonical and s."leagueId" = league_id
      and g."homeTeamId" = incoming."homeTeamId" and g."awayTeamId" = incoming."awayTeamId"
      and g.timestamp::timestamptz = incoming.timestamp::timestamptz
  ) then
    raise exception 'Ambiguous game: another game has the same teams and start time';
  end if;
  insert into public.bs_game_provider_ids (provider, provider_id, game_id)
  values (p_provider, p_provider_id, canonical)
  on conflict (provider, provider_id) do nothing;
  if p_provider = 'sportsdb' then
    update public."Games" set "seasonId" = incoming."seasonId", date = incoming.date, timestamp = incoming.timestamp
    where "gameId" = canonical;
  end if;
  return canonical;
end;
$$;
revoke all on function public.resolve_provider_game(text, text, jsonb) from public, anon, authenticated;
grant execute on function public.resolve_provider_game(text, text, jsonb) to service_role;

commit;
