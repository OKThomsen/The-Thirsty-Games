import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { BrowserRouter, Route, Routes } from 'react-router';
import { ApiError } from './api';
import { useSession } from './auth';
import { useLiveUpdates } from './live';
import { HomePage } from './pages/HomePage';
import { LoginPage } from './pages/LoginPage';
import { SignupPage } from './pages/SignupPage';
import { LivePage } from './pages/LivePage';
import { FrontPage } from './pages/FrontPage';
import { RecapPage } from './pages/RecapPage';
import { GmLayout } from './pages/gm/GmLayout';
import { GamesPage } from './pages/gm/GamesPage';
import { GamePage } from './pages/gm/GamePage';
import { ArenasPage } from './pages/gm/ArenasPage';
import { ArenaEditorPage } from './pages/gm/ArenaEditorPage';
import { PlayersPage } from './pages/gm/PlayersPage';
import '@fontsource/cinzel/600.css';
import '@fontsource/cinzel/800.css';
import '@fontsource/inter/400.css';
import '@fontsource/inter/600.css';
import './styles.css';

const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      retry: (failures, error) =>
        !(error instanceof ApiError && error.status < 500) && failures < 3,
    },
  },
});

/** One WebSocket for the whole app, open while someone approved is logged in. */
function LiveUpdates() {
  const session = useSession();
  useLiveUpdates(
    session?.role === 'gamemaster' || (session?.role === 'player' && session.status === 'active'),
  );
  return null;
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <QueryClientProvider client={queryClient}>
      <LiveUpdates />
      <BrowserRouter>
        <Routes>
          <Route index element={<HomePage />} />
          <Route path="login" element={<LoginPage />} />
          <Route path="signup" element={<SignupPage />} />
          <Route path="live" element={<LivePage />} />
          <Route path="games" element={<FrontPage />} />
          <Route path="games/:id" element={<RecapPage />} />
          <Route path="gm" element={<GmLayout />}>
            <Route index element={<GamesPage />} />
            <Route path="games/:id" element={<GamePage />} />
            <Route path="arenas" element={<ArenasPage />} />
            <Route path="arenas/new" element={<ArenaEditorPage />} />
            <Route path="arenas/:id" element={<ArenaEditorPage />} />
            <Route path="players" element={<PlayersPage />} />
          </Route>
        </Routes>
      </BrowserRouter>
    </QueryClientProvider>
  </StrictMode>,
);
