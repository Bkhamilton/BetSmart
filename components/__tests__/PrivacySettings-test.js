import React from 'react';
import renderer, { act } from 'react-test-renderer';
import { Alert, Linking, ScrollView, Text, TouchableOpacity } from 'react-native';
import PrivacySettings from '../Modals/PrivacySettings';

it('discloses cloud storage, local-only entities, location and missing data controls', async () => {
  const close = jest.fn();
  const open = jest.spyOn(Linking, 'openURL').mockResolvedValue(true);
  let tree;
  try {
    await act(async () => { tree = renderer.create(<PrivacySettings visible close={close} />); });
    const content = tree.root.findAllByType(Text).map(node => node.props.children).join(' ');
    expect(content).toContain('Supabase Auth processes your email');
    expect(content).toContain('history sync sends supported betting records to Supabase');
    expect(content).toContain('not yet included in history sync');
    expect(content).toContain('requests foreground location permission');
    expect(content).toContain('Secure account deletion, data export');
    expect(content).not.toContain('does not collect or store any personal data');
    expect(tree.root.findAllByType(ScrollView)).toHaveLength(1);
    const buttons = tree.root.findAllByType(TouchableOpacity);
    await act(async () => buttons[0].props.onPress());
    expect(open).toHaveBeenCalledWith('https://github.com/Bkhamilton/BetSmart/blob/main/PrivacyPolicy.md');
    await act(async () => buttons[1].props.onPress());
    expect(close).toHaveBeenCalledTimes(1);
  } finally {
    if (tree) await act(async () => tree.unmount());
    jest.restoreAllMocks();
  }
});

it('reports failure to open the policy', async () => {
  jest.spyOn(console, 'error').mockImplementation(() => {});
  jest.spyOn(Linking, 'openURL').mockRejectedValue(new Error('link failed'));
  const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
  let tree;
  try {
    await act(async () => { tree = renderer.create(<PrivacySettings visible close={jest.fn()} />); });
    await act(async () => tree.root.findAllByType(TouchableOpacity)[0].props.onPress());
    expect(alert).toHaveBeenCalledWith('Unable to open privacy policy', 'Please try again later.');
  } finally {
    if (tree) await act(async () => tree.unmount());
    jest.restoreAllMocks();
  }
});
