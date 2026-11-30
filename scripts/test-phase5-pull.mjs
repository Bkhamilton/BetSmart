import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createTables } from '../api/sqlite/createTables.js';
import { pullHistory } from '../db/sync/pull.js';

const directory = mkdtempSync(join(tmpdir(), 'betsmart-phase5-pull-'));
const filename = join(directory, 'pull.db');
const cloudUserId = 'c0ffee00-0000-4000-8000-000000000001';
const associationId = 'c0ffee00-0000-4000-8000-000000000002';
const ledgerId = 'c0ffee00-0000-4000-8000-000000000003';
const legacyAssociationId = 'c0ffee00-0000-4000-8000-000000000005';
const unmappedLedgerId = 'c0ffee00-0000-4000-8000-000000000006';
const secondLedgerId = 'c0ffee00-0000-4000-8000-000000000007';
let sqlite;

const wrap = (database) => {
  const methods = {
    execAsync: async (sql) => database.exec(sql),
    getFirstAsync: async (sql, parameters = []) => database.prepare(sql).get(...parameters),
    getAllAsync: async (sql, parameters = []) => database.prepare(sql).all(...parameters),
    runAsync: async (sql, parameters = []) => database.prepare(sql).run(...parameters),
    withTransactionAsync: async (callback) => {
      database.exec('BEGIN');
      try {
        await callback(methods);
        database.exec('COMMIT');
      } catch (error) {
        database.exec('ROLLBACK');
        throw error;
      }
    },
    withExclusiveTransactionAsync: async (callback) => methods.withTransactionAsync(callback),
  };
  return methods;
};

try {
  sqlite = new DatabaseSync(filename);
  const db = wrap(sqlite);
  await createTables(db);
  sqlite.prepare(
    'INSERT INTO Users(id,name,email,username,cloudUserId) VALUES (1,?,?,?,?)'
  ).run('Cloud account', 'cloud@example.test', 'cloud-user', cloudUserId);
  sqlite.exec(`
    INSERT INTO Users(id,name,email,username) VALUES (2,'Other','other@example.test','other');
    INSERT INTO Bookies(id,name,description) VALUES (10,'Example Sports','');
    INSERT INTO Balance(bookieId,balance,userID) VALUES (10,777,2);
  `);

  const changes = [
    {
      change_id: '1',
      entity_type: 'user_bookie',
      entity_id: associationId,
      revision: '1',
      deleted_at: null,
      record: {
        id: associationId,
        user_id: cloudUserId,
        revision: '1',
        bookie_key: 'name:example sports',
        display_name: 'Example Sports',
        reference_bookie_id: null,
        deleted_at: null,
      },
    },
    {
      change_id: '2',
      entity_type: 'user_bookie',
      entity_id: legacyAssociationId,
      revision: '1',
      deleted_at: null,
      record: {
        id: legacyAssociationId,
        user_id: cloudUserId,
        revision: '1',
        bookie_key: `legacy-association:${legacyAssociationId}`,
        display_name: 'Unmapped Legacy Sportsbook',
        reference_bookie_id: 15,
        deleted_at: null,
      },
    },
    {
      change_id: '3',
      entity_type: 'transaction',
      entity_id: ledgerId,
      revision: '1',
      deleted_at: null,
      record: {
        id: ledgerId,
        user_id: cloudUserId,
        revision: '1',
        user_bookie_id: associationId,
        entry_type: 'cash',
        kind: 'deposit',
        amount: '12.50',
        balance_delta: '12.50',
        currency_code: null,
        legacy_currency_code: 'USD',
        occurred_at: '2026-01-03T00:00:00.000Z',
        description: 'restored deposit',
        idempotency_key: 'cross-device-deposit-1',
        source_type: 'test',
        source_id: 'source-1',
        legacy_initial_balance: null,
        legacy_final_balance: null,
        deleted_at: null,
      },
    },
    {
      change_id: '4',
      entity_type: 'preferences',
      entity_id: cloudUserId,
      revision: '1',
      deleted_at: null,
      record: {
        id: cloudUserId,
        user_id: cloudUserId,
        revision: '1',
        settings: [
          { key: 'oddsFormat', value: 'american' },
          { key: 'customPreference', value: 'kept' },
        ],
        deleted_at: null,
      },
    },
  ];
  changes.push({
    ...changes[2],
    change_id: '5',
    entity_id: unmappedLedgerId,
    record: {
      ...changes[2].record,
      id: unmappedLedgerId,
      user_bookie_id: legacyAssociationId,
      idempotency_key: 'unmapped-deposit-1',
    },
  });
  const secondLedger = {
    ...changes[2],
    change_id: '6',
    entity_id: secondLedgerId,
    record: {
      ...changes[2].record,
      id: secondLedgerId,
      amount: '0.10',
      balance_delta: '0.10',
      idempotency_key: 'cross-device-deposit-2',
    },
  };
  let mode = 'initial';
  const client = {
    auth: { getUser: async () => ({ data: { user: { id: cloudUserId } }, error: null }) },
    rpc: async (_name, args) => {
      if (mode === 'initial') {
        return { data: { cloud_user_id: cloudUserId, changes }, error: null };
      }
      if (mode === 'bad-page') {
        return {
          data: {
            cloud_user_id: cloudUserId,
            changes: [{
              ...changes[2],
              change_id: '6',
              entity_id: 'c0ffee00-0000-4000-8000-000000000004',
              record: {
                ...changes[2].record,
                id: 'c0ffee00-0000-4000-8000-000000000004',
                user_bookie_id: 'c0ffee00-0000-4000-8000-000000000099',
              },
            }],
          },
          error: null,
        };
      }
      if (mode === 'second') return { data: { cloud_user_id: cloudUserId, changes: [secondLedger] } };
      if (mode === 'tombstone') return { data: { cloud_user_id: cloudUserId, changes: [{
        change_id: '7', entity_type: 'transaction', entity_id: ledgerId,
        revision: '2', deleted_at: '2026-01-05T00:00:00Z', record: null,
      }] } };
      if (mode === 'mixed-currency') return { data: { cloud_user_id: cloudUserId, changes: [{
        ...secondLedger, change_id: '8', entity_id: 'c0ffee00-0000-4000-8000-000000000008',
        record: { ...secondLedger.record, id: 'c0ffee00-0000-4000-8000-000000000008',
          idempotency_key: 'different-currency', currency_code: 'EUR' },
      }] } };
      if (mode === 'last-tombstone') return { data: { cloud_user_id: cloudUserId, changes: [{
        change_id: '8', entity_type: 'transaction', entity_id: secondLedgerId,
        revision: '2', deleted_at: '2026-01-06T00:00:00Z', record: null,
      }] } };
      if (mode === 'remap') return { data: { cloud_user_id: cloudUserId, changes: [{
        ...changes[0], change_id: '11', revision: '4',
        record: { ...changes[0].record, revision: '4', bookie_key: 'name:different sportsbook' },
      }] } };
      if (mode === 'association-tombstone') return { data: { cloud_user_id: cloudUserId, changes: [{
        change_id: '9', entity_type: 'user_bookie', entity_id: associationId,
        revision: '2', deleted_at: '2026-01-07T00:00:00Z', record: null,
      }] } };
      if (mode === 'association-restore') return { data: { cloud_user_id: cloudUserId, changes: [{
        ...changes[0], change_id: '10', revision: '3',
        record: { ...changes[0].record, revision: '3' },
      }] } };
      if (mode === 'association-replay') return { data: { cloud_user_id: cloudUserId, changes: [
        { change_id: '9', entity_type: 'user_bookie', entity_id: associationId,
          revision: '2', deleted_at: '2026-01-07T00:00:00Z', record: null },
        { ...changes[0], change_id: '10', revision: '3', record: { ...changes[0].record, revision: '3' } },
      ] } };
      assert.equal(String(args.p_after), '10');
      return { data: { cloud_user_id: cloudUserId, changes: [] }, error: null };
    },
  };

  const restored = await pullHistory(db, client, 1, cloudUserId);
  assert.equal(restored.inserted + restored.updated, 5);
  assert.equal(restored.cursor, '5');
  assert.equal(sqlite.prepare(
    'SELECT balance FROM Balance WHERE userID = 1 AND bookieId = 10'
  ).get().balance, 12.5);
  assert.equal(sqlite.prepare('SELECT balance FROM Balance WHERE userID = 2 AND bookieId = 10').get().balance, 777);
  assert.equal(sqlite.prepare('SELECT COUNT(*) AS count FROM Balance WHERE userID = 1').get().count, 1);
  assert.equal(sqlite.prepare('SELECT bookieId FROM UserBookies WHERE cloudId = ?').get(legacyAssociationId).bookieId, null);
  assert.equal(sqlite.prepare('SELECT COUNT(*) AS count FROM BalanceLedgerEntries WHERE cloudId = ?').get(unmappedLedgerId).count, 1);
  assert.equal(sqlite.prepare(
    "SELECT COUNT(*) AS count FROM phase5_sync_conflicts WHERE entityId = ? AND conflictType = 'balance_projection_unmapped' AND resolvedAt IS NULL"
  ).get(legacyAssociationId).count, 1);
  assert.ok(restored.warnings.some((warning) => warning.includes('cannot be projected')));
  assert.equal(sqlite.prepare(
    'SELECT legacyCurrencyCode FROM BalanceLedgerEntries WHERE cloudId = ?'
  ).get(ledgerId).legacyCurrencyCode, 'USD');
  assert.match(sqlite.prepare(
    'SELECT syncBlocked FROM UserBookies WHERE cloudId = ?'
  ).get(legacyAssociationId).syncBlocked, /no portable catalog mapping/);
  assert.equal(sqlite.prepare(
    "SELECT COUNT(*) AS count FROM phase5_sync_conflicts WHERE conflictType = 'legacy_bookie_mapping'"
  ).get().count, 1);
  assert.deepEqual(sqlite.prepare(
    'SELECT preferenceName, preferenceValue FROM Preferences WHERE userId = 1 ORDER BY preferenceName'
  ).all().map((row) => ({ ...row })), [
    { preferenceName: 'customPreference', preferenceValue: 'kept' },
    { preferenceName: 'oddsFormat', preferenceValue: 'american' },
  ]);
  assert.equal(sqlite.prepare(
    'SELECT COUNT(*) AS count FROM sync_outbox WHERE entityType IN (\'user_bookie\',\'transaction\',\'preferences\')'
  ).get().count, 0);

  mode = 'bad-page';
  await assert.rejects(() => pullHistory(db, client, 1, cloudUserId), /sportsbook association is missing/);
  assert.equal(sqlite.prepare(
    'SELECT pullCursor FROM user_sync_state WHERE userId = 1'
  ).get().pullCursor, '5');
  assert.equal(sqlite.prepare(
    'SELECT COUNT(*) AS count FROM BalanceLedgerEntries'
  ).get().count, 2);

  sqlite.exec('INSERT INTO Balance(bookieId,balance,userID) VALUES (10,99,1)');
  mode = 'second';
  await assert.rejects(() => pullHistory(db, client, 1, cloudUserId), /Multiple Balance projection rows/);
  assert.equal(sqlite.prepare('SELECT pullCursor FROM user_sync_state WHERE userId=1').get().pullCursor, '5');
  assert.equal(sqlite.prepare('SELECT COUNT(*) AS count FROM BalanceLedgerEntries WHERE cloudId=?').get(secondLedgerId).count, 0);
  assert.deepEqual(sqlite.prepare('SELECT balance FROM Balance WHERE userID=1 ORDER BY balance').all().map(row => row.balance), [12.5, 99]);
  sqlite.exec('DELETE FROM Balance WHERE userID=1 AND bookieId=10 AND balance=99');
  assert.equal((await pullHistory(db, client, 1, cloudUserId)).cursor, '6');
  assert.equal(sqlite.prepare('SELECT balance FROM Balance WHERE userID=1').get().balance, 12.6);

  mode = 'tombstone';
  assert.equal((await pullHistory(db, client, 1, cloudUserId)).cursor, '7');
  assert.equal(sqlite.prepare('SELECT balance FROM Balance WHERE userID=1').get().balance, 0.1);
  mode = 'mixed-currency';
  await assert.rejects(() => pullHistory(db, client, 1, cloudUserId), /mixed currency/);
  assert.equal(sqlite.prepare('SELECT pullCursor FROM user_sync_state WHERE userId=1').get().pullCursor, '7');
  assert.equal(sqlite.prepare('SELECT balance FROM Balance WHERE userID=1').get().balance, 0.1);
  assert.equal(sqlite.prepare('SELECT COUNT(*) AS count FROM BalanceLedgerEntries WHERE idempotencyKey=?').get('different-currency').count, 0);
  assert.equal(sqlite.prepare('SELECT balance FROM Balance WHERE userID=2').get().balance, 777);
  mode = 'last-tombstone';
  assert.equal((await pullHistory(db, client, 1, cloudUserId)).cursor, '8');
  assert.equal(sqlite.prepare('SELECT balance FROM Balance WHERE userID=1').get().balance, 0);
  mode = 'association-tombstone';
  assert.equal((await pullHistory(db, client, 1, cloudUserId)).cursor, '9');
  assert.equal(sqlite.prepare('SELECT COUNT(*) AS count FROM Balance WHERE userID=1').get().count, 0);
  assert.equal(sqlite.prepare('SELECT COUNT(*) AS count FROM BalanceLedgerEntries WHERE userId=1').get().count, 3);
  assert.equal(sqlite.prepare('SELECT COUNT(*) AS count FROM sync_remote_tombstones WHERE ownerUserId=1 AND entityId=?').get(associationId).count, 1);
  mode = 'association-restore';
  assert.equal((await pullHistory(db, client, 1, cloudUserId)).cursor, '10');
  assert.equal(sqlite.prepare('SELECT balance FROM Balance WHERE userID=1').get().balance, 0);
  assert.equal(sqlite.prepare('SELECT COUNT(*) AS count FROM sync_remote_tombstones WHERE ownerUserId=1 AND entityId=?').get(associationId).count, 0);
  sqlite.exec("UPDATE user_sync_state SET pullCursor='8' WHERE userId=1");
  mode = 'association-replay';
  assert.equal((await pullHistory(db, client, 1, cloudUserId)).cursor, '10');
  assert.equal(sqlite.prepare('SELECT balance FROM Balance WHERE userID=1').get().balance, 0);
  sqlite.exec("UPDATE user_sync_state SET pullCursor='8' WHERE userId=1");
  sqlite.prepare(`INSERT INTO sync_remote_tombstones(ownerUserId,entityType,entityId,revision,deletedAt)
    VALUES(1,'user_bookie',?,2,'2026-01-07T00:00:00Z')`).run(associationId);
  assert.equal((await pullHistory(db, client, 1, cloudUserId)).cursor, '10');
  assert.equal(sqlite.prepare('SELECT COUNT(*) AS count FROM sync_remote_tombstones WHERE ownerUserId=1 AND entityId=?').get(associationId).count, 0);
  mode = 'remap';
  await assert.rejects(() => pullHistory(db, client, 1, cloudUserId), /changed its local catalog mapping/);
  assert.equal(sqlite.prepare('SELECT pullCursor FROM user_sync_state WHERE userId=1').get().pullCursor, '10');
  assert.equal(sqlite.prepare('SELECT bookieId FROM UserBookies WHERE cloudId=?').get(associationId).bookieId, 10);

  mode = 'empty';
  const repeated = await pullHistory(db, client, 1, cloudUserId);
  assert.equal(repeated.cursor, '10');
  assert.equal(repeated.inserted, 0);
  sqlite.close();
  sqlite = new DatabaseSync(filename);
  assert.equal(sqlite.prepare('SELECT pullCursor FROM user_sync_state WHERE userId=1').get().pullCursor, '10');
  assert.equal(sqlite.prepare('SELECT balance FROM Balance WHERE userID=1 AND bookieId=10').get().balance, 0);
  console.log('PASS: Phase 5 pull restores account-owned associations, ledger and preferences atomically, retaining cursor on failure.');
} finally {
  sqlite?.close();
  rmSync(directory, { recursive: true, force: true });
}
