import React, { useState } from 'react';
import { StyleSheet, useWindowDimensions } from 'react-native';
import { Text, ScrollView, ClearView } from '@/components/Themed';
import InsightCard from '@/components/Insights/InsightCard';
import useTheme from '@/hooks/useTheme';

const CARD_SPACING = 16;

function DetailRow({ label, value }) {
    const { grayText } = useTheme();
    return (
        <ClearView style={styles.detailRow}>
            <Text style={[styles.detailLabel, { color: grayText }]}>{label}</Text>
            <Text style={styles.detailValue}>{value}</Text>
        </ClearView>
    );
}

function Meter({ label, value, percent }) {
    const { accentBlue, grayBorder } = useTheme();
    return (
        <ClearView style={styles.meter}>
            <DetailRow label={label} value={value} />
            <ClearView style={[styles.track, { backgroundColor: grayBorder }]}>
                <ClearView style={[styles.fill, { width: `${percent}%`, backgroundColor: accentBlue }]} />
            </ClearView>
        </ClearView>
    );
}

function Panel({ children }) {
    const { backgroundColor, grayBorder } = useTheme();
    return (
        <ClearView style={[styles.panel, { backgroundColor, borderColor: grayBorder }]}>
            {children}
        </ClearView>
    );
}

function UnitSizes() {
    const { grayBorder, grayText } = useTheme();
    return (
        <ClearView style={styles.unitRow}>
            {[['Small', '$5'], ['Medium', '$10'], ['Large', '$20']].map(([label, amount]) => (
                <ClearView key={label} style={[styles.unit, { borderColor: grayBorder }]}>
                    <Text style={[styles.unitLabel, { color: grayText }]}>{label}</Text>
                    <Text style={styles.unitValue}>{amount}</Text>
                </ClearView>
            ))}
        </ClearView>
    );
}

function TimelinePoint({ label, value }) {
    const { accentBlue } = useTheme();
    return (
        <ClearView style={styles.timelinePoint}>
            <ClearView style={[styles.timelineDot, { backgroundColor: accentBlue }]} />
            <ClearView style={styles.timelineDetail}>
                <DetailRow label={label} value={value} />
            </ClearView>
        </ClearView>
    );
}

const getExamples = () => [
    {
        title: 'Sticking to Your Unit',
        kind: 'On track',
        observation: 'Your last 10 recorded stakes stayed within your selected unit range.',
        takeaway: 'Keep checking your stakes against the plan you set.',
        visual: (
            <Panel>
                <UnitSizes />
                <Meter label="Within $5-$20" value="10 of 10 bets" percent={100} />
                <DetailRow label="Largest recorded stake" value="$20" />
            </Panel>
        ),
    },
    {
        title: 'Bigger Than Your Unit',
        kind: 'Pay attention',
        observation: '3 of your last 10 recorded stakes were above your large unit.',
        takeaway: 'Review whether those larger stakes matched your plan.',
        visual: (
            <Panel>
                <UnitSizes />
                <Meter label="Above $20" value="3 of 10 bets" percent={30} />
                <DetailRow label="Largest stake" value="$35 (+$15)" />
            </Panel>
        ),
    },
    {
        title: 'Chasing Losses',
        kind: 'Pay attention',
        observation: 'After 4 of your last 6 recorded losses, your next stake was larger.',
        takeaway: 'If that was not part of your plan, decide your next stake in advance.',
        visual: (
            <Panel>
                <Text style={styles.panelTitle}>ONE EXAMPLE</Text>
                <DetailRow label="Losing bet" value="$10 stake" />
                <Text style={styles.arrow}>↓</Text>
                <DetailRow label="Next recorded bet" value="$25 stake" />
                <Text style={styles.caption}>An increase after a loss does not establish intent.</Text>
            </Panel>
        ),
    },
    {
        title: 'Pushing Your Limits',
        kind: 'Pay attention',
        observation: 'Recorded stakes went over your daily limit on 2 of the last 7 days.',
        takeaway: 'Review your limit and the days that went over it.',
        visual: (
            <Panel>
                <Text style={styles.panelTitle}>EXAMPLE DAY</Text>
                <Meter label="Your daily limit" value="$100" percent={80} />
                <Meter label="Recorded stakes" value="$125" percent={100} />
                <DetailRow label="Over your limit" value="$25" />
            </Panel>
        ),
    },
    {
        title: 'When Bets Add Up',
        kind: 'Take a look',
        observation: 'Three recorded bets on the same event put $45 at risk together.',
        takeaway: 'Check your total exposure, not just the size of each bet.',
        visual: (
            <Panel>
                <Text style={styles.panelTitle}>SAME EVENT · OPEN BETS</Text>
                <DetailRow label="Bet 1" value="$10" />
                <DetailRow label="Bet 2" value="$15" />
                <DetailRow label="Bet 3" value="$20" />
                <DetailRow label="Combined exposure" value="$45" />
            </Panel>
        ),
    },
    {
        title: 'The Parlay Trade-Off',
        kind: 'Take a look',
        observation: 'See how this sample parlay compares with splitting the same stake across its legs.',
        takeaway: 'A larger potential payout comes with multiple outcomes needing to win.',
        visual: (
            <Panel>
                <Text style={styles.panelTitle}>$30 PARLAY · APPROX. +855 · LOST</Text>
                <DetailRow label="Leg 1 · +100 · Won" value="+$10" />
                <DetailRow label="Leg 2 · -110 · Lost" value="-$10" />
                <DetailRow label="Leg 3 · +150 · Won" value="+$15" />
                <DetailRow label="Parlay net result" value="-$30" />
                <DetailRow label="Singles net result" value="+$15" />
                <Text style={styles.caption}>Hypothetical singles: $10 on each leg, using the shown odds. Net results exclude returned stakes.</Text>
            </Panel>
        ),
    },
    {
        title: 'The Odds Tell a Story',
        kind: 'Take a look',
        observation: 'A winning record did not necessarily mean a profit in this sample.',
        takeaway: 'Look at the price and net result alongside the hit rate.',
        visual: (
            <Panel>
                <Text style={styles.panelTitle}>10 EXAMPLE BETS · -200 EACH</Text>
                <Meter label="Wins" value="6 of 10 · 60%" percent={60} />
                <DetailRow label="Stake per bet" value="$10" />
                <DetailRow label="Net result" value="-$10" />
                <Text style={styles.caption}>Six $5 profits minus four $10 losses.</Text>
            </Panel>
        ),
    },
    {
        title: 'The Line Is Moving',
        kind: 'Take a look',
        observation: 'The price changed before and after this sample bet was placed.',
        takeaway: 'Check the price and context when a market moves; movement alone does not tell you which side to take.',
        visual: (
            <Panel>
                <Text style={styles.panelTitle}>SAME SELECTION · EXAMPLE TIMELINE</Text>
                <TimelinePoint label="10:00 AM · Before" value="-110" />
                <TimelinePoint label="10:30 AM · Bet placed" value="-130" />
                <TimelinePoint label="11:00 AM · After" value="-145" />
                <Text style={styles.caption}>Prices shown as American odds, not a change in points.</Text>
            </Panel>
        ),
    },
    {
        title: 'Is the Risk Worth the Return?',
        kind: 'Take a look',
        observation: 'Compare the stakes and potential returns of these two example bets.',
        takeaway: 'Compare the amount at risk with the potential profit and your own stake plan.',
        visual: (
            <Panel>
                <Text style={styles.panelTitle}>RISKING A LOT FOR A LITTLE · -600</Text>
                <Meter label="Amount at risk" value="$1,000" percent={100} />
                <Meter label="Potential profit" value="$166.67" percent={16.67} />
                <DetailRow label="Total payout if won" value="$1,166.67" />
                <DetailRow label="Selected unit" value="$100 · 10 units" />
                <Text style={[styles.panelTitle, styles.secondExample]}>A LOT ON A LONGSHOT · +350</Text>
                <Meter label="Amount at risk" value="$20" percent={28.57} />
                <Meter label="Potential profit" value="$70" percent={100} />
                <DetailRow label="Small unit / usual single" value="$5 / $20" />
                <Text style={styles.caption}>Example only. Total payout includes the returned stake.</Text>
            </Panel>
        ),
    },
];

export default function BetAnalysis() {
    const { width } = useWindowDimensions();
    const { grayText } = useTheme();
    const [activeIndex, setActiveIndex] = useState(0);
    const cardWidth = width * 0.9;
    const examples = getExamples();

    return (
        <ClearView style={styles.container}>
            <ClearView style={styles.header}>
                <Text style={styles.headerTitle}>Betting Insights</Text>
                <Text style={[styles.headerCaption, { color: grayText }]}>Sample data · Swipe to explore</Text>
            </ClearView>
            <ScrollView
                horizontal
                showsHorizontalScrollIndicator={false}
                snapToInterval={cardWidth + CARD_SPACING}
                snapToAlignment="start"
                contentContainerStyle={[styles.scrollContainer, { paddingHorizontal: (width - cardWidth) / 2 }]}
                decelerationRate="fast"
                onMomentumScrollEnd={(event) => {
                    const index = Math.round(event.nativeEvent.contentOffset.x / (cardWidth + CARD_SPACING));
                    setActiveIndex(Math.max(0, Math.min(index, examples.length - 1)));
                }}
            >
                {examples.map((example) => (
                    <InsightCard
                        key={example.title}
                        title={example.title}
                        kind={example.kind}
                        observation={example.observation}
                        takeaway={example.takeaway}
                        width={cardWidth}
                    >
                        {example.visual}
                    </InsightCard>
                ))}
            </ScrollView>
            <Text style={[styles.counter, { color: grayText }]}>{activeIndex + 1} / {examples.length} sample insights</Text>
        </ClearView>
    );
}

const styles = StyleSheet.create({
    container: {
        paddingTop: 8,
    },
    header: {
        paddingHorizontal: 20,
    },
    headerTitle: {
        fontSize: 18,
        fontWeight: '600',
    },
    headerCaption: {
        fontSize: 12,
        marginTop: 4,
    },
    scrollContainer: {
        paddingVertical: 8,
    },
    detailRow: {
        flexDirection: 'row',
        justifyContent: 'space-between',
        alignItems: 'baseline',
        gap: 8,
        paddingVertical: 4,
    },
    detailLabel: {
        fontSize: 13,
        flex: 1,
    },
    detailValue: {
        fontSize: 13,
        fontWeight: '700',
        textAlign: 'right',
        flexShrink: 1,
    },
    panel: {
        borderWidth: 1,
        borderRadius: 12,
        padding: 12,
    },
    panelTitle: {
        fontSize: 10,
        fontWeight: '700',
        letterSpacing: 0.4,
        marginBottom: 5,
    },
    secondExample: {
        marginTop: 12,
    },
    unitRow: {
        flexDirection: 'row',
        gap: 6,
        marginBottom: 8,
    },
    unit: {
        flex: 1,
        borderWidth: 1,
        borderRadius: 8,
        padding: 6,
        alignItems: 'center',
    },
    unitLabel: {
        fontSize: 11,
    },
    unitValue: {
        fontSize: 14,
        fontWeight: '700',
    },
    timelinePoint: {
        flexDirection: 'row',
        alignItems: 'center',
    },
    timelineDot: {
        width: 7,
        height: 7,
        borderRadius: 4,
        marginRight: 8,
    },
    timelineDetail: {
        flex: 1,
    },
    meter: {
        marginVertical: 4,
    },
    track: {
        height: 6,
        borderRadius: 3,
        overflow: 'hidden',
        marginTop: 4,
    },
    fill: {
        height: '100%',
        borderRadius: 3,
    },
    arrow: {
        fontSize: 15,
        paddingLeft: 2,
    },
    caption: {
        fontSize: 11,
        lineHeight: 16,
        opacity: 0.8,
        marginTop: 8,
    },
    counter: {
        textAlign: 'center',
        fontSize: 11,
    },
});
