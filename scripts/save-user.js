// Cria um login ou redefine a senha de quem esqueceu, com uma senha provisória:
//   npm run user:save -- nick
// O site pede uma senha nova no primeiro acesso.
import { closePool, query } from '../server/db.js';
import { hashPassword, normalizeUsername, temporaryPassword } from '../server/password.js';

const name = normalizeUsername(process.argv.slice(2).join(' '));
if (!name) {
    console.error('Informe o nick: npm run user:save -- nick');
    process.exit(1);
}
const password = temporaryPassword();
const [row] = await query(
    `INSERT INTO users (username, password_hash, must_change) VALUES ($1, $2, true)
     ON CONFLICT (username) DO UPDATE SET password_hash = $2, must_change = true, failed_logins = 0, locked_until = NULL
     RETURNING (xmax = 0) AS created`, [name, await hashPassword(password)]);
await query('DELETE FROM sessions WHERE username = $1', [name]); // derruba logins antigos
console.log(row.created ? 'Login criado.' : 'Senha redefinida.');
console.log('Nick: ' + name + '\nSenha provisória: ' + password);
await closePool();
