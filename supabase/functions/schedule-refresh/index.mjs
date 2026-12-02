import { refreshSchedules } from './schedule-refresh.mjs';

function equalSecrets(a, b) {
  const encoder = new TextEncoder();
  const left = encoder.encode(a);
  const right = encoder.encode(b);
  if (left.length !== right.length) return false;
  let difference = 0;
  for (let i = 0; i < left.length; i++) difference |= left[i] ^ right[i];
  return difference === 0;
}

Deno.serve(async request => {
  if (request.method !== 'POST') return new Response('Method not allowed', { status: 405 });
  const token = Deno.env.get('SCHEDULE_REFRESH_TOKEN');
  if (!token) {
    console.error('Missing SCHEDULE_REFRESH_TOKEN');
    return new Response('Service not configured', { status: 500 });
  }
  if (!equalSecrets(request.headers.get('x-schedule-refresh-token') ?? '', token)) {
    return new Response('Unauthorized', { status: 401 });
  }
  try {
    const result = await refreshSchedules({
      supabaseUrl: Deno.env.get('SUPABASE_URL'),
      supabaseServiceRoleKey: Deno.env.get('SUPABASE_SERVICE_ROLE_KEY'),
      sportsDbApiKey: Deno.env.get('SPORTSDB_API_KEY'),
    });
    if (result.skipped.length) console.warn('Schedule events need review:', JSON.stringify(result.skipped));
    return Response.json(result, { status: result.skipped.length ? 207 : 200 });
  } catch (error) {
    console.error('Schedule refresh failed:', error.message);
    return new Response('Schedule refresh failed; check function logs', { status: 500 });
  }
});
