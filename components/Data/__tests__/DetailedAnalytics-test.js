import React from 'react';
import renderer, { act } from 'react-test-renderer';
import { Text } from 'react-native';
import DetailedAnalytics from '../DetailedAnalytics';

jest.mock('@/hooks/useTheme', () => () => ({
  grayBackground: '#eee', grayBorder: '#ddd', grayText: '#222',
  accentBlue: '#123', accentGreen: '#080', redText: '#800',
}));

it('explains incomplete payout totals and renders readable trend and breakdown values', async () => {
  const data = {
    count: 1,
    incomplete: 1,
    trend: [{ date: '2026-01-02', profit: 0, cumulative: 0, incomplete: 1, cumulativeIncomplete: 1 }],
    sportsbooks: [{ name: 'Example book', count: 1, settled: 1, profit: 0, incomplete: 1 }],
    sports: [{ name: 'Basketball', count: 1, settled: 1, profit: 0, incomplete: 1 }],
    leagues: [{ name: 'NBA', count: 1, settled: 1, profit: 0, incomplete: 1 }],
  };
  let tree;
  await act(async () => { tree = renderer.create(<DetailedAnalytics status="ready" data={data} refresh={() => {}} />); });
  const text = tree.root.findAllByType(Text).map(node => React.Children.toArray(node.props.children).join('')).join(' ');
  expect(text).toContain('winning slip has no payout recorded');
  expect(text).toContain('2026-01-02');
  expect(text).toContain('Cumulative: $0.00 (incomplete)');
  expect(text).toContain('Example book');
  expect(text).toContain('1 recorded slip');
  await act(async () => tree.unmount());
});
