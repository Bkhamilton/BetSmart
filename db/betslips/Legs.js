// Function to get all legs
export const getAllLegs = async (db) => {
    try {
        const allRows = await db.getAllAsync('SELECT * FROM Legs');
        return allRows;
    } catch (error) {
        console.error('Error getting all legs:', error);
        throw error;
    }
};

// Function to get all Legs for a given array of participantBetIds
export const getAllValidLegs = async (db, participantBetIds) => {
    try {
        // Construct placeholders for the array elements
        const placeholders = participantBetIds.map(() => '?').join(',');

        // Construct the SQL query
        const query = `
            SELECT 
                Legs.id AS legId,
                Legs.participantBetId AS participantBetId, 
                Legs.betMarketId AS betMarketId,
                COALESCE(Legs.marketTypeSnapshot, BetMarkets.marketType) AS marketType,
                COALESCE(Legs.marketValueSnapshot, BetMarkets.value) AS value,
                COALESCE(Legs.oddsSnapshot, BetMarkets.odds) AS odds,
                COALESCE(Legs.overUnderSnapshot, BetMarkets.overUnder) AS overUnder,
                BetTargets.id AS betTargetId,
                COALESCE(Legs.targetNameSnapshot, BetTargets.targetName) AS betTarget,
                COALESCE(Legs.targetTypeSnapshot, BetTargets.targetType) AS targetType,
                BetTypes.id AS betTypeId, 
                COALESCE(Legs.betTypeSnapshot, BetTypes.betType) AS betType
            FROM 
                Legs 
            LEFT JOIN
                BetMarkets ON Legs.betMarketId = BetMarkets.id 
            LEFT JOIN
                BetTargets ON BetMarkets.betTargetId = BetTargets.id
            LEFT JOIN
                BetTypes ON Legs.betTypeId = BetTypes.id
            WHERE 
                Legs.participantBetId IN (${placeholders})
        `;

        const allRows = await db.getAllAsync(query, participantBetIds);
        return allRows;
    } catch (error) {
        console.error('Error getting all legs for participant bets:', error);
        throw error;
    }
};

// Function to get all Legs for a given array of participantBetIds with results
export const getAllValidLegsWithResults = async (db, participantBetIds) => {
    try {
        // Construct placeholders for the array elements
        const placeholders = participantBetIds.map(() => '?').join(',');

        // Construct the SQL query
        const query = `
            SELECT 
                Legs.id AS legId,
                Legs.participantBetId AS participantBetId, 
                Legs.betMarketId AS betMarketId,
                COALESCE(Legs.marketTypeSnapshot, BetMarkets.marketType) AS marketType,
                COALESCE(Legs.marketValueSnapshot, BetMarkets.value) AS value,
                COALESCE(Legs.oddsSnapshot, BetMarkets.odds) AS odds,
                COALESCE(Legs.overUnderSnapshot, BetMarkets.overUnder) AS overUnder,
                BetTargets.id AS betTargetId,
                COALESCE(Legs.targetNameSnapshot, BetTargets.targetName) AS betTarget,
                COALESCE(Legs.targetTypeSnapshot, BetTargets.targetType) AS targetType,
                BetTypes.id AS betTypeId, 
                COALESCE(Legs.betTypeSnapshot, BetTypes.betType) AS betType,
                LegsResults.result AS result
            FROM 
                Legs 
            LEFT JOIN
                BetMarkets ON Legs.betMarketId = BetMarkets.id 
            LEFT JOIN
                BetTargets ON BetMarkets.betTargetId = BetTargets.id
            LEFT JOIN
                BetTypes ON Legs.betTypeId = BetTypes.id
            JOIN
                LegsResults ON Legs.id = LegsResults.legId
            WHERE 
                Legs.participantBetId IN (${placeholders})
        `;

        const allRows = await db.getAllAsync(query, participantBetIds);
        return allRows;
    } catch (error) {
        console.error('Error getting all legs for participant bets:', error);
        throw error;
    }
};

// Function to get a leg
export const getLeg = async (db, legId) => {
    try {
        const query = `
            SELECT * 
            FROM Legs 
            WHERE id = ?
        `;
        const leg = await db.getAsync(query, [legId]);
        return leg;
    } catch (error) {
        console.error('Error getting leg:', error);
        throw error;
    }
};

// Function to get Favorite Bet for a given userId
export const getFavoriteBetType = async (db, userId) => {
    try {
        const favoriteBet = await db.getAllAsync(`
            SELECT 
                COUNT(*) as count,
                BetMarkets.marketType as name
            FROM 
                BetSlips
            JOIN 
                ParticipantBets ON BetSlips.id = ParticipantBets.betSlipId
            JOIN 
                Legs ON ParticipantBets.id = Legs.participantBetId
            JOIN 
                BetMarkets ON Legs.betMarketId = BetMarkets.id
            WHERE 
                BetSlips.userId = ?
            GROUP BY 
                BetMarkets.marketType
            ORDER BY 
                count DESC
        `, [userId]);
        return favoriteBet[0];
    } catch (error) {
        console.error('Error getting favorite bet:', error);
        throw error;
    }
};

export const getFavoritePlayer = async (db, userId) => {
    try {
        const players = await db.getAllAsync(`
            WITH player_bets AS (
                SELECT B.id AS slipId,
                    TRIM(COALESCE(NULLIF(TRIM(L.targetNameSnapshot), ''), T.targetName)) AS name
                FROM BetSlips B
                JOIN ParticipantBets P ON P.betSlipId = B.id
                JOIN Legs L ON L.participantBetId = P.id
                LEFT JOIN BetMarkets M ON M.id = L.betMarketId
                LEFT JOIN BetTargets T ON T.id = M.betTargetId
                WHERE B.userId = ?
                    AND LOWER(TRIM(COALESCE(L.targetTypeSnapshot, T.targetType))) = 'player'
            )
            SELECT name, COUNT(DISTINCT slipId) AS count
            FROM player_bets
            WHERE name IS NOT NULL AND name <> ''
            GROUP BY name
            ORDER BY count DESC, RANDOM()
            LIMIT 1
        `, [userId]);
        return players[0] ?? null;
    } catch (error) {
        console.error('Error getting favorite player:', error);
        throw error;
    }
};

// Function to get all legs given an array of participantBetIds
export const getLegsByParticipantBetIds = async (db, participantBetIds) => {
    try {
        // Construct placeholders for the array elements
        const placeholders = participantBetIds.map(() => '?').join(',');

        // Construct the SQL query
        const query = `
            SELECT 
                * 
            FROM 
                Legs 
            WHERE 
                participantBetId IN (${placeholders})
        `;

        const allRows = await db.getAllAsync(query, participantBetIds);
        return allRows;
    } catch (error) {
        console.error('Error getting legs by participantBetIds:', error);
        throw error;
    }
};

// Function to insert a leg
export const insertLeg = async (db, participantBetId, betMarketId, betTypeId, snapshot = {}) => {
    try {
        const query = `
            INSERT INTO Legs (
                participantBetId, betMarketId, betTypeId, marketTypeSnapshot,
                marketValueSnapshot, oddsSnapshot, overUnderSnapshot,
                targetIdSnapshot, targetNameSnapshot, targetTypeSnapshot,
                bookieIdSnapshot, betTypeSnapshot
            )
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        `;
        const resultDB = await db.runAsync(query, [
            participantBetId,
            betMarketId,
            betTypeId,
            snapshot.marketTypeSnapshot ?? null,
            snapshot.marketValueSnapshot ?? null,
            snapshot.oddsSnapshot ?? null,
            snapshot.overUnderSnapshot ?? null,
            snapshot.targetIdSnapshot ?? null,
            snapshot.targetNameSnapshot ?? null,
            snapshot.targetTypeSnapshot ?? null,
            snapshot.bookieIdSnapshot ?? null,
            snapshot.betTypeSnapshot ?? null,
        ]);
        return resultDB.lastInsertRowId;
    } catch (error) {
        console.error('Error inserting leg:', error);
        throw error;
    }
};

// Function to update a leg
export const updateLeg = async (db, legId, participantBetId, betMarketId, betTypeId) => {
    try {
        const query = `
            UPDATE Legs 
            SET participantBetId = ?, betMarketId = ?, betTypeId = ? 
            WHERE id = ?
        `;
        await db.runAsync(query, [participantBetId, betMarketId, betTypeId, legId]);
    } catch (error) {
        console.error('Error updating leg:', error);
        throw error;
    }
};

// Function to delete a leg
export const deleteLeg = async (db, legId) => {
    try {
        await db.runAsync('DELETE FROM Legs WHERE id = ?', [legId]);
    } catch (error) {
        console.error('Error deleting leg:', error);
        throw error;
    }
};

// Function to delete legs by participantBetId
export const deleteLegsByParticipantBetId = async (db, participantBetId) => {
    try {
        await db.runAsync('DELETE FROM Legs WHERE participantBetId = ?', [participantBetId]);
    } catch (error) {
        console.error('Error deleting legs:', error);
        throw error;
    }
}

// Function to delete legs by participantBetIds
export const deleteLegsByParticipantBetIds = async (db, participantBetIds) => {
    try {
        const placeholders = participantBetIds.map(() => '?').join(',');
        await db.runAsync(`DELETE FROM Legs WHERE participantBetId IN (${placeholders})`, participantBetIds);
    } catch (error) {
        console.error('Error deleting legs:', error);
        throw error;
    }
}