import React from 'react';
import { ScrollView, ClearView, Text, View, TouchableOpacity } from '@/components/Themed';
import InsightIntro from '@/components/Insights/InsightIntro/InsightIntro';
import BetAnalysis from '@/components/Insights/BetAnalysis/BetAnalysis';
import BankManagement from '@/components/Insights/BankManagement/BankManagement';
import TopBet from '@/components/Insights/TopBet/TopBet';
import PreferenceAdherence from '@/components/Insights/PreferenceAdherence/PreferenceAdherence';

interface AnalysisViewProps {
    streak: any;
    topBet: any;
    actionableInsights: { id: string; message: string; priority: number; }[];
    insightStatus: 'loading' | 'ready' | 'error' | 'unavailable';
    onRetryInsights: () => void;
}

export default function AnalysisView({ streak, topBet, actionableInsights, insightStatus, onRetryInsights }: AnalysisViewProps) {
    
    const renderInsightCard = (insight : any, index : number) => (
        <ClearView key={insight.id} style={{
            margin: 8,
        }}>
            <Text style={{ 
                fontSize: 16, 
                fontWeight: '500', 
                textAlign: 'center',
            }}>
                {insight.message}
            </Text>
        </ClearView>
    );

    return (
        <ScrollView>
            <InsightIntro streak={streak} />
            <BetAnalysis />
            {insightStatus === 'loading' && <Text style={{ textAlign: 'center', padding: 16 }}>Loading your insights...</Text>}
            {insightStatus === 'error' && (
                <ClearView style={{ alignItems: 'center', padding: 16 }}>
                    <Text style={{ textAlign: 'center' }}>Insights could not be loaded. Check that settled bets have valid stakes and payouts, then try again.</Text>
                    <TouchableOpacity onPress={onRetryInsights} accessibilityRole="button" accessibilityLabel="Retry insights">
                        <Text style={{ padding: 8, fontWeight: '600' }}>Retry</Text>
                    </TouchableOpacity>
                </ClearView>
            )}
            {insightStatus === 'ready' && actionableInsights.length === 0 && (
                <Text style={{ textAlign: 'center', padding: 16 }}>No recorded patterns meet the insight criteria yet.</Text>
            )}
            {/* Insight #1 - Top Performer */}
            {actionableInsights.length > 0 && (
                <View style={{ padding: 16, justifyContent: 'center', alignItems: 'center' }}>
                    {renderInsightCard(actionableInsights[0], 0)}
                </View>
            )}
            <TopBet betSlip={topBet}/>
            {actionableInsights.length > 1 && (
                <View style={{ padding: 16, justifyContent: 'center', alignItems: 'center' }}>
                    {renderInsightCard(actionableInsights[1], 1)}
                </View>
            )}
            {/* Top Props */}
            <BankManagement streak={streak} />
            <PreferenceAdherence />
            {actionableInsights.length > 2 && (
                <ClearView style={{ padding: 16, justifyContent: 'center', alignItems: 'center' }}>
                    {renderInsightCard(actionableInsights[2], 2)}
                </ClearView>
            )}
            {/* Behavioral Analysis */}
            {/* Learning Opportunities */}
            {/* Future: Comparative Analysis */}
        </ScrollView>
    );
}
