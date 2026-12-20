import { distanceM, insideCircle, itemByKey, type Item, type LatLng } from '@thirsty/core';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useCallback, useEffect, useRef, useState } from 'react';
import { api, ApiError } from '../api';
import { useLogout } from '../auth';
import { FallenOverlay } from '../components/FallenOverlay';
import {
  Bars,
  BaseMap,
  Cornucopia,
  FitZone,
  Hazards,
  MapClick,
  TributeMarker,
  Zone,
} from '../components/GameMap';
import { useServerConfig } from '../config';
import { HpBar } from '../components/HpBar';
import { NextZone, useLiveZone, ZoneCountdown } from '../components/LiveZone';
import { News } from '../components/News';
import { errorText, itemName, timeAgo } from '../format';
import type { FallenEvent, GameEvent, MyGame } from '../types';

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
          body: {
            lat: pos.coords.latitude,
            lng: pos.coords.longitude,
            accuracyM: pos.coords.accuracy,
          },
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

/** How often a test location is sent again, so it never goes stale. */
const TEST_RESEND_MS = 30_000;

/**
 * Test tool: the player's position is wherever they click on the map, not their GPS. Remembered on
 * this device; only offered when the server has test tools on.
 */
function useTestLocation(enabled: boolean) {
  const key = 'thirsty:test-location';
  const [on, setOn] = useState(() => localStorage.getItem(key) === 'on');
  const [point, setPoint] = useState<LatLng | null>(null);
  const active = enabled && on;
  useEffect(() => {
    if (!active || !point) return;
    const send = () =>
      void api('/me/position', { method: 'POST', body: { ...point, accuracyM: 5 } }).catch(
        () => {},
      );
    send();
    const timer = setInterval(send, TEST_RESEND_MS);
    return () => clearInterval(timer);
  }, [active, point]);
  const toggle = () => {
    localStorage.setItem(key, on ? 'off' : 'on');
    setOn(!on);
    setPoint(null);
  };
  return { active, toggle, moveTo: setPoint };
}

/** A number remembered on this phone (which announcements and news it has shown). */
function useStoredNumber(key: string) {
  const [value, setValue] = useState(() => Number(localStorage.getItem(key) ?? 0));
  useEffect(() => setValue(Number(localStorage.getItem(key) ?? 0)), [key]);
  const store = useCallback(
    (next: number) => {
      localStorage.setItem(key, String(next));
      setValue(next);
    },
    [key],
  );
  return [value, store] as const;
}

/** The newest "fallen" announcement this phone hasn't played; plays once even if the app was closed. */
function useUnseenFallen(gameId: number | undefined, event: FallenEvent | null) {
  const [seen, setSeen] = useStoredNumber(`thirsty:seen-event:${gameId}`);
  const markSeen = useCallback(() => event && setSeen(event.id), [event, setSeen]);
  return { unseen: event && event.id > seen ? event : null, markSeen };
}

/** News this phone hasn't shown yet, as toasts. The first visit starts from "now". */
function useUnseenNews(gameId: number | undefined, news: GameEvent[]) {
  const key = `thirsty:seen-news:${gameId}`;
  const [seen, setSeen] = useStoredNumber(key);
  const newest = news[0]?.id ?? 0;
  useEffect(() => {
    if (gameId !== undefined && localStorage.getItem(key) === null) setSeen(newest);
  }, [gameId, key, newest, setSeen]);
  return {
    unseen: news.filter((e) => e.id > seen).slice(0, 3),
    seen,
    dismiss: () => setSeen(newest),
  };
}

const isWeapon = (item: Item | undefined) => item?.kind === 'weapon';

export function PlayerPage({ name }: { name: string }) {
  const logout = useLogout();
  const queryClient = useQueryClient();
  const { data } = useQuery({ queryKey: ['me', 'game'], queryFn: () => api<MyGame>('/me/game') });
  const game = data?.game ?? null;
  const me = data?.me;
  const config = useServerConfig();
  const test = useTestLocation(config?.testTools === true);
  const gpsStatus = useSendPosition(game !== null && game.status !== 'finished' && !test.active);
  const fallen = useUnseenFallen(game?.id, game?.latestFallen ?? null);
  const news = useUnseenNews(game?.id, game?.news ?? []);
  const liveZone = useLiveZone(game?.zone, game?.zoneShrink);
  const [found, setFound] = useState<string | null>(null);
  const [dropping, setDropping] = useState<string | null>(null);

  const refresh = () => queryClient.invalidateQueries({ queryKey: ['me', 'game'] });
  const act = useMutation({
    mutationFn: ({ path, body }: { path: string; body: unknown }) =>
      api<{ item?: string }>(`/me/${path}`, { method: 'POST', body }),
    onSuccess: (result, { path }) => {
      if (path === 'search' && result?.item) setFound(result.item);
      setDropping(null);
      return refresh();
    },
  });
  const actError =
    act.error instanceof ApiError
      ? act.error.code && errorText[act.error.code]
      : act.error
        ? 'Something went wrong.'
        : null;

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

  const running = game.status === 'running';
  const fresh = me.position && Date.now() - new Date(me.position.seenAt).getTime() < 2 * 60 * 1000;
  const zone = liveZone.current ?? game.zone;
  const outside = me.position && !insideCircle(me.position, zone);
  const outsideNext =
    me.position && game.zoneShrink && !insideCircle(me.position, game.zoneShrink.target);
  const inHazards = me.position
    ? game.hazards.filter((h) => insideCircle(me.position!, h.area))
    : [];
  const allowance = Math.min(me.position?.accuracyM ?? 0, 30);
  const atBar =
    me.position && fresh
      ? game.hotspots.find((h) => distanceM(me.position!, h) <= h.radiusM + allowance)
      : undefined;
  const weapons = me.items.filter((k) => isWeapon(itemByKey(k)));
  const supplies = me.items.filter((k) => !isWeapon(itemByKey(k)));

  return (
    <main className="player">
      {fallen.unseen && <FallenOverlay event={fallen.unseen} onDone={fallen.markSeen} />}
      {news.unseen.length > 0 && (
        <div className="toasts">
          {news.unseen.map((e) => (
            <div key={e.id} className={`toast ${e.tributeId !== null ? 'private' : ''}`}>
              <span>{e.message}</span>
            </div>
          ))}
          <button className="primary" onClick={news.dismiss}>
            Got it
          </button>
        </div>
      )}
      {me.pendingItem && me.alive && (
        <div className="modal-backdrop">
          <div className="card modal">
            <h3>You found a {itemName(me.pendingItem)}!</h3>
            <p className="small">
              Your hands are full. Drop a weapon to take it, or leave it behind.
            </p>
            {weapons.map((w, i) => (
              <button
                key={`${w}-${i}`}
                onClick={() => act.mutate({ path: 'pending', body: { drop: w } })}
              >
                Drop {itemName(w)}, take {itemName(me.pendingItem!)}
              </button>
            ))}
            <button
              className="ghost"
              onClick={() => act.mutate({ path: 'pending', body: { drop: null } })}
            >
              Leave the {itemName(me.pendingItem)}
            </button>
          </div>
        </div>
      )}
      {found && !me.pendingItem && (
        <div className="modal-backdrop" onClick={() => setFound(null)}>
          <div className="card modal">
            <h3>You found: {itemName(found)}</h3>
            <p className="small muted">{describe(found)}</p>
            <button className="primary" onClick={() => setFound(null)}>
              Nice
            </button>
          </div>
        </div>
      )}

      <header className="player-head">
        <div>
          <h1 className="title small">{game.name}</h1>
          <span className={`badge status-${game.status}`}>{game.status}</span>
        </div>
        <button className="ghost" onClick={() => logout.mutate()}>
          Log out
        </button>
      </header>
      <BaseMap className="map player-map">
        <FitZone zone={game.zone} />
        <Zone zone={zone} />
        <NextZone shrink={game.zoneShrink} />
        <Hazards hazards={game.hazards} />
        <Cornucopia position={game.cornucopia} />
        <Bars hotspots={game.hotspots} />
        {me.position && <TributeMarker name={name} position={me.position} alive={me.alive} me />}
        {test.active && <MapClick onClick={test.moveTo} />}
      </BaseMap>
      {config?.testTools && (
        <div className={`test-bar ${test.active ? 'on' : ''}`}>
          <span>
            🧪 Test location: <strong>{test.active ? 'on' : 'off'}</strong>
            {test.active && <span className="small"> · click the map to go there</span>}
          </span>
          <button className="small" onClick={test.toggle}>
            {test.active ? 'Use real GPS' : 'Turn on'}
          </button>
        </div>
      )}
      <ZoneCountdown phase={liveZone.phase} />
      {me.alive && outside && (
        <p className="warning">⚠ You are outside the arena and will lose HP. Get back in!</p>
      )}
      {me.alive && !outside && outsideNext && (
        <p className="warning hazard">
          ⭕ You are outside the next zone (white dashed circle). Start moving!
        </p>
      )}
      {me.alive &&
        inHazards.map((h) => (
          <p key={h.id} className="warning hazard">
            ☣ You are in the {h.name}: {h.damage} HP every {h.intervalMin} min. Get out!
          </p>
        ))}
      {actError && <p className="error">{actError}</p>}

      {running && me.alive && atBar && (
        <section className="card at-bar">
          <h3>🍺 You are at {atBar.name}</h3>
          {atBar.searched ? (
            <p className="muted small">You've searched this bar. Wait for the next airdrop.</p>
          ) : atBar.supplies > 0 ? (
            <button
              className="primary"
              disabled={act.isPending}
              onClick={() => act.mutate({ path: 'search', body: { hotspotId: atBar.id } })}
            >
              🔎 Search for supplies ({atBar.supplies} left)
            </button>
          ) : (
            <p className="muted small">Picked clean. Wait for an airdrop.</p>
          )}
        </section>
      )}

      <section className="card">
        <h2>{name}</h2>
        <HpBar hp={me.hp} maxHp={me.maxHp} />
        {!me.alive && <p className="error">You have fallen. Join the gamemaster for a drink.</p>}
        <h3>Weapons</h3>
        <div className="item-row">
          <span>
            Fists <span className="muted small">· always</span>
          </span>
        </div>
        {weapons.map((key, i) => (
          <ItemRow
            key={`${key}-${i}`}
            itemKey={key}
            alive={me.alive}
            dropping={dropping === `${key}-${i}`}
            onDropStart={() => setDropping(`${key}-${i}`)}
            onCancel={() => setDropping(null)}
            onDrop={() => act.mutate({ path: 'drop', body: { item: key } })}
          />
        ))}
        <h3>Supplies</h3>
        {supplies.length === 0 && <p className="muted small">None yet. Search the bars.</p>}
        {supplies.map((key, i) => (
          <ItemRow
            key={`${key}-${i}`}
            itemKey={key}
            alive={me.alive}
            dropping={dropping === `s-${key}-${i}`}
            onUse={
              running && itemByKey(key)?.kind === 'supply'
                ? () => act.mutate({ path: 'use', body: { item: key } })
                : undefined
            }
            onDropStart={() => setDropping(`s-${key}-${i}`)}
            onCancel={() => setDropping(null)}
            onDrop={() => act.mutate({ path: 'drop', body: { item: key } })}
          />
        ))}
        <p className="muted small">
          {test.active ? 'Test location on (real GPS not sent)' : gpsStatus}
          {me.position && ` · last sent ${timeAgo(me.position.seenAt)} (${me.position.source})`}
        </p>
      </section>
      <section className="card remaining-big">
        <strong>{game.remaining}</strong> of {game.total} tributes remain
      </section>
      <section className="card">
        <h3>News from the Capitol</h3>
        <News news={game.news} isNew={(e) => e.id > news.seen} />
      </section>
    </main>
  );
}

function describe(key: string): string {
  const item = itemByKey(key);
  if (!item) return '';
  return item.kind === 'weapon'
    ? `${item.damage} damage · speed ${item.speed} · hits on: ${item.hitRule}`
    : item.description;
}

function ItemRow({
  itemKey,
  alive,
  dropping,
  onUse,
  onDropStart,
  onDrop,
  onCancel,
}: {
  itemKey: string;
  alive: boolean;
  dropping: boolean;
  onUse?: () => void;
  onDropStart: () => void;
  onDrop: () => void;
  onCancel: () => void;
}) {
  return (
    <div className="item-row">
      <span>
        {itemName(itemKey)} <span className="muted small">· {describe(itemKey)}</span>
      </span>
      {alive && (
        <span className="row">
          {dropping ? (
            <>
              <button className="danger small" onClick={onDrop}>
                Drop
              </button>
              <button className="small" onClick={onCancel}>
                Keep
              </button>
            </>
          ) : (
            <>
              {onUse && (
                <button className="primary small" onClick={onUse}>
                  Use
                </button>
              )}
              <button className="ghost small" onClick={onDropStart}>
                Drop…
              </button>
            </>
          )}
        </span>
      )}
    </div>
  );
}
