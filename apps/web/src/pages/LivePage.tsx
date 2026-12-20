import { useQuery } from '@tanstack/react-query';
import { useEffect, useState } from 'react';
import { Link } from 'react-router';
import { api } from '../api';
import { useSession } from '../auth';
import { Bars, BaseMap, Cornucopia, FitZone, TributeMarker, Zone } from '../components/GameMap';
import { HpBar } from '../components/HpBar';
import { itemName } from '../format';
import type { GameState } from '../types';

/** Re-renders every 30 s, so "seen X ago" and faded markers stay true. */
function useTick() {
  const [, setNow] = useState(Date.now());
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 30_000);
    return () => clearInterval(timer);
  }, []);
}

/**
 * The flatscreen: map and every tribute's health and gear. Runs logged in as the gamemaster, so
 * it can show positions; "Hide positions" keeps them off the screen when players can see it.
 */
export function LivePage() {
  const session = useSession();
  const isGm = session?.role === 'gamemaster';
  const live = useQuery({
    queryKey: ['live'],
    queryFn: () => api<{ game: GameState | null }>('/live/game'),
    enabled: isGm,
  });
  const [showPositions, setShowPositions] = useState(true);
  useTick();

  if (session === undefined) return <main className="center muted">Loading…</main>;
  if (!isGm) {
    return (
      <main className="center">
        <p>Log in as the gamemaster on this screen to show the live view.</p>
        <Link className="button primary" to="/login">Log in</Link>
      </main>
    );
  }
  const game = live.data?.game;
  if (!game) return <main className="center muted">{live.isLoading ? 'Loading…' : 'No game yet.'}</main>;

  const tributes = [...game.tributes].sort((a, b) => Number(b.alive) - Number(a.alive) || b.hp - a.hp);
  const alive = tributes.filter((t) => t.alive).length;
  return (
    <main className="live">
      <BaseMap className="map live-map">
        <FitZone zone={game.zone} />
        <Zone zone={game.zone} />
        <Cornucopia position={game.cornucopia} />
        <Bars hotspots={game.hotspots} />
        {showPositions &&
          game.tributes.map(
            (t) => t.position && <TributeMarker key={t.id} name={t.name} position={t.position} alive={t.alive} />,
          )}
      </BaseMap>
      <aside className="live-side">
        <h1 className="title">{game.name}</h1>
        <p className="live-count">
          <strong>{alive}</strong> of {tributes.length} tributes remain
        </p>
        <ul className="live-roster">
          {tributes.map((t) => (
            <li key={t.id} className={t.alive ? '' : 'dead'}>
              <div className="live-name">{t.alive ? t.name : `✖ ${t.name}`}</div>
              <HpBar hp={t.hp} maxHp={t.maxHp} />
              <div className="live-items">{t.items.length > 0 ? t.items.map(itemName).join(' · ') : 'Fists only'}</div>
            </li>
          ))}
        </ul>
        <button className="ghost small live-toggle" onClick={() => setShowPositions(!showPositions)}>
          {showPositions ? 'Hide positions' : 'Show positions'}
        </button>
      </aside>
    </main>
  );
}
