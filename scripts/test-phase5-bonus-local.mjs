import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createTables } from '../api/sqlite/createTables.js';
import { migrateBonusSchema } from '../api/sqlite/bonusMigration.js';
import { pushPhase5Data } from '../db/sync/phase5.js';
import { pullHistory } from '../db/sync/pull.js';

const directory = mkdtempSync(join(tmpdir(), 'betsmart-bonus-'));
const filename = join(directory, 'bonus.db');
const cloudA = 'c0ffee00-0000-4000-8000-000000000081';
const cloudB = 'c0ffee00-0000-4000-8000-000000000082';
const cloudC = 'c0ffee00-0000-4000-8000-000000000083';
const cloudD = 'c0ffee00-0000-4000-8000-000000000088';
const remoteBookie = 'c0ffee00-0000-4000-8000-000000000084';
const remoteBonus = 'c0ffee00-0000-4000-8000-000000000085';
let sqlite;
const wrap = (database) => {
  const db = {
    execAsync: async (sql) => database.exec(sql),
    getFirstAsync: async (sql, params = []) => database.prepare(sql).get(...params),
    getAllAsync: async (sql, params = []) => database.prepare(sql).all(...params),
    runAsync: async (sql, params = []) => database.prepare(sql).run(...params),
    withTransactionAsync: async (callback) => {
      database.exec('BEGIN');
      try { await callback(db); database.exec('COMMIT'); }
      catch (error) { database.exec('ROLLBACK'); throw error; }
    },
    withExclusiveTransactionAsync: async (callback) => db.withTransactionAsync(callback),
  };
  return db;
};

try {
  sqlite = new DatabaseSync(filename);
  let db = wrap(sqlite);
  await createTables(db);
  sqlite.exec(`
    PRAGMA foreign_keys = OFF;
    DROP TABLE UserBonuses;
    PRAGMA user_version = 9;
    INSERT INTO Users(id,name,email,username,cloudUserId) VALUES
      (1,'A','a@example.test','a','${cloudA}'),
      (2,'B','b@example.test','b','${cloudB}'),
      (3,'C','c@example.test','c','${cloudC}'),
      (4,'D','d@example.test','d','${cloudD}');
    INSERT INTO Bookies(id,name,description) VALUES (10,'Example Sports','');
    INSERT INTO Bonuses(id,bookieId,userId,bonusType,bonusAmount,timestamp,description) VALUES
      (101,10,1,'free-bet',12.5,'legacy timestamp','legacy bonus'),
      (102,999,1,'unknown-bookie',3,'legacy timestamp','retained'),
      (103,10,2,'other-owner',9,'legacy timestamp','other owner');
    PRAGMA foreign_keys = ON;
  `);
  const normalExec = db.execAsync;
  db.execAsync = async (sql) => normalExec(`${sql}\nSELECT nonexistent_bonus_migration_column;`);
  await assert.rejects(migrateBonusSchema(db), /nonexistent_bonus_migration_column/);
  db.execAsync = normalExec;
  assert.equal(sqlite.prepare('PRAGMA user_version').get().user_version, 9);
  assert.equal(sqlite.prepare("SELECT COUNT(*) AS n FROM sqlite_master WHERE name='UserBonuses'").get().n, 0);
  assert.equal(sqlite.prepare('SELECT COUNT(*) AS n FROM Bonuses').get().n, 3);
  await createTables(db);
  assert.equal(sqlite.prepare('PRAGMA user_version').get().user_version, 10);
  assert.equal(sqlite.prepare('SELECT COUNT(*) AS n FROM Bonuses').get().n, 3);
  const bonus = sqlite.prepare('SELECT * FROM UserBonuses WHERE userId=1').get();
  assert.equal(bonus.legacyBonusId, 101);
  assert.equal(bonus.bonusAmount, '12.5');
  assert.ok(bonus.cloudId);
  assert.equal(sqlite.prepare(
    "SELECT COUNT(*) AS n FROM phase5_sync_conflicts WHERE userId=1 AND conflictType='legacy_bonus_mapping'"
  ).get().n, 1);
  assert.equal(sqlite.prepare('SELECT COUNT(*) AS n FROM BalanceLedgerEntries').get().n, 0);
  assert.throws(() => sqlite.prepare(`
    INSERT INTO UserBonuses(userId,userBookieId,bonusType,bonusAmount,timestamp)
    VALUES (2,?,'bad','1','x')
  `).run(bonus.userBookieId), /owner mismatch/);

  const calls = [];
  let lost = false;
  const pushClient = {
    auth: { getUser: async () => ({ data: { user: { id: cloudA } } }) },
    rpc: async (_name, args) => {
      calls.push(args);
      if (args.p_entity_type === 'user_bonus' && !lost) {
        lost = true;
        return { error: new Error('simulated lost response') };
      }
      return { data: {
        operation_id: args.p_operation_id, entity_type: args.p_entity_type,
        entity_id: args.p_entity_id, revision: 1,
      } };
    },
  };
  assert.equal((await pushPhase5Data(db, pushClient, 1, cloudA)).failed, 1);
  assert.deepEqual(calls.map((row) => row.p_entity_type), ['user_bookie', 'user_bonus']);
  const firstBonusOp = calls[1];
  assert.equal(firstBonusOp.p_payload.bonus_amount, '12.5');
  assert.equal((await pushPhase5Data(db, pushClient, 1, cloudA)).failed, 0);
  assert.equal(calls[2].p_operation_id, firstBonusOp.p_operation_id);
  assert.equal(sqlite.prepare(
    "SELECT COUNT(*) AS n FROM sync_outbox WHERE ownerUserId=2 AND status='acked'"
  ).get().n, 0);
  sqlite.prepare("INSERT INTO UserBookies(userId,bookieKey,bookieNameSnapshot) VALUES(4,'test:deferred','Deferred')").run();
  sqlite.prepare("UPDATE sync_outbox SET status='failed', nextAttemptAt='2999-01-01T00:00:00Z' WHERE ownerUserId=4").run();
  let deferredCalls = 0;
  const deferred = await pushPhase5Data(db, {
    auth: { getUser: async () => ({ data: { user: { id: cloudD } } }) },
    rpc: async () => { deferredCalls++; throw new Error('must not upload dependent records'); },
  }, 4, cloudD);
  assert.equal(deferredCalls, 0);
  assert.equal(deferred.blocked[0].entityType, 'user_bookie');

  const page = [
    { change_id: '1', entity_type: 'user_bookie', entity_id: remoteBookie, revision: '1', deleted_at: null,
      record: { id: remoteBookie, user_id: cloudC, revision: '1', bookie_key: 'remote:unavailable',
        display_name: 'Unavailable catalog', deleted_at: null } },
    { change_id: '2', entity_type: 'user_bonus', entity_id: remoteBonus, revision: '1', deleted_at: null,
      record: { id: remoteBonus, user_id: cloudC, revision: '1', user_bookie_id: remoteBookie,
        bonus_type: 'free-bet', bonus_amount: '123456789012345.678901',
        occurred_at: 'preserved legacy timestamp', description: 'cloud bonus', deleted_at: null } },
  ];
  let changes = page;
  const pullClient = {
    auth: { getUser: async () => ({ data: { user: { id: cloudC } } }) },
    rpc: async () => ({ data: { cloud_user_id: cloudC, changes } }),
  };
  assert.equal((await pullHistory(db, pullClient, 3, cloudC)).cursor, '2');
  const restored = sqlite.prepare('SELECT * FROM UserBonuses WHERE cloudId=?').get(remoteBonus);
  assert.equal(restored.bonusAmount, '123456789012345.678901');
  assert.equal(sqlite.prepare('SELECT bookieId FROM UserBookies WHERE cloudId=?').get(remoteBookie).bookieId, null);
  assert.equal(sqlite.prepare('SELECT COUNT(*) AS n FROM Bonuses WHERE userId=3').get().n, 0);
  assert.equal(sqlite.prepare('SELECT COUNT(*) AS n FROM BalanceLedgerEntries').get().n, 0);
  assert.equal(sqlite.prepare("SELECT COUNT(*) AS n FROM sync_outbox WHERE ownerUserId=3").get().n, 0);
  changes = [
    { ...page[1], change_id: '3', revision: '2', record: { ...page[1].record, revision: '2', description: 'must roll back' } },
    { ...page[1], change_id: '4', entity_id: 'c0ffee00-0000-4000-8000-000000000086',
      record: { ...page[1].record, id: 'c0ffee00-0000-4000-8000-000000000086',
        user_bookie_id: 'c0ffee00-0000-4000-8000-000000000087' } },
  ];
  await assert.rejects(pullHistory(db, pullClient, 3, cloudC), /association is missing/);
  assert.equal(sqlite.prepare('SELECT description FROM UserBonuses WHERE cloudId=?').get(remoteBonus).description, 'cloud bonus');
  changes = [{ ...page[1], change_id: '3', revision: '2',
    record: { ...page[1].record, user_id: cloudB, revision: '2' } }];
  await assert.rejects(pullHistory(db, pullClient, 3, cloudC), /account-owned/);
  sqlite.prepare('UPDATE UserBonuses SET description=? WHERE cloudId=?').run('pending local edit', remoteBonus);
  changes = [{ ...page[1], change_id: '3', revision: '2',
    record: { ...page[1].record, revision: '2', description: 'remote edit' } }];
  await assert.rejects(pullHistory(db, pullClient, 3, cloudC), /pending local edit/);
  assert.equal(sqlite.prepare('SELECT description FROM UserBonuses WHERE cloudId=?').get(remoteBonus).description, 'pending local edit');
  sqlite.prepare("UPDATE sync_outbox SET status='acked' WHERE ownerUserId=3 AND entityType='user_bonus'").run();
  changes = [{ change_id: '3', entity_type: 'user_bonus', entity_id: remoteBonus, revision: '2',
    deleted_at: '2026-01-01T00:00:00Z', record: null }];
  assert.equal((await pullHistory(db, pullClient, 3, cloudC)).cursor, '3');
  assert.equal(sqlite.prepare('SELECT deletedAt FROM UserBonuses WHERE cloudId=?').get(remoteBonus).deletedAt,
    '2026-01-01T00:00:00Z');

  sqlite.close();
  sqlite = new DatabaseSync(filename);
  db = wrap(sqlite);
  const pendingBefore = sqlite.prepare('SELECT COUNT(*) AS n FROM sync_outbox').get().n;
  await createTables(db);
  assert.equal(sqlite.prepare('SELECT COUNT(*) AS n FROM sync_outbox').get().n, pendingBefore);
  assert.equal(sqlite.prepare('SELECT cloudId FROM UserBonuses WHERE legacyBonusId=101').get().cloudId, bonus.cloudId);
  assert.equal(sqlite.prepare('SELECT COUNT(*) AS n FROM Bonuses').get().n, 3);
  console.log('PASS: Bonus v9 upgrade, durable owner-scoped push, unmapped restore, tombstone and reopening.');
} finally {
  sqlite?.close();
  rmSync(directory, { recursive: true, force: true });
}
