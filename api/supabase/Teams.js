export const addTeam = async (supabase, teamName, abbreviation, leagueId, logoUrl) => {
    const { data, error } = await supabase
        .from('Teams')
        .insert({ teamName: teamName, abbreviation: abbreviation, leagueId: leagueId, logoUrl: logoUrl })
            

    if (error) {
        console.error('Error adding team:', error);
        throw error;
    }

    return data;
}

export const getTeamByName = async (supabase, teamName) => {
    const { data, error } = await supabase
        .from('Teams')
        .select('*')
        .eq('teamName', teamName);

    if (error) {
        console.error('Error getting team:', error);
        throw error;
    }

    return data;
}

export const getTeamId = async (supabase, teamName) => {
    const { data, error } = await supabase
        .from('Teams')
        .select('id')
        .eq('teamName', teamName);

    if (error) {
        console.error('Error getting team:', error);
        throw error;
    }

    return data ? data[0].id : null;
}

export const getTeamsByLeagueId = async (supabase, leagueId) => {
    const { data, error } = await supabase
        .from('Teams')
        .select('*')
        .eq('leagueId', leagueId);

    if (error) {
        console.error('Error getting teams:', error);
        throw error;
    }

    return data;
}

export const getAllTeams = async (supabase) => {
    const teams = [];
    let expectedCount;
    for (let offset = 0; ;) {
        const { data, error, count } = await supabase
            .from('Teams')
            .select('*', { count: 'exact' })
            .order('id')
            .range(offset, offset + 999);
        if (error) {
            console.error('Error getting teams:', error);
            throw error;
        }
        if (!Array.isArray(data) || !Number.isSafeInteger(count) || count < 0 ||
            (expectedCount !== undefined && count !== expectedCount) ||
            (data.length === 0 && offset < count) || offset + data.length > count) {
            throw new Error('Incomplete or inconsistent Supabase team response');
        }
        for (const team of data) {
            const previousId = teams.length ? teams[teams.length - 1].id : 0;
            if (!Number.isSafeInteger(team.id) || team.id <= previousId) {
                throw new Error('Invalid Supabase team response');
            }
            teams.push(team);
        }
        expectedCount = count;
        offset += data.length;
        if (offset === count) return teams;
    }
}