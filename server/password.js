import { randomBytes, randomInt, scrypt, timingSafeEqual } from 'node:crypto';
import { promisify } from 'node:util';

const scryptAsync = promisify(scrypt);
export const MIN_PASSWORD = 8;

/** O login é o nick, sem diferenciar maiúsculas nem espaços nas pontas. */
export const normalizeUsername = (value) => String(value ?? '').normalize('NFC').trim().toLowerCase();

export async function hashPassword(password) {
    const salt = randomBytes(16);
    return salt.toString('hex') + ':' + (await scryptAsync(password, salt, 64)).toString('hex');
}

export async function checkPassword(password, stored) {
    const [salt, hash] = stored.split(':');
    return timingSafeEqual(await scryptAsync(password, Buffer.from(salt, 'hex'), 64), Buffer.from(hash, 'hex'));
}

/** Senha provisória fácil de ditar: sem letras e números que se confundem. */
export function temporaryPassword() {
    const alphabet = 'abcdefghjkmnpqrstuvwxyz23456789';
    return Array.from({ length: 10 }, () => alphabet[randomInt(alphabet.length)]).join('');
}
