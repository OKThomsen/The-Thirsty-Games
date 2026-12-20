import { useQueryClient } from '@tanstack/react-query';
import { useEffect } from 'react';
import { Navigate } from 'react-router';
import { sessionKey, useLogout, useSession } from '../auth';
import { PlayerPage } from './PlayerPage';

/** The front door: gamemasters go to /gm, players to their game, everyone else to login. */
export function HomePage() {
  const session = useSession();
  const logout = useLogout();
  if (session === undefined) return <main className="center muted">Loading…</main>;
  if (session === null) return <Navigate to="/login" replace />;
  if (session.role === 'gamemaster') return <Navigate to="/gm" replace />;
  if (session.status === 'pending') {
    return (
      <main className="auth-page">
        <h1 className="title">Welcome, {session.displayName}</h1>
        <div className="card">
          <p>Your account is waiting for the gamemaster to approve it.</p>
          <p className="muted">This page updates by itself once you are approved.</p>
          <button onClick={() => logout.mutate()}>Log out</button>
        </div>
        <PendingRefresh />
      </main>
    );
  }
  return <PlayerPage name={session.displayName} />;
}

/** A pending account has no WebSocket, so it checks every 15 seconds whether it's approved. */
function PendingRefresh() {
  const queryClient = useQueryClient();
  useEffect(() => {
    const timer = setInterval(
      () => void queryClient.invalidateQueries({ queryKey: sessionKey }),
      15_000,
    );
    return () => clearInterval(timer);
  }, [queryClient]);
  return null;
}
