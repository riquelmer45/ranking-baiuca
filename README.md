# 🏆 Ranking Baiuca

Site de ranking e sorteio de times da Baiuca, com bot do Discord, rodando na **Vercel** com banco **Postgres no Neon**.

Baseado em [Laseury/ranking-baiuca](https://github.com/Laseury/ranking-baiuca), que usa Firebase. Esta versão tem banco e logins próprios: nada do que acontece aqui aparece no site original.

## Funcionalidades

- **Ranking** por temporada, com ranking oficial (10+ jogos) e provisório, conquistas e Hall da Fama.
- **Organizar partida:** times equilibrados, aleatórios ou draft, e registro do resultado.
- **Histórico, perfis e comparação** entre jogadores.
- **Bot do Discord** (`/sortear`, `/equilibrar`, `/lobby`, `/vincular`...) no mesmo projeto da Vercel, sem servidor ligado.

## Estrutura

```text
api/             Funções da Vercel: session, state, players, matches, season (site) e discord (bot)
db/schema.sql    Tabelas do banco
server/          Banco (db.js), regras de gravação (store.js), login (auth.js) e bot (discord/)
scripts/         db-setup, save-user e register-commands
src/             Site em React
tests/           Testes, com um Postgres em memória
bot/             Submódulo da versão antiga do bot. Usa Firebase e NÃO conversa com este banco.
```

## Rodar no computador

Precisa do Node 24 e do Neon CLI (`npm i -g neonctl`, depois `neon auth`).

```bash
npm install
cp .env.example .env      # preencha a DATABASE_URL
npm run db:setup          # cria as tabelas; pode repetir sem perder dados
npm run user:save -- nick # cria um login e mostra a senha provisória
npm run dev
```

O `npm run dev` já atende as rotas `/api`. Testes: `npm test` e `npm run test:api`. Eles não usam o seu banco.

> O `npm run dev` grava no banco da `DATABASE_URL`. Para experimentar sem mexer no ranking, crie uma cópia com `neon branches create --name teste` e use o endereço dela.

## Logins

Cada pessoa entra com o **nick** e a senha. Ao cadastrar um jogador em *Novo Jogador*, o site cria o login e mostra uma senha provisória uma única vez. No primeiro acesso, a pessoa escolhe a própria senha, que pode trocar depois em *Mudar senha*.

Para criar o primeiro login, dar login a quem foi cadastrado pelo bot, ou redefinir uma senha esquecida:

```bash
npm run user:save -- nick
```

Trocar ou redefinir a senha encerra as outras sessões da pessoa. Todo login pode registrar e excluir partidas da temporada atual. Para remover um login:

```sql
DELETE FROM users WHERE username = 'nick em minúsculas';
```

## Publicar na Vercel

1. Importe o repositório em <https://vercel.com/new> (preset **Vite**).
2. Em *Environment Variables*, crie `DATABASE_URL` com o valor do seu `.env`.
3. Clique em **Deploy**.

As funções rodam por padrão em `iad1` (Washington), perto da região `us-east-1` do Neon.

## Bot do Discord

1. Na Vercel, crie `DISCORD_PUBLIC_KEY`, `DISCORD_TOKEN` e `DISCORD_CLIENT_ID` (veja o `.env.example`) e faça um **Redeploy**.
2. No [Discord Developer Portal](https://discord.com/developers/applications), em *General Information > Interactions Endpoint URL*, coloque `https://SEU-SITE.vercel.app/api/discord`.
3. Com as mesmas variáveis no `.env`, registre os comandos: `npm run discord:register`.

Cada aplicação do Discord aceita um endereço só. Use uma aplicação sua, separada da do site original.

## Atualização dos dados

O site consulta o banco a cada 30 segundos enquanto a aba está visível, e logo após cada gravação. Sem ninguém com o site aberto, o Neon suspende o banco sozinho, e o primeiro acesso depois disso pode demorar um pouco mais.
