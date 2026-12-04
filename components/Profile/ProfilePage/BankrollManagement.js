import React, { useContext } from 'react';
import { StyleSheet } from 'react-native';
import { TouchableOpacity, Text, View, ClearView } from '@/components/Themed';
import { UserContext } from '@/contexts/UserContext';
import useTheme from '@/hooks/useTheme';
import useRouting from '@/hooks/useRouting';
import ProgressBar from '../../Helpers/ProgressBar';

export default function BankrollManagement() {
    
    const { userBalance, preferences, signedIn } = useContext(UserContext);
    const { grayBorder, grayBackground, bookieColors } = useTheme();
    const { handleEditPreferences } = useRouting();

    const totalBankroll = Number(preferences?.bankroll);
    const hasBankroll = signedIn && Number.isFinite(totalBankroll) && totalBankroll > 0;
    const balances = signedIn ? userBalance ?? [] : [];

    const totalAllocated = balances.reduce((total, balance) => total + balance.balance, 0);
    const unallocated = totalBankroll - totalAllocated;

    const segments = hasBankroll ? balances.map((balance) => {
        return {
            ...balance,
            percentage: (balance.balance / totalBankroll) * 100,
            color: bookieColors[balance.bookieName],
        };
    }) : [];

    const unallocatedPercentage = hasBankroll ? (unallocated / totalBankroll) * 100 : 0;
    const allocationOutOfRange = hasBankroll && (totalAllocated > totalBankroll || balances.some(balance => balance.balance < 0));

    return (
        <>
            <View style={{ paddingHorizontal: 20 }}>
                <Text style={{ fontSize: 18, fontWeight: '500' }}>Bankroll Management</Text>
            </View>
            <View style={[styles.mainContainer, { backgroundColor: grayBackground, borderColor: grayBorder }]}>
                {!hasBankroll ? (
                    <>
                        <ClearView style={styles.emptySummary}>
                            <Text style={{ fontSize: 18 }}>Total Bankroll</Text>
                            <Text style={{ fontSize: 18, fontWeight: '600' }}>Not set</Text>
                        </ClearView>
                        <ProgressBar empty segments={[]} unallocatedPercentage={0} />
                        <Text style={[styles.emptyDescription, { marginTop: 8 }]}>
                            {signedIn
                                ? 'Set a bankroll above zero in preferences to compare recorded balances. Tracking only—not an enforced spending limit.'
                                : 'Sign in and set up your preferences to use Bankroll Management.'}
                        </Text>
                        {signedIn && (
                            <TouchableOpacity accessibilityRole="button" onPress={handleEditPreferences}
                                style={[styles.setupButton, { backgroundColor: grayBorder }]}>
                                <Text style={{ fontSize: 16, fontWeight: '600' }}>Edit Preferences</Text>
                            </TouchableOpacity>
                        )}
                    </>
                ) : (
                    <>
                        <ClearView style={{ flexDirection: 'row', justifyContent: 'space-between', marginBottom: 8 }}>
                            <Text style={{ fontSize: 18 }}>Total Bankroll</Text>
                            <Text style={{ fontSize: 18, fontWeight: '600' }}>${totalBankroll}</Text>
                        </ClearView>
                        {allocationOutOfRange ? (
                            <Text style={styles.emptyDescription}>
                                Recorded balances are outside your configured bankroll range. Review your balances or update your preferences; the allocation chart is unavailable.
                            </Text>
                        ) : (
                            <ProgressBar segments={segments} unallocatedPercentage={unallocatedPercentage} />
                        )}
                        <ClearView style={styles.legendContainer}>
                            {segments.map((segment, index) => (
                                <ClearView key={index} style={styles.legendItem}>
                                    <View style={[styles.legendColor, { backgroundColor: segment.color }]} />
                                    <Text style={styles.legendText}>{segment.bookieName}</Text>
                                    <Text style={[styles.legendText, { marginLeft: 4, opacity: 0.6 }]}>{segment.percentage.toFixed(1)}%</Text>
                                </ClearView>
                            ))}
                        </ClearView>
                    </>
                )}
            </View>
        </>
    );
}

const styles = StyleSheet.create({
    emptySummary: {
        flexDirection: 'row',
        flexWrap: 'wrap',
        justifyContent: 'space-between',
        columnGap: 8,
        rowGap: 4,
        marginBottom: 8,
    },
    emptyDescription: {
        fontSize: 14,
        lineHeight: 20,
    },
    setupButton: {
        marginTop: 12,
        minHeight: 44,
        padding: 12,
        borderRadius: 8,
        alignItems: 'center',
        justifyContent: 'center',
    },
    container: {
        flex: 1,
    },
    mainContainer: {
        paddingVertical: 12,
        paddingHorizontal: 12, 
        marginHorizontal: 12, 
        marginVertical: 12, 
        borderWidth: 1, 
        borderRadius: 8,
    },
    legendContainer: {
        flexDirection: 'row',
        flexWrap: 'wrap',
        justifyContent: 'flex-start',
        marginTop: 8,
    },
    legendItem: {
        flexDirection: 'row',
        alignItems: 'center',
        marginRight: 10,
    },
    legendColor: {
        width: 12,
        height: 12,
        borderRadius: 6,
        marginRight: 4,
    },
    legendText: {
        fontSize: 12,
    },
});