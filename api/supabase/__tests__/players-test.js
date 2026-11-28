import { getAllPlayers } from '../Players';

test('downloads every player even when the server page limit is below 1000', async () => {
  const rows = [{ id: 1 }, { id: 2 }, { id: 3 }];
  const range = jest.fn(async (start) => ({ data: rows.slice(start, start + 2), count: rows.length, error: null }));
  const supabase = { from: () => ({ select: () => ({ order: () => ({ range }) }) }) };
  expect(await getAllPlayers(supabase)).toEqual(rows);
  expect(range.mock.calls.map(([start]) => start)).toEqual([0, 2]);
});

test('rejects incomplete or changing player data instead of accepting a partial roster', async () => {
  const range = jest.fn()
    .mockResolvedValueOnce({ data: [{ id: 1 }], count: 2, error: null })
    .mockResolvedValueOnce({ data: [], count: 2, error: null });
  const supabase = { from: () => ({ select: () => ({ order: () => ({ range }) }) }) };
  await expect(getAllPlayers(supabase)).rejects.toThrow('Incomplete or inconsistent');
});
