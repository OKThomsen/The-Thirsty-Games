import { insideCircle, itemByKey, type Weapon } from '@thirsty/core';
import { useQuery } from '@tanstack/react-query';
import { useCallback, useEffect, useRef, useState } from 'react';
import { api } from '../api';
import { useLogout } from '../auth';
import { FallenOverlay } from '../components/FallenOverlay';
import { Bars, BaseMap, Cornucopia, FitZone, TributeMarker, Zone } from '../components/GameMap';
import { HpBar } from '../components/HpBar';
import { itemName, timeAgo } from '../format';
import type { GameEvent, MyGame } from '../types';

/** How often the open app sends its GPS position (it reads it continuously). */
const SEND_EVERY_MS = 10_000;

/** Sends the phone's GPS while the page is open. Returns a status line for the page. */
function useSendPosition(enabled: boolean) {
  const [status, setStatus] = useState<string>('Waiting for GPS…');
  const lastSent = useRef(0);
  useEffect(() => {
    if (!enabled) return;
    if (!('geolocation' in navigator)) {
      setStatus('This browser has no GPS.');
      return;
    }
    const watch = navigator.geolocation.watchPosition(
      (pos) => {
        setStatus(`GPS ok (±${Math.round(pos.coords.accuracy)} m)`);
        if (Date.now() - lastSent.current < SEND_EVERY_MS) return;
        lastSent.current = Date.now();
        void api('/me/position', {
          method: 'POST',
          body: { lat: pos.coords.latitude, lng: pos.coords.longitude, accuracyM: pos.coords.accuracy },
        }).catch(() => setStatus('Could not reach the server; retrying.'));
      },
      (error) =>
        setStatus(
          error.code === error.PERMISSION_DENIED
            ? 'Location is blocked. Allow it in your browser settings.'
            : 'No GPS signal yet.',
        ),
      { enableHighAccuracy: true, maximumAge: 5000, timeout: 30_000 },
    );
    return () => navigator.geolocation.clearWatch(watch);
  }, [enabled]);
  return status;
}

/**
 * The newest announcement this phone hasn't played yet, and a function to mark it played.
 * Remembered per phone, so it plays once even if the app was closed when it happened.
 */
function useUnseenEvent(gameId: number | undefined, event: GameEvent | null) {
  const key = `thirsty:seen-event:${gameId}`;
  const [seen, setSeen] = useState(() => Number(localStorage.getItem(key) ?? 0));
  useEffect(() => setSeen(Number(localStorage.getItem(key) ?? 0)), [key]);
  const markSeen = useCallback(() => {
    if (!event) return;
    localStorage.setItem(key, String(event.id));
    setSeen(event.id);
  }, [event, key]);
  return { unseen: event && event.id > seen ? event : null, markSeen };
}

export function PlayerPage({ name }: { name: string }) {
  const logout = useLogout();
  const { data } = useQuery({ queryKey: ['me', 'game'], queryFn: () => api<MyGame>('/me/game') });
  const game = data?.game ?? null;
  const me = data?.me;
  const gpsStatus = useSendPosition(game !== null && game.status !== 'finished');
  const { unseen, markSeen } = useUnseenEvent(game?.id, game?.latestEvent ?? null);

  if (!data) return <main className="center muted">Loading…</main>;
  if (!game || !me) {
    return (
      <main className="auth-page">
        <h1 className="title">{name}</h1>
        <div className="card">
          <p>You are not in a game yet. The gamemaster will add you.</p>
          <button onClick={() => logout.mutate()}>Log out</button>
        </div>
      </main>
    );
  }

  const outside = me.position && !insideCircle(me.position, game.zone);
  const weapons = me.items.map(itemByKey).filter((i): i is Weapon => i?.kind === 'weapon');
  return (
    <main className="player">
      {unseen && <FallenOverlay event={unseen} onDone={markSeen} />}
      <header className="player-head">
        <div>
          <h1 className="title small">{game.name}</h1>
          <span className={`badge status-${game.status}`}>{game.status}</span>
        </div>
        <button className="ghost" onClick={() => logout.mutate()}>Log out</button>
      </header>
      <BaseMap className="map player-map">
        <FitZone zone={game.zone} />
        <Zone zone={game.zone} />
        <Cornucopia position={game.cornucopia} />
        <Bars hotspots={game.hotspots} />
        {me.position && <TributeMarker name={name} position={me.position} alive={me.alive} me />}
      </BaseMap>
      {outside && <p className="warning">⚠ You are outside the zone! Get back in.</p>}
      <section className="card">
        <h2>{name}</h2>
        <HpBar hp={me.hp} maxHp={me.maxHp} />
        {!me.alive && <p className="error">You have fallen. Join the gamemaster for a drink.</p>}
        <h3>Weapons</h3>
        <ul className="items">
          <li>Fists (always)</li>
          {weapons.map((w, i) => (
            <li key={i}>
              {w.name} · {w.damage} dmg · speed {w.speed} · hit: {w.hitRule}
            </li>
          ))}
        </ul>
        <h3>Supplies</h3>
        <ul className="items">
          {me.items.filter((k) => itemByKey(k)?.kind !== 'weapon').map((k, i) => <li key={i}>{itemName(k)}</li>)}
          {me.items.every((k) => itemByKey(k)?.kind === 'weapon') && <li className="muted">None yet</li>}
        </ul>
        <p className="muted small">
          {gpsStatus}
          {me.position && ` · last sent ${timeAgo(me.position.seenAt)} (${me.position.source})`}
        </p>
      </section>
      <section className="card remaining-big">
        <strong>{game.remaining}</strong> of {game.total} tributes remain
      </section>
    </main>
  );
}
