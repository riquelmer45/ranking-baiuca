/**
 * Chama a API do site. Erros com `code` são falhas técnicas; sem `code`,
 * a mensagem veio do servidor e pode ser mostrada.
 */
export async function api(method, path, body) {
    let response;
    try {
        response = await fetch('/api/' + path, {
            method,
            headers: body ? { 'Content-Type': 'application/json' } : {},
            body: body && JSON.stringify(body),
        });
    } catch (cause) {
        throw Object.assign(new Error('Sem conexão com o servidor.', { cause }), { code: 'network' });
    }
    const data = await response.json().catch(() => null);
    if (response.ok && data) return data;
    const error = new Error(data?.error ?? 'Erro no servidor.');
    if (!data?.error) error.code = 'server';
    error.status = response.status;
    error.duplicate = data?.duplicate === true;
    throw error;
}
