import React from 'react';
import renderer, { act } from 'react-test-renderer';
import { Text, TouchableOpacity } from 'react-native';
import { useSQLiteContext } from 'expo-sqlite';
import UserFavorites from '../ProfilePage/UserFavorites';
import { UserContext } from '@/contexts/UserContext';
import { HistorySyncContext } from '@/contexts/HistorySyncContext';
import { getFavoriteBookie } from '@/db/betslips/BetSlips';
import { getFavoritePlayer } from '@/db/betslips/Legs';

jest.mock('expo-sqlite', () => ({ useSQLiteContext: jest.fn() }));
jest.mock('@/contexts/UserContext', () => ({ UserContext: require('react').createContext({}) }));
jest.mock('@/contexts/HistorySyncContext', () => ({ HistorySyncContext: require('react').createContext({ revision: 0 }) }));
jest.mock('@/db/betslips/BetSlips', () => ({ getFavoriteBookie: jest.fn() }));
jest.mock('@/db/betslips/ParticipantBets', () => ({
  getFavoriteLeague: jest.fn().mockResolvedValue(null),
  getFavoriteTeam: jest.fn().mockResolvedValue(null),
}));
jest.mock('@/db/betslips/Legs', () => ({
  getFavoriteBetType: jest.fn().mockResolvedValue(null),
  getFavoritePlayer: jest.fn(),
}));

const db = {};
const content = tree => tree.root.findAllByType(Text).map(node => node.props.children).flat().join(' ').replace(/\s+/g, ' ');
const app = (id = 1, revision = 0) => (
  <UserContext.Provider value={{ signedIn: id != null, user: id == null ? null : { id } }}>
    <HistorySyncContext.Provider value={{ revision }}><UserFavorites /></HistorySyncContext.Provider>
  </UserContext.Provider>
);

beforeEach(() => {
  jest.clearAllMocks();
  useSQLiteContext.mockReturnValue(db);
  getFavoriteBookie.mockResolvedValue({ name: 'DraftKings', count: 4 });
  getFavoritePlayer.mockResolvedValue(null);
});

it('shows a real top player and refreshes on sync without rerolling on unrelated renders', async () => {
  getFavoritePlayer.mockResolvedValue({ name: 'Recorded Player', count: 3 });
  let tree;
  await act(async () => { tree = renderer.create(app()); });
  expect(content(tree)).toContain('Recorded Player 3 Bets');
  expect(getFavoritePlayer).toHaveBeenCalledWith(db, 1);
  await act(async () => tree.update(app()));
  expect(getFavoritePlayer).toHaveBeenCalledTimes(1);
  getFavoritePlayer.mockResolvedValue({ name: 'New Top Player', count: 5 });
  await act(async () => tree.update(app(1, 1)));
  expect(content(tree)).toContain('New Top Player 5 Bets');
  await act(async () => tree.unmount());
});

it('shows an honest default when recorded bets have no players', async () => {
  let tree;
  await act(async () => { tree = renderer.create(app()); });
  expect(content(tree)).toContain('Top Player No player bets yet');
  expect(content(tree)).not.toContain('Zion Williamson');
  await act(async () => tree.unmount());
});

it('discards an old account result and handles sign-out safely', async () => {
  let resolveFirst;
  getFavoritePlayer.mockImplementationOnce(() => new Promise(resolve => { resolveFirst = resolve; }));
  let tree;
  await act(async () => { tree = renderer.create(app()); });
  await act(async () => tree.update(app(2)));
  await act(async () => resolveFirst({ name: 'Old Private Player', count: 10 }));
  expect(content(tree)).not.toContain('Old Private Player');
  await act(async () => tree.update(app(null)));
  expect(content(tree)).toContain('No bets found');
  await act(async () => tree.unmount());
});

it('reports failed reads separately from missing player bets and offers retry', async () => {
  jest.spyOn(console, 'error').mockImplementation(() => {});
  getFavoritePlayer.mockRejectedValueOnce(new Error('read failed'));
  let tree;
  try {
    await act(async () => { tree = renderer.create(app()); });
    expect(content(tree)).toContain('Favorites could not be loaded');
    expect(content(tree)).not.toContain('No player bets yet');
    await act(async () => tree.root.findByType(TouchableOpacity).props.onPress());
    expect(content(tree)).toContain('No player bets yet');
  } finally {
    if (tree) await act(async () => tree.unmount());
    jest.restoreAllMocks();
  }
});
