import { readFileSync } from 'node:fs';
import { PGlite } from '@electric-sql/pglite';
import { setDriver } from '../server/db.js';

/** Liga o código do servidor a um Postgres em memória, com o esquema real. */
export async function startTestDb() {
    const db = await PGlite.create();
    await db.exec(readFileSync(new URL('../db/schema.sql', import.meta.url), 'utf8'));
    const run = (target) => async (sql, params) => (await target.query(sql, params)).rows;
    setDriver({ query: run(db), transaction: (fn) => db.transaction((tx) => fn(run(tx))) });
    return { query: run(db), reset: () => db.exec(`
        TRUNCATE users, sessions, players, history, season_calendar, bot_matches, bot_guilds, bot_lobbies RESTART IDENTITY;
        UPDATE season_settings SET current_season = 'Season 1', podiums = '{}';`) };
}
