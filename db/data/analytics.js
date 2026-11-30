export const DATA_PERIODS = {
    All: null,
    '7D': '-7 days',
    '1M': '-1 month',
    '3M': '-3 months',
    '6M': '-6 months',
    '1Y': '-1 year',
};

const category = (values, multipleLabel) => {
    const names = new Set(values.filter(Boolean));
    if (names.size > 1) return multipleLabel;
    if (!values.length || values.some(value => !value)) return 'Unknown';
    return [...names][0];
};

const breakdown = (slips, selectName) => {
    const groups = new Map();
    for (const slip of slips) {
        const name = selectName(slip);
        const group = groups.get(name) || { name, count: 0, settled: 0, profit: 0, incomplete: 0 };
        group.count += 1;
        if (slip.result === 0 || slip.result === 1) group.settled += 1;
        if (slip.profit === null) group.incomplete += 1;
        else group.profit += slip.profit;
        groups.set(name, group);
    }
    return [...groups.values()].sort((a, b) => b.count - a.count || a.name.localeCompare(b.name));
};

export async function getDataAnalytics(db, userId, period) {
    const rows = await db.getAllAsync(`
        SELECT B.id, B.date, B.betAmount, B.winnings,
            COALESCE(NULLIF(TRIM(B.bookieNameSnapshot), ''), BK.name, 'Unknown') AS bookie,
            (SELECT R.result FROM BetSlipsResults R WHERE R.betSlipId = B.id
             ORDER BY R.rowid DESC LIMIT 1) AS result,
            P.id AS participantId,
            COALESCE(NULLIF(TRIM(P.leagueSnapshot), ''), (
                SELECT L.leagueName FROM Games G
                JOIN Seasons S ON S.id = G.seasonId
                JOIN Leagues L ON L.id = S.leagueId
                WHERE G.gameId = P.gameId ORDER BY G.id LIMIT 1
            )) AS league,
            COALESCE(NULLIF(TRIM(P.sportSnapshot), ''), (
                SELECT L.sport FROM Games G
                JOIN Seasons S ON S.id = G.seasonId
                JOIN Leagues L ON L.id = S.leagueId
                WHERE G.gameId = P.gameId ORDER BY G.id LIMIT 1
            )) AS sport
        FROM BetSlips B
        LEFT JOIN Bookies BK ON BK.id = B.bookieId
        LEFT JOIN ParticipantBets P ON P.betSlipId = B.id
        WHERE B.userId = ? ${period === null ? '' : "AND B.date >= date('now', ?)"}
        ORDER BY B.date, B.id, P.id
    `, period === null ? [userId] : [userId, period]);

    const byId = new Map();
    for (const row of rows) {
        let slip = byId.get(row.id);
        if (!slip) {
            const rawResult = row.result === null ? null : String(row.result);
            if (rawResult !== null && !['1', '1.0', '0', '0.0', '-1', '-1.0', '-2', '-2.0'].includes(rawResult)) {
                throw new Error(`Unsupported settlement result for slip ${row.id}: ${rawResult}`);
            }
            const result = rawResult === null ? null : Number(rawResult);
            const profit = result === 1
                ? (row.winnings === null ? null : row.winnings - row.betAmount)
                : result === 0 ? -row.betAmount : 0;
            slip = { date: row.date.slice(0, 10), bookie: row.bookie, result, profit, leagues: [], sports: [] };
            byId.set(row.id, slip);
        }
        if (row.participantId !== null) {
            slip.leagues.push(row.league);
            slip.sports.push(row.sport);
        }
    }

    const slips = [...byId.values()];
    const daily = new Map();
    for (const slip of slips) {
        if (slip.result !== 0 && slip.result !== 1) continue;
        const day = daily.get(slip.date) || { date: slip.date, profit: 0, incomplete: 0 };
        if (slip.profit === null) day.incomplete += 1;
        else day.profit += slip.profit;
        daily.set(slip.date, day);
    }
    let cumulative = 0;
    let cumulativeIncomplete = 0;
    const trend = [...daily.values()].sort((a, b) => a.date.localeCompare(b.date)).map(day => {
        cumulative += day.profit;
        cumulativeIncomplete += day.incomplete;
        return { ...day, cumulative, cumulativeIncomplete };
    });

    return {
        count: slips.length,
        incomplete: slips.filter(slip => slip.profit === null).length,
        trend,
        sportsbooks: breakdown(slips, slip => slip.bookie),
        sports: breakdown(slips, slip => category(slip.sports, 'Multiple sports')),
        leagues: breakdown(slips, slip => category(slip.leagues, 'Multiple leagues')),
    };
}
