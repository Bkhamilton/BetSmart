import {
    appendBalanceLedgerEntry,
    recordBetSettlementCredit,
    recordBetDeletionRefund,
    recordWagerDebit,
} from '@/db/user-specific/BalanceLedger';

const makeDatabase = (startingBalance = 100) => {
    const userBookie = {
        id: 5,
        userId: 1,
        bookieId: 10,
        cloudId: '00000000-0000-4000-8000-000000000005',
        syncBlocked: null,
        deletedAt: null,
    };
    const slips = {
        20: {
            id: 20, userId: 1, bookieId: 10, betAmount: 10, winnings: 25,
            cloudId: '00000000-0000-4000-8000-000000000020',
            date: '2026-11-28T10:00:00.000Z',
        },
        21: {
            id: 21, userId: 1, bookieId: 10, betAmount: 5, winnings: 10.5,
            cloudId: '00000000-0000-4000-8000-000000000021',
            date: '2026-11-28T10:01:00.000Z',
        },
    };
    const entries = [{
        userId: 1,
        userBookieId: 5,
        entryType: 'opening_balance',
        kind: 'adjustment',
        amount: String(Math.abs(startingBalance)),
        balanceDelta: String(startingBalance),
        currencyCode: null,
        occurredAt: '2026-11-28T09:00:00.000Z',
        idempotencyKey: 'opening:1:10',
        sourceType: 'test_opening',
        sourceId: '10',
    }];
    const settlementResults = [];
    let balance = startingBalance;
    let uuidCounter = 1;

    return {
        entries,
        getBalance: () => balance,
        setSettlementResult: (result) => settlementResults.push({ result }),
        getFirstAsync: jest.fn(async (sql, params = []) => {
            if (sql.includes('FROM BetSlips WHERE id = ?')) return slips[params[0]] ?? null;
            if (sql.includes('FROM BalanceLedgerEntries WHERE userId = ? AND idempotencyKey = ?')) {
                return entries.find((entry) => entry.userId === params[0]
                    && entry.idempotencyKey === params[1]) ?? null;
            }
            if (sql.includes('AS id')) {
                const suffix = String(uuidCounter++).padStart(12, '0');
                return { id: `00000000-0000-4000-8000-${suffix}` };
            }
            return null;
        }),
        getAllAsync: jest.fn(async (sql) => {
            if (sql.includes('FROM UserBookies WHERE userId = ? AND bookieId = ?')) return [userBookie];
            if (sql.includes('SELECT rowid, balance FROM Balance')) return [{ rowid: 1, balance }];
            if (sql.includes('FROM BetSlipsResults WHERE betSlipId = ?')) return settlementResults;
            if (sql.includes('SELECT balanceDelta, currencyCode')
                && sql.includes('FROM BalanceLedgerEntries')) {
                return entries.map((entry) => ({
                    balanceDelta: entry.balanceDelta,
                    currencyCode: entry.currencyCode,
                }));
            }
            return [];
        }),
        runAsync: jest.fn(async (sql, params = []) => {
            if (sql.includes('INSERT INTO BalanceLedgerEntries')) {
                entries.push({
                    userId: params[0],
                    userBookieId: params[1],
                    cloudId: params[2],
                    entryType: params[3],
                    kind: params[4],
                    amount: params[5],
                    balanceDelta: params[6],
                    currencyCode: params[7],
                    occurredAt: params[8],
                    description: params[9],
                    idempotencyKey: params[10],
                    sourceType: params[11],
                    sourceId: params[12],
                });
            } else if (sql.includes('UPDATE Balance SET balance = ?')) {
                balance = params[0];
            }
            return { changes: 1 };
        }),
    };
};

it('writes wager debits with the explicit wager type and stable slip identity', async () => {
    const db = makeDatabase();

    await recordWagerDebit(db, { userId: 1, betSlipId: 20 });

    expect(db.entries).toHaveLength(2);
    expect(db.entries[1]).toMatchObject({
        entryType: 'wager',
        kind: 'adjustment',
        amount: '10',
        balanceDelta: '-10',
        idempotencyKey: 'bet_slip:00000000-0000-4000-8000-000000000020:wager',
        sourceType: 'bet_wager',
        sourceId: '00000000-0000-4000-8000-000000000020',
    });
    expect(db.getBalance()).toBe(90);
});

it('writes win payouts as settlement and push/deletion credits as refunds', async () => {
    const db = makeDatabase();

    await recordWagerDebit(db, { userId: 1, betSlipId: 20 });
    await recordBetSettlementCredit(db, {
        userId: 1, betSlipId: 20, outcome: 'won',
        occurredAt: '2026-11-28T10:02:00.000Z',
    });
    await recordWagerDebit(db, { userId: 1, betSlipId: 21 });
    await recordBetSettlementCredit(db, {
        userId: 1, betSlipId: 21, outcome: 'push',
        occurredAt: '2026-11-28T10:03:00.000Z',
    });

    expect(db.entries.slice(1).map((entry) => entry.entryType)).toEqual([
        'wager', 'settlement', 'wager', 'refund',
    ]);
    expect(db.entries[2]).toMatchObject({
        kind: 'adjustment',
        amount: '25',
        balanceDelta: '25',
        sourceType: 'bet_settlement_win',
    });
    expect(db.entries[4]).toMatchObject({
        kind: 'adjustment',
        amount: '5',
        balanceDelta: '5',
        sourceType: 'bet_settlement_push',
    });
    expect(db.getBalance()).toBe(115);
});

it('writes an idempotent zero-delta settlement event for a loss', async () => {
    const db = makeDatabase();

    await recordBetSettlementCredit(db, {
        userId: 1, betSlipId: 20, outcome: 'lost',
        occurredAt: '2026-11-28T10:04:00.000Z',
    });
    await recordBetSettlementCredit(db, {
        userId: 1, betSlipId: 20, outcome: 'lost',
        occurredAt: '2026-11-28T10:04:00.000Z',
    });

    expect(db.entries).toHaveLength(2);
    expect(db.entries[1]).toMatchObject({
        entryType: 'settlement',
        kind: 'adjustment',
        amount: '0',
        balanceDelta: '0',
        idempotencyKey: 'bet_slip:00000000-0000-4000-8000-000000000020:settlement',
        sourceType: 'bet_settlement_loss',
        sourceId: '00000000-0000-4000-8000-000000000020',
    });
    expect(db.getBalance()).toBe(100);
});

it('rejects zero settlement or refund deltas unless the event is a lost settlement', async () => {
    const db = makeDatabase();
    const base = {
        userId: 1,
        bookieId: 10,
        kind: 'adjustment',
        amount: '0',
        balanceDelta: '0',
        occurredAt: '2026-11-28T10:04:00.000Z',
        idempotencyKey: 'test:zero',
    };

    await expect(appendBalanceLedgerEntry(db, {
        ...base,
        entryType: 'settlement',
        sourceType: 'bet_settlement_win',
    })).rejects.toThrow('A zero settlement is valid only for a lost bet');
    await expect(appendBalanceLedgerEntry(db, {
        ...base,
        entryType: 'refund',
        sourceType: 'bet_settlement_push',
    })).rejects.toThrow('Refund events must credit');
});

it('records a wager when the tracked sportsbook balance is already negative', async () => {
    const db = makeDatabase(-5);

    await recordWagerDebit(db, { userId: 1, betSlipId: 20 });

    expect(db.entries[1]).toMatchObject({
        entryType: 'wager',
        amount: '10',
        balanceDelta: '-10',
    });
    expect(db.getBalance()).toBe(-15);
});

it('uses the refund event type for an existing bet-deletion stake refund', async () => {
    const db = makeDatabase();

    await recordBetDeletionRefund(db, { userId: 1, betSlipId: 20 });

    expect(db.entries[1]).toMatchObject({
        entryType: 'refund',
        kind: 'adjustment',
        amount: '10',
        balanceDelta: '10',
        idempotencyKey: 'bet_slip:00000000-0000-4000-8000-000000000020:deletion_refund',
        sourceType: 'bet_slip_deletion_refund',
    });
    expect(db.getBalance()).toBe(110);
});

it.each([
    ['pending', null, null, 0],
    ['lost', 0, 'lost', 0],
    ['won', 1, 'won', 25],
    ['pushed', -1, 'push', 10],
])('deleting and replaying a %s slip restores the pre-wager balance', async (
    _label, result, outcome, expectedPayout,
) => {
    const db = makeDatabase();
    await recordWagerDebit(db, { userId: 1, betSlipId: 20 });

    if (outcome) {
        await recordBetSettlementCredit(db, {
            userId: 1, betSlipId: 20, outcome,
            occurredAt: '2026-11-28T10:02:00.000Z',
        });
        db.setSettlementResult(result);
    }

    expect(db.getBalance()).toBe(90 + expectedPayout);
    await recordBetDeletionRefund(db, { userId: 1, betSlipId: 20 });
    expect(db.getBalance()).toBe(100);

    const reversal = db.entries.find((entry) => entry.idempotencyKey
        === 'bet_slip:00000000-0000-4000-8000-000000000020:deletion_settlement_reversal');
    if (outcome === 'won') {
        expect(reversal).toMatchObject({
            entryType: 'adjustment',
            amount: '25',
            balanceDelta: '-25',
            sourceType: 'bet_slip_deletion_win_reversal',
        });
    } else if (outcome === 'push') {
        expect(reversal).toMatchObject({
            entryType: 'adjustment',
            amount: '10',
            balanceDelta: '-10',
            sourceType: 'bet_slip_deletion_push_reversal',
        });
    } else {
        expect(reversal).toBeUndefined();
    }
    expect(db.entries.find((entry) => entry.idempotencyKey
        === 'bet_slip:00000000-0000-4000-8000-000000000020:wager').balanceDelta).toBe('-10');
    if (outcome) {
        expect(db.entries.find((entry) => entry.idempotencyKey
            === 'bet_slip:00000000-0000-4000-8000-000000000020:settlement').balanceDelta)
            .toBe(outcome === 'won' ? '25' : outcome === 'push' ? '10' : '0');
    }

    await recordBetDeletionRefund(db, { userId: 1, betSlipId: 20 });
    expect(db.getBalance()).toBe(100);
    expect(db.entries.filter((entry) => entry.idempotencyKey
        === 'bet_slip:00000000-0000-4000-8000-000000000020:deletion_refund')).toHaveLength(1);
    expect(db.entries.filter((entry) => entry.idempotencyKey
        === 'bet_slip:00000000-0000-4000-8000-000000000020:deletion_settlement_reversal')).toHaveLength(
        outcome === 'won' || outcome === 'push' ? 1 : 0
    );
});
