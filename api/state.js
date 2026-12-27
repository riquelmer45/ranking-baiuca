import { authed } from '../server/http.js';
import { readCalendar, readHistory, readPlayers, readSettings } from '../server/store.js';

// Tudo que o site mostra, em uma chamada.
export const GET = authed(async (_, user) => {
    const [players, history, settings, calendar] = await Promise.all([
        readPlayers(), readHistory(), readSettings(), readCalendar(),
    ]);
    // O ID do Discord só interessa ao bot.
    for (const p of players) delete p.discordId;
    return { user, players, history, ...settings, calendar };
});
