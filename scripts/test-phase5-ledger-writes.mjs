import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createTables } from '../api/sqlite/createTables.js';
import {
  recordBetSettlementCredit,
  recordBetDeletionRefund,
  recordCashMovement,
  recordOpeningBalance,
  recordWagerDebit,
  refreshUserBookieBalanceProjection,
} from '../db/user-specific/BalanceLedger.js';

const directory = mkdtempSync(join(tmpdir(), 'betsmart-ledger-writes-'));
const sqlite = new DatabaseSync(join(directory, 'ledger.db'));
const db = {
  execAsync: async sql => sqlite.exec(sql),
  getFirstAsync: async (sql, parameters = []) => sqlite.prepare(sql).get(...parameters),
  getAllAsync: async (sql, parameters = []) => sqlite.prepare(sql).all(...parameters),
  runAsync: async (sql, parameters = []) => {
    const result = sqlite.prepare(sql).run(...parameters);
    return { ...result, lastInsertRowId: Number(result.lastInsertRowid) };
  },
  withTransactionAsync: async callback => {
    sqlite.exec('BEGIN');
    try {
      await callback();
      sqlite.exec('COMMIT');
    } catch (error) {
      sqlite.exec('ROLLBACK');
      throw error;
    }
  },
};

const balance = () => sqlite.prepare(
  'SELECT balance FROM Balance WHERE userID = 1 AND bookieId = 10'
).get()?.balance;
const ledger = () => sqlite.prepare(`
  SELECT entryType, kind, amount, balanceDelta, currencyCode, idempotencyKey, sourceType, sourceId
  FROM BalanceLedgerEntries
  WHERE userId = 1
  ORDER BY id
`).all();

try {
  sqlite.exec('PRAGMA foreign_keys = ON');
  await createTables(db);
  sqlite.prepare('INSERT INTO Users(id, name, email, username) VALUES(1, ?, ?, ?)').run(
    'Ledger Test', 'ledger@example.test', 'ledger-test'
  );
  sqlite.prepare('INSERT INTO Bookies(id, name, description) VALUES(10, ?, ?)').run(
    'Ledger Sports', ''
  );
  sqlite.prepare('INSERT INTO BetFormats(id, formatName, description) VALUES(1, ?, ?)').run(
    'Single', ''
  );
  sqlite.prepare('INSERT INTO Balance(bookieId, balance, userID) VALUES(10, 100, 1)').run();

  await db.withTransactionAsync(async () => {
    await recordOpeningBalance(db, { userId: 1, bookieId: 10, balance: '100' });
  });
  assert.equal(balance(), 100);

  await db.withTransactionAsync(async () => {
    await recordCashMovement(db, {
      userId: 1, bookieId: 10, transactionType: 'Deposit', amount: '20.25',
      timestamp: '2026-11-28T10:00:00.000Z', description: 'test deposit',
    });
  });
  assert.equal(balance(), 120.25);
  assert.equal(sqlite.prepare('SELECT COUNT(*) AS n FROM Transactions').get().n, 1);

  await db.withTransactionAsync(async () => {
    await recordCashMovement(db, {
      userId: 1, bookieId: 10, transactionType: 'Withdraw', amount: '5.25',
      timestamp: '2026-11-28T10:01:00.000Z', description: 'test withdrawal',
    });
  });
  assert.equal(balance(), 115);
  assert.equal(sqlite.prepare('SELECT COUNT(*) AS n FROM Transactions').get().n, 2);

  await assert.rejects(db.withTransactionAsync(async () => {
    await recordCashMovement(db, {
      userId: 1, bookieId: 10, transactionType: 'Withdraw', amount: '999',
      timestamp: '2026-11-28T10:02:00.000Z',
    });
  }), /negative/);
  assert.equal(balance(), 115);
  assert.equal(sqlite.prepare('SELECT COUNT(*) AS n FROM Transactions').get().n, 2);

  const slipId = sqlite.prepare(`
    INSERT INTO BetSlips(formatId, date, odds, betAmount, winnings, userId, bookieId)
    VALUES(1, ?, ?, ?, ?, 1, 10)
  `).run('2026-11-28T10:03:00.000Z', '+150', 10, '25').lastInsertRowid;
  const slip = sqlite.prepare('SELECT cloudId FROM BetSlips WHERE id = ?').get(Number(slipId));
  assert.ok(slip.cloudId);

  await db.withTransactionAsync(async () => {
    await recordWagerDebit(db, { userId: 1, betSlipId: Number(slipId) });
  });
  assert.equal(balance(), 105);
  const wagerEntry = sqlite.prepare(`
    SELECT * FROM BalanceLedgerEntries WHERE idempotencyKey = ?
  `).get(`bet_slip:${slip.cloudId}:wager`);
  assert.equal(wagerEntry.entryType, 'wager');
  assert.equal(wagerEntry.kind, 'adjustment');
  assert.equal(wagerEntry.amount, '10');
  assert.equal(wagerEntry.balanceDelta, '-10');
  assert.equal(wagerEntry.sourceType, 'bet_wager');
  assert.equal(wagerEntry.sourceId, slip.cloudId);

  // A replay of the same stable slip event is a no-op.
  await db.withTransactionAsync(async () => {
    await recordWagerDebit(db, { userId: 1, betSlipId: Number(slipId) });
  });
  assert.equal(balance(), 105);

  await db.withTransactionAsync(async () => {
    await recordBetSettlementCredit(db, {
      userId: 1, betSlipId: Number(slipId), outcome: 'won',
      occurredAt: '2026-11-28T10:04:00.000Z',
    });
  });
  assert.equal(balance(), 130);
  assert.equal(
    sqlite.prepare('SELECT entryType FROM BalanceLedgerEntries WHERE idempotencyKey = ?')
      .get(`bet_slip:${slip.cloudId}:settlement`).entryType,
    'settlement'
  );
  await db.withTransactionAsync(async () => {
    await recordBetSettlementCredit(db, {
      userId: 1, betSlipId: Number(slipId), outcome: 'won',
      occurredAt: '2026-11-28T10:04:00.000Z',
    });
  });
  assert.equal(balance(), 130);

  const pushSlipId = sqlite.prepare(`
    INSERT INTO BetSlips(formatId, date, odds, betAmount, winnings, userId, bookieId)
    VALUES(1, ?, ?, ?, ?, 1, 10)
  `).run('2026-11-28T10:05:00.000Z', '+110', 5, '10.5').lastInsertRowid;
  await db.withTransactionAsync(async () => {
    await recordWagerDebit(db, { userId: 1, betSlipId: Number(pushSlipId) });
    await recordBetSettlementCredit(db, {
      userId: 1, betSlipId: Number(pushSlipId), outcome: 'push',
      occurredAt: '2026-11-28T10:06:00.000Z',
    });
  });
  assert.equal(balance(), 130);
  const pushCloudId = sqlite.prepare('SELECT cloudId FROM BetSlips WHERE id = ?')
    .get(Number(pushSlipId)).cloudId;
  assert.equal(
    sqlite.prepare('SELECT entryType FROM BalanceLedgerEntries WHERE idempotencyKey = ?')
      .get(`bet_slip:${pushCloudId}:settlement`).entryType,
    'refund'
  );

  const beforeRollback = {
    balance: balance(),
    transactions: sqlite.prepare('SELECT COUNT(*) AS n FROM Transactions').get().n,
    entries: sqlite.prepare('SELECT COUNT(*) AS n FROM BalanceLedgerEntries').get().n,
  };
  await assert.rejects(db.withTransactionAsync(async () => {
    await recordCashMovement(db, {
      userId: 1, bookieId: 10, transactionType: 'Deposit', amount: '3',
      timestamp: '2026-11-28T10:07:00.000Z',
    });
    throw new Error('forced rollback');
  }), /forced rollback/);
  assert.deepEqual({
    balance: balance(),
    transactions: sqlite.prepare('SELECT COUNT(*) AS n FROM Transactions').get().n,
    entries: sqlite.prepare('SELECT COUNT(*) AS n FROM BalanceLedgerEntries').get().n,
  }, beforeRollback);

  const events = ledger();
  assert.deepEqual(events.map((event) => event.balanceDelta), [
    '100', '20.25', '-5.25', '-10', '25', '-5', '5',
  ]);
  assert.ok(events.every((event) => event.currencyCode === null));
  assert.equal(
    sqlite.prepare('SELECT balance FROM DerivedUserBookieBalances WHERE userId = 1').get().balance,
    130
  );

  sqlite.prepare('INSERT INTO Bookies(id, name, description) VALUES(11, ?, ?)').run(
    'Negative Ledger Test', ''
  );
  sqlite.prepare('INSERT INTO Balance(bookieId, balance, userID) VALUES(11, -5, 1)').run();
  await db.withTransactionAsync(async () => {
    await recordOpeningBalance(db, { userId: 1, bookieId: 11, balance: '-5' });
  });
  const lossSlipId = sqlite.prepare(`
    INSERT INTO BetSlips(formatId, date, odds, betAmount, winnings, userId, bookieId)
    VALUES(1, ?, ?, ?, ?, 1, 11)
  `).run('2026-11-28T10:08:00.000Z', '+100', 10, '20').lastInsertRowid;
  await db.withTransactionAsync(async () => {
    await recordWagerDebit(db, { userId: 1, betSlipId: Number(lossSlipId) });
  });
  assert.equal(sqlite.prepare(
    'SELECT balance FROM Balance WHERE userID = 1 AND bookieId = 11'
  ).get().balance, -15);
  await db.withTransactionAsync(async () => {
    await recordBetSettlementCredit(db, {
      userId: 1, betSlipId: Number(lossSlipId), outcome: 'lost',
      occurredAt: '2026-11-28T10:09:00.000Z',
    });
  });
  const lossCloudId = sqlite.prepare('SELECT cloudId FROM BetSlips WHERE id = ?')
    .get(Number(lossSlipId)).cloudId;
  sqlite.prepare('INSERT INTO BetSlipsResults(betSlipId, result) VALUES(?, 0)')
    .run(Number(lossSlipId));
  await db.withTransactionAsync(async () => {
    await recordBetDeletionRefund(db, { userId: 1, betSlipId: Number(lossSlipId) });
  });
  await db.withTransactionAsync(async () => {
    await recordBetDeletionRefund(db, { userId: 1, betSlipId: Number(lossSlipId) });
  });
  assert.equal(sqlite.prepare(
    'SELECT balance FROM Balance WHERE userID = 1 AND bookieId = 11'
  ).get().balance, -5);
  assert.equal(sqlite.prepare(`
    SELECT COUNT(*) AS n FROM BalanceLedgerEntries
    WHERE userId = 1 AND idempotencyKey = ?
  `).get(`bet_slip:${lossCloudId}:deletion_refund`).n, 1);

  const lossSettlement = sqlite.prepare(
    'SELECT * FROM BalanceLedgerEntries WHERE idempotencyKey = ?'
  ).get(`bet_slip:${lossCloudId}:settlement`);
  assert.equal(lossSettlement.entryType, 'settlement');
  assert.equal(lossSettlement.amount, '0');
  assert.equal(lossSettlement.balanceDelta, '0');
  assert.equal(lossSettlement.sourceType, 'bet_settlement_loss');

  // Exercise the real SQLite transaction, including deletion and rollback.
  for (const [index, outcome, result, credit] of [
    [0, null, null, 0],
    [1, 'lost', 0, 0],
    [2, 'won', 1, 25],
    [3, 'push', -1, 10],
  ]) {
    const id = Number(sqlite.prepare(`
      INSERT INTO BetSlips(formatId, date, odds, betAmount, winnings, userId, bookieId)
      VALUES(1, ?, '+150', 10, 25, 1, 11)
    `).run(`2026-11-28T11:0${index}:00.000Z`).lastInsertRowid);
    const cloudId = sqlite.prepare('SELECT cloudId FROM BetSlips WHERE id = ?').get(id).cloudId;
    await db.withTransactionAsync(async () => {
      await recordWagerDebit(db, { userId: 1, betSlipId: id });
      if (outcome) {
        await recordBetSettlementCredit(db, {
          userId: 1, betSlipId: id, outcome, occurredAt: '2026-11-28T12:00:00.000Z',
        });
        sqlite.prepare('INSERT INTO BetSlipsResults(betSlipId, result) VALUES(?, ?)')
          .run(id, result);
      }
    });
    const trackedBalance = () => sqlite.prepare(
      'SELECT balance FROM Balance WHERE userID = 1 AND bookieId = 11'
    ).get().balance;
    const eventsForSlip = () => sqlite.prepare(`
      SELECT idempotencyKey, entryType, amount, balanceDelta, sourceType
      FROM BalanceLedgerEntries WHERE userId = 1 AND sourceId = ? ORDER BY id
    `).all(cloudId).map(row => ({ ...row }));
    const beforeDelete = eventsForSlip();
    assert.equal(trackedBalance(), -15 + credit);

    await assert.rejects(db.withTransactionAsync(async () => {
      await recordBetDeletionRefund(db, { userId: 1, betSlipId: id });
      sqlite.prepare('DELETE FROM BetSlipsResults WHERE betSlipId = ?').run(id);
      sqlite.prepare('DELETE FROM BetSlips WHERE id = ? AND userId = 1').run(id);
      throw new Error('forced deletion rollback');
    }), /forced deletion rollback/);
    assert.equal(trackedBalance(), -15 + credit);
    assert.deepEqual(eventsForSlip(), beforeDelete);
    assert.ok(sqlite.prepare('SELECT id FROM BetSlips WHERE id = ?').get(id));

    await db.withTransactionAsync(async () => {
      await recordBetDeletionRefund(db, { userId: 1, betSlipId: id });
      // Replaying the event writer while the slip still exists is a no-op.
      await recordBetDeletionRefund(db, { userId: 1, betSlipId: id });
      sqlite.prepare('DELETE FROM BetSlipsResults WHERE betSlipId = ?').run(id);
      sqlite.prepare('DELETE FROM BetSlips WHERE id = ? AND userId = 1').run(id);
    });
    assert.equal(trackedBalance(), -5);
    const afterDelete = eventsForSlip();
    assert.deepEqual(afterDelete.slice(0, beforeDelete.length), beforeDelete);
    const added = afterDelete.slice(beforeDelete.length);
    assert.deepEqual(added.map(event => event.balanceDelta),
      credit ? [String(-credit), '10'] : ['10']);
    assert.deepEqual(added.map(event => event.idempotencyKey), credit
      ? [`bet_slip:${cloudId}:deletion_settlement_reversal`, `bet_slip:${cloudId}:deletion_refund`]
      : [`bet_slip:${cloudId}:deletion_refund`]);
    assert.equal(sqlite.prepare('SELECT id FROM BetSlips WHERE id = ?').get(id), undefined);
  }

  // A pulled association can be mapped even before its Balance cache exists.
  sqlite.prepare('INSERT INTO Bookies(id, name, description) VALUES(12, ?, ?)').run('Restore Test', '');
  const mappedId = Number(sqlite.prepare(`
    INSERT INTO UserBookies(userId, bookieId, bookieKey, bookieNameSnapshot)
    VALUES(1, 12, 'name:restore test', 'Restore Test')
  `).run().lastInsertRowid);
  const unmappedId = Number(sqlite.prepare(`
    INSERT INTO UserBookies(userId, bookieId, bookieKey, bookieNameSnapshot)
    VALUES(1, NULL, 'name:unmapped test', 'Unmapped Test')
  `).run().lastInsertRowid);
  const insertPulled = sqlite.prepare(`
    INSERT INTO BalanceLedgerEntries
      (userId, userBookieId, entryType, kind, amount, balanceDelta,
       currencyCode, occurredAt, idempotencyKey, deletedAt)
    VALUES(1, ?, 'adjustment', 'adjustment', ?, ?, ?, '2026-11-28T12:00:00Z', ?, ?)
  `);
  insertPulled.run(mappedId, '0.1', '0.1', null, 'restore:1', null);
  insertPulled.run(mappedId, '0.2', '0.2', null, 'restore:2', null);
  insertPulled.run(mappedId, '99', '99', 'USD', 'restore:deleted', '2026-11-28T12:01:00Z');
  assert.deepEqual(await refreshUserBookieBalanceProjection(db, {
    userId: 1, userBookieId: unmappedId, createIfMissing: true,
  }), { status: 'unmapped', userBookieId: unmappedId, bookieId: null });
  await assert.rejects(refreshUserBookieBalanceProjection(db, {
    userId: 2, userBookieId: mappedId, createIfMissing: true,
  }), /not found for this user/);
  await assert.rejects(refreshUserBookieBalanceProjection(db, {
    userId: 1, userBookieId: mappedId,
  }), /projection row is missing/);
  await db.withTransactionAsync(async () => {
    assert.deepEqual(await refreshUserBookieBalanceProjection(db, {
      userId: 1, userBookieId: mappedId, createIfMissing: true,
    }), {
      status: 'created', userBookieId: mappedId, bookieId: 12,
      balance: '0.3', currencyCode: null, hasEntries: true,
    });
  });
  assert.equal(sqlite.prepare(
    'SELECT balance FROM Balance WHERE userID = 1 AND bookieId = 12'
  ).get().balance, 0.3);
  assert.equal((await refreshUserBookieBalanceProjection(db, {
    userId: 1, userBookieId: mappedId,
  })).status, 'updated');
  insertPulled.run(mappedId, '1', '1', 'USD', 'restore:mixed', null);
  await assert.rejects(refreshUserBookieBalanceProjection(db, {
    userId: 1, userBookieId: mappedId,
  }), /mixed currency/);
  assert.equal(sqlite.prepare(
    'SELECT balance FROM Balance WHERE userID = 1 AND bookieId = 12'
  ).get().balance, 0.3);
  sqlite.prepare('UPDATE BalanceLedgerEntries SET deletedAt = ? WHERE idempotencyKey = ?')
    .run('2026-11-28T12:02:00Z', 'restore:mixed');
  sqlite.prepare('INSERT INTO Balance(bookieId, balance, userID) VALUES(12, 100, 1)').run();
  await assert.rejects(refreshUserBookieBalanceProjection(db, {
    userId: 1, userBookieId: mappedId,
  }), /Multiple Balance projection rows/);
  sqlite.prepare('DELETE FROM Balance WHERE userID = 1 AND bookieId = 12 AND balance = 100').run();
  sqlite.prepare(`
    UPDATE BalanceLedgerEntries SET deletedAt = '2026-11-28T12:03:00Z'
    WHERE userId = 1 AND userBookieId = ?
  `).run(mappedId);
  assert.deepEqual(await refreshUserBookieBalanceProjection(db, {
    userId: 1, userBookieId: mappedId,
  }), {
    status: 'updated', userBookieId: mappedId, bookieId: 12,
    balance: '0', currencyCode: null, hasEntries: false,
  });

  console.log('PASS: Phase 5 local ledger writes are atomic, idempotent, and update the Balance projection.');
} finally {
  sqlite.close();
  rmSync(directory, { recursive: true, force: true });
}
