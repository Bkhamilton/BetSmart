import { test } from 'node:test';
import assert from 'node:assert/strict';
import { refreshSchedules } from '../schedule-refresh.mjs';

const config = {
  supabaseUrl: 'https://example.supabase.co',
  supabaseServiceRoleKey: 'secret',
  sportsDbApiKey: 'sports-secret',
  now: new Date('2026-11-30T12:00:00Z'),
};

function fixture() {
  const calls = [];
  const event = {
    idEvent: '123', idHomeTeam: '100', idAwayTeam: '200', strHomeTeam: 'Home', strAwayTeam: 'Away',
    strTimestamp: '2026-12-01T01:00:00',
  };
  const fetchImpl = async (url, options = {}) => {
    const parsed = new URL(url);
    calls.push({ url: parsed, options });
    const json = body => new Response(JSON.stringify(body));
    if (parsed.hostname === 'www.thesportsdb.com') return json({ schedule: [event] });
    if (parsed.pathname.endsWith('/Leagues')) return json(['NBA', 'NFL', 'MLB', 'NHL'].map((leagueName, i) => ({ id: i + 1, leagueName })));
    if (parsed.pathname.endsWith('/bs_sportsdb_team_ids')) return json([]);
    if (parsed.pathname.endsWith('/Seasons')) return json(parsed.searchParams.get('leagueId') === 'eq.1' ? [
      { id: 11, season: '2026-2027', startDate: '2026-10-01', endDate: '2027-04-15' },
    ] : []);
    if (parsed.pathname.endsWith('/Teams')) return json([{ id: 7, teamName: 'Home' }, { id: 8, teamName: 'Away' }]);
    if (parsed.pathname.endsWith('/rpc/resolve_provider_game')) return json('sportsdb:123');
    throw new Error('Unexpected request');
  };
  return { calls, event, fetchImpl };
}

test('imports schedules with UTC timestamps, exact team names and server-only credentials', async () => {
  const { calls, fetchImpl } = fixture();
  const result = await refreshSchedules({ ...config, fetchImpl });
  assert.equal(result.imported, 1);
  assert.equal(result.skipped.length, 3);
  const request = calls.find(call => call.url.hostname === 'www.thesportsdb.com');
  assert.equal(request.options.headers['X-API-KEY'], 'sports-secret');
  assert.equal(request.url.pathname, '/api/v2/json/schedule/league/4387/2026-2027');
  const rpc = calls.find(call => call.url.pathname.endsWith('/rpc/resolve_provider_game'));
  assert.deepEqual(JSON.parse(rpc.options.body), {
    p_provider: 'sportsdb', p_provider_id: '123',
    p_game: { seasonId: 11, date: '2026-12-01', timestamp: '2026-12-01T01:00:00.000Z', homeTeamId: 7, awayTeamId: 8 },
  });
});

test('reports missing teams and ambiguous seasons without attempting to write', async () => {
  const { calls, event, fetchImpl } = fixture();
  event.strHomeTeam = 'Unknown';
  const result = await refreshSchedules({ ...config, fetchImpl });
  assert.match(result.skipped.find(item => item.eventId === '123').reason, /team mapping/);
  assert.equal(calls.some(call => call.url.pathname.endsWith('/rpc/resolve_provider_game')), false);
});

test('uses explicit team ID mapping even if provider and local names differ', async () => {
  const { event, calls, fetchImpl } = fixture();
  event.strHomeTeam = 'Changed name';
  const result = await refreshSchedules({ ...config, fetchImpl: (url, options) => {
    if (new URL(url).pathname.endsWith('/bs_sportsdb_team_ids')) {
      return Promise.resolve(new Response(JSON.stringify([{ sportsdb_team_id: '100', team_id: 7 }])));
    }
    return fetchImpl(url, options);
  } });
  assert.equal(result.imported, 1);
  assert.ok(calls.some(call => call.url.pathname.endsWith('/rpc/resolve_provider_game')));
});

test('reports resolution failures and refuses truncated schedules', async () => {
  const { fetchImpl } = fixture();
  const result = await refreshSchedules({ ...config, fetchImpl: (url, options) => {
    if (new URL(url).pathname.endsWith('/rpc/resolve_provider_game')) return Promise.resolve(new Response('', { status: 400 }));
    return fetchImpl(url, options);
  } });
  assert.match(result.skipped.find(item => item.eventId === '123').reason, /HTTP 400/);
  await assert.rejects(refreshSchedules({ ...config, fetchImpl: (url, options) => {
    if (new URL(url).hostname === 'www.thesportsdb.com') return Promise.resolve(new Response(JSON.stringify({ schedule: Array(3000).fill({}) })));
    return fetchImpl(url, options);
  } }), /truncated/);
});

test('reports safe ambiguity details without exposing arbitrary database errors', async () => {
  const { fetchImpl } = fixture();
  const result = await refreshSchedules({ ...config, fetchImpl: (url, options) => {
    if (new URL(url).pathname.endsWith('/rpc/resolve_provider_game')) {
      return Promise.resolve(new Response(JSON.stringify({ message: 'Ambiguous game: multiple exact candidates' }), { status: 400 }));
    }
    return fetchImpl(url, options);
  } });
  assert.equal(result.skipped.find(item => item.eventId === '123').reason, 'Ambiguous game: multiple exact candidates');
});

test('does not expose keys in provider errors', async () => {
  const { fetchImpl } = fixture();
  await assert.rejects(refreshSchedules({ ...config, fetchImpl: (url, options) => {
    if (new URL(url).hostname === 'www.thesportsdb.com') throw new Error(config.sportsDbApiKey);
    return fetchImpl(url, options);
  } }), error => /network error/.test(error.message) && !error.message.includes(config.sportsDbApiKey));
});

test('edge handler rejects unauthorized requests and reports partial imports', async () => {
  let handler;
  const originalFetch = globalThis.fetch;
  const { event, fetchImpl } = fixture();
  event.strTimestamp = new Date(Date.now() + 86400000).toISOString();
  const eventDate = event.strTimestamp.slice(0, 10);
  globalThis.fetch = (url, options) => {
    if (new URL(url).pathname.endsWith('/Seasons')) {
      return Promise.resolve(new Response(JSON.stringify(
        new URL(url).searchParams.get('leagueId') === 'eq.1'
          ? [{ id: 11, season: 'test', startDate: eventDate, endDate: eventDate }]
          : []
      )));
    }
    return fetchImpl(url, options);
  };
  const env = {
    SUPABASE_URL: config.supabaseUrl, SUPABASE_SERVICE_ROLE_KEY: config.supabaseServiceRoleKey,
    SPORTSDB_API_KEY: config.sportsDbApiKey, SCHEDULE_REFRESH_TOKEN: 'token',
  };
  globalThis.Deno = { env: { get: key => env[key] }, serve: callback => { handler = callback; } };
  try {
    await import('../schedule-refresh-edge.mjs');
    assert.equal((await handler(new Request('https://example.test', { method: 'GET' }))).status, 405);
    assert.equal((await handler(new Request('https://example.test', { method: 'POST' }))).status, 401);
    const response = await handler(new Request('https://example.test', { method: 'POST', headers: { 'x-schedule-refresh-token': 'token' } }));
    assert.equal(response.status, 207);
    assert.equal((await response.json()).imported, 1);
  } finally {
    delete globalThis.Deno;
    globalThis.fetch = originalFetch;
  }
});
