import { refreshUserBookieBalanceProjection } from '../user-specific/BalanceLedger.js';

const PAGE_SIZE = 100;
const ENTITY_TABLES = Object.freeze({
    bet_slip: 'BetSlips',
    participant_bet: 'ParticipantBets',
    bet_leg: 'Legs',
    user_bookie: 'UserBookies',
    user_bonus: 'UserBonuses',
    transaction: 'BalanceLedgerEntries',
    preferences: 'Preferences',
});

const fail = (message) => {
    throw new Error(message);
};

const asCursor = (value) => {
    const cursor = value == null ? '0' : String(value);
    if (!/^\d+$/.test(cursor)) fail('The local sync cursor is invalid; repair the account sync state before retrying.');
    return cursor;
};

const asRevision = (value, label = 'Cloud revision') => {
    const revision = Number(value);
    if (!Number.isSafeInteger(revision) || revision < 1) {
        fail(`${label} is invalid; no history was applied.`);
    }
    return revision;
};

const validateAuthenticatedUser = async (client, cloudUserId) => {
    if (!client?.auth || typeof client.auth.getUser !== 'function') {
        fail('An authenticated Supabase client is required to restore history.');
    }
    const response = await client.auth.getUser();
    if (response?.error) fail(`Could not verify the active account before history restore: ${response.error.message}`);
    const authenticatedId = response?.data?.user?.id;
    if (!authenticatedId || authenticatedId !== cloudUserId) {
        fail('The active Supabase account changed or does not match this local account. Switch back to the matching account and retry.');
    }
};

const validatePage = (data, cloudUserId, cursor) => {
    if (!data || typeof data !== 'object' || Array.isArray(data)) {
        fail('The history page response is malformed; the cursor was not advanced.');
    }
    if (data.cloud_user_id !== cloudUserId) {
        fail('The history page belongs to a different cloud account; no history was applied.');
    }
    if (!Array.isArray(data.changes) || data.changes.length > PAGE_SIZE) {
        fail('The history page has an invalid change list; the cursor was not advanced.');
    }

    let previous = BigInt(cursor);
    for (const change of data.changes) {
        if (!change || typeof change !== 'object'
            || !Object.prototype.hasOwnProperty.call(ENTITY_TABLES, change.entity_type)
            || typeof change.entity_id !== 'string'
            || typeof change.change_id !== 'string'
            || !/^\d+$/.test(change.change_id)) {
            fail('The history page contains an invalid change; the cursor was not advanced.');
        }
        const changeId = BigInt(change.change_id);
        if (changeId <= previous) {
            fail('The history page is not strictly ordered after the saved cursor; no history was applied.');
        }
        previous = changeId;
        asRevision(change.revision, 'Change-feed revision');
        if (change.deleted_at != null && typeof change.deleted_at !== 'string') {
            fail('The history page contains an invalid tombstone; the cursor was not advanced.');
        }
        if (change.deleted_at == null) {
            const record = change.record;
            if (!record || typeof record !== 'object' || Array.isArray(record)
                || record.id !== change.entity_id
                || record.user_id !== cloudUserId
                || asRevision(record.revision, 'Record revision') < Number(change.revision)) {
                fail('A live history change is missing its matching account-owned record snapshot; the cursor was not advanced.');
            }
            if (record.deleted_at != null && typeof record.deleted_at !== 'string') {
                fail('A history record contains an invalid deletion marker; the cursor was not advanced.');
            }
        }
    }
    return data.changes;
};

const assertLocalAccount = async (db, userId, cloudUserId) => {
    const row = await db.getFirstAsync(
        'SELECT id, cloudUserId FROM Users WHERE id = ?',
        [userId]
    );
    if (!row || row.cloudUserId !== cloudUserId) {
        fail('The local account no longer maps to the authenticated cloud account. Select the matching account and retry.');
    }
};

const ensureNoPendingEdits = async (db, userId, entityIds) => {
    const uniqueIds = [...new Set(entityIds.filter(Boolean))];
    if (uniqueIds.length === 0) return;
    const placeholders = uniqueIds.map(() => '?').join(', ');
    const pending = await db.getFirstAsync(`
        SELECT entityType, entityId
        FROM sync_outbox
        WHERE ownerUserId = ?
          AND status != 'acked'
          AND entityId IN (${placeholders})
        LIMIT 1
    `, [userId, ...uniqueIds]);
    if (pending) {
        fail(`Cannot restore ${pending.entityType} ${pending.entityId}: it has a pending local edit. Sync or resolve that edit before pulling again.`);
    }
};

const localOwnerIdsFor = async (db, userId, entityType, entityId) => {
    if (entityType === 'user_bookie') {
        const association = await db.getFirstAsync(
            'SELECT id FROM UserBookies WHERE cloudId = ? AND userId = ?',
            [entityId, userId]
        );
        if (!association) return [];
        const entries = await db.getAllAsync(
            'SELECT cloudId FROM BalanceLedgerEntries WHERE userBookieId = ? AND userId = ?',
            [association.id, userId]
        );
        const bonuses = await db.getAllAsync(
            'SELECT cloudId FROM UserBonuses WHERE userBookieId = ? AND userId = ?',
            [association.id, userId]
        );
        return [entityId, ...entries.map((row) => row.cloudId), ...bonuses.map((row) => row.cloudId)];
    }
    if (entityType === 'user_bonus') return [entityId];
    if (entityType === 'transaction') {
        const entry = await db.getFirstAsync(
            'SELECT cloudId FROM BalanceLedgerEntries WHERE cloudId = ? AND userId = ?',
            [entityId, userId]
        );
        return entry ? [entityId] : [];
    }
    if (entityType === 'preferences') {
        const account = await db.getFirstAsync(
            'SELECT id FROM Users WHERE id = ? AND cloudUserId = ?',
            [userId, entityId]
        );
        return account ? [String(userId)] : [];
    }
    if (entityType === 'bet_slip') {
        const slip = await db.getFirstAsync(
            'SELECT id FROM BetSlips WHERE cloudId = ? AND userId = ?',
            [entityId, userId]
        );
        if (!slip) return [];
        const participants = await db.getAllAsync(
            'SELECT id, cloudId FROM ParticipantBets WHERE betSlipId = ?',
            [slip.id]
        );
        const ids = [entityId, ...participants.map((row) => row.cloudId)];
        for (const participant of participants) {
            const legs = await db.getAllAsync(
                'SELECT cloudId FROM Legs WHERE participantBetId = ?',
                [participant.id]
            );
            ids.push(...legs.map((row) => row.cloudId));
        }
        return ids;
    }
    if (entityType === 'participant_bet') {
        const participant = await db.getFirstAsync(`
            SELECT pb.id
            FROM ParticipantBets pb
            JOIN BetSlips bs ON bs.id = pb.betSlipId
            WHERE pb.cloudId = ? AND bs.userId = ?
        `, [entityId, userId]);
        if (!participant) return [];
        const legs = await db.getAllAsync(
            'SELECT cloudId FROM Legs WHERE participantBetId = ?',
            [participant.id]
        );
        return [entityId, ...legs.map((row) => row.cloudId)];
    }
    const leg = await db.getFirstAsync(`
        SELECT l.cloudId
        FROM Legs l
        JOIN ParticipantBets pb ON pb.id = l.participantBetId
        JOIN BetSlips bs ON bs.id = pb.betSlipId
        WHERE l.cloudId = ? AND bs.userId = ?
    `, [entityId, userId]);
    return leg ? [entityId] : [];
};

const rememberTombstone = async (db, userId, change) => {
    const revision = asRevision(change.record?.revision ?? change.revision, 'Tombstone revision');
    const deletedAt = change.deleted_at ?? change.record?.deleted_at;
    if (typeof deletedAt !== 'string') {
        fail(`Remote deletion for ${change.entity_type} ${change.entity_id} has no timestamp; the page was not applied.`);
    }
    const old = await db.getFirstAsync(`
        SELECT revision
        FROM sync_remote_tombstones
        WHERE ownerUserId = ? AND entityType = ? AND entityId = ?
    `, [userId, change.entity_type, change.entity_id]);
    if (old && Number(old.revision) >= revision) return false;

    const local = await findLocalEntity(db, userId, change.entity_type, change.entity_id);
    if (local && Number(local.cloudRevision) > revision) {
        // A revision-checked local reactivation may have been acknowledged
        // before this device consumes the older deletion from the feed.
        if (change.entity_type === 'user_bookie' && local.deletedAt == null) return false;
        fail(`Remote deletion for ${change.entity_type} ${change.entity_id} is older than its local revision. The history was not deleted; resolve the sync conflict first.`);
    }
    const relatedIds = await localOwnerIdsFor(db, userId, change.entity_type, change.entity_id);
    await ensureNoPendingEdits(db, userId, relatedIds);
    await deleteLocalEntity(db, userId, change.entity_type, change.entity_id, revision, deletedAt);
    await db.runAsync(`
        INSERT INTO sync_remote_tombstones (ownerUserId, entityType, entityId, revision, deletedAt)
        VALUES (?, ?, ?, ?, ?)
        ON CONFLICT(ownerUserId, entityType, entityId) DO UPDATE SET
            revision = MAX(sync_remote_tombstones.revision, excluded.revision),
            deletedAt = excluded.deletedAt
    `, [userId, change.entity_type, change.entity_id, revision, deletedAt]);
    return true;
};

const findLocalEntity = async (db, userId, entityType, entityId) => {
    if (entityType === 'user_bonus') {
        return db.getFirstAsync(
            'SELECT id, cloudRevision FROM UserBonuses WHERE cloudId = ? AND userId = ?',
            [entityId, userId]
        );
    }
    if (entityType === 'user_bookie') {
        return db.getFirstAsync(
            'SELECT id, cloudRevision, deletedAt FROM UserBookies WHERE cloudId = ? AND userId = ?',
            [entityId, userId]
        );
    }
    if (entityType === 'transaction') {
        return db.getFirstAsync(
            'SELECT id, revision AS cloudRevision FROM BalanceLedgerEntries WHERE cloudId = ? AND userId = ?',
            [entityId, userId]
        );
    }
    if (entityType === 'preferences') {
        const state = await db.getFirstAsync(
            'SELECT cloudRevision FROM PreferenceSyncState WHERE userId = ?',
            [userId]
        );
        const account = await db.getFirstAsync(
            'SELECT id FROM Users WHERE id = ? AND cloudUserId = ?',
            [userId, entityId]
        );
        return account ? { id: userId, cloudRevision: state?.cloudRevision ?? 0 } : null;
    }
    if (entityType === 'bet_slip') {
        return db.getFirstAsync(
            'SELECT id, cloudRevision FROM BetSlips WHERE cloudId = ? AND userId = ?',
            [entityId, userId]
        );
    }
    if (entityType === 'participant_bet') {
        return db.getFirstAsync(`
            SELECT pb.id, pb.cloudRevision
            FROM ParticipantBets pb
            JOIN BetSlips bs ON bs.id = pb.betSlipId
            WHERE pb.cloudId = ? AND bs.userId = ?
        `, [entityId, userId]);
    }
    return db.getFirstAsync(`
        SELECT l.id, l.cloudRevision
        FROM Legs l
        JOIN ParticipantBets pb ON pb.id = l.participantBetId
        JOIN BetSlips bs ON bs.id = pb.betSlipId
        WHERE l.cloudId = ? AND bs.userId = ?
    `, [entityId, userId]);
};

const deleteLocalEntity = async (db, userId, entityType, entityId, revision, deletedAt) => {
    const local = await findLocalEntity(db, userId, entityType, entityId);
    if (!local) return;
    if (entityType === 'user_bonus') {
        await db.runAsync(
            'UPDATE UserBonuses SET deletedAt = ?, cloudRevision = MAX(cloudRevision, ?) WHERE id = ? AND userId = ?',
            [deletedAt, revision, local.id, userId]
        );
    } else if (entityType === 'user_bookie') {
        await db.runAsync(
            'UPDATE UserBookies SET deletedAt = ?, cloudRevision = MAX(cloudRevision, ?) WHERE id = ? AND userId = ?',
            [deletedAt, revision, local.id, userId]
        );
    } else if (entityType === 'transaction') {
        await db.runAsync(
            'UPDATE BalanceLedgerEntries SET deletedAt = ?, revision = MAX(revision, ?) WHERE id = ? AND userId = ?',
            [deletedAt, revision, local.id, userId]
        );
    } else if (entityType === 'preferences') {
        await db.runAsync('DELETE FROM Preferences WHERE userId = ?', [userId]);
    } else if (entityType === 'bet_slip') {
        const participants = await db.getAllAsync(
            'SELECT id FROM ParticipantBets WHERE betSlipId = ?',
            [local.id]
        );
        for (const participant of participants) {
            const legs = await db.getAllAsync(
                'SELECT id FROM Legs WHERE participantBetId = ?',
                [participant.id]
            );
            for (const leg of legs) {
                await db.runAsync('DELETE FROM LegsResults WHERE legId = ?', [leg.id]);
                await db.runAsync('DELETE FROM Legs WHERE id = ?', [leg.id]);
            }
            await db.runAsync('DELETE FROM ParticipantBetsResults WHERE participantBetId = ?', [participant.id]);
            await db.runAsync('DELETE FROM ParticipantBets WHERE id = ?', [participant.id]);
        }
        await db.runAsync('DELETE FROM BetSlipsResults WHERE betSlipId = ?', [local.id]);
        await db.runAsync('DELETE FROM BetSlips WHERE id = ? AND userId = ?', [local.id, userId]);
    } else if (entityType === 'participant_bet') {
        const legs = await db.getAllAsync(
            'SELECT id FROM Legs WHERE participantBetId = ?',
            [local.id]
        );
        for (const leg of legs) {
            await db.runAsync('DELETE FROM LegsResults WHERE legId = ?', [leg.id]);
            await db.runAsync('DELETE FROM Legs WHERE id = ?', [leg.id]);
        }
        await db.runAsync('DELETE FROM ParticipantBetsResults WHERE participantBetId = ?', [local.id]);
        await db.runAsync('DELETE FROM ParticipantBets WHERE id = ?', [local.id]);
    } else {
        await db.runAsync('DELETE FROM LegsResults WHERE legId = ?', [local.id]);
        await db.runAsync('DELETE FROM Legs WHERE id = ?', [local.id]);
    }
};

const stringOrNull = (value) => value == null ? null : String(value);

const decimalSnapshot = (value, field, required = false) => {
    if (value == null && !required) return null;
    if (typeof value !== 'string' || !/^-?\d+(?:\.\d+)?$/.test(value)) {
        fail(`Cloud ${field} must be returned as an exact decimal string; no page was applied.`);
    }
    return value;
};

const normalizeDecimal = (value) => {
    const text = String(value);
    if (!/^-?\d+(?:\.\d+)?$/.test(text)) return text;
    const negative = text.startsWith('-');
    const unsigned = negative ? text.slice(1) : text;
    const [whole, fraction = ''] = unsigned.split('.');
    const normalizedWhole = whole.replace(/^0+(?=\d)/, '');
    const normalizedFraction = fraction.replace(/0+$/, '');
    const magnitude = normalizedFraction ? `${normalizedWhole}.${normalizedFraction}` : normalizedWhole;
    return magnitude === '0' ? '0' : `${negative ? '-' : ''}${magnitude}`;
};

const localNumber = (decimal, field) => {
    const number = Number(decimal);
    if (!Number.isFinite(number)) fail(`Cloud ${field} is not a valid local numeric value; no page was applied.`);
    return number;
};

const replaceResult = async (db, table, column, parentId, result, timestamp) => {
    await db.runAsync(`DELETE FROM ${table} WHERE ${column} = ?`, [parentId]);
    if (result == null) return;
    if (![1, 0, -1].includes(Number(result))) {
        fail(`Unsupported legacy settlement result in ${table}; the page was rolled back.`);
    }
    await db.runAsync(
        `INSERT INTO ${table} (${column}, result, timestamp) VALUES (?, ?, ?)`,
        [parentId, String(result), timestamp ?? null]
    );
};

const upsertSlip = async (db, userId, change) => {
    const row = change.record;
    const revision = asRevision(row.revision, 'Slip revision');
    const tombstone = await db.getFirstAsync(
        'SELECT revision FROM sync_remote_tombstones WHERE ownerUserId = ? AND entityType = ? AND entityId = ?',
        [userId, change.entity_type, change.entity_id]
    );
    if (tombstone) {
        if (Number(tombstone.revision) >= revision) return 'skipped';
        fail(`Cloud history attempted to restore deleted slip ${change.entity_id}. The tombstone was retained.`);
    }
    const existing = await findLocalEntity(db, userId, 'bet_slip', change.entity_id);
    await ensureNoPendingEdits(db, userId, [change.entity_id]);
    if (existing && Number(existing.cloudRevision) >= revision) return 'skipped';

    const formatName = row.bet_format ?? null;
    const format = formatName == null
        ? null
        : await db.getFirstAsync('SELECT id FROM BetFormats WHERE formatName = ?', [formatName]);
    if (row.placed_at == null || row.stake == null) {
        fail(`Cloud slip ${change.entity_id} is missing required placement or stake data; no page was applied.`);
    }
    const stake = decimalSnapshot(row.stake, 'stake', true);
    const payout = decimalSnapshot(row.payout, 'payout');
    const decimalOdds = decimalSnapshot(row.decimal_odds, 'decimal odds');
    const values = [
        format?.id ?? null,
        String(row.placed_at),
        row.odds_snapshot ?? null,
        localNumber(stake, 'stake'),
        payout == null ? null : localNumber(payout, 'payout'),
        userId,
        null, // bookieId is a local reference; never copy legacy_bookie_id.
        change.entity_id,
        revision,
        row.status ?? null,
        row.currency_code ?? null,
        row.notes ?? null,
        decimalOdds,
        row.user_bookie_id ?? null,
        row.bookie_display_name_snapshot ?? row.bookie_display_name ?? null,
        formatName,
        row.settled_at ?? null,
        stake,
        payout,
        stringOrNull(row.legacy_format_id),
        stringOrNull(row.legacy_bookie_id),
        row.created_at ?? null,
        row.updated_at ?? null,
    ];
    const columns = [
        'formatId', 'date', 'odds', 'betAmount', 'winnings', 'userId', 'bookieId', 'cloudId',
        'cloudRevision', 'cloudStatus', 'cloudCurrencyCode', 'cloudNotes', 'cloudDecimalOdds',
        'cloudBookieId', 'bookieNameSnapshot', 'formatNameSnapshot', 'cloudSettledAt', 'cloudStake',
        'cloudPayout', 'cloudLegacyFormatId', 'cloudLegacyBookieId', 'cloudCreatedAt', 'cloudUpdatedAt',
    ];
    if (existing) {
        await db.runAsync(`
            UPDATE BetSlips SET ${columns.map((column) => `${column} = ?`).join(', ')}
            WHERE id = ? AND userId = ?
        `, [...values, existing.id, userId]);
    } else {
        await db.runAsync(`INSERT INTO BetSlips (${columns.join(', ')}) VALUES (${values.map(() => '?').join(', ')})`, values);
    }
    const local = existing ?? await findLocalEntity(db, userId, 'bet_slip', change.entity_id);
    await replaceResult(db, 'BetSlipsResults', 'betSlipId', local.id, row.legacy_result, row.legacy_result_at);
    return existing ? 'updated' : 'inserted';
};

const upsertParticipant = async (db, userId, change) => {
    const row = change.record;
    const revision = asRevision(row.revision, 'Participant revision');
    const tombstone = await db.getFirstAsync(
        'SELECT revision FROM sync_remote_tombstones WHERE ownerUserId = ? AND entityType = ? AND entityId = ?',
        [userId, change.entity_type, change.entity_id]
    );
    if (tombstone) {
        if (Number(tombstone.revision) >= revision) return 'skipped';
        fail(`Cloud history attempted to restore deleted participant ${change.entity_id}. The tombstone was retained.`);
    }
    const existing = await findLocalEntity(db, userId, 'participant_bet', change.entity_id);
    await ensureNoPendingEdits(db, userId, [change.entity_id]);
    if (existing && Number(existing.cloudRevision) >= revision) return 'skipped';

    const parent = await db.getFirstAsync(
        'SELECT id FROM BetSlips WHERE cloudId = ? AND userId = ?',
        [row.bet_slip_id, userId]
    );
    if (!parent) fail(`Cannot restore participant ${change.entity_id}: its parent slip is not present for this account. Retry from the beginning or inspect the cloud history.`);
    const gameReference = row.game_reference_id ?? null;
    const decimalOdds = decimalSnapshot(row.decimal_odds, 'participant decimal odds');
    const values = [
        parent.id,
        null, // gameId may not be a unique/available key in the local reference schema.
        row.odds_snapshot ?? null,
        change.entity_id,
        revision,
        row.sport_snapshot ?? null,
        row.home_team_snapshot ?? null,
        row.away_team_snapshot ?? null,
        decimalOdds,
        row.status ?? null,
        row.legacy_result_at ?? null,
        gameReference,
        row.game_date_snapshot ?? null,
        row.league_snapshot ?? null,
        row.home_team_abbreviation_snapshot ?? null,
        row.away_team_abbreviation_snapshot ?? null,
        row.created_at ?? null,
        row.updated_at ?? null,
    ];
    const columns = [
        'betSlipId', 'gameId', 'odds', 'cloudId', 'cloudRevision', 'sportSnapshot',
        'homeTeamSnapshot', 'awayTeamSnapshot', 'cloudDecimalOdds', 'cloudStatus',
        'cloudSettledAt', 'cloudGameReferenceId', 'gameDateSnapshot', 'leagueSnapshot',
        'homeTeamAbbreviationSnapshot', 'awayTeamAbbreviationSnapshot', 'cloudCreatedAt',
        'cloudUpdatedAt',
    ];
    if (existing) {
        await db.runAsync(`
            UPDATE ParticipantBets SET ${columns.map((column) => `${column} = ?`).join(', ')}
            WHERE id = ?
        `, [...values, existing.id]);
    } else {
        await db.runAsync(`INSERT INTO ParticipantBets (${columns.join(', ')}) VALUES (${values.map(() => '?').join(', ')})`, values);
    }
    const local = existing ?? await findLocalEntity(db, userId, 'participant_bet', change.entity_id);
    await replaceResult(db, 'ParticipantBetsResults', 'participantBetId', local.id, row.legacy_result, row.legacy_result_at);
    return existing ? 'updated' : 'inserted';
};

const upsertLeg = async (db, userId, change) => {
    const row = change.record;
    const revision = asRevision(row.revision, 'Leg revision');
    const tombstone = await db.getFirstAsync(
        'SELECT revision FROM sync_remote_tombstones WHERE ownerUserId = ? AND entityType = ? AND entityId = ?',
        [userId, change.entity_type, change.entity_id]
    );
    if (tombstone) {
        if (Number(tombstone.revision) >= revision) return 'skipped';
        fail(`Cloud history attempted to restore deleted leg ${change.entity_id}. The tombstone was retained.`);
    }
    const existing = await findLocalEntity(db, userId, 'bet_leg', change.entity_id);
    await ensureNoPendingEdits(db, userId, [change.entity_id]);
    if (existing && Number(existing.cloudRevision) >= revision) return 'skipped';

    const parent = await db.getFirstAsync(`
        SELECT pb.id
        FROM ParticipantBets pb
        JOIN BetSlips bs ON bs.id = pb.betSlipId
        WHERE pb.cloudId = ? AND bs.userId = ?
    `, [row.participant_bet_id, userId]);
    if (!parent) fail(`Cannot restore leg ${change.entity_id}: its parent participant is not present for this account. Retry from the beginning or inspect the cloud history.`);
    const line = decimalSnapshot(row.line_at_placement, 'leg line');
    const decimalOdds = decimalSnapshot(row.odds_at_placement, 'leg decimal odds');
    const values = [
        parent.id,
        null, // market and bet-type IDs are device-local; never copy legacy reference IDs.
        null,
        change.entity_id,
        revision,
        row.market_type_snapshot ?? null,
        row.market_value_snapshot == null ? null : String(row.market_value_snapshot),
        row.odds_snapshot ?? null,
        row.over_under_snapshot ?? null,
        null,
        row.target_name_snapshot ?? null,
        row.target_type_snapshot ?? null,
        null,
        row.bet_type_snapshot ?? row.selection_description ?? null,
        row.market_reference_id ?? null,
        row.selection_description ?? null,
        decimalOdds,
        line,
        row.status ?? null,
        row.legacy_result_at ?? null,
        stringOrNull(row.legacy_market_id),
        stringOrNull(row.legacy_bet_type_id),
        stringOrNull(row.legacy_target_id),
        stringOrNull(row.bookie_reference_id),
        row.created_at ?? null,
        row.updated_at ?? null,
    ];
    const columns = [
        'participantBetId', 'betMarketId', 'betTypeId', 'cloudId', 'cloudRevision',
        'marketTypeSnapshot', 'marketValueSnapshot', 'oddsSnapshot', 'overUnderSnapshot',
        'targetIdSnapshot', 'targetNameSnapshot', 'targetTypeSnapshot', 'bookieIdSnapshot',
        'betTypeSnapshot', 'cloudMarketReferenceId', 'cloudSelectionDescription',
        'cloudOddsAtPlacement', 'cloudLineAtPlacement', 'cloudStatus', 'cloudSettledAt', 'cloudLegacyMarketId',
        'cloudLegacyBetTypeId', 'cloudLegacyTargetId', 'cloudLegacyBookieReferenceId',
        'cloudCreatedAt', 'cloudUpdatedAt',
    ];
    if (existing) {
        await db.runAsync(`
            UPDATE Legs SET ${columns.map((column) => `${column} = ?`).join(', ')}
            WHERE id = ?
        `, [...values, existing.id]);
    } else {
        await db.runAsync(`INSERT INTO Legs (${columns.join(', ')}) VALUES (${values.map(() => '?').join(', ')})`, values);
    }
    const local = existing ?? await findLocalEntity(db, userId, 'bet_leg', change.entity_id);
    await replaceResult(db, 'LegsResults', 'legId', local.id, row.legacy_result, row.legacy_result_at);
    return existing ? 'updated' : 'inserted';
};

const upsertUserBookie = async (db, userId, change) => {
    const row = change.record;
    const revision = asRevision(row.revision, 'Sportsbook association revision');
    const tombstone = await db.getFirstAsync(
        'SELECT revision FROM sync_remote_tombstones WHERE ownerUserId = ? AND entityType = ? AND entityId = ?',
        [userId, change.entity_type, change.entity_id]
    );
    if (tombstone && Number(tombstone.revision) >= revision) return 'skipped';
    const existing = await findLocalEntity(db, userId, 'user_bookie', change.entity_id);
    await ensureNoPendingEdits(db, userId, [change.entity_id]);
    if (existing && Number(existing.cloudRevision) >= revision) {
        if (tombstone && existing.deletedAt == null && revision > Number(tombstone.revision)) {
            await db.runAsync(
                "DELETE FROM sync_remote_tombstones WHERE ownerUserId = ? AND entityType = 'user_bookie' AND entityId = ? AND revision < ?",
                [userId, change.entity_id, revision]
            );
        }
        return 'skipped';
    }
    if (typeof row.bookie_key !== 'string' || !row.bookie_key
        || typeof row.display_name !== 'string' || !row.display_name) {
        fail(`Sportsbook association ${change.entity_id} is missing its portable key or name snapshot.`);
    }
    const legacyMappingBlocked = row.bookie_key.startsWith('legacy-association:')
        ? 'Legacy cloud sportsbook association has no portable catalog mapping.'
        : null;
    let bookieId = null;
    if (row.bookie_key.startsWith('name:')) {
        const candidates = await db.getAllAsync(
            'SELECT id FROM Bookies WHERE lower(trim(name)) = ? ORDER BY id LIMIT 2',
            [row.bookie_key.slice('name:'.length)]
        );
        if (candidates.length === 1) bookieId = candidates[0].id;
    }
    if (existing) {
        await db.runAsync(`
            UPDATE UserBookies
            SET bookieId = ?, bookieKey = ?, bookieNameSnapshot = ?,
                cloudRevision = ?, deletedAt = NULL, syncBlocked = ?
            WHERE id = ? AND userId = ?
        `, [
            bookieId, row.bookie_key, row.display_name, revision,
            legacyMappingBlocked, existing.id, userId,
        ]);
    } else {
        await db.runAsync(`
            INSERT INTO UserBookies
                (userId, bookieId, bookieKey, bookieNameSnapshot, cloudId, cloudRevision, syncBlocked)
            VALUES (?, ?, ?, ?, ?, ?, ?)
        `, [
            userId, bookieId, row.bookie_key, row.display_name,
            change.entity_id, revision, legacyMappingBlocked,
        ]);
    }
    if (legacyMappingBlocked) {
        await db.runAsync(`
            INSERT OR IGNORE INTO phase5_sync_conflicts
                (userId, entityType, entityId, conflictType, message, createdAt)
            VALUES (?, 'user_bookie', ?, 'legacy_bookie_mapping', ?,
                    strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
        `, [userId, change.entity_id, legacyMappingBlocked]);
    }
    if (tombstone) {
        await db.runAsync(
            "DELETE FROM sync_remote_tombstones WHERE ownerUserId = ? AND entityType = 'user_bookie' AND entityId = ? AND revision < ?",
            [userId, change.entity_id, revision]
        );
    }
    return existing ? 'updated' : 'inserted';
};

const upsertLedgerEntry = async (db, userId, change) => {
    const row = change.record;
    const revision = asRevision(row.revision, 'Ledger entry revision');
    const tombstone = await db.getFirstAsync(
        'SELECT revision FROM sync_remote_tombstones WHERE ownerUserId = ? AND entityType = ? AND entityId = ?',
        [userId, change.entity_type, change.entity_id]
    );
    if (tombstone) fail(`Cloud attempted to restore deleted ledger entry ${change.entity_id}.`);
    const existing = await db.getFirstAsync(`
        SELECT id, revision AS cloudRevision, userBookieId, entryType, kind, amount,
               balanceDelta, currencyCode, occurredAt, description, idempotencyKey,
               sourceType, sourceId, legacyCurrencyCode, legacyInitialBalance, legacyFinalBalance
        FROM BalanceLedgerEntries
        WHERE cloudId = ? AND userId = ?
    `, [change.entity_id, userId]);
    await ensureNoPendingEdits(db, userId, [change.entity_id]);
    if (existing && Number(existing.cloudRevision) >= revision) return 'skipped';
    const association = await db.getFirstAsync(
        'SELECT id FROM UserBookies WHERE cloudId = ? AND userId = ?',
        [row.user_bookie_id, userId]
    );
    if (!association) {
        fail(`Cannot restore ledger entry ${change.entity_id}: its sportsbook association is missing for this account.`);
    }
    const amount = decimalSnapshot(row.amount, 'ledger amount', true);
    const balanceDelta = decimalSnapshot(row.balance_delta, 'ledger balance delta', true);
    if (!['cash', 'opening_balance', 'adjustment', 'wager', 'settlement', 'refund'].includes(row.entry_type)
        || !['deposit', 'withdrawal', 'adjustment'].includes(row.kind)
        || typeof row.idempotency_key !== 'string' || !row.idempotency_key
        || typeof row.occurred_at !== 'string') {
        fail(`Ledger entry ${change.entity_id} has invalid event fields; the page was not applied.`);
    }
    const values = [
        row.entry_type, row.kind, amount, balanceDelta,
        row.currency_code == null ? null : String(row.currency_code),
        row.occurred_at, row.description ?? null, row.idempotency_key,
        row.source_type ?? null, row.source_id == null ? null : String(row.source_id),
        revision, row.legacy_currency_code ?? null, row.legacy_initial_balance ?? null,
        row.legacy_final_balance ?? null,
    ];
    if (existing) {
        const fields = [
            ['userBookieId', association.id],
            ['entryType', row.entry_type],
            ['kind', row.kind],
            ['amount', amount, true],
            ['balanceDelta', balanceDelta, true],
            ['currencyCode', row.currency_code == null ? null : String(row.currency_code)],
            ['occurredAt', row.occurred_at],
            ['description', row.description ?? null],
            ['idempotencyKey', row.idempotency_key],
            ['sourceType', row.source_type ?? null],
            ['sourceId', row.source_id == null ? null : String(row.source_id)],
            ['legacyCurrencyCode', row.legacy_currency_code ?? null],
            ['legacyInitialBalance', row.legacy_initial_balance ?? null, true],
            ['legacyFinalBalance', row.legacy_final_balance ?? null, true],
        ];
        for (const [field, remoteValue, decimal = false] of fields) {
            const localValue = existing[field];
            const equal = decimal
                ? (localValue == null && remoteValue == null)
                    || normalizeDecimal(localValue) === normalizeDecimal(remoteValue)
                : localValue === remoteValue;
            if (!equal) {
                fail(`Immutable ledger entry ${change.entity_id} differs from its stored local copy; resolve the conflict before retrying.`);
            }
        }
        await db.runAsync(
            'UPDATE BalanceLedgerEntries SET revision = MAX(revision, ?) WHERE id = ? AND userId = ?',
            [revision, existing.id, userId]
        );
    } else {
        await db.runAsync(`
            INSERT INTO BalanceLedgerEntries
                (userId, userBookieId, cloudId, entryType, kind, amount, balanceDelta,
                 currencyCode, occurredAt, description, idempotencyKey, sourceType,
                 sourceId, revision, legacyCurrencyCode, legacyInitialBalance, legacyFinalBalance)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        `, [userId, association.id, change.entity_id, ...values]);
    }
    if (row.currency_code == null) {
        await db.runAsync(`
            INSERT OR IGNORE INTO phase5_sync_conflicts
                (userId, entityType, entityId, conflictType, message, createdAt)
            VALUES (?, 'transaction', ?, 'currency_unspecified',
                    'Ledger event currency is unspecified; any legacy value is retained only as metadata.',
                    strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
        `, [userId, change.entity_id]);
    }
    if (row.source_type === 'legacy_remote_adjustment_unresolved') {
        await db.runAsync(`
            INSERT OR IGNORE INTO phase5_sync_conflicts
                (userId, entityType, entityId, conflictType, message, createdAt)
            VALUES (?, 'transaction', ?, 'legacy_adjustment_direction_unknown',
                    'Legacy adjustment direction is unknown; its amount is retained but excluded from balance arithmetic.',
                    strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
        `, [userId, change.entity_id]);
    }
    return existing ? 'updated' : 'inserted';
};

const upsertUserBonus = async (db, userId, change) => {
    const row = change.record;
    const revision = asRevision(row.revision, 'Bonus revision');
    const tombstone = await db.getFirstAsync(
        'SELECT revision FROM sync_remote_tombstones WHERE ownerUserId = ? AND entityType = ? AND entityId = ?',
        [userId, 'user_bonus', change.entity_id]
    );
    if (tombstone) {
        if (Number(tombstone.revision) >= revision) return 'skipped';
        fail(`Cloud attempted to restore deleted bonus ${change.entity_id}.`);
    }
    await ensureNoPendingEdits(db, userId, [change.entity_id]);
    const existing = await findLocalEntity(db, userId, 'user_bonus', change.entity_id);
    if (existing && Number(existing.cloudRevision) >= revision) return 'skipped';
    const association = await db.getFirstAsync(
        'SELECT id FROM UserBookies WHERE userId = ? AND cloudId = ?',
        [userId, row.user_bookie_id]
    );
    if (!association) fail(`Cannot restore bonus ${change.entity_id}: its owned sportsbook association is missing.`);
    if (typeof row.bonus_type !== 'string'
        || typeof row.bonus_amount !== 'string'
        || !/^-?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?$/.test(row.bonus_amount)
        || typeof row.occurred_at !== 'string'
        || (row.description != null && typeof row.description !== 'string')) {
        fail('Cloud bonus snapshot is malformed; the page was not applied.');
    }
    const values = [
        association.id, row.bonus_type, row.bonus_amount, row.occurred_at,
        row.description ?? null, revision,
    ];
    if (existing) {
        await db.runAsync(`
            UPDATE UserBonuses SET userBookieId = ?, bonusType = ?, bonusAmount = ?,
                timestamp = ?, description = ?, cloudRevision = ?, deletedAt = NULL
            WHERE id = ? AND userId = ?
        `, [...values, existing.id, userId]);
    } else {
        await db.runAsync(`
            INSERT INTO UserBonuses
                (userBookieId, bonusType, bonusAmount, timestamp, description,
                 cloudRevision, userId, cloudId)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?)
        `, [...values, userId, change.entity_id]);
    }
    return existing ? 'updated' : 'inserted';
};

const upsertPreferenceSnapshot = async (db, userId, change) => {
    const row = change.record;
    const revision = asRevision(row.revision, 'Preference revision');
    const existing = await findLocalEntity(db, userId, 'preferences', change.entity_id);
    const localUser = await db.getFirstAsync(
        'SELECT cloudUserId FROM Users WHERE id = ?',
        [userId]
    );
    if (localUser?.cloudUserId !== change.entity_id) {
        fail('The preference snapshot belongs to a different local account.');
    }
    await ensureNoPendingEdits(db, userId, [String(userId)]);
    if (existing && Number(existing.cloudRevision) >= revision) return 'skipped';
    if (!Array.isArray(row.settings)) fail('Preference snapshot is malformed; no page was applied.');
    const pairs = new Set();
    for (const setting of row.settings) {
        if (!setting || typeof setting.key !== 'string' || typeof setting.value !== 'string') {
            fail('Preference snapshot must preserve string key/value pairs.');
        }
        const key = `${setting.key}\u0000${setting.value}`;
        if (pairs.has(key)) fail('Preference snapshot contains duplicate key/value rows.');
        pairs.add(key);
    }
    await db.runAsync('DELETE FROM Preferences WHERE userId = ?', [userId]);
    for (const setting of row.settings) {
        await db.runAsync(
            'INSERT INTO Preferences (userId, preferenceName, preferenceValue) VALUES (?, ?, ?)',
            [userId, setting.key, setting.value]
        );
    }
    await db.runAsync(`
        INSERT INTO PreferenceSyncState(userId, cloudRevision, updatedAt)
        VALUES (?, ?, ?)
        ON CONFLICT(userId) DO UPDATE SET
            cloudRevision = excluded.cloudRevision,
            updatedAt = excluded.updatedAt
    `, [userId, revision, new Date().toISOString()]);
    return existing ? 'updated' : 'inserted';
};

const applyChange = async (db, userId, change) => {
    if (change.deleted_at != null || change.record?.deleted_at != null) {
        return await rememberTombstone(db, userId, change) ? 'deleted' : 'skipped';
    }
    if (change.entity_type === 'bet_slip') return upsertSlip(db, userId, change);
    if (change.entity_type === 'participant_bet') return upsertParticipant(db, userId, change);
    if (change.entity_type === 'bet_leg') return upsertLeg(db, userId, change);
    if (change.entity_type === 'user_bookie') return upsertUserBookie(db, userId, change);
    if (change.entity_type === 'user_bonus') return upsertUserBonus(db, userId, change);
    if (change.entity_type === 'transaction') return upsertLedgerEntry(db, userId, change);
    return upsertPreferenceSnapshot(db, userId, change);
};

const projectionAssociationForChange = async (db, userId, change) => {
    if (change.entity_type === 'user_bookie') {
        return db.getFirstAsync(
            'SELECT id, bookieId FROM UserBookies WHERE userId = ? AND cloudId = ?',
            [userId, change.entity_id]
        );
    }
    if (change.entity_type === 'transaction') {
        return db.getFirstAsync(`
            SELECT association.id, association.bookieId
            FROM BalanceLedgerEntries entry
            JOIN UserBookies association
              ON association.id = entry.userBookieId AND association.userId = entry.userId
            WHERE entry.userId = ? AND entry.cloudId = ?
        `, [userId, change.entity_id]);
    }
    return null;
};

const rebuildPulledProjections = async (db, userId, associationIds) => {
    const warnings = [];
    for (const id of associationIds) {
        const association = await db.getFirstAsync(
            'SELECT id, cloudId, bookieId, syncBlocked, deletedAt FROM UserBookies WHERE id = ? AND userId = ?',
            [id, userId]
        );
        if (!association) fail('An affected sportsbook association is missing; the page was not applied.');
        if (association.bookieId == null) {
            const message = 'Sportsbook has no unambiguous local catalog mapping; its ledger was retained but cannot be projected into Balance.';
            await db.runAsync(`
                INSERT INTO phase5_sync_conflicts
                    (userId, entityType, entityId, conflictType, message, createdAt)
                VALUES (?, 'user_bookie', ?, 'balance_projection_unmapped', ?,
                        strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
                ON CONFLICT(userId, entityType, entityId, conflictType)
                DO UPDATE SET message = excluded.message, resolvedAt = NULL
            `, [userId, association.cloudId, message]);
            warnings.push(message);
            continue;
        }
        const projections = await db.getAllAsync(
            'SELECT rowid FROM Balance WHERE userID = ? AND bookieId = ?',
            [userId, association.bookieId]
        );
        if (projections.length > 1) {
            fail('Multiple Balance projection rows exist; reconcile them before restoring ledger events.');
        }
        if (association.deletedAt != null) {
            if (projections.length === 1) {
                await db.runAsync('DELETE FROM Balance WHERE rowid = ? AND userID = ?', [projections[0].rowid, userId]);
            }
            continue;
        }
        const history = await db.getFirstAsync(
            'SELECT 1 AS present FROM BalanceLedgerEntries WHERE userId = ? AND userBookieId = ? LIMIT 1',
            [userId, association.id]
        );
        // A sportsbook may arrive before its ledger; do not infer an opening balance.
        if (history) {
            if (association.syncBlocked) {
                fail('The sportsbook association is blocked; reconcile it before rebuilding its Balance projection.');
            }
            await refreshUserBookieBalanceProjection(db, {
                userId, userBookieId: association.id, createIfMissing: true,
            });
        }
        await db.runAsync(`
            UPDATE phase5_sync_conflicts SET resolvedAt = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
            WHERE userId = ? AND entityType = 'user_bookie' AND entityId = ?
              AND conflictType = 'balance_projection_unmapped' AND resolvedAt IS NULL
        `, [userId, association.cloudId]);
    }
    return warnings;
};

const applyPage = async (db, userId, cloudUserId, cursor, changes) => {
    if (typeof db.withExclusiveTransactionAsync !== 'function') {
        fail('This SQLite driver does not provide exclusive transactions. History was not applied; upgrade the local database driver before retrying.');
    }
    let counts = { inserted: 0, updated: 0, deleted: 0, skipped: 0 };
    let warnings = [];
    const nextCursor = changes[changes.length - 1].change_id;
    await db.withExclusiveTransactionAsync(async (txDb) => {
        await assertLocalAccount(txDb, userId, cloudUserId);
        const syncState = await txDb.getFirstAsync(
            'SELECT pullCursor FROM user_sync_state WHERE userId = ?',
            [userId]
        );
        if (asCursor(syncState?.pullCursor) !== cursor) {
            fail('The local pull cursor changed during synchronization. No page was applied; retry the pull.');
        }
        await txDb.runAsync('INSERT INTO sync_pull_context (userId) VALUES (?)', [userId]);
        const affectedAssociations = new Set();
        for (const change of changes) {
            const before = await projectionAssociationForChange(txDb, userId, change);
            const outcome = await applyChange(txDb, userId, change);
            counts[outcome] += 1;
            if (outcome !== 'skipped') {
                const after = await projectionAssociationForChange(txDb, userId, change);
                if (change.entity_type === 'user_bookie' && before?.bookieId != null
                    && after?.bookieId !== before.bookieId) {
                    fail('A mapped sportsbook association changed its local catalog mapping; reconcile its Balance projection before retrying.');
                }
                if (before) affectedAssociations.add(before.id);
                if (after) affectedAssociations.add(after.id);
            }
        }
        warnings = await rebuildPulledProjections(txDb, userId, affectedAssociations);
        await txDb.runAsync('DELETE FROM sync_pull_context WHERE userId = ?', [userId]);
        const now = new Date().toISOString();
        await txDb.runAsync(`
            INSERT INTO user_sync_state (userId, pullCursor, lastPulledAt, updatedAt)
            VALUES (?, ?, ?, ?)
            ON CONFLICT(userId) DO UPDATE SET
                pullCursor = excluded.pullCursor,
                lastPulledAt = excluded.lastPulledAt,
                updatedAt = excluded.updatedAt
        `, [userId, nextCursor, now, now]);
    });
    return { cursor: nextCursor, counts, warnings };
};

/**
 * Restore authenticated cloud history into one mapped local account.
 *
 * The remote RPC must return a single-snapshot page:
 * { cloud_user_id, changes: [{ change_id, entity_type, entity_id, revision,
 *   deleted_at, record }] }. A live record is the complete persisted cloud
 * row (including result/status snapshots); a tombstone has deleted_at set.
 */
export const pullHistory = async (db, client, userId, cloudUserId) => {
    if (!db || typeof db.getFirstAsync !== 'function' || typeof db.getAllAsync !== 'function'
        || typeof db.runAsync !== 'function') {
        fail('A valid SQLite database connection is required to restore history.');
    }
    if (!Number.isSafeInteger(userId) || userId < 1 || typeof cloudUserId !== 'string' || cloudUserId.length === 0) {
        fail('A valid local user ID and cloud account UUID are required to restore history.');
    }
    if (typeof client?.rpc !== 'function') {
        fail('An authenticated Supabase RPC client is required to restore history.');
    }
    await assertLocalAccount(db, userId, cloudUserId);
    await validateAuthenticatedUser(client, cloudUserId);
    const syncState = await db.getFirstAsync(
        'SELECT pullCursor FROM user_sync_state WHERE userId = ?',
        [userId]
    );
    let cursor = asCursor(syncState?.pullCursor);
    const result = {
        pages: 0,
        inserted: 0,
        updated: 0,
        deleted: 0,
        skipped: 0,
        cursor,
        warnings: [],
    };
    const warningSet = new Set();

    while (true) {
        const response = await client.rpc('bs_get_sync_history_page', {
            p_expected_user_id: cloudUserId,
            p_after: cursor,
            p_limit: PAGE_SIZE,
        });
        if (response?.error) {
            fail(`Cloud history download failed; the saved cursor remains ${cursor}. ${response.error.message}`);
        }
        const changes = validatePage(response?.data, cloudUserId, cursor);
        if (changes.length === 0) break;
        for (const change of changes) {
            if (change.deleted_at != null || change.record?.deleted_at != null) continue;
            if (change.entity_type === 'participant_bet') {
                const row = change.record;
                if (!row.game_date_snapshot || !row.league_snapshot
                    || !row.home_team_abbreviation_snapshot || !row.away_team_abbreviation_snapshot) {
                    warningSet.add('Some participant records lack historical game date, league, or team-abbreviation snapshots. Pull does not infer these from current shared reference data.');
                }
            }
            if (change.entity_type === 'bet_slip'
                && (change.record.user_bookie_id || change.record.legacy_bookie_id)
                && !(change.record.bookie_display_name_snapshot || change.record.bookie_display_name)) {
                warningSet.add('Some slips lack an owned sportsbook display-name snapshot. The cloud sportsbook UUID is retained; legacy integer sportsbook IDs are not resolved locally.');
            }
            if (change.entity_type === 'transaction' && change.record.currency_code == null) {
                warningSet.add('Some ledger entries have unspecified currency. Amounts are retained without inferring a currency.');
            }
            if (change.entity_type === 'transaction'
                && change.record.source_type === 'legacy_remote_adjustment_unresolved') {
                warningSet.add('Some legacy adjustments have unknown direction and are excluded from balance arithmetic.');
            }
            if (change.entity_type === 'user_bookie'
                && change.record.bookie_key?.startsWith('legacy-association:')) {
                warningSet.add('Some cloud sportsbook associations lack a portable catalog mapping and are retained as explicit conflicts.');
            }
        }

        await validateAuthenticatedUser(client, cloudUserId);
        await assertLocalAccount(db, userId, cloudUserId);
        const applied = await applyPage(db, userId, cloudUserId, cursor, changes);
        for (const warning of applied.warnings) warningSet.add(warning);
        cursor = applied.cursor;
        result.cursor = cursor;
        result.pages += 1;
        for (const key of Object.keys(applied.counts)) result[key] += applied.counts[key];
        if (changes.length < PAGE_SIZE) break;
    }
    result.warnings = [...warningSet];
    return result;
};
