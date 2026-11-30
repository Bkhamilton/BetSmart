# Bonus records and Phase 5 sync

The repository defines a local `Bonuses` table in
`api/sqlite/createTables.js` and CRUD helpers in `db/user-specific/Bonuses.js`.
No application imports or calls those helpers, and no bonus screen or sync
mapping was found in the repository. The helpers alone do not establish that
the feature was intentionally disabled or that older installations have no
bonus rows. The update and delete helpers filter by bonus ID alone, not by
owner; they need ownership checks before being used by an active feature.

Schema version 10 adds owner-scoped `UserBonuses`, linked to `UserBookies`.
Mapped legacy rows are copied without deleting the original `Bonuses` rows.
Unmapped rows remain local and produce `legacy_bonus_mapping` conflicts; they
cannot be uploaded until their association is resolved. SQLite REAL values
are converted to text from the stored value, not the original typed decimal.
Remote restores use `UserBonuses`, including when the local sportsbook catalog
has no matching ID. Bonus amounts are informational and do not enter cash
balance arithmetic; their historical meaning is unknown.

Sync captures changes to `UserBonuses`, not writes through the inactive legacy
`Bonuses` helpers. Any future bonus feature must use the normalized table with
owner checks; do not activate the old helpers as-is. The outbox and remote
changes are account-scoped and use sportsbook-first upload ordering. Version 10
does not synchronize unmapped legacy bonuses and is not a substitute for
backup. Remote migration `20261128000008_user_bonus_sync.sql` requires the
preceding migrations and its checked RPC/feed definitions; apply it
transactionally after reviewing the target and test it in authorized staging.
Hosted RLS and device persistence have not been independently verified.
