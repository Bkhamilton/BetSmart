import { DatabaseSync } from 'node:sqlite';
import { syncPlayers } from '../sync';
import { getAllPlayers } from '../Players';
import { migratePlayerRosterStatus } from '@/api/sqlite/playerRosterMigration';
import { getPlayersByTeam, getPlayersByTeamName } from '@/db/general/Players';

jest.mock('../Players', () => ({ getAllPlayers: jest.fn() }));

let sqlite;
let db;

beforeEach(async () => {
  jest.clearAllMocks();
  sqlite = new DatabaseSync(':memory:');
  sqlite.exec(`
    PRAGMA foreign_keys = ON;
    CREATE TABLE Teams (id INTEGER PRIMARY KEY, teamName TEXT);
    INSERT INTO Teams VALUES (1, 'Old Team'), (2, 'New Team');
    CREATE TABLE Players (
      id INTEGER PRIMARY KEY, name TEXT NOT NULL, position TEXT NOT NULL,
      number TEXT NOT NULL, image TEXT, teamId INTEGER NOT NULL REFERENCES Teams(id)
    );
    INSERT INTO Players VALUES (7, 'Old', 'P', '1', NULL, 1);
    INSERT INTO Players VALUES (9, 'Local only', 'P', '1', NULL, 1);
  `);
  db = {
    runAsync: async (sql, params = []) => sqlite.prepare(sql).run(...params),
    getAllAsync: async (sql, params = []) => sqlite.prepare(sql).all(...params),
    execAsync: async (sql) => sqlite.exec(sql),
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
  await migratePlayerRosterStatus(db);
  await migratePlayerRosterStatus(db);
});

afterEach(() => sqlite.close());

test('syncs inserts, transfers, inactive players and local-only rows across batches', async () => {
  const added = Array.from({ length: 101 }, (_, index) => ({
    id: 100 + index, name: `Player ${index}`, position: 'G',
    number: '', image: null, teamId: 2, isActive: true,
  }));
  getAllPlayers.mockResolvedValue([
    { id: 7, name: 'Updated', position: 'G', number: '2', image: null, teamId: 2, isActive: false },
    ...added,
  ]);
  await syncPlayers(db, {});
  expect(sqlite.prepare('SELECT name, teamId, isActive FROM Players WHERE id = 7').get())
    .toMatchObject({ name: 'Updated', teamId: 2, isActive: 0 });
  expect(sqlite.prepare('SELECT isActive FROM Players WHERE id = 9').get().isActive).toBe(0);
  expect(await getPlayersByTeam(db, 2)).toHaveLength(101);
  expect(await getPlayersByTeamName(db, 'New Team')).toHaveLength(101);
  await syncPlayers(db, {});
  expect(sqlite.prepare('SELECT count(*) AS count FROM Players').get().count).toBe(103);
});

test('rolls back all player changes when a row references an unknown team', async () => {
  getAllPlayers.mockResolvedValue([
    { id: 7, name: 'Updated', position: 'G', number: '2', image: null, teamId: 2, isActive: true },
    { id: 8, name: 'Invalid', position: 'G', number: '1', image: null, teamId: 99, isActive: true },
  ]);
  const errorLog = jest.spyOn(console, 'error').mockImplementation(() => {});
  try {
    await expect(syncPlayers(db, {})).rejects.toThrow();
    expect(sqlite.prepare('SELECT name, isActive FROM Players WHERE id = 7').get())
      .toMatchObject({ name: 'Old', isActive: 1 });
    expect(sqlite.prepare('SELECT isActive FROM Players WHERE id = 9').get().isActive).toBe(1);
  } finally {
    errorLog.mockRestore();
  }
});

test('keeps the existing roster when the server returns no players', async () => {
  getAllPlayers.mockResolvedValue([]);
  const warning = jest.spyOn(console, 'warn').mockImplementation(() => {});
  try {
    await syncPlayers(db, {});
    expect((await getPlayersByTeam(db, 1))).toHaveLength(2);
    expect(warning).toHaveBeenCalled();
  } finally {
    warning.mockRestore();
  }
});

test('preserves local rosters when the player download fails', async () => {
  getAllPlayers.mockRejectedValue(new Error('offline'));
  const errorLog = jest.spyOn(console, 'error').mockImplementation(() => {});
  try {
    await expect(syncPlayers(db, {})).rejects.toThrow('offline');
    expect(await getPlayersByTeam(db, 1)).toHaveLength(2);
  } finally {
    errorLog.mockRestore();
  }
});
