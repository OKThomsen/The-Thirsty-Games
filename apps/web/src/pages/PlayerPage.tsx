import { Link } from 'react-router';
import {
  CACHE_VISIBLE_M,
  MINE,
  distanceM,
  districtAt,
  inSlot,
  insideCircle,
  slotOf,
  type LatLng,
} from '@thirsty/core';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useCallback, useEffect, useRef, useState } from 'react';
import { api, ApiError } from '../api';
import { sessionKey, useLogout } from '../auth';
import { AvatarPicker } from '../components/AvatarPicker';
import { RadioPicker, TrackerPicker, TrackingCard } from '../components/Tracker';
import { FallenOverlay } from '../components/FallenOverlay';
import {
  Bars,
  Caches,
  BaseMap,
  DistrictLayer,
  Cornucopia,
  FitZone,
  Hazards,
  MapClick,
  TributeMarkers,
  AirstrikeTargets,
  clock,
  useNow,
  Zone,
} from '../components/GameMap';
import { LootPile } from '../components/BarLoot';
import { CameraButtons, PlaceCard } from '../components/PlaceCard';
import { pump } from '../fightUploads';
import { StartTrade, TradePanel, type TradeInput } from '../components/Trade';
import { BattleScreen, ChallengeCard, type BattleInput } from '../components/Battle';
import { HpBar } from '../components/HpBar';
import { Inventory } from '../components/Inventory';
import { NextZone, useLiveZone, ZoneCountdown } from '../components/LiveZone';
import { News } from '../components/News';
import { describeItem, errorText, itemIcon, itemName, timeAgo } from '../format';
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
    // Battle results are shown on the battle screen already.
    unseen: news.filter((e) => e.id > seen && e.kind !== 'battle').slice(0, 3),
    seen,
    dismiss: () => setSeen(newest),
  };
}

export function PlayerPage({ name, avatar }: { name: string; avatar: string | null }) {
  // Filmed fights still waiting to be sent from this phone.
  useEffect(() => void pump(), []);
  const logout = useLogout();
  const queryClient = useQueryClient();
  const { data } = useQuery({ queryKey: ['me', 'game'], queryFn: () => api<MyGame>('/me/game') });
  const game = data?.game ?? null;
  const me = data?.me;
  // The fallen stay where they fell: their phone stops sending positions.
  const alive = me?.alive !== false;
  const test = useTestLocation(game?.testMode === true && alive);
  const gpsStatus = useSendPosition(
    game !== null && game.status !== 'finished' && !test.active && alive,
  );
  const [picking, setPicking] = useState(false);
  const [radioing, setRadioing] = useState(false);
  const radio = useMutation({
    mutationFn: (hotspotId: number) => api('/me/radio', { method: 'POST', body: { hotspotId } }),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: ['me', 'game'] });
      setRadioing(false);
    },
  });
  const radioError =
    radio.error instanceof ApiError
      ? (radio.error.code && errorText[radio.error.code]) || 'Something went wrong.'
      : radio.error
        ? 'Something went wrong.'
        : null;
  const placeName = (id: number) => game?.hotspots.find((h) => h.id === id)?.name ?? 'the bar';
  const strikeNow = useNow((data?.airstrikes?.length ?? 0) > 0);
  const track = useMutation({
    mutationFn: (tributeId: number) => api('/me/track', { method: 'POST', body: { tributeId } }),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: ['me', 'game'] });
      setPicking(false);
    },
  });
  const trackError =
    track.error instanceof ApiError
      ? (track.error.code && errorText[track.error.code]) || 'Something went wrong.'
      : track.error
        ? 'Something went wrong.'
        : null;
  const fallen = useUnseenFallen(game?.id, game?.latestFallen ?? null);
  const news = useUnseenNews(game?.id, game?.news ?? []);
  const liveZone = useLiveZone(game?.zone, game?.zoneShrink);
  const [notice, setNotice] = useState<string | null>(null);
  const [seenBattle, setSeenBattle] = useStoredNumber(`thirsty:seen-battle:${game?.id}`);
  const battle = data?.battle ?? null;
  const fight = useMutation({
    mutationFn: (input: BattleInput | { tributeId: number }) =>
      'tributeId' in input
        ? api('/me/battle', { method: 'POST', body: input })
        : api('/me/battle/act', { method: 'POST', body: input }),
    onSettled: () => queryClient.invalidateQueries({ queryKey: ['me', 'game'] }),
  });
  const fightError =
    fight.error instanceof ApiError
      ? (fight.error.code && errorText[fight.error.code]) || 'Something went wrong.'
      : fight.error
        ? 'Something went wrong.'
        : null;

  const refresh = () => queryClient.invalidateQueries({ queryKey: ['me', 'game'] });
  const picture = (
    <AvatarPicker
      name={name}
      avatar={avatar}
      path="/me/avatar"
      onChanged={() =>
        Promise.all([queryClient.invalidateQueries({ queryKey: sessionKey }), refresh()])
      }
    />
  );
  const trading = useMutation({
    mutationFn: (input: TradeInput | { tributeId: number }) =>
      'tributeId' in input
        ? api('/me/trade', { method: 'POST', body: input })
        : api('/me/trade/act', { method: 'POST', body: input }),
    onSettled: refresh,
  });
  const tradeError =
    trading.error instanceof ApiError
      ? (trading.error.code && errorText[trading.error.code]) || 'Something went wrong.'
      : trading.error
        ? 'Something went wrong.'
        : null;
  const act = useMutation({
    mutationFn: ({ path, body }: { path: string; body: unknown }) =>
      api<{ leftAt?: string | null; cache?: boolean; mine?: number; mines?: number } | undefined>(
        `/me/${path}`,
        {
          method: 'POST',
          body,
        },
      ),
    onSuccess: (result, { path, body }) => {
      const item = (body as { item?: string }).item;
      const weapon = (body as { weapon?: string }).weapon;
      if (path === 'primary' && weapon)
        setNotice(
          `★ ${itemIcon(weapon)} ${itemName(weapon)} is your primary weapon: you start every fight with it.`,
        );
      if (path === 'take' && item) setNotice(`${itemIcon(item)} You took the ${itemName(item)}.`);
      if (path === 'plant' && item)
        setNotice(
          item === MINE
            ? `💣 Mine planted at ${placeName((body as { hotspotId: number }).hotspotId)}. The next one to touch the loot there gets hurt – you too.`
            : `📹 Spycam planted at ${placeName((body as { hotspotId: number }).hotspotId)}. You see everyone who comes there.`,
        );
      if (path === 'drop' && item) {
        setNotice(
          result?.leftAt
            ? `You left the ${itemName(item)} at ${result.leftAt}.`
            : result?.cache
              ? `🎒 You left the ${itemName(item)} on the ground here. Anyone within ${CACHE_VISIBLE_M} m can see it.`
              : `You threw away the ${itemName(item)}.`,
        );
      }
      if (result?.mine) setNotice(`💣 A mine went off! You lost ${result.mine} HP.`);
      if (path === 'scan' && result?.mines !== undefined) {
        const place = placeName((body as { hotspotId: number }).hotspotId);
        setNotice(
          result.mines === 0
            ? `🔍 ${place} is clean: no mines.`
            : `🔍 Careful! ${result.mines === 1 ? 'A mine is' : `${result.mines} mines are`} planted at ${place}. Touching the loot sets one off.`,
        );
      }
      return refresh();
    },
    onMutate: () => setNotice(null),
  });
  const actError =
    act.error instanceof ApiError
      ? (act.error.code && errorText[act.error.code]) || 'Something went wrong.'
      : act.error
        ? 'Something went wrong.'
        : null;

  if (!data) return <main className="center muted">Loading…</main>;
  if (!game || !me) {
    return (
      <main className="auth-page">
        <h1 className="title">{name}</h1>
        <div className="card">
          {picture}
          <p className="muted small">Your picture is your marker on the map.</p>
          <p>You are not in a game yet. The gamemaster will add you.</p>
          <div className="row">
            <Link className="button" to="/games">
              🏆 Past games
            </Link>
            <button onClick={() => logout.mutate()}>Log out</button>
          </div>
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
    running && me.position && fresh
      ? game.hotspots.find((h) => !h.ruined && distanceM(me.position!, h) <= h.radiusM + allowance)
      : undefined;
  // The district the player is in (photos are tagged with it on the server too).
  const district = me.position ? districtAt(game.startZone, game.districts, me.position) : null;
  const pendingSwaps = me.pendingItem ? [...new Set(inSlot(me.items, slotOf(me.pendingItem)))] : [];

  return (
    <main className="player">
      {battle && (battle.status !== 'ended' || battle.id > seenBattle) && (
        <BattleScreen
          battle={battle}
          me={{ name, hp: me.hp, maxHp: me.maxHp, items: me.items }}
          busy={fight.isPending}
          error={fightError}
          onAct={(input) => fight.mutate(input)}
          onLoot={(item, swap) =>
            act.mutate({
              path: 'take',
              body: { battleId: battle.id, item, ...(swap ? { swap } : {}) },
            })
          }
          lootError={actError}
          lootBusy={act.isPending}
          onClose={() => {
            if (battle.spoils) act.mutate({ path: 'battle/loot-done', body: {} });
            setSeenBattle(battle.id);
            fight.reset();
          }}
        />
      )}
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
            <h3>
              🪂 A sponsor sent you a {itemIcon(me.pendingItem)} {itemName(me.pendingItem)}!
            </h3>
            <p className="small muted">{describeItem(me.pendingItem)}</p>
            <p className="small">
              Your {slotOf(me.pendingItem) === 'hands' ? 'hands are' : 'backpack is'} full. Give
              something up for it, or leave it.
            </p>
            {pendingSwaps.map((swap) => (
              <button
                key={swap}
                onClick={() => act.mutate({ path: 'pending', body: { drop: swap } })}
              >
                Give up {itemIcon(swap)} {itemName(swap)}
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

      <header className="player-head">
        <div>
          <h1 className="title small">{game.name}</h1>
          <span className={`badge status-${game.status}`}>{game.status}</span>
        </div>
        <div className="row">
          <Link className="ghost button" to="/games" title="Past games and arenas">
            🏆
          </Link>
          <button className="ghost" onClick={() => logout.mutate()}>
            Log out
          </button>
        </div>
      </header>
      <BaseMap className="map player-map">
        <FitZone zone={game.zone} />
        <DistrictLayer area={game.startZone} districts={game.districts} />
        <Zone zone={zone} />
        <NextZone shrink={game.zoneShrink} />
        <Hazards hazards={game.hazards} />
        <Cornucopia position={game.cornucopia} />
        <Bars hotspots={game.hotspots} />
        <Caches caches={game.caches} />
        <TributeMarkers
          markers={[
            ...(me.position
              ? [{ id: 'me', name, avatar, position: me.position, alive: me.alive, me: true }]
              : []),
            ...(data.tracked?.position
              ? [
                  {
                    id: 'tracked',
                    name: data.tracked.name,
                    avatar: data.tracked.avatar,
                    position: data.tracked.position,
                    alive: true,
                    seenBy: 'tracker' as const,
                  },
                ]
              : []),
            ...(data.spotted ?? []).map((s) => ({
              id: `spotted-${s.id}`,
              name: s.name,
              avatar: s.avatar,
              position: s.position,
              alive: true,
              seenBy: 'spycam' as const,
            })),
          ]}
        />
        <AirstrikeTargets strikes={data.airstrikes ?? []} hotspots={game.hotspots} />
        {test.active && <MapClick onClick={test.moveTo} />}
      </BaseMap>
      {game.testMode && (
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
      {notice && !actError && <p className="notice">{notice}</p>}

      {(data.airstrikes ?? []).map((s) => {
        const place = game.hotspots.find((h) => h.id === s.hotspotId);
        const here = atBar?.id === s.hotspotId;
        return (
          <p key={s.hotspotId} className={`warning ${here ? '' : 'hazard'}`}>
            ✈ Airstrike on {place?.name ?? 'a place'} in {clock(Date.parse(s.landsAt) - strikeNow)}
            {here ? '. You are there – get out!' : '.'}
          </p>
        );
      })}
      {me.alive && (data.spotted?.length ?? 0) > 0 && (
        <section className="card tracking">
          <div>
            <strong>📹 Your spycams see:</strong>
            <ul className="plain small">
              {data.spotted!.map((s) => (
                <li key={s.id}>
                  {s.name} at {game.hotspots.find((h) => h.id === s.hotspotId)?.name ?? '?'}
                </li>
              ))}
            </ul>
          </div>
        </section>
      )}
      {me.alive && running && radioing && (
        <RadioPicker
          places={game.hotspots}
          busy={radio.isPending}
          error={radioError}
          onPick={(hotspotId) => radio.mutate(hotspotId)}
          onCancel={() => setRadioing(false)}
        />
      )}
      {me.alive && data.tracked && <TrackingCard tracked={data.tracked} />}
      {me.alive && running && picking && !data.tracked && (
        <TrackerPicker
          tributes={game.tributes}
          busy={track.isPending}
          error={trackError}
          onPick={(tributeId) => track.mutate(tributeId)}
          onCancel={() => setPicking(false)}
        />
      )}

      {running && me.alive && !(battle && battle.status !== 'ended') && (
        <>
          {fightError && <p className="error">{fightError}</p>}
          <ChallengeCard
            tributes={game.tributes}
            busy={fight.isPending}
            onChallenge={(tributeId) => fight.mutate({ tributeId })}
          />
        </>
      )}

      {running && me.alive && !(battle && battle.status !== 'ended') && (
        <>
          {tradeError && <p className="error">{tradeError}</p>}
          {data.trade ? (
            <TradePanel
              trade={data.trade}
              items={me.items}
              busy={trading.isPending}
              onAct={(input) => trading.mutate(input)}
            />
          ) : (
            <StartTrade
              tributes={game.tributes}
              busy={trading.isPending}
              onStart={(tributeId) => trading.mutate({ tributeId })}
            />
          )}
        </>
      )}

      {me.alive &&
        running &&
        game.caches.map((cache) => (
          <LootPile
            key={cache.id}
            className="at-bar"
            title="🎒 Items on the ground"
            empty="Nothing left."
            stock={cache.items}
            items={me.items}
            busy={act.isPending}
            onTake={(item, swap) =>
              act.mutate({
                path: 'take',
                body: { cacheId: cache.id, item, ...(swap ? { swap } : {}) },
              })
            }
          />
        ))}

      {me.alive && !atBar && game.status === 'running' && (
        <section className="card share-card">
          <h3>📸 Share the moment</h3>
          <p className="muted small">
            {district ? (
              <>
                📍 You are in <strong>{district}</strong>: your photos and videos are tagged with
                it.
              </>
            ) : (
              'Photos and videos can be taken anywhere. The Gamemakers see them all.'
            )}
          </p>
          <div className="row">
            <CameraButtons
              hotspotId={null}
              labels={['Photo', 'Video']}
              onDone={() =>
                setNotice(district ? `📸 Shared, tagged 📍 ${district}.` : '📸 Shared.')
              }
            />
          </div>
        </section>
      )}

      {me.alive && atBar && (
        <PlaceCard
          place={{ ...atBar, stock: atBar.stock ?? [] }}
          last={data.photos?.find((ph) => ph.hotspotId === atBar.id) ?? null}
          needed={data.photoNeeded?.includes(atBar.id) ?? false}
          items={me.items}
          busy={act.isPending}
          onTake={(item, swap) =>
            act.mutate({
              path: 'take',
              body: { hotspotId: atBar.id, item, ...(swap ? { swap } : {}) },
            })
          }
        />
      )}

      <section className="card">
        <div className="me-head">
          <h2>{name}</h2>
          {picture}
        </div>
        <HpBar hp={me.hp} maxHp={me.maxHp} />
        {!me.alive && <p className="error">You have fallen. Join the gamemaster for a drink.</p>}
        <Inventory
          items={me.items}
          alive={me.alive}
          canUse={running}
          atBar={atBar?.name ?? null}
          onUse={(item) => act.mutate({ path: 'use', body: { item } })}
          onDrop={(item) => act.mutate({ path: 'drop', body: { item } })}
          onTrack={() => {
            track.reset();
            setPicking(true);
          }}
          tracking={data.tracked?.name ?? null}
          onRadio={() => {
            radio.reset();
            setRadioing(true);
          }}
          primary={me.primaryWeapon}
          onPrimary={
            battle && battle.status !== 'ended'
              ? undefined
              : (weapon) => act.mutate({ path: 'primary', body: { weapon } })
          }
          onScan={
            atBar ? () => act.mutate({ path: 'scan', body: { hotspotId: atBar.id } }) : undefined
          }
          onPlant={
            atBar
              ? (item) => act.mutate({ path: 'plant', body: { hotspotId: atBar.id, item } })
              : undefined
          }
        />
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
