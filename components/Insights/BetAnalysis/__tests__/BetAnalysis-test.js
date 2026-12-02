import React from 'react';
import renderer, { act } from 'react-test-renderer';
import { Dimensions, ScrollView, Text } from 'react-native';
import BetAnalysis from '../BetAnalysis';

const getText = tree => tree.root.findAllByType(Text).map(node => node.props.children).flat(Infinity).join(' ');

it('shows all nine clearly labeled sample categories independently of streak', async () => {
    let tree;
    await act(async () => { tree = renderer.create(<BetAnalysis streak="cold" />); });
    const text = getText(tree);
    expect(text).toContain('Sample data');
    expect(text.match(/\bSAMPLE\b/g)).toHaveLength(9);
    [
        'Sticking to Your Unit',
        'Bigger Than Your Unit',
        'Chasing Losses',
        'Pushing Your Limits',
        'When Bets Add Up',
        'The Parlay Trade-Off',
        'The Odds Tell a Story',
        'The Line Is Moving',
        'Is the Risk Worth the Return?',
    ].forEach(title => expect(text).toContain(title));
    await act(async () => tree.unmount());
});

it('shows the equal-stake parlay comparison, market timeline, and both odds-risk examples', async () => {
    let tree;
    await act(async () => { tree = renderer.create(<BetAnalysis />); });
    const text = getText(tree);
    expect(text).toContain('Hypothetical singles: $10 on each leg');
    expect(text).toContain('Parlay net result -$30');
    expect(text).toContain('Singles net result +$15');
    expect(text).toContain('10:00 AM · Before -110');
    expect(text).toContain('10:30 AM · Bet placed -130');
    expect(text).toContain('11:00 AM · After -145');
    expect(text).toContain('RISKING A LOT FOR A LITTLE · -600');
    expect(text).toContain('A LOT ON A LONGSHOT · +350');
    await act(async () => tree.unmount());
});

it('updates the sample counter when the carousel scrolls', async () => {
    let tree;
    await act(async () => { tree = renderer.create(<BetAnalysis />); });
    const scroll = tree.root.findByType(ScrollView);
    const interval = Dimensions.get('window').width * 0.9 + 16;
    await act(async () => scroll.props.onMomentumScrollEnd({
        nativeEvent: { contentOffset: { x: interval * 2 } },
    }));
    expect(getText(tree).replace(/\s+/g, ' ')).toContain('3 / 9 sample insights');
    await act(async () => tree.unmount());
});
