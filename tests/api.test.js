import test, { beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import * as session from '../api/session.js';
import * as state from '../api/state.js';
import * as players from '../api/players.js';
import * as matches from '../api/matches.js';
import * as season from '../api/season.js';
import { hashPassword } from '../server/password.js';
import { commandMap } from '../server/discord/commands.js';
import { startTestDb } from './testDb.js';

const db = await startTestDb();
let cookie;

async function call(handler, method, body) {
    const response = await handler[method](new Request('https://site.test/api', {
        method, headers: { cookie: cookie ?? '' }, body: body && JSON.stringify(body),
    }));
    return { status: response.status, body: await response.json(), setCookie: response.headers.get('set-cookie') };
}
const load = async () => (await call(state, 'GET')).body;
const seat = (list, ...names) => names.map(n => list.find(p => p.name === n)).map(({ id, rating }) => ({ id, rating }));

beforeEach(async () => {
    await db.reset();
    cookie = null;
    await db.query("INSERT INTO users (username, password_hash) VALUES ('ana', $1)", [await hashPassword('senha-de-teste')]);
    const r = await call(session, 'POST', { username: ' Ana ', password: 'senha-de-teste' });
    assert.equal(r.status, 200);
    assert.match(r.setCookie, /HttpOnly; SameSite=Lax; .*Secure/);
    cookie = r.setCookie.split(';')[0];
});

test('login recusa senha errada, trava após 10 erros e logout encerra a sessão', async () => {
    assert.equal((await call(session, 'POST', { username: 'ninguem', password: 'x' })).status, 401);
    for (let i = 0; i < 10; i++) {
        assert.equal((await call(session, 'POST', { username: 'ana', password: 'errada' })).status, 401);
    }
    assert.equal((await call(session, 'POST', { username: 'ana', password: 'senha-de-teste' })).status, 429);
    assert.equal((await load()).user.username, 'ana');
    await call(session, 'DELETE');
    assert.equal((await call(state, 'GET')).status, 401);
});

test('cadastro cria login pelo nick e a pessoa troca a senha provisória', async () => {
    const admin = cookie;
    const { body: { password } } = await call(players, 'POST', { name: 'José Zé' });
    assert.match(password, /^[a-z2-9]{10}$/);
    assert.equal((await call(players, 'POST', { name: 'Ana' })).body.password, null); // já tinha login
    const enter = async pass => {
        const r = await call(session, 'POST', { username: 'josé zé', password: pass });
        return r.setCookie?.split(';')[0];
    };
    const other = await enter(password);
    cookie = await enter(password);
    assert.deepEqual((await load()).user, { username: 'josé zé', mustChange: true });
    const change = async (current, next) => (await call(session, 'PUT', { current, next })).status;
    assert.equal(await change('errada', 'senha-nova-1'), 401);
    assert.equal(await change(password, 'curta'), 400);
    assert.equal(await change(password, password), 400);
    assert.equal(await change(password, 'senha-nova-1'), 200);
    assert.equal((await load()).user.mustChange, false); // continua logado aqui
    cookie = other;
    assert.equal((await call(state, 'GET')).status, 401); // o outro aparelho saiu
    assert.equal(await enter(password), undefined);
    assert.ok(await enter('senha-nova-1'));
    cookie = admin;
    assert.equal((await load()).user.username, 'ana');
});

test('cadastro recusa nomes repetidos e vazios', async () => {
    assert.equal((await call(players, 'POST', { name: ' Bia ' })).status, 200);
    assert.equal((await call(players, 'POST', { name: 'bia' })).status, 409);
    assert.equal((await call(players, 'POST', { name: ' ' })).status, 400);
    assert.deepEqual((await load()).players.map(p => [p.name, p.rating]), [['Bia', 1000]]);
});

test('partida pontua, recusa dados velhos e a exclusão desfaz tudo', async () => {
    for (const name of ['A', 'B']) await call(players, 'POST', { name });
    const before = await load();
    const game = { winners: seat(before.players, 'A'), losers: seat(before.players, 'B'), season: 'Season 1' };
    assert.deepEqual((await call(matches, 'POST', game)).body, { points: 23 });
    const { history, players: after } = await load();
    assert.deepEqual(after.map(p => [p.rating, p.total, p.streak]), [[1023, 1, ['W']], [977, 1, ['L']]]);
    assert.equal(history[0].createdBy, 'ana');
    assert.equal(typeof history[0].timestamp, 'number');
    assert.equal((await call(matches, 'POST', game)).status, 409); // PDL da tela ficou velho
    // Outra pessoa confirma o mesmo jogo com a tela já atualizada.
    const again = { winners: seat(after, 'A'), losers: seat(after, 'B'), season: 'Season 1' };
    const refused = await call(matches, 'POST', again);
    assert.deepEqual([refused.status, refused.body.duplicate], [409, true]);
    assert.equal((await call(matches, 'POST', { ...again, winners: again.losers, losers: again.winners })).body.duplicate, true);
    assert.equal((await load()).history.length, 1);
    // Revanche de verdade, confirmada: entra. Depois é desfeita.
    assert.equal((await call(matches, 'POST', { ...again, rematch: true })).status, 200);
    assert.equal((await call(matches, 'DELETE', { id: (await load()).history[0].id })).status, 200);
    assert.equal((await call(matches, 'POST', { ...game, losers: game.winners })).status, 400);
    assert.equal((await call(matches, 'DELETE', { id: history[0].id })).status, 200);
    assert.equal((await call(matches, 'DELETE', { id: history[0].id })).status, 404);
    assert.deepEqual((await load()).players, before.players);
});

test('nova temporada guarda o pódio, arquiva partidas e recomeça em 1000', async () => {
    for (const name of ['A', 'B']) await call(players, 'POST', { name });
    let now = await load();
    await call(matches, 'POST', { winners: seat(now.players, 'A'), losers: seat(now.players, 'B'), season: 'Season 1' });
    assert.equal((await call(season, 'POST', { from: 'Season 1' })).status, 200);
    assert.equal((await call(season, 'POST', { from: 'Season 1' })).status, 409);
    now = await load();
    assert.equal(now.currentSeason, 'Season 2');
    assert.deepEqual(now.podiums['Season 1'].map(p => [p.name, p.rating]), [['A', 1023], ['B', 977]]);
    assert.equal((await call(matches, 'DELETE', { id: now.history[0].id })).status, 409);
    const fresh = now.players.map(({ id }) => ({ id, rating: 1000 }));
    assert.equal((await call(matches, 'POST', { winners: [fresh[1]], losers: [fresh[0]], season: 'Season 2' })).status, 200);
    assert.deepEqual((await load()).players.map(p => [p.rating, p.total]), [[977, 1], [1023, 1]]);
});

test('calendário valida datas e ordem', async () => {
    assert.equal((await call(season, 'PUT', { season: 'Season 1', start: '2026-01-01', end: '2026-02-01' })).status, 200);
    assert.equal((await call(season, 'PUT', { season: 'Season 2', start: '2026-01-15', end: '' })).status, 409);
    assert.equal((await call(season, 'PUT', { season: 'Season 1', start: 'ontem', end: '' })).status, 400);
    assert.deepEqual((await load()).calendar, { 'Season 1': { start: '2026-01-01', end: '2026-02-01' } });
});

test('comandos do Discord têm os nomes esperados pelo registro', () => {
    for (const name of ['sortear', 'equilibrar', 'lobby', 'vincular', 'mevincular']) assert.ok(commandMap.has(name), name);
});
