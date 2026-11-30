// Bonuses are informational and never enter BalanceLedgerEntries.
const uuidSql = `lower(
    hex(randomblob(4)) || '-' || hex(randomblob(2)) || '-4' ||
    substr(hex(randomblob(2)), 2) || '-' ||
    substr('89ab', abs(random()) % 4 + 1, 1) ||
    substr(hex(randomblob(2)), 2) || '-' || hex(randomblob(6))
)`;

const payload = (row) => `json_object(
    'userBookieCloudId', (SELECT cloudId FROM UserBookies
        WHERE id = ${row}.userBookieId AND userId = ${row}.userId),
    'bonusType', ${row}.bonusType, 'bonusAmount', ${row}.bonusAmount,
    'timestamp', ${row}.timestamp, 'description', ${row}.description
)`;

export const migrateBonusSchema = async (db) => {
    const version = Number((await db.getFirstAsync('PRAGMA user_version'))?.user_version ?? 0);
    if (version > 10) throw new Error(`Unsupported local schema version ${version}.`);
    if (version === 10) return;
    if (version !== 9) throw new Error(`Bonus migration requires local schema version 9, found ${version}.`);

    await db.withTransactionAsync(async () => {
        await db.execAsync(`
            CREATE TABLE UserBonuses (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                userId INTEGER NOT NULL REFERENCES Users(id),
                userBookieId INTEGER NOT NULL REFERENCES UserBookies(id),
                cloudId TEXT UNIQUE,
                cloudRevision INTEGER NOT NULL DEFAULT 0,
                deletedAt TEXT,
                bonusType TEXT NOT NULL,
                bonusAmount TEXT NOT NULL,
                timestamp TEXT NOT NULL,
                description TEXT,
                legacyBonusId INTEGER,
                UNIQUE(userId, legacyBonusId)
            );
            CREATE INDEX idx_UserBonuses_owner_bookie ON UserBonuses(userId, userBookieId);

            -- A bonus-only sportsbook can be mapped if its catalog name and
            -- account key are unambiguous. Never manufacture a missing catalog ID.
            INSERT INTO UserBookies(userId, bookieId, bookieKey, bookieNameSnapshot)
            SELECT DISTINCT bonus.userId, bookie.id, 'name:' || lower(trim(bookie.name)), bookie.name
            FROM Bonuses bonus
            JOIN Bookies bookie ON bookie.id = bonus.bookieId
            WHERE trim(bookie.name) <> ''
              AND (SELECT COUNT(*) FROM Bookies other
                   WHERE lower(trim(other.name)) = lower(trim(bookie.name))) = 1
              AND NOT EXISTS (SELECT 1 FROM UserBookies association
                  WHERE association.userId = bonus.userId
                    AND (association.bookieId = bonus.bookieId
                      OR association.bookieKey = 'name:' || lower(trim(bookie.name))));

            -- Keep the original REAL column and row untouched. This string
            -- records the available SQLite value, not the lost original input.
            INSERT INTO UserBonuses
                (userId, userBookieId, cloudId, bonusType, bonusAmount,
                 timestamp, description, legacyBonusId)
            SELECT bonus.userId, association.id, ${uuidSql}, bonus.bonusType,
                   printf('%!.17g', bonus.bonusAmount), bonus.timestamp,
                   bonus.description, bonus.id
            FROM Bonuses bonus
            JOIN UserBookies association ON association.userId = bonus.userId
                                      AND association.bookieId = bonus.bookieId
            WHERE association.deletedAt IS NULL AND association.syncBlocked IS NULL;

            INSERT OR IGNORE INTO phase5_sync_conflicts
                (userId, entityType, entityId, conflictType, message, createdAt)
            SELECT bonus.userId, 'user_bonus', CAST(bonus.id AS TEXT), 'legacy_bonus_mapping',
                'Legacy bonus has no unambiguous active sportsbook association; the original row was retained.',
                strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
            FROM Bonuses bonus
            WHERE NOT EXISTS (SELECT 1 FROM UserBonuses mapped
                              WHERE mapped.userId = bonus.userId AND mapped.legacyBonusId = bonus.id);

            CREATE TRIGGER user_bonus_owner_insert
            BEFORE INSERT ON UserBonuses
            WHEN NOT EXISTS (SELECT 1 FROM UserBookies association
                             WHERE association.id = NEW.userBookieId
                               AND association.userId = NEW.userId)
            BEGIN SELECT RAISE(ABORT, 'Bonus sportsbook association owner mismatch.'); END;
            CREATE TRIGGER user_bonus_owner_update
            BEFORE UPDATE OF userId, userBookieId, cloudId ON UserBonuses
            WHEN NEW.userId IS NOT OLD.userId
              OR (OLD.cloudId IS NOT NULL AND NEW.cloudId IS NOT OLD.cloudId)
              OR NOT EXISTS (SELECT 1 FROM UserBookies association
                             WHERE association.id = NEW.userBookieId
                               AND association.userId = NEW.userId)
            BEGIN SELECT RAISE(ABORT, 'Bonus owner or identity mismatch.'); END;
            CREATE TRIGGER user_bonus_insert
            AFTER INSERT ON UserBonuses
            BEGIN
                UPDATE UserBonuses SET cloudId = ${uuidSql}
                WHERE id = NEW.id AND cloudId IS NULL;
                INSERT INTO sync_outbox
                    (id, ownerUserId, entityType, entityId, action, payloadJson, expectedRevision, createdAt)
                SELECT ${uuidSql}, bonus.userId, 'user_bonus', bonus.cloudId, 'upsert',
                    ${payload('bonus')}, bonus.cloudRevision, strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
                FROM UserBonuses bonus
                WHERE bonus.id = NEW.id
                  AND NOT EXISTS (SELECT 1 FROM sync_pull_context WHERE userId = bonus.userId);
            END;
            CREATE TRIGGER user_bonus_update
            AFTER UPDATE OF userBookieId, bonusType, bonusAmount, timestamp, description, deletedAt ON UserBonuses
            BEGIN
                INSERT INTO sync_outbox
                    (id, ownerUserId, entityType, entityId, action, payloadJson, expectedRevision, createdAt)
                SELECT ${uuidSql}, NEW.userId, 'user_bonus', NEW.cloudId,
                    CASE WHEN NEW.deletedAt IS NULL THEN 'upsert' ELSE 'delete' END,
                    ${payload('NEW')}, NEW.cloudRevision, strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
                WHERE NOT EXISTS (SELECT 1 FROM sync_pull_context WHERE userId = NEW.userId);
            END;
            CREATE TRIGGER user_bonus_delete
            AFTER DELETE ON UserBonuses
            BEGIN
                INSERT INTO sync_outbox
                    (id, ownerUserId, entityType, entityId, action, payloadJson, expectedRevision, createdAt)
                SELECT ${uuidSql}, OLD.userId, 'user_bonus', OLD.cloudId, 'delete',
                    json_object('cloudId', OLD.cloudId), OLD.cloudRevision,
                    strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
                WHERE OLD.cloudId IS NOT NULL
                  AND NOT EXISTS (SELECT 1 FROM sync_pull_context WHERE userId = OLD.userId);
            END;

            INSERT INTO sync_outbox
                (id, ownerUserId, entityType, entityId, action, payloadJson, expectedRevision, createdAt)
            SELECT ${uuidSql}, bonus.userId, 'user_bonus', bonus.cloudId, 'upsert',
                   ${payload('bonus')}, bonus.cloudRevision, strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
            FROM UserBonuses bonus;
            PRAGMA user_version = 10;
        `);
    });
};
