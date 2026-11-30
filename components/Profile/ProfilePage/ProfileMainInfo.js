import React, { useContext, useEffect, useState } from 'react';
import { StyleSheet } from 'react-native';
import { UserContext } from '@/contexts/UserContext';
import { DBContext } from '@/contexts/DBContext';
import { getTotalBetSlips } from '@/db/betslips/BetSlips';
import { getProfitByPeriod } from '@/db/data/data';
import { HistorySyncContext } from '@/contexts/HistorySyncContext';
import { Text, View, TouchableOpacity } from '@/components/Themed';
import useTheme from '@/hooks/useTheme';
import useRouting from '@/hooks/useRouting';
import { FontAwesome6 } from '@expo/vector-icons';

export default function ProfileMainInfo({ handleSignIn }) {
    const { user, signedIn, trigger } = useContext(UserContext);
    const { db } = useContext(DBContext);
    const { revision } = useContext(HistorySyncContext);
    const [stats, setStats] = useState(null);
    const [retry, setRetry] = useState(0);
    const { iconColor, grayBackground, grayBorder } = useTheme();
    const { handleEditProfile } = useRouting();

    useEffect(() => {
        let active = true;
        setStats(null);
        if (!signedIn || !user?.id || !db) return;

        Promise.all([getTotalBetSlips(db, user.id), getProfitByPeriod(db, user.id)])
            .then(([totalBets, netProfit]) => {
                if (active) setStats({ owner: user.id, totalBets, netProfit, error: false });
            })
            .catch((error) => {
                console.error('Error loading profile statistics:', error);
                if (active) setStats({ owner: user.id, error: true });
            });
        return () => { active = false; };
    }, [db, user?.id, signedIn, trigger, revision, retry]);

    const currentStats = signedIn && stats?.owner === user?.id ? stats : null;
    const totalBets = !signedIn ? 0 : currentStats && !currentStats.error ? currentStats.totalBets : '--';
    const netProfit = !signedIn ? '$0.00' : currentStats && !currentStats.error
        ? `${currentStats.netProfit < 0 ? '-' : ''}$${Math.abs(currentStats.netProfit).toFixed(2)}`
        : '--';

    return (
        <View style={styles.container}>
            <View style={{ justifyContent: 'center', flex: 1 }}>
                <View style={{ paddingVertical: 4, marginBottom: 8 }}>
                    <Text style={{ fontSize: 20, fontWeight: 'bold' }}>
                        {signedIn ? user?.name : 'No User'}
                    </Text>
                </View>
                <Text style={{ fontSize: 16, marginBottom: 12 }}>{signedIn ? user?.username : ''}</Text>
                
                <View style={styles.statsContainer}>
                    <View style={[styles.statCard, { backgroundColor: grayBackground, borderColor: grayBorder }]}>
                        <Text accessibilityLabel={`Total Bets: ${totalBets} unique bet slips`} style={styles.statValue}>{totalBets}</Text>
                        <Text style={styles.statLabel}>Total Bets</Text>
                    </View>
                    <View style={[styles.statCard, { backgroundColor: grayBackground, borderColor: grayBorder }]}>
                        <Text accessibilityLabel={`All-time Net Profit: ${netProfit}`} style={styles.statValue}>{netProfit}</Text>
                        <Text style={styles.statLabel}>Net Profit</Text>
                    </View>
                </View>
                {currentStats?.error && (
                    <View>
                        <Text accessibilityLiveRegion="polite">Statistics could not be loaded.</Text>
                        <TouchableOpacity accessibilityRole="button" accessibilityLabel="Retry profile statistics"
                            onPress={() => setRetry(value => value + 1)}
                            style={[styles.editProfileButton, { borderColor: grayBorder, backgroundColor: grayBackground, minHeight: 44, justifyContent: 'center' }]}>
                            <Text>Retry</Text>
                        </TouchableOpacity>
                    </View>
                )}

                <View style={{ marginTop: 12 }}>
                    {signedIn ? (
                        <TouchableOpacity 
                            style={[styles.editProfileButton, { borderColor: grayBorder, backgroundColor: grayBackground }]}
                            onPress={handleEditProfile}
                        >
                            <Text style={{ fontSize: 16, fontWeight: 'bold' }}>Edit Profile</Text>
                        </TouchableOpacity>
                    ) : (
                        <TouchableOpacity 
                            style={[styles.editProfileButton, { borderColor: grayBorder, backgroundColor: grayBackground }]}
                            onPress={handleSignIn}
                        >
                            <Text style={{ fontSize: 16, fontWeight: 'bold' }}>Sign In</Text>
                        </TouchableOpacity>
                    )}
                </View>
            </View>
            <View style={{ paddingVertical: 12 }}>
                <View style={styles.profileIcon}>
                    <FontAwesome6 name="user-large" size={80} color={iconColor} style={{ opacity: signedIn ? 1 : 0.4 }}/>
                </View>
            </View>
        </View>
    );
}
  
  const styles = StyleSheet.create({
    container: {
        flexDirection: 'row',
        justifyContent: 'space-between',
        paddingHorizontal: 12,
        paddingLeft: 20,
        paddingVertical: 16,
    },
    statsContainer: {
        flexDirection: 'row',
        gap: 12,
        marginBottom: 4,
    },
    statCard: {
        flex: 1,
        paddingVertical: 8,
        paddingHorizontal: 12,
        borderRadius: 8,
        borderWidth: 1,
        alignItems: 'center',
        justifyContent: 'center',
    },
    statValue: {
        fontSize: 18,
        fontWeight: 'bold',
        marginBottom: 2,
    },
    statLabel: {
        fontSize: 12,
        opacity: 0.7,
    },
    editProfileButton: {
        paddingVertical: 4,
        paddingHorizontal: 8,
        borderRadius: 8,
        borderWidth: 1,
        alignItems: 'center',
    },
    profileIcon: {
        height: 100,
        width: 100,
        borderRadius: 50,
        borderWidth: 1,
        justifyContent: 'flex-end',
        alignItems: 'center',
        overflow: 'hidden',
    }
  });
