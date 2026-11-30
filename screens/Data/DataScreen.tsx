import React, { useState } from 'react';
import { RefreshControl } from 'react-native';
import { ClearView, Pressable, ScrollView, Text } from '@/components/Themed';
import DataHeader from '@/components/Data/DataHeader';
import AnalyticsDisplay from '@/components/Data/AnalyticsDisplay';
import useHookData from '@/hooks/useHookData';
import useDataAnalytics from '@/hooks/useDataAnalytics';
import DetailedAnalytics from '@/components/Data/DetailedAnalytics';
import useTheme from '@/hooks/useTheme';

export default function DataScreen() {
    const [selectedView, setSelectedView] = useState<'summary' | 'analytics'>('summary');
    const { grayBackground, accentBlue } = useTheme();

    const { 
        selectTime, 
        selectedTime,
        data,
        refreshData,
    } = useHookData();
    const analytics = useDataAnalytics(selectedTime, selectedView === 'analytics');

    return (
        <>
            <DataHeader
                selectTime={selectTime}
                selectedTime={selectedTime}
            />
            <ClearView style={{ flexDirection: 'row', paddingHorizontal: 16, paddingTop: 12 }}>
                {(['summary', 'analytics'] as const).map(view => (
                    <Pressable
                        key={view}
                        accessibilityRole="tab"
                        accessibilityState={{ selected: selectedView === view }}
                        onPress={() => setSelectedView(view)}
                        style={{ flex: 1, alignItems: 'center', padding: 12, backgroundColor: grayBackground, borderBottomWidth: selectedView === view ? 3 : 0, borderColor: accentBlue }}
                    >
                        <Text style={{ fontWeight: '600' }}>{view === 'summary' ? 'Summary' : 'Analytics'}</Text>
                    </Pressable>
                ))}
            </ClearView>
            <ScrollView
                refreshControl={
                    <RefreshControl
                        refreshing={selectedView === 'analytics' && analytics.status === 'loading'}
                        onRefresh={selectedView === 'summary' ? refreshData : analytics.refresh}
                    />
                }
            >
                {selectedView === 'summary'
                    ? <AnalyticsDisplay data={data}/>
                    : <DetailedAnalytics {...analytics}/>}
            </ScrollView>
        </>
    );
}