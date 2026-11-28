import { DatabaseSync } from 'node:sqlite';
import { syncPlayers } from '../sync';
import { getAllPlayers } from '../Players';
import { migratePlayerRosterStatus } from '@/api/sqlite/playerRosterMigration';
import { getPlayersByTeam } from '@/db/general/Players';

jest.mock('../Players', () => ({ getAllPlayers: jest.fn() }));

let sqlite;
let db;

beforeEach(async () => {
  jest.clearAllMocks();
  sqlite = new DatabaseSync(':memory:');
  sqlite.exec(`
    PRAGMA foreign_keys = ON;
    CREATE TABLE Teams (id INTEGER PRIMARY KEY);
    INSERT INTO Teams VALUES (1), (2);
    CREATE TABLE Players (
      id INTEGER PRIMARY KEY, name TEXT NOT NULL, position TEXT NOT NULL,
      number TEXT NOT NULL, image TEXT, teamId INTEGER NOT NULL REFERENCES Teams(id)
    );
    INSERT INTO Players VALUES (7, 'Old', 'P', '1', NULL, 1);
    INSERT INTO Players VALUES (9, 'Local only', 'P', '1', NULL, 1);
  `);
  db = {
    runAsync: async (sql, params) => sqlite.prepare(sql).run(...params),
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

test('upserts players and hides inactive players while preserving their local rows', async () => {
  getAllPlayers.mockResolvedValue([
    { id: 7, name: 'Updated', position: 'G', number: '2', image: null, teamId: 2, isActive: false },
    { id: 8, name: 'New', position: 'G', number: '', image: null, teamId: 2, isActive: true },
  ]);
  await syncPlayers(db, {});
  expect(sqlite.prepare('SELECT name, teamId, isActive FROM Players WHERE id = 7').get())
    .toMatchObject({ name: 'Updated', teamId: 2, isActive: 0 });
  expect((await getPlayersByTeam(db, 2)).map((player) => player.name)).toEqual(['New']);
  expect(sqlite.prepare('SELECT isActive FROM Players WHERE id = 9').get().isActive).toBe(0);
  await syncPlayers(db, {});
  expect(sqlite.prepare('SELECT count(*) AS count FROM Players').get().count).toBe(3);
});

test('rolls back all player changes when a row references an unknown team', async () => {
  getAllPlayers.mockResolvedValue([
    { id: 7, name: 'Updated', position: 'G', number: '2', image: null, teamId: 2, isActive: true },
    { id: 8, name: 'Invalid', position: 'G', number: '1', image: null, teamId: 99, isActive: true },
  ]);
  const errorLog = jest.spyOn(console, 'error').mockImplementation(() => {});
  try {
    await expect(syncPlayers(db, {})).rejects.toThrow();
    expect(sqlite.prepare('SELECT name FROM Players WHERE id = 7').get().name).toBe('Old');
    expect(sqlite.prepare('SELECT isActive FROM Players WHERE id = 9').get().isActive).toBe(1);
  } finally {
    errorLog.mockRestore();
  }
});
