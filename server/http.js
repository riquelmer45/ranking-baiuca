import { waitUntil } from '@vercel/functions';
import { requireUser } from './auth.js';
import { updateAllRankings } from './discord/ranking.js';
import { UserError } from './store.js';

/** Transforma erros em respostas JSON { error }. */
export const endpoint = (run) => async (request) => {
    try {
        return await run(request);
    } catch (err) {
        if (err instanceof UserError) return Response.json({ error: err.message, ...err.extra }, { status: err.status });
        console.error(err);
        return Response.json({ code: 'internal' }, { status: 500 });
    }
};

/** Rota que exige login: run(corpo, usuário, requisição). */
export const authed = (run) => endpoint(async (request) => {
    const user = await requireUser(request);
    const body = request.method === 'GET' ? undefined : await readJson(request);
    return Response.json((await run(body, user, request)) ?? { ok: true }, { headers: { 'Cache-Control': 'no-store' } });
});

export async function readJson(request) {
    const body = await request.json().catch(() => null);
    if (!body || typeof body !== 'object') throw new UserError('Pedido inválido.', 400);
    return body;
}

/** Atualiza a mensagem de ranking no Discord depois da resposta. Falhas não atrapalham o site. */
export function refreshDiscord() {
    waitUntil(updateAllRankings().catch((err) => console.warn('Ranking do Discord não atualizado:', err.message)));
}
