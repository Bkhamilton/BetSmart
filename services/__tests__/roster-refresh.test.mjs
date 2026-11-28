import { test } from 'node:test';
import assert from 'node:assert/strict';
import { refreshRosters } from '../roster-refresh.mjs';

const config = {
  supabaseUrl: 'https://example.supabase.co',
  supabaseServiceRoleKey: 'service-secret',
  sportsdbApiKey: 'sports-secret',
  leagues: ['NBA'],
  sleep: async () => {},
};

function fixture() {
  const calls = [];
  const players = Array.from({ length: 10 }, (_, index) => ({
    idPlayer: String(index + 1), idTeam: '123', strPlayer: `Player ${index}`,
    strPosition: 'Guard', strNumber: null, strCutout: null, strStatus: 'Active',
  }));
  players.push({ idPlayer: '11', idTeam: '123', strPlayer: 'Former', strStatus: 'Retired' });
  players.push({ idPlayer: '12', idTeam: '123', strPlayer: 'Coach', strStatus: 'Coaching' });
  const fetchImpl = async (url, options = {}) => {
    const parsed = new URL(url);
    calls.push({ url: parsed, options });
    const response = (data, status = 200) => new Response(JSON.stringify(data), {
      status, headers: Array.isArray(data) ? { 'content-range': `0-${data.length - 1}/${data.length}` } : {},
    });
    if (parsed.pathname.endsWith('/Leagues')) return response([{ id: 1, leagueName: 'NBA' }, { id: 2, leagueName: 'NFL' }]);
    if (parsed.pathname.endsWith('/Teams')) return response([{ id: 5, teamName: 'Montreal Team', leagueId: 1 }]);
    if (parsed.pathname.endsWith('/searchteams.php')) return response({ teams: [
      { idTeam: '456', strTeam: 'Montreal Team', strLeague: 'Other' },
      { idTeam: '123', strTeam: 'Montréal Team', strLeague: 'NBA' },
    ] });
    if (parsed.pathname.endsWith('/lookup_all_players.php')) return response({ player: players });
    if (parsed.pathname.endsWith('/rpc/refresh_league_roster')) return response(JSON.parse(options.body).p_players.length);
    throw new Error('Unexpected request');
  };
  return { calls, players, fetchImpl };
}

test('refreshes requested league atomically, matching teams and excluding coaches and retired players', async () => {
  const { calls, fetchImpl } = fixture();
  assert.deepEqual(await refreshRosters({ ...config, fetchImpl }), { leagues: 1, teams: 1, players: 10 });
  const rpc = calls.find((call) => call.url.pathname.endsWith('/rpc/refresh_league_roster'));
  const body = JSON.parse(rpc.options.body);
  assert.equal(body.p_league_id, 1);
  assert.deepEqual(body.p_team_ids, [5]);
  assert.equal(body.p_players.length, 10);
  assert.deepEqual(body.p_players[0], {
    sportsdbId: '1', name: 'Player 0', position: 'Guard', number: '', image: null, teamId: 5,
  });
  assert.equal(rpc.options.headers.Authorization, 'Bearer service-secret');
});

test('refuses partial or duplicate rosters before sending any changes for the league', async () => {
  for (const change of [
    (players) => players.splice(0, 1),
    (players) => { players[1].idPlayer = players[0].idPlayer; },
    (players) => { players[1].idTeam = '999'; },
  ]) {
    const { calls, players, fetchImpl } = fixture();
    change(players);
    await assert.rejects(refreshRosters({ ...config, fetchImpl }), /roster|player/i);
    assert.equal(calls.some((call) => call.url.pathname.endsWith('/rpc/refresh_league_roster')), false);
  }
});

test('ignores a stale team entry only when the player is present on the reported team', async () => {
  const { calls, players, fetchImpl } = fixture();
  players.push({ ...players[0], idPlayer: '500', idTeam: '456', strPlayer: 'Moved' });
  const otherPlayers = Array.from({ length: 10 }, (_, index) => ({
    idPlayer: String(500 + index), idTeam: '456', strPlayer: index ? `Other ${index}` : 'Moved',
    strStatus: 'Active',
  }));
  const fetchTwoTeams = async (url, options) => {
    const parsed = new URL(url);
    if (parsed.pathname.endsWith('/Teams')) return new Response(JSON.stringify([
      { id: 5, teamName: 'Montreal Team', leagueId: 1 },
      { id: 6, teamName: 'Second Team', leagueId: 1 },
    ]), { headers: { 'content-range': '0-1/2' } });
    if (parsed.pathname.endsWith('/searchteams.php') && parsed.searchParams.get('t') === 'Second Team') {
      return Response.json({ teams: [{ idTeam: '456', strTeam: 'Second Team', strLeague: 'NBA' }] });
    }
    if (parsed.pathname.endsWith('/lookup_all_players.php') && parsed.searchParams.get('id') === '456') {
      return Response.json({ player: otherPlayers });
    }
    return fetchImpl(url, options);
  };
  assert.deepEqual(await refreshRosters({ ...config, fetchImpl: fetchTwoTeams }), { leagues: 1, teams: 2, players: 20 });
  const body = JSON.parse(calls.find((call) => call.url.pathname.endsWith('/rpc/refresh_league_roster')).options.body);
  assert.equal(body.p_players.find((player) => player.sportsdbId === '500').teamId, 6);
});

test('rejects unknown and empty leagues, and requires explicit league selection', async () => {
  const { calls, fetchImpl } = fixture();
  await assert.rejects(refreshRosters({ ...config, fetchImpl, leagues: ['NHL'] }), /Expected one Supabase league/);
  await assert.rejects(refreshRosters({ ...config, fetchImpl, leagues: ['NFL'] }), /No teams/);
  await assert.rejects(refreshRosters({ ...config, fetchImpl, leagues: [] }), /Specify either/);
  assert.equal(calls.some((call) => call.url.hostname === 'www.thesportsdb.com'), false);
});

test('fails closed on provider and database errors without exposing credentials', async () => {
  const { calls, fetchImpl } = fixture();
  await assert.rejects(refreshRosters({
    ...config,
    fetchImpl: (url, options) => new URL(url).hostname === 'www.thesportsdb.com'
      ? Promise.reject(new Error(String(url))) : fetchImpl(url, options),
  }), (error) => /network error/.test(error.message) && !error.message.includes(config.sportsdbApiKey));
  assert.equal(calls.some((call) => call.url.pathname.endsWith('/rpc/refresh_league_roster')), false);
  await assert.rejects(refreshRosters({
    ...config,
    fetchImpl: (url, options) => new URL(url).pathname.endsWith('/rpc/refresh_league_roster')
      ? Promise.resolve(new Response('', { status: 500 })) : fetchImpl(url, options),
  }), /Supabase roster refresh for NBA failed \(HTTP 500\)/);
});

test('supports all leagues while skipping those without teams and secret API keys without bearer auth', async () => {
  const { calls, fetchImpl } = fixture();
  assert.deepEqual(await refreshRosters({
    ...config, leagues: undefined, all: true, supabaseServiceRoleKey: 'sb_secret_test', fetchImpl,
  }), { leagues: 1, teams: 1, players: 10 });
  const rpc = calls.find((call) => call.url.pathname.endsWith('/rpc/refresh_league_roster'));
  assert.equal(rpc.options.headers.Authorization, undefined);
});

test('dry run validates rosters without writing to Supabase', async () => {
  const { calls, fetchImpl } = fixture();
  assert.deepEqual(await refreshRosters({ ...config, dryRun: true, fetchImpl }), { leagues: 1, teams: 1, players: 10 });
  assert.equal(calls.some((call) => call.url.pathname.endsWith('/rpc/refresh_league_roster')), false);
});

test('reads all reference pages when the server enforces a smaller page limit', async () => {
  const { calls, fetchImpl } = fixture();
  const paginated = async (url, options) => {
    const parsed = new URL(url);
    if (parsed.pathname.endsWith('/Leagues')) {
      const offset = Number(parsed.searchParams.get('offset'));
      const rows = [{ id: 1, leagueName: 'NBA' }, { id: 2, leagueName: 'NFL' }];
      return new Response(JSON.stringify(rows.slice(offset, offset + 1)), {
        headers: { 'content-range': `${offset}-${offset}/2` },
      });
    }
    return fetchImpl(url, options);
  };
  assert.deepEqual(await refreshRosters({ ...config, leagues: ['NFL'], fetchImpl: paginated }).catch((error) => error.message),
    'No teams in Supabase for NFL');
  assert.equal(calls.some((call) => call.url.hostname === 'www.thesportsdb.com'), false);
});
