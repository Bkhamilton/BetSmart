import {
    acknowledgeSyncOperation,
    claimPendingSyncOperations,
    markSyncOperationFailed,
} from './outbox.js';

const MAX_OPERATIONS_PER_PASS = 50;

const asError = (error) => error instanceof Error ? error : new Error(String(error));

const localAccountMatches = async (db, userId, cloudUserId) => {
    const row = await db.getFirstAsync(
        'SELECT cloudUserId FROM Users WHERE id = ?',
        [userId]
    );
    if (!row || row.cloudUserId !== cloudUserId) {
        throw new Error('The local account mapping changed during account-data sync.');
    }
};

const verifySession = async (client, cloudUserId) => {
    if (!client?.auth || typeof client.auth.getUser !== 'function') {
        throw new Error('An authenticated account-data client is required.');
    }
    const response = await client.auth.getUser();
    if (response?.error) throw new Error('Could not verify the account-data sync session.');
    if (response?.data?.user?.id !== cloudUserId) {
        throw new Error('The authenticated account changed during account-data sync.');
    }
};

const cloudEntityId = (operation, cloudUserId) => (
    operation.entityType === 'preferences' ? cloudUserId : operation.entityId
);

const serialize = (operation, cloudUserId) => {
    const row = operation.payload;
    if (!row || typeof row !== 'object' || Array.isArray(row)) {
        throw new Error('Stored account-data operation is malformed.');
    }
    if (operation.action === 'delete') {
        if (operation.entityType === 'preferences') {
            throw new Error('Preference snapshots are cleared by sending an empty snapshot.');
        }
        return {};
    }
    if (operation.entityType === 'user_bookie') {
        return {
            id: operation.entityId,
            bookie_key: row.bookieKey,
            display_name: row.bookieNameSnapshot,
            // SQLite catalog IDs are device-local and are never portable
            // sportsbook reference IDs.
            reference_bookie_id: null,
            ...(row.reactivate === true ? { reactivate: true } : {}),
        };
    }
    if (operation.entityType === 'user_bonus') {
        if (typeof row.userBookieCloudId !== 'string' || !row.userBookieCloudId
            || typeof row.bonusType !== 'string' || typeof row.bonusAmount !== 'string'
            || !/^-?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?$/.test(row.bonusAmount)
            || typeof row.timestamp !== 'string') {
            throw new Error('Stored bonus snapshot or sportsbook mapping is invalid.');
        }
        return {
            id: operation.entityId,
            user_bookie_id: row.userBookieCloudId,
            bonus_type: row.bonusType,
            bonus_amount: row.bonusAmount,
            occurred_at: row.timestamp,
            description: row.description ?? null,
        };
    }
    if (operation.entityType === 'transaction') {
        if (typeof row.userBookieCloudId !== 'string' || !row.userBookieCloudId) {
            throw new Error('Ledger entry has no mapped sportsbook association.');
        }
        if (!['cash', 'opening_balance', 'adjustment', 'wager', 'settlement', 'refund'].includes(row.entryType)
            || !['deposit', 'withdrawal', 'adjustment'].includes(row.kind)
            || (row.entryType === 'cash' && row.kind === 'adjustment')
            || (row.entryType !== 'cash' && row.kind !== 'adjustment')) {
            throw new Error('Ledger entry classification is not supported by the Phase 5 event contract.');
        }
        return {
            id: operation.entityId,
            user_bookie_id: row.userBookieCloudId,
            entry_type: row.entryType,
            kind: row.kind,
            amount: decimalText(row.amount, 'amount'),
            balance_delta: decimalText(row.balanceDelta, 'balance delta'),
            currency_code: row.currencyCode == null ? null : row.currencyCode,
            occurred_at: row.occurredAt,
            description: row.description ?? null,
            idempotency_key: row.idempotencyKey,
            source_type: row.sourceType ?? null,
            source_id: row.sourceId == null ? null : String(row.sourceId),
            legacy_currency_code: row.legacyCurrencyCode ?? null,
            legacy_initial_balance: row.legacyInitialBalance ?? null,
            legacy_final_balance: row.legacyFinalBalance ?? null,
        };
    }
    if (operation.entityType === 'preferences') {
        if (!Array.isArray(row.settings)
            || !row.settings.every((entry) => entry
                && typeof entry.key === 'string'
                && typeof entry.value === 'string')) {
            throw new Error('Preference snapshot must preserve string key/value pairs.');
        }
        return { settings: row.settings };
    }
    throw new Error(`Unsupported Phase 5 entity '${operation.entityType}'.`);
};

const decimalText = (value, label) => {
    if (typeof value !== 'string' || !/^-?\d+(?:\.\d+)?$/.test(value)) {
        throw new Error(`Ledger ${label} must be an exact decimal string.`);
    }
    return value;
};

const rejectBlockedAssociation = async (db, userId, operation) => {
    if (operation.entityType === 'user_bookie') {
        const row = await db.getFirstAsync(
            'SELECT syncBlocked FROM UserBookies WHERE cloudId = ? AND userId = ?',
            [operation.entityId, userId]
        );
        if (row?.syncBlocked) throw new Error(row.syncBlocked);
    }
    if (operation.entityType === 'user_bonus') {
        const row = await db.getFirstAsync(`
            SELECT association.syncBlocked
            FROM UserBonuses bonus
            JOIN UserBookies association ON association.id = bonus.userBookieId
            WHERE bonus.cloudId = ? AND bonus.userId = ?
        `, [operation.entityId, userId]);
        if (row?.syncBlocked) throw new Error(row.syncBlocked);
    }
    if (operation.entityType === 'transaction') {
        const row = await db.getFirstAsync(`
            SELECT association.syncBlocked
            FROM BalanceLedgerEntries entry
            JOIN UserBookies association ON association.id = entry.userBookieId
            WHERE entry.cloudId = ? AND entry.userId = ?
        `, [operation.entityId, userId]);
        if (row?.syncBlocked) throw new Error(row.syncBlocked);
    }
};

const coalesceUnattemptedPreferenceSnapshots = async (db, userId) => {
    await db.withTransactionAsync(async () => {
        await db.runAsync(`
            UPDATE sync_outbox AS older
            SET status = 'acked',
                acknowledgedAt = ?,
                lastError = 'Coalesced: superseded by a newer unattempted full preference snapshot.',
                nextAttemptAt = NULL
            WHERE older.ownerUserId = ?
              AND older.entityType = 'preferences'
              AND older.status = 'pending'
              AND older.attempts = 0
              AND EXISTS (
                SELECT 1 FROM sync_outbox AS newer
                WHERE newer.ownerUserId = older.ownerUserId
                  AND newer.entityType = older.entityType
                  AND newer.entityId = older.entityId
                  AND newer.status = 'pending'
                  AND newer.attempts = 0
                  AND newer.sequence > older.sequence
              )
              AND NOT EXISTS (
                SELECT 1 FROM sync_outbox AS attempted
                WHERE attempted.ownerUserId = older.ownerUserId
                  AND attempted.entityType = older.entityType
                  AND attempted.entityId = older.entityId
                  AND attempted.sequence < older.sequence
                  AND attempted.status IN ('failed', 'in_flight')
              )
        `, [new Date().toISOString(), userId]);
    });
};

const openConflictWarnings = async (db, userId) => {
    const rows = await db.getAllAsync(`
        SELECT conflictType, COUNT(*) AS count
        FROM phase5_sync_conflicts
        WHERE userId = ? AND resolvedAt IS NULL
        GROUP BY conflictType
        ORDER BY conflictType
    `, [userId]);
    return rows.map((row) => `${row.count} unresolved Phase 5 ${row.conflictType} conflict(s).`);
};

/**
 * Pushes Phase 5 account entities independently from the Phase 4 bet aggregate.
 * The server mutation is one operation per call, so each receipt and snapshot
 * commits atomically and an ambiguous response replays with the same operation ID.
 */
const pushAccountData = async (db, client, userId, cloudUserId, deleteAssociations) => {
    if (!db || !Number.isSafeInteger(userId) || userId < 1
        || typeof cloudUserId !== 'string' || !cloudUserId) {
        throw new Error('A local user ID and authenticated cloud user ID are required.');
    }
    if (typeof client?.rpc !== 'function') {
        throw new Error('An authenticated RPC client is required for account-data sync.');
    }
    await localAccountMatches(db, userId, cloudUserId);
    await verifySession(client, cloudUserId);
    await coalesceUnattemptedPreferenceSnapshots(db, userId);

    const result = {
        claimed: 0,
        acknowledged: 0,
        failed: 0,
        blocked: [],
        warnings: await openConflictWarnings(db, userId),
    };

    const pushType = async (entityType, actions = null) => {
        for (let count = 0; count < MAX_OPERATIONS_PER_PASS; count += 1) {
            const claimed = await claimPendingSyncOperations(
                db, userId, 1, new Date(), [entityType], actions
            );
            if (claimed.length === 0) return true;
            const operation = claimed[0];
            result.claimed += 1;
            try {
                if (deleteAssociations && await hasPendingBeforeAssociationDelete(db, userId)) {
                    throw new Error('Pending account or history writes must be acknowledged before deleting a sportsbook association.');
                }
                await rejectBlockedAssociation(db, userId, operation);
                await localAccountMatches(db, userId, cloudUserId);
                await verifySession(client, cloudUserId);
                const payload = serialize(operation, cloudUserId);
                const entityId = cloudEntityId(operation, cloudUserId);
                const { data, error } = await client.rpc('bs_apply_phase5_change', {
                    p_operation_id: operation.id,
                    p_entity_type: operation.entityType,
                    p_entity_id: entityId,
                    p_action: operation.action,
                    p_expected_revision: operation.expectedRevision,
                    p_payload: payload,
                });
                if (error) throw asError(error);
                if (!data
                    || data.operation_id !== operation.id
                    || data.entity_type !== operation.entityType
                    || data.entity_id !== entityId
                    || !Number.isSafeInteger(Number(data.revision))
                    || Number(data.revision) < 1) {
                    throw new Error('Account-data RPC returned an invalid acknowledgement.');
                }
                await localAccountMatches(db, userId, cloudUserId);
                await verifySession(client, cloudUserId);
                await acknowledgeSyncOperation(db, userId, operation.id, Number(data.revision));
                result.acknowledged += 1;
            } catch (error) {
                const failure = asError(error);
                await markSyncOperationFailed(db, userId, operation.id, failure);
                result.failed += 1;
                result.blocked.push({
                    operationId: operation.id,
                    entityType: operation.entityType,
                    reason: failure.message,
                });
                return false;
            }
        }
        return true;
    };

    // Associations are created/updated before ledgers. Deletes are a separate
    // stage, after Phase 4 history has been successfully pushed.
    const hasUnacknowledged = async (type, action = null) => !!(await db.getFirstAsync(`
        SELECT 1 AS pending FROM sync_outbox
        WHERE ownerUserId = ? AND entityType = ? AND status != 'acked'
          AND (? IS NULL OR action = ?)
        LIMIT 1
    `, [userId, type, action, action]));
    const pendingDependency = (entityType) => {
        result.blocked.push({ entityType, reason: 'Dependent account-data operations are not yet acknowledged.' });
        return result;
    };
    if (deleteAssociations) {
        if (await hasPendingBeforeAssociationDelete(db, userId)) return pendingDependency('history');
        await pushType('user_bookie', ['delete']);
        if (!result.failed && await hasUnacknowledged('user_bookie', 'delete')) {
            return pendingDependency('user_bookie');
        }
        return result;
    }
    const dependenciesReady = await pushType('user_bookie', ['upsert']);
    if (!dependenciesReady) return result;
    if (await hasUnacknowledged('user_bookie', 'upsert')) return pendingDependency('user_bookie');
    const bonusesReady = await pushType('user_bonus');
    if (!bonusesReady) return result;
    if (await hasUnacknowledged('user_bonus')) return pendingDependency('user_bonus');
    const ledgersReady = await pushType('transaction');
    if (!ledgersReady) return result;
    if (await hasUnacknowledged('transaction')) return pendingDependency('transaction');
    await pushType('preferences');
    return result;
};

const hasPendingBeforeAssociationDelete = async (db, userId) => !!(await db.getFirstAsync(`
    SELECT 1 AS pending FROM sync_outbox
    WHERE ownerUserId = ? AND status != 'acked'
      AND (entityType IN ('bet_slip', 'participant_bet', 'bet_leg', 'transaction', 'user_bonus', 'preferences')
           OR (entityType = 'user_bookie' AND action != 'delete'))
    LIMIT 1
`, [userId]));

export const pushPhase5Data = (db, client, userId, cloudUserId) =>
    pushAccountData(db, client, userId, cloudUserId, false);

export const pushPhase5AssociationDeletes = (db, client, userId, cloudUserId) =>
    pushAccountData(db, client, userId, cloudUserId, true);
