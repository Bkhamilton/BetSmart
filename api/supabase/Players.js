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
            .select('id,name,position,number,image,teamId,isActive', { count: 'exact' })
            .order('id')
            .range(offset, offset + pageSize - 1);
        if (error) {
            console.error('Error getting players:', error);
            throw error;
        }
        if (!Array.isArray(data) || !Number.isSafeInteger(count) || count < 0 ||
            (expectedCount !== undefined && count !== expectedCount) ||
            (data.length === 0 && offset < count) || offset + data.length > count) {
            throw new Error('Incomplete or inconsistent Supabase player response');
        }
        for (const player of data) {
            const previousId = players.length ? players[players.length - 1].id : 0;
            if (!Number.isSafeInteger(player.id) || player.id <= previousId ||
                !Number.isSafeInteger(player.teamId) || player.teamId <= 0 ||
                typeof player.name !== 'string' || typeof player.position !== 'string' ||
                typeof player.number !== 'string' || typeof player.isActive !== 'boolean' ||
                (player.image !== null && typeof player.image !== 'string')) {
                throw new Error('Invalid Supabase player response');
            }
            players.push(player);
        }
        expectedCount = count;
        offset += data.length;
        if (offset === count) return players;
    }
};