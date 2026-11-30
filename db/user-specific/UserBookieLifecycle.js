import { refreshUserBookieBalanceProjection } from './BalanceLedger.js';

// The caller must wrap this operation in the same transaction as the Balance
// change. Ledger entries and history remain intact.
export const removeUserBookieBalance = async (db, userId, bookieId) => {
    const associations = await db.getAllAsync(
        'SELECT id, deletedAt, syncBlocked FROM UserBookies WHERE userId = ? AND bookieId = ?',
        [userId, bookieId]
    );
    if (associations.length !== 1 || associations[0].deletedAt || associations[0].syncBlocked) {
        throw new Error('The sportsbook association needs reconciliation before it can be removed.');
    }
    const projections = await db.getAllAsync(
        'SELECT rowid FROM Balance WHERE userID = ? AND bookieId = ?',
        [userId, bookieId]
    );
    if (projections.length !== 1) {
        throw new Error('The sportsbook balance needs reconciliation before it can be removed.');
    }
    const result = await db.runAsync(
        'UPDATE UserBookies SET deletedAt = ? WHERE id = ? AND userId = ? AND deletedAt IS NULL',
        [new Date().toISOString(), associations[0].id, userId]
    );
    if (result.changes !== 1) throw new Error('The sportsbook association changed before it could be removed.');
    await db.runAsync('DELETE FROM Balance WHERE rowid = ? AND userID = ?', [projections[0].rowid, userId]);
};

// Explicitly re-use the deleted association identity. The guarded RPC must
// accept the tombstone revision before the restore can be acknowledged.
export const reactivateUserBookieBalance = async (db, userId, bookieId) => {
    const association = await db.getFirstAsync(
        'SELECT * FROM UserBookies WHERE userId = ? AND bookieId = ?',
        [userId, bookieId]
    );
    if (!association?.deletedAt || !association.cloudId || association.syncBlocked
        || !Number.isSafeInteger(Number(association.cloudRevision)) || Number(association.cloudRevision) < 1) {
        throw new Error('REACTIVATION_RECONCILIATION_REQUIRED');
    }
    const pending = await db.getFirstAsync(`
        SELECT 1 AS pending FROM sync_outbox
        WHERE ownerUserId = ? AND entityType = 'user_bookie'
          AND entityId = ? AND status != 'acked' LIMIT 1
    `, [userId, association.cloudId]);
    if (pending) throw new Error('REACTIVATION_WAIT_FOR_SYNC');
    const projections = await db.getAllAsync(
        'SELECT rowid FROM Balance WHERE userID = ? AND bookieId = ?', [userId, bookieId]
    );
    if (projections.length) throw new Error('REACTIVATION_RECONCILIATION_REQUIRED');
    const history = await db.getFirstAsync(
        'SELECT 1 AS present FROM BalanceLedgerEntries WHERE userId = ? AND userBookieId = ? LIMIT 1',
        [userId, association.id]
    );
    if (!history) throw new Error('REACTIVATION_RECONCILIATION_REQUIRED');
    await db.runAsync('INSERT INTO sync_pull_context(userId) VALUES (?)', [userId]);
    const changed = await db.runAsync(
        'UPDATE UserBookies SET deletedAt = NULL WHERE id = ? AND userId = ? AND deletedAt IS NOT NULL AND cloudRevision = ?',
        [association.id, userId, association.cloudRevision]
    );
    if (changed.changes !== 1) throw new Error('REACTIVATION_RECONCILIATION_REQUIRED');
    await db.runAsync('DELETE FROM sync_pull_context WHERE userId = ?', [userId]);
    await db.runAsync(`
        INSERT INTO sync_outbox
            (id, ownerUserId, entityType, entityId, action, payloadJson, expectedRevision, createdAt)
        VALUES (${uuidSql}, ?, 'user_bookie', ?, 'upsert',
            json_object('cloudId', ?, 'bookieKey', ?, 'bookieNameSnapshot', ?,
                        'referenceBookieId', ?, 'reactivate', json('true')),
            ?, strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
    `, [userId, association.cloudId, association.cloudId, association.bookieKey,
        association.bookieNameSnapshot, bookieId, association.cloudRevision]);
    await refreshUserBookieBalanceProjection(db, {
        userId, userBookieId: association.id, createIfMissing: true,
    });
};

const uuidSql = `lower(hex(randomblob(4)) || '-' || hex(randomblob(2)) || '-4' ||
    substr(hex(randomblob(2)), 2) || '-' || substr('89ab', abs(random()) % 4 + 1, 1) ||
    substr(hex(randomblob(2)), 2) || '-' || hex(randomblob(6)))`;
