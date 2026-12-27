-- Esquema do ranking no Postgres (Neon). Pode ser executado mais de uma vez.
-- Aplicar com: npm run db:setup

-- Quem pode entrar no site. username é o nick em minúsculas.
CREATE TABLE IF NOT EXISTS users (
    username      text PRIMARY KEY CHECK (username = lower(btrim(username)) AND username <> ''),
    password_hash text NOT NULL,
    failed_logins integer NOT NULL DEFAULT 0,
    locked_until  timestamptz,
    created_at    timestamptz NOT NULL DEFAULT now()
);

-- true enquanto a senha for a provisória; o site pede a troca.
ALTER TABLE users ADD COLUMN IF NOT EXISTS must_change boolean NOT NULL DEFAULT false;

-- Guarda só o hash do token; o token fica no cookie do navegador.
CREATE TABLE IF NOT EXISTS sessions (
    token_hash text PRIMARY KEY,
    username   text NOT NULL REFERENCES users ON DELETE CASCADE,
    expires_at timestamptz NOT NULL
);

CREATE TABLE IF NOT EXISTS players (
    id         text PRIMARY KEY DEFAULT gen_random_uuid()::text,
    name       text NOT NULL CHECK (btrim(name) <> ''),
    total      integer NOT NULL DEFAULT 0,
    vitorias   integer NOT NULL DEFAULT 0 CHECK (vitorias >= 0),
    derrotas   integer NOT NULL DEFAULT 0 CHECK (derrotas >= 0),
    rating     integer NOT NULL DEFAULT 1000 CHECK (rating >= 0),
    streak     text[] NOT NULL DEFAULT '{}',
    discord_id text UNIQUE,
    CHECK (total = vitorias + derrotas)
);
CREATE UNIQUE INDEX IF NOT EXISTS players_name_key ON players (lower(btrim(name)));

CREATE TABLE IF NOT EXISTS history (
    id              text PRIMARY KEY DEFAULT gen_random_uuid()::text,
    date            text NOT NULL,
    timestamp       bigint NOT NULL,
    winners         text[] NOT NULL CHECK (cardinality(winners) > 0),
    losers          text[] NOT NULL CHECK (cardinality(losers) > 0),
    pontos_ganhos   integer NOT NULL,
    pontos_perdidos integer NOT NULL,
    season          text NOT NULL,
    created_by      text NOT NULL,
    bot_match_id    integer UNIQUE,
    changes         jsonb NOT NULL DEFAULT '{}',
    CHECK (NOT winners && losers)
);
CREATE INDEX IF NOT EXISTS history_timestamp_idx ON history (timestamp DESC);

-- Uma linha só. Também serve de trava: toda gravação no ranking a bloqueia primeiro.
CREATE TABLE IF NOT EXISTS season_settings (
    id             boolean PRIMARY KEY DEFAULT true CHECK (id),
    current_season text NOT NULL DEFAULT 'Season 1' CHECK (current_season ~ '^Season [1-9][0-9]*$'),
    podiums        jsonb NOT NULL DEFAULT '{}'
);
INSERT INTO season_settings DEFAULT VALUES ON CONFLICT DO NOTHING;

CREATE TABLE IF NOT EXISTS season_calendar (
    season     text PRIMARY KEY CHECK (season ~ '^Season [1-9][0-9]*$'),
    start_date text NOT NULL DEFAULT '',
    end_date   text NOT NULL DEFAULT ''
);

-- Bot do Discord
CREATE TABLE IF NOT EXISTS bot_matches (
    id   integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    data jsonb NOT NULL
);
CREATE TABLE IF NOT EXISTS bot_guilds (
    guild_id           text PRIMARY KEY,
    draft_channel_id   text,
    ranking_channel_id text,
    ranking_message_id text
);
CREATE TABLE IF NOT EXISTS bot_lobbies (
    guild_id text PRIMARY KEY,
    data     jsonb NOT NULL
);
