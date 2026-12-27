// Cria as tabelas no banco de DATABASE_URL. Pode rodar de novo sem perder dados.
import { readFileSync } from 'node:fs';
import { closePool, query } from '../server/db.js';

await query(readFileSync(new URL('../db/schema.sql', import.meta.url), 'utf8'));
const tables = await query("SELECT tablename FROM pg_tables WHERE schemaname = 'public' ORDER BY 1");
console.log('Banco pronto. Tabelas:', tables.map((t) => t.tablename).join(', '));
await closePool();
