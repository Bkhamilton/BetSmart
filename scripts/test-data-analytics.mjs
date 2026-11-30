import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { getDataAnalytics } from '../db/data/analytics.js';
import { getProfitByPeriod, getTotalBetAmountByPeriod, getWonBetSlipCountByPeriod, getWinRateByPeriod, getROIByPeriod } from '../db/data/data.js';

const sqlite = new DatabaseSync(':memory:');
try {
    sqlite.exec(`
        CREATE TABLE Bookies (id INTEGER PRIMARY KEY, name TEXT);
        CREATE TABLE Leagues (id INTEGER PRIMARY KEY, leagueName TEXT, sport TEXT);
        CREATE TABLE Seasons (id INTEGER PRIMARY KEY, leagueId INTEGER);
        CREATE TABLE Games (id INTEGER PRIMARY KEY, gameId TEXT, seasonId INTEGER);
        CREATE TABLE BetSlips (id INTEGER PRIMARY KEY, userId INTEGER, date TEXT, betAmount REAL, winnings REAL, bookieId INTEGER, bookieNameSnapshot TEXT);
        CREATE TABLE BetSlipsResults (id INTEGER PRIMARY KEY, betSlipId INTEGER, result TEXT, timestamp TEXT);
        CREATE TABLE ParticipantBets (id INTEGER PRIMARY KEY, betSlipId INTEGER, gameId TEXT, leagueSnapshot TEXT, sportSnapshot TEXT);
        INSERT INTO Bookies VALUES (1, 'Current book'), (2, 'Other book');
        INSERT INTO Leagues VALUES (1, 'NBA', 'Basketball'), (2, 'NFL', 'Football');
        INSERT INTO Seasons VALUES (1, 1), (2, 2);
        INSERT INTO Games VALUES (1, 'nba', 1), (2, 'nfl', 2);
        INSERT INTO BetSlips VALUES
            (1, 1, '2000-01-01', 10, 25, 1, 'Historical book'),
            (2, 1, date('now'), 20, 0, 1, NULL),
            (3, 1, date('now'), 30, 60, 2, NULL),
            (4, 1, date('now'), 40, 0, 2, NULL),
            (5, 1, date('now'), 50, NULL, 2, NULL),
            (6, 2, date('now'), 999, 1998, 1, NULL);
        INSERT INTO BetSlipsResults VALUES
            (0, 2, '1', '2099-01-01'),
            (1, 1, '1.0', '2000-01-02'),
            (2, 2, '0', '2020-01-01'),
            (3, 3, '-1', '2020-01-01'),
            (4, 5, '1', '2020-01-01'),
            (5, 6, '1', '2020-01-01');
        INSERT INTO ParticipantBets VALUES
            (1, 1, NULL, 'Old NBA', 'Basketball'),
            (2, 2, 'nba', NULL, NULL),
            (3, 2, 'nba', NULL, NULL),
            (4, 3, 'nba', NULL, NULL),
            (5, 3, 'nfl', NULL, NULL),
            (6, 4, 'nba', NULL, NULL),
            (7, 4, NULL, NULL, NULL);
    `);
    const db = { getAllAsync: async (sql, params) => sqlite.prepare(sql).all(...params) };
    const all = await getDataAnalytics(db, 1, null);
    assert.equal(all.count, 5);
    assert.equal(all.incomplete, 1);
    assert.deepEqual(all.trend.map(({ date, profit, cumulative, incomplete }) => [date, profit, cumulative, incomplete]), [
        ['2000-01-01', 15, 15, 0],
        [new Date().toISOString().slice(0, 10), -20, -5, 1],
    ]);
    assert.equal(all.trend.at(-1).cumulativeIncomplete, 1);
    assert.equal(all.sportsbooks.find(group => group.name === 'Historical book').profit, 15);
    assert.equal(all.leagues.find(group => group.name === 'NBA').count, 1);
    assert.equal(all.leagues.find(group => group.name === 'Multiple leagues').count, 1);
    assert.equal(all.leagues.find(group => group.name === 'Unknown').count, 2);
    assert.equal(all.sports.find(group => group.name === 'Multiple sports').count, 1);
    assert.equal(all.sportsbooks.reduce((sum, group) => sum + group.count, 0), 5);
    assert.equal(all.leagues.reduce((sum, group) => sum + group.profit, 0), -5);

    const recent = await getDataAnalytics(db, 1, '-7 days');
    assert.equal(recent.count, 4);
    assert.equal(recent.trend[0].cumulative, -20);
    assert.equal((await getDataAnalytics(db, 3, null)).count, 0);

    // The existing summary's All period must include history older than ten years.
    assert.equal(await getProfitByPeriod(db, 1, null), -5);
    assert.equal(await getTotalBetAmountByPeriod(db, 1, null), 150);
    assert.equal(await getWonBetSlipCountByPeriod(db, 1, null), 2);
    assert.equal(await getWinRateByPeriod(db, 1, null), 40);
    assert.equal(await getROIByPeriod(db, 1, null), -5 / 150 * 100);
    sqlite.prepare("UPDATE BetSlipsResults SET result = 'unexpected' WHERE id = 2").run();
    await assert.rejects(getDataAnalytics(db, 1, null), /Unsupported settlement result/);
    console.log('PASS: Data analytics periods, isolation, snapshots, categories and settlement.');
} finally {
    sqlite.close();
}
