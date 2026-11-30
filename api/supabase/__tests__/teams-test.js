import { getAllTeams } from '../Teams';

test('downloads every team when the server enforces a smaller page limit', async () => {
  const rows = [{ id: 1 }, { id: 2 }, { id: 3 }];
  const range = jest.fn(async (start) => ({ data: rows.slice(start, start + 2), count: rows.length, error: null }));
  const supabase = { from: () => ({ select: () => ({ order: () => ({ range }) }) }) };
  expect(await getAllTeams(supabase)).toEqual(rows);
  expect(range.mock.calls.map(([start]) => start)).toEqual([0, 2]);
});

test('rejects an incomplete or inconsistent team download', async () => {
  for (const secondPage of [
    { data: [], count: 2, error: null },
    { data: [{ id: 2 }], count: 3, error: null },
    { data: [{ id: 1 }], count: 2, error: null },
  ]) {
    const range = jest.fn()
      .mockResolvedValueOnce({ data: [{ id: 1 }], count: 2, error: null })
      .mockResolvedValueOnce(secondPage);
    const supabase = { from: () => ({ select: () => ({ order: () => ({ range }) }) }) };
    await expect(getAllTeams(supabase)).rejects.toThrow(/Supabase team response/);
  }
});
