import { useQuery } from '@tanstack/react-query';
import { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router';
import { api } from '../api';
import { useSession } from '../auth';
import { FallenOverlay } from '../components/FallenOverlay';
import {
  Bars,
  BaseMap,
  DistrictLayer,
  Cornucopia,
  FollowZone,
  Hazards,
  TributeMarkers,
  AirstrikeTargets,
  Zone,
} from '../components/GameMap';
import { NextZone, useLiveZone, ZoneCountdown } from '../components/LiveZone';
import { BattleList } from '../components/BattleList';
import { LiveShowcase, LiveStrip, type LiveMediaItem } from '../components/LiveMedia';
import { LiveRoster } from '../components/LiveRoster';
import { News } from '../components/News';
import { ItemGuide } from '../components/ItemGuide';
import { whereTaken } from '../format';
import type { FallenEvent, GameState } from '../types';

/** An announcement this recent still plays when /live is opened. */
const REPLAY_RECENT_MS = 2 * 60 * 1000;

/** Width of the tribute panel on the left (.live-left, 16rem + its margin), kept clear of the zone. */
const LEFT_PANEL_PX = 16 * 16 + 12;

/**
 * Plays each new announcement once. One already there when the page opens plays only if it's
 * just happened (the screen was reloaded mid-announcement).
 */
function useEventToPlay(event: FallenEvent | null | undefined) {
  const shown = useRef<number | null>(null);
  const [playing, setPlaying] = useState<FallenEvent | null>(null);
  useEffect(() => {
    if (event === undefined) return;
    if (shown.current === null) {
      shown.current = event?.id ?? 0;
      if (event && Date.now() - new Date(event.createdAt).getTime() < REPLAY_RECENT_MS)
        setPlaying(event);
      return;
    }
    if (event && event.id > shown.current) {
      shown.current = event.id;
      setPlaying(event);
    }
  }, [event]);
  return { playing, done: () => setPlaying(null) };
}

/**
 * The battle video the gamemaster puts on /live: each new pick plays once. One already picked
 * when the page opens plays only if it was picked in the last couple of minutes.
 */
function useLiveVideo(pick: { id: number; at: string } | null | undefined) {
  const handled = useRef<string | null>(null);
  const [playing, setPlaying] = useState<number | null>(null);
  useEffect(() => {
    if (pick === undefined) return;
    if (handled.current === null) {
      handled.current = pick?.at ?? '';
      if (pick && Date.now() - Date.parse(pick.at) < REPLAY_RECENT_MS) setPlaying(pick.id);
      return;
    }
    if (pick && pick.at !== handled.current) {
      handled.current = pick.at;
      setPlaying(pick.id);
    }
  }, [pick]);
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
 * The gamemaster's TV: the map following the zone, every tribute's health and gear, the truth
 * included (deaths not announced yet are marked), and the photos and videos coming in from the
 * bars. Plays "the fallen" when it's announced.
 */
/** "A vs B" for a battle video. */
function featureCaption(game: GameState, videoId: number) {
  const video = game.battleVideos.find((v) => v.id === videoId);
  const battle = game.battles.find((b) => b.id === video?.battleId);
  return battle ? `${battle.attacker.name} vs ${battle.defender.name}` : 'Battle';
}

export function LivePage() {
  const session = useSession();
  const isGm = session?.role === 'gamemaster';
  const live = useQuery({
    queryKey: ['live'],
    queryFn: () => api<{ game: GameState | null }>('/live/game'),
    enabled: isGm,
  });
  const [showPositions, setShowPositions] = useState(true);
  const [recenter, setRecenter] = useState(0);
  useTick();
  const liveZone = useLiveZone(live.data?.game?.zone, live.data?.game?.zoneShrink);
  const battleVideo = useLiveVideo(
    live.data === undefined ? undefined : (live.data.game?.liveVideo ?? null),
  );
  const { playing, done } = useEventToPlay(
    live.data === undefined ? undefined : (live.data.game?.latestFallen ?? null),
  );

  if (session === undefined) return <main className="center muted">Loading…</main>;
  if (!isGm) {
    return (
      <main className="center">
        <p>Log in as the gamemaster on this screen to show the live view.</p>
        <Link className="button primary" to="/login">
          Log in
        </Link>
      </main>
    );
  }
  const game = live.data?.game;
  if (live.isLoading) return <main className="center muted">Loading…</main>;
  // Between games: what the arena holds, instead of the last game.
  if (!game || game.status !== 'running') return <ItemGuide />;

  const tributes = [...game.tributes].sort(
    (a, b) => Number(b.alive) - Number(a.alive) || b.hp - a.hp || a.name.localeCompare(b.name),
  );
  const alive = tributes.filter((t) => t.alive).length;
  const publicNews = game.news.filter((e) => e.tributeId === null);
  const media: LiveMediaItem[] = game.photos.map((p) => ({
    id: p.id,
    type: p.type,
    createdAt: p.createdAt,
    who: game.tributes.find((t) => t.id === p.tributeId)?.name ?? '?',
    place: whereTaken(game.hotspots.find((h) => h.id === p.hotspotId)?.name, p.district),
  }));
  return (
    <main className="live">
      {playing && <FallenOverlay event={playing} onDone={done} autoCloseMs={12_000} />}
      <div className="live-map-wrap">
        <ZoneCountdown phase={liveZone.phase} className="live-countdown" />
        <BaseMap className="map live-map">
          <FollowZone
            zone={liveZone.current ?? game.zone}
            next={game.zoneShrink?.target}
            recenter={recenter}
            insetLeft={LEFT_PANEL_PX}
          />
          <DistrictLayer area={game.startZone} districts={game.districts} />
          <Zone zone={liveZone.current ?? game.zone} />
          <NextZone shrink={game.zoneShrink} />
          <Hazards hazards={game.hazards} area={game.startZone} districts={game.districts} />
          <Cornucopia position={game.cornucopia} />
          <Bars hotspots={game.hotspots} />
          <AirstrikeTargets
            strikes={game.airstrikes.filter((s) => s.status === 'scheduled')}
            hotspots={game.hotspots}
          />
          {showPositions && (
            <TributeMarkers
              markers={game.tributes.flatMap((t) =>
                t.position
                  ? [
                      {
                        id: t.id,
                        name: t.name,
                        avatar: t.avatar,
                        position: t.position,
                        alive: t.alive,
                      },
                    ]
                  : [],
              )}
            />
          )}
        </BaseMap>
        <aside className="live-left">
          <h1 className="title">{game.name}</h1>
          <p className="live-count">
            <strong>{alive}</strong> of {tributes.length} tributes remain
          </p>
          <LiveRoster tributes={tributes} />
        </aside>
        <div className="live-tools">
          <button className="ghost small" onClick={() => setRecenter((n) => n + 1)}>
            ⌖ Recenter
          </button>
          <button className="ghost small" onClick={() => setShowPositions(!showPositions)}>
            {showPositions ? 'Hide positions' : 'Show positions'}
          </button>
        </div>
        {game.battles.some((x) => x.status !== 'ended') && (
          <aside className="live-corner">
            <h3>⚔ Battles</h3>
            <BattleList battles={game.battles} finished={0} />
          </aside>
        )}
      </div>
      <div className="live-bottom">
        <LiveStrip items={media} />
        <aside className="live-news">
          <h3>News</h3>
          <News news={publicNews} limit={5} />
        </aside>
      </div>
      <LiveShowcase
        items={media}
        feature={
          battleVideo.playing === null
            ? null
            : { id: battleVideo.playing, caption: featureCaption(game, battleVideo.playing) }
        }
        onFeatureDone={battleVideo.done}
      />
    </main>
  );
}
