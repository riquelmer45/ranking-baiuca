import { useContext, useState } from 'react';
import { AppContext } from '../context/AppState';

const empty = { current: '', next: '', confirm: '' };

function ChangePassword() {
    const { user, changePassword } = useContext(AppContext);
    const [form, setForm] = useState(empty);
    const [saving, setSaving] = useState(false);
    const [error, setError] = useState('');
    const [success, setSuccess] = useState(false);

    const handleSubmit = async (e) => {
        e.preventDefault();
        if (saving) return;
        setSuccess(false);
        if (form.next !== form.confirm) return setError('A confirmação não é igual à nova senha.');
        setSaving(true);
        setError('');
        try {
            await changePassword(form.current, form.next);
            setForm(empty);
            setSuccess(true);
        } catch (err) {
            setError(err.code ? 'Não foi possível mudar a senha. Tente novamente.' : err.message);
        } finally {
            setSaving(false);
        }
    };

    const field = (key, label, autoComplete, minLength) => (
        <div className="input-group">
            <label htmlFor={'password-' + key}>{label}</label>
            <input id={'password-' + key} type="password" autoComplete={autoComplete} minLength={minLength}
                value={form[key]} disabled={saving} required
                onChange={(e) => { setForm({ ...form, [key]: e.target.value }); setError(''); setSuccess(false); }}/>
        </div>
    );

    return (
        <div className="fade-in">
            <div className="history-header">
                <div>
                    <h1>🔑 Mudar senha</h1>
                    <p className="subtitle" style={{ textAlign: 'left', margin: 0 }}>
                        {user.mustChange ? 'Sua senha é provisória. Escolha uma só sua para continuar.' : 'Seu nick de login é ' + user.username + '.'}
                    </p>
                </div>
            </div>
            <div className="glass-panel" style={{ padding: '2rem', maxWidth: '500px', margin: '0 auto' }}>
                <form onSubmit={handleSubmit} className="login-form" style={{ marginTop: 0 }}>
                    {error && <p role="alert" className="error-msg">{error}</p>}
                    {success && <div role="status" style={{ background: 'var(--win-bg)', color: 'var(--win-color)', padding: '0.8rem', borderRadius: '6px', textAlign: 'center', fontWeight: '600' }}>Senha alterada!</div>}
                    {/* Ajuda o gerenciador de senhas a saber de quem é a senha. */}
                    <input type="text" name="username" autoComplete="username" value={user.username} readOnly hidden/>
                    {field('current', 'Senha atual', 'current-password')}
                    {field('next', 'Nova senha (mínimo 8 caracteres)', 'new-password', 8)}
                    {field('confirm', 'Repita a nova senha', 'new-password', 8)}
                    <button disabled={saving} type="submit" className="btn sortear-btn" style={{ margin: '1rem 0 0', justifyContent: 'center' }}>
                        {saving ? 'Salvando…' : 'Salvar nova senha'}
                    </button>
                </form>
            </div>
        </div>
    );
}

export default ChangePassword;
