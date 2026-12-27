import { createHash, randomBytes } from 'node:crypto';
import { query } from './db.js';
import { checkPassword, hashPassword, MIN_PASSWORD, normalizeUsername } from './password.js';
import { UserError } from './store.js';

const COOKIE = 'baiuca_session';
const SESSION_DAYS = 30;
const MAX_FAILURES = 10;
const sha256 = (value) => createHash('sha256').update(value).digest('hex');

const cookie = (request, value, maxAge) =>
    `${COOKIE}=${value}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${maxAge}` +
    (new URL(request.url).protocol === 'https:' ? '; Secure' : '');

const readToken = (request) =>
    new RegExp(`(?:^|;\\s*)${COOKIE}=([\\w-]+)`).exec(request.headers.get('cookie') ?? '')?.[1];

/** Confere a senha, com trava de 5 minutos após 10 erros seguidos. */
async function verify(name, password, message) {
    const [user] = await query(
        'SELECT password_hash, coalesce(locked_until > now(), false) AS locked FROM users WHERE username = $1', [name]);
    if (user?.locked) throw new UserError('Muitas tentativas. Aguarde 5 minutos e tente de novo.', 429);
    // Sem usuário, calcula um hash do mesmo jeito para o tempo de resposta não revelar quem existe.
    const ok = await checkPassword(String(password ?? ''), user?.password_hash ?? '00'.repeat(16) + ':' + '00'.repeat(64));
    if (!user || !ok) {
        if (user) {
            await query(
                `UPDATE users SET failed_logins = CASE WHEN failed_logins + 1 >= $2 THEN 0 ELSE failed_logins + 1 END,
                    locked_until = CASE WHEN failed_logins + 1 >= $2 THEN now() + interval '5 minutes' END
                 WHERE username = $1`, [name, MAX_FAILURES]);
        }
        throw new UserError(message, 401);
    }
}

/** Valida nick e senha e devolve o cookie da nova sessão. */
export async function login(request, { username, password }) {
    const name = normalizeUsername(username);
    await verify(name, password, 'Nick ou senha incorretos.');
    const token = randomBytes(32).toString('base64url');
    await query('UPDATE users SET failed_logins = 0, locked_until = NULL WHERE username = $1', [name]);
    await query('DELETE FROM sessions WHERE expires_at < now()');
    await query('INSERT INTO sessions VALUES ($1, $2, now() + make_interval(days => $3))', [sha256(token), name, SESSION_DAYS]);
    return { cookie: cookie(request, token, SESSION_DAYS * 86400) };
}

/** Troca a senha de quem está logado e encerra as outras sessões dele. */
export async function changePassword(request, user, { current, next }) {
    await verify(user.username, current, 'A senha atual está incorreta.');
    if (typeof next !== 'string' || next.length < MIN_PASSWORD || next.length > 200) {
        throw new UserError(`A nova senha precisa de pelo menos ${MIN_PASSWORD} caracteres.`, 400);
    }
    if (next === current) throw new UserError('A nova senha precisa ser diferente da atual.', 400);
    await query(
        'UPDATE users SET password_hash = $2, must_change = false, failed_logins = 0, locked_until = NULL WHERE username = $1',
        [user.username, await hashPassword(next)]);
    await query('DELETE FROM sessions WHERE username = $1 AND token_hash <> $2', [user.username, sha256(readToken(request))]);
}

export async function logout(request) {
    const token = readToken(request);
    if (token) await query('DELETE FROM sessions WHERE token_hash = $1', [sha256(token)]);
    return cookie(request, '', 0);
}

/** Usuário da sessão, ou erro 401. */
export async function requireUser(request) {
    const token = readToken(request);
    const [user] = token
        ? await query('SELECT username, must_change AS "mustChange" FROM sessions JOIN users USING (username) WHERE token_hash = $1 AND expires_at > now()', [sha256(token)])
        : [];
    if (!user) throw new UserError('Entre para continuar.', 401);
    return user;
}
