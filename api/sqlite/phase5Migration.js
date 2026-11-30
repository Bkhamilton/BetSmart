const PHASE5_SCHEMA_VERSION = 9;

const uuidSql = `lower(
    hex(randomblob(4)) || '-' ||
    hex(randomblob(2)) || '-4' ||
    substr(hex(randomblob(2)), 2) || '-' ||
    substr('89ab', abs(random()) % 4 + 1, 1) ||
    substr(hex(randomblob(2)), 2) || '-' ||
    hex(randomblob(6))
)`;

const enqueuePreferenceSnapshot = (userId) => `
    INSERT INTO sync_outbox
        (id, ownerUserId, entityType, entityId, action, payloadJson, expectedRevision, createdAt)
    SELECT ${uuidSql}, ${userId}, 'preferences', CAST(${userId} AS TEXT), 'upsert',
        json_object(
            'settings', json(COALESCE((
                SELECT json_group_array(json_object('key', setting.preferenceName, 'value', setting.preferenceValue))
                FROM (
                    SELECT preferenceName, preferenceValue
                    FROM Preferences
                    WHERE userId = ${userId}
                    ORDER BY preferenceName, preferenceValue
                ) AS setting
            ), '[]')),
            'localUserId', ${userId}
        ),
        COALESCE((SELECT cloudRevision FROM PreferenceSyncState WHERE userId = ${userId}), 0),
        strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
    WHERE NOT EXISTS (SELECT 1 FROM sync_pull_context WHERE userId = ${userId});
`;

const createPhase5Triggers = async (db) => {
    await db.execAsync(`
        CREATE TRIGGER IF NOT EXISTS phase5_UserBookies_owner_immutable
        BEFORE UPDATE OF userId ON UserBookies
        WHEN NEW.userId IS NOT OLD.userId
        BEGIN
            SELECT RAISE(ABORT, 'Sportsbook association owner cannot be changed.');
        END;

        CREATE TRIGGER IF NOT EXISTS phase5_UserBookies_insert
        AFTER INSERT ON UserBookies
        BEGIN
            UPDATE UserBookies SET cloudId = ${uuidSql}
            WHERE id = NEW.id AND (cloudId IS NULL OR cloudId = '');
            INSERT INTO sync_outbox
                (id, ownerUserId, entityType, entityId, action, payloadJson, expectedRevision, createdAt)
            SELECT ${uuidSql}, NEW.userId, 'user_bookie', cloudId, 'upsert',
                json_object(
                    'cloudId', cloudId, 'bookieKey', bookieKey,
                    'bookieNameSnapshot', bookieNameSnapshot,
                    'referenceBookieId', bookieId
                ), cloudRevision, strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
            FROM UserBookies WHERE id = NEW.id
              AND syncBlocked IS NULL
              AND NOT EXISTS (SELECT 1 FROM sync_pull_context WHERE userId = NEW.userId);
        END;

        CREATE TRIGGER IF NOT EXISTS phase5_UserBookies_update
        AFTER UPDATE OF bookieKey, bookieNameSnapshot, bookieId, deletedAt, syncBlocked ON UserBookies
        BEGIN
            INSERT INTO sync_outbox
                (id, ownerUserId, entityType, entityId, action, payloadJson, expectedRevision, createdAt)
            SELECT ${uuidSql}, NEW.userId, 'user_bookie', NEW.cloudId,
                CASE WHEN NEW.deletedAt IS NULL THEN 'upsert' ELSE 'delete' END,
                json_object(
                    'cloudId', NEW.cloudId, 'bookieKey', NEW.bookieKey,
                    'bookieNameSnapshot', NEW.bookieNameSnapshot,
                    'referenceBookieId', NEW.bookieId
                ), NEW.cloudRevision, strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
            WHERE NEW.syncBlocked IS NULL
              AND NOT EXISTS (SELECT 1 FROM sync_pull_context WHERE userId = NEW.userId);
        END;

        CREATE TRIGGER IF NOT EXISTS phase5_UserBookies_delete
        AFTER DELETE ON UserBookies
        BEGIN
            INSERT INTO sync_outbox
                (id, ownerUserId, entityType, entityId, action, payloadJson, expectedRevision, createdAt)
            SELECT ${uuidSql}, OLD.userId, 'user_bookie', OLD.cloudId, 'delete',
                json_object('cloudId', OLD.cloudId), OLD.cloudRevision,
                strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
            WHERE OLD.cloudId IS NOT NULL
              AND OLD.syncBlocked IS NULL
              AND NOT EXISTS (SELECT 1 FROM sync_pull_context WHERE userId = OLD.userId);
        END;

        CREATE TRIGGER IF NOT EXISTS phase5_Ledger_owner_immutable
        BEFORE UPDATE OF userId, userBookieId, cloudId, entryType, kind, amount,
            balanceDelta, currencyCode, occurredAt, description, idempotencyKey,
            sourceType, sourceId, legacyCurrencyCode, legacyInitialBalance,
            legacyFinalBalance ON BalanceLedgerEntries
        WHEN (OLD.cloudId IS NOT NULL OR OLD.idempotencyKey IS NOT NULL)
          AND (
            NEW.userId IS NOT OLD.userId
            OR NEW.userBookieId IS NOT OLD.userBookieId
            OR (OLD.cloudId IS NOT NULL AND NEW.cloudId IS NOT OLD.cloudId)
            OR NEW.entryType IS NOT OLD.entryType
            OR NEW.kind IS NOT OLD.kind
            OR NEW.amount IS NOT OLD.amount
            OR NEW.balanceDelta IS NOT OLD.balanceDelta
            OR NEW.currencyCode IS NOT OLD.currencyCode
            OR NEW.occurredAt IS NOT OLD.occurredAt
            OR NEW.description IS NOT OLD.description
            OR (OLD.idempotencyKey IS NOT NULL AND NEW.idempotencyKey IS NOT OLD.idempotencyKey)
            OR NEW.sourceType IS NOT OLD.sourceType
            OR NEW.sourceId IS NOT OLD.sourceId
            OR NEW.legacyCurrencyCode IS NOT OLD.legacyCurrencyCode
            OR NEW.legacyInitialBalance IS NOT OLD.legacyInitialBalance
            OR NEW.legacyFinalBalance IS NOT OLD.legacyFinalBalance
          )
        BEGIN
            SELECT RAISE(ABORT, 'Balance ledger entries are immutable.');
        END;

        CREATE TRIGGER IF NOT EXISTS phase5_Ledger_insert
        AFTER INSERT ON BalanceLedgerEntries
        BEGIN
            UPDATE BalanceLedgerEntries
            SET cloudId = COALESCE(NULLIF(cloudId, ''), ${uuidSql}),
                idempotencyKey = COALESCE(NULLIF(idempotencyKey, ''), ${uuidSql})
            WHERE id = NEW.id AND (cloudId IS NULL OR cloudId = '' OR idempotencyKey IS NULL OR idempotencyKey = '');
            INSERT INTO sync_outbox
                (id, ownerUserId, entityType, entityId, action, payloadJson, expectedRevision, createdAt)
            SELECT ${uuidSql}, entry.userId, 'transaction', entry.cloudId, 'upsert',
                json_object(
                    'cloudId', entry.cloudId, 'userBookieCloudId',
                        (SELECT association.cloudId FROM UserBookies association
                         WHERE association.id = entry.userBookieId AND association.userId = entry.userId),
                    'entryType', entry.entryType, 'kind', entry.kind, 'amount', entry.amount,
                    'balanceDelta', entry.balanceDelta, 'currencyCode', entry.currencyCode,
                    'occurredAt', entry.occurredAt, 'description', entry.description,
                    'idempotencyKey', entry.idempotencyKey, 'sourceType', entry.sourceType,
                    'sourceId', entry.sourceId,
                    'legacyCurrencyCode', entry.legacyCurrencyCode,
                    'legacyInitialBalance', entry.legacyInitialBalance,
                    'legacyFinalBalance', entry.legacyFinalBalance
                ), entry.revision, strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
            FROM BalanceLedgerEntries entry
            WHERE entry.id = NEW.id
              AND NOT EXISTS (SELECT 1 FROM sync_pull_context WHERE userId = entry.userId);
            INSERT OR IGNORE INTO phase5_sync_conflicts
                (userId, entityType, entityId, conflictType, message, createdAt)
            SELECT NEW.userId, 'transaction', NEW.cloudId, 'currency_unspecified',
                'Ledger event currency is unspecified; it was not inferred.',
                strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
            WHERE NEW.currencyCode IS NULL;
        END;

        CREATE TRIGGER IF NOT EXISTS phase5_Ledger_delete
        AFTER DELETE ON BalanceLedgerEntries
        BEGIN
            INSERT INTO sync_outbox
                (id, ownerUserId, entityType, entityId, action, payloadJson, expectedRevision, createdAt)
            SELECT ${uuidSql}, OLD.userId, 'transaction', OLD.cloudId, 'delete',
                json_object('cloudId', OLD.cloudId), OLD.revision,
                strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
            WHERE OLD.cloudId IS NOT NULL
              AND NOT EXISTS (SELECT 1 FROM sync_pull_context WHERE userId = OLD.userId);
        END;

        CREATE TRIGGER IF NOT EXISTS phase5_Preferences_insert
        AFTER INSERT ON Preferences
        BEGIN
            INSERT OR IGNORE INTO PreferenceSyncState(userId, cloudRevision, updatedAt)
            VALUES (NEW.userId, 0, strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
            ${enqueuePreferenceSnapshot('NEW.userId')}
        END;
        CREATE TRIGGER IF NOT EXISTS phase5_Preferences_update
        AFTER UPDATE ON Preferences
        BEGIN
            INSERT OR IGNORE INTO PreferenceSyncState(userId, cloudRevision, updatedAt)
            VALUES (NEW.userId, 0, strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
            ${enqueuePreferenceSnapshot('NEW.userId')}
        END;
        CREATE TRIGGER IF NOT EXISTS phase5_Preferences_delete
        AFTER DELETE ON Preferences
        BEGIN
            INSERT OR IGNORE INTO PreferenceSyncState(userId, cloudRevision, updatedAt)
            VALUES (OLD.userId, 0, strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
            ${enqueuePreferenceSnapshot('OLD.userId')}
        END;
    `);
};

const upgradePhase5LedgerSchema = async (db) => {
    const columns = await db.getAllAsync('PRAGMA table_info(BalanceLedgerEntries)');
    const names = new Set(columns.map((column) => column.name));
    const required = [
        'id', 'userId', 'userBookieId', 'cloudId', 'entryType', 'kind', 'amount',
        'balanceDelta', 'currencyCode', 'occurredAt', 'description',
        'idempotencyKey', 'sourceType', 'sourceId', 'revision', 'deletedAt',
        'legacyInitialBalance', 'legacyFinalBalance',
    ];
    if (required.some((name) => !names.has(name))) {
        throw new Error('Local Phase 5 ledger schema is incomplete; no ledger rows were migrated.');
    }

    const originalCount = Number((await db.getFirstAsync(
        'SELECT COUNT(*) AS count FROM BalanceLedgerEntries'
    ))?.count ?? 0);
    const legacyCurrency = names.has('legacyCurrencyCode')
        ? 'legacyCurrencyCode'
        : 'NULL';
    await db.execAsync(`
        DROP TRIGGER IF EXISTS phase5_Ledger_owner_immutable;
        DROP TRIGGER IF EXISTS phase5_Ledger_insert;
        DROP TRIGGER IF EXISTS phase5_Ledger_delete;
        DROP VIEW IF EXISTS DerivedUserBookieBalances;
        CREATE TABLE BalanceLedgerEntries_phase9 (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            userId INTEGER NOT NULL REFERENCES Users(id),
            userBookieId INTEGER NOT NULL REFERENCES UserBookies(id),
            cloudId TEXT,
            entryType TEXT NOT NULL CHECK(entryType IN (
                'cash', 'opening_balance', 'adjustment', 'wager', 'settlement', 'refund'
            )),
            kind TEXT NOT NULL CHECK(kind IN ('deposit', 'withdrawal', 'adjustment')),
            amount TEXT NOT NULL,
            balanceDelta TEXT NOT NULL,
            currencyCode TEXT,
            occurredAt TEXT NOT NULL,
            description TEXT,
            idempotencyKey TEXT,
            sourceType TEXT,
            sourceId TEXT,
            revision INTEGER NOT NULL DEFAULT 0,
            deletedAt TEXT,
            legacyCurrencyCode TEXT,
            legacyInitialBalance TEXT,
            legacyFinalBalance TEXT,
            UNIQUE(userId, idempotencyKey)
        );
        INSERT INTO BalanceLedgerEntries_phase9 (
            id, userId, userBookieId, cloudId, entryType, kind, amount,
            balanceDelta, currencyCode, occurredAt, description, idempotencyKey,
            sourceType, sourceId, revision, deletedAt, legacyCurrencyCode,
            legacyInitialBalance, legacyFinalBalance
        )
        SELECT id, userId, userBookieId, cloudId, entryType, kind, amount,
            balanceDelta, currencyCode, occurredAt, description, idempotencyKey,
            sourceType, sourceId, revision, deletedAt, ${legacyCurrency},
            legacyInitialBalance, legacyFinalBalance
        FROM BalanceLedgerEntries;
    `);

    const migratedCount = Number((await db.getFirstAsync(
        'SELECT COUNT(*) AS count FROM BalanceLedgerEntries_phase9'
    ))?.count ?? 0);
    if (migratedCount !== originalCount) {
        throw new Error('Phase 5 ledger upgrade row-count verification failed; no migration was committed.');
    }
    await db.execAsync(`
        DROP TABLE BalanceLedgerEntries;
        ALTER TABLE BalanceLedgerEntries_phase9 RENAME TO BalanceLedgerEntries;
        CREATE UNIQUE INDEX idx_BalanceLedger_cloud_id
            ON BalanceLedgerEntries(cloudId) WHERE cloudId IS NOT NULL;
        CREATE INDEX idx_BalanceLedger_owner_time
            ON BalanceLedgerEntries(userId, userBookieId, occurredAt, cloudId);
    `);
    const foreignKeyErrors = await db.getAllAsync('PRAGMA foreign_key_check(BalanceLedgerEntries)');
    if (foreignKeyErrors.length) {
        throw new Error('Phase 5 ledger upgrade foreign-key verification failed; no migration was committed.');
    }
    await createPhase5Triggers(db);
    await db.execAsync(`
        CREATE VIEW DerivedUserBookieBalances AS
        SELECT userId, userBookieId, currencyCode,
               SUM(CAST(balanceDelta AS REAL)) AS balance
        FROM BalanceLedgerEntries
        WHERE deletedAt IS NULL
        GROUP BY userId, userBookieId, currencyCode;
        PRAGMA user_version = ${PHASE5_SCHEMA_VERSION};
    `);
};

export const migratePhase5Schema = async (db) => {
    const versionRow = await db.getFirstAsync('PRAGMA user_version');
    const version = Number(versionRow?.user_version ?? 0);
    if (version > 10) {
        throw new Error(`Local database schema version ${version} is newer than supported version 10.`);
    }
    if (version >= PHASE5_SCHEMA_VERSION) return;

    await db.withTransactionAsync(async () => {
        if (version === 8) {
            await upgradePhase5LedgerSchema(db);
            return;
        }
        await db.execAsync(`
            CREATE TABLE IF NOT EXISTS UserBookies (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                userId INTEGER NOT NULL REFERENCES Users(id),
                bookieId INTEGER REFERENCES Bookies(id),
                bookieKey TEXT NOT NULL,
                bookieNameSnapshot TEXT NOT NULL,
                cloudId TEXT,
                cloudRevision INTEGER NOT NULL DEFAULT 0,
                deletedAt TEXT,
                syncBlocked TEXT,
                UNIQUE(userId, bookieId)
            );
            CREATE UNIQUE INDEX IF NOT EXISTS idx_UserBookies_cloud_id
                ON UserBookies(cloudId) WHERE cloudId IS NOT NULL;
            CREATE INDEX IF NOT EXISTS idx_UserBookies_owner_key
                ON UserBookies(userId, bookieKey);

            CREATE TABLE IF NOT EXISTS BalanceLedgerEntries (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                userId INTEGER NOT NULL REFERENCES Users(id),
                userBookieId INTEGER NOT NULL REFERENCES UserBookies(id),
                cloudId TEXT,
                entryType TEXT NOT NULL CHECK(entryType IN (
                    'cash', 'opening_balance', 'adjustment', 'wager', 'settlement', 'refund'
                )),
                kind TEXT NOT NULL CHECK(kind IN ('deposit', 'withdrawal', 'adjustment')),
                amount TEXT NOT NULL,
                balanceDelta TEXT NOT NULL,
                currencyCode TEXT,
                occurredAt TEXT NOT NULL,
                description TEXT,
                idempotencyKey TEXT,
                sourceType TEXT,
                sourceId TEXT,
                revision INTEGER NOT NULL DEFAULT 0,
                deletedAt TEXT,
                legacyCurrencyCode TEXT,
                legacyInitialBalance TEXT,
                legacyFinalBalance TEXT,
                UNIQUE(userId, idempotencyKey)
            );
            CREATE UNIQUE INDEX IF NOT EXISTS idx_BalanceLedger_cloud_id
                ON BalanceLedgerEntries(cloudId) WHERE cloudId IS NOT NULL;
            CREATE INDEX IF NOT EXISTS idx_BalanceLedger_owner_time
                ON BalanceLedgerEntries(userId, userBookieId, occurredAt, cloudId);

            CREATE TABLE IF NOT EXISTS PreferenceSyncState (
                userId INTEGER PRIMARY KEY REFERENCES Users(id),
                cloudRevision INTEGER NOT NULL DEFAULT 0,
                updatedAt TEXT NOT NULL
            );
            CREATE TABLE IF NOT EXISTS phase5_sync_conflicts (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                userId INTEGER NOT NULL REFERENCES Users(id),
                entityType TEXT NOT NULL,
                entityId TEXT NOT NULL,
                conflictType TEXT NOT NULL,
                message TEXT NOT NULL,
                createdAt TEXT NOT NULL,
                resolvedAt TEXT,
                UNIQUE(userId, entityType, entityId, conflictType)
            );
        `);

        // Generate a portable, explicit key from the catalog label; collisions
        // are retained locally and blocked from upload rather than guessed.
        await db.execAsync(`
            INSERT OR IGNORE INTO UserBookies
                (userId, bookieId, bookieKey, bookieNameSnapshot, cloudId)
            SELECT source.userId, source.bookieId,
                'name:' || lower(trim(COALESCE(bookie.name, 'unknown'))),
                COALESCE(bookie.name, 'Unknown sportsbook'), ${uuidSql}
            FROM (
                SELECT userId, bookieId FROM Balance
                UNION
                SELECT userId, bookieId FROM Transactions
            ) AS source
            LEFT JOIN Bookies AS bookie ON bookie.id = source.bookieId;

            UPDATE UserBookies
            SET syncBlocked = 'No portable sportsbook catalog mapping is available.'
            WHERE bookieKey = 'name:unknown';

            UPDATE UserBookies
            SET syncBlocked = 'Multiple local sportsbook records share this portable key.'
            WHERE EXISTS (
                SELECT 1 FROM UserBookies AS other
                WHERE other.userId = UserBookies.userId
                  AND other.bookieKey = UserBookies.bookieKey
                  AND other.id != UserBookies.id
            );

            INSERT OR IGNORE INTO phase5_sync_conflicts
                (userId, entityType, entityId, conflictType, message, createdAt)
            SELECT userId, 'user_bookie', CAST(id AS TEXT), 'ambiguous_bookie_key',
                syncBlocked, strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
            FROM UserBookies WHERE syncBlocked IS NOT NULL;

            INSERT OR IGNORE INTO phase5_sync_conflicts
                (userId, entityType, entityId, conflictType, message, createdAt)
            SELECT association.userId, 'user_bookie', CAST(association.id AS TEXT),
                'duplicate_balance_snapshot',
                'Multiple legacy Balance snapshots exist for this user and sportsbook; no opening balance was selected.',
                strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
            FROM UserBookies association
            JOIN Balance balance ON balance.userID = association.userId
                                AND balance.bookieId = association.bookieId
            GROUP BY association.id
            HAVING COUNT(*) > 1;

            UPDATE UserBookies
            SET syncBlocked = 'Multiple legacy Balance snapshots exist for this association.'
            WHERE EXISTS (
                SELECT 1 FROM Balance balance
                WHERE balance.userID = UserBookies.userId
                  AND balance.bookieId = UserBookies.bookieId
                GROUP BY balance.userID, balance.bookieId
                HAVING COUNT(*) > 1
            );
        `);

        // Each old cash row receives a durable cloud identity exactly once.
        // Currency remains NULL: legacy SQLite has no currency field.
        await db.execAsync(`
            INSERT OR IGNORE INTO BalanceLedgerEntries
                (userId, userBookieId, cloudId, entryType, kind, amount, balanceDelta,
                 currencyCode, occurredAt, description, idempotencyKey, sourceType,
                 sourceId, legacyCurrencyCode, legacyInitialBalance, legacyFinalBalance)
            SELECT legacy_tx.userId, association.id, ${uuidSql}, 'cash',
                CASE legacy_tx.transactionType WHEN 'Deposit' THEN 'deposit' ELSE 'withdrawal' END,
                printf('%!.17g', abs(legacy_tx.amount)),
                printf('%!.17g', CASE legacy_tx.transactionType
                    WHEN 'Deposit' THEN abs(legacy_tx.amount)
                    ELSE -abs(legacy_tx.amount) END),
                NULL, legacy_tx.timestamp, legacy_tx.description, ${uuidSql},
                'legacy_transaction', CAST(legacy_tx.id AS TEXT),
                NULL,
                printf('%!.17g', legacy_tx.initialBalance),
                printf('%!.17g', legacy_tx.finalBalance)
            FROM Transactions legacy_tx
            JOIN UserBookies association
              ON association.userId = legacy_tx.userId
             AND association.bookieId = legacy_tx.bookieId
            WHERE NOT EXISTS (
                SELECT 1 FROM BalanceLedgerEntries existing
                WHERE existing.userId = legacy_tx.userId
                  AND existing.sourceType = 'legacy_transaction'
                  AND existing.sourceId = CAST(legacy_tx.id AS TEXT)
            );

            INSERT OR IGNORE INTO phase5_sync_conflicts
                (userId, entityType, entityId, conflictType, message, createdAt)
            SELECT userId, 'transaction', cloudId, 'currency_unspecified',
                'Legacy transaction currency is unknown; no currency was inferred.',
                strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
            FROM BalanceLedgerEntries
            WHERE sourceType = 'legacy_transaction' AND currencyCode IS NULL;

            INSERT OR IGNORE INTO BalanceLedgerEntries
                (userId, userBookieId, cloudId, entryType, kind, amount, balanceDelta,
                 currencyCode, occurredAt, description, idempotencyKey, sourceType,
                 sourceId, legacyCurrencyCode)
            SELECT association.userId, association.id, ${uuidSql}, 'opening_balance',
                'adjustment',
                printf('%!.17g', abs(
                    balance.balance - COALESCE((
                        SELECT SUM(CAST(entry.balanceDelta AS REAL))
                        FROM BalanceLedgerEntries entry
                        WHERE entry.userBookieId = association.id
                    ), 0)
                )),
                printf('%!.17g',
                    balance.balance - COALESCE((
                        SELECT SUM(CAST(entry.balanceDelta AS REAL))
                        FROM BalanceLedgerEntries entry
                        WHERE entry.userBookieId = association.id
                    ), 0)
                ),
                NULL, strftime('%Y-%m-%dT%H:%M:%fZ', 'now'),
                'Opening balance imported from legacy Balance snapshot',
                ${uuidSql}, 'legacy_balance_snapshot', CAST(balance.rowid AS TEXT), NULL
            FROM UserBookies association
            JOIN Balance balance
              ON balance.userID = association.userId
             AND balance.bookieId = association.bookieId
            WHERE (SELECT COUNT(*) FROM Balance duplicate
                   WHERE duplicate.userID = association.userId
                     AND duplicate.bookieId = association.bookieId) = 1
              AND association.syncBlocked IS NULL;

            INSERT OR IGNORE INTO phase5_sync_conflicts
                (userId, entityType, entityId, conflictType, message, createdAt)
            SELECT userId, 'transaction', cloudId, 'currency_unspecified',
                'Legacy opening balance currency is unknown; no currency was inferred.',
                strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
            FROM BalanceLedgerEntries
            WHERE entryType = 'opening_balance' AND currencyCode IS NULL;

            INSERT OR IGNORE INTO PreferenceSyncState(userId, cloudRevision, updatedAt)
            SELECT DISTINCT userId, 0, strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
            FROM Preferences;
        `);

        await createPhase5Triggers(db);
        await db.execAsync(`
            INSERT INTO sync_outbox
                (id, ownerUserId, entityType, entityId, action, payloadJson, expectedRevision, createdAt)
            SELECT ${uuidSql}, association.userId, 'user_bookie', association.cloudId, 'upsert',
                json_object(
                    'cloudId', association.cloudId, 'bookieKey', association.bookieKey,
                    'bookieNameSnapshot', association.bookieNameSnapshot,
                    'referenceBookieId', association.bookieId
                ), association.cloudRevision, strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
            FROM UserBookies association
            WHERE association.syncBlocked IS NULL;

            INSERT INTO sync_outbox
                (id, ownerUserId, entityType, entityId, action, payloadJson, expectedRevision, createdAt)
            SELECT ${uuidSql}, entry.userId, 'transaction', entry.cloudId, 'upsert',
                json_object(
                    'cloudId', entry.cloudId, 'userBookieCloudId', association.cloudId,
                    'entryType', entry.entryType, 'kind', entry.kind, 'amount', entry.amount,
                    'balanceDelta', entry.balanceDelta, 'currencyCode', entry.currencyCode,
                    'occurredAt', entry.occurredAt, 'description', entry.description,
                    'idempotencyKey', entry.idempotencyKey, 'sourceType', entry.sourceType,
                    'sourceId', entry.sourceId,
                    'legacyCurrencyCode', entry.legacyCurrencyCode,
                    'legacyInitialBalance', entry.legacyInitialBalance,
                    'legacyFinalBalance', entry.legacyFinalBalance
                ), entry.revision, strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
            FROM BalanceLedgerEntries entry
            JOIN UserBookies association ON association.id = entry.userBookieId
            WHERE association.syncBlocked IS NULL;

            INSERT INTO sync_outbox
                (id, ownerUserId, entityType, entityId, action, payloadJson, expectedRevision, createdAt)
            SELECT ${uuidSql}, preference.userId, 'preferences', CAST(preference.userId AS TEXT),
                'upsert',
                json_object(
                    'localUserId', preference.userId,
                    'settings', json(COALESCE((
                        SELECT json_group_array(json_object('key', setting.preferenceName, 'value', setting.preferenceValue))
                        FROM (
                            SELECT preferenceName, preferenceValue
                            FROM Preferences
                            WHERE userId = preference.userId
                            ORDER BY preferenceName, preferenceValue
                        ) AS setting
                    ), '[]'))
                ), preference.cloudRevision, strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
            FROM PreferenceSyncState preference;
        `);
        await db.execAsync(`
            CREATE VIEW IF NOT EXISTS DerivedUserBookieBalances AS
            SELECT userId, userBookieId, currencyCode,
                   SUM(CAST(balanceDelta AS REAL)) AS balance
            FROM BalanceLedgerEntries
            WHERE deletedAt IS NULL
            GROUP BY userId, userBookieId, currencyCode;
        `);
        await db.execAsync(`PRAGMA user_version = ${PHASE5_SCHEMA_VERSION}`);
    });
};
