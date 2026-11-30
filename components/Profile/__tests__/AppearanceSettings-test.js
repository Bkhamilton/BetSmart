import React from 'react';
import renderer, { act } from 'react-test-renderer';
import * as ReactNative from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import AppearanceSettings from '../Settings/AppearanceSettings';
import { useColorScheme } from '@/contexts/AppearanceContext';
import { AppearanceProvider } from '@/contexts/AppearanceProvider';
import { View } from '@/components/Themed';
import useTheme from '@/hooks/useTheme';
import Colors from '@/constants/Colors';

jest.mock('@react-native-async-storage/async-storage', () => ({
  __esModule: true,
  default: { getItem: jest.fn(), setItem: jest.fn() },
}));

let scheme;
function ThemeProbe() {
  const colorScheme = useColorScheme();
  const { backgroundColor } = useTheme();
  scheme = { colorScheme, backgroundColor };
  return <View testID="themed-view" />;
}

function App({ revision = 0 }) {
  return (
    <AppearanceProvider>
      <AppearanceSettings />
      <ThemeProbe revision={revision} />
    </AppearanceProvider>
  );
}

function switches(tree) {
  const controls = tree.root.findAllByType(ReactNative.Switch);
  return { useDefault: controls[0], dark: controls[1] };
}

beforeEach(() => {
  jest.clearAllMocks();
  AsyncStorage.getItem.mockResolvedValue(null);
  AsyncStorage.setItem.mockResolvedValue(undefined);
  jest.spyOn(ReactNative, 'useColorScheme').mockReturnValue('light');
});

afterEach(() => jest.restoreAllMocks());

it('follows device changes by default and applies and persists a manual override', async () => {
  let tree;
  await act(async () => { tree = renderer.create(<App />); });
  expect(switches(tree).useDefault.props.value).toBe(true);
  expect(switches(tree).dark.props.disabled).toBe(true);
  expect(scheme).toEqual({ colorScheme: 'light', backgroundColor: Colors.light.background });

  ReactNative.useColorScheme.mockReturnValue('dark');
  await act(async () => tree.update(<App revision={1} />));
  expect(switches(tree).dark.props.value).toBe(true);
  expect(scheme.colorScheme).toBe('dark');

  await act(async () => switches(tree).useDefault.props.onValueChange(false));
  expect(switches(tree).dark.props.disabled).toBe(false);
  expect(AsyncStorage.setItem).toHaveBeenLastCalledWith('appearancePreference', 'dark');

  ReactNative.useColorScheme.mockReturnValue('light');
  await act(async () => tree.update(<App revision={2} />));
  expect(scheme.colorScheme).toBe('dark');

  await act(async () => switches(tree).dark.props.onValueChange(false));
  expect(scheme).toEqual({ colorScheme: 'light', backgroundColor: Colors.light.background });
  const view = tree.root.findAllByProps({ testID: 'themed-view' }).find((node) => node.props.style);
  expect(view.props.style[0].backgroundColor).toBe(Colors.light.background);
  expect(AsyncStorage.setItem).toHaveBeenLastCalledWith('appearancePreference', 'light');

  await act(async () => switches(tree).dark.props.onValueChange(true));
  expect(scheme.colorScheme).toBe('dark');
  await act(async () => switches(tree).useDefault.props.onValueChange(true));
  expect(scheme.colorScheme).toBe('light');
  expect(switches(tree).dark.props.disabled).toBe(true);
  expect(AsyncStorage.setItem).toHaveBeenLastCalledWith('appearancePreference', 'system');
  await act(async () => tree.unmount());
});

it('restores a saved override and locks controls until the preference has loaded', async () => {
  let resolveRead;
  AsyncStorage.getItem.mockReturnValue(new Promise((resolve) => { resolveRead = resolve; }));
  let tree;
  await act(async () => { tree = renderer.create(<App />); });
  expect(switches(tree).useDefault.props.disabled).toBe(true);
  expect(switches(tree).dark.props.disabled).toBe(true);

  await act(async () => resolveRead('dark'));
  expect(switches(tree).useDefault.props.value).toBe(false);
  expect(switches(tree).dark.props.disabled).toBe(false);
  expect(switches(tree).dark.props.value).toBe(true);
  expect(scheme.colorScheme).toBe('dark');
  await act(async () => tree.unmount());
});

it('serializes rapid changes so the latest selection is stored last', async () => {
  let finishWrite;
  AsyncStorage.setItem.mockImplementationOnce(() => new Promise((resolve) => { finishWrite = resolve; }));
  let tree;
  await act(async () => { tree = renderer.create(<App />); });
  await act(async () => switches(tree).useDefault.props.onValueChange(false));
  await act(async () => switches(tree).dark.props.onValueChange(true));
  expect(AsyncStorage.setItem).toHaveBeenCalledTimes(1);
  await act(async () => finishWrite());
  expect(AsyncStorage.setItem.mock.calls).toEqual([
    ['appearancePreference', 'light'],
    ['appearancePreference', 'dark'],
  ]);
  await act(async () => tree.unmount());
});

it('reports storage failures and allows a later change to retry', async () => {
  jest.spyOn(console, 'error').mockImplementation(() => {});
  AsyncStorage.setItem.mockRejectedValueOnce(new Error('storage unavailable'));
  let tree;
  await act(async () => { tree = renderer.create(<App />); });
  await act(async () => switches(tree).useDefault.props.onValueChange(false));
  expect(JSON.stringify(tree.toJSON())).toContain('Appearance preference could not be saved or loaded');
  await act(async () => switches(tree).dark.props.onValueChange(true));
  expect(JSON.stringify(tree.toJSON())).not.toContain('Appearance preference could not be saved or loaded');
  await act(async () => tree.unmount());
});

it('reports a failed preference read and still allows the user to select a mode', async () => {
  jest.spyOn(console, 'error').mockImplementation(() => {});
  AsyncStorage.getItem.mockRejectedValueOnce(new Error('storage unavailable'));
  let tree;
  await act(async () => { tree = renderer.create(<App />); });
  expect(JSON.stringify(tree.toJSON())).toContain('Appearance preference could not be saved or loaded');
  expect(switches(tree).useDefault.props.disabled).toBe(false);
  await act(async () => switches(tree).useDefault.props.onValueChange(false));
  expect(JSON.stringify(tree.toJSON())).not.toContain('Appearance preference could not be saved or loaded');
  await act(async () => tree.unmount());
});
