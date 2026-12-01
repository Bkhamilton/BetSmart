# Development and operations

Commands and repository paths below are relative to the repository root.

Use a Node.js version supported by `package.json` (`engines.node`); `.nvmrc`
selects Node.js 26. Use npm for package management.

```sh
npm ci
npm start -- --clear
```

Open the project with an Expo Go version compatible with the installed Expo SDK,
or create a fresh development build. Development builds made for SDK 54 must be
rebuilt after this upgrade. A JavaScript bundle export does not compile or test
the native app.

### Local startup without Supabase

No environment file is required. With the Supabase variables unset, the app
creates its local SQLite schema and starts without remote synchronization.
Existing local betting history is preserved. This is an empty local app, not a
populated demo: leagues, games, markets, and other server-provided reference data
will be unavailable until a working backend is configured.

To reconnect a backend, copy `.env.example` to `.env`, fill in the public URL and
client API key, and restart Expo. Only put publishable/anon client credentials in
`EXPO_PUBLIC_*` variables; they are included in the app bundle.

When connected, the app syncs seasons on startup before checking for game
updates. New and changed seasons update local SQLite without deleting existing
season records or betting history. Player rosters are downloaded on initial
setup and each subsequent startup. Player IDs are upserted into local SQLite;
inactive and local-only players remain stored but are hidden from team
selection. A failed or empty player download leaves the existing local roster
unchanged. This requires the Supabase `Players.isActive` boolean column; errors
are logged and the app continues using local data. Rosters are not refreshed
while the app remains open, and existing installations need an app update.

### Standalone market refresh

The market refresh runs outside Expo. `services/market-refresh.mjs` is a
self-contained Node.js 18+ script with no npm dependencies; copy it to a
separate project or host if desired. It fetches The Odds API's NBA, NFL, MLB,
and NHL moneylines, spreads, and totals for active leagues and the four
configured bookmakers. It does **not** fetch player props or schedule itself.

The schedule integration below replaces the market refresh SQL contract. Pause
any market scheduler during installation; apply `services/game-identity.sql`,
then reapply the updated `services/market-refresh.sql`, before resuming the
market function. Do not run the old market RPC alongside schedule imports: it
can create duplicate games.

Before running it:

1. Apply `services/game-identity.sql` and then `services/market-refresh.sql`
   using the target Supabase project's SQL editor or migrations. They install
   service-role-only functions that resolve game identity and replace
   returned game/bookmaker/market combinations in a transaction; markets not
   returned by the provider are left alone. Check this against a test database
   before production, especially if other tables reference market IDs.
2. Provide `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY`, and `THE_ODDS_API_KEY` as
   private server-side environment variables. `SUPABASE_SERVICE_ROLE_KEY` must
   contain a Supabase secret key or legacy service-role key, not a publishable
   or anon key. Never put private credentials in `EXPO_PUBLIC_*`,
   commit them, or ship them with the app. A `.env` file is not loaded by plain
   `node`; use `node --env-file=.env` to load a private project-root `.env`
   (supported by Node.js 20.6+ and 18.19+).
3. Run `node services\market-refresh.mjs` on Windows. The process exits nonzero
   on failure. With a `.env` file, run
   `node --env-file=.env services\market-refresh.mjs` instead. It logs the
   provider's remaining quota when available.

The repository's `market-refresh` agent skill guides an authorized one-off run.

For Supabase Edge Functions, copy both `market-refresh-edge.mjs` (as `index.mjs`)
and `market-refresh.mjs` into `supabase/functions/market-refresh` in a Supabase
CLI project. Configure the JavaScript entry point in `supabase/config.toml`:

```toml
[functions.market-refresh]
entrypoint = "./functions/market-refresh/index.mjs"
verify_jwt = false
```

Set
`THE_ODDS_API_KEY` and a long random `MARKET_REFRESH_TOKEN` as function secrets;
Supabase supplies `SUPABASE_URL` and `SUPABASE_SERVICE_ROLE_KEY` for hosted
functions. Deploy using `supabase functions deploy market-refresh`. The
function requires the private `x-market-refresh-token` header on every POST
instead of a user JWT. Keep the token in a secure server-side secret store; never call
this endpoint directly from the app. A scheduler must POST to the deployed
function URL with that header. This repository does not configure a schedule.

Each active supported league causes one Odds API request per run. This service
does not enforce a twice-daily limit, prevent overlapping runs, or automatically
retry; configure the scheduler accordingly and monitor logs and provider quota.
Dates used for selecting active seasons and games are UTC. A failure stops the
run; games already completed remain updated, so rerunning may consume additional
provider quota. The refresh replaces market rows and their IDs for returned
combinations, matching the old refresh's approach; check downstream references
and local bet history before deploying it.

### TheSportsDB schedule refresh

`services/schedule-refresh.mjs` and `services/schedule-refresh-edge.mjs`
import NBA, NFL, MLB, and NHL schedules from the premium V2 API. They use the
existing `Leagues`, `Seasons`, `Teams`, and `Games` records; they do not create
seasons, teams, scores, or bet results. The service requests each local season
overlapping the period from seven days ago to 370 days ahead and imports events
in that period. Local season names must match the provider's season identifiers.
TheSportsDB timestamps without offsets are interpreted as UTC; verify that
assumption and coverage with real responses for each league before scheduling.

The identity SQL preserves existing `Games.gameId` values and stores provider
IDs separately. New schedule games receive a `sportsdb:`-prefixed game ID;
both odds and schedule updates use the same resolver under a league lock. An
unmapped event links only to a unique exact league/home/away/start-time match.
If there is no exact match but a same-season fixture with those teams remains
unmapped for that provider, the event is skipped for review. Existing provider
links survive reschedules. Conflicting identities, duplicated exact matches,
and uncertain doubleheaders are rejected. This conservative policy may skip
valid games; matching cannot guarantee detection of every provider correction
or ID change. Existing duplicates are not automatically merged or deleted.

Before deploying, inspect the hosted reference schema and existing duplicates,
back it up, and pause the market refresh. Apply the two SQL files in the order
above and verify both RPCs and table permissions. Reapply the updated market
SQL even if the earlier market RPC was already installed. Deploy the schedule
function only after that succeeds; otherwise schedule and odds imports can
create separate rows. Confirm the target project explicitly before applying SQL
or deploying. Do not blindly run `supabase db push` against the primary project:
its migration history requires reconciliation as described in [supabase/README.md](../supabase/README.md).

Copy the schedule files to `supabase/functions/schedule-refresh` as `index.mjs`
and `schedule-refresh.mjs`, following the market function's deployment pattern.
Set the JavaScript entry point to `./functions/schedule-refresh/index.mjs` and
disable JWT verification for this function in the Supabase function config.
Set private `SPORTSDB_API_KEY` and a long random `SCHEDULE_REFRESH_TOKEN` as
function secrets; Supabase supplies `SUPABASE_URL` and `SUPABASE_SERVICE_ROLE_KEY`.
Only a trusted scheduler should POST with the `x-schedule-refresh-token`
header. No scheduler is configured by this repository.

The endpoint returns HTTP 207 with a `skipped` list when some seasons or
events require attention; other failures return 500 and earlier imports may
already have committed. Monitor responses and function logs. Never treat a
partial response as a complete refresh. Teams are matched by exact name or by
an explicitly reviewed row in `bs_sportsdb_team_ids` mapping a SportsDB team ID
to the existing local team ID. Resolve ambiguous game matches manually only
after verifying the event and game, by inserting the reviewed provider/game
mapping into `bs_game_provider_ids`; never change a historical `Games.gameId`.
Missing/overlapping seasons and uncertain teams must be corrected before retry.
Neither integration removes stale games, and this work does not ingest scores
or automatically settle bets.

### Checks

```sh
npm run doctor
npm run typecheck
npm test -- --runInBand
node --test services\__tests__\market-refresh.test.mjs
node --test services\__tests__\schedule-refresh.test.mjs
node --test scripts\test-data-analytics.mjs
npm run test:database
npx expo export --platform android
npx expo export --platform ios
npm run web
```

The database regression check uses Node's built-in SQLite module and checks that
repeated initialization and reopening preserve local users and betting history.

Web uses SQLite's WebAssembly worker. Metro is configured to serve its WASM
asset and the cross-origin isolation headers needed for `SharedArrayBuffer`.
If hosting exported web files elsewhere, serve them with
`Cross-Origin-Embedder-Policy: credentialless` and
`Cross-Origin-Opener-Policy: same-origin` as well.

### Native smoke test

On a phone or simulator, verify a fresh launch without `.env`, navigate through
Home, Insights, Data, and Profile, and relaunch to check local persistence. If
upgrading an existing installation, check its history remains present. Remote
sports-data flows require the restored backend and are outside this startup
upgrade's verification.

