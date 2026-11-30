import React from 'react';
import { StyleSheet, Switch } from 'react-native';
import { Text, View } from '@/components/Themed';
import { useAppearance } from '@/contexts/AppearanceContext';
import useTheme from '@/hooks/useTheme';

export default function AppearanceSettings() {
    const { buttonGreen, grayText, redText } = useTheme();
    const { colorScheme, useDefault, loading, storageError, setUseDefault, setDarkMode } = useAppearance();

    return (
        <>
            <View style={styles.header}>
                <Text style={styles.headerText}>Appearance</Text>
            </View>
            <View style={styles.switchRow}>
                <Text style={styles.switchLabel}>Use Default</Text>
                <Switch
                    accessibilityLabel="Use Default"
                    accessibilityHint="Follow your device's appearance"
                    value={useDefault}
                    onValueChange={setUseDefault}
                    disabled={loading}
                    trackColor={{ true: buttonGreen }}
                />
            </View>
            <View style={styles.switchRow}>
                <Text style={[styles.switchLabel, useDefault && { color: grayText }]}>Dark Mode</Text>
                <Switch
                    accessibilityLabel="Dark Mode"
                    accessibilityHint={useDefault ? 'Turn off Use Default to choose a mode' : 'Choose light or dark mode'}
                    value={colorScheme === 'dark'}
                    onValueChange={setDarkMode}
                    disabled={loading || useDefault}
                    trackColor={{ true: buttonGreen }}
                />
            </View>
            {storageError && (
                <Text accessibilityLiveRegion="polite" style={[styles.error, { color: redText }]}>
                    Appearance preference could not be saved or loaded. Try changing it again.
                </Text>
            )}
        </>
    );
}

const styles = StyleSheet.create({
    header: {
        paddingHorizontal: 20,
        paddingVertical: 12,
    },
    headerText: {
        fontSize: 24,
        fontWeight: '500',
    },
    switchRow: {
        paddingHorizontal: 20,
        paddingVertical: 8,
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'space-between',
    },
    switchLabel: {
        fontSize: 18,
        fontWeight: '500',
    },
    error: {
        paddingHorizontal: 20,
        paddingVertical: 8,
    },
});
