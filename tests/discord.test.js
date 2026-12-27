// Fluxo do bot pelo mesmo caminho das interações reais, com a API do Discord simulada.
import test, { beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { route } from '../server/discord/handler.js';
import { readHistory, readPlayers, recordMatch } from '../server/store.js';
import { startTestDb } from './testDb.js';

process.env.DISCORD_TOKEN = 'teste';
const db = await startTestDb();
const GUILD = 'g';
const user = n => String(10n ** 17n + BigInt(n));

let messages; // id -> corpo atual da mensagem
let privates; // textos vistos só por quem clicou
let nextId;
let sendFails;
let slowEdits; // atrasos (ms) das próximas edições

globalThis.fetch = async (url, { method, body }) => {
    const data = body ? JSON.parse(body) : {};
    const path = new URL(url).pathname.replace('/api/v10', '');
    const reply = (id) => Response.json({ id, channel_id: 'c' });
    if (method === 'DELETE') return new Response(null, { status: 204 });
    if (method === 'POST') {
        if (data.flags) { privates.push(data.content); return reply('privada'); }
        messages.set('m' + ++nextId, data);
        return reply('m' + nextId);
    }
    if (sendFails) return new Response('fora do ar', { status: 500 });
    const target = path.endsWith('/@original') ? path.split('/')[3] : path.split('/').at(-1);
    const id = target === 'novo' ? 'm' + ++nextId : target; // token "novo" = resposta de comando
    const delay = slowEdits.shift();
    if (delay) await new Promise(r => setTimeout(r, delay));
    messages.set(id, data);
    return reply(id);
};

async function interact(n, type, data, message, permissions = '0') {
    const { work } = await route({
        type, data, guild_id: GUILD, channel_id: 'c', application_id: 'app', token: message ?? 'novo',
        member: { user: { id: user(n) }, permissions }, ...(message ? { message: { id: message } } : {}),
    });
    await work;
}
const command = (n, name, options = {}) =>
    interact(n, 2, { name, options: Object.entries(options).map(([k, value]) => ({ name: k, value })) });
const click = (n, id, message) => interact(n, 3, { custom_id: id }, message);
const matchRows = () => db.query('SELECT id, data FROM bot_matches ORDER BY id');
const lobby = async () => (await db.query('SELECT data FROM bot_lobbies'))[0]?.data;
const names = count => Array.from({ length: count }, (_, i) => 'P' + (i + 1)).join(', ');

beforeEach(async () => {
    await db.reset();
    messages = new Map();
    privates = [];
    slowEdits = [];
    nextId = 0;
    sendFails = false;
    for (let n = 1; n <= 12; n++) await db.query('INSERT INTO players (name, discord_id) VALUES ($1, $2)', ['P' + n, user(n)]);
});

test('entradas simultâneas: todos entram uma vez e o painel mostra todos', async () => {
    await command(1, 'lobby');
    const { messageId } = await lobby();
    slowEdits = [60, 5, 30, 1, 40, 2]; // edições chegam fora de ordem
    await Promise.all([2, 3, 4, 5, 6, 7, 7].map(n => click(n, 'lobby:join', messageId)));
    assert.equal((await lobby()).entries.length, 7);
    assert.deepEqual(privates, ['Você já está no lobby!']);
    const { description } = messages.get(messageId).embeds[0];
    for (let n = 1; n <= 7; n++) assert.ok(description.includes(`<@${user(n)}>`), 'P' + n);
    assert.match(description, /3×3.*1 jogador será sorteado para ficar de fora/);
    await click(7, 'lobby:leave', messageId);
    assert.equal((await lobby()).entries.length, 6);
});

test('fila aceita 11, recusa o 12º e avisa quem não coube no menu', async () => {
    await command(1, 'lobby');
    const { messageId } = await lobby();
    await interact(1, 3, { custom_id: 'lobby:select_users', values: Array.from({ length: 11 }, (_, i) => user(i + 2)) }, messageId);
    assert.equal((await lobby()).entries.length, 11);
    assert.match(privates[0], new RegExp('lotou.*' + user(12)));
    await click(12, 'lobby:join', messageId);
    assert.match(privates[1], /lotado/);
});

test('fila com painel perdido ou não publicado é reaberta por /lobby sem perder ninguém', async () => {
    sendFails = true;
    await command(1, 'lobby');
    assert.equal((await lobby()).messageId, null);
    sendFails = false;
    await command(2, 'lobby');
    const first = (await lobby()).messageId;
    await click(2, 'lobby:join', first);
    await command(3, 'lobby');
    const second = (await lobby()).messageId;
    assert.notEqual(second, first);
    assert.equal((await lobby()).entries.length, 2);
    assert.match(messages.get(first).content, /mudou de lugar/);
    await click(4, 'lobby:join', first);
    assert.match(privates.at(-1), /não vale mais/);
    // Esquecida de um dia para o outro: começa vazia, só com quem abriu.
    await db.query(`UPDATE bot_lobbies SET data = data || '{"openedAt": 1}'`);
    await command(5, 'lobby');
    assert.deepEqual((await lobby()).entries.map(e => e.discordId), [user(5)]);
});

test('dois cliques em sortear com 7 na fila criam uma partida 3×3 com um de fora', async () => {
    await command(1, 'lobby');
    const { messageId } = await lobby();
    for (const n of [2, 3, 4, 5, 6, 7]) await click(n, 'lobby:join', messageId);
    await Promise.all([1, 2].map(n => click(n, 'lobby:balanced', messageId)));
    const rows = await matchRows();
    assert.equal(rows.length, 1);
    const { players, participantIds, sitOut } = rows[0].data;
    assert.deepEqual(['red', 'blue'].map(t => players.filter(p => p.team === t).length), [3, 3]);
    assert.equal(new Set([...players.map(p => p.name), sitOut.name]).size, 7);
    assert.ok(!participantIds.includes(sitOut.discordId));
    assert.equal(await lobby(), undefined);
    assert.ok(messages.get(rows[0].data.messageId).embeds[0].fields.some(f => f.name === '🪑 De fora' && f.value.includes(sitOut.name)));
});

test('votos simultâneos de todos registram uma vez; quem ficou de fora não vota nem pontua', async () => {
    await command(12, 'equilibrar', { jogadores: names(11) });
    const [{ id, data }] = await matchRows();
    slowEdits = [30, 1, 20, 2, 10];
    await click(Number(data.sitOut.name.slice(1)), `match:${id}:red`, data.messageId);
    assert.match(privates[0], /Só os jogadores/);
    await Promise.all(data.players.map(p => click(Number(p.name.slice(1)), `match:${id}:red`, data.messageId)));
    const history = await readHistory();
    assert.equal(history.length, 1);
    assert.equal(history[0].winners.length + history[0].losers.length, 10);
    const played = (await readPlayers()).filter(p => p.total > 0);
    assert.deepEqual([played.length, played.some(p => p.name === data.sitOut.name)], [10, false]);
    assert.match(messages.get(data.messageId).embeds[0].description, /Vitória/);
    assert.ok(messages.get(data.messageId).components[0].components.every(b => b.disabled));
});

test('sortear de novo substitui a partida sem votos, mesmo com comandos simultâneos', async () => {
    await Promise.all([1, 2].map(n => command(n, 'sortear', { jogadores: names(6) })));
    const [first, second] = await matchRows();
    assert.deepEqual([first.data.status, second.data.status], ['cancelled', 'pending']);
    // Com voto em andamento, recusa e mantém a partida.
    await click(1, `match:${second.id}:red`, second.data.messageId);
    await command(2, 'sortear', { jogadores: names(7) });
    assert.match(privates.at(-1), /já recebeu votos/);
    assert.deepEqual((await matchRows()).map(r => r.data.status), ['cancelled', 'pending']);
});

test('jogo já registrado no site fecha a partida do bot sem pontuar outra vez', async () => {
    await command(1, 'sortear', { jogadores: names(6) });
    const [{ id, data }] = await matchRows();
    const team = side => data.players.filter(p => p.team === side).map(p => ({ id: p.playerId, rating: 1000 }));
    await recordMatch({ winners: team('red'), losers: team('blue'), season: 'Season 1' }, 'ana');
    for (const p of data.players) await click(Number(p.name.slice(1)), `match:${id}:red`, data.messageId);
    assert.equal((await readHistory()).length, 1);
    assert.equal((await matchRows())[0].data.cancelReason, 'already_recorded');
    assert.match(messages.get(data.messageId).embeds[0].description, /já registrado pelo site/);
});
