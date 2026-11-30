import React from 'react';
import renderer, { act } from 'react-test-renderer';
import HistorySyncStatus from '../HistorySyncStatus';
import { HistorySyncContext } from '@/contexts/HistorySyncContext';

jest.mock('@/contexts/HistorySyncContext', () => ({
  HistorySyncContext: require('react').createContext({ status: 'unavailable', retry: () => {} }),
}));

it.each([
  ['pending', 'Account sync pending', true],
  ['syncing', 'Syncing account data', false],
  ['synced', 'Last account sync completed', false],
  ['failed', 'Account sync failed', true],
  ['unavailable', 'Account sync unavailable', false],
])('renders %s and offers retry only when appropriate', async (status, label, canRetry) => {
  const retry = jest.fn();
  let tree;
  await act(async () => {
    tree = renderer.create(
      <HistorySyncContext.Provider value={{ status, retry }}>
        <HistorySyncStatus />
      </HistorySyncContext.Provider>
    );
  });
  expect(JSON.stringify(tree.toJSON())).toContain(label);
  expect(JSON.stringify(tree.toJSON())).toContain('Bet history, sportsbooks, ledger transactions, preferences, and bonus records can sync after the Phase 5 server migrations are applied');
  expect(JSON.stringify(tree.toJSON())).toContain('Bankroll balances derive from the ledger');
  expect(JSON.stringify(tree.toJSON())).toContain('Legacy mapping or currency conflicts may need reconciliation');
  expect(JSON.stringify(tree.toJSON())).not.toContain('Bonuses are not yet synced');
  expect(JSON.stringify(tree.toJSON())).not.toContain('Some betting history may be missing');
  if (status === 'failed') {
    expect(JSON.stringify(tree.toJSON())).toContain('Check your connection and retry');
    expect(JSON.stringify(tree.toJSON())).toContain('saved on this device are retained');
  }
  const buttons = tree.root.findAll((node) =>
    node.props.accessibilityLabel === 'Retry account sync' && typeof node.props.onPress === 'function'
  );
  expect(buttons).toHaveLength(canRetry ? 1 : 0);
  if (canRetry) {
    await act(async () => buttons[0].props.onPress());
    expect(retry).toHaveBeenCalledTimes(1);
  }
  await act(async () => tree.unmount());
});

it('shows a generic restore warning and notice-storage failure without exposing details', async () => {
  let tree;
  await act(async () => {
    tree = renderer.create(
      <HistorySyncContext.Provider value={{ status: 'synced', retry: jest.fn(), hasHistoryWarning: true, warningStorageUnavailable: true }}>
        <HistorySyncStatus />
      </HistorySyncContext.Provider>
    );
  });
  const text = JSON.stringify(tree.toJSON());
  expect(text).toContain('Some betting history may be missing historical details');
  expect(text).toContain('Account records may have legacy or currency conflicts');
  expect(text).toContain('History notices could not be saved or loaded');
  await act(async () => tree.unmount());
});
