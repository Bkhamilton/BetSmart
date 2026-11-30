import React from 'react';
import renderer, { act } from 'react-test-renderer';
import ActiveBookies from '../ProfilePage/ActiveBookies';
import BankrollManagement from '../ProfilePage/BankrollManagement';
import BettingPreferences from '../ProfilePage/BettingPreferences';
import { UserContext } from '@/contexts/UserContext';

jest.mock('@/contexts/UserContext', () => ({ UserContext: require('react').createContext({}) }));
jest.mock('@/hooks/useRouting', () => () => ({ handleEditPreferences: jest.fn() }));

const preferences = {
  bankroll: 4321,
  dailyLimit: 123,
  unitSize: '10',
  preferredLeagues: ['NBA'],
  preferredBetTypes: ['Spread'],
  riskTolerance: 50,
  oddsFormat: 'American',
};
const render = (value) => (
  <UserContext.Provider value={value}>
    <ActiveBookies addBookie={jest.fn()} openOptions={jest.fn()} />
    <BankrollManagement />
    <BettingPreferences />
  </UserContext.Provider>
);

it('hides account values while loading and after sign-out', async () => {
  let tree;
  await act(async () => {
    tree = renderer.create(render({
      signedIn: true, authLoading: false, preferences,
      userBalance: [{ bookieId: 1, bookieName: 'DraftKings', balance: 50 }],
    }));
  });
  let text = JSON.stringify(tree.toJSON());
  expect(text).toContain('DraftKings');
  expect(text).toContain('4321');
  expect(text).toContain('123');

  await act(async () => {
    tree.update(render({
      signedIn: true, authLoading: false, userBalance: [],
      preferences: { ...preferences, bankroll: 987, dailyLimit: 45 },
    }));
  });
  text = JSON.stringify(tree.toJSON());
  expect(text).toContain('987');
  expect(text).not.toContain('4321');
  expect(text).not.toContain('DraftKings');

  await act(async () => {
    tree.update(render({ signedIn: false, authLoading: true, userBalance: null, preferences }));
  });
  text = JSON.stringify(tree.toJSON());
  expect(text).toContain('Loading sportsbooks');
  expect(text).toContain('Loading bankroll');
  expect(text).toContain('Loading preferences');
  expect(text).not.toContain('4321');
  expect(text).not.toContain('DraftKings');

  await act(async () => {
    tree.update(render({ signedIn: false, authLoading: false, userBalance: null, preferences }));
  });
  text = JSON.stringify(tree.toJSON());
  expect(text).toContain('Sign in to see your sportsbooks');
  expect(text).toContain('Sign in to see your bankroll');
  expect(text).toContain('Sign in to see your preferences');
  expect(text).not.toContain('4321');
  expect(text).not.toContain('DraftKings');
  expect(text).not.toContain('1000');
  await act(async () => tree.unmount());
});

it('handles null, empty and zero-bankroll values without invalid percentages', async () => {
  let tree;
  await act(async () => {
    tree = renderer.create(render({ signedIn: true, authLoading: false, userBalance: null, preferences: null }));
  });
  expect(JSON.stringify(tree.toJSON())).toContain('Loading sportsbooks');
  expect(JSON.stringify(tree.toJSON())).toContain('Loading preferences');

  await act(async () => {
    tree.update(render({
      signedIn: true, authLoading: false, userBalance: [],
      preferences: { ...preferences, bankroll: 0 },
    }));
  });
  const text = JSON.stringify(tree.toJSON());
  expect(text).toContain('No sportsbooks added yet');
  expect(text).toContain('Set a bankroll to see allocation');
  expect(text).not.toContain('NaN');
  expect(text).not.toContain('Infinity');
  await act(async () => tree.unmount());
});
