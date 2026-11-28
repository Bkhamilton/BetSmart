export const addPlayer = async (supabase, name, position, number, image, teamId) => {
    const { data, error } = await supabase
        .from('Players')
        .insert([
            { name, position, number, image, teamId }
        ]);

    if (error) {
        console.error('Error inserting player:', error);
        return null;
    }

    return data;
};

export const getAllPlayers = async (supabase) => {
    const players = [];
    const pageSize = 1000;
    let expectedCount;
    for (let offset = 0; ;) {
        const { data, error, count } = await supabase
            .from('Players')
            .select('*', { count: 'exact' })
            .order('id')
            .range(offset, offset + pageSize - 1);
        if (error) {
            console.error('Error getting players:', error);
            throw error;
        }
        if (!Array.isArray(data) || !Number.isInteger(count) || count < 0 ||
            (expectedCount !== undefined && count !== expectedCount) ||
            (data.length === 0 && offset < count) || offset + data.length > count) {
            throw new Error('Incomplete or inconsistent Supabase player response');
        }
        expectedCount = count;
        players.push(...data);
        offset += data.length;
        if (offset === count) return players;
    }
};