const MIN_GROUP = 20;
const MIN_PERIOD = 10;

const money = value => `${value < 0 ? '-' : '+'}$${Math.abs(value).toFixed(2)}`;
const amount = value => `$${value.toFixed(2)}`;
const total = (slips, select) => slips.reduce((sum, slip) => sum + select(slip), 0);
const profit = slip => slip.result === 1 ? slip.winnings - slip.betAmount : -slip.betAmount;

const groupBy = (slips, select) => {
    const groups = new Map();
    for (const slip of slips) {
        const key = select(slip);
        if (!key || key.toLowerCase() === 'unknown') continue;
        if (!groups.has(key)) groups.set(key, []);
        groups.get(key).push(slip);
    }
    return [...groups.entries()];
};

const oddsRange = value => {
    if (typeof value !== 'string' || !/^[+-]\d+$/.test(value.trim())) return null;
    const odds = Number(value);
    if (odds <= -100) return 'negative odds';
    if (odds >= 100 && odds < 200) return '+100 to +199';
    if (odds >= 200 && odds < 400) return '+200 to +399';
    if (odds >= 400) return '+400 and above';
    return null;
};

// Each slip is read once; profit is never attributed to multiple legs or leagues.
export const getActionableInsights = async (db, userId) => {
    const rows = await db.getAllAsync(`
        SELECT B.id, B.betAmount, B.winnings, B.odds,
            julianday('now') - julianday(B.date) AS age,
            (SELECT R.result FROM BetSlipsResults R WHERE R.betSlipId = B.id
             ORDER BY R.rowid DESC LIMIT 1) AS result,
            COALESCE(NULLIF(TRIM(B.formatNameSnapshot), ''), BF.formatName) AS format,
            (SELECT COUNT(*) FROM ParticipantBets P WHERE P.betSlipId = B.id) AS participantCount,
            (SELECT COUNT(*) FROM Legs L JOIN ParticipantBets P ON P.id = L.participantBetId
             WHERE P.betSlipId = B.id) AS legCount,
            (SELECT COALESCE(NULLIF(TRIM(P.leagueSnapshot), ''), (
                SELECT LG.leagueName FROM Games G
                JOIN Seasons S ON S.id = G.seasonId
                JOIN Leagues LG ON LG.id = S.leagueId
                WHERE G.gameId = P.gameId ORDER BY G.id LIMIT 1
            )) FROM ParticipantBets P WHERE P.betSlipId = B.id LIMIT 1) AS league,
            (SELECT COALESCE(NULLIF(TRIM(L.marketTypeSnapshot), ''), BM.marketType)
             FROM Legs L JOIN ParticipantBets P ON P.id = L.participantBetId
             LEFT JOIN BetMarkets BM ON BM.id = L.betMarketId
             WHERE P.betSlipId = B.id LIMIT 1) AS market
        FROM BetSlips B
        LEFT JOIN BetFormats BF ON BF.id = B.formatId
        WHERE B.userId = ? AND julianday(B.date) <= julianday('now')
          AND julianday(B.date) > julianday('now', '-90 days')
    `, [userId]);

    const slips = [];
    for (const row of rows) {
        if (row.result === null) continue;
        const result = String(row.result);
        if (!['1', '1.0', '0', '0.0', '-1', '-1.0', '-2', '-2.0'].includes(result)) {
            throw new Error(`Unsupported settlement result for slip ${row.id}: ${result}`);
        }
        if (Number(result) !== 0 && Number(result) !== 1) continue;
        if (!Number.isFinite(row.betAmount) || row.betAmount <= 0 ||
            (Number(result) === 1 && (!Number.isFinite(row.winnings) || row.winnings < 0))) {
            throw new Error('Some settled bets are missing a valid stake or payout.');
        }
        slips.push({ ...row, result: Number(result) });
    }

    const candidates = [];
    const add = (id, family, priority, message, impact = 0) => candidates.push({ id, family, priority, message, impact });
    const singles = slips.filter(s => s.format?.toLowerCase() === 'single' && s.participantCount === 1 && s.legCount === 1);
    const recent = slips.filter(s => s.age < 30);
    const previous = slips.filter(s => s.age >= 30 && s.age < 60);
    const baseline = slips.filter(s => s.age >= 30);

    // Compare recent large stakes to the user's own earlier recorded median.
    if (baseline.length >= 10 && recent.length >= MIN_PERIOD) {
        const stakes = baseline.map(s => s.betAmount).sort((a, b) => a - b);
        const middle = Math.floor(stakes.length / 2);
        const median = stakes.length % 2 ? stakes[middle] : (stakes[middle - 1] + stakes[middle]) / 2;
        const large = recent.filter(s => s.betAmount > median * 1.5);
        const loss = total(recent, profit);
        const largeLoss = total(large, profit);
        if (large.length >= 5 && loss < 0 && largeLoss < 0 && largeLoss / loss >= 0.5 && largeLoss / loss <= 1) {
            add('large-stakes', 'stake', 1,
                `Bets above ${amount(median * 1.5)} accounted for ${amount(-largeLoss)} of your ${amount(-loss)} net loss across ${recent.length} settled bets recorded in the last 30 days. ${large.length} bets were above that level, 1.5 times your median stake in the preceding 60 days. Review those stakes.`);
        }
    }

    for (const [range, group] of groupBy(slips, s => oddsRange(s.odds))) {
        const wins = group.filter(s => s.result === 1).length;
        const net = total(group, profit);
        if (group.length >= MIN_GROUP && wins / group.length > 0.5 && net < 0) {
            add(`odds-${range}`, 'breakdown', 2,
                `Your bets at ${range} won ${wins} of ${group.length} settled bets recorded in the last 90 days, but returned ${money(net)} overall. Review the prices alongside the hit rate.`, -net);
        }
    }

    for (const [market, group] of groupBy(singles, s => s.market)) {
        const net = total(group, profit);
        const staked = total(group, s => s.betAmount);
        if (group.length >= MIN_GROUP && net <= -staked * 0.05) {
            add(`market-${market}`, 'breakdown', 3,
                `Your ${market} singles returned ${money(net)} on ${amount(staked)} staked across ${group.length} settled bets recorded in the last 90 days. Review those bets and their prices.`, -net);
        }
    }

    for (const [league, group] of groupBy(singles, s => s.league)) {
        const net = total(group, profit);
        const staked = total(group, s => s.betAmount);
        if (group.length >= MIN_GROUP && net >= staked * 0.05) {
            add(`league-${league}`, 'breakdown', 5,
                `Your ${league} singles returned ${money(net)} on ${amount(staked)} staked across ${group.length} settled bets recorded in the last 90 days. Past results do not guarantee future results.`, net);
        }
    }

    if (recent.length >= MIN_PERIOD && previous.length >= MIN_PERIOD) {
        const recentProfit = total(recent, profit);
        const previousProfit = total(previous, profit);
        const recentStake = total(recent, s => s.betAmount);
        const previousStake = total(previous, s => s.betAmount);
        if (recentProfit < 0 && recentProfit < previousProfit && previousProfit - recentProfit >= previousStake * 0.1) {
            add('recent-change', 'trend', 4,
                `Your recorded net result was ${money(recentProfit)} on ${amount(recentStake)} staked across ${recent.length} settled bets in the last 30 days, versus ${money(previousProfit)} on ${amount(previousStake)} across ${previous.length} in the preceding 30 days. Review what changed.`);
        }
    }

    const formats = groupBy(slips, s => s.format);
    const singleFormat = formats.find(([name]) => name.toLowerCase() === 'single')?.[1] || [];
    const parlayFormat = formats.find(([name]) => name.toLowerCase() === 'parlay')?.[1] || [];
    if (singleFormat.length >= MIN_PERIOD && parlayFormat.length >= MIN_PERIOD) {
        const singleProfit = total(singleFormat, profit);
        const parlayProfit = total(parlayFormat, profit);
        if (singleProfit * parlayProfit < 0) {
            add('formats', 'format', 6,
                `Your singles returned ${money(singleProfit)} on ${amount(total(singleFormat, s => s.betAmount))} staked across ${singleFormat.length} settled bets; parlays returned ${money(parlayProfit)} on ${amount(total(parlayFormat, s => s.betAmount))} across ${parlayFormat.length}, recorded in the last 90 days. These different bets do not establish which format is better.`);
        }
    }

    candidates.sort((a, b) => a.priority - b.priority || b.impact - a.impact || a.id.localeCompare(b.id));
    const selected = [];
    const families = new Set();
    for (const candidate of candidates) {
        if (families.has(candidate.family)) continue;
        families.add(candidate.family);
        selected.push(candidate);
        if (selected.length === 3) break;
    }
    return selected;
};
