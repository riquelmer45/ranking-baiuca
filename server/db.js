import pg from 'pg';
import { attachDatabasePool } from '@vercel/functions';

pg.types.setTypeParser(pg.types.builtins.INT8, Number); // timestamps em ms cabem em Number

let pool;
function getPool() {
    if (pool) return pool;
    const url = process.env.DATABASE_URL;
    if (!url) throw new Error('Variável de ambiente DATABASE_URL não definida (veja .env.example).');
    // verify-full: mesma verificação que o pg já faz com "require", sem o aviso no log.
    pool = new pg.Pool({ connectionString: url.replace('sslmode=require', 'sslmode=verify-full'), max: 5 });
    pool.on('error', (err) => console.error('Conexão ociosa com o banco caiu:', err.message));
    attachDatabasePool(pool);
    return pool;
}

const postgres = {
    async query(sql, params) {
        return (await getPool().query(sql, params)).rows;
    },
    async transaction(run) {
        const client = await getPool().connect();
        let broken;
        try {
            await client.query('BEGIN');
            const result = await run(async (sql, params) => (await client.query(sql, params)).rows);
            await client.query('COMMIT');
            return result;
        } catch (err) {
            await client.query('ROLLBACK').catch((e) => { broken = e; });
            throw err;
        } finally {
            client.release(broken);
        }
    },
};

let driver = postgres;
/** Troca o banco nos testes (PGlite, em memória). */
export function setDriver(value) { driver = value; }

/** Executa um comando e devolve as linhas. */
export const query = (sql, params) => driver.query(sql, params);
/** run(q) recebe um `query` que roda dentro da transação. */
export const transaction = (run) => driver.transaction(run);
export const closePool = () => pool?.end();
