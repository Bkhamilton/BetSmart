import { DatabaseSync } from 'node:sqlite';
import { syncTeams } from '../sync';
import { getAllTeams } from '../Teams';

jest.mock('../Teams', () => ({ getAllTeams: jest.fn() }));

let sqlite;
let db;
beforeEach(() => {
  jest.clearAllMocks();
  sqlite = new DatabaseSync(':memory:');
  sqlite.exec(`
    PRAGMA foreign_keys = ON;
    CREATE TABLE Leagues (id INTEGER PRIMARY KEY);
    INSERT INTO Leagues VALUES (1);
    CREATE TABLE Teams (
      id INTEGER PRIMARY KEY, teamName TEXT NOT NULL, abbreviation TEXT NOT NULL,
      leagueId INTEGER NOT NULL REFERENCES Leagues(id), logoUrl TEXT
    );
    CREATE TABLE Games (id INTEGER PRIMARY KEY, teamId INTEGER REFERENCES Teams(id));
    INSERT INTO Teams VALUES (7, 'Local name', 'LOC', 1, 'old-url');
    INSERT INTO Games VALUES (1, 7);
  `);
  db = {
    runAsync: async (sql, params = []) => sqlite.prepare(sql).run(...params),
    withTransactionAsync: async (callback) => {
      sqlite.exec('BEGIN');
      try {
        await callback();
        sqlite.exec('COMMIT');
      } catch (error) {
        sqlite.exec('ROLLBACK');
        throw error;
      }
    },
  };
});

afterEach(() => sqlite.close());

test('updates existing logos and inserts missing teams without replacing team IDs', async () => {
  getAllTeams.mockResolvedValue([
    { id: 7, teamName: 'Server name', abbreviation: 'SRV', leagueId: 1, logoUrl: 'new-url' },
    { id: 8, teamName: 'New team', abbreviation: 'NEW', leagueId: 1, logoUrl: 'new-team-url' },
  ]);
  await syncTeams(db, {});
  await syncTeams(db, {});
  expect(sqlite.prepare('SELECT teamName, logoUrl FROM Teams WHERE id = 7').get())
    .toMatchObject({ teamName: 'Local name', logoUrl: 'new-url' });
  expect(sqlite.prepare('SELECT teamId FROM Games WHERE id = 1').get().teamId).toBe(7);
  expect(sqlite.prepare('SELECT count(*) AS count FROM Teams').get().count).toBe(2);
});

test('rolls back logo changes if a team cannot be synchronized', async () => {
  getAllTeams.mockResolvedValue([
    { id: 7, teamName: 'Local name', abbreviation: 'LOC', leagueId: 1, logoUrl: 'new-url' },
    { id: 8, teamName: 'Invalid', abbreviation: 'BAD', leagueId: 99, logoUrl: null },
  ]);
  const errorLog = jest.spyOn(console, 'error').mockImplementation(() => {});
  try {
    await expect(syncTeams(db, {})).rejects.toThrow();
    expect(sqlite.prepare('SELECT logoUrl FROM Teams WHERE id = 7').get().logoUrl).toBe('old-url');
  } finally {
    errorLog.mockRestore();
  }
});
