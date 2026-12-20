import { Navigate, NavLink, Outlet } from 'react-router';
import { useLogout, useSession } from '../../auth';

/** The gamemaster's pages. Hides them from others; the API checks every request anyway. */
export function GmLayout() {
  const session = useSession();
  const logout = useLogout();
  if (session === undefined) return <main className="center muted">Loading…</main>;
  if (session?.role !== 'gamemaster') return <Navigate to="/login" replace />;
  return (
    <div className="gm">
      <header className="gm-head">
        <span className="title small">Gamemaker</span>
        <nav>
          <NavLink to="/gm" end>
            Games
          </NavLink>
          <NavLink to="/gm/arenas">Arenas</NavLink>
          <NavLink to="/gm/players">Players</NavLink>
          <NavLink to="/games">Front page</NavLink>
          <a href="/live" target="_blank" rel="noreferrer">
            Live ↗
          </a>
        </nav>
        <button className="ghost" onClick={() => logout.mutate()}>
          Log out
        </button>
      </header>
      <Outlet />
    </div>
  );
}
