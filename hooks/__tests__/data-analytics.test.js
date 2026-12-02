import React from 'react';
import renderer, { act } from 'react-test-renderer';
import useDataAnalytics from '../useDataAnalytics';
import { getDataAnalytics } from '@/db/data/analytics';
import { UserContext } from '@/contexts/UserContext';
import { DBContext } from '@/contexts/DBContext';
import { HistorySyncContext } from '@/contexts/HistorySyncContext';

jest.mock('@/contexts/UserContext', () => ({ UserContext: require('react').createContext({}) }));
jest.mock('@/contexts/DBContext', () => ({ DBContext: require('react').createContext({}) }));
jest.mock('@/contexts/HistorySyncContext', () => ({ HistorySyncContext: require('react').createContext({}) }));
jest.mock('@/db/data/analytics', () => ({
  DATA_PERIODS: { '7D': '-7 days', All: null },
  getDataAnalytics: jest.fn(),
}));

const db = {};
let latest;
const Harness = ({ period, enabled }) => {
  latest = useDataAnalytics(period, enabled);
  return null;
};
const render = (id, period = '7D', revision = 0, enabled = true, trigger = false) => (
  <UserContext.Provider value={{ user: id ? { id } : null, trigger }}>
    <DBContext.Provider value={{ db }}>
      <HistorySyncContext.Provider value={{ revision }}>
        <Harness period={period} enabled={enabled} />
      </HistorySyncContext.Provider>
    </DBContext.Provider>
  </UserContext.Provider>
);

beforeEach(() => {
  jest.clearAllMocks();
  getDataAnalytics.mockResolvedValue({ count: 1 });
});

it('loads only when enabled and refreshes for period, sync and local changes', async () => {
  let tree;
  await act(async () => { tree = renderer.create(render(1, '7D', 0, false)); });
  expect(getDataAnalytics).not.toHaveBeenCalled();
  await act(async () => tree.update(render(1)));
  expect(getDataAnalytics).toHaveBeenLastCalledWith(db, 1, '-7 days');
  expect(latest.data.count).toBe(1);
  await act(async () => tree.update(render(1, 'All')));
  expect(getDataAnalytics).toHaveBeenLastCalledWith(db, 1, null);
  await act(async () => tree.update(render(1, 'All', 1)));
  await act(async () => tree.update(render(1, 'All', 1, true, true)));
  expect(getDataAnalytics).toHaveBeenCalledTimes(4);
  await act(async () => tree.unmount());
});

it('hides stale account and period results and ignores late requests', async () => {
  let resolveFirst;
  getDataAnalytics.mockImplementationOnce(() => new Promise(resolve => { resolveFirst = resolve; }));
  let tree;
  await act(async () => { tree = renderer.create(render(1)); });
  await act(async () => tree.update(render(2, 'All')));
  expect(latest.data.count).toBe(1);
  await act(async () => resolveFirst({ count: 999 }));
  expect(latest.data.count).toBe(1);
  await act(async () => tree.update(render(null)));
  expect(latest.status).toBe('unavailable');
  expect(latest.data).toBeNull();
  await act(async () => tree.unmount());
});

it('reports failures and allows retry', async () => {
  jest.spyOn(console, 'error').mockImplementation(() => {});
  getDataAnalytics.mockRejectedValueOnce(new Error('database unavailable'));
  let tree;
  try {
    await act(async () => { tree = renderer.create(render(1)); });
    expect(latest.status).toBe('error');
    await act(async () => latest.refresh());
    expect(latest.status).toBe('ready');
  } finally {
    if (tree) await act(async () => tree.unmount());
    jest.restoreAllMocks();
  }
});
