import { editMessage, sendMessage } from './api.js';
import { query } from '../db.js';
import { loadState, OFFICIAL_MIN_GAMES, sortRanking } from './data.js';

const MEDALS = ['🥇', '🥈', '🥉'];
const MAX_ROWS_PER_SECTION = 25;

export const winRateLabel = (p) => (p.total === 0 ? '—' : `${String(p.winrate).replace('.', ',')}%`);
const streakLabel = (streak) => streak.map((r) => (r === 'W' ? '🟩' : '🟥')).join('');

function line(p, index, withMedals) {
    const pos = withMedals && MEDALS[index] ? MEDALS[index] : `\`${String(index + 1).padStart(2, ' ')}.\``;
    const streak = p.streak.length ? ` ${streakLabel(p.streak)}` : '';
    return (
        `${pos} **${p.name}** ${p.elo.icon} ${p.elo.name} — **${p.pontos}** PDL · ` +
        `${p.vitorias}V ${p.derrotas}D · ${winRateLabel(p)}${streak}`
    );
}

function section(list, withMedals) {
    if (list.length === 0) return '_Ninguém ainda._';
    const lines = list.slice(0, MAX_ROWS_PER_SECTION).map((p, i) => line(p, i, withMedals));
    if (list.length > MAX_ROWS_PER_SECTION) lines.push(`… e mais ${list.length - MAX_ROWS_PER_SECTION}`);
    return lines.join('\n');
}

/** Mesmo ranking do site: oficial (10+ jogos) e provisório, por PDL e depois winrate. */
export function buildRankingEmbed(state) {
    const ranked = sortRanking(state.seasonPlayers());
    const official = ranked.filter((p) => p.total >= OFFICIAL_MIN_GAMES);
    const provisional = ranked.filter((p) => p.total < OFFICIAL_MIN_GAMES);
    const description = [
        '## 🏆 Ranking Oficial',
        section(official, true),
        '',
        `## 🌱 Provisórios (menos de ${OFFICIAL_MIN_GAMES} jogos)`,
        section(provisional, false),
    ].join('\n');

    return {
        title: `Ranking da Baiuca · ${state.currentSeason.replace('Season', 'Temporada')}`,
        color: 0xc89b3c,
        description: description.slice(0, 4096),
        footer: { text: 'Atualizado a cada partida (bot ou site)' },
        timestamp: new Date().toISOString(),
    };
}

const SETTINGS = `SELECT guild_id AS "guildId", draft_channel_id AS "draftChannelId",
    ranking_channel_id AS "rankingChannelId", ranking_message_id AS "rankingMessageId" FROM bot_guilds`;

export async function getSettings(guildId) {
    return (await query(SETTINGS + ' WHERE guild_id = $1', [guildId]))[0] ?? null;
}

export async function saveSettings(guildId, { draftChannelId, rankingChannelId, rankingMessageId }) {
    await query(
        `INSERT INTO bot_guilds VALUES ($1, $2, $3, $4) ON CONFLICT (guild_id) DO UPDATE
         SET draft_channel_id = $2, ranking_channel_id = $3, ranking_message_id = $4`,
        [guildId, draftChannelId, rankingChannelId, rankingMessageId]);
}

/**
 * Edita a mensagem fixa do ranking do servidor. Se ela tiver sido apagada (ou
 * nunca criada), envia uma nova e salva o ID.
 */
export async function updateRanking(guildId, settings, state) {
    settings = settings ?? (await getSettings(guildId));
    if (!settings?.rankingChannelId) return;
    state = state ?? (await loadState());
    const body = { embeds: [buildRankingEmbed(state)], allowed_mentions: { parse: [] } };

    if (settings.rankingMessageId) {
        try {
            await editMessage(settings.rankingChannelId, settings.rankingMessageId, body);
            return;
        } catch (err) {
            if (err.status !== 404) throw err; // mensagem apagada: cria outra abaixo
        }
    }
    const sent = await sendMessage(settings.rankingChannelId, body);
    await query('UPDATE bot_guilds SET ranking_message_id = $2 WHERE guild_id = $1', [guildId, sent.id]);
}

/** Atualiza o ranking de todos os servidores configurados. */
export async function updateAllRankings() {
    const guilds = await query(SETTINGS + ' WHERE ranking_channel_id IS NOT NULL');
    if (!guilds.length) return;
    const state = await loadState();
    await Promise.all(guilds.map(async (settings) => {
        try {
            await updateRanking(settings.guildId, settings, state);
        } catch (err) {
            console.error(`Falha ao atualizar o ranking do servidor ${settings.guildId}:`, err.message);
        }
    }));
}
