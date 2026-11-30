import { confirmBetResults } from '../dbHelpers';
import { insertBetSlipResult } from '@/db/betslips/BetSlipsResults';
import { insertLegResult } from '@/db/betslips/LegsResults';
import { insertParticipantBetResult } from '@/db/betslips/ParticipantBetsResults';
import { getBalanceByUser } from '@/db/user-specific/Balance';
import { recordBetSettlementCredit } from '@/db/user-specific/BalanceLedger';

jest.mock('@/db/betslips/BetSlipsResults', () => ({
    insertBetSlipResult: jest.fn(),
}));
jest.mock('@/db/betslips/LegsResults', () => ({
    insertLegResult: jest.fn(),
}));
jest.mock('@/db/betslips/ParticipantBetsResults', () => ({
    insertParticipantBetResult: jest.fn(),
}));
jest.mock('@/db/user-specific/Balance', () => ({
    getBalanceByUser: jest.fn(),
}));
jest.mock('@/db/user-specific/BalanceLedger', () => ({
    recordBetSettlementCredit: jest.fn(),
}));

const makeDb = (existingResults = []) => ({
    withTransactionAsync: async (callback) => callback(),
    getFirstAsync: jest.fn().mockResolvedValue({ id: 8 }),
    getAllAsync: jest.fn().mockResolvedValue(existingResults),
});

beforeEach(() => {
    jest.clearAllMocks();
    getBalanceByUser.mockResolvedValue([{ bookieId: 10, balance: 115 }]);
});

it('records a win once and credits its persisted settlement movement', async () => {
    const db = makeDb();
    const slip = {
        id: 8,
        result: true,
        bets: [{ id: 9, result: true, legs: [{ legId: 11, result: 1 }] }],
    };

    await expect(confirmBetResults(db, slip, { id: 1 })).resolves.toEqual([
        { bookieId: 10, balance: 115 },
    ]);

    expect(insertLegResult).toHaveBeenCalledWith(db, 11, 1);
    expect(insertParticipantBetResult).toHaveBeenCalledWith(db, 9, 1);
    expect(insertBetSlipResult).toHaveBeenCalledWith(db, 8, 1);
    expect(recordBetSettlementCredit).toHaveBeenCalledWith(db, {
        userId: 1,
        betSlipId: 8,
        outcome: 'won',
    });
});

it('classifies an all-pushed slip as a push and records the stake refund', async () => {
    const db = makeDb();
    const slip = {
        id: 8,
        result: false,
        bets: [{ id: 9, result: false, legs: [{ legId: 11, result: -1 }] }],
    };

    await confirmBetResults(db, slip, { id: 1 });

    expect(insertParticipantBetResult).toHaveBeenCalledWith(db, 9, -1);
    expect(insertBetSlipResult).toHaveBeenCalledWith(db, 8, -1);
    expect(recordBetSettlementCredit).toHaveBeenCalledWith(db, {
        userId: 1,
        betSlipId: 8,
        outcome: 'push',
    });
});

it('records a lost slip settlement even though it has no balance credit', async () => {
    const db = makeDb();
    const slip = {
        id: 8,
        result: false,
        bets: [{ id: 9, result: false, legs: [{ legId: 11, result: 0 }] }],
    };

    await confirmBetResults(db, slip, { id: 1 });

    expect(insertParticipantBetResult).toHaveBeenCalledWith(db, 9, 0);
    expect(insertBetSlipResult).toHaveBeenCalledWith(db, 8, 0);
    expect(recordBetSettlementCredit).toHaveBeenCalledWith(db, {
        userId: 1,
        betSlipId: 8,
        outcome: 'lost',
    });
});

it('treats a repeated identical settlement as a no-op', async () => {
    const db = makeDb([{ result: '1' }]);
    const slip = {
        id: 8,
        result: true,
        bets: [{ id: 9, result: true, legs: [{ legId: 11, result: 1 }] }],
    };

    await confirmBetResults(db, slip, { id: 1 });

    expect(insertLegResult).not.toHaveBeenCalled();
    expect(insertParticipantBetResult).not.toHaveBeenCalled();
    expect(insertBetSlipResult).not.toHaveBeenCalled();
    expect(recordBetSettlementCredit).not.toHaveBeenCalled();
    expect(getBalanceByUser).toHaveBeenCalledWith(db, 1);
});

it('rejects a conflicting prior settlement without another ledger credit', async () => {
    const db = makeDb([{ result: '0' }]);
    const slip = {
        id: 8,
        result: true,
        bets: [{ id: 9, result: true, legs: [{ legId: 11, result: 1 }] }],
    };

    const errorLog = jest.spyOn(console, 'error').mockImplementation(() => {});
    try {
        await expect(confirmBetResults(db, slip, { id: 1 })).rejects.toThrow(
            'Bet slip already has a conflicting or duplicated settlement.'
        );
        expect(recordBetSettlementCredit).not.toHaveBeenCalled();
    } finally {
        errorLog.mockRestore();
    }
});
