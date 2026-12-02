import React from 'react';
import renderer, { act } from 'react-test-renderer';
import InsightsScreen from '../InsightsScreen';
import AnalysisView from '../AnalysisView';
import { getActionableInsights } from '@/utils/insights';
import { DBContext } from '@/contexts/DBContext';
import { UserContext } from '@/contexts/UserContext';
import { HistorySyncContext } from '@/contexts/HistorySyncContext';

jest.mock('@/contexts/DBContext', () => ({ DBContext: require('react').createContext({}) }));
jest.mock('@/contexts/UserContext', () => ({ UserContext: require('react').createContext({}) }));
jest.mock('@/contexts/HistorySyncContext', () => ({ HistorySyncContext: require('react').createContext({}) }));
jest.mock('@/utils/insights', () => ({ getActionableInsights: jest.fn() }));
jest.mock('@/hooks/useHookInsights', () => () => ({ streak: 'hot', topBet: null }));
jest.mock('@/hooks/useTheme', () => () => ({ mainGreen: 'green' }));
jest.mock('@/components/Insights/InsightHeader', () => () => null);
jest.mock('@/components/Insights/ViewToggle', () => () => null);
jest.mock('../AnalysisView', () => () => null);
jest.mock('../TipsScreen', () => () => null);
jest.mock('@/api/sportsdb/players', () => ({ fetchAndUpdateRoster: jest.fn() }));

const db = {};
const render = (id, revision = 0, trigger = false, signedIn = true) => (
    <DBContext.Provider value={{ db }}>
        <UserContext.Provider value={{ user: id ? { id } : null, signedIn, trigger }}>
            <HistorySyncContext.Provider value={{ revision }}>
                <InsightsScreen />
            </HistorySyncContext.Provider>
        </UserContext.Provider>
    </DBContext.Provider>
);
const props = tree => tree.root.findByType(AnalysisView).props;

beforeEach(() => {
    jest.clearAllMocks();
    getActionableInsights.mockResolvedValue([{ id: 'one', message: 'A message', priority: 1 }]);
});

it('refreshes for history changes and never shows a previous account response', async () => {
    let resolveOld;
    getActionableInsights.mockImplementationOnce(() => new Promise(resolve => { resolveOld = resolve; }));
    let tree;
    await act(async () => { tree = renderer.create(render(1)); });
    expect(props(tree).insightStatus).toBe('loading');
    await act(async () => tree.update(render(2)));
    expect(props(tree).actionableInsights[0].message).toBe('A message');
    await act(async () => resolveOld([{ id: 'old', message: 'Previous account', priority: 1 }]));
    expect(props(tree).actionableInsights[0].message).toBe('A message');
    await act(async () => tree.update(render(2, 1)));
    await act(async () => tree.update(render(2, 1, true)));
    expect(getActionableInsights).toHaveBeenCalledTimes(4);
    await act(async () => tree.update(render(2, 1, true, false)));
    expect(props(tree).insightStatus).toBe('unavailable');
    expect(props(tree).actionableInsights).toEqual([]);
    await act(async () => tree.unmount());
});

it('shows an error and retries instead of returning an empty success', async () => {
    jest.spyOn(console, 'error').mockImplementation(() => {});
    getActionableInsights.mockRejectedValueOnce(new Error('database unavailable'));
    let tree;
    try {
        await act(async () => { tree = renderer.create(render(1)); });
        expect(props(tree).insightStatus).toBe('error');
        await act(async () => props(tree).onRetryInsights());
        expect(props(tree).insightStatus).toBe('ready');
        expect(props(tree).actionableInsights).toHaveLength(1);
    } finally {
        if (tree) await act(async () => tree.unmount());
        jest.restoreAllMocks();
    }
});
