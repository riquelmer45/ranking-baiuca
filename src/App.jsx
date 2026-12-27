import { useContext } from 'react';
import { BrowserRouter as Router, Routes, Route, Navigate, useLocation } from 'react-router-dom';
import { AppProvider } from './context/AppContext';
import { AppContext } from './context/AppState';
import Navbar from './components/Navbar';
import Login from './pages/Login';
import Ranking from './pages/Ranking';
import MatchMakerPage from './pages/MatchMakerPage';
import History from './pages/History';
import HallOfFame from './pages/HallOfFame';
import NewPlayer from './pages/NewPlayer';
import ChangePassword from './pages/ChangePassword';
import PlayerProfile from './pages/PlayerProfile';
import ComparePlayers from './pages/ComparePlayers';
import './App.css';

// Componente para proteger as rotas
const PrivateRoute = ({ children }) => {
    const { user } = useContext(AppContext);
    const { pathname } = useLocation();
    if (!user) return <Navigate to="/login" />;
    // Com a senha provisória, a primeira coisa a fazer é escolher a própria.
    if (user.mustChange && pathname !== '/senha') return <Navigate to="/senha" />;
    return children;
};

function AppContent() {
    const { region } = useContext(AppContext);
    return (
        <Router>
            <div className={`app-container region-${region}`}>
                <Navbar />
                <div className="container">
                    <Routes>
                        <Route path="/hall-da-fama" element={<PrivateRoute><HallOfFame /></PrivateRoute>} />
                        <Route path="/login" element={<Login />} />
                        <Route path="/senha" element={<PrivateRoute><ChangePassword /></PrivateRoute>} />
                        <Route path="/" element={
                            <PrivateRoute>
                                <Ranking />
                            </PrivateRoute>
                        } />
                        <Route path="/matchmaker" element={
                            <PrivateRoute>
                                <MatchMakerPage />
                            </PrivateRoute>
                        } />
                        <Route path="/history" element={
                            <PrivateRoute>
                                <History />
                            </PrivateRoute>
                        } />
                        <Route path="/new-player" element={
                            <PrivateRoute>
                                <NewPlayer />
                            </PrivateRoute>
                        } />
                        <Route path="/compare" element={
                            <PrivateRoute>
                                <ComparePlayers />
                            </PrivateRoute>
                        } />
                        <Route path="/player/:name" element={
                            <PrivateRoute>
                                <PlayerProfile />
                            </PrivateRoute>
                        } />
                    </Routes>
                </div>
            </div>
        </Router>
    );
}

function App() {
    return (
        <AppProvider>
            <AppContent />
        </AppProvider>
    );
}

export default App;
