import { useQuery } from '@tanstack/react-query';
import { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router';
import { api } from '../api';
import { useSession } from '../auth';
import { FallenOverlay } from '../components/FallenOverlay';
import { Bars, BaseMap, Cornucopia, FitZone, TributeMarker, Zone } from '../components/GameMap';
import { HpBar } from '../components/HpBar';
import { itemName } from '../format';
import type { GameEvent, GameState } from '../types';

/** An announcement this recent still plays when /live is opened. */
const REPLAY_RECENT_MS = 2 * 60 * 1000;

/**
 * Plays each new announcement once. One already there when the page opens plays only if it's
 * just happened (the screen was reloaded mid-announcement).
 */
function useEventToPlay(event: GameEvent | null | undefined) {
  const shown = useRef<number | null>(null);
  const [playing, setPlaying] = useState<GameEvent | null>(null);
  useEffect(() => {
    if (event === undefined) return;
    if (shown.current === null) {
      shown.current = event?.id ?? 0;
      if (event && Date.now() - new Date(event.createdAt).getTime() < REPLAY_RECENT_MS) setPlaying(event);
      return;
    }
    if (event && event.id > shown.current) {
      shown.current = event.id;
      setPlaying(event);
    }
  }, [event]);
  return { playing, done: () => setPlaying(null) };
}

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
  const { playing, done } = useEventToPlay(live.data === undefined ? undefined : (live.data.game?.latestEvent ?? null));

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

  // The screen is public: a death shows only once the gamemaster has announced it.
  const shownAlive = (t: GameState['tributes'][number]) => !t.deathAnnounced;
  const tributes = [...game.tributes].sort(
    (a, b) => Number(shownAlive(b)) - Number(shownAlive(a)) || a.name.localeCompare(b.name),
  );
  const alive = tributes.filter(shownAlive).length;
  return (
    <main className="live">
      {playing && <FallenOverlay event={playing} onDone={done} autoCloseMs={12_000} />}
      <BaseMap className="map live-map">
        <FitZone zone={game.zone} />
        <Zone zone={game.zone} />
        <Cornucopia position={game.cornucopia} />
        <Bars hotspots={game.hotspots} />
        {showPositions &&
          game.tributes.map(
            (t) => t.position && <TributeMarker key={t.id} name={t.name} position={t.position} alive={shownAlive(t)} />,
          )}
      </BaseMap>
      <aside className="live-side">
        <h1 className="title">{game.name}</h1>
        <p className="live-count">
          <strong>{alive}</strong> of {tributes.length} tributes remain
        </p>
        <ul className="live-roster">
          {tributes.map((t) => (
            <li key={t.id} className={shownAlive(t) ? '' : 'dead'}>
              <div className="live-name">{shownAlive(t) ? t.name : `✖ ${t.name}`}</div>
              {/* Dead but not announced: hide the 0 HP that would give it away. */}
              {t.alive || t.deathAnnounced ? <HpBar hp={t.hp} maxHp={t.maxHp} /> : <div className="hp"><span className="hp-text">? HP</span></div>}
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
