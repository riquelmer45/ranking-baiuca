// Configura a aplicação do Discord usando só o DISCORD_TOKEN do .env:
//   npm run discord:setup                                  comandos + link de convite
//   npm run discord:setup -- https://seu-site.vercel.app   também liga o bot ao site
// Rode de novo sempre que mudar algum comando em server/discord/commands.js.
import { commands } from '../server/discord/commands.js';
import { discord } from '../server/discord/api.js';
import { env } from '../server/discord/env.js';

// Ver canal, enviar mensagens, inserir links e ler o histórico.
const PERMISSIONS = (1n << 10n) | (1n << 11n) | (1n << 14n) | (1n << 16n);

async function setup(site) {
    const endpoint = site && new URL('/api/discord', site).href;
    const app = await discord('GET', '/applications/@me').catch((err) => {
        throw err.status === 401 ? new Error('O Discord recusou o DISCORD_TOKEN. Gere outro em Bot > Reset Token e atualize o .env.') : err;
    });
    console.log(`Aplicação: ${app.name}`);

    await discord('PUT', `/applications/${app.id}/${env.guildId ? `guilds/${env.guildId}/` : ''}commands`,
        commands.map((c) => c.definition));
    console.log(`${commands.length} comandos registrados${env.guildId ? ' no servidor ' + env.guildId : ''}.`);

    console.log(`\nVariáveis para criar na Vercel:\n  DISCORD_PUBLIC_KEY = ${app.verify_key}\n  DISCORD_TOKEN = (o mesmo do seu .env)`);
    console.log(`\nLink para colocar o bot no servidor:\n  https://discord.com/oauth2/authorize?client_id=${app.id}&scope=bot+applications.commands&permissions=${PERMISSIONS}`);

    if (!endpoint) {
        console.log('\nFalta ligar o bot ao site. Depois do deploy: npm run discord:setup -- https://seu-site.vercel.app');
        return;
    }
    // O Discord chama o endereço na hora e só aceita se a assinatura for conferida.
    await discord('PATCH', '/applications/@me', { interactions_endpoint_url: endpoint }).catch((err) => {
        throw err.status === 400
            ? new Error(`O Discord não aceitou ${endpoint}. Confira se o site está no ar, se as duas variáveis estão na Vercel e se houve um Redeploy depois de criá-las.\n${err.message}`)
            : err;
    });
    console.log(`\nBot ligado a ${endpoint}. Teste com /lobby no Discord.`);
}

try {
    await setup(process.argv[2]);
} catch (err) {
    console.error('\n' + err.message);
    process.exitCode = 1;
}
