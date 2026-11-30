import React, { useState, useEffect, useContext } from 'react';
import { StyleSheet } from 'react-native';
import { Text, View } from '@/components/Themed';
import useTheme from '@/hooks/useTheme';
import { UserContext } from '@/contexts/UserContext';
import { DBContext } from '@/contexts/DBContext';
import { HistorySyncContext } from '@/contexts/HistorySyncContext';
import { getBetSlipsLast7Days, getBetSlipsByBookieLast7Days } from '@/db/betslips/BetSlips';
import { getWonBetSlipCountByBookieLast7Days, getProfitByBookieLast7Days } from '@/db/betslips/BetSlipsResults';
import { getWonBetSlipCountLast7Days, getProfitLast7Days } from '@/db/betslips/BetSlipsResults';

export default function BetSlipResults() {

    const { greenText, grayBackground, grayBorder, redText, text } = useTheme();
    const { user, trigger, bookie, signedIn } = useContext(UserContext);

    const { db } = useContext(DBContext);
    const { revision } = useContext(HistorySyncContext);

    const [betsPlaced, setBetsPlaced] = useState(0);
    const [betsWon, setBetsWon] = useState(0);
    const [profitState, setProfitState] = useState(null);
    const [retry, setRetry] = useState(0);

    useEffect(() => {
        let active = true;
        setProfitState(null);
        if (!user || !signedIn || !db || !bookie) return;
        if (user.id === 0) {
            setBetsPlaced(0);
            setBetsWon(0);
            setProfitState({ userId: user.id, bookieId: bookie.id, value: 0 });
            return;
        }
        const profitRequest = bookie.id === 0
            ? getProfitLast7Days(db, user.id)
            : getProfitByBookieLast7Days(db, user.id, bookie.id);
        profitRequest.then((value) => {
            if (active) setProfitState({ userId: user.id, bookieId: bookie.id, value });
        }).catch((error) => {
            console.error('Error loading seven-day profit:', error);
            if (active) setProfitState({ userId: user.id, bookieId: bookie.id, error: true });
        });
        if (bookie.id === 0) {
            // get Total Bets Placed for all bookies
            getBetSlipsLast7Days(db, user.id).then((res) => {
                if (active) setBetsPlaced(res);
            }).catch(error => console.error('Error loading seven-day bet count:', error));
            // get Total Bets Won for all bookies
            getWonBetSlipCountLast7Days(db, user.id).then((res) => {
                if (active) setBetsWon(res);
            }).catch(error => console.error('Error loading seven-day wins:', error));
        } else {
            getBetSlipsByBookieLast7Days(db, user.id, bookie.id).then((res) => {
                if (active) setBetsPlaced(res);
            }).catch(error => console.error('Error loading seven-day bet count:', error));
            getWonBetSlipCountByBookieLast7Days(db, user.id, bookie.id).then((res) => {
                if (active) setBetsWon(res);
            }).catch(error => console.error('Error loading seven-day wins:', error));
        }
        return () => { active = false; };
    }, [db, trigger, user?.id, signedIn, bookie?.id, revision, retry]);

    const currentProfit = signedIn && profitState?.userId === user?.id && profitState?.bookieId === bookie?.id
        ? profitState : null;
    const profit = currentProfit?.value;
    const amount = profit == null ? null : Math.abs(profit).toFixed(2);
    const isZero = amount === '0.00';
    const profitText = amount === null ? '--' : `${isZero ? '' : profit > 0 ? '+' : '-'}$${amount}`;
    const profitColor = amount === null || isZero ? text : profit > 0 ? greenText : redText;

    return (
        <>
            <View style={styles.resultContainer}>
                <View style={[styles.resultBox, { backgroundColor: grayBackground, borderWidth: 1, borderColor: grayBorder }]}>
                    <Text>Bets Won</Text>
                    <Text style={styles.moneyText}>{betsWon}</Text>
                </View>
                <View style={[styles.resultBox, { backgroundColor: grayBackground, borderWidth: 1, borderColor: grayBorder }]}>
                    <Text>Bets Placed</Text>
                    <Text style={styles.moneyText}>{betsPlaced}</Text>
                </View>
                <View style={[styles.resultBox, { backgroundColor: grayBackground, borderWidth: 1, borderColor: grayBorder }]}>
                    <Text>Profit</Text>
                    <Text style={[styles.moneyText, { color: profitColor }]}>
                    {profitText}
                    </Text>
                </View>
            </View>
            <View style={{ justifyContent: 'center', alignItems: 'center', paddingTop: 4 }}>
                <Text style={{ fontSize: 10, opacity: 0.6, fontWeight: '400', textAlign: 'center' }}>Last 7 Days</Text>
                {currentProfit?.error && (
                    <Text accessibilityRole="button" accessibilityLabel="Retry loading profit"
                        onPress={() => setRetry(value => value + 1)}>
                        Profit could not be loaded. Tap to retry.
                    </Text>
                )}
            </View>
        </>

    );
}

const styles = StyleSheet.create({
    moneyText: {
        fontSize: 20,
        fontWeight: 'bold',
    },
    resultContainer: {
        flexDirection: 'row',
        justifyContent: 'space-between',
        alignItems: 'center',
        marginTop: 8,
        marginHorizontal: 10,
    },
    resultBox: {
        flex: 1,
        alignItems: 'center',
        paddingVertical: 12,
        justifyContent: 'center',
        paddingHorizontal: 8,
        borderRadius: 8,
    },
});