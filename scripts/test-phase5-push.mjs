import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createTables } from '../api/sqlite/createTables.js';
import { pushPhase5AssociationDeletes, pushPhase5Data } from '../db/sync/phase5.js';
import { removeUserBookieBalance, reactivateUserBookieBalance } from '../db/user-specific/UserBookieLifecycle.js';
import { recordBetSettlementCredit } from '../db/user-specific/BalanceLedger.js';

const directory = mkdtempSync(join(tmpdir(), 'betsmart-phase5-push-'));
const filename = join(directory, 'push.db');
const cloudUserId = 'c0ffee00-0000-4000-8000-000000000011';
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
  sqlite.prepare(
    'INSERT INTO Users(id,name,email,username,cloudUserId) VALUES (1,?,?,?,?)'
  ).run('Cloud account', 'push@example.test', 'cloud-push', cloudUserId);
  sqlite.prepare('INSERT INTO Bookies(id,name,description) VALUES (11,?,?)')
    .run('Example Sports', '');
  sqlite.prepare(`
    INSERT INTO UserBookies(userId,bookieId,bookieKey,bookieNameSnapshot)
    VALUES (1,11,'name:example sports','Example Sports')
  `).run();
  const association = sqlite.prepare(
    'SELECT * FROM UserBookies WHERE userId = 1 AND bookieId = 11'
  ).get();
  sqlite.prepare(`
    INSERT INTO BalanceLedgerEntries
      (userId,userBookieId,entryType,kind,amount,balanceDelta,currencyCode,
       occurredAt,idempotencyKey,sourceType,sourceId)
    VALUES (1,?,'cash','deposit','5.25','5.25',NULL,
            '2026-01-03T00:00:00.000Z','retry-key-1','test','push-source')
  `).run(association.id);
  const entry = sqlite.prepare(
    'SELECT cloudId FROM BalanceLedgerEntries WHERE sourceId = ?'
  ).get('push-source');

  const calls = [];
  let loseTransactionResponse = true;
  const client = {
    auth: { getUser: async () => ({ data: { user: { id: cloudUserId } }, error: null }) },
    rpc: async (_name, args) => {
      calls.push(args);
      if (args.p_entity_type === 'transaction' && loseTransactionResponse) {
        loseTransactionResponse = false;
        return { data: null, error: { message: 'simulated lost response' } };
      }
      return {
        data: {
          operation_id: args.p_operation_id,
          entity_type: args.p_entity_type,
          entity_id: args.p_entity_id,
          revision: args.p_entity_type === 'user_bookie'
            ? (args.p_action === 'delete' ? 2 : args.p_payload.reactivate ? 3 : 1)
            : 1,
        },
        error: null,
      };
    },
  };

  const first = await pushPhase5Data(db, client, 1, cloudUserId);
  assert.equal(first.failed, 1);
  assert.deepEqual(calls.map((call) => call.p_entity_type), ['user_bookie', 'transaction']);
  const transactionOperationId = calls[1].p_operation_id;
  assert.equal(calls[0].p_entity_id, association.cloudId);
  assert.equal(calls[1].p_payload.user_bookie_id, association.cloudId);
  assert.equal(calls[0].p_payload.reference_bookie_id, null);
  assert.equal(calls[1].p_payload.idempotency_key, 'retry-key-1');

  const retry = await pushPhase5Data(db, client, 1, cloudUserId);
  assert.equal(retry.failed, 0);
  assert.equal(retry.acknowledged, 1);
  assert.equal(calls[2].p_entity_type, 'transaction');
  assert.equal(calls[2].p_operation_id, transactionOperationId);
  assert.equal(calls[2].p_entity_id, entry.cloudId);
  assert.equal(sqlite.prepare(
    'SELECT status FROM sync_outbox WHERE id = ?'
  ).get(transactionOperationId).status, 'acked');
  assert.equal(sqlite.prepare(
    'SELECT revision FROM BalanceLedgerEntries WHERE cloudId = ?'
  ).get(entry.cloudId).revision, 1);
  sqlite.exec('INSERT INTO Balance(bookieId,balance,userID) VALUES(11,5.25,1)');
  sqlite.exec('INSERT INTO Balance(bookieId,balance,userID) VALUES(11,99,1)');
  await assert.rejects(db.withTransactionAsync(() => removeUserBookieBalance(db, 1, 11)), /reconciliation/);
  assert.equal(sqlite.prepare('SELECT deletedAt FROM UserBookies WHERE id=?').get(association.id).deletedAt, null);
  sqlite.exec('DELETE FROM Balance WHERE userID=1 AND bookieId=11 AND balance=99');
  await db.withTransactionAsync(() => removeUserBookieBalance(db, 1, 11));
  assert.equal(sqlite.prepare('SELECT COUNT(*) AS n FROM Balance WHERE userID=1').get().n, 0);
  assert.equal(sqlite.prepare('SELECT COUNT(*) AS n FROM BalanceLedgerEntries WHERE userId=1').get().n, 1);
  sqlite.prepare('INSERT INTO BetFormats(formatName,description) VALUES (?,?)').run('single', '');
  const betSlipId = Number(sqlite.prepare(`
    INSERT INTO BetSlips(formatId,date,odds,betAmount,winnings,userId,bookieId)
    VALUES (1,'2026-01-03T00:00:00.000Z','+100',5,10.25,1,11)
  `).run().lastInsertRowid);
  sqlite.prepare(`
    UPDATE sync_outbox SET status='acked', acknowledgedAt='2026-01-03T00:01:00.000Z'
    WHERE ownerUserId=1 AND entityType='bet_slip'
  `).run();
  const archivedSettlement = await recordBetSettlementCredit(db, {
    userId: 1, betSlipId, outcome: 'won',
  });
  assert.equal(archivedSettlement.archived, true);
  assert.equal(sqlite.prepare('SELECT COUNT(*) AS n FROM Balance WHERE userID=1').get().n, 0);
  assert.equal(sqlite.prepare(`
    SELECT COUNT(*) AS n FROM BalanceLedgerEntries
    WHERE userBookieId=? AND sourceType='bet_settlement_win'
  `).get(association.id).n, 1);
  await assert.rejects(db.withTransactionAsync(() => reactivateUserBookieBalance(db, 1, 11)), /WAIT_FOR_SYNC/);
  const archivedPush = await pushPhase5Data(db, client, 1, cloudUserId);
  assert.equal(archivedPush.failed, 0);
  assert.ok(calls.some((call) => call.p_entity_type === 'transaction'
    && call.p_payload.source_type === 'bet_settlement_win'));
  assert.equal(calls.filter((call) => call.p_action === 'delete').length, 0);
  sqlite.exec(`
    INSERT INTO sync_outbox(id,ownerUserId,entityType,entityId,action,payloadJson,expectedRevision,createdAt)
    VALUES('c0ffee00-0000-4000-8000-000000000022',1,'bet_slip',
           'c0ffee00-0000-4000-8000-000000000023','upsert','{}',0,'2026-01-01');
  `);
  const blockedDelete = await pushPhase5AssociationDeletes(db, client, 1, cloudUserId);
  assert.ok(blockedDelete.blocked.length);
  assert.equal(calls.filter((call) => call.p_action === 'delete').length, 0);
  sqlite.exec("UPDATE sync_outbox SET status='acked' WHERE entityType='bet_slip'");
  assert.equal((await pushPhase5AssociationDeletes(db, client, 1, cloudUserId)).failed, 0);
  const deletion = calls.find((call) => call.p_action === 'delete');
  assert.equal(deletion.p_expected_revision, 1);
  assert.equal(sqlite.prepare('SELECT cloudRevision FROM UserBookies WHERE id=?').get(association.id).cloudRevision, 2);
  const failingDb = { ...db, runAsync: async (sql, params) => {
    if (sql.includes('INSERT INTO sync_outbox')) throw new Error('injected outbox failure');
    return db.runAsync(sql, params);
  } };
  await assert.rejects(db.withTransactionAsync(() => reactivateUserBookieBalance(failingDb, 1, 11)), /injected outbox failure/);
  assert.ok(sqlite.prepare('SELECT deletedAt FROM UserBookies WHERE id=?').get(association.id).deletedAt);
  assert.equal(sqlite.prepare('SELECT COUNT(*) AS n FROM Balance WHERE userID=1').get().n, 0);
  await db.withTransactionAsync(() => reactivateUserBookieBalance(db, 1, 11));
  assert.equal(sqlite.prepare('SELECT balance FROM Balance WHERE userID=1').get().balance, 15.5);
  assert.equal(sqlite.prepare('SELECT COUNT(*) AS n FROM BalanceLedgerEntries WHERE userId=1').get().n, 2);
  assert.equal((await pushPhase5Data(db, client, 1, cloudUserId)).failed, 0);
  const reactivation = calls.find((call) => call.p_payload.reactivate);
  assert.equal(reactivation.p_entity_id, association.cloudId);
  assert.equal(reactivation.p_expected_revision, 2);
  assert.equal(sqlite.prepare('SELECT cloudRevision FROM UserBookies WHERE id=?').get(association.id).cloudRevision, 3);
  console.log('PASS: Phase 5 push orders dependencies and retries an ambiguous ledger write with the same operation identity.');
} finally {
  sqlite?.close();
  rmSync(directory, { recursive: true, force: true });
}
