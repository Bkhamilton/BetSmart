import { insertBetSlipResult } from '@/db/betslips/BetSlipsResults';
import { insertLegResult } from '@/db/betslips/LegsResults';
import { insertParticipantBetResult } from '@/db/betslips/ParticipantBetsResults';
import { getBalanceByUser } from '@/db/user-specific/Balance';
import { recordBetSettlementCredit } from '@/db/user-specific/BalanceLedger';

const settlementResult = (value, label) => {
    if (value === true) return 1;
    if (value === false) return 0;
    if (value === -1 || value === 0 || value === 1) return value;
    if (value === '-1' || value === '0' || value === '1') return Number(value);
    throw new Error(`${label} must be won (1), lost (0), or pushed (-1).`);
};

export const confirmBetResults = async (db, betSlip, user) => {
    try {
        if (!user?.id || !betSlip?.id) {
            throw new Error('A user and persisted bet slip are required to confirm a settlement.');
        }
        const allLegs = (betSlip.bets || []).flatMap((bet) => bet.legs || []);
        if (allLegs.length === 0) {
            throw new Error('Every leg must have a supported resolved result before settlement.');
        }
        const legResults = allLegs.map((leg) => settlementResult(leg.result, 'Leg result'));
        const allLegsPushed = legResults.every((result) => result === -1);
        const slipResult = allLegsPushed
            ? -1
            : settlementResult(betSlip.result, 'Slip result');
        let latestBalances;

        await db.withTransactionAsync(async () => {
            const persistedSlip = await db.getFirstAsync(
                'SELECT id FROM BetSlips WHERE id = ? AND userId = ?',
                [betSlip.id, user.id]
            );
            if (!persistedSlip) throw new Error('Bet slip does not belong to the active user.');

            const existingResults = await db.getAllAsync(
                'SELECT result FROM BetSlipsResults WHERE betSlipId = ?',
                [betSlip.id]
            );
            if (existingResults.length > 0) {
                if (existingResults.length === 1 && Number(existingResults[0].result) === slipResult) {
                    latestBalances = await getBalanceByUser(db, user.id);
                    return;
                }
                throw new Error('Bet slip already has a conflicting or duplicated settlement.');
            }

            for (const bet of betSlip.bets) {
                for (const leg of bet.legs) {
                    await insertLegResult(db, leg.legId, settlementResult(leg.result, 'Leg result'));
                }
                const participantLegs = bet.legs || [];
                const participantResult = participantLegs.length > 0
                    && participantLegs.every((leg) => settlementResult(leg.result, 'Leg result') === -1)
                    ? -1
                    : settlementResult(bet.result, 'Participant result');
                await insertParticipantBetResult(db, bet.id, participantResult);
            }

            await insertBetSlipResult(db, betSlip.id, slipResult);

            await recordBetSettlementCredit(db, {
                userId: user.id,
                betSlipId: betSlip.id,
                outcome: slipResult === 1 ? 'won' : slipResult === -1 ? 'push' : 'lost',
            });
            latestBalances = await getBalanceByUser(db, user.id);
        });
        return latestBalances;
    } catch (error) {
        console.error('Error saving bet results:', error);
        throw error;
    }
};