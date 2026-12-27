import { getPlayersForSeason, processPlayersBySeason } from '../src/utils/season.js';
import { outcome } from '../src/utils/matchmaking.js';
import { dateError, snapshotPodium } from '../src/utils/competition.js';
import { query, transaction } from './db.js';
import { hashPassword, normalizeUsername, temporaryPassword } from './password.js';

// Leitura e gravação do ranking, usadas pela API do site e pelo bot.

/** Erro com mensagem que pode ser mostrada ao usuário. */
export class UserError extends Error {
    constructor(message, status = 409, extra = {}) {
        super(message);
        this.status = status;
        this.extra = extra; // campos a mais na resposta JSON
    }
}

export const readPlayers = (q = query) => q(
    'SELECT id, name, total, vitorias, derrotas, rating, streak, discord_id AS "discordId" FROM players ORDER BY name');

export const readHistory = (q = query) => q(
    `SELECT id, date, timestamp, winners, losers, pontos_ganhos AS "pontosGanhos",
        pontos_perdidos AS "pontosPerdidos", season, created_by AS "createdBy", changes
     FROM history ORDER BY timestamp DESC, id`);

const SEASON = 'SELECT current_season AS "currentSeason", podiums FROM season_settings';
export async function readSettings(q = query) {
    return (await q(SEASON))[0];
}

/** Trava o ranking até o fim da transação: uma gravação por vez, sempre com dados atuais. */
export async function lockSettings(q) {
    return (await q(SEASON + ' FOR UPDATE'))[0];
}

export async function readCalendar(q = query) {
    const rows = await q('SELECT season, start_date AS start, end_date AS end FROM season_calendar');
    return Object.fromEntries(rows.map(({ season, start, end }) => [season, { start, end }]));
}

export async function insertMatch(q, m) {
    await q(
        `INSERT INTO history (date, timestamp, winners, losers, pontos_ganhos, pontos_perdidos, season, created_by, bot_match_id, changes)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)`,
        [m.date, m.timestamp, m.winners, m.losers, m.pontosGanhos, m.pontosPerdidos, m.season, m.createdBy,
            m.botMatchId ?? null, JSON.stringify(m.changes)]);
}

export async function saveTotals(q, p) {
    await q('UPDATE players SET total = $2, vitorias = $3, derrotas = $4, rating = $5, streak = $6 WHERE id = $1',
        [p.id, p.total, p.vitorias, p.derrotas, p.rating, p.streak]);
}

export function brDate(now) {
    const opts = { timeZone: 'America/Sao_Paulo' };
    return `${now.toLocaleDateString('pt-BR', opts)} ${now.toLocaleTimeString('pt-BR', opts)}`;
}

/** Recalcula, a partir do histórico, os totais de quem jogou a partida. */
async function recalculate(q, players, names, season) {
    const roster = players.filter((p) => names.has(p.name));
    for (const p of processPlayersBySeason(roster, await readHistory(q), season)) await saveTotals(q, p);
}

/**
 * Cadastra o jogador e cria o login dele, com o nick e uma senha provisória.
 * password vem null se esse nick já tinha login (a senha dele não muda).
 */
export async function addPlayer(name) {
    const clean = typeof name === 'string' ? name.trim().normalize('NFC') : '';
    if (!clean || clean.length > 40) throw new UserError('Informe um nome com até 40 caracteres.', 400);
    const password = temporaryPassword();
    const hash = await hashPassword(password);
    return transaction(async (q) => {
        const rows = await q('INSERT INTO players (name) VALUES ($1) ON CONFLICT DO NOTHING RETURNING id', [clean]);
        if (!rows.length) throw new UserError('Esse nome já está cadastrado. Escolha outro nome.');
        const created = await q(
            'INSERT INTO users (username, password_hash, must_change) VALUES ($1, $2, true) ON CONFLICT DO NOTHING RETURNING username',
            [normalizeUsername(clean), hash]);
        return { name: clean, password: created.length ? password : null };
    });
}

/** Registro com os mesmos dois times (vença quem vencer) feito a partir de `since`. */
export function findSameGame(history, teamA, teamB, season, since) {
    const key = (a, b) => JSON.stringify([[...a].sort(), [...b].sort()].sort());
    const wanted = key(teamA, teamB);
    return history.find((m) => m.season === season && m.timestamp >= since && key(m.winners, m.losers) === wanted);
}

// Duas pessoas confirmando o mesmo jogo fazem isso em poucos minutos.
const REPEAT_WINDOW_MS = 10 * 60_000;

const isTeam = (team) => Array.isArray(team) && team.length > 0 && team.length <= 5 &&
    team.every((p) => typeof p?.id === 'string' && Number.isInteger(p.rating));

/**
 * Registra uma partida do site. winners/losers: [{ id, rating }], com o PDL que a
 * tela mostrava. Se ele mudou, recusa, porque a prévia de pontos não vale mais.
 * Os mesmos times registrados há pouco só passam com `rematch: true`.
 */
export function recordMatch({ winners, losers, season, rematch }, author) {
    if (!isTeam(winners) || !isTeam(losers) ||
        new Set([...winners, ...losers].map((p) => p.id)).size !== winners.length + losers.length) {
        throw new UserError('Confira os jogadores dos dois times antes de salvar.', 400);
    }
    return transaction(async (q) => {
        const { currentSeason } = await lockSettings(q);
        if (season !== currentSeason) throw new UserError('A temporada mudou. Atualize a página.');
        const players = await readPlayers(q);
        const history = await readHistory(q);
        const names = new Map(players.map((p) => [p.id, p.name]));
        const same = rematch !== true && findSameGame(history, winners.map((p) => names.get(p.id)),
            losers.map((p) => names.get(p.id)), season, Date.now() - REPEAT_WINDOW_MS);
        if (same) {
            const by = same.createdBy === 'bot-discord' ? 'pelo bot do Discord' : `por ${same.createdBy}`;
            throw new UserError(`Uma partida com estes mesmos times já foi registrada há pouco ${by}.`, 409, { duplicate: true });
        }
        const current = new Map(getPlayersForSeason(players, history, season, season).map((p) => [p.id, p]));
        const load = (team) => team.map(({ id, rating }) => {
            const p = current.get(id);
            if (!p || p.rating !== rating) {
                throw new UserError('O ranking mudou. Atualize a página e confira os jogadores antes de tentar novamente.');
            }
            return p;
        });
        const [won, lost] = [load(winners), load(losers)];
        const { points } = outcome(won, lost);
        const now = new Date();
        await insertMatch(q, {
            date: brDate(now),
            timestamp: now.getTime(),
            winners: won.map((p) => p.name),
            losers: lost.map((p) => p.name),
            pontosGanhos: points,
            pontosPerdidos: points,
            season,
            createdBy: author,
            changes: Object.fromEntries([
                ...won.map((p) => [p.name, points]),
                ...lost.map((p) => [p.name, -Math.min(points, p.rating)]),
            ]),
        });
        await recalculate(q, players, new Set([...won, ...lost].map((p) => p.name)), season);
        return points;
    });
}

export function deleteMatch(id) {
    return transaction(async (q) => {
        const { currentSeason } = await lockSettings(q);
        const [match] = await q('SELECT season, winners, losers FROM history WHERE id = $1', [String(id)]);
        if (!match) throw new UserError('Esta partida já foi excluída.', 404);
        if (match.season !== currentSeason) throw new UserError('Temporada arquivada.');
        await q('DELETE FROM history WHERE id = $1', [String(id)]);
        await recalculate(q, await readPlayers(q), new Set([...match.winners, ...match.losers]), currentSeason);
    });
}

/** Encerra a temporada `from`, guarda o pódio dela e abre a próxima. */
export function closeSeason(from) {
    return transaction(async (q) => {
        const { currentSeason } = await lockSettings(q);
        if (from !== currentSeason) throw new UserError('A temporada já foi encerrada. Atualize a página.');
        const podium = snapshotPodium(await readPlayers(q), await readHistory(q), currentSeason);
        const next = 'Season ' + (Number(currentSeason.split(' ')[1]) + 1);
        await q('UPDATE season_settings SET current_season = $1, podiums = podiums || $2::jsonb',
            [next, JSON.stringify({ [currentSeason]: podium })]);
    });
}

const isDate = (v) => v === '' || (typeof v === 'string' && /^\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/.test(v));

export function saveCalendar({ season, start, end }) {
    if (typeof season !== 'string' || !/^Season [1-9]\d*$/.test(season) || !isDate(start) || !isDate(end)) {
        throw new UserError('Datas inválidas.', 400);
    }
    return transaction(async (q) => {
        await lockSettings(q);
        const invalid = dateError(season, start, end, await readCalendar(q));
        if (invalid) throw new UserError(invalid);
        await q(`INSERT INTO season_calendar VALUES ($1, $2, $3)
                 ON CONFLICT (season) DO UPDATE SET start_date = $2, end_date = $3`, [season, start, end]);
    });
}
