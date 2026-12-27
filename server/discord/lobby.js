import { editMessage, hasPerm, PERMS } from './api.js';
import { query, transaction } from '../db.js';
import { loadState } from './data.js';
import { UserError } from '../store.js';
import { createMatch } from './match.js';
import { BUTTON, publishMatch } from './matchMessage.js';

/** Mesmos limites do site: de 3×3 a 5×5, com no máximo um jogador de fora. */
export const MIN_PLAYERS = 6;
export const MAX_PLAYERS = 11;
export const isValidCount = (n) => n >= MIN_PLAYERS && n <= MAX_PLAYERS;

/** Fila esquecida: depois disso, /lobby começa uma nova em vez de reabrir. */
const STALE_MS = 12 * 60 * 60_000;

// Na Vercel não existe memória entre requisições: o lobby de cada servidor fica
// em bot_lobbies.data = { messageId, channelId, hostId, openedAt,
// entries: [{ playerId, discordId }] }. messageId é null enquanto o painel não foi publicado.
async function saveLobby(q, guildId, lobby) {
    await q('UPDATE bot_lobbies SET data = $2 WHERE guild_id = $1', [guildId, JSON.stringify(lobby)]);
}

/** Junta os dados da temporada a cada entrada do lobby. */
function withPlayers(lobby, state) {
    const byId = new Map(state.seasonPlayers().map((p) => [p.id, p]));
    return lobby.entries
        .map((e) => ({ player: byId.get(e.playerId), discordId: e.discordId }))
        .filter((e) => e.player);
}

export function buildLobbyMessage(lobby, state) {
    const entries = withPlayers(lobby, state);
    const count = entries.length;
    const ready = isValidCount(count);
    const size = Math.floor(count / 2);

    const lines = count
        ? entries.map((e, idx) => {
            const who = !e.discordId.startsWith('unlinked_') ? `<@${e.discordId}>` : `**${e.player.name}**`;
            return `**${idx + 1}.** ${e.player.elo.icon} ${who} (${e.player.name} · **${e.player.rating} PDL**)`;
        })
        : ['*Nenhum jogador na fila ainda.*'];

    const status = ready
        ? `✅ **Pronto para sortear!** ${size}×${size}` +
            (count % 2 ? ' · número ímpar: **1 jogador será sorteado para ficar de fora**.' : '.')
        : `⏳ Aguardando mais jogadores (mínimo ${MIN_PLAYERS}, faltam ${MIN_PLAYERS - count})...`;

    const button = (id, label, emoji, style, disabled = false) => ({
        type: 2, custom_id: `lobby:${id}`, label, emoji: { name: emoji }, style, disabled,
    });

    return {
        content: '',
        embeds: [{
            color: ready ? 0x2ecc71 : 0xc89b3c,
            title: '🎮 Lobby de Esquentação',
            description:
                `Fila aberta por <@${lobby.hostId}> para a partida da **${state.currentSeason}**.\n\n` +
                `**Jogadores na Fila (${count}/${MAX_PLAYERS}):**\n${lines.join('\n')}\n\n${status}`,
            footer: { text: 'Clique em "Entrar" ou use o menu abaixo para selecionar jogadores do servidor.' },
        }],
        components: [
            {
                type: 1,
                components: [
                    button('join', 'Entrar', '🟢', BUTTON.Success),
                    button('leave', 'Sair', '🔴', BUTTON.Secondary),
                    button('balanced', 'Equilibrar Times', '⚖️', BUTTON.Primary, !ready),
                    button('random', 'Sorteio Puro', '🎲', BUTTON.Primary, !ready),
                    button('clear', 'Fechar Lobby', '🗑️', BUTTON.Danger),
                ],
            },
            {
                type: 1,
                components: [{
                    type: 5, // seletor de usuários
                    custom_id: 'lobby:select_users',
                    placeholder: 'Ou selecione membros do servidor para a fila...',
                    min_values: 1,
                    max_values: MAX_PLAYERS,
                }],
            },
        ],
        allowed_mentions: { parse: [] },
    };
}

const closedPanel = (content) => ({ content, embeds: [], components: [] });

/** /lobby: abre a fila ou, se já houver uma, traz o painel dela para cá. */
export async function openLobby(ctx) {
    const state = await loadState();
    const fresh = { messageId: null, channelId: ctx.channelId, hostId: ctx.userId, openedAt: Date.now(), entries: [] };
    const author = state.findByDiscordId(ctx.userId);
    if (author) fresh.entries.push({ playerId: author.id, discordId: ctx.userId });

    // Uma fila por servidor, mesmo com dois /lobby no mesmo instante. Reabrir é o que
    // salva a fila quando a mensagem dela foi apagada ou não chegou a ser publicada.
    const { lobby, old } = await transaction(async (q) => {
        const created = await q(
            'INSERT INTO bot_lobbies VALUES ($1, $2) ON CONFLICT DO NOTHING RETURNING guild_id', [ctx.guildId, JSON.stringify(fresh)]);
        if (created.length) return { lobby: fresh };
        const [row] = await q('SELECT data FROM bot_lobbies WHERE guild_id = $1 FOR UPDATE', [ctx.guildId]);
        // Sem linha: alguém fechou a fila entre os dois comandos. Uma nova tentativa resolve.
        if (!row) throw new UserError('A fila acabou de ser fechada. Use `/lobby` de novo.');
        const reopened = Date.now() - row.data.openedAt > STALE_MS
            ? fresh
            : { ...row.data, messageId: null, channelId: ctx.channelId };
        await saveLobby(q, ctx.guildId, reopened);
        return { lobby: reopened, old: row.data };
    });

    const message = await ctx.send(buildLobbyMessage(lobby, state));
    await query('UPDATE bot_lobbies SET data = data || $2::jsonb WHERE guild_id = $1',
        [ctx.guildId, JSON.stringify({ messageId: message.id })]);
    if (old?.messageId) {
        await editMessage(old.channelId, old.messageId, closedPanel(`A fila mudou de lugar: <#${ctx.channelId}>.`))
            .catch(() => {}); // o painel antigo pode ter sido apagado
    }
}

/**
 * Altera o lobby numa transação. `change(lobby, q)` devolve { error } ou o lobby novo
 * (ou null para apagá-lo). Recusa cliques em mensagens de lobbies já encerrados.
 */
async function mutateLobby(ctx, change) {
    return transaction(async (q) => {
        const [row] = await q('SELECT data FROM bot_lobbies WHERE guild_id = $1 FOR UPDATE', [ctx.guildId]);
        const lobby = row?.data;
        if (!lobby || lobby.messageId !== ctx.interaction.message?.id) {
            return { error: 'Este painel não vale mais. Use o painel mais recente ou abra a fila com `/lobby`.' };
        }
        const result = await change(lobby, q);
        if (result.error) return result;
        if (result.lobby === null) await q('DELETE FROM bot_lobbies WHERE guild_id = $1', [ctx.guildId]);
        else await saveLobby(q, ctx.guildId, result.lobby);
        return result;
    });
}

/**
 * Mostra a fila e confere depois se ela mudou nesse meio-tempo: com várias pessoas
 * clicando juntas, uma edição atrasada esconderia quem entrou por último.
 */
async function showLobby(ctx) {
    let shown;
    for (let i = 0; i < 5; i++) {
        const [row] = await query('SELECT data FROM bot_lobbies WHERE guild_id = $1', [ctx.guildId]);
        if (row?.data.messageId !== ctx.interaction.message.id) {
            // Fechada ou sorteada durante a edição: não deixa o painel velho com botões.
            if (shown) await ctx.send(closedPanel('Fila encerrada.'));
            return;
        }
        const now = JSON.stringify(row.data);
        if (now === shown) return;
        await ctx.send(buildLobbyMessage(row.data, await loadState()));
        shown = now;
    }
}

/** Botões do lobby (lobby:join, lobby:leave, lobby:clear, lobby:balanced, lobby:random). */
export async function handleLobbyButton(ctx, action) {
    const state = await loadState();

    if (action === 'clear') {
        const isAdmin = hasPerm(ctx.interaction, PERMS.ManageGuild);
        const res = await mutateLobby(ctx, (lobby) =>
            ctx.userId !== lobby.hostId && !isAdmin
                ? { error: 'Apenas quem abriu o lobby ou administradores podem fechar.' }
                : { lobby: null },
        );
        if (res.error) return ctx.fail(res.error);
        await ctx.send(closedPanel('🗑️ Lobby de esquentação encerrado.'));
        return;
    }

    if (action === 'join') {
        const player = state.findByDiscordId(ctx.userId);
        if (!player) {
            return ctx.fail('Você não está vinculado a um jogador do ranking.\nUse `/mevincular jogador:SeuNome` para se vincular!');
        }
        const res = await mutateLobby(ctx, (lobby) => {
            if (lobby.entries.some((e) => e.discordId === ctx.userId || e.playerId === player.id)) {
                return { error: 'Você já está no lobby!' };
            }
            if (lobby.entries.length >= MAX_PLAYERS) return { error: `O lobby já está lotado (${MAX_PLAYERS} jogadores)!` };
            return { lobby: { ...lobby, entries: [...lobby.entries, { playerId: player.id, discordId: ctx.userId }] } };
        });
        if (res.error) return ctx.fail(res.error);
        await showLobby(ctx);
        return;
    }

    if (action === 'leave') {
        const res = await mutateLobby(ctx, (lobby) => {
            if (!lobby.entries.some((e) => e.discordId === ctx.userId)) return { error: 'Você não está no lobby.' };
            return { lobby: { ...lobby, entries: lobby.entries.filter((e) => e.discordId !== ctx.userId) } };
        });
        if (res.error) return ctx.fail(res.error);
        await showLobby(ctx);
        return;
    }

    if (action === 'balanced' || action === 'random') {
        // O sorteio grava a partida na mesma transação que fecha a fila: dois cliques
        // criam uma partida só e, se o sorteio for recusado, a fila continua aberta.
        const res = await mutateLobby(ctx, async (lobby, q) => {
            const entries = withPlayers(lobby, state);
            if (entries.length !== lobby.entries.length ||
                new Set(entries.map(e => e.player.name)).size !== entries.length ||
                new Set(entries.map(e => e.discordId)).size !== entries.length ||
                entries.some(e => !e.discordId || e.discordId.startsWith('unlinked_'))) {
                return { error: 'Há jogadores ausentes ou repetidos. Confira o lobby antes de sortear.' };
            }
            if (!isValidCount(entries.length)) {
                return { error: `Para sortear são necessários de ${MIN_PLAYERS} a ${MAX_PLAYERS} jogadores (há ${entries.length}).` };
            }
            return { lobby: null, match: await createMatch(ctx.guildId, action, state.currentSeason, entries, ctx.userId, q) };
        });
        if (res.error) return ctx.fail(res.error);

        await publishMatch(res.match, (body) => ctx.followUp(body, { visible: true }));
        await ctx.send(closedPanel(`✅ Partida **#${res.match.id}** sorteada com sucesso! Veja abaixo:`));
    }
}

/** Menu de seleção de membros do lobby. */
export async function handleLobbyUserSelect(ctx) {
    const state = await loadState();
    const selected = ctx.interaction.data.values ?? [];
    const unlinked = [];
    const leftOver = [];

    const res = await mutateLobby(ctx, (lobby) => {
        const entries = [...lobby.entries];
        for (const id of selected) {
            if (entries.some((e) => e.discordId === id)) continue;
            const player = state.findByDiscordId(id);
            if (!player) unlinked.push(`<@${id}>`);
            else if (entries.some((e) => e.playerId === player.id)) continue;
            else if (entries.length >= MAX_PLAYERS) leftOver.push(`<@${id}>`);
            else entries.push({ playerId: player.id, discordId: id });
        }
        return { lobby: { ...lobby, entries } };
    });
    if (res.error) return ctx.fail(res.error);

    await showLobby(ctx);
    if (leftOver.length) await ctx.followUp(`A fila lotou (${MAX_PLAYERS} jogadores). Não entraram: ${leftOver.join(', ')}.`);
    if (unlinked.length) {
        await ctx.followUp(
            `Atenção: estes membros não têm jogador vinculado no ranking: ${unlinked.join(', ')}.\n` +
            'Eles podem usar `/mevincular`, ou um admin pode usar `/vincular`.',
        );
    }
}
