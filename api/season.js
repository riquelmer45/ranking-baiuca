import { authed, refreshDiscord } from '../server/http.js';
import { closeSeason, saveCalendar } from '../server/store.js';

/** Encerra a temporada atual e abre a próxima. */
export const POST = authed(async (body) => {
    await closeSeason(body.from);
    refreshDiscord();
});

/** Salva as datas do calendário. */
export const PUT = authed((body) => saveCalendar(body));
