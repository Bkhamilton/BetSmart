export const migratePlayerRosterStatus = async (db) => {
    const columns = await db.getAllAsync('PRAGMA table_info(Players)');
    if (!columns.some((column) => column.name === 'isActive')) {
        await db.execAsync('ALTER TABLE Players ADD COLUMN isActive INTEGER NOT NULL DEFAULT 1');
    }
};
