import { getAllPlayers } from '../Players';

const player = (id) => ({
  id, name: `Player ${id}`, position: 'G', number: '',
  image: null, teamId: 1, isActive: true,
});

test('downloads every player even when the server page limit is below 1000', async () => {
  const rows = [player(1), player(2), player(3)];
  const range = jest.fn(async (start) => ({ data: rows.slice(start, start + 2), count: rows.length, error: null }));
  const select = jest.fn(() => ({ order: () => ({ range }) }));
  const supabase = { from: () => ({ select }) };
  expect(await getAllPlayers(supabase)).toEqual(rows);
  expect(range.mock.calls.map(([start]) => start)).toEqual([0, 2]);
  expect(select).toHaveBeenCalledWith(expect.stringContaining('isActive'), { count: 'exact' });
});

test('rejects incomplete or inconsistent pages instead of accepting a partial roster', async () => {
  for (const secondPage of [
    { data: [], count: 2, error: null },
    { data: [player(2)], count: 3, error: null },
    { data: [player(1)], count: 2, error: null },
    { data: [{ ...player(2), isActive: null }], count: 2, error: null },
  ]) {
    const range = jest.fn()
      .mockResolvedValueOnce({ data: [player(1)], count: 2, error: null })
      .mockResolvedValueOnce(secondPage);
    const supabase = { from: () => ({ select: () => ({ order: () => ({ range }) }) }) };
    await expect(getAllPlayers(supabase)).rejects.toThrow(/Supabase player response/);
  }
});
