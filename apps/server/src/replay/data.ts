import {
  distanceM,
  trackAt,
  type Award,
  type Circle,
  type Districts,
  type LatLng,
  type PlayerRecap,
  type ReplayInput,
  type ReplayNote,
  type TrackPoint,
} from '@thirsty/core';
import { and, asc, eq, inArray } from 'drizzle-orm';
import { join } from 'node:path';
import { avatarsDir } from '../avatars.js';
import type { Database } from '../db/client.js';
import {
  battleVideos,
  gameBattles,
  gameEvents,
  gameHotspots,
  gameMoments,
  gamePhotos,
  games,
  tributePositions,
  tributes,
  users,
  type Moment,
} from '../db/schema.js';
import { battlesDir } from '../games/battleVideos.js';
import { buildRecap } from '../games/recap.js';

/** Everything the renderer needs. Plain JSON: it goes to another process. */
export interface ReplayJob {
  input: ReplayInput;
  cornucopia: LatLng;
  districts: Districts | null;
  places: {
    kind: 'bar' | 'poi';
    name: string;
    lat: number;
    lng: number;
    radiusM: number;
    /** When it was flattened, if it was. */
    ruinedAt: number | null;
  }[];
  hazards: {
    name: string;
    area: Circle | null;
    district: string | null;
    from: number;
    to: number | null;
  }[];
  airdrops: { lat: number; lng: number; from: number; to: number | null }[];
  /** Profile pictures by tribute id. */
  avatars: Record<number, string>;
  photos: Record<number, { path: string; video: boolean }>;
  /** Filmed fights: the video by battle id. */
  clips: Record<number, string>;
  players: PlayerRecap[];
  awards: Award[];
  /** Where to write the MP4. */
  out: string;
  /** An empty folder for the frames of clips; the server deletes it. */
  temp: string;
}

export async function collectReplay(
  db: Database,
  game: typeof games.$inferSelect,
  photosDir: string,
  out: string,
  temp: string,
): Promise<ReplayJob> {
  const recap = await buildRecap(db, game);
  const rows = await db
    .select({ t: tributes, name: users.displayName, avatar: users.avatar })
    .from(tributes)
    .innerJoin(users, eq(users.id, tributes.userId))
    .where(eq(tributes.gameId, game.id))
    .orderBy(asc(users.displayName));
  const places = await db.select().from(gameHotspots).where(eq(gameHotspots.gameId, game.id));
  const positions = await db
    .select()
    .from(tributePositions)
    .where(eq(tributePositions.gameId, game.id))
    .orderBy(asc(tributePositions.at));
  const photos = await db
    .select()
    .from(gamePhotos)
    .where(eq(gamePhotos.gameId, game.id))
    .orderBy(asc(gamePhotos.createdAt));
  const moments = await db
    .select()
    .from(gameMoments)
    .where(eq(gameMoments.gameId, game.id))
    .orderBy(asc(gameMoments.at), asc(gameMoments.id));
  const battles = await db
    .select()
    .from(gameBattles)
    .where(
      and(
        eq(gameBattles.gameId, game.id),
        inArray(gameBattles.outcome, ['killed', 'fled', 'stopped']),
      ),
    )
    .orderBy(asc(gameBattles.id));
  const videos = await db
    .select()
    .from(battleVideos)
    .where(and(eq(battleVideos.gameId, game.id), eq(battleVideos.status, 'ready')))
    .orderBy(asc(battleVideos.id));
  const fallen = await db
    .select()
    .from(gameEvents)
    .where(and(eq(gameEvents.gameId, game.id), eq(gameEvents.kind, 'fallen')))
    .orderBy(asc(gameEvents.id));

  const start = game.startedAt!.getTime();
  const end = Math.max(start, game.finishedAt!.getTime());

  const tracks = new Map<number, TrackPoint[]>(rows.map(({ t }) => [t.id, []]));
  for (const p of positions) tracks.get(p.tributeId)?.push([p.at.getTime(), p.lat, p.lng]);
  // Games from before positions were kept: from photo to photo, and where they were last seen.
  for (const { t } of rows) {
    const track = tracks.get(t.id)!;
    if (track.length > 0) continue;
    for (const p of photos) {
      const place = p.tributeId === t.id && places.find((h) => h.id === p.hotspotId);
      if (place) track.push([p.createdAt.getTime(), place.lat, place.lng]);
    }
    if (t.lastLat !== null && t.lastLng !== null) {
      const seen = Math.min(end, t.lastSeenAt?.getTime() ?? end);
      if (seen >= (track.at(-1)?.[0] ?? 0)) track.push([seen, t.lastLat, t.lastLng]);
    }
  }
  const spotOf = (tributeId: number, at: number) => trackAt(tracks.get(tributeId) ?? [], at);

  // What the map showed, put back together from when things came and went.
  const zones: ReplayInput['zones'] = [];
  const hazards: ReplayJob['hazards'] = [];
  const airdrops: ReplayJob['airdrops'] = [];
  const strikes = new Map<number, Extract<Moment, { kind: 'airstrike' }> & { at: number }>();
  const open = new Map<string, { to: number | null }>();
  for (const { at: date, moment: m } of moments) {
    const at = date.getTime();
    if (m.kind === 'zone')
      zones.push({ from: m.from, to: m.to, startAt: at, endAt: Date.parse(m.endsAt) });
    else if (m.kind === 'hazard') {
      const h = { name: m.name, area: m.area, district: m.district, from: at, to: null };
      hazards.push(h);
      open.set(`hazard-${m.id}`, h);
    } else if (m.kind === 'airdrop') {
      const drop = { lat: m.lat, lng: m.lng, from: at, to: null };
      airdrops.push(drop);
      open.set(`airdrop-${m.id}`, drop);
    } else if (m.kind === 'airstrike') strikes.set(m.hotspotId, { ...m, at });
    else {
      const what = open.get(`${m.kind === 'hazard_end' ? 'hazard' : 'airdrop'}-${m.id}`);
      if (what) what.to = at;
    }
  }

  /** The place something in the news is about: what appeared on the map around that moment. */
  const near = (list: { from: number }[], at: number) =>
    list.find((x) => Math.abs(x.from - at) < 5000);
  const notes: ReplayNote[] = [];
  for (const h of recap.highlights) {
    const at = Date.parse(h.at);
    const add = (spot: LatLng | null, minor = false) =>
      notes.push({ at, icon: h.icon, text: h.text, spot, minor });
    const whose = h.tributeId !== undefined ? spotOf(h.tributeId, at) : null;
    // Fights, photos and the fallen have scenes of their own; warnings come true (or not) later.
    if (h.kind === 'death') add(whose);
    else if (h.kind === 'sponsor') add(whose, true);
    else if (h.kind === 'trade' || h.kind === 'gamemaker') add(null, true);
    else if (h.kind === 'zone') {
      if (h.text.includes('is closing in')) add(null);
    } else if (h.kind === 'hazard') {
      if (/\bwill\b|\bcleared\b|called off/.test(h.text)) continue;
      const hazard = near(hazards, at) as ReplayJob['hazards'][number] | undefined;
      add(hazard?.area?.center ?? null);
    } else if (h.kind === 'airdrop') {
      if (/is coming|called off/.test(h.text)) continue;
      const drop = near(airdrops, at) as LatLng | undefined;
      add(drop ? { lat: drop.lat, lng: drop.lng } : null, !drop);
    } else if (h.kind === 'airstrike' || h.kind === 'explosion') {
      const strike = [...strikes.values()].find((s) => Math.abs(s.at - at) < 5000);
      // Only the landing: players calling and the Gamemakers ordering it are secrets kept short.
      if (/flattened|exploded/.test(h.text)) add(strike ?? null);
    }
  }

  /** Who fell in a fight fell when it ended, to the millisecond: the film counts on it. */
  const fellIn = new Map(
    battles.flatMap((b) =>
      b.outcome === 'killed' && b.endedAt
        ? [[b.winner === 'attacker' ? b.defenderId : b.attackerId, b.endedAt.getTime()]]
        : [],
    ),
  );
  const diedAt = (t: typeof tributes.$inferSelect) => {
    if (t.alive) return null;
    const died = t.diedAt?.getTime() ?? end;
    const fight = fellIn.get(t.id);
    return Math.min(end, fight !== undefined && Math.abs(fight - died) < 5000 ? fight : died);
  };
  const filmed = new Map(videos.filter((v) => v.file).map((v) => [v.battleId, v.file!]));
  const placeOf = (id: number | null) => places.find((h) => h.id === id);
  return {
    input: {
      name: game.name,
      arenaName: recap.game.arenaName,
      startedAt: start,
      finishedAt: end,
      startZone: game.startZone ?? zones[0]?.from ?? game.zone,
      zones,
      tributes: rows.map(({ t, name }) => ({
        id: t.id,
        name,
        maxHp: t.maxHp,
        diedAt: diedAt(t),
        track: tracks.get(t.id)!,
      })),
      photos: photos.map((p) => {
        const at = p.createdAt.getTime();
        const place = placeOf(p.hotspotId);
        return {
          id: p.id,
          tributeId: p.tributeId,
          at,
          video: p.type.startsWith('video/'),
          where: place ? `at ${place.name}` : p.district ? `in ${p.district}` : null,
          spot: place ? { lat: place.lat, lng: place.lng } : spotOf(p.tributeId, at),
        };
      }),
      fights: battles.map((b) => {
        const at = (b.endedAt ?? b.createdAt).getTime();
        const one = spotOf(b.attackerId, at);
        const two = spotOf(b.defenderId, at);
        // Between the two; when their phones disagree by a lot, where the attacker was.
        const between =
          one && two && distanceM(one, two) < 200
            ? { lat: (one.lat + two.lat) / 2, lng: (one.lng + two.lng) / 2 }
            : (one ?? two);
        return {
          id: b.id,
          attackerId: b.attackerId,
          defenderId: b.defenderId,
          endedAt: at,
          outcome: b.outcome as 'killed' | 'fled' | 'stopped',
          winner: b.winner,
          log: b.log.map(({ side, kind, dice, weapon, damage, hp }) => ({
            side,
            kind,
            dice,
            weapon,
            damage,
            hp,
          })),
          spot: between,
          filmed: filmed.has(b.id),
        };
      }),
      notes,
      fallen: fallen.map((f) => ({
        at: f.createdAt.getTime(),
        names: f.fallen,
        remaining: f.remaining,
      })),
      winners: recap.winners,
      awards: recap.awards.length,
    },
    cornucopia: game.cornucopia,
    districts: game.districts,
    places: places.flatMap((h) =>
      h.kind === 'airdrop'
        ? []
        : [
            {
              kind: h.kind,
              name: h.name.replace(/^Ruin of /, ''),
              lat: h.lat,
              lng: h.lng,
              radiusM: h.radiusM,
              ruinedAt: strikes.get(h.id)?.at ?? (h.ruined ? end : null),
            },
          ],
    ),
    hazards,
    airdrops,
    avatars: Object.fromEntries(
      rows.flatMap(({ t, avatar }) =>
        avatar ? [[t.id, join(avatarsDir(photosDir), avatar)]] : [],
      ),
    ),
    photos: Object.fromEntries(
      photos.map((p) => [
        p.id,
        { path: join(photosDir, p.file), video: p.type.startsWith('video/') },
      ]),
    ),
    clips: Object.fromEntries(
      [...filmed].map(([id, file]) => [id, join(battlesDir(photosDir), file)]),
    ),
    players: recap.players,
    awards: recap.awards,
    out,
    temp,
  };
}
