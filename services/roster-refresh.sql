-- Review and apply to the intended Supabase project before running roster-refresh.mjs.
begin;

alter table public."Players"
  add column if not exists "sportsdbId" text,
  add column if not exists "isActive" boolean not null default true;

create unique index if not exists players_sportsdb_id_unique
  on public."Players" ("sportsdbId") where "sportsdbId" is not null;

create or replace function public.refresh_league_roster(
  p_league_id bigint,
  p_team_ids bigint[],
  p_players jsonb
)
returns integer
language plpgsql
security invoker
set search_path = ''
as $$
declare
  p record;
  v_existing_id public."Players".id%type;
  v_count integer := 0;
begin
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtext('roster-refresh'), p_league_id::integer);

  if p_team_ids is null or cardinality(p_team_ids) = 0
     or jsonb_typeof(p_players) is distinct from 'array'
     or jsonb_array_length(p_players) = 0 then
    raise exception 'Missing teams or players';
  end if;
  if (select count(*) from public."Teams" where "leagueId" = p_league_id) <> cardinality(p_team_ids)
     or exists (select 1 from unnest(p_team_ids) id
                where not exists (select 1 from public."Teams" t where t.id = id and t."leagueId" = p_league_id))
     or (select count(distinct id) from unnest(p_team_ids) id) <> cardinality(p_team_ids) then
    raise exception 'Roster refresh must include every team in the league exactly once';
  end if;
  if exists (
    select 1 from jsonb_to_recordset(p_players) as x("sportsdbId" text, name text, position text, number text, image text, "teamId" bigint)
    where nullif(x."sportsdbId", '') is null or nullif(x.name, '') is null
       or x.position is null or x.number is null or not (x."teamId" = any(p_team_ids))
       or x."teamId" is null
  ) or exists (
    select 1 from jsonb_to_recordset(p_players) as x("sportsdbId" text)
    group by x."sportsdbId" having count(*) > 1
  ) or exists (
    select 1 from jsonb_to_recordset(p_players) as x(name text, "teamId" bigint)
    where exists (
      select 1 from public."Players" existing
      where existing."sportsdbId" is null and existing.name = x.name
        and existing."teamId" = x."teamId"
    )
    group by x.name, x."teamId" having count(*) > 1
  ) or exists (
    select 1 from unnest(p_team_ids) id
    where not exists (select 1 from jsonb_to_recordset(p_players) as x("teamId" bigint) where x."teamId" = id)
  ) then
    raise exception 'Invalid, duplicate, or incomplete roster data';
  end if;

  update public."Players" set "isActive" = false where "teamId" = any(p_team_ids);

  for p in select x.* from jsonb_to_recordset(p_players)
    as x("sportsdbId" text, name text, position text, number text, image text, "teamId" bigint)
    order by case
      when exists (select 1 from public."Players" existing
                   where existing."sportsdbId" is null and existing.name = x.name
                     and existing."teamId" = x."teamId") then 0
      when nullif(x.position, '') is not null and exists (
        select 1 from public."Players" existing
        where existing."sportsdbId" is null and existing.name = x.name
          and existing.position = x.position and existing."teamId" = any(p_team_ids)
      ) then 1
      else 2
    end, x."sportsdbId"
  loop
    select id into v_existing_id from public."Players" where "sportsdbId" = p."sportsdbId";
    if v_existing_id is null then
      if (select count(*) from public."Players" existing
          where existing."sportsdbId" is null and existing.name = p.name
            and existing."teamId" = p."teamId") > 1 then
        raise exception 'Ambiguous legacy player name: %', p.name;
      end if;
      select id into v_existing_id from public."Players" existing
      where existing."sportsdbId" is null and existing.name = p.name
        and existing."teamId" = p."teamId";
      if v_existing_id is null
         and nullif(p.position, '') is not null
         and (select count(*) from jsonb_to_recordset(p_players) as incoming(name text, position text)
              where incoming.name = p.name and incoming.position = p.position) = 1
         and (select count(*) from public."Players" existing
              where existing."sportsdbId" is null and existing.name = p.name
                and existing.position = p.position and existing."teamId" = any(p_team_ids)
                and not exists (select 1 from jsonb_to_recordset(p_players) as incoming(name text, "teamId" bigint)
                                where incoming.name = existing.name and incoming."teamId" = existing."teamId")) = 1 then
        select id into v_existing_id from public."Players" existing
        where existing."sportsdbId" is null and existing.name = p.name
          and existing.position = p.position and existing."teamId" = any(p_team_ids)
          and not exists (select 1 from jsonb_to_recordset(p_players) as incoming(name text, "teamId" bigint)
                          where incoming.name = existing.name and incoming."teamId" = existing."teamId");
      end if;
      if v_existing_id is null then
        if (select count(*) from public."Players" existing
            where existing."sportsdbId" is null and existing.name = p.name
              and existing."teamId" = any(p_team_ids)
              and not exists (select 1 from jsonb_to_recordset(p_players) as incoming(name text, "teamId" bigint)
                              where incoming.name = existing.name and incoming."teamId" = existing."teamId")) > 1
           or ((select count(*) from public."Players" existing
                where existing."sportsdbId" is null and existing.name = p.name
                  and existing."teamId" = any(p_team_ids)
                  and not exists (select 1 from jsonb_to_recordset(p_players) as incoming(name text, "teamId" bigint)
                                  where incoming.name = existing.name and incoming."teamId" = existing."teamId")) > 0
               and (select count(*) from jsonb_to_recordset(p_players) as x(name text)
                    where x.name = p.name) > 1) then
          raise exception 'Ambiguous legacy player name: %', p.name;
        end if;
        select id into v_existing_id from public."Players" existing
        where existing."sportsdbId" is null and existing.name = p.name
          and existing."teamId" = any(p_team_ids)
          and not exists (select 1 from jsonb_to_recordset(p_players) as incoming(name text, "teamId" bigint)
                          where incoming.name = existing.name and incoming."teamId" = existing."teamId");
      end if;
    end if;

    if v_existing_id is null then
      insert into public."Players" (name, position, number, image, "teamId", "sportsdbId", "isActive")
      values (p.name, p.position, p.number, p.image, p."teamId", p."sportsdbId", true);
    else
      update public."Players"
      set name = p.name, position = p.position, number = p.number, image = p.image,
          "teamId" = p."teamId", "sportsdbId" = p."sportsdbId", "isActive" = true
      where id = v_existing_id;
    end if;
    v_count := v_count + 1;
  end loop;
  return v_count;
end;
$$;

revoke all on function public.refresh_league_roster(bigint, bigint[], jsonb) from public, anon, authenticated;
grant execute on function public.refresh_league_roster(bigint, bigint[], jsonb) to service_role;
commit;
