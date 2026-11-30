import React, { useContext } from 'react';
import { StyleSheet } from 'react-native';
import { TouchableOpacity, Text, View, ClearView } from '@/components/Themed';
import useTheme from '@/hooks/useTheme';
import useRouting from '@/hooks/useRouting';
import { UserContext } from '@/contexts/UserContext';
import { FontAwesome6, MaterialCommunityIcons, Ionicons } from '@expo/vector-icons';

const ICON_LIBRARIES = {
    FontAwesome6,
    MaterialCommunityIcons,
    Ionicons,
};

const PreferenceItem = React.memo(({ icon, label, value, iconLib = 'FontAwesome6', iconColor, grayBorder }) => {
    const IconComponent = ICON_LIBRARIES[iconLib] || FontAwesome6;
    
    return (
        <ClearView style={styles.preferenceItem}>
            <ClearView style={styles.preferenceLeft}>
                <View style={[styles.iconContainer, { backgroundColor: grayBorder }]}>
                    <IconComponent name={icon} size={20} color={iconColor} />
                </View>
                <Text style={styles.preferenceLabel}>{label}</Text>
            </ClearView>
            <Text style={styles.preferenceValue} numberOfLines={1} ellipsizeMode="tail">
                {value}
            </Text>
        </ClearView>
    );
});

export default function BettingPreferences() {

    const { iconColor, grayBorder, grayBackground } = useTheme();

    const { handleEditPreferences } = useRouting();

    const { signedIn, authLoading, preferences } = useContext(UserContext);

    const setRiskTolerance = (riskTolerance) => {
        if (riskTolerance > 85 ) {
            return 'Risky';
        } else if (riskTolerance > 60) {
            return 'Moderately Risky';
        } else if (riskTolerance > 40) {
            return 'Balanced';
        } else if (riskTolerance > 20) {
            return 'Somewhat Safe';
        } else {
            return 'Safe';
        }
    };
    
    return (
        <View style={styles.container}>
            <View style={{ paddingHorizontal: 20 }}>
                <Text style={{ fontSize: 18, fontWeight: '500' }}>Betting Preferences</Text>
            </View>
            <View style={[styles.mainContainer, { backgroundColor: grayBackground, borderColor: grayBorder }]}>
                {authLoading || (signedIn && !preferences) ? (
                    <Text>Loading preferences…</Text>
                ) : !signedIn ? (
                    <Text>Sign in to see your preferences.</Text>
                ) : (
                    <>
                <PreferenceItem 
                    icon="wallet" 
                    label="Bankroll" 
                    value={`$${preferences.bankroll}`}
                    iconColor={iconColor}
                    grayBorder={grayBorder}
                />
                <View style={[styles.separator, { backgroundColor: grayBorder }]} />
                
                <PreferenceItem 
                    icon="calendar-day" 
                    label="Daily Limit" 
                    value={`$${preferences.dailyLimit}`}
                    iconColor={iconColor}
                    grayBorder={grayBorder}
                />
                <View style={[styles.separator, { backgroundColor: grayBorder }]} />
                
                <PreferenceItem 
                    icon="chart-simple" 
                    label="Unit Size" 
                    value={preferences.unitSize}
                    iconColor={iconColor}
                    grayBorder={grayBorder}
                />
                <View style={[styles.separator, { backgroundColor: grayBorder }]} />
                
                <PreferenceItem 
                    icon="trophy" 
                    label="Preferred Leagues" 
                    value={preferences.preferredLeagues.join(', ')}
                    iconColor={iconColor}
                    grayBorder={grayBorder}
                />
                <View style={[styles.separator, { backgroundColor: grayBorder }]} />
                
                <PreferenceItem 
                    icon="ticket" 
                    iconLib="MaterialCommunityIcons"
                    label="Preferred Bet Types" 
                    value={preferences.preferredBetTypes.join(', ')}
                    iconColor={iconColor}
                    grayBorder={grayBorder}
                />
                <View style={[styles.separator, { backgroundColor: grayBorder }]} />
                
                <PreferenceItem 
                    icon="speedometer" 
                    iconLib="Ionicons"
                    label="Risk Tolerance" 
                    value={setRiskTolerance(preferences.riskTolerance)}
                    iconColor={iconColor}
                    grayBorder={grayBorder}
                />
                <View style={[styles.separator, { backgroundColor: grayBorder }]} />
                
                <PreferenceItem 
                    icon="calculator" 
                    label="Odds Format" 
                    value={preferences.oddsFormat}
                    iconColor={iconColor}
                    grayBorder={grayBorder}
                />
                
                <TouchableOpacity
                    style={[styles.editButton, { backgroundColor: grayBorder }]}
                    onPress={handleEditPreferences}
                >
                    <FontAwesome6 name="pen-to-square" size={16} color={iconColor} />
                    <Text style={{ fontSize: 16, fontWeight: '600', marginLeft: 8 }}>Edit Preferences</Text>    
                </TouchableOpacity>
                    </>
                )}
            </View>
        </View>
    );
}

const styles = StyleSheet.create({
    container: {
        flex: 1,
    },
    mainContainer: {
        paddingVertical: 16,
        paddingHorizontal: 16, 
        marginHorizontal: 12, 
        marginVertical: 12, 
        borderWidth: 1, 
        borderRadius: 12,
    },
    preferenceItem: {
        flexDirection: 'row',
        justifyContent: 'space-between',
        alignItems: 'center',
        paddingVertical: 10,
    },
    preferenceLeft: {
        flexDirection: 'row',
        alignItems: 'center',
        flex: 1,
        marginRight: 12,
    },
    iconContainer: {
        width: 36,
        height: 36,
        borderRadius: 8,
        justifyContent: 'center',
        alignItems: 'center',
        marginRight: 12,
    },
    preferenceLabel: {
        fontSize: 15,
        fontWeight: '500',
        opacity: 0.8,
    },
    preferenceValue: {
        fontSize: 15,
        fontWeight: '600',
        maxWidth: '45%',
        textAlign: 'right',
    },
    separator: {
        height: 1,
        opacity: 0.3,
        marginVertical: 4,
    },
    editButton: {
        marginTop: 16,
        paddingVertical: 12,
        borderRadius: 10,
        alignItems: 'center',
        flexDirection: 'row',
        justifyContent: 'center',
    },
});