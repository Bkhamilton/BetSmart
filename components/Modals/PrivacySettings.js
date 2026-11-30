import React from 'react';
import { StyleSheet, TouchableWithoutFeedback, Linking, Alert } from 'react-native';
import { Text, View, Modal, TouchableOpacity, ScrollView } from '@/components/Themed';
import useTheme from '@/hooks/useTheme';

export default function PrivacySettings({ visible, close }) {

    const { grayBackground, grayBorder } = useTheme();

    const privacyFeatures = [{
        id: 1,
        title: 'Accounts and Recorded Data',
        description: 'Supabase Auth processes your email, password and account sessions. Your profile is stored in Supabase. Recorded bets are saved in SQLite on your device for offline use, and history sync sends supported betting records to Supabase under your account. Local changes may remain unsynced until a successful connection.',
    },
    {
        id: 2,
        title: 'Preferences and Other Local Data',
        description: 'The current release keeps sportsbook balances, transactions and betting preferences on your device; they are not yet included in history sync. Appearance settings are device-local. BetSmart records bets placed elsewhere and does not require your sportsbook login credentials.'
    },
    {
        id: 3,
        title: 'Location Services',
        description: 'The app requests foreground location permission to check your state against its supported betting-state list. If allowed, it obtains your position and uses device geocoding services to determine the state. You can manage permission in your device settings. This check is not a guarantee of legal eligibility.'
    },
    {
        id: 4,
        title: 'Data Controls',
        description: 'Signing out does not delete your cloud account or history. Secure account deletion, data export and a dedicated data-collection consent flow are not yet available. Clear-data controls are not a substitute for cloud account deletion.'
    }];

    const openPrivacyPolicy = async () => {
        try {
            await Linking.openURL('https://github.com/Bkhamilton/BetSmart/blob/main/PrivacyPolicy.md');
        } catch (error) {
            console.error('Unable to open privacy policy:', error);
            Alert.alert('Unable to open privacy policy', 'Please try again later.');
        }
    };

    return (
        <Modal
            animationType="fade"
            transparent={true}
            visible={visible}
            onRequestClose={close}
        >
            <View style={styles.container}>
                <TouchableWithoutFeedback onPress={close} accessibilityLabel="Dismiss privacy settings" accessibilityRole="button">
                    <View style={[StyleSheet.absoluteFillObject, { backgroundColor: 'transparent' }]} />
                </TouchableWithoutFeedback>
                <View style={styles.privacyBox}>
                    <ScrollView>
                        <View style={{ paddingVertical: 8 }}>
                            <Text style={{ fontSize: 18, fontWeight: 'bold', textAlign: 'center' }}>Privacy Settings</Text>
                        </View>
                        {
                            privacyFeatures.map((feature) => (
                                <View key={feature.id} style={{ paddingVertical: 8 }}>
                                    <Text style={{ fontSize: 16, fontWeight: 'bold' }}>{feature.id}. {feature.title}</Text>
                                    <Text style={{ fontSize: 14 }}>{feature.description}</Text>
                                </View>
                            ))
                        }
                        <View style={{ paddingVertical: 8 }}>
                            <Text style={{ fontSize: 16, fontWeight: 'bold' }}>5. Privacy Policy</Text>
                            <Text style={{ fontSize: 14 }}>Read our privacy policy to learn more about how we handle your information.</Text>
                            <TouchableOpacity 
                                style={[styles.privacyButton, { backgroundColor: grayBackground, borderColor: grayBorder }]}
                                onPress={openPrivacyPolicy}
                            >
                                <Text style={{ fontSize: 14 }}>View Privacy Policy</Text>
                            </TouchableOpacity>
                        </View>
                    </ScrollView>
                    <TouchableOpacity accessibilityRole="button" onPress={close}
                        style={[styles.privacyButton, { backgroundColor: grayBackground, borderColor: grayBorder }]}>
                        <Text>Close</Text>
                    </TouchableOpacity>
                </View>
            </View>
        </Modal>
    );
}

const styles = StyleSheet.create({
    container: {
        flex: 1,
        backgroundColor: 'rgba(0, 0, 0, 0.5)',
        justifyContent: 'center',
        alignItems: 'center',
    },
    privacyBox: {
        padding: 16,
        borderRadius: 8,
        width: '90%',
        maxHeight: '85%',
    },
    privacyButton: {
        padding: 8,
        borderRadius: 8,
        borderWidth: 1,
        alignItems: 'center',
        justifyContent: 'center',
        minHeight: 44,
    },
});