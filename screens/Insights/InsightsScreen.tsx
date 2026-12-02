import React, { useState, useEffect, useContext } from 'react';
import { ActivityIndicator } from 'react-native';
import { DBContext } from '@/contexts/DBContext';
import { UserContext } from '@/contexts/UserContext';
import { HistorySyncContext } from '@/contexts/HistorySyncContext';
import { View } from '@/components/Themed';
import InsightHeader from '@/components/Insights/InsightHeader';
import ViewToggle from '@/components/Insights/ViewToggle';
import AnalysisView from './AnalysisView';
import TipsScreen from './TipsScreen';
import useHookInsightsPage from '@/hooks/useHookInsights';
import { fetchAndUpdateRoster } from '@/api/sportsdb/players';
import { getActionableInsights } from '@/utils/insights';
import useTheme from '@/hooks/useTheme';

export default function InsightScreen() {

    const { streak, topBet } = useHookInsightsPage();

    const { db } = useContext(DBContext);

    const { user, signedIn, trigger } = useContext(UserContext);
    const { revision } = useContext(HistorySyncContext);

    const { mainGreen } = useTheme();

    const [insightState, setInsightState] = useState<{
        owner: number | null;
        status: 'loading' | 'ready' | 'error';
        insights: { id: string; message: string; priority: number }[];
    }>({ owner: null, status: 'loading', insights: [] });
    const [retry, setRetry] = useState(0);
    const [selectedView, setSelectedView] = useState<'analysis' | 'tips'>('analysis');
    const [isTransitioning, setIsTransitioning] = useState(false);

    useEffect(() => {
        let active = true;
        if (!user || !signedIn || !db) {
            setInsightState({ owner: null, status: 'loading', insights: [] });
            return () => { active = false; };
        }
        const owner = user.id;
        setInsightState({ owner, status: 'loading', insights: [] });
        getActionableInsights(db, owner).then(insights => {
            if (active) setInsightState({ owner, status: 'ready', insights });
        }).catch(error => {
            console.error('Unable to load actionable insights:', error);
            if (active) setInsightState({ owner, status: 'error', insights: [] });
        });
        return () => { active = false; };
    }, [db, user?.id, signedIn, revision, trigger, retry]);

    const refreshPlayers = async () => {
        await fetchAndUpdateRoster(db);
    }

    const tempFunction = async () => {
        
    }

    const handleViewChange = async (view: 'analysis' | 'tips') => {
        if (view === selectedView) return;
        
        setIsTransitioning(true);
        // Simulate loading delay for smooth transition
        setTimeout(() => {
            setSelectedView(view);
            setIsTransitioning(false);
        }, 300);
    };

    const renderContent = () => {
        if (isTransitioning) {
            return (
                <View style={{ flex: 1, justifyContent: 'center', alignItems: 'center' }}>
                    <ActivityIndicator size="large" color={mainGreen} />
                </View>
            );
        }

        if (selectedView === 'analysis') {
            return (
                <AnalysisView 
                    streak={streak}
                    topBet={topBet}
                    actionableInsights={signedIn && user && insightState.owner === user.id ? insightState.insights : []}
                    insightStatus={!signedIn || !user ? 'unavailable' : insightState.owner === user.id ? insightState.status : 'loading'}
                    onRetryInsights={() => setRetry(value => value + 1)}
                />
            );
        }

        return <TipsScreen />;
    };

    return (
        <>
            <InsightHeader
                onPress={tempFunction}
            />
            <ViewToggle 
                selectedView={selectedView}
                onViewChange={handleViewChange}
            />
            {renderContent()}
        </>
    );
}