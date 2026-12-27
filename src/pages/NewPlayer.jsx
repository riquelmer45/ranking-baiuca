import { useState, useContext } from 'react';
import { useNavigate } from 'react-router-dom';
import { AppContext } from '../context/AppState';

function NewPlayer() {
    const [name, setName] = useState('');
    const [created, setCreated] = useState(null); // { name, password }
    const { addPlayer } = useContext(AppContext);
    const navigate = useNavigate();

    const [saving, setSaving] = useState(false);
    const [error, setError] = useState('');

    const handleSubmit = async (e) => {
        e.preventDefault();
        if (saving || !name.trim()) return;
        setSaving(true);
        setError('');
        setCreated(null);
        try {
            setCreated(await addPlayer(name.trim()));
            setName('');
        } catch (err) {
            setError(err.code ? 'Não foi possível cadastrar o jogador. Tente novamente.' : err.message);
        } finally {
            setSaving(false);
        }
    };

    return (
        <div className="fade-in">
            <div className="history-header">
                <div>
                    <h1>👤 Novo Jogador</h1>
                    <p className="subtitle" style={{ textAlign: 'left', margin: 0 }}>Cadastre um novo participante no sistema.</p>
                </div>
            </div>

            <div className="glass-panel" style={{ padding: '2rem', maxWidth: '500px', margin: '0 auto' }}>
                <form onSubmit={handleSubmit} className="login-form" style={{ marginTop: 0 }}>
                    {error && <p role="alert">{error}</p>}
                    {created && <div role="status" style={{ background: 'var(--win-bg)', color: 'var(--win-color)', padding: '0.8rem', borderRadius: '6px', textAlign: 'center', fontWeight: '600' }}>
                        Jogador cadastrado com sucesso!
                        {created.password ? <p style={{ margin: '0.6rem 0 0', fontWeight: 400 }}>
                            Login de <b>{created.name}</b><br/>
                            Senha provisória: <code style={{ fontSize: '1.15rem', userSelect: 'all' }}>{created.password}</code><br/>
                            <small>Anote e envie para a pessoa: esta senha não aparece de novo.</small>
                        </p> : <p style={{ margin: '0.6rem 0 0', fontWeight: 400 }}>Esse nick já tinha login. A senha continua a mesma.</p>}
                    </div>}
                    <div className="input-group">
                        <label>Nome do Jogador</label>
                        <input 
                            type="text" 
                            value={name} 
                            disabled={saving}
                            onChange={(e) => { setName(e.target.value); setError(''); setCreated(null); }}
                            placeholder="Digite o nome ou nick..."
                            required
                        />
                    </div>
                    <div style={{ display: 'flex', gap: '1rem', marginTop: '1rem' }}>
                        <button disabled={saving || !name.trim()} type="submit" className="btn sortear-btn" style={{ flex: 1, margin: 0, justifyContent: 'center' }}>Cadastrar</button>
                        <button type="button" className="btn cancel-btn" style={{ flex: 1 }} onClick={() => navigate('/matchmaker')}>Ir para Sorteio</button>
                    </div>
                </form>
            </div>
        </div>
    );
}

export default NewPlayer;
