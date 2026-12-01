import { getAllBookies } from './Bookies'; // DONE
import { getAllLeagues } from './Leagues'; // DONE
import { getAllSeasons } from './Seasons'; // DONE
import { getAllTeams } from './Teams'; // DONE
import { getAllPlayers } from './Players'; // DONE
import { getAllLeagueProps } from './LeagueProps'; // DONE
import { getAllLeaguePropsInfo } from './LeaguePropsInfo'; // DONE
import { getAllRelevantGames, getAllUpcomingGames } from './Games'; // DONE
import { getAllBetTypes } from './BetTypes'; // DONE
import { getAllRelevantBetTargets, getBetTargetsByGameId } from './BetTargets'; // DONE
import { getAllBetFormats } from './BetFormats'; // DONE
import { getAllRelevantBetMarkets, getMarketsForGame } from './BetMarkets'; // 1/2 DONE
import { getAllRelevantGameResults, getGameResultsForGame } from './GameResults'; // DONE
import { insertFullBetMarket } from '@/db/api/BetMarkets';
import { insertFullGame } from '@/db/general/Games';
import { insertFullGameResult } from '@/db/api/GameResults';
import { insertFullBetTarget } from '@/db/bet-general/BetTargets';

const USER_GENERATED_ID_START = 1000001;

// Description: Sync shared reference data from Supabase to SQLite database

export const syncBookies = async (db, supabase) => {
    try {
        const bookies = await getAllBookies(supabase);
        if (bookies.length === 0) {
            console.log('No bookies to sync');
            return;
        }

        await db.withTransactionAsync(async () => {
            for (const bookie of bookies) {
                await db.runAsync(
                    'INSERT INTO Bookies (id, name, description) VALUES (?, ?, ?)',
                    [bookie.id, bookie.name, bookie.description]
                );
            }
        });
        
        console.log('Bookies synced successfully');
    } catch (error) {
        console.error('Error syncing bookies:', error);
    }
};

export const syncLeagues = async (db, supabase) => {
    try {
        const leagues = await getAllLeagues(supabase);
        if (leagues.length === 0) {
            console.log('No leagues to sync');
            return;
        }

        await db.withTransactionAsync(async () => {
            for (const league of leagues) {
                await db.runAsync(
                    'INSERT INTO Leagues (id, leagueName, sport, description) VALUES (?, ?, ?, ?)',
                    [league.id, league.leagueName, league.sport, league.description]
                );
            }
        });

        console.log('Leagues synced successfully');
    } catch (error) {
        console.error('Error syncing leagues:', error);
    }
};

export const syncSeasons = async (db, supabase) => {
    try {
        const seasons = await getAllSeasons(supabase);
        if (seasons.length === 0) {
            console.log('No seasons to sync');
            return false;
        }

        let changed = false;
        await db.withTransactionAsync(async () => {
            for (const season of seasons) {
                const result = await db.runAsync(
                    `INSERT INTO Seasons (id, leagueId, season, games, description, seasonType, startDate, endDate)
                     VALUES (?, ?, ?, ?, ?, ?, ?, ?)
                     ON CONFLICT(id) DO UPDATE SET
                        leagueId = excluded.leagueId, season = excluded.season,
                        games = excluded.games, description = excluded.description,
                        seasonType = excluded.seasonType, startDate = excluded.startDate,
                        endDate = excluded.endDate
                     WHERE Seasons.leagueId IS NOT excluded.leagueId
                        OR Seasons.season IS NOT excluded.season
                        OR Seasons.games IS NOT excluded.games
                        OR Seasons.description IS NOT excluded.description
                        OR Seasons.seasonType IS NOT excluded.seasonType
                        OR Seasons.startDate IS NOT excluded.startDate
                        OR Seasons.endDate IS NOT excluded.endDate`,
                    [season.id, season.leagueId, season.season, season.games, season.description, season.seasonType, season.startDate, season.endDate]
                );
                changed = changed || result.changes > 0;
            }
        });

        console.log('Seasons synced successfully');
        return changed;
    } catch (error) {
        console.error('Error syncing seasons:', error);
        throw error;
    }
};

export const syncTeams = async (db, supabase) => {
    try {
        const teams = await getAllTeams(supabase);
        if (teams.length === 0) {
            console.log('No teams to sync');
            return;
        }

        await db.withTransactionAsync(async () => {
            for (const team of teams) {
                await db.runAsync(
                    'INSERT INTO Teams (id, teamName, abbreviation, leagueId, logoUrl) VALUES (?, ?, ?, ?, ?)',
                    [team.id, team.teamName, team.abbreviation, team.leagueId, team.logoUrl]
                );
            }
        });

        console.log('Teams synced successfully');
    } catch (error) {
        console.error('Error syncing teams:', error);
    }
};

export const syncPlayers = async (db, supabase) => {
    try {
        const players = await getAllPlayers(supabase);
        if (players.length === 0) {
            console.warn('Supabase returned no players; keeping the existing local roster');
            return;
        }

        await db.withTransactionAsync(async () => {
            await db.runAsync('CREATE TEMP TABLE IF NOT EXISTS roster_sync_ids (id INTEGER PRIMARY KEY)');
            await db.runAsync('DELETE FROM roster_sync_ids');
            const batchSize = 100;
            for (let start = 0; start < players.length; start += batchSize) {
                const batch = players.slice(start, start + batchSize);
                const values = batch.map(() => '(?, ?, ?, ?, ?, ?, ?)').join(', ');
                await db.runAsync(
                    `INSERT INTO Players (id, name, position, number, image, teamId, isActive)
                     VALUES ${values}
                     ON CONFLICT(id) DO UPDATE SET
                         name = excluded.name, position = excluded.position, number = excluded.number,
                         image = excluded.image, teamId = excluded.teamId, isActive = excluded.isActive
                     WHERE Players.name IS NOT excluded.name
                        OR Players.position IS NOT excluded.position
                        OR Players.number IS NOT excluded.number
                        OR Players.image IS NOT excluded.image
                        OR Players.teamId IS NOT excluded.teamId
                        OR Players.isActive IS NOT excluded.isActive`,
                    batch.flatMap((player) => [
                        player.id, player.name, player.position, player.number, player.image,
                        player.teamId, player.isActive ? 1 : 0,
                    ])
                );
                await db.runAsync(
                    `INSERT INTO roster_sync_ids (id) VALUES ${batch.map(() => '(?)').join(', ')}`,
                    batch.map((player) => player.id)
                );
            }
            await db.runAsync(
                'UPDATE Players SET isActive = 0 WHERE isActive != 0 AND id NOT IN (SELECT id FROM roster_sync_ids)'
            );
            await db.runAsync('DROP TABLE roster_sync_ids');
        });

        console.log('Players synced successfully');
    } catch (error) {
        console.error('Error syncing players:', error);
        throw error;
    }
}

export const syncLeagueProps = async (db, supabase) => {
    try {
        const leagueProps = await getAllLeagueProps(supabase);
        if (leagueProps.length === 0) {
            console.log('No league props to sync');
            return;
        }

        await db.withTransactionAsync(async () => {
            for (const prop of leagueProps) {
                await db.runAsync(
                    'INSERT INTO LeagueProps (id, propName, leagueId) VALUES (?, ?, ?)',
                    [prop.id, prop.propName, prop.leagueId]
                );
            }
        });

        console.log('League props synced successfully');
    } catch (error) {
        console.error('Error syncing league props:', error);
    }
};

export const syncLeaguePropsInfo = async (db, supabase) => {
    try {
        const leaguePropsInfo = await getAllLeaguePropsInfo(supabase);
        if (leaguePropsInfo.length === 0) {
            console.log('No league props info to sync');
            return;
        }

        await db.withTransactionAsync(async () => {
            for (const info of leaguePropsInfo) {
                await db.runAsync(
                    'INSERT INTO LeaguePropsInfo (id, propValue, leaguePropId) VALUES (?, ?, ?)',
                    [info.id, info.propValue, info.leaguePropId]
                );
            }
        });

        console.log('League props info synced successfully');
    } catch (error) {
        console.error('Error syncing league props info:', error);
    }
};

export const syncGames = async (db, supabase) => {
    try {
        const games = await getAllRelevantGames(supabase);
        if (games.length === 0) {
            console.log('No games to sync');
            return;
        }

        await db.withTransactionAsync(async () => {
            for (const game of games) {
                await db.runAsync(
                    'INSERT INTO Games (id, gameId, seasonId, date, timestamp, homeTeamId, awayTeamId) VALUES (?, ?, ?, ?, ?, ?, ?)',
                    [game.id, game.gameId, game.seasonId, game.date, game.timestamp, game.homeTeamId, game.awayTeamId]
                );
            }
        });

        console.log('Games synced successfully');
    } catch (error) {
        console.error('Error syncing games:', error);
    }
};

export const syncBetTypes = async (db, supabase) => {
    try {
        const betTypes = await getAllBetTypes(supabase);
        if (betTypes.length === 0) {
            console.log('No bet types to sync');
            return;
        }

        await db.withTransactionAsync(async () => {
            for (const betType of betTypes) {
                await db.runAsync(
                    'INSERT INTO BetTypes (id, betType, description) VALUES (?, ?, ?)',
                    [betType.id, betType.betType, betType.description]
                );
            }
        });

        console.log('Bet types synced successfully');
    } catch (error) {
        console.error('Error syncing bet types:', error);
    }
};

export const syncBetTargets = async (db, supabase) => {
    try {
        const betTargets = await getAllRelevantBetTargets(supabase);
        if (betTargets.length === 0) {
            console.log('No bet targets to sync');
            return;
        }

        await db.withTransactionAsync(async () => {
            for (const betTarget of betTargets) {
                await db.runAsync(
                    'INSERT INTO BetTargets (id, targetType, targetName, teamId, gameId) VALUES (?, ?, ?, ?, ?)',
                    [betTarget.id, betTarget.targettype, betTarget.targetname, betTarget.teamid, betTarget.gameid]
                );
            }
        });

        console.log('Bet targets synced successfully');
    } catch (error) {
        console.error('Error syncing bet targets:', error);
    }
};

export const syncBetFormats = async (db, supabase) => {
    try {
        const betFormats = await getAllBetFormats(supabase);
        if (betFormats.length === 0) {
            console.log('No bet formats to sync');
            return;
        }

        await db.withTransactionAsync(async () => {
            for (const betFormat of betFormats) {
                await db.runAsync(
                    'INSERT INTO BetFormats (id, formatName, description) VALUES (?, ?, ?)',
                    [betFormat.id, betFormat.formatName, betFormat.description]
                );
            }
        });

        console.log('Bet formats synced successfully');
    } catch (error) {
        console.error('Error syncing bet formats:', error);
    }
};

export const syncBetMarkets = async (db, supabase) => {
    try {
        const betMarkets = await getAllRelevantBetMarkets(supabase);
        if (betMarkets.length === 0) {
            console.log('No bet markets to sync');
            return;
        }

        await db.withTransactionAsync(async () => {
            for (const betMarket of betMarkets) {
                await db.runAsync(
                    'INSERT INTO BetMarkets (id, gameId, marketType, timestamp, value, odds, overUnder, betTargetId, bookieId) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
                    [betMarket.id, betMarket.game_id, betMarket.market_type, betMarket.time_stamp, betMarket.value, betMarket.odds, betMarket.over_under, betMarket.bet_target_id, betMarket.bookie_id]
                );
            }
        });

        console.log('Bet markets synced successfully');
    } catch (error) {
        console.error('Error syncing bet markets:', error);
    }
};

export const syncGameResults = async (db, supabase) => {
    try {
        const gameResults = await getAllRelevantGameResults(supabase);
        if (gameResults.length === 0) {
            console.log('No game results to sync');
            return;
        }

        await db.withTransactionAsync(async () => {
            for (const gameResult of gameResults) {
                await db.runAsync(
                    'INSERT INTO GameResults (id, gameId, homeScore, awayScore, winner) VALUES (?, ?, ?, ?, ?)',
                    [gameResult.id, gameResult.game_id, gameResult.home_score, gameResult.away_score, gameResult.winner]
                );
            }
        });

        console.log('Game results synced successfully');
    } catch (error) {
        console.error('Error syncing game results:', error);
    }
};

export const resyncGames = async (db, supabase, games) => {
    try {
        await db.withTransactionAsync(async () => {
            for (const game of games) {
                const existingGame = await db.getAllAsync('SELECT id FROM Games WHERE gameId = ?', [game.gameId]);
                if (existingGame.length > 1) throw new Error(`Duplicate local game ID: ${game.gameId}`);
                if (existingGame.length === 0) {
                    await insertFullGame(db, game.id, game.gameId, game.seasonId, game.date, game.timestamp, game.homeTeamId, game.awayTeamId);
                } else {
                    await db.runAsync(
                        'UPDATE Games SET seasonId = ?, date = ?, timestamp = ?, homeTeamId = ?, awayTeamId = ? WHERE gameId = ?',
                        [game.seasonId, game.date, game.timestamp, game.homeTeamId, game.awayTeamId, game.gameId]
                    );
                }
            }
        });
        console.log('Games resynced successfully');
    } catch (error) {
        console.error('Error resyncing games:', error);
        throw error;
    }
};

export const resyncBetMarkets = async (db, supabase, games) => {
    // TODO: Implement resync logic for bet markets
    // Get all bet markets for all upcoming games from supabase
    // Add all new bet market info to database
    // If there already is betMarket data available for a given game, clear it and replace it with the new data
    try {
        for (const game of games) {
            const gameMarkets = await getMarketsForGame(supabase, game.gameId);
            if (gameMarkets.length === 0) {
                console.log(`No bet markets to resync for gameId: ${game.gameId}`);
                continue;
            }

            await db.withTransactionAsync(async () => {
                await db.runAsync(
                    'DELETE FROM BetMarkets WHERE gameId = ? AND id < ?',
                    [game.gameId, USER_GENERATED_ID_START]
                );

                for (const market of gameMarkets) {
                    const identicalMarket = await db.getAllAsync('SELECT * FROM BetMarkets WHERE gameId = ? AND marketType = ? AND timestamp = ? AND value = ? AND odds = ? AND overUnder = ? AND betTargetId = ? AND bookieId = ?', [game.gameId, market.marketType, market.timestamp, market.value, market.odds, market.overUnder, market.betTargetId, market.bookieId]);
                    if (identicalMarket.length > 0) {
                        console.log(JSON.stringify(identicalMarket));
                        continue;
                    }
                    await insertFullBetMarket(db, market.id, game.gameId, market.marketType, market.timestamp, market.value, market.odds, market.overUnder, market.betTargetId, market.bookieId);
                }
            });
        }
        console.log('Bet markets resynced successfully');
    } catch (error) {
        console.error('Error resyncing bet markets:', error);
    }
};

export const resyncBetTargets = async (db, supabase, games) => {
    // TODO: Implement resync logic for bet targets
    // Get all bet targets for all upcoming games from supabase
    // Add all new bet target info to database
    // If there is already betTarget data for a game, do nothing
    try {
        for (const game of games) {
            const betTargets = await getBetTargetsByGameId(supabase, game.gameId);
            if (betTargets.length === 0) {
                console.log(`No bet targets to resync for gameId: ${game.gameId}`);
                continue;
            }

            await db.withTransactionAsync(async () => {
                for (const target of betTargets) {
                    const existingTarget = await db.getAllAsync('SELECT * FROM BetTargets where id = ?', [target.id]);
                    if (existingTarget.length > 0) {
                        continue;
                    }
                    await insertFullBetTarget(db, target.id, target.targetType, target.targetName, target.teamId, game.gameId);
                }
            });
        }
        console.log('Bet targets resynced successfully');
    } catch (error) {
        console.error('Error resyncing bet targets:', error);
    }
}

export const resyncGameResults = async (db, supabase, games) => {
    // TODO: Implement resync logic for game results
    // Get all game results from the previous day from supabase
    // const games = getGamesFromYesterday();
    try {
        for (const game of games) {
            console.log(`Fetching game results for gameId: ${game.gameId}`);
            const gameResults = await getGameResultsForGame(supabase, game.gameId);
            if (!gameResults) {
                console.log(`No game results to resync for gameId: ${game.gameId}`);
                continue;
            } else {
                await insertFullGameResult(db, gameResults.id, game.gameId, gameResults.homeScore, gameResults.awayScore, gameResults.winner);
            }

            console.log(`Game results resynced successfully for gameId: ${game.gameId}`);
        }
    } catch (error) {
        console.error('Error resyncing game results:', error);
    }
};

export const updateGameInfo = async (db, supabase) => {
    // TODO: Implement update logic for game info
    const games = await getAllUpcomingGames(supabase);
    if (games.length === 0) {
        console.log('No games to update');
        return;
    }
    await resyncGames(db, supabase, games);
    await resyncBetMarkets(db, supabase, games);
    await resyncBetTargets(db, supabase, games);
};

export const updateMarkets = async (db, supabase) => {
    const games = await getAllUpcomingGames(supabase);
    await resyncBetMarkets(db, supabase, games);
}