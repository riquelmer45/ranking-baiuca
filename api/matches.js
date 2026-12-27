import { authed, refreshDiscord } from '../server/http.js';
import { deleteMatch, recordMatch } from '../server/store.js';

export const POST = authed(async (body, user) => {
    const points = await recordMatch(body, user.username);
    refreshDiscord();
    return { points };
});

export const DELETE = authed(async (body) => {
    await deleteMatch(body.id);
    refreshDiscord();
});
