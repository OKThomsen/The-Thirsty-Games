import { Link } from 'react-router';
import {
  atPlace,
  CACHE_VISIBLE_M,
  MINE,
  districtAt,
  inSlot,
  insideCircle,
  insideHazard,
  intervalText,
  slotOf,
  ZONE_DAMAGE,
  ZONE_INTERVAL_S,
  type LatLng,
} from '@thirsty/core';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useCallback, useEffect, useRef, useState } from 'react';
import { api, ApiError } from '../api';
import { sessionKey, useLogout } from '../auth';
import { Avatar, AvatarPicker } from '../components/AvatarPicker';
import { RadioPicker, TrackerPicker, TrackingCard } from '../components/Tracker';
import { FallenOverlay } from '../components/FallenOverlay';
import {
  Bars,
  Caches,
  BaseMap,
  CenterOn,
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
import { OwnTracksSetup, StillTracking, useTracking } from '../components/OwnTracks';
import { News } from '../components/News';
import { Sheet } from '../components/Sheet';
import { describeItem, errorText, itemIcon, itemName, placeIcon, timeAgo } from '../format';
import type { FallenEvent, GameEvent, MyGame } from '../types';

/** How often the open app sends its GPS position (it reads it continuously). */
const SEND_EVERY_MS = 10_000;

/** What's open over the map; null is just the map. */
type SheetName =
  | 'me'
  | 'news'
  | 'inventory'
  | 'trade'
  | 'track'
  | 'radio'
  | 'fight'
  | 'ground'
  | 'camera'
  | 'owntracks';

/** How long the result of an action stays over the map. */
const NOTICE_MS = 7000;

/** Sends the phone's GPS while the page is open. Returns a status line, and whether it works. */
function useSendPosition(enabled: boolean) {
  const [{ status, ok }, set] = useState({ status: 'Waiting for GPS…', ok: false });
  const lastSent = useRef(0);
  useEffect(() => {
    if (!enabled) return;
    const setStatus = (status: string, ok = false) => set({ status, ok });
    if (!('geolocation' in navigator)) {
      setStatus('This browser has no GPS.');
      return;
    }
    const send = ({ coords }: GeolocationPosition) => {
      lastSent.current = Date.now();
      void api('/me/position', {
        method: 'POST',
        body: { lat: coords.latitude, lng: coords.longitude, accuracyM: coords.accuracy },
      }).catch(() => setStatus('Could not reach the server; retrying.'));
    };
    // Fixes that come too soon wait their turn (the newest one counts): someone who walks up to
    // a place and stands still may not get another.
    let later: ReturnType<typeof setTimeout> | undefined;
    const watch = navigator.geolocation.watchPosition(
      (pos) => {
        setStatus(`GPS ok (±${Math.round(pos.coords.accuracy)} m)`, true);
        clearTimeout(later);
        const wait = lastSent.current + SEND_EVERY_MS - Date.now();
        if (wait <= 0) send(pos);
        else later = setTimeout(() => send(pos), wait);
      },
      (error) =>
        setStatus(
          error.code === error.PERMISSION_DENIED
            ? 'Location is blocked. Allow it in your browser settings.'
            : 'No GPS signal yet.',
        ),
      { enableHighAccuracy: true, maximumAge: 5000, timeout: 30_000 },
    );
    return () => {
      clearTimeout(later);
      navigator.geolocation.clearWatch(watch);
    };
  }, [enabled]);
  return { status, ok };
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
      void api('/me/position', {
        method: 'POST',
        body: { ...point, accuracyM: 5, test: true },
      }).catch(() => {});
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

/** How much news this phone hasn't shown yet. The first visit starts from "now". */
function useUnseenNews(gameId: number | undefined, news: GameEvent[]) {
  const key = `thirsty:seen-news:${gameId}`;
  const [seen, setSeen] = useStoredNumber(key);
  const newest = news[0]?.id ?? 0;
  useEffect(() => {
    if (gameId !== undefined && localStorage.getItem(key) === null) setSeen(newest);
  }, [gameId, key, newest, setSeen]);
  return {
    // Battle results are shown on the battle screen already.
    unread: news.filter((e) => e.id > seen && e.kind !== 'battle').length,
    seen,
    newest,
    markRead: setSeen,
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
  const gps = useSendPosition(game !== null && game.status !== 'finished' && !test.active && alive);
  const tracking = useTracking();
  const [sheet, setSheet] = useState<SheetName | null>(null);
  const closeSheet = useCallback(() => setSheet(null), []);
  // Goes up with each tap on the player's picture: the map moves to where they are.
  const [centered, setCentered] = useState(0);
  // News up to here was read before the board was opened: the rest is marked new on it.
  const [newsSince, setNewsSince] = useState(0);
  const radio = useMutation({
    mutationFn: (hotspotId: number) => api('/me/radio', { method: 'POST', body: { hotspotId } }),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: ['me', 'game'] });
      setNotice('📻 Airstrike requested. The Gamemakers will decide.');
      setSheet(null);
    },
  });
  const radioError =
    radio.error instanceof ApiError
      ? (radio.error.code && errorText[radio.error.code]) || 'Something went wrong.'
      : radio.error
        ? 'Something went wrong.'
        : null;
  const placeName = (id: number) => game?.hotspots.find((h) => h.id === id)?.name ?? 'the bar';
  // Ticks while there's a countdown to an airstrike, a hazard or an airdrop.
  const tick = useNow(
    (data?.airstrikes?.length ?? 0) > 0 ||
      (game?.hazards.some((h) => !h.started || h.endsAt) ?? false) ||
      (game?.hotspots.some((h) => !h.landed) ?? false),
  );
  const track = useMutation({
    mutationFn: (tributeId: number) => api('/me/track', { method: 'POST', body: { tributeId } }),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: ['me', 'game'] });
      setSheet(null);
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
  // Everything on the open board counts as read, also what comes in meanwhile.
  const { seen: newsSeen, newest: newestNews, markRead } = news;
  useEffect(() => {
    if (sheet === 'news' && newestNews > newsSeen) markRead(newestNews);
  }, [sheet, newestNews, newsSeen, markRead]);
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

  // Notices and errors over the map clear themselves.
  const { reset: resetAct } = act;
  useEffect(() => {
    if (!notice && !actError) return;
    const timer = setTimeout(() => {
      setNotice(null);
      resetAct();
    }, NOTICE_MS);
    return () => clearTimeout(timer);
  }, [notice, actError, resetAct]);
  // A trade opens on both phones (unless the player is busy with something else), and closes
  // when it's done or called off.
  const tradeId = data?.trade?.id ?? null;
  const lastTrade = useRef<number | null>(null);
  useEffect(() => {
    const before = lastTrade.current;
    lastTrade.current = tradeId;
    if (tradeId !== null && tradeId !== before)
      setSheet((open) => (open === null || open === 'inventory' ? 'trade' : open));
    if (tradeId === null && before !== null) setSheet((open) => (open === 'trade' ? null : open));
  }, [tradeId]);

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
        <div className="card">
          <h2 className="no-margin">📡 Get ready: tracking</h2>
          <StillTracking />
          <OwnTracksSetup />
        </div>
      </main>
    );
  }

  const running = game.status === 'running';
  const playing = running && me.alive;
  const fighting = battle !== null && battle.status !== 'ended';
  const fresh = me.position && Date.now() - new Date(me.position.seenAt).getTime() < 2 * 60 * 1000;
  const zone = liveZone.current ?? game.zone;
  const outside = me.position && !insideCircle(me.position, zone);
  const outsideNext =
    me.position && game.zoneShrink && !insideCircle(me.position, game.zoneShrink.target);
  // The district the player is in (photos are tagged with it on the server too).
  const district = me.position ? districtAt(game.startZone, game.districts, me.position) : null;
  const inHazards = me.position
    ? game.hazards.filter((h) => insideHazard(h, me.position!, district))
    : [];
  const comingHazards = game.hazards.filter((h) => !h.started);
  // Usually one place; an airdrop can land at a bar, and then it comes first.
  const placesHere =
    running && me.position && fresh
      ? game.hotspots
          .filter((h) => !h.ruined && h.landed && atPlace(me.position!, h))
          .sort((a, b) => Number(b.kind === 'airdrop') - Number(a.kind === 'airdrop'))
      : [];
  /** The bar or point of interest they're at: where they plant, scan and leave things. */
  const atBar = placesHere.find((h) => h.kind !== 'airdrop');
  const needsPhoto = (id: number) => data.photoNeeded?.includes(id) ?? false;
  const photoWanted = placesHere.some((h) => needsPhoto(h.id));
  const falling = game.hotspots.filter((h) => !h.landed && h.landsAt);
  const pendingSwaps = me.pendingItem ? [...new Set(inSlot(me.items, slotOf(me.pendingItem)))] : [];
  const gpsTrouble =
    me.alive && game.status !== 'finished' && !test.active && !gps.ok && !tracking?.working;
  // What the last action did: on the open sheet, or over the map.
  const feedback = (
    <>
      {actError && <p className="error alert">{actError}</p>}
      {notice && !actError && <p className="notice">{notice}</p>}
    </>
  );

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

      <BaseMap className="map player-map">
        <FitZone zone={game.zone} snug />
        <CenterOn spot={me.position} times={centered} />
        <DistrictLayer area={game.startZone} districts={game.districts} />
        <Zone zone={zone} />
        <NextZone shrink={game.zoneShrink} />
        <Hazards hazards={game.hazards} area={game.startZone} districts={game.districts} />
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

      {/* Top left: their picture (tap: the map moves to them) and health (tap: their own page),
          and what needs attention under it. */}
      <div className="hud-top">
        <div className="hud-hp">
          <button
            aria-label="Show where I am"
            onClick={() =>
              me.position ? setCentered((n) => n + 1) : setNotice('📍 No position yet.')
            }
          >
            <Avatar name={name} avatar={avatar} size={34} />
          </button>
          <button aria-label="You and the game" onClick={() => setSheet('me')}>
            <HpBar hp={me.hp} maxHp={me.maxHp} />
          </button>
        </div>
        <div className="hud-alerts">
          {!me.alive && (
            <p className="warning">You have fallen. Join the gamemaster for a drink.</p>
          )}
          {game.status !== 'running' && (
            <p className="notice">
              {game.status === 'setup' ? 'The games have not started yet.' : 'The games are over.'}
            </p>
          )}
          {game.status === 'setup' && tracking && !tracking.setUp && (
            <button className="test-bar" onClick={() => setSheet('owntracks')}>
              📡 Set up tracking before the games start
            </button>
          )}
          {gpsTrouble && <p className="notice">📍 {gps.status}</p>}
          {game.testMode && (
            <button className={`test-bar ${test.active ? 'on' : ''}`} onClick={test.toggle}>
              {test.active ? '🧪 Tap the map to move · use real GPS' : '🧪 Test location: off'}
            </button>
          )}
          <ZoneCountdown phase={liveZone.phase} />
          {playing && outside && (
            <p className="warning">
              ⚠ Outside the arena: −{ZONE_DAMAGE} HP every {ZONE_INTERVAL_S} s. Get back in!
            </p>
          )}
          {playing && !outside && outsideNext && (
            <p className="warning hazard">⭕ You are outside the next zone. Start moving!</p>
          )}
          {playing &&
            comingHazards.map((h) => (
              <p key={h.id} className={`warning ${inHazards.includes(h) ? '' : 'hazard'}`}>
                ☣ {h.name} {h.district === null ? 'strikes' : `fills ${h.district}`} in{' '}
                {clock(Date.parse(h.startsAt) - tick)}
                {inHazards.includes(h) ? '. You are there – get out!' : '.'}
              </p>
            ))}
          {playing &&
            inHazards
              .filter((h) => h.started)
              .map((h) => (
                <p key={h.id} className="warning hazard">
                  ☣ You are in the {h.name}: −{h.damage} HP every {intervalText(h.intervalS)}. Get
                  out!{h.endsAt && ` It clears in ${clock(Date.parse(h.endsAt) - tick)}.`}
                </p>
              ))}
          {playing &&
            falling.map((h) => (
              <p key={h.id} className="notice">
                📦 Airdrop lands in {clock(Date.parse(h.landsAt!) - tick)}
              </p>
            ))}
          {(data.airstrikes ?? []).map((s) => {
            const place = game.hotspots.find((h) => h.id === s.hotspotId);
            const here = atBar?.id === s.hotspotId;
            return (
              <p key={s.hotspotId} className={`warning ${here ? '' : 'hazard'}`}>
                ✈ Airstrike on {place?.name ?? 'a place'} in {clock(Date.parse(s.landsAt) - tick)}
                {here ? '. You are there – get out!' : '.'}
              </p>
            );
          })}
          {me.alive &&
            data.spotted?.map((s) => (
              <p key={s.id} className="notice">
                📹 {s.name} is at {game.hotspots.find((h) => h.id === s.hotspotId)?.name ?? '?'}
              </p>
            ))}
          {sheet === null && feedback}
        </div>
      </div>

      <div className="hud-right">
        <button
          className="hud-button"
          aria-label={`News from the Capitol${news.unread > 0 ? `, ${news.unread} unread` : ''}`}
          onClick={() => {
            setNewsSince(news.seen);
            setSheet('news');
          }}
        >
          📰
          {news.unread > 0 && <span className="hud-badge">{news.unread}</span>}
        </button>
        {playing && (
          <button
            className={`hud-button ${photoWanted ? 'wanted' : ''}`}
            aria-label="Take a photo or video"
            onClick={() => setSheet('camera')}
          >
            📷
          </button>
        )}
      </div>

      {/* What the player can do right where they are. */}
      {playing && (
        <div className="hud-here">
          {data.trade && (
            <button className="primary" onClick={() => setSheet('trade')}>
              🤝 Trade with {data.trade.partner}
            </button>
          )}
          {game.caches.length > 0 && (
            <button onClick={() => setSheet('ground')}>🎒 Items on the ground</button>
          )}
          {placesHere.map((h) => (
            <button key={h.id} onClick={() => setSheet('camera')}>
              {placeIcon(h.kind)} {h.name}
              <span className="small muted">
                {needsPhoto(h.id)
                  ? h.kind === 'poi'
                    ? 'Photo task here'
                    : 'Take a photo to open the loot'
                  : `${h.stock?.length ?? 0} item${h.stock?.length === 1 ? '' : 's'} here`}
              </span>
            </button>
          ))}
        </div>
      )}

      <button
        className="hud-button big hud-bag"
        aria-label="Inventory"
        onClick={() => setSheet('inventory')}
      >
        🎒
      </button>
      {playing && !fighting && (
        <button
          className="hud-button big hud-fight"
          aria-label="Fight a tribute"
          onClick={() => {
            fight.reset();
            setSheet('fight');
          }}
        >
          ⚔️
        </button>
      )}

      {sheet === 'news' && (
        <Sheet title="News from the Capitol" onClose={closeSheet}>
          <News news={game.news} limit={30} isNew={(e) => e.id > newsSince} />
        </Sheet>
      )}

      {sheet === 'inventory' && (
        <Sheet title="Inventory" onClose={closeSheet}>
          {feedback}
          <Inventory
            items={me.items}
            alive={me.alive}
            canUse={running}
            atBar={atBar?.name ?? null}
            onUse={(item) => act.mutate({ path: 'use', body: { item } })}
            onDrop={(item) => act.mutate({ path: 'drop', body: { item } })}
            onTrack={() => {
              track.reset();
              setSheet('track');
            }}
            tracking={data.tracked?.name ?? null}
            onRadio={() => {
              radio.reset();
              setSheet('radio');
            }}
            primary={me.primaryWeapon}
            onPrimary={
              fighting ? undefined : (weapon) => act.mutate({ path: 'primary', body: { weapon } })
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
          {me.alive && data.tracked && <TrackingCard tracked={data.tracked} />}
          {playing && !fighting && (
            <button
              className="primary"
              onClick={() => {
                trading.reset();
                setSheet('trade');
              }}
            >
              🤝 {data.trade ? `Trade with ${data.trade.partner}` : 'Trade with another tribute'}
            </button>
          )}
        </Sheet>
      )}

      {sheet === 'trade' && playing && !fighting && (
        <Sheet title="Trade" onClose={closeSheet}>
          {tradeError && <p className="error alert">{tradeError}</p>}
          {data.trade ? (
            <TradePanel
              trade={data.trade}
              items={me.items}
              busy={trading.isPending}
              onAct={(input) => trading.mutate(input)}
            />
          ) : (
            <StartTrade
              tributes={game.tributes.filter((t) => !t.fallen)}
              busy={trading.isPending}
              onStart={(tributeId) => trading.mutate({ tributeId })}
              onCancel={() => setSheet('inventory')}
            />
          )}
        </Sheet>
      )}

      {sheet === 'track' && playing && !data.tracked && (
        <Sheet title="Tracker" onClose={closeSheet}>
          <TrackerPicker
            tributes={game.tributes}
            busy={track.isPending}
            error={trackError}
            onPick={(tributeId) => track.mutate(tributeId)}
            onCancel={() => setSheet('inventory')}
          />
        </Sheet>
      )}

      {sheet === 'radio' && playing && (
        <Sheet title="Radio" onClose={closeSheet}>
          <RadioPicker
            places={game.hotspots}
            busy={radio.isPending}
            error={radioError}
            onPick={(hotspotId) => radio.mutate(hotspotId)}
            onCancel={() => setSheet('inventory')}
          />
        </Sheet>
      )}

      {sheet === 'fight' && playing && !fighting && (
        <Sheet title="Fight a tribute" onClose={closeSheet}>
          {fightError && <p className="error alert">{fightError}</p>}
          <ChallengeCard
            tributes={game.tributes.filter((t) => !t.fallen)}
            busy={fight.isPending}
            onChallenge={(tributeId) => fight.mutate({ tributeId }, { onSuccess: closeSheet })}
            onCancel={closeSheet}
          />
        </Sheet>
      )}

      {sheet === 'ground' && playing && (
        <Sheet title="On the ground" onClose={closeSheet}>
          {feedback}
          {game.caches.length === 0 && <p className="muted">Nothing left here.</p>}
          {game.caches.map((cache) => (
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
        </Sheet>
      )}

      {sheet === 'camera' && playing && (
        <Sheet title="Photo or video" onClose={closeSheet}>
          {feedback}
          {placesHere.map((h) => (
            <PlaceCard
              key={h.id}
              place={{ ...h, stock: h.stock ?? [] }}
              last={data.photos?.find((ph) => ph.hotspotId === h.id) ?? null}
              needed={needsPhoto(h.id)}
              items={me.items}
              busy={act.isPending}
              onTake={(item, swap) =>
                act.mutate({
                  path: 'take',
                  body: { hotspotId: h.id, item, ...(swap ? { swap } : {}) },
                })
              }
            />
          ))}
          {placesHere.length === 0 && (
            <section className="card">
              <h3>📸 Share the moment</h3>
              <p className="muted small">
                {district ? (
                  <>
                    📍 You are in <strong>{district}</strong>: your photos and videos are tagged
                    with it.
                  </>
                ) : (
                  'Photos and videos can be taken anywhere. The Gamemakers see them all.'
                )}{' '}
                At a bar, point of interest or airdrop, one opens the loot.
              </p>
              <div className="row">
                <CameraButtons
                  hotspotId={null}
                  prominent
                  labels={['Photo', 'Video']}
                  onDone={() => {
                    setNotice(district ? `📸 Shared, tagged 📍 ${district}.` : '📸 Shared.');
                    setSheet((open) => (open === 'camera' ? null : open));
                  }}
                />
              </div>
            </section>
          )}
        </Sheet>
      )}

      {sheet === 'owntracks' && (
        <Sheet title="📡 Tracking" onClose={closeSheet}>
          <OwnTracksSetup />
        </Sheet>
      )}
      {sheet === 'me' && (
        <Sheet title={name} onClose={closeSheet}>
          {picture}
          <p className="remaining-big no-margin">
            <strong>{game.remaining}</strong> of {game.total} tributes remain
          </p>
          <p className="no-margin">
            {game.name} <span className={`badge status-${game.status}`}>{game.status}</span>
          </p>
          <p className="muted small no-margin">
            {test.active ? 'Test location on (real GPS not sent)' : gps.status}
            {me.position && ` · last sent ${timeAgo(me.position.seenAt)} (${me.position.source})`}
          </p>
          <button onClick={() => setSheet('owntracks')}>
            📡 Tracking with a locked phone:{' '}
            {tracking?.working ? '✓ works' : tracking?.setUp ? '⚠ nothing received' : 'set up'}
          </button>
          <div className="row">
            <Link className="button" to="/games">
              🏆 Past games
            </Link>
            <button onClick={() => logout.mutate()}>Log out</button>
          </div>
        </Sheet>
      )}
    </main>
  );
}
