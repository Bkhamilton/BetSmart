import React from 'react';
import renderer, { act } from 'react-test-renderer';
import { Alert } from 'react-native';
import useUserBalDataState from '../useUserBalDataState';
import { DBContext } from '@/contexts/DBContext';
import { UserContext } from '@/contexts/UserContext';
import { removeUserBookieBalance, reactivateUserBookieBalance } from '@/db/user-specific/UserBookieLifecycle';
import { getBalanceByUser } from '@/db/user-specific/Balance';

jest.mock('@/contexts/DBContext', () => ({ DBContext: require('react').createContext({}) }));
jest.mock('@/contexts/UserContext', () => ({ UserContext: require('react').createContext({}) }));
jest.mock('@/db/user-specific/UserBookieLifecycle', () => ({
  removeUserBookieBalance: jest.fn(), reactivateUserBookieBalance: jest.fn(),
}));
jest.mock('@/db/user-specific/Balance', () => ({
  insertBalance: jest.fn(), getBalanceByUser: jest.fn(),
}));
jest.mock('@/db/user-specific/BalanceLedger', () => ({
  recordCashMovement: jest.fn(), recordOpeningBalance: jest.fn(),
}));
jest.mock('@/db/user-specific/Transactions', () => ({
  getTransactionsByUser: jest.fn(async () => []),
  getMonthlyWithdrawals: jest.fn(async () => 0),
  getMonthlyDeposits: jest.fn(async () => 0),
  getMonthlyBookieActivity: jest.fn(async () => null),
}));

let actions;
function Observer() {
  actions = useUserBalDataState();
  return null;
}

it('removes atomically and reactivates a deleted association through the lifecycle helper', async () => {
  const db = {
    withTransactionAsync: jest.fn(async (callback) => callback()),
    getFirstAsync: jest.fn(async () => ({ deletedAt: '2026-01-01' })),
  };
  const setUserBalance = jest.fn();
  getBalanceByUser.mockResolvedValue([{ bookieId: 7, balance: 3 }]);
  let tree;
  await act(async () => {
    tree = renderer.create(
      <DBContext.Provider value={{ db }}>
        <UserContext.Provider value={{ user: { id: 1 }, signedIn: true, setUserBalance }}>
          <Observer />
        </UserContext.Provider>
      </DBContext.Provider>
    );
  });
  await act(async () => actions.deleteBalBookie(7, 1));
  expect(removeUserBookieBalance).toHaveBeenCalledWith(db, 1, 7);
  expect(setUserBalance).toHaveBeenCalledWith([{ bookieId: 7, balance: 3 }]);
  await act(async () => actions.addBookie({ id: 7, name: 'Synthetic' }));
  expect(reactivateUserBookieBalance).toHaveBeenCalledWith(db, 1, 7);
  const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
  reactivateUserBookieBalance.mockRejectedValueOnce(new Error('REACTIVATION_WAIT_FOR_SYNC'));
  await act(async () => actions.addBookie({ id: 7 }));
  expect(alert).toHaveBeenCalledWith('Sportsbook not changed', expect.stringContaining('Sync the sportsbook removal'));
  alert.mockRestore();
  await act(async () => tree.unmount());
});
