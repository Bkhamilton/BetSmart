import React from 'react';
import { ActivityIndicator, StyleSheet } from 'react-native';
import { ClearView, Pressable, ScrollView, Text, View } from '@/components/Themed';
import useTheme from '@/hooks/useTheme';

const money = value => `${value < 0 ? '-' : ''}$${Math.abs(value).toFixed(2)}`;

function Breakdown({ title, groups }) {
    const { grayBackground, grayBorder, grayText } = useTheme();
    return (
        <View style={styles.section}>
            <Text accessibilityRole="header" style={styles.heading}>{title}</Text>
            {groups.map(group => (
                <View key={group.name} style={[styles.row, { backgroundColor: grayBackground, borderColor: grayBorder }]}>
                    <Text style={styles.rowTitle}>{group.name}</Text>
                    <Text>{money(group.profit)} net profit{group.incomplete ? ' (incomplete)' : ''}</Text>
                    <Text style={{ color: grayText }}>{group.count} recorded {group.count === 1 ? 'slip' : 'slips'} · {group.settled} wins/losses</Text>
                </View>
            ))}
        </View>
    );
}

export default function DetailedAnalytics({ status, data, refresh }) {
    const { grayBackground, grayText, accentBlue, accentGreen, redText } = useTheme();
    if (status === 'loading') {
        return <ActivityIndicator accessibilityLabel="Loading analytics" style={styles.message} color={accentBlue} />;
    }
    if (status === 'error') {
        return (
            <View style={styles.message}>
                <Text>Unable to load analytics.</Text>
                <Pressable accessibilityRole="button" onPress={refresh} style={styles.retry}>
                    <Text>Try again</Text>
                </Pressable>
            </View>
        );
    }
    if (status === 'unavailable') return <Text style={styles.message}>Sign in to see your analytics.</Text>;
    if (!data.count) return <Text style={styles.message}>No recorded slips in this time period.</Text>;

    const chart = data.trend.slice(-30);
    const max = Math.max(1, ...chart.map(day => Math.abs(day.cumulative)));
    return (
        <View style={styles.container}>
            <Text style={[styles.note, { color: grayText }]}>
                Based on slip dates. Net profit includes settled wins and losses; pending and refunded slips contribute $0.
            </Text>
            {data.incomplete > 0 && (
                <Text accessibilityRole="alert" style={styles.note}>
                    {data.incomplete} winning {data.incomplete === 1 ? 'slip has' : 'slips have'} no payout recorded. Profit is excluded from these totals.
                </Text>
            )}
            <View style={styles.section}>
                <Text accessibilityRole="header" style={styles.heading}>Cumulative profit</Text>
                {chart.length === 0 ? (
                    <Text>No settled wins or losses in this period.</Text>
                ) : (
                    <>
                        <Text style={[styles.note, { color: grayText }]}>
                            {data.trend.length > 30 ? 'Last 30 days with settled slips; cumulative total includes the whole selected period.' : 'Days with settled slips in the selected period.'}
                        </Text>
                        <ScrollView horizontal showsHorizontalScrollIndicator accessibilityLabel="Cumulative profit by slip date">
                            <ClearView style={styles.chart}>
                                {chart.map(day => (
                                    <ClearView key={day.date} style={styles.chartColumn} accessible accessibilityLabel={`${day.date}, cumulative profit ${money(day.cumulative)}${day.cumulativeIncomplete ? ', incomplete payouts' : ''}`}>
                                        <Text style={styles.chartValue}>{money(day.cumulative)}</Text>
                                        <ClearView style={styles.chartArea}>
                                            <ClearView style={styles.chartHalf}>
                                                {day.cumulative >= 0 && <ClearView style={{ height: Math.max(2, 55 * day.cumulative / max), backgroundColor: accentGreen, width: 20 }} />}
                                            </ClearView>
                                            <ClearView style={[styles.chartHalf, styles.chartBottom, { borderColor: grayText }]}>
                                                {day.cumulative < 0 && <ClearView style={{ height: Math.max(2, 55 * -day.cumulative / max), backgroundColor: redText, width: 20 }} />}
                                            </ClearView>
                                        </ClearView>
                                        <Text style={styles.chartDate}>{day.date}</Text>
                                    </ClearView>
                                ))}
                            </ClearView>
                        </ScrollView>
                        <View style={[styles.row, { backgroundColor: grayBackground }]}>
                            <Text>Period net profit: {money(data.trend[data.trend.length - 1].cumulative)}{data.incomplete ? ' (incomplete)' : ''}</Text>
                        </View>
                        {[...chart].reverse().map(day => (
                            <View key={day.date} style={[styles.row, { backgroundColor: grayBackground }]}>
                                <Text>{day.date}</Text>
                                <Text>Day: {money(day.profit)}{day.incomplete ? ' (incomplete)' : ''} · Cumulative: {money(day.cumulative)}{day.cumulativeIncomplete ? ' (incomplete)' : ''}</Text>
                            </View>
                        ))}
                    </>
                )}
            </View>
            <Breakdown title="Sportsbooks" groups={data.sportsbooks} />
            <Breakdown title="Sports" groups={data.sports} />
            <Breakdown title="Leagues" groups={data.leagues} />
            <Text style={[styles.note, { color: grayText }]}>
                Each slip is counted once per breakdown. Multi-sport or multi-league slips are grouped separately; slips with missing categories are shown as Unknown.
            </Text>
        </View>
    );
}

const styles = StyleSheet.create({
    container: { padding: 16 },
    message: { margin: 24 },
    retry: { paddingVertical: 12, alignSelf: 'flex-start' },
    note: { fontSize: 13, lineHeight: 19, marginBottom: 12 },
    section: { marginBottom: 24 },
    heading: { fontSize: 20, fontWeight: '700', marginBottom: 10 },
    row: { borderWidth: 1, borderRadius: 8, padding: 12, marginBottom: 8, gap: 4 },
    rowTitle: { fontWeight: '700', fontSize: 16 },
    chart: { flexDirection: 'row', paddingVertical: 8 },
    chartColumn: { width: 90, alignItems: 'center' },
    chartValue: { fontSize: 11 },
    chartArea: { height: 110, width: '100%' },
    chartHalf: { height: 55, justifyContent: 'flex-end', alignItems: 'center' },
    chartBottom: { justifyContent: 'flex-start', borderTopWidth: 1 },
    chartDate: { fontSize: 12, marginTop: 4 },
});
