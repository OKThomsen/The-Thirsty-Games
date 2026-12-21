import { useQueryClient } from '@tanstack/react-query';
import { useEffect } from 'react';
import { sessionKey, useLogout, useSession } from '../auth';
import { FrontPage } from './FrontPage';
import { PlayerPage } from './PlayerPage';

/** The front door: players go to their game; everyone else sees the front page. */
export function HomePage() {
  const session = useSession();
  const logout = useLogout();
  if (session === undefined) return <main className="center muted">Loading…</main>;
  if (session === null || session.role === 'gamemaster') return <FrontPage />;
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
  return <PlayerPage name={session.displayName} avatar={session.avatar} />;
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
