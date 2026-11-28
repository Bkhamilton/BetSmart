export const migratePlayerRosterStatus = async (db) => {
    const columns = await db.getAllAsync('PRAGMA table_info(Players)');
    if (columns.length === 0) {
        throw new Error('Cannot add roster status: the Players table is unavailable.');
    }
    if (!columns.some((column) => column.name.toLowerCase() === 'isactive')) {
        await db.execAsync('ALTER TABLE Players ADD COLUMN isActive INTEGER NOT NULL DEFAULT 1');
    }
};
