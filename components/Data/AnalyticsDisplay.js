import React, { useEffect } from 'react';
import { StyleSheet } from 'react-native';
import { TouchableOpacity, Text, View } from '@/components/Themed';
import useTheme from '@/hooks/useTheme';

export default function AnalyticsDisplay({ data }) {

    const { grayBackground, grayBorder, iconColor, greenText, redText, text } = useTheme();

    const DataComponent = ({ title, value, label }) => {

        const displayValueText = () => {
            switch (label) {
                case '$':
                    return `$${value ? value.toFixed(2) : '0.00'}`;
                case 'Bets':
                    return `${value} Bets`;
                case '%':
                    return `${value ? value.toFixed(2) : '0.00'}%`;
                default:
                    return value;
            }
        }
        
        const styleValueText = () => {
            switch (title) {
                case 'Profit':
                    return { color: value > 0 ? greenText : value < 0 ? redText : text };
                case 'Bets':
                    return { color: value > 5 ? greenText : text };
                case 'Win Rate':
                    return { color: value >= 50 ? greenText : (value < 50 && value >= 40) ? text : redText };
                case 'ROI':
                    return { color: value > 0 ? greenText : value < 0 ? redText : text };
                default:
                    return {};
            }
        }

        return (
            <View>
                <View style={styles.outerContainer}>
                    <Text style={styles.dataTitleText}>{title}</Text>
                </View>
                <View style={[styles.dataContainer, { backgroundColor: grayBackground, borderColor: grayBorder }]}>
                    <Text style={[{ fontSize: 28, fontWeight: '600' }, styleValueText()]}>{displayValueText()}</Text>
                </View>
            </View>
        );
    }

    return (
        <View style={styles.container}>
            <DataComponent
                title="Profit"
                value={data.totalProfit}
                label="$"
            />
            <DataComponent
                title="Won Bets"
                value={data.wonBetCount}
                label="Bets"
            />
            <DataComponent
                title="Win Rate"
                value={data.winRate}
                label="%"
            />
            <DataComponent
                title="ROI"
                value={data.roi}
                label="%"
            />
            <DataComponent
                title="Total $ Bet"
                value={data.totalBetAmount}
                label="$"
            />
            <Text style={[styles.definition, { color: text }]}>
                Win rate uses all recorded slips, and ROI uses all recorded stake, including open and refunded slips.
            </Text>
        </View>
    );
}

const styles = StyleSheet.create({
    container: {
        paddingHorizontal: 10,
        paddingVertical: 16,
    },
    dataContainer: {
        borderWidth: 1,
        borderRadius: 8,
        width: '100%',
        height: 100,
        justifyContent: 'center',
        paddingHorizontal: 32,
    },
    dataTitleText: {
        fontSize: 20,
        fontWeight: '600',
    },
    outerContainer: {
        paddingVertical: 8,
        paddingLeft: 2,
    },
    definition: {
        fontSize: 13,
        lineHeight: 19,
        marginTop: 12,
    },
});