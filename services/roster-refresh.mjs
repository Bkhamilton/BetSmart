const TEAM_NAMES = {
  'Oakland Athletics': 'Athletics',
};

const MINIMUM_ROSTER_SIZE = { NBA: 10, NFL: 30, MLB: 20, NHL: 15 };
const PAGE_SIZE = 1000;

function required(value, name) {
  if (!value) throw new Error(`Missing ${name}`);
  return value;
}

function normalizedName(name) {
  return name.normalize('NFKD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]/gi, '').toLowerCase();
}

export async function refreshRosters({
  supabaseUrl,
  supabaseServiceRoleKey,
  sportsdbApiKey,
  leagues,
  all = false,
  dryRun = false,
  fetchImpl = globalThis.fetch,
  sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
}) {
  required(supabaseUrl, 'SUPABASE_URL');
  required(supabaseServiceRoleKey, 'SUPABASE_SERVICE_ROLE_KEY');
  required(sportsdbApiKey, 'SPORTSDB_API_KEY');
  required(fetchImpl, 'fetch');
  if (all === Boolean(leagues?.length)) throw new Error('Specify either --all or one or more leagues');

  const headers = {
    apikey: supabaseServiceRoleKey,
    ...(!supabaseServiceRoleKey.startsWith('sb_secret_') && {
      Authorization: `Bearer ${supabaseServiceRoleKey}`,
    }),
    'Content-Type': 'application/json',
  };
  const dbBase = new URL('/rest/v1/', supabaseUrl);
  const sportsBase = `https://www.thesportsdb.com/api/v1/json/${encodeURIComponent(sportsdbApiKey)}/`;

  async function request(url, options, description) {
    let response;
    try {
      response = await fetchImpl(url, options);
    } catch {
      throw new Error(`${description} failed (network error)`);
    }
    if (!response.ok) {
      if (description.startsWith('Supabase roster refresh')) {
        let detail;
        try {
          detail = await response.json();
        } catch {
          // The HTTP status remains useful even if the response is not JSON.
        }
        if (detail?.code === 'P0001' && /^Ambiguous legacy player name: [^\r\n]{1,200}$/.test(detail.message)) {
          throw new Error(`${description} failed: ${detail.message}`);
        }
      }
      throw new Error(`${description} failed (HTTP ${response.status})`);
    }
    return response;
  }

  async function json(url, options, description) {
    const response = await request(url, options, description);
    try {
      return await response.json();
    } catch {
      throw new Error(`${description} returned invalid JSON`);
    }
  }

  async function readAll(table, select) {
    const result = [];
    let expectedCount;
    for (let offset = 0; ;) {
      const url = new URL(table, dbBase);
      url.search = new URLSearchParams({ select, order: 'id.asc', limit: String(PAGE_SIZE), offset: String(offset) });
      const response = await request(url, { headers: { ...headers, Prefer: 'count=exact' } }, `Supabase ${table}`);
      let page;
      try {
        page = await response.json();
      } catch {
        throw new Error(`Supabase ${table} returned invalid JSON`);
      }
      const range = response.headers.get('content-range');
      const count = range && /\/(\d+)$/.exec(range);
      const total = count ? Number(count[1]) : NaN;
      if (!Array.isArray(page) || !Number.isSafeInteger(total) ||
          (expectedCount !== undefined && total !== expectedCount) ||
          (page.length === 0 && offset < total) || offset + page.length > total) {
        throw new Error(`Incomplete or inconsistent Supabase ${table} response`);
      }
      expectedCount = total;
      result.push(...page);
      offset += page.length;
      if (offset === total) return result;
    }
  }

  async function sports(path, parameter, value, description) {
    await sleep(700);
    const url = new URL(path, sportsBase);
    url.searchParams.set(parameter, value);
    return json(url, {}, `SportsDB ${description}`);
  }

  const leagueRows = await readAll('Leagues', 'id,leagueName');
  const teamRows = await readAll('Teams', 'id,teamName,leagueId');
  if (!leagueRows.every((row) => Number.isSafeInteger(row.id) && typeof row.leagueName === 'string') ||
      !teamRows.every((row) => Number.isSafeInteger(row.id) && Number.isSafeInteger(row.leagueId) && typeof row.teamName === 'string')) {
    throw new Error('Invalid league or team data from Supabase');
  }
  const requested = all ? leagueRows.map((row) => row.leagueName) : [...new Set(leagues)];
  const selected = requested.map((name) => {
    const matches = leagueRows.filter((row) => row.leagueName.toLowerCase() === name.toLowerCase());
    if (matches.length !== 1) throw new Error(`Expected one Supabase league named ${name}`);
    return matches[0];
  });
  let totalTeams = 0;
  let totalPlayers = 0;
  let processedLeagues = 0;
  for (const league of selected) {
    const teams = teamRows.filter((team) => team.leagueId === league.id);
    if (!teams.length) {
      if (!all) throw new Error(`No teams in Supabase for ${league.leagueName}`);
      console.log(`Skipping ${league.leagueName}: no teams in Supabase`);
      continue;
    }
    const players = [];
    const providerTeamIds = new Set();
    const providerPlayerTeams = new Map();
    const mismatches = [];
    for (const team of teams) {
      const name = TEAM_NAMES[team.teamName] || team.teamName;
      const data = await sports('searchteams.php', 't', name, `team lookup for ${team.teamName}`);
      if (!Array.isArray(data?.teams)) throw new Error(`No team results for ${team.teamName}`);
      const matches = data.teams.filter((candidate) =>
        typeof candidate.strTeam === 'string' &&
        normalizedName(candidate.strTeam) === normalizedName(name) &&
        candidate.strLeague?.toLowerCase() === league.leagueName.toLowerCase() &&
        /^\d+$/.test(candidate.idTeam));
      if (matches.length !== 1 || providerTeamIds.has(matches[0].idTeam)) {
        throw new Error(`Could not uniquely match ${league.leagueName} team ${team.teamName}`);
      }
      const providerTeamId = matches[0].idTeam;
      providerTeamIds.add(providerTeamId);
      const roster = await sports('lookup_all_players.php', 'id', providerTeamId, `roster for ${team.teamName}`);
      if (!Array.isArray(roster?.player)) throw new Error(`Missing roster for ${team.teamName}`);
      const eligible = roster.player.filter((player) => {
        const status = (player.strStatus || '').trim().toLowerCase();
        const position = (player.strPosition || '').trim().toLowerCase();
        return !['retired', 'free agent', 'coaching'].includes(status) &&
          !position.includes('coach') && position !== 'manager';
      });
      let teamPlayers = 0;
      for (const player of eligible) {
        if (!/^\d+$/.test(player.idPlayer) || !/^\d+$/.test(player.idTeam) ||
            typeof player.strPlayer !== 'string' || !player.strPlayer.trim() ||
            (player.strPosition != null && typeof player.strPosition !== 'string') ||
            (player.strNumber != null && typeof player.strNumber !== 'string') ||
            (player.strCutout != null && typeof player.strCutout !== 'string')) {
          throw new Error(`Invalid or duplicate player in ${team.teamName}; no ${league.leagueName} changes applied`);
        }
        if (player.idTeam !== providerTeamId) {
          mismatches.push({ playerId: player.idPlayer, teamId: player.idTeam, name: player.strPlayer, source: team.teamName });
          continue;
        }
        if (providerPlayerTeams.has(player.idPlayer)) {
          throw new Error(`Invalid or duplicate player in ${team.teamName}; no ${league.leagueName} changes applied`);
        }
        providerPlayerTeams.set(player.idPlayer, providerTeamId);
        teamPlayers++;
        players.push({
          sportsdbId: player.idPlayer,
          name: player.strPlayer.trim(),
          position: player.strPosition || '',
          number: player.strNumber || '',
          image: player.strCutout || null,
          teamId: team.id,
        });
      }
      const minimum = MINIMUM_ROSTER_SIZE[league.leagueName] || 1;
      if (teamPlayers < minimum) {
        throw new Error(`Roster for ${team.teamName} has only ${teamPlayers} eligible players (minimum ${minimum}); no ${league.leagueName} changes applied`);
      }
    }
    const unresolved = mismatches.find((player) => providerPlayerTeams.get(player.playerId) !== player.teamId);
    if (unresolved) {
      throw new Error(`Unresolved player team mismatch in ${league.leagueName}: ${unresolved.name} listed under ${unresolved.source} reports team ${unresolved.teamId}; no changes applied`);
    }
    if (mismatches.length) console.log(`${league.leagueName}: ignored ${mismatches.length} stale roster entries verified against their reported teams`);
    if (!dryRun) {
      const url = new URL('rpc/refresh_league_roster', dbBase);
      const count = await json(url, {
        method: 'POST',
        headers,
        body: JSON.stringify({ p_league_id: league.id, p_team_ids: teams.map((team) => team.id), p_players: players }),
      }, `Supabase roster refresh for ${league.leagueName}`);
      if (count !== players.length) throw new Error(`Unexpected roster refresh result for ${league.leagueName}`);
    }
    console.log(`${dryRun ? 'Validated' : 'Refreshed'} ${league.leagueName}: ${teams.length} teams, ${players.length} players`);
    processedLeagues++;
    totalTeams += teams.length;
    totalPlayers += players.length;
  }
  if (!processedLeagues) throw new Error('No leagues with teams to refresh');
  return { leagues: processedLeagues, teams: totalTeams, players: totalPlayers };
}

function parseArgs(args) {
  const dryRun = args.includes('--dry-run');
  args = args.filter((arg) => arg !== '--dry-run');
  if (args.length === 1 && args[0] === '--all') return { all: true, dryRun };
  if (args.length === 2 && args[0] === '--leagues') {
    const leagues = args[1].split(',').map((name) => name.trim());
    if (leagues.every(Boolean)) return { leagues, dryRun };
  }
  throw new Error('Usage: node services\\roster-refresh.mjs (--leagues NBA,NFL,MLB,NHL | --all) [--dry-run]');
}

if (typeof process !== 'undefined' && process.argv[1]) {
  const { pathToFileURL } = await import('node:url');
  if (import.meta.url === pathToFileURL(process.argv[1]).href) {
    try {
      const result = await refreshRosters({
        ...parseArgs(process.argv.slice(2)),
        supabaseUrl: process.env.SUPABASE_URL,
        supabaseServiceRoleKey: process.env.SUPABASE_SERVICE_ROLE_KEY,
        sportsdbApiKey: process.env.SPORTSDB_API_KEY,
      });
      console.log('Roster refresh completed:', result);
    } catch (error) {
      console.error('Roster refresh failed:', error.message);
      process.exitCode = 1;
    }
  }
}
