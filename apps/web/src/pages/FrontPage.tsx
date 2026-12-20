import { useQuery } from '@tanstack/react-query';
import { Circle as CircleMarker, Marker, Tooltip } from 'react-leaflet';
import { Link } from 'react-router';
import { api } from '../api';
import { useSession } from '../auth';
import { BaseMap, Cornucopia, FitZone, icons, placeColor, Zone } from '../components/GameMap';
import { formatClock, formatDate } from '../format';
import type { PublicOverview } from '../types';

/**
 * The front page, open to everyone: the game being played now, the past Thirsty Games with their
 * winners and recaps, and the arenas.
 */
export function FrontPage() {
  const session = useSession();
  const overview = useQuery({
    queryKey: ['public', 'overview'],
    queryFn: () => api<PublicOverview>('/public/overview'),
    refetchInterval: 60_000,
  });
  const data = overview.data;

  return (
    <main className="page front">
      <header className="hero">
        <h1 className="title">The Thirsty Games</h1>
        <p className="tagline">A battle royale pub crawl through the streets of Odense.</p>
        <div className="row center-row">
          {session === null && (
            <>
              <Link className="button primary" to="/login">
                Log in
              </Link>
              <Link className="button" to="/signup">
                Sign up
              </Link>
            </>
          )}
          {session?.role === 'player' && (
            <Link className="button primary" to="/">
              Go to your game
            </Link>
          )}
          {session?.role === 'gamemaster' && (
            <Link className="button primary" to="/gm">
              Gamemaker console
            </Link>
          )}
        </div>
      </header>

      {!data ? (
        <p className="muted">{overview.isError ? 'Could not load the games.' : 'Loading…'}</p>
      ) : (
        <>
          {data.live.map((g) => (
            <section key={g.id} className="card live-now">
              <span className="live-dot" /> <strong>Live now: {g.name}</strong>
              <span className="muted">
                {' '}
                · {g.remaining} of {g.total} tributes remain
                {g.startedAt && ` · started ${formatClock(g.startedAt)}`}
              </span>
            </section>
          ))}

          <h2>Past games</h2>
          {data.past.length === 0 ? (
            <p className="muted">No games finished yet. The first Thirsty Games are coming.</p>
          ) : (
            <div className="game-cards">
              {data.past.map((g) => (
                <Link key={g.id} to={`/games/${g.id}`} className="card game-card">
                  <h3>{g.name}</h3>
                  <p className="muted small">
                    {g.startedAt ? formatDate(g.startedAt) : ''}
                    {g.arenaName && ` · ${g.arenaName}`}
                  </p>
                  <p className="winner-line">
                    {g.winners.length === 1
                      ? `👑 ${g.winners[0]}`
                      : g.winners.length > 1
                        ? `👑 ${g.winners.join(', ')}`
                        : '☠ No survivors'}
                  </p>
                  <p className="small">
                    {g.tributes} tributes{g.hasVideo && ' · 🎬 recap video'}
                  </p>
                </Link>
              ))}
            </div>
          )}

          <h2>Arenas</h2>
          {data.arenas.length === 0 ? (
            <p className="muted">No arenas yet.</p>
          ) : (
            <div className="game-cards">
              {data.arenas.map((a) => (
                <section key={a.id} className="card arena-card">
                  <BaseMap className="map arena-mini" center={a.zone.center}>
                    <FitZone zone={a.zone} />
                    <Zone zone={a.zone} />
                    <Cornucopia position={a.cornucopia} />
                    {a.hotspots.map((h, i) => (
                      <span key={i}>
                        <CircleMarker
                          center={h.position}
                          radius={h.radiusM}
                          pathOptions={{ color: placeColor(h.kind), weight: 1, fillOpacity: 0.12 }}
                        />
                        <Marker
                          position={h.position}
                          icon={h.kind === 'poi' ? icons.poi : icons.bar}
                        >
                          <Tooltip direction="top" offset={[0, -12]}>
                            {h.name}
                          </Tooltip>
                        </Marker>
                      </span>
                    ))}
                  </BaseMap>
                  <h3>{a.name}</h3>
                  <p className="muted small">
                    {a.hotspots.filter((h) => h.kind !== 'poi').length} bars ·{' '}
                    {a.hotspots.filter((h) => h.kind === 'poi').length > 0 &&
                      `${a.hotspots.filter((h) => h.kind === 'poi').length} points of interest · `}{' '}
                    {(a.zone.radiusM / 1000).toFixed(1)} km radius ·{' '}
                    {a.timesPlayed === 0
                      ? 'never played'
                      : `played ${a.timesPlayed} time${a.timesPlayed === 1 ? '' : 's'}`}
                  </p>
                </section>
              ))}
            </div>
          )}
        </>
      )}
    </main>
  );
}
