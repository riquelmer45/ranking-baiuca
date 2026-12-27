import { useCallback, useEffect, useRef, useState } from 'react';
import { AppContext } from './AppState';
import { api } from '../utils/api';

// O Postgres não avisa o navegador das mudanças: consulta de tempos em tempos,
// só com a aba visível, para o banco poder dormir quando ninguém está usando.
const REFRESH_MS = 30_000;

export const AppProvider = ({ children }) => {
    const [state, setState] = useState(null); // resposta de /api/state; null = sem login
    const [loading, setLoading] = useState(true);
    const [failed, setFailed] = useState(false);
    const [archive, setArchive] = useState(null);
    const [region, setRegion] = useState(localStorage.getItem('runeterra_region') || 'default');
    const latest = useRef(0);
    const shown = useRef('null');

    const show = useCallback((next) => {
        // Sem mudança, mantém os mesmos objetos para não redesenhar nem perder um sorteio em andamento.
        const text = JSON.stringify(next);
        if (text !== shown.current) {
            shown.current = text;
            setState(next);
        }
        setFailed(false);
        setLoading(false);
    }, []);

    const refresh = useCallback(async () => {
        const turn = ++latest.current;
        try {
            const next = await api('GET', 'state');
            if (turn === latest.current) show(next);
        } catch (error) {
            if (turn !== latest.current) return; // já há uma consulta mais nova
            if (error.status === 401) return show(null);
            console.error('Erro ao carregar dados do ranking', error);
            setFailed(true);
            setLoading(false);
        }
    }, [show]);

    const user = state?.user ?? null;
    const signedIn = Boolean(user);
    useEffect(() => {
        // Busca inicial: o estado só muda quando a resposta chega.
        // eslint-disable-next-line react-hooks/set-state-in-effect
        refresh();
    }, [refresh]);
    useEffect(() => {
        if (!signedIn) return;
        const tick = () => { if (!document.hidden) refresh(); };
        const timer = setInterval(tick, REFRESH_MS);
        document.addEventListener('visibilitychange', tick);
        return () => {
            clearInterval(timer);
            document.removeEventListener('visibilitychange', tick);
        };
    }, [signedIn, refresh]);

    /** Grava e recarrega, inclusive quando o servidor recusa por dados desatualizados. */
    const write = async (...request) => {
        try {
            return await api(...request);
        } finally {
            await refresh();
        }
    };

    const login = async (username, password) => {
        await api('POST', 'session', { username, password });
        await refresh();
    };

    const logout = async () => {
        await api('DELETE', 'session');
        latest.current++; // descarta consultas em andamento
        setArchive(null);
        show(null);
    };

    const currentSeason = state?.currentSeason ?? null;
    const pick = team => team.map(p => ({ id: p.id, rating: p.rating }));

    const changeRegion = (newRegion) => {
        setRegion(newRegion);
        localStorage.setItem('runeterra_region', newRegion);
    };

    return (
        <AppContext.Provider value={{
            user,
            loading,
            login,
            logout,
            players: state?.players ?? [],
            history: state?.history ?? [],
            calendar: state?.calendar ?? {},
            podiums: state?.podiums ?? {},
            currentSeason,
            selectedSeason: archive || currentSeason,
            selectSeason: season => setArchive(season === currentSeason ? null : season),
            changePassword: (current, next) => write('PUT', 'session', { current, next }),
            addPlayer: name => write('POST', 'players', { name }),
            handleMatchResult: async (winners, losers, rematch) => (await write('POST', 'matches', {
                winners: pick(winners), losers: pick(losers), season: currentSeason, rematch,
            })).points,
            deleteMatch: match => write('DELETE', 'matches', { id: match.id }),
            changeSeason: async () => {
                await write('POST', 'season', { from: currentSeason });
                setArchive(null);
            },
            saveCalendar: (season, start, end) => write('PUT', 'season', { season, start, end }),
            changeRegion,
            region
        }}>
            {failed && <p role="alert">Não foi possível carregar o ranking. {state ? 'Os dados podem estar desatualizados.' : 'Recarregue a página para tentar novamente.'}</p>}
            {!loading && (state || !failed) && children}
        </AppContext.Provider>
    );
};
