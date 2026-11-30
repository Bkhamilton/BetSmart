import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createTables } from '../api/sqlite/createTables.js';

const directory = mkdtempSync(join(tmpdir(), 'betsmart-phase5-upgrade-'));
const filename = join(directory, 'version8.db');
let sqlite;
const wrap = (database) => ({
  execAsync: async (sql) => database.exec(sql),
  getFirstAsync: async (sql, parameters = []) => database.prepare(sql).get(...parameters),
  getAllAsync: async (sql, parameters = []) => database.prepare(sql).all(...parameters),
  runAsync: async (sql, parameters = []) => database.prepare(sql).run(...parameters),
  withTransactionAsync: async (callback) => {
    database.exec('BEGIN');
    try {
      await callback();
      database.exec('COMMIT');
    } catch (error) {
      database.exec('ROLLBACK');
      throw error;
    }
  },
});

try {
  sqlite = new DatabaseSync(filename);
  const db = wrap(sqlite);
  await createTables(db);
  sqlite.exec(`
    INSERT INTO Users(id,name,email,username) VALUES (1,'Upgrade','upgrade@example.test','upgrade');
    INSERT INTO Bookies(id,name,description) VALUES (10,'Upgrade Sports','');
    INSERT INTO UserBookies(userId,bookieId,bookieKey,bookieNameSnapshot)
      VALUES (1,10,'name:upgrade sports','Upgrade Sports');
    INSERT INTO BalanceLedgerEntries
      (userId,userBookieId,cloudId,entryType,kind,amount,balanceDelta,currencyCode,
       occurredAt,idempotencyKey,sourceType,sourceId)
      SELECT 1,id,'c0ffee00-0000-4000-8000-000000000021','cash','deposit',
             '10.00','10.00',NULL,'2026-01-01T00:00:00.000Z',
             'upgrade-entry-key','test','upgrade-entry'
      FROM UserBookies WHERE userId=1 AND bookieId=10;
    DROP TABLE UserBonuses;
    DROP TRIGGER phase5_Ledger_owner_immutable;
    DROP TRIGGER phase5_Ledger_insert;
    DROP TRIGGER phase5_Ledger_delete;
    DROP VIEW DerivedUserBookieBalances;
    DROP INDEX idx_BalanceLedger_cloud_id;
    DROP INDEX idx_BalanceLedger_owner_time;
    CREATE TABLE BalanceLedgerEntries_v8 (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      userId INTEGER NOT NULL REFERENCES Users(id),
      userBookieId INTEGER NOT NULL REFERENCES UserBookies(id),
      cloudId TEXT,
      entryType TEXT NOT NULL CHECK(entryType IN ('cash','opening_balance','adjustment')),
      kind TEXT NOT NULL CHECK(kind IN ('deposit','withdrawal','adjustment')),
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
      legacyInitialBalance TEXT,
      legacyFinalBalance TEXT,
      UNIQUE(userId,idempotencyKey)
    );
    INSERT INTO BalanceLedgerEntries_v8
      (id,userId,userBookieId,cloudId,entryType,kind,amount,balanceDelta,
       currencyCode,occurredAt,description,idempotencyKey,sourceType,sourceId,
       revision,deletedAt,legacyInitialBalance,legacyFinalBalance)
    SELECT id,userId,userBookieId,cloudId,entryType,kind,amount,balanceDelta,
       currencyCode,occurredAt,description,idempotencyKey,sourceType,sourceId,
       revision,deletedAt,legacyInitialBalance,legacyFinalBalance
    FROM BalanceLedgerEntries;
    DROP TABLE BalanceLedgerEntries;
    ALTER TABLE BalanceLedgerEntries_v8 RENAME TO BalanceLedgerEntries;
    CREATE UNIQUE INDEX idx_BalanceLedger_cloud_id
      ON BalanceLedgerEntries(cloudId) WHERE cloudId IS NOT NULL;
    CREATE INDEX idx_BalanceLedger_owner_time
      ON BalanceLedgerEntries(userId,userBookieId,occurredAt,cloudId);
    PRAGMA user_version=8;
  `);

  await createTables(db);
  const migrated = sqlite.prepare(
    'SELECT * FROM BalanceLedgerEntries WHERE idempotencyKey = ?'
  ).get('upgrade-entry-key');
  assert.equal(sqlite.prepare('PRAGMA user_version').get().user_version, 10);
  assert.equal(migrated.cloudId, 'c0ffee00-0000-4000-8000-000000000021');
  assert.equal(migrated.balanceDelta, '10.00');
  assert.equal(migrated.legacyCurrencyCode, null);
  assert.equal(sqlite.prepare('SELECT COUNT(*) AS count FROM BalanceLedgerEntries').get().count, 1);

  sqlite.prepare(`
    INSERT INTO BalanceLedgerEntries
      (userId,userBookieId,cloudId,entryType,kind,amount,balanceDelta,currencyCode,
       occurredAt,idempotencyKey,sourceType,sourceId)
    SELECT 1,id,'c0ffee00-0000-4000-8000-000000000022','wager','adjustment',
           '2.00','-2.00',NULL,'2026-01-02T00:00:00.000Z',
           'upgrade-wager-key','bet_wager','slip-1'
    FROM UserBookies WHERE userId=1 AND bookieId=10
  `).run();
  assert.equal(sqlite.prepare(
    "SELECT COUNT(*) AS count FROM BalanceLedgerEntries WHERE entryType='wager'"
  ).get().count, 1);
  console.log('PASS: Version 8 SQLite ledger upgrade preserved rows and enabled new event types.');
} finally {
  sqlite?.close();
  rmSync(directory, { recursive: true, force: true });
}
