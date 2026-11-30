import React from 'react';
import renderer, { act } from 'react-test-renderer';
import useHookTransactions from '../useHookTransactions';
import { UserContext } from '@/contexts/UserContext';
import { DBContext } from '@/contexts/DBContext';
import { getTransactionInfoByUser } from '@/db/user-specific/Transactions';

jest.mock('@/contexts/UserContext', () => ({ UserContext: require('react').createContext({}) }));
jest.mock('@/contexts/DBContext', () => ({ DBContext: require('react').createContext({}) }));
jest.mock('@/db/user-specific/Transactions', () => ({ getTransactionInfoByUser: jest.fn() }));

const deferred = () => {
  let resolve;
  let reject;
  const promise = new Promise((res, rej) => { resolve = res; reject = rej; });
  return { promise, resolve, reject };
};

beforeEach(() => jest.resetAllMocks());

it('clears transactions immediately on account switch and ignores stale responses', async () => {
  const db = {};
  const first = deferred();
  const second = deferred();
  getTransactionInfoByUser.mockResolvedValueOnce([{ id: 'old' }])
    .mockReturnValueOnce(first.promise)
    .mockReturnValueOnce(second.promise);
  let latest;
  const renders = [];
  const Harness = () => {
    latest = useHookTransactions();
    renders.push(latest.transactions);
    return null;
  };
  const render = (id, signedIn = true) => (
    <UserContext.Provider value={{ signedIn, user: id == null ? null : { id, cloudUserId: `cloud-${id}` } }}>
      <DBContext.Provider value={{ db }}><Harness /></DBContext.Provider>
    </UserContext.Provider>
  );
  let tree;
  await act(async () => { tree = renderer.create(render(1)); });
  expect(latest.transactions).toEqual([{ id: 'old' }]);

  renders.length = 0;
  await act(async () => { tree.update(render(2)); });
  expect(renders.every(rows => rows.length === 0)).toBe(true);
  expect(latest.loading).toBe(true);

  await act(async () => { tree.update(render(3)); });
  await act(async () => { first.resolve([{ id: 'stale' }]); });
  expect(latest.transactions).toEqual([]);
  await act(async () => { second.resolve([{ id: 'new' }]); });
  expect(latest.transactions).toEqual([{ id: 'new' }]);

  renders.length = 0;
  await act(async () => { tree.update(render(null, false)); });
  expect(renders.every(rows => rows.length === 0)).toBe(true);
  expect(latest.loading).toBe(false);
  expect(getTransactionInfoByUser.mock.calls.map(call => call[1])).toEqual([1, 2, 3]);
  await act(async () => tree.unmount());
});

it('does not repopulate after sign-out and reports a load error separately', async () => {
  const db = {};
  const pending = deferred();
  getTransactionInfoByUser.mockReturnValueOnce(pending.promise)
    .mockRejectedValueOnce(new Error('database unavailable'));
  const consoleError = jest.spyOn(console, 'error').mockImplementation(() => {});
  let latest;
  const Harness = () => { latest = useHookTransactions(); return null; };
  const render = (user, signedIn) => (
    <UserContext.Provider value={{ user, signedIn }}>
      <DBContext.Provider value={{ db }}><Harness /></DBContext.Provider>
    </UserContext.Provider>
  );
  let tree;
  await act(async () => { tree = renderer.create(render({ id: 1 }, true)); });
  await act(async () => { tree.update(render(null, false)); });
  await act(async () => { pending.resolve([{ id: 'late' }]); });
  expect(latest.transactions).toEqual([]);
  await act(async () => { tree.update(render({ id: 2 }, true)); });
  expect(latest.transactions).toEqual([]);
  expect(latest.error.message).toBe('database unavailable');
  expect(latest.loading).toBe(false);
  await act(async () => tree.unmount());
  consoleError.mockRestore();
});

it('treats a cloud identity change as a different owner even with the same local id', async () => {
  const db = {};
  const next = deferred();
  getTransactionInfoByUser.mockResolvedValueOnce([{ id: 'first' }]).mockReturnValueOnce(next.promise);
  let latest;
  const Harness = () => { latest = useHookTransactions(); return null; };
  const render = (cloudUserId, authLoading = false) => (
    <UserContext.Provider value={{ user: { id: 1, cloudUserId }, signedIn: true, authLoading }}>
      <DBContext.Provider value={{ db }}><Harness /></DBContext.Provider>
    </UserContext.Provider>
  );
  let tree;
  await act(async () => { tree = renderer.create(render('first')); });
  expect(latest.transactions).toEqual([{ id: 'first' }]);
  await act(async () => { tree.update(render('second')); });
  expect(latest.transactions).toEqual([]);
  await act(async () => { tree.update(render('second', true)); });
  await act(async () => { next.resolve([{ id: 'late' }]); });
  expect(latest.transactions).toEqual([]);
  await act(async () => tree.unmount());
});
