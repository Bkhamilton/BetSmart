import React from 'react';
import { StyleSheet } from 'react-native';
import { Text, ClearView } from '@/components/Themed';
import useTheme from '@/hooks/useTheme';

export default function InsightCard({ title, kind, observation, takeaway, width, children }) {
    const { grayBackground, grayBorder, grayText, accentBlue } = useTheme();

    return (
        <ClearView style={[styles.card, { width, backgroundColor: grayBackground, borderColor: grayBorder }]}>
            <ClearView style={styles.eyebrowRow}>
                <Text style={[styles.eyebrow, { color: accentBlue }]}>{kind}</Text>
                <Text style={[styles.sample, { color: grayText }]}>SAMPLE</Text>
            </ClearView>
            <Text style={styles.title}>{title}</Text>
            <Text style={[styles.observation, { color: grayText }]}>{observation}</Text>
            <ClearView style={styles.visual}>{children}</ClearView>
            <ClearView style={[styles.takeaway, { borderColor: grayBorder }]}>
                <Text style={[styles.takeawayLabel, { color: accentBlue }]}>CONSIDER</Text>
                <Text style={styles.takeawayText}>{takeaway}</Text>
            </ClearView>
        </ClearView>
    );
}

const styles = StyleSheet.create({
    card: {
        borderWidth: 1,
        borderRadius: 12,
        padding: 16,
        marginRight: 16,
    },
    eyebrowRow: {
        flexDirection: 'row',
        justifyContent: 'space-between',
        alignItems: 'center',
        marginBottom: 8,
    },
    eyebrow: {
        fontSize: 11,
        fontWeight: '700',
        letterSpacing: 0.6,
        textTransform: 'uppercase',
    },
    sample: {
        fontSize: 10,
        fontWeight: '700',
        letterSpacing: 0.5,
    },
    title: {
        fontSize: 18,
        fontWeight: '700',
        marginBottom: 6,
    },
    observation: {
        fontSize: 14,
        lineHeight: 20,
    },
    visual: {
        marginTop: 12,
        marginBottom: 12,
    },
    takeaway: {
        borderTopWidth: 1,
        paddingTop: 12,
        marginTop: 'auto',
    },
    takeawayLabel: {
        fontSize: 10,
        fontWeight: '700',
        letterSpacing: 0.6,
        marginBottom: 4,
    },
    takeawayText: {
        fontSize: 13,
        lineHeight: 19,
    },
});
