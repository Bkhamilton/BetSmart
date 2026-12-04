import React from 'react';
import renderer, { act } from 'react-test-renderer';
import HistorySyncStatus from '../HistorySyncStatus';
import { HistorySyncContext } from '@/contexts/HistorySyncContext';

jest.mock('@/contexts/HistorySyncContext', () => ({
  HistorySyncContext: require('react').createContext({ status: 'unavailable', retry: () => {} }),
}));

it.each([
  ['pending', 'Pending', true],
  ['syncing', 'Syncing', false],
  ['synced', 'Synced', true],
  ['failed', 'Failed', true],
  ['unavailable', 'Unavailable', false],
])('renders %s and enables sync when appropriate', async (status, label, canRetry) => {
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
  expect(JSON.stringify(tree.toJSON())).toContain("balances and transactions aren't synced");
  expect(JSON.stringify(tree.toJSON())).not.toContain('Some betting history may be missing');
  const buttons = tree.root.findAll((node) =>
    node.props.accessibilityLabel === 'Sync history' && typeof node.props.onPress === 'function'
  );
  expect(buttons).toHaveLength(1);
  expect(buttons[0].props.disabled).toBe(!canRetry);
  expect(buttons[0].props.accessibilityState.disabled).toBe(!canRetry);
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
  expect(text).toContain('Some history may be missing details');
  expect(text).toContain("History notices couldn't be saved or loaded");
  await act(async () => tree.unmount());
});
