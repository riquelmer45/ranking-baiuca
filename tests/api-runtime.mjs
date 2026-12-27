// Executar com npm run test:api para simular a restrição de módulos da Vercel.
import test from 'node:test';
import assert from 'node:assert/strict';
import { generateKeyPairSync, sign } from 'node:crypto';

const { publicKey, privateKey } = generateKeyPairSync('ed25519');
process.env.DISCORD_PUBLIC_KEY = Buffer.from(publicKey.export({ format: 'jwk' }).x, 'base64url').toString('hex');
delete process.env.DATABASE_URL; // nenhum teste daqui chega ao banco
const request = (path, headers = {}) => new Request('https://localhost/api/' + path, {
    method: 'POST', body: '{}', headers,
});

test('Discord inicializa e recusa uma chamada sem assinatura', async () => {
    const { POST } = await import('../api/discord.js');
    const response = await POST(request('discord'));
    assert.equal(response.status, 401);
});

test('Discord responde PONG a um PING assinado localmente', async () => {
    const { POST } = await import('../api/discord.js');
    const timestamp = String(Math.floor(Date.now() / 1000));
    const body = JSON.stringify({ type: 1 });
    const signature = sign(null, Buffer.from(timestamp + body), privateKey);
    const response = await POST(new Request('https://localhost/api/discord', {
        method: 'POST', body, headers: {
            'x-signature-ed25519': signature.toString('hex'),
            'x-signature-timestamp': timestamp,
        },
    }));
    assert.equal(response.status, 200);
    assert.deepEqual(await response.json(), { type: 1 });
});

test('rotas do site inicializam e recusam chamadas sem login', async () => {
    for (const [path, method] of [['state','GET'], ['session','PUT'], ['players','POST'], ['matches','POST'], ['matches','DELETE'], ['season','POST'], ['season','PUT']]) {
        const route = await import('../api/' + path + '.js');
        const response = await route[method](new Request('https://localhost/api/' + path, { method }));
        assert.equal(response.status, 401, method + ' ' + path);
    }
});
