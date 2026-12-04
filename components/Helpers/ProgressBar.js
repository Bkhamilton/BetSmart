import React from 'react';
import { StyleSheet } from 'react-native';
import { View } from '@/components/Themed';
import useTheme from '@/hooks/useTheme';

export default function ProgressBar({ segments, unallocatedPercentage, empty = false }) {

    const { grayText, grayBorder, grayBackground } = useTheme();

    return (
        <View
            accessible={empty}
            accessibilityRole={empty ? 'image' : undefined}
            accessibilityLabel={empty ? 'Bankroll not set. Allocation chart unavailable.' : undefined}
            style={[
                styles.progressBarContainer,
                { backgroundColor: grayBackground },
                empty && { borderWidth: 1, borderColor: grayText },
            ]}
        >
            {!empty && (
                <>
                    {segments.map((segment, index) => (
                        <View
                            key={index}
                            style={[
                                styles.progressSegment,
                                { width: `${segment.percentage}%`, backgroundColor: segment.color },
                            ]}
                        />
                    ))}
                    <View
                        style={[
                            styles.progressSegment,
                            { width: `${unallocatedPercentage}%`, backgroundColor: grayBorder },
                        ]}
                    />
                </>
            )}
        </View>
    );
}

const styles = StyleSheet.create({
    progressBarContainer: {
        height: 20,
        flexDirection: 'row',
        borderRadius: 10,
        overflow: 'hidden',
    },
    progressSegment: {
        height: '100%',
    },
});