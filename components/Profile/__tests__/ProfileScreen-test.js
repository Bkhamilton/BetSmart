import React from 'react';
import renderer, { act } from 'react-test-renderer';
import ProfileScreen from '@/screens/Profile/ProfileScreen';
import { UserContext } from '@/contexts/UserContext';
import ProfileMainInfo from '../ProfilePage/ProfileMainInfo';
import UserFavorites from '../ProfilePage/UserFavorites';
import ActiveBookies from '../ProfilePage/ActiveBookies';
import BettingPreferences from '../ProfilePage/BettingPreferences';
import BankrollManagement from '../ProfilePage/BankrollManagement';
import HistorySyncStatus from '../HistorySyncStatus';
import useAuthState from '@/hooks/useAuthState';
import useUserBalDataState from '@/hooks/useUserBalDataState';

jest.mock('@/contexts/UserContext', () => ({
  UserContext: require('react').createContext({}),
}));
jest.mock('@/hooks/useAuthState', () => jest.fn());
jest.mock('@/hooks/useUserBalDataState', () => jest.fn());
jest.mock('@/hooks/useConfirmationState', () => () => ({}));
jest.mock('@/hooks/useOptionsState', () => () => ({}));
jest.mock('@/components/Profile/ProfilePage/ProfileMainInfo', () => () => 'Profile details');
jest.mock('@/components/Profile/ProfilePage/UserFavorites', () => () => 'Favorites');
jest.mock('@/components/Profile/ProfilePage/ActiveBookies', () => () => 'Active Bookies');
jest.mock('@/components/Profile/ProfilePage/BettingPreferences', () => () => 'Betting Preferences');
jest.mock('@/components/Profile/ProfilePage/BankrollManagement', () => () => 'Bankroll Management');
jest.mock('@/components/Profile/ProfilePage/ProfilePageHeader', () => () => 'Profile header');
jest.mock('@/components/Profile/HistorySyncStatus', () => () => 'History sync');
jest.mock('@/components/Modals/AddBookie', () => () => null);
jest.mock('@/components/Modals/LoginPage', () => () => null);
jest.mock('@/components/Modals/SignUpPage', () => () => null);
jest.mock('@/components/Modals/ConfirmMessage', () => () => null);
jest.mock('@/components/Modals/OptionMenu', () => () => null);

it('retains the existing account sections and callbacks without achievements', async () => {
  const openLoginModal = jest.fn();
  const openAddBookieModal = jest.fn();
  useAuthState.mockReturnValue({ openLoginModal });
  useUserBalDataState.mockReturnValue({ openAddBookieModal });

  let tree;
  try {
    await act(async () => {
      tree = renderer.create(
        <UserContext.Provider value={{ signedIn: true, user: { id: 1 } }}>
          <ProfileScreen />
        </UserContext.Provider>
      );
    });

    expect(tree.root.findAll((node) =>
      typeof node.props.children === 'string' && /achievements|badges/i.test(node.props.children)
    )).toHaveLength(0);
    expect(tree.root.findByType(ProfileMainInfo).props.handleSignIn).toBe(openLoginModal);
    expect(tree.root.findByType(ActiveBookies).props.addBookie).toBe(openAddBookieModal);
    expect(typeof tree.root.findByType(ActiveBookies).props.openOptions).toBe('function');
    expect(tree.root.findAllByType(UserFavorites)).toHaveLength(1);
    expect(tree.root.findAllByType(BettingPreferences)).toHaveLength(1);
    expect(tree.root.findAllByType(BankrollManagement)).toHaveLength(1);
    expect(tree.root.findAllByType(HistorySyncStatus)).toHaveLength(1);
  } finally {
    if (tree) await act(async () => tree.unmount());
  }
});
