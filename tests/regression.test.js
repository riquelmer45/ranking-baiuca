import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import { seasonResults } from '../src/utils/competition.js';
import { profileStats } from '../src/utils/profileStats.js';
import { castVote, createMatch, findLatestPendingMatch } from '../server/discord/match.js';
import { readHistory } from '../server/store.js';
import { startTestDb } from './testDb.js';

const season = 'Season 3';
const roster = ['A','B','C','D','E','F'].map(name => ({ id: name, name, rating: 1000 }));
const game = (points, timestamp) => ({
    season, timestamp, winners: ['A'], losers: ['B'], pontosGanhos: points, pontosPerdidos: points
});

test('perfil e classificação concordam para zero, texto numérico e valor ausente', () => {
    const history = [game(0, 1), game('23', 2), game(undefined, 3)];
    const [current] = seasonResults(roster, history, season);
    for (const [name, expected] of [['A', 1043], ['B', 957]]) {
        assert.equal(current.list.find(p => p.name === name).rating, expected);
        assert.equal(profileStats(history, name, season).games.at(-1).rating, expected);
    }
});

test('pódio vazio ou repetido é reconstruído sem alterar o registro original', () => {
    const row = { name: 'B', rating: 980, winrate: 0 };
    for (const saved of [[], [row, row]]) {
        const [, closed] = seasonResults(roster, [game(20, 1)], 'Season 4', { [season]: saved });
        assert.deepEqual(closed.podium.map(p => p.name), ['A','B']);
    }
});

const db = await startTestDb();
after(() => db.reset());

/** Partida pendente A (vermelho) x B (azul), com números velhos da temporada 2. */
async function simulation(overrides = {}) {
    await db.reset();
    await db.query('UPDATE season_settings SET current_season = $1', [season]);
    for (const p of roster) {
        await db.query('INSERT INTO players VALUES ($1, $1, 19, 12, 7, 1100)', [p.id]);
    }
    const match = {
        season, status: 'pending', participantIds: ['1','2'], votes: {}, createdBy: '1', guildId: 'g',
        teamRedChance: 0.5, players: [{ playerId: 'A', team: 'red' }, { playerId: 'B', team: 'blue' }], ...overrides
    };
    const [{ id }] = await db.query('INSERT INTO bot_matches (data) VALUES ($1) RETURNING id', [JSON.stringify(match)]);
    return id;
}
const player = async id => (await db.query('SELECT * FROM players WHERE id = $1', [id]))[0];

test('bot fecha apenas com maioria e zera contadores da temporada anterior', async () => {
    const id = await simulation();
    assert.equal(await findLatestPendingMatch('g'), id);
    assert.equal(await findLatestPendingMatch('g', '2'), id);
    assert.equal(await findLatestPendingMatch('g', '9'), null);
    assert.equal((await castVote(id,'9','red')).kind, 'not_player');
    assert.equal((await castVote(id,'1','red')).closedAs, 'pending');
    assert.equal((await player('A')).total, 19);
    assert.equal((await castVote(id,'2','red')).closedAs, 'finished');
    for (const [name, wins, rating] of [['A',1,1023], ['B',0,977]]) {
        const p = await player(name);
        assert.deepEqual([p.total, p.vitorias, p.derrotas, p.rating], [1, wins, 1 - wins, rating]);
    }
    assert.equal((await castVote(id,'2','red')).kind, 'closed');
    const history = await readHistory();
    assert.equal(history.length, 1);
    assert.deepEqual(history[0].changes, { A: 23, B: -23 });
    assert.equal(await findLatestPendingMatch('g'), null);
});

test('bot não pontua com jogador ausente ou temporada já encerrada', async () => {
    let id = await simulation({ votes: { 1: 'red' } });
    await db.query("DELETE FROM players WHERE id = 'B'");
    assert.equal((await castVote(id,'2','red')).kind, 'invalid_roster');
    id = await simulation({ votes: { 1: 'red' }, season: 'Season 2' });
    assert.equal((await castVote(id,'2','red')).kind, 'old_season');
    assert.equal((await readHistory()).length, 0);
    assert.equal((await player('A')).total, 19);
});

test('sorteio sem maioria possível retorna apenas uma prévia', async () => {
    const entries = roster.map(player => ({ player, discordId: 'unlinked_' + player.id }));
    const match = await createMatch('guild', 'balanced', season, entries, '1');
    assert.equal(match.status, 'preview');
    assert.equal(match.id, null);
    assert.equal(match.players.length, 6);
});
