import React from 'react';
import renderer, { act } from 'react-test-renderer';
import { StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import ProfileMainInfo from '../ProfilePage/ProfileMainInfo';
import BankrollManagement from '../ProfilePage/BankrollManagement';
import ProgressBar from '@/components/Helpers/ProgressBar';
import { UserContext } from '@/contexts/UserContext';
import { DBContext } from '@/contexts/DBContext';
import { HistorySyncContext } from '@/contexts/HistorySyncContext';
import { getTotalBetSlips } from '@/db/betslips/BetSlips';
import { getProfitByPeriod } from '@/db/data/data';
import useRouting from '@/hooks/useRouting';
import { useColorScheme } from '@/components/useColorScheme';
import Colors from '@/constants/Colors';

jest.mock('@/contexts/UserContext', () => ({ UserContext: require('react').createContext({}) }));
jest.mock('@/contexts/DBContext', () => ({ DBContext: require('react').createContext({}) }));
jest.mock('@/contexts/HistorySyncContext', () => ({ HistorySyncContext: require('react').createContext({ revision: 0 }) }));
jest.mock('@/db/betslips/BetSlips', () => ({ getTotalBetSlips: jest.fn() }));
jest.mock('@/db/data/data', () => ({ getProfitByPeriod: jest.fn() }));
jest.mock('@/hooks/useRouting', () => jest.fn());
jest.mock('@/components/useColorScheme', () => ({ useColorScheme: jest.fn(() => 'light') }));

const db = {};
const user = { id: 1, name: 'Test User', username: 'test-user' };
const context = { signedIn: true, user, userBalance: [], preferences: { bankroll: 0 } };
const text = tree => tree.root.findAllByType(Text).map(node => node.props.children).join(' ');
const render = (component, value = context, revision = 0) => (
  <UserContext.Provider value={value}>
    <DBContext.Provider value={{ db }}>
      <HistorySyncContext.Provider value={{ revision }}>
        {component}
      </HistorySyncContext.Provider>
    </DBContext.Provider>
  </UserContext.Provider>
);

beforeEach(() => {
  jest.clearAllMocks();
  useColorScheme.mockReturnValue('light');
  getTotalBetSlips.mockResolvedValue(4);
  getProfitByPeriod.mockResolvedValue(-12.5);
  useRouting.mockReturnValue({ handleEditProfile: jest.fn(), handleEditPreferences: jest.fn() });
});

it('shows unique-slip counts and all-time net profit, and refreshes after sync', async () => {
  let tree;
  await act(async () => { tree = renderer.create(render(<ProfileMainInfo />)); });
  expect(text(tree)).toContain('4 Total Bets -$12.50 Net Profit');
  expect(text(tree)).not.toContain('All Time');
  expect(getTotalBetSlips).toHaveBeenCalledWith(db, 1);
  expect(getProfitByPeriod).toHaveBeenCalledWith(db, 1);
  getTotalBetSlips.mockResolvedValue(5);
  getProfitByPeriod.mockResolvedValue(25);
  await act(async () => tree.update(render(<ProfileMainInfo />, context, 1)));
  expect(text(tree)).toContain('5 Total Bets $25.00 Net Profit');
  await act(async () => tree.unmount());
});

it('does not expose the previous account statistics while loading or after an old request resolves', async () => {
  let resolveFirst;
  getProfitByPeriod.mockImplementationOnce(() => new Promise(resolve => { resolveFirst = resolve; }));
  let tree;
  await act(async () => { tree = renderer.create(render(<ProfileMainInfo />)); });
  expect(text(tree)).toContain('-- Total Bets -- Net Profit');
  await act(async () => tree.update(render(<ProfileMainInfo />, { ...context, user: { ...user, id: 2 } })));
  await act(async () => resolveFirst(999));
  expect(text(tree)).toContain('-$12.50');
  expect(text(tree)).not.toContain('999');
  await act(async () => tree.update(render(<ProfileMainInfo />, { signedIn: false, user: null })));
  expect(text(tree)).toContain('0 Total Bets $0.00 Net Profit');
  await act(async () => tree.unmount());
});

it('shows a retryable error instead of a fabricated zero when statistics fail', async () => {
  jest.spyOn(console, 'error').mockImplementation(() => {});
  getProfitByPeriod.mockRejectedValueOnce(new Error('read failed'));
  let tree;
  try {
    await act(async () => { tree = renderer.create(render(<ProfileMainInfo />)); });
    expect(text(tree)).toContain('Statistics could not be loaded');
    const retry = tree.root.findAllByType(TouchableOpacity).find(node => node.props.accessibilityLabel === 'Retry profile statistics');
    await act(async () => retry.props.onPress());
    expect(text(tree)).toContain('-$12.50');
  } finally {
    if (tree) await act(async () => tree.unmount());
    jest.restoreAllMocks();
  }
});

it.each([undefined, null, 0, -100, 'invalid'])('shows an empty graph and preferences setup for bankroll %s', async (bankroll) => {
  const handleEditPreferences = jest.fn();
  useRouting.mockReturnValue({ handleEditPreferences });
  let tree;
  await act(async () => {
    tree = renderer.create(render(<BankrollManagement />, {
      ...context, userBalance: [{ bookieName: 'DraftKings', balance: 25 }],
      preferences: bankroll === undefined ? undefined : { bankroll },
    }));
  });
  expect(text(tree)).toContain('Total Bankroll Not set');
  expect(text(tree)).toContain('Tracking only—not an enforced spending limit.');
  expect(text(tree)).not.toMatch(/\$|%|DraftKings/);
  const graph = tree.root.findByType(ProgressBar);
  expect(graph.props.empty).toBe(true);
  expect(graph.props.segments).toEqual([]);
  expect(graph.props.unallocatedPercentage).toBe(0);
  const track = graph.findByType(View);
  expect(track.props.accessible).toBe(true);
  expect(track.props.accessibilityRole).toBe('image');
  expect(track.props.accessibilityLabel).toBe('Bankroll not set. Allocation chart unavailable.');
  expect(track.findAllByType(View)).toHaveLength(1);
  const edit = tree.root.findByType(TouchableOpacity);
  expect(edit.props.accessibilityRole).toBe('button');
  expect(StyleSheet.flatten(edit.props.style).minHeight).toBeGreaterThanOrEqual(44);
  await act(async () => edit.props.onPress());
  expect(handleEditPreferences).toHaveBeenCalledTimes(1);
  await act(async () => tree.unmount());
});

it('updates from setup to a valid allocation, and resets when preferences clear', async () => {
  let tree;
  await act(async () => { tree = renderer.create(render(<BankrollManagement />)); });
  const configured = {
    ...context, preferences: { bankroll: 100 }, userBalance: [{ bookieName: 'DraftKings', balance: 25 }],
  };
  await act(async () => tree.update(render(<BankrollManagement />, configured)));
  expect(tree.root.findByType(ProgressBar).props.segments[0].percentage).toBe(25);
  expect(tree.root.findByType(ProgressBar).props.unallocatedPercentage).toBe(75);
  await act(async () => tree.update(render(<BankrollManagement />, { ...context, preferences: null })));
  expect(text(tree)).toContain('Total Bankroll Not set');
  expect(tree.root.findByType(ProgressBar).props.empty).toBe(true);
  await act(async () => tree.unmount());
});

it.each([125, -25])('explains out-of-range balance %s rather than rendering negative chart widths', async (balance) => {
  let tree;
  await act(async () => {
    tree = renderer.create(render(<BankrollManagement />, {
      ...context, preferences: { bankroll: 100 }, userBalance: [{ bookieName: 'DraftKings', balance }],
    }));
  });
  expect(text(tree)).toContain('outside your configured bankroll range');
  expect(tree.root.findAllByType(ProgressBar)).toHaveLength(0);
  await act(async () => tree.unmount());
});

it.each(['light', 'dark'])('uses a hollow themed track in %s mode without rendering supplied allocation', async (scheme) => {
  useColorScheme.mockReturnValue(scheme);
  let tree;
  await act(async () => {
    tree = renderer.create(
      <ProgressBar empty segments={[{ percentage: 25, color: 'red' }]} unallocatedPercentage={75} />
    );
  });
  const track = tree.root.findByType(View);
  expect(StyleSheet.flatten(track.props.style)).toMatchObject({
    height: 20,
    borderRadius: 10,
    borderWidth: 1,
    borderColor: scheme === 'dark' ? '#dedede' : '#1f1f1f',
    backgroundColor: Colors[scheme].grayBackground,
  });
  expect(track.findAllByType(View)).toHaveLength(1);
  await act(async () => tree.unmount());
});

it('retains sign-in guidance and hides setup and stale balances after sign-out', async () => {
  let tree;
  const configured = {
    ...context, preferences: { bankroll: 100 }, userBalance: [{ bookieName: 'DraftKings', balance: 25 }],
  };
  await act(async () => { tree = renderer.create(render(<BankrollManagement />, configured)); });
  await act(async () => tree.update(render(<BankrollManagement />, { ...configured, signedIn: false })));
  expect(text(tree)).toContain('Sign in and set up your preferences to use Bankroll Management.');
  expect(text(tree)).toContain('Total Bankroll Not set');
  expect(text(tree)).not.toMatch(/\$|%|DraftKings|Edit Preferences/);
  expect(tree.root.findAllByType(TouchableOpacity)).toHaveLength(0);
  expect(tree.root.findByType(ProgressBar).props.empty).toBe(true);
  await act(async () => tree.unmount());
});

it('keeps a configured bankroll with missing balances fully unallocated, not unset', async () => {
  let tree;
  await act(async () => {
    tree = renderer.create(render(<BankrollManagement />, {
      ...context, preferences: { bankroll: 100 }, userBalance: null,
    }));
  });
  const graph = tree.root.findByType(ProgressBar);
  expect(graph.props.empty).not.toBe(true);
  expect(graph.props.segments).toEqual([]);
  expect(graph.props.unallocatedPercentage).toBe(100);
  expect(text(tree)).not.toContain('Not set');
  expect(graph.findAllByType(View)).toHaveLength(2);
  await act(async () => tree.unmount());
});
