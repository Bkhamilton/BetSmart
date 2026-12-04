import React, { useContext } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { HistorySyncContext } from '@/contexts/HistorySyncContext';
import useTheme from '@/hooks/useTheme';

const labels = {
    unavailable: 'Unavailable',
    pending: 'Pending',
    syncing: 'Syncing',
    synced: 'Synced',
    failed: 'Failed',
};

export default function HistorySyncStatus() {
    const { status, retry, hasHistoryWarning, warningStorageUnavailable } = useContext(HistorySyncContext);
    const theme = useTheme();
    const disabled = status === 'syncing' || status === 'unavailable';
    const statusColor = status === 'synced' ? theme.accentGreen : status === 'failed' ? theme.redText : theme.grayText;

    return (
        <View style={[styles.container, { borderColor: theme.grayBorder, backgroundColor: theme.grayBackground }]}>
            <View style={styles.row}>
                <View style={styles.message}>
                    <Text style={[styles.title, { color: theme.text }]}>History Sync</Text>
                    <Text accessibilityLiveRegion="polite" style={[styles.status, { color: theme.text }]}>
                        <Text style={{ color: statusColor }}>● </Text>{labels[status]}
                    </Text>
                </View>
                <Pressable
                    accessibilityRole="button"
                    accessibilityLabel="Sync history"
                    accessibilityState={{ disabled }}
                    disabled={disabled}
                    onPress={retry}
                    style={[styles.button, disabled && styles.disabled]}
                >
                    <Text style={{ color: theme.text, fontWeight: '600' }}>Sync</Text>
                </Pressable>
            </View>
            <Text style={[styles.detail, { color: theme.grayText }]}>
                History only; balances and transactions aren't synced.
            </Text>
            {hasHistoryWarning && (
                <Text accessibilityLiveRegion="polite" style={[styles.detail, { color: theme.text }]}>
                    Some history may be missing details.
                </Text>
            )}
            {warningStorageUnavailable && (
                <Text accessibilityLiveRegion="polite" style={[styles.detail, { color: theme.text }]}>
                    History notices couldn't be saved or loaded.
                </Text>
            )}
        </View>
    );
}

const styles = StyleSheet.create({
    container: {
        marginHorizontal: 20,
        marginVertical: 10,
        paddingHorizontal: 12,
        minHeight: 48,
        borderWidth: 1,
        borderRadius: 8,
        paddingVertical: 8,
    },
    row: {
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'space-between',
    },
    message: { flex: 1, flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center' },
    title: { fontSize: 16, fontWeight: '500', marginRight: 10 },
    status: { fontSize: 13 },
    detail: { fontSize: 12, marginTop: 2 },
    button: { minHeight: 44, minWidth: 44, alignItems: 'center', justifyContent: 'center' },
    disabled: { opacity: 0.5 },
});
