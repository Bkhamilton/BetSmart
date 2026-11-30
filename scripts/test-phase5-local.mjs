import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createTables } from '../api/sqlite/createTables.js';

const directory = mkdtempSync(join(tmpdir(), 'betsmart-phase5-'));
const filename = join(directory, 'legacy.db');
let sqlite;
const wrap = (database) => ({
  execAsync: async sql => database.exec(sql),
  getFirstAsync: async (sql, parameters = []) => database.prepare(sql).get(...parameters),
  getAllAsync: async (sql, parameters = []) => database.prepare(sql).all(...parameters),
  runAsync: async (sql, parameters = []) => database.prepare(sql).run(...parameters),
  withTransactionAsync: async callback => {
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
    PRAGMA foreign_keys = OFF;
    DROP TABLE UserBonuses;
    DROP VIEW IF EXISTS DerivedUserBookieBalances;
    DROP TRIGGER IF EXISTS phase5_UserBookies_owner_immutable;
    DROP TRIGGER IF EXISTS phase5_UserBookies_insert;
    DROP TRIGGER IF EXISTS phase5_UserBookies_update;
    DROP TRIGGER IF EXISTS phase5_UserBookies_delete;
    DROP TRIGGER IF EXISTS phase5_Ledger_owner_immutable;
    DROP TRIGGER IF EXISTS phase5_Ledger_insert;
    DROP TRIGGER IF EXISTS phase5_Ledger_delete;
    DROP TRIGGER IF EXISTS phase5_Preferences_insert;
    DROP TRIGGER IF EXISTS phase5_Preferences_update;
    DROP TRIGGER IF EXISTS phase5_Preferences_delete;
    DROP TABLE phase5_sync_conflicts;
    DROP TABLE PreferenceSyncState;
    DROP TABLE BalanceLedgerEntries;
    DROP TABLE UserBookies;
    INSERT INTO Users(id,name,email,username) VALUES (1,'Legacy','legacy@example.test','legacy');
    INSERT INTO Users(id,name,email,username) VALUES (2,'Ambiguous','ambiguous@example.test','ambiguous');
    INSERT INTO Bookies(id,name,description) VALUES (10,'Example Sports','');
    INSERT INTO Balance(bookieId,balance,userID) VALUES (10,100,1);
    INSERT INTO Balance(bookieId,balance,userID) VALUES (10,25,2);
    INSERT INTO Balance(bookieId,balance,userID) VALUES (10,30,2);
    INSERT INTO Transactions
      (id,bookieId,userId,transactionType,initialBalance,amount,finalBalance,timestamp,description)
      VALUES (21,10,1,'Deposit',0,50,50,'2025-01-01T00:00:00.000Z','legacy deposit');
    INSERT INTO Transactions
      (id,bookieId,userId,transactionType,initialBalance,amount,finalBalance,timestamp,description)
      VALUES (22,10,1,'Withdraw',50,20,30,'2025-01-02T00:00:00.000Z','legacy withdrawal');
    INSERT INTO Preferences(userId,preferenceName,preferenceValue)
      VALUES (1,'oddsFormat','american'), (1,'preferredLeague','NBA');
    PRAGMA user_version = 7;
  `);
  await createTables(db);

  const association = sqlite.prepare(
    'SELECT * FROM UserBookies WHERE userId = 1 AND bookieId = 10'
  ).get();
  assert.ok(association.cloudId);
  assert.equal(association.bookieKey, 'name:example sports');
  assert.equal(association.syncBlocked, null);

  const ledger = sqlite.prepare(
    'SELECT * FROM BalanceLedgerEntries WHERE userId = 1 ORDER BY id'
  ).all();
  assert.equal(ledger.length, 3);
  assert.deepEqual(ledger.map(row => row.entryType), ['cash', 'cash', 'opening_balance']);
  assert.deepEqual(ledger.map(row => row.balanceDelta), ['50.0', '-20.0', '70.0']);
  assert.equal(ledger[0].legacyInitialBalance, '0.0');
  assert.equal(ledger[0].legacyFinalBalance, '50.0');
  assert.ok(ledger.every(row => row.currencyCode === null));
  assert.equal(
    sqlite.prepare('SELECT balance FROM DerivedUserBookieBalances WHERE userId = 1').get().balance,
    100
  );
  assert.equal(
    sqlite.prepare("SELECT COUNT(*) AS n FROM phase5_sync_conflicts WHERE userId = 1 AND conflictType = 'currency_unspecified'").get().n,
    3
  );

  const ambiguous = sqlite.prepare(
    'SELECT * FROM UserBookies WHERE userId = 2 AND bookieId = 10'
  ).get();
  assert.match(ambiguous.syncBlocked, /Multiple legacy Balance snapshots/);
  assert.equal(
    sqlite.prepare("SELECT COUNT(*) AS n FROM BalanceLedgerEntries WHERE userId = 2 AND entryType = 'opening_balance'").get().n,
    0
  );
  assert.equal(
    sqlite.prepare("SELECT COUNT(*) AS n FROM phase5_sync_conflicts WHERE userId = 2 AND conflictType = 'duplicate_balance_snapshot'").get().n,
    1
  );

  const queuedTypes = sqlite.prepare(
    'SELECT DISTINCT entityType FROM sync_outbox WHERE ownerUserId = 1 ORDER BY entityType'
  ).all().map(row => row.entityType);
  assert.deepEqual(queuedTypes, ['preferences', 'transaction', 'user_bookie']);
  const settings = JSON.parse(sqlite.prepare(
    "SELECT payloadJson FROM sync_outbox WHERE ownerUserId = 1 AND entityType = 'preferences' ORDER BY sequence DESC LIMIT 1"
  ).get().payloadJson).settings;
  assert.deepEqual(settings, [
    { key: 'oddsFormat', value: 'american' },
    { key: 'preferredLeague', value: 'NBA' },
  ]);
  assert.throws(
    () => sqlite.prepare('UPDATE BalanceLedgerEntries SET balanceDelta = ? WHERE id = ?').run('9', ledger[0].id),
    /immutable/
  );
  for (const [entryType, delta] of [
    ['wager', '-1'],
    ['settlement', '1'],
    ['refund', '1'],
  ]) {
    sqlite.prepare(`
      INSERT INTO BalanceLedgerEntries
        (userId,userBookieId,entryType,kind,amount,balanceDelta,currencyCode,
         occurredAt,idempotencyKey,sourceType,sourceId)
        VALUES (1,?,?,'adjustment','1',?,NULL,
              '2026-01-03T00:00:00.000Z',?,'test',?)
    `).run(association.id, entryType, delta, `typed:${entryType}`, `typed:${entryType}`);
  }
  assert.equal(sqlite.prepare(
    "SELECT COUNT(*) AS n FROM BalanceLedgerEntries WHERE entryType IN ('wager','settlement','refund')"
  ).get().n, 3);

  sqlite.prepare('INSERT INTO Bookies(id,name,description) VALUES (11,?,?)').run('Second Bookie', '');
  sqlite.prepare(`
    INSERT INTO UserBookies(userId,bookieId,bookieKey,bookieNameSnapshot)
    VALUES (1,11,'test:second','Second Bookie')
  `).run();
  const newAssociation = sqlite.prepare(
    'SELECT * FROM UserBookies WHERE userId = 1 AND bookieId = 11'
  ).get();
  assert.ok(newAssociation.cloudId);
  sqlite.prepare(`
    INSERT INTO BalanceLedgerEntries
      (userId,userBookieId,entryType,kind,amount,balanceDelta,currencyCode,
       occurredAt,idempotencyKey,sourceType,sourceId)
    VALUES (1,?,'cash','deposit','12.50','12.50',NULL,
            '2026-01-03T00:00:00.000Z',NULL,'test','new-entry')
  `).run(newAssociation.id);
  const capturedEntry = sqlite.prepare(
    'SELECT * FROM BalanceLedgerEntries WHERE sourceId = ?'
  ).get('new-entry');
  assert.ok(capturedEntry.cloudId);
  assert.ok(capturedEntry.idempotencyKey);
  assert.equal(
    sqlite.prepare("SELECT action FROM sync_outbox WHERE entityType='transaction' AND entityId=? ORDER BY sequence DESC LIMIT 1").get(capturedEntry.cloudId).action,
    'upsert'
  );
  sqlite.prepare('DELETE FROM BalanceLedgerEntries WHERE id = ?').run(capturedEntry.id);
  assert.equal(
    sqlite.prepare("SELECT action FROM sync_outbox WHERE entityType='transaction' AND entityId=? ORDER BY sequence DESC LIMIT 1").get(capturedEntry.cloudId).action,
    'delete'
  );

  const counts = {
    associations: sqlite.prepare('SELECT COUNT(*) AS n FROM UserBookies').get().n,
    entries: sqlite.prepare('SELECT COUNT(*) AS n FROM BalanceLedgerEntries').get().n,
    outbox: sqlite.prepare('SELECT COUNT(*) AS n FROM sync_outbox WHERE entityType IN (\'user_bookie\',\'transaction\',\'preferences\')').get().n,
  };
  await createTables(db);
  assert.deepEqual({
    associations: sqlite.prepare('SELECT COUNT(*) AS n FROM UserBookies').get().n,
    entries: sqlite.prepare('SELECT COUNT(*) AS n FROM BalanceLedgerEntries').get().n,
    outbox: sqlite.prepare('SELECT COUNT(*) AS n FROM sync_outbox WHERE entityType IN (\'user_bookie\',\'transaction\',\'preferences\')').get().n,
  }, counts);
  console.log('PASS: Phase 5 local migration preserves legacy transactions, derives opening entries, flags conflicts, and remains idempotent.');
} finally {
  sqlite?.close();
  rmSync(directory, { recursive: true, force: true });
}
