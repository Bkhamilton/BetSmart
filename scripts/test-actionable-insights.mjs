import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { getActionableInsights } from '../utils/insights.js';

const sqlite = new DatabaseSync(':memory:');
const db = { getAllAsync: async (sql, params) => sqlite.prepare(sql).all(...params) };
sqlite.exec(`
    CREATE TABLE BetFormats (id INTEGER PRIMARY KEY, formatName TEXT);
    CREATE TABLE BetSlips (id INTEGER PRIMARY KEY, userId INTEGER, date TEXT, betAmount REAL, winnings REAL, odds TEXT, formatId INTEGER, formatNameSnapshot TEXT);
    CREATE TABLE BetSlipsResults (betSlipId INTEGER, result TEXT);
    CREATE TABLE ParticipantBets (id INTEGER PRIMARY KEY, betSlipId INTEGER, leagueSnapshot TEXT, gameId TEXT);
    CREATE TABLE Legs (id INTEGER PRIMARY KEY, participantBetId INTEGER, marketTypeSnapshot TEXT, betMarketId INTEGER);
    CREATE TABLE BetMarkets (id INTEGER PRIMARY KEY, marketType TEXT);
    CREATE TABLE Games (id INTEGER PRIMARY KEY, gameId TEXT, seasonId INTEGER);
    CREATE TABLE Seasons (id INTEGER PRIMARY KEY, leagueId INTEGER);
    CREATE TABLE Leagues (id INTEGER PRIMARY KEY, leagueName TEXT);
    INSERT INTO BetFormats VALUES (1, 'Single'), (2, 'Parlay');
`);

let id = 0;
const add = ({ age = 5, result = 0, stake = 10, payout = null, odds = '-200',
    format = 'Single', league = 'NBA', market = 'Points', owner = 1, legs = 1 } = {}) => {
    id += 1;
    sqlite.prepare(`INSERT INTO BetSlips VALUES (?, ?, datetime('now', ?), ?, ?, ?, ?, ?)`)
        .run(id, owner, `-${age} days`, stake, payout, odds, format === 'Single' ? 1 : 2, format);
    sqlite.prepare('INSERT INTO BetSlipsResults VALUES (?, ?)').run(id, String(result));
    sqlite.prepare('INSERT INTO ParticipantBets VALUES (?, ?, ?, ?)').run(id, id, league, 'game');
    for (let i = 0; i < legs; i += 1) {
        sqlite.prepare('INSERT INTO Legs (participantBetId, marketTypeSnapshot) VALUES (?, ?)').run(id, market);
    }
    return id;
};
const clear = () => sqlite.exec('DELETE FROM Legs; DELETE FROM ParticipantBets; DELETE FROM BetSlipsResults; DELETE FROM BetSlips;');
const messages = async () => (await getActionableInsights(db, 1));

try {
    for (let i = 0; i < 20; i += 1) add({ odds: '-300', result: i < 14 ? 1 : 0, payout: i < 14 ? 13.333333333333 : null });
    add({ owner: 2, result: 1, payout: 10000 });
    let result = await messages();
    assert.match(result.find(item => item.id.startsWith('odds-')).message, /won 14 of 20.*-\$13\.33/);
    assert.ok(result.length <= 3);
    clear();

    for (let i = 0; i < 20; i += 1) add({ odds: '+100', result: i < 8 ? 1 : 0, payout: i < 8 ? 20 : null });
    result = await messages();
    assert.match(result.find(item => item.id === 'market-Points').message, /-\$40\.00 on \$200\.00/);
    clear();

    for (let i = 0; i < 20; i += 1) {
        add({ odds: '+100', market: 'Points', result: 0 });
        add({ odds: '+100', market: 'Rebounds', result: 0, stake: 20 });
    }
    result = await messages();
    assert.equal(result.filter(item => item.family === 'breakdown').length, 1);
    assert.equal(result.find(item => item.family === 'breakdown').id, 'market-Rebounds');
    clear();

    for (let i = 0; i < 20; i += 1) add({ odds: '+100', result: i < 12 ? 1 : 0, payout: i < 12 ? 20 : null, legs: 1 });
    result = await messages();
    assert.match(result.find(item => item.id === 'league-NBA').message, /\+\$40\.00.*20 settled/);
    clear();

    for (let i = 0; i < 20; i += 1) add({ odds: '+100', result: i < 12 ? 1 : 0, payout: i < 12 ? 20 : null, legs: 2 });
    result = await messages();
    assert.ok(!result.some(item => item.id.startsWith('league-') || item.id.startsWith('market-')));
    clear();

    for (let i = 0; i < 10; i += 1) add({ age: 45, result: 1, payout: 20, odds: '+100' });
    for (let i = 0; i < 10; i += 1) add({ age: 5, stake: i < 5 ? 20 : 10, result: i < 5 ? 0 : 1, payout: i < 5 ? null : 20, odds: '+100' });
    result = await messages();
    assert.ok(!result.some(item => item.id === 'large-stakes'), 'large losses exceeding overall losses must not be described as a share');
    clear();

    for (let i = 0; i < 10; i += 1) add({ age: 45, result: 1, payout: 20, odds: '+100' });
    for (let i = 0; i < 10; i += 1) add({ age: 5, stake: i < 5 ? 20 : 10, result: 0, odds: '+100' });
    result = await messages();
    assert.equal(result[0].id, 'large-stakes');
    assert.ok(result.some(item => item.id === 'recent-change'));
    clear();

    for (let i = 0; i < 10; i += 1) {
        add({ format: 'Single', result: 1, payout: 20, odds: '+100' });
        add({ format: 'Parlay', result: 0, odds: '+250' });
    }
    result = await messages();
    assert.match(result.find(item => item.id === 'formats').message, /singles returned \+\$100\.00.*parlays returned -\$100\.00/);
    clear();

    for (let i = 0; i < 19; i += 1) add({ result: 0 });
    add({ result: -1 });
    assert.equal((await messages()).length, 0);
    const invalid = add({ result: 1 });
    await assert.rejects(messages(), /missing a valid stake or payout/);
    sqlite.prepare('INSERT INTO BetSlipsResults VALUES (?, ?)').run(invalid, '0');
    assert.ok((await messages()).some(item => item.id.startsWith('market-')), 'latest result must take precedence');
    console.log('PASS: actionable insight calculations, selection, isolation and incomplete data.');
} finally {
    sqlite.close();
}
