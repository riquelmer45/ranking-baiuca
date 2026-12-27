import { changePassword, login, logout } from '../server/auth.js';
import { authed, endpoint, readJson } from '../server/http.js';

/** Entrar. */
export const POST = endpoint(async (request) => {
    const { cookie } = await login(request, await readJson(request));
    return Response.json({ ok: true }, { headers: { 'Set-Cookie': cookie } });
});

/** Trocar a própria senha. */
export const PUT = authed((body, user, request) => changePassword(request, user, body));

/** Sair. */
export const DELETE = endpoint(async (request) =>
    Response.json({ ok: true }, { headers: { 'Set-Cookie': await logout(request) } }));
