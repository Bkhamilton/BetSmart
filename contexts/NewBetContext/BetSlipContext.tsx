// app/contexts/NewBetContext/BetSlipContext.tsx
import React, { createContext, useState, useContext, ReactNode } from 'react';
import { createLeg, createBet, createBetSlip, updateBetSlip } from '@/contexts/NewBetContext/BetContext/betSlipHelpers';
import { UserContext } from '../UserContext';
import { GameContext } from './GameContext';
import { LeagueContext } from './LeagueContext';
import { BookieSelectionContext } from './BookieSelectionContext';
import { insertBetSlip } from '@/db/betslips/BetSlips';
import { insertParticipantBet } from '@/db/betslips/ParticipantBets';
import { insertLeg } from '@/db/betslips/Legs';
import { insertFullBetMarket } from '@/db/api/BetMarkets';
import { getBetFormat } from '@/db/bet-general/BetFormats';
import { getBetType } from '@/db/bet-general/BetTypes';
import { getBetMarketByLeg } from '@/db/api/BetMarkets';
import { getBalanceByUser } from '@/db/user-specific/Balance';
import { recordWagerDebit } from '@/db/user-specific/BalanceLedger';
import { BetSlip, Bet, BetSlipContextValue } from '@/constants/types';

const USER_GENERATED_ID_START = 1000001;

export const BetSlipContext = createContext<BetSlipContextValue>({
    betSlip: null,
    setBetSlip: () => {},
    totalLegs: null,
    setTotalLegs: () => {},
    selectProp: () => {},
    confirmBetSlip: async () => {},
});

interface BetSlipContextProviderProps {
    children: ReactNode;
}

export const BetSlipContextProvider = ({ children }: BetSlipContextProviderProps) => {
    const { user, setTrigger, setUserBalance } = useContext(UserContext);
    const { currentGame } = useContext(GameContext);
    const { league } = useContext(LeagueContext);
    const { bookieId } = useContext(BookieSelectionContext);

    const [betSlip, setBetSlip] = useState<BetSlip | null>(null);
    const [totalLegs, setTotalLegs] = useState<number | null>(0);

    const selectProp = (props: { game: any; type: any; target: any; stat: any; value: any; overUnder: any; odds: any; bookieId: any; }) => {
        const { game, type, target, stat, value, overUnder, odds, bookieId } = props;

        const leg = createLeg(type, target, stat, value, overUnder, odds, bookieId);
        const bet = createBet(game.date, league!.leagueName, game.gameId, game.homeTeamName, game.awayTeamName, odds, [leg]);

        const today = new Date();

        if (betSlip) {
            const newBetSlip = updateBetSlip(betSlip, bet, leg);
            if (!newBetSlip) {
                setBetSlip(null);
            }
            setTotalLegs(newBetSlip ? newBetSlip.bets.reduce((total: number, bet: Bet) => total + bet.legs.length, 0) : 0);
        } else {
            const newBetSlip = createBetSlip(1, 'Single', today, bookieId, odds, 0, 0, [bet]);
            setBetSlip(newBetSlip);
            setTotalLegs(1);
        }
    }

    const confirmBetSlip = async (db: any) => {
        try {
            if (!betSlip) {
                throw new Error('No bet slip to confirm.');
            }
            if (!user) {
                throw new Error('Sign in before saving a bet slip.');
            }
            if (!betSlip.bets || betSlip.bets.length === 0) {
                throw new Error('No bets found in bet slip.');
            }

            const betSlipFormat = await getBetFormat(db, betSlip.type);
            const betSlipDate = betSlip.date.toISOString();
            const betSlipOdds = betSlip.odds.toString();
            let latestBalances = null;
            await db.withTransactionAsync(async () => {
                const bookieSnapshot = await db.getFirstAsync(
                    'SELECT name FROM Bookies WHERE id = ?',
                    [betSlip.bookieId]
                );
                const betSlipId = await insertBetSlip(
                    db,
                    betSlipFormat.id,
                    betSlipDate,
                    betSlipOdds,
                    betSlip.betAmount,
                    betSlip.winnings,
                    user.id,
                    betSlip.bookieId,
                    {
                        formatNameSnapshot: betSlip.type,
                        bookieNameSnapshot: bookieSnapshot?.name ?? null,
                    }
                );

                for (const bet of betSlip.bets) {
                    const gameSnapshot = await db.getFirstAsync(`
                        SELECT Leagues.sport, home.abbreviation AS homeAbbreviation,
                            away.abbreviation AS awayAbbreviation
                        FROM Games
                        JOIN Seasons ON Seasons.id = Games.seasonId
                        JOIN Leagues ON Leagues.id = Seasons.leagueId
                        LEFT JOIN Teams AS home ON home.id = Games.homeTeamId
                        LEFT JOIN Teams AS away ON away.id = Games.awayTeamId
                        WHERE Games.gameId = ?
                        LIMIT 1
                    `, [bet.gameId]);
                    const participantBetId = await insertParticipantBet(db, betSlipId, bet.gameId, bet.odds, {
                        sportSnapshot: gameSnapshot?.sport ?? null,
                        homeTeamSnapshot: bet.home ?? null,
                        awayTeamSnapshot: bet.away ?? null,
                        gameDateSnapshot: bet.date ?? null,
                        leagueSnapshot: bet.league ?? null,
                        homeTeamAbbreviationSnapshot: gameSnapshot?.homeAbbreviation ?? null,
                        awayTeamAbbreviationSnapshot: gameSnapshot?.awayAbbreviation ?? null,
                    });

                    for (const leg of bet.legs) {
                        const betType = await getBetType(db, leg.type);
                        const betMarket = await getBetMarketByLeg(db, bet.gameId, leg);
                        let betMarketId;

                        if (!betMarket) {
                            const timestamp = new Date().toISOString();
                            const result = await db.getFirstAsync(
                                'SELECT MAX(id) AS maxId FROM BetMarkets WHERE id >= ?',
                                [USER_GENERATED_ID_START]
                            );
                            const nextId = result?.maxId ? result.maxId + 1 : USER_GENERATED_ID_START;

                            betMarketId = await insertFullBetMarket(
                                db,
                                nextId,
                                bet.gameId,
                                leg.stat,
                                timestamp,
                                leg.line,
                                leg.odds,
                                leg.overUnder,
                                leg.betTarget,
                                betSlip.bookieId
                            );
                        } else {
                            betMarketId = betMarket.id;
                        }

                        const targetId = betMarket?.betTargetId ?? leg.betTarget;
                        const target = await db.getFirstAsync(
                            'SELECT targetName, targetType FROM BetTargets WHERE id = ?',
                            [targetId]
                        );
                        const targetIdNumber = Number(targetId);
                        await insertLeg(db, participantBetId, betMarketId, betType.id, {
                            marketTypeSnapshot: leg.stat,
                            marketValueSnapshot: leg.line == null ? null : String(leg.line),
                            oddsSnapshot: String(leg.odds),
                            overUnderSnapshot: leg.overUnder ?? null,
                            targetIdSnapshot: Number.isSafeInteger(targetIdNumber) ? targetIdNumber : null,
                            targetNameSnapshot: target?.targetName ?? (typeof leg.betTarget === 'string' ? leg.betTarget : null),
                            targetTypeSnapshot: target?.targetType ?? null,
                            bookieIdSnapshot: betMarket?.bookieId ?? betSlip.bookieId,
                            betTypeSnapshot: betType.betType,
                        });
                    }
                }

                await recordWagerDebit(db, { userId: user.id, betSlipId });
                latestBalances = await getBalanceByUser(db, user.id);
            });

            setUserBalance(latestBalances);
            setTrigger(true);
            setBetSlip(null);
            setTotalLegs(0);
        } catch (error) {
            console.error('Error inserting bet slip:', error);
            throw error;
        }
    };

    const value = {
        betSlip,
        setBetSlip,
        totalLegs,
        setTotalLegs,
        selectProp,
        confirmBetSlip,
    };

    return (
        <BetSlipContext.Provider value={value}>
            {children}
        </BetSlipContext.Provider>
    );
};
