import { query, transaction } from '../db.js';
import { brDate, insertMatch, lockSettings, readHistory, readPlayers, saveTotals } from '../store.js';
import { toSeasonPlayers } from './data.js';
import { balancedDraft, randomDraft } from './draft.js';
import { ACTIVE_RULE, average, ruleById, winChance } from './scoring.js';

/** Nome gravado em `history.createdBy` (o site grava o login de quem registrou). */
export const HISTORY_AUTHOR = 'bot-discord';

export const majority = (playerCount) => Math.floor(playerCount / 2) + 1;

export function countVotes(match) {
    const votes = { red: 0, blue: 0, cancel: 0 };
    for (const v of Object.values(match.votes || {})) votes[v]++;
    return votes;
}

const isRealDiscordId = (id) => id && !id.startsWith('unlinked_');

/**
 * Sorteia os times com o PDL da temporada, grava a partida e devolve ela.
 * entries: [{ player: jogadorDaTemporada, discordId }]
 */
export async function createMatch(guildId, mode, season, entries, createdBy) {
    const pool = entries.map((e) => ({ id: e.player.id, mmr: e.player.rating, entry: e }));
    const { red, blue } = mode === 'balanced' ? balancedDraft(pool) : randomDraft(pool);
    const redChance = winChance(average(red.map((p) => p.mmr)), average(blue.map((p) => p.mmr)));

    const toPlayer = (p, team) => ({
        playerId: p.id,
        name: p.entry.player.name,
        discordId: p.entry.discordId,
        team,
        ratingBefore: p.mmr,
        change: null,
    });

    const participantIds = entries.map(e => e.discordId).filter(isRealDiscordId);
    const voters = new Set([...participantIds, createdBy].filter(isRealDiscordId));
    const preview = voters.size < majority(entries.length);
    const match = {
        id: null,
        guildId,
        mode,
        season,
        rule: ACTIVE_RULE.id,
        teamRedChance: redChance,
        status: preview ? 'preview' : 'pending',
        winner: null,
        points: null,
        players: [...red.map((p) => toPlayer(p, 'red')), ...blue.map((p) => toPlayer(p, 'blue'))],
        // Só IDs reais do Discord (jogadores sem vínculo não votam).
        participantIds,
        votes: {},
        channelId: null,
        messageId: null,
        createdBy,
        createdAt: Date.now(),
        finishedAt: null,
    };
    if (!preview) {
        const [row] = await query('INSERT INTO bot_matches (data) VALUES ($1) RETURNING id', [JSON.stringify(match)]);
        match.id = row.id;
    }
    return match;
}

// A partida fica em bot_matches.data; o número dela (#1, #2, ...) é a coluna id.
const updateMatch = (q, id, fields) =>
    q('UPDATE bot_matches SET data = data || $2::jsonb WHERE id = $1', [id, JSON.stringify(fields)]);

/** Lê a partida e a trava até o fim da transação, para dois votos não se atropelarem. */
async function lockMatch(q, id) {
    const [row] = await q('SELECT id, data FROM bot_matches WHERE id = $1 FOR UPDATE', [id]);
    return row ? { ...row.data, id: row.id } : null;
}

export async function setMatchMessage(matchId, channelId, messageId) {
    await updateMatch(query, matchId, { channelId, messageId });
}

export async function getMatch(matchId) {
    const [row] = await query('SELECT id, data FROM bot_matches WHERE id = $1', [matchId]);
    return row ? { ...row.data, id: row.id } : null;
}

/** Última partida pendente do servidor (opcionalmente, uma em que o usuário joga). */
export async function findLatestPendingMatch(guildId, discordId) {
    const [row] = await query(
        `SELECT id FROM bot_matches
         WHERE data->>'status' = 'pending' AND data->>'guildId' = $1
           AND ($2::text IS NULL OR data->'participantIds' ? $2)
         ORDER BY id DESC LIMIT 1`, [guildId, discordId ?? null]);
    return row?.id ?? null;
}

/**
 * Aplica o resultado do mesmo jeito que o site (handleMatchResult): vencedores
 * +P, perdedores −P (piso 0), total/vitórias/derrotas/streak e uma entrada em
 * `history` com a variação real de cada jogador (usada para desfazer).
 * Chamada dentro da transação, depois de todas as leituras.
 */
async function applyResult(q, match, winner, seasonPlayers) {
    const rule = ruleById(match.rule);
    const winnerChance = winner === 'red' ? match.teamRedChance : 1 - match.teamRedChance;
    const P = rule.points(winnerChance);
    const now = new Date();
    const winners = [];
    const losers = [];
    const changes = {};

    const players = [];
    for (const mp of match.players) {
        const sp = seasonPlayers.get(mp.playerId);
        const won = mp.team === winner;
        const streak = [...sp.streak, won ? 'W' : 'L'].slice(-5);
        let change;
        if (won) {
            change = P;
            winners.push(sp.name);
            await saveTotals(q, { id: sp.id, total: sp.total + 1, vitorias: sp.vitorias + 1, derrotas: sp.derrotas, rating: sp.rating + P, streak });
        } else {
            const newRating = Math.max(0, sp.rating - P);
            change = newRating - sp.rating;
            losers.push(sp.name);
            await saveTotals(q, { id: sp.id, total: sp.total + 1, vitorias: sp.vitorias, derrotas: sp.derrotas + 1, rating: newRating, streak });
        }
        changes[sp.name] = change;
        players.push({ ...mp, name: sp.name, change });
    }

    await insertMatch(q, {
        date: brDate(now),
        timestamp: now.getTime(),
        winners,
        losers,
        pontosGanhos: P,
        pontosPerdidos: P,
        season: match.season,
        createdBy: HISTORY_AUTHOR,
        botMatchId: match.id,
        changes,
    });

    await updateMatch(q, match.id, {
        status: 'finished',
        winner,
        points: P,
        players,
        votes: match.votes,
        season: match.season,
        finishedAt: now.getTime(),
    });
}

/**
 * Registra (ou troca) o voto. Se algum lado atingir a maioria, fecha a partida
 * na mesma transação.
 */
export async function castVote(matchId, discordId, vote) {
    return transaction(async (q) => {
        const match = await lockMatch(q, matchId);
        if (!match) return { kind: 'not_found' };
        // Partida fechada não aceita votos. Sem isso, numa 5v5 (maioria 6) os votos
        // 7 a 10 também atingiam a maioria e aplicavam o resultado de novo.
        if (match.status !== 'pending') return { kind: 'closed', status: match.status };
        if (!match.participantIds.includes(discordId) && match.createdBy !== discordId) {
            return { kind: 'not_player' };
        }

        const updated = { ...match, votes: { ...match.votes, [discordId]: vote } };
        const counts = countVotes(updated);
        const needed = majority(match.players.length);
        const winner = counts.red >= needed ? 'red' : counts.blue >= needed ? 'blue' : null;

        if (winner) {
            const { currentSeason } = await lockSettings(q);
            if (match.season && match.season !== currentSeason) return { kind: 'old_season' };
            const ids = new Set(match.players.map((p) => p.playerId));
            const players = (await readPlayers(q)).filter((p) => ids.has(p.id));
            if (players.length !== match.players.length ||
                new Set(players.map(p => p.name)).size !== players.length) {
                return { kind: 'invalid_roster' };
            }
            const history = await readHistory(q);
            const season = toSeasonPlayers(players, history, currentSeason);

            await applyResult(q, { ...updated, season: currentSeason }, winner, new Map(season.map((p) => [p.id, p])));
            return { kind: 'recorded', closedAs: 'finished' };
        }

        if (counts.cancel >= needed) {
            await updateMatch(q, matchId, { votes: updated.votes, status: 'cancelled', finishedAt: Date.now() });
            return { kind: 'recorded', closedAs: 'cancelled' };
        }

        await updateMatch(q, matchId, { votes: updated.votes });
        return { kind: 'recorded', closedAs: 'pending' };
    });
}

/** Cancelamento direto (administradores). Não altera PDL. */
export async function forceCancel(matchId) {
    return transaction(async (q) => {
        const match = await lockMatch(q, matchId);
        if (match?.status !== 'pending') return false;
        await updateMatch(q, matchId, { status: 'cancelled', finishedAt: Date.now() });
        return true;
    });
}

/** Mensagem privada para cada resultado de voto. */
export function describeOutcome(outcome, vote) {
    switch (outcome.kind) {
        case 'invalid_roster':
            return 'Há jogadores ausentes ou duplicados. Cancele e refaça o sorteio. Nenhum ponto foi aplicado.';
        case 'old_season':
            return 'Partida de outra temporada. Cancele e crie uma nova partida.';
        case 'not_found':
            return 'Partida não encontrada.';
        case 'closed':
            return outcome.status === 'cancelled' ? 'Essa partida já foi cancelada.' : 'Essa partida já foi finalizada.';
        case 'not_player':
            return 'Só os jogadores desta partida podem votar.';
        default:
            if (outcome.closedAs === 'finished') return 'Voto registrado. Partida finalizada e enviada ao ranking!';
            if (outcome.closedAs === 'cancelled') return 'Voto registrado. Partida cancelada.';
            return vote === 'cancel'
                ? 'Voto para cancelar registrado.'
                : `Voto registrado: **${vote === 'red' ? 'Vermelho' : 'Azul'}** venceu.`;
    }
}
