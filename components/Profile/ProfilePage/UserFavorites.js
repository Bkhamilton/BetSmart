import React, { useContext, useEffect, useState } from 'react';
import { StyleSheet, Image } from 'react-native';
import { Text, View, ScrollView, ClearView, TouchableOpacity } from '@/components/Themed';
import useTheme from '@/hooks/useTheme';
import { UserContext } from '@/contexts/UserContext';
import { useSQLiteContext } from 'expo-sqlite';
import { getFavoriteBookie } from '@/db/betslips/BetSlips';
import { getFavoriteLeague, getFavoriteTeam } from '@/db/betslips/ParticipantBets';
import { getFavoriteBetType, getFavoritePlayer } from '@/db/betslips/Legs';
import { HistorySyncContext } from '@/contexts/HistorySyncContext';

import { bookieImages } from '@/constants/bookieConstants'; 
import { leagueImages } from '@/constants/leagueConstants';

export default function UserFavorites() {

    const { user, signedIn, trigger } = useContext(UserContext);
    const { revision } = useContext(HistorySyncContext);

    const db = useSQLiteContext();

    const { grayBackground, grayBorder } = useTheme();
    
    const [result, setResult] = useState(null);
    const [retry, setRetry] = useState(0);
    const current = signedIn && result?.owner === user?.id ? result : null;

    useEffect(() => {
        let active = true;
        setResult(null);
        if (!signedIn || !user?.id) return;
        Promise.all([
            getFavoriteBookie(db, user.id),
            getFavoriteLeague(db, user.id),
            getFavoriteTeam(db, user.id),
            getFavoriteBetType(db, user.id),
            getFavoritePlayer(db, user.id),
        ])
            .then(([Bookie, League, Team, Bet, Player]) => {
                if (active) setResult({ owner: user.id, favorites: { Bookie, League, Team, Bet, Player } });
            })
            .catch((error) => {
                console.error('Error loading favorites:', error);
                if (active) setResult({ owner: user.id, error: true });
            });
        return () => { active = false; };
    }, [db, user?.id, signedIn, trigger, revision, retry]);

    const getFavoriteImage = (type, favorite) => {
        switch (type) {
            case 'League':
                return <Image source={leagueImages[favorite.name]} style={{ width: 70, height: 70, borderRadius: 8 }}/>;
            case 'Team':
                return <Image source={{ uri: favorite.logoUrl }} style={{ width: 70, height: 70, borderRadius: 8 }}/>
            case 'Player':
                return <View style={{ width: 70, height: 70, borderRadius: 8, backgroundColor: grayBorder, padding: 8 }}/>;
            case 'Bookie':
                return <Image source={bookieImages[favorite.name]} style={{ width: 70, height: 70, borderRadius: 8 }}/>;
            case 'Bet':
                return <View style={{ width: 70, height: 70, borderRadius: 8, backgroundColor: grayBorder, padding: 8 }}/>;
            default:
                return <View style={{ width: 70, height: 70, borderRadius: 8, backgroundColor: grayBorder, padding: 8 }}/>;
        }
    }

    const renderFavorite = (type, displayType) => {
        const favorite = current.favorites[type];
        return (
            <View key={type} style={[styles.favoriteContainer, { backgroundColor: grayBackground, borderColor: grayBorder }]}>
                <ClearView style={{ alignItems: 'center', paddingTop: 4 }}>
                    <Text style={styles.favoriteText}>Top {type}</Text>
                </ClearView>
                <ClearView style={{ alignItems: 'center', justifyContent: 'center', paddingTop: 8 }}>
                    { 
                        favorite && getFavoriteImage(type, favorite)
                    }
                    <Text numberOfLines={2} style={{ fontSize: 14, fontWeight: '600', marginTop: 8, textAlign: 'center' }}>
                        {favorite?.name ?? (type === 'Player' ? 'No player bets yet' : 'Not available')}
                    </Text>
                    {favorite && <Text style={{ fontSize: 12, fontWeight: '500', marginTop: 2 }}>{favorite.count} {displayType}</Text>}
                </ClearView>
            </View>
        );
    };

    return (
        <>
            <View style={{ paddingHorizontal: 20 }}>
                <Text style={{ fontSize: 18, fontWeight: '500' }}>Favorites</Text>
            </View>
            {current?.error ? (
                <View style={styles.emptyStateContainer}>
                    <Text accessibilityLiveRegion="polite">Favorites could not be loaded.</Text>
                    <TouchableOpacity accessibilityRole="button" accessibilityLabel="Retry favorites"
                        onPress={() => setRetry(value => value + 1)} style={styles.retryButton}>
                        <Text>Retry</Text>
                    </TouchableOpacity>
                </View>
            ) : !signedIn || (current && !current.favorites.Bookie) ? (
                <View style={[styles.emptyStateContainer, { backgroundColor: grayBackground, borderColor: grayBorder }]}>
                    <Text style={styles.emptyStateText}>No bets found</Text>
                    <Text style={styles.emptyStateSubText}>Favorites are based on the bets you have recorded.</Text>
                </View>
            ) : current ? (
                <ScrollView 
                    horizontal 
                    showsHorizontalScrollIndicator={false}
                    style={{ paddingVertical: 12, paddingLeft: 12 }}
                >
                    {renderFavorite('Bookie', 'Bets')}
                    {renderFavorite('League', 'Bets')}
                    {renderFavorite('Team', 'Bets')}
                    {renderFavorite('Bet', 'Legs')}
                    {renderFavorite('Player', 'Bets')}
                </ScrollView>
            ) : <Text style={{ padding: 20 }}>Loading favorites...</Text>}
        </>
    );
  
}

  const styles = StyleSheet.create({
    retryButton: {
        minHeight: 44,
        minWidth: 44,
        alignItems: 'center',
        justifyContent: 'center',
    },
    favoriteContainer: {
        borderWidth: 1,
        borderRadius: 8,
        width: 120,
        height: 160,
        marginRight: 8,
    },
    favoriteText: {
        fontSize: 16,
        fontWeight: 'bold',
    },
    emptyStateContainer: {
        borderWidth: 1,
        borderRadius: 8,
        marginHorizontal: 20,
        marginVertical: 12,
        padding: 20,
        alignItems: 'center',
        justifyContent: 'center',
        minHeight: 120,
    },
    emptyStateText: {
        fontSize: 16,
        fontWeight: '600',
        marginBottom: 8,
    },
    emptyStateSubText: {
        fontSize: 14,
        fontWeight: '400',
        textAlign: 'center',
        opacity: 0.7,
    },
  });
