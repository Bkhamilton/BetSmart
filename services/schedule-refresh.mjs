const LEAGUES = { NBA: '4387', NFL: '4391', MLB: '4424', NHL: '4380' };

function required(value, name) {
  if (!value) throw new Error(`Missing ${name}`);
  return value;
}

function eventTime(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d+)?(?:Z|[+-]\d\d:\d\d)?$/.test(value)) {
    throw new Error('Missing or invalid event timestamp');
  }
  const date = new Date(/[Zz]$|[+-]\d\d:\d\d$/.test(value) ? value : `${value}Z`);
  if (Number.isNaN(date.getTime())) throw new Error('Invalid event timestamp');
  return date.toISOString();
}

export async function refreshSchedules({
  supabaseUrl, supabaseServiceRoleKey, sportsDbApiKey,
  fetchImpl = globalThis.fetch, now = new Date(),
}) {
  required(supabaseUrl, 'SUPABASE_URL');
  required(supabaseServiceRoleKey, 'SUPABASE_SERVICE_ROLE_KEY');
  required(sportsDbApiKey, 'SPORTSDB_API_KEY');
  required(fetchImpl, 'fetch');
  if (!(now instanceof Date) || Number.isNaN(now.getTime())) throw new Error('Invalid current date');
  const base = new URL('/rest/v1/', supabaseUrl);
  const headers = {
    apikey: supabaseServiceRoleKey,
    ...(!supabaseServiceRoleKey.startsWith('sb_secret_') && { Authorization: `Bearer ${supabaseServiceRoleKey}` }),
    'Content-Type': 'application/json',
  };
  async function db(path, query, body) {
    const url = new URL(path, base);
    if (query) url.search = new URLSearchParams(query).toString();
    const method = body === undefined ? 'GET' : 'POST';
    let response;
    try {
      response = await fetchImpl(url, { method, headers, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
    } catch {
      throw new Error(`Supabase ${method} ${path} failed (network error)`);
    }
    if (!response.ok) {
      if (path === 'rpc/resolve_provider_game' && response.status === 400) {
        const detail = await response.json().catch(() => null);
        const message = detail?.message;
        if (typeof message === 'string' && (
          message.startsWith('Ambiguous game:') ||
          message === 'Game already has a different provider ID' ||
          message === 'Provider mapping conflicts with existing game' ||
          message === 'Canonical game ID already exists'
        )) throw new Error(message);
      }
      throw new Error(`Supabase ${method} ${path} failed (HTTP ${response.status})`);
    }
    return response.json();
  }
  const firstDate = new Date(now.getTime() - 7 * 86400000).toISOString().slice(0, 10);
  const lastDate = new Date(now.getTime() + 370 * 86400000).toISOString().slice(0, 10);
  const leagues = await db('Leagues', { select: 'id,leagueName', leagueName: 'in.(NBA,NFL,MLB,NHL)' });
  const mappings = await db('bs_sportsdb_team_ids', { select: 'sportsdb_team_id,team_id', limit: '1000' });
  if (!Array.isArray(leagues) || !Array.isArray(mappings) || mappings.length >= 1000) throw new Error('Invalid or truncated reference data');
  for (const name of Object.keys(LEAGUES)) {
    if (leagues.filter(league => league.leagueName === name).length !== 1) throw new Error(`Expected one ${name} league`);
  }
  const report = { leagues: 0, seasons: 0, imported: 0, skipped: [] };
  for (const league of leagues) {
    if (!Object.hasOwn(LEAGUES, league.leagueName)) continue;
    const [seasons, teams] = await Promise.all([
      db('Seasons', { select: 'id,season,startDate,endDate', leagueId: `eq.${league.id}`, startDate: `lte.${lastDate}`, endDate: `gte.${firstDate}`, limit: '1000' }),
      db('Teams', { select: 'id,teamName', leagueId: `eq.${league.id}`, limit: '1000' }),
    ]);
    if (!Array.isArray(seasons) || !Array.isArray(teams) || seasons.length >= 1000 || teams.length >= 1000) throw new Error(`Invalid or truncated ${league.leagueName} reference data`);
    if (!seasons.length) {
      report.skipped.push({ league: league.leagueName, reason: 'No local season for the requested period' });
      continue;
    }
    const teamFor = (id, name) => {
      const link = mappings.find(item => String(item.sportsdb_team_id) === String(id));
      const matches = link ? teams.filter(team => String(team.id) === String(link.team_id))
        : teams.filter(team => team.teamName === name);
      return matches.length === 1 ? matches[0].id : null;
    };
    const seasonNames = [...new Set(seasons.map(season => season.season))];
    if (seasonNames.some(name => typeof name !== 'string' || !name)) throw new Error(`Invalid ${league.leagueName} season name`);
    report.leagues++;
    for (const seasonName of seasonNames) {
      const url = new URL(`https://www.thesportsdb.com/api/v2/json/schedule/league/${LEAGUES[league.leagueName]}/${encodeURIComponent(seasonName)}`);
      let response;
      try {
        response = await fetchImpl(url, { headers: { 'X-API-KEY': sportsDbApiKey } });
      } catch {
        throw new Error(`SportsDB schedule for ${league.leagueName} failed (network error)`);
      }
      if (!response.ok) throw new Error(`SportsDB schedule for ${league.leagueName} failed (HTTP ${response.status})`);
      const payload = await response.json();
      if (!Array.isArray(payload.schedule) || payload.schedule.length >= 3000) throw new Error(`Invalid or truncated ${league.leagueName} schedule for ${seasonName}`);
      report.seasons++;
      for (const event of payload.schedule) {
        const eventId = event?.idEvent;
        try {
          if (typeof eventId !== 'string' || !/^\d+$/.test(eventId)) throw new Error('Missing event ID');
          if (!/^\d+$/.test(String(event.idHomeTeam ?? '')) || !/^\d+$/.test(String(event.idAwayTeam ?? ''))
              || typeof event.strHomeTeam !== 'string' || typeof event.strAwayTeam !== 'string') {
            throw new Error('Missing team identity');
          }
          const timestamp = eventTime(event.strTimestamp);
          const date = timestamp.slice(0, 10);
          if (date < firstDate || date > lastDate) continue;
          const matches = seasons.filter(s => s.season === seasonName && s.startDate <= date && s.endDate >= date);
          if (matches.length !== 1) throw new Error('Missing or ambiguous local season');
          const home = teamFor(event.idHomeTeam, event.strHomeTeam);
          const away = teamFor(event.idAwayTeam, event.strAwayTeam);
          if (home === null || away === null || home === away) throw new Error('Missing or ambiguous team mapping');
          const canonical = await db('rpc/resolve_provider_game', null, {
            p_provider: 'sportsdb', p_provider_id: eventId,
            p_game: { seasonId: matches[0].id, date, timestamp, homeTeamId: home, awayTeamId: away },
          });
          if (typeof canonical !== 'string' || !canonical) throw new Error('Invalid game resolution response');
          report.imported++;
        } catch (error) {
          report.skipped.push({ league: league.leagueName, eventId: eventId ?? null, reason: error.message });
        }
      }
    }
  }
  return report;
}
