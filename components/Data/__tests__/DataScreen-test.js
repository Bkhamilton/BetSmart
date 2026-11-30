import React from 'react';
import renderer, { act } from 'react-test-renderer';
import DataScreen from '@/screens/Data/DataScreen';
import AnalyticsDisplay from '../AnalyticsDisplay';
import DetailedAnalytics from '../DetailedAnalytics';
import useHookData from '@/hooks/useHookData';
import useDataAnalytics from '@/hooks/useDataAnalytics';

jest.mock('@/hooks/useTheme', () => () => ({ grayBackground: '#eee', accentBlue: '#123' }));
jest.mock('@/hooks/useHookData', () => jest.fn());
jest.mock('@/hooks/useDataAnalytics', () => jest.fn());
jest.mock('@/components/Data/DataHeader', () => () => null);
jest.mock('@/components/Data/AnalyticsDisplay', () => () => null);
jest.mock('@/components/Data/DetailedAnalytics', () => () => null);

it('keeps the existing summary and opens analytics using the same timeframe', async () => {
  useHookData.mockReturnValue({ selectedTime: '1M', selectTime: jest.fn(), data: {}, refreshData: jest.fn() });
  useDataAnalytics.mockReturnValue({ status: 'ready', data: {}, refresh: jest.fn() });
  let tree;
  await act(async () => { tree = renderer.create(<DataScreen />); });
  expect(tree.root.findAllByType(AnalyticsDisplay)).toHaveLength(1);
  expect(useDataAnalytics).toHaveBeenLastCalledWith('1M', false);
  const analyticsTab = tree.root.findAll(node => node.props.accessibilityRole === 'tab')
    .find(node => node.props.children?.props?.children === 'Analytics');
  await act(async () => analyticsTab.props.onPress());
  expect(tree.root.findAllByType(AnalyticsDisplay)).toHaveLength(0);
  expect(tree.root.findAllByType(DetailedAnalytics)).toHaveLength(1);
  expect(useDataAnalytics).toHaveBeenLastCalledWith('1M', true);
  await act(async () => tree.unmount());
});
