import { DatabaseSync } from 'node:sqlite';
import { resyncGames } from '../sync';

test('updates rescheduled games without replacing their local identity or related data', async () => {
  const sqlite = new DatabaseSync(':memory:');
  sqlite.exec(`
    CREATE TABLE Games (id INTEGER PRIMARY KEY, gameId TEXT, seasonId INTEGER, date TEXT, timestamp TEXT, homeTeamId INTEGER, awayTeamId INTEGER);
    CREATE TABLE ParticipantBets (id INTEGER PRIMARY KEY, gameId TEXT);
    INSERT INTO Games VALUES (1, 'odds-1', 1, '2026-12-01', 'old', 2, 3);
    INSERT INTO ParticipantBets VALUES (1, 'odds-1');
  `);
  const db = {
    getAllAsync: async (sql, args) => sqlite.prepare(sql).all(...args),
    runAsync: async (sql, args) => sqlite.prepare(sql).run(...args),
    withTransactionAsync: async callback => {
      sqlite.exec('BEGIN');
      try { await callback(); sqlite.exec('COMMIT'); }
      catch (error) { sqlite.exec('ROLLBACK'); throw error; }
    },
  };
  try {
    await resyncGames(db, {}, [{ id: 50, gameId: 'odds-1', seasonId: 1, date: '2026-12-02', timestamp: 'new', homeTeamId: 2, awayTeamId: 3 }]);
    expect(sqlite.prepare('SELECT id, date FROM Games').get()).toEqual({ id: 1, date: '2026-12-02' });
    expect(sqlite.prepare('SELECT gameId FROM ParticipantBets').get().gameId).toBe('odds-1');
  } finally {
    sqlite.close();
  }
});
