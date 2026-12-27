import { authed } from '../server/http.js';
import { addPlayer } from '../server/store.js';

export const POST = authed((body) => addPlayer(body.name));
