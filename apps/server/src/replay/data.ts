import {
  distanceM,
  districtShapes,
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
import { and, asc, eq, inArray, isNotNull, isNull } from 'drizzle-orm';
import { join } from 'node:path';
import { avatarsDir } from '../avatars.js';
import type { Database } from '../db/client.js';
import {
  battleVideos,
  gameBattles,
  gameEvents,
  gameHazards,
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
import { gadgetNotes, signal, type Planted } from './gadgets.js';

/** Something announced (`warned`, or without warning) that lands at `from`, if it ever does. */
interface Coming {
  warned: number | null;
  /** When it was said to land. */
  due: number | null;
  from: number | null;
  /** When it was gone, or called off. */
  to: number | null;
}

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
  hazards: (Coming & {
    name: string;
    area: Circle | null;
    district: string | null;
  })[];
  airdrops: (Coming & { lat: number; lng: number })[];
  /** Mines and spycams, while they lay there. */
  planted: Planted[];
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

/** How big to draw a hazard from an old game, when only the bar it was near is known. */
const ROUGH_HAZARD_M = 100;

/** A place's name, also once it's a ruin. */
const plain = (name: string) => name.replace(/^Ruin of /, '');

/** A circle around the parts of a district. */
function around(shapes: { outline: LatLng[] }[]): Circle | null {
  const points = shapes.flatMap((s) => s.outline);
  if (points.length === 0) return null;
  const lats = points.map((p) => p.lat);
  const lngs = points.map((p) => p.lng);
  const center = {
    lat: (Math.min(...lats) + Math.max(...lats)) / 2,
    lng: (Math.min(...lngs) + Math.max(...lngs)) / 2,
  };
  return { center, radiusM: Math.max(...points.map((p) => distanceM(center, p))) };
}

/** Lengths of the videos (`videoS`, `filmS`) are 0: the renderer measures them. */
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

  const about = (h: { name: string; area: Circle | null; district: string | null }) => ({
    name: h.name,
    area: h.area,
    district: h.district,
  });
  // What the map showed, put back together from when things came and went.
  const zones: ReplayInput['zones'] = [];
  const hazards: ReplayJob['hazards'] = [];
  const airdrops: ReplayJob['airdrops'] = [];
  const strikes = new Map<number, Extract<Moment, { kind: 'airstrike' }> & { at: number }>();
  const tracked: { at: number; tributeId: number; targetId: number }[] = [];
  const open = new Map<string, Coming>();
  for (const { at: date, moment: m } of moments) {
    const at = date.getTime();
    if (m.kind === 'zone')
      zones.push({ from: m.from, to: m.to, startAt: at, endAt: Date.parse(m.endsAt) });
    else if (m.kind === 'airstrike') strikes.set(m.hotspotId, { ...m, at });
    else if (m.kind === 'track') tracked.push({ at, tributeId: m.tributeId, targetId: m.targetId });
    else if (m.kind === 'hazard' || m.kind === 'airdrop') {
      const known = open.get(`${m.kind}-${m.id}`);
      if (known) known.from = at;
      else {
        const coming = { warned: null, due: null, from: at, to: null };
        open.set(`${m.kind}-${m.id}`, coming);
        if (m.kind === 'hazard') hazards.push(Object.assign(coming, about(m)));
        else airdrops.push(Object.assign(coming, { lat: m.lat, lng: m.lng }));
      }
    } else if (m.kind === 'hazard_warning' || m.kind === 'airdrop_warning') {
      const coming = { warned: at, due: Date.parse(m.landsAt), from: null, to: null };
      if (m.kind === 'hazard_warning') {
        open.set(`hazard-${m.id}`, coming);
        hazards.push(Object.assign(coming, about(m)));
      } else {
        open.set(`airdrop-${m.id}`, coming);
        airdrops.push(Object.assign(coming, { lat: m.lat, lng: m.lng }));
      }
    } else {
      const what = open.get(`${m.kind === 'hazard_end' ? 'hazard' : 'airdrop'}-${m.id}`);
      if (what) what.to = at;
    }
  }

  // Games from before these were kept: what was still on the map when the game ended.
  if (hazards.length === 0) {
    const left = await db.select().from(gameHazards).where(eq(gameHazards.gameId, game.id));
    for (const h of left) {
      const from = h.started ? h.startsAt.getTime() : null;
      hazards.push({ ...about(h), warned: null, due: null, from, to: null });
    }
  }
  if (airdrops.length === 0) {
    for (const h of places) {
      if (h.kind !== 'airdrop' || !h.landed || !h.landsAt) continue;
      const { lat, lng } = h;
      airdrops.push({ lat, lng, warned: null, due: null, from: h.landsAt.getTime(), to: null });
    }
  }
  // For the ones gone by then, the news said roughly where.
  const shapes = districtShapes(game.startZone ?? game.zone, game.districts);
  const said = (
    await db
      .select()
      .from(gameEvents)
      .where(
        and(
          eq(gameEvents.gameId, game.id),
          isNull(gameEvents.tributeId),
          inArray(gameEvents.kind, ['hazard', 'airdrop']),
        ),
      )
      .orderBy(asc(gameEvents.id))
  ).map((e) => ({ at: e.createdAt.getTime(), kind: e.kind, message: e.message ?? '' }));
  /** The latest news up to `at` about `what` that names a place, and that place. */
  const roughly = (kind: 'hazard' | 'airdrop', what: string, at: number) => {
    const known = [
      ...places
        .filter((p) => p.kind !== 'airdrop')
        .map((p) => ({
          name: plain(p.name),
          spot: { lat: p.lat, lng: p.lng },
          words: ['near'],
          district: false,
        })),
      ...(game.districts?.names ?? []).map((d) => ({
        name: d.name,
        spot: d.at,
        words: ['in', 'all of', 'filled'],
        district: true,
      })),
    ].sort((a, b) => b.name.length - a.name.length);
    for (const e of [...said].reverse()) {
      if (e.at > at + 1000 || at - e.at > 65 * 60_000) continue;
      if (e.kind !== kind || !e.message.includes(what)) continue;
      const place = known.find((k) => k.words.some((w) => e.message.includes(`${w} ${k.name}`)));
      if (place) return place;
    }
    return null;
  };

  /** What landed around that moment, each only once: two can land together. */
  const used = new Set<Coming>();
  const landedAt = <T extends Coming>(
    list: T[],
    at: number,
    is: (x: T) => boolean = () => true,
  ) => {
    const found = list
      .filter((x) => x.from !== null && !used.has(x) && Math.abs(x.from - at) < 20_000 && is(x))
      .sort((a, b) => Math.abs(a.from! - at) - Math.abs(b.from! - at))[0];
    if (found) used.add(found);
    return found;
  };
  const notes: ReplayNote[] = [];
  /** When places were flattened, by name. */
  const ruins = new Map<string, number>();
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
      let hazard = landedAt(hazards, at, (x) => h.text.startsWith(x.name));
      if (!hazard) {
        const name = h.text.replace(/( has (arrived|filled)| fills all of | near ).*$/, '');
        const where = roughly('hazard', name, at);
        if (!where) {
          add(null);
          continue;
        }
        const over = said.find((e) => e.at > at && e.message === `The ${name} has cleared.`);
        hazard = {
          ...{ name, warned: null, due: null, from: at, to: over?.at ?? null },
          area: where.district ? null : { center: where.spot, radiusM: ROUGH_HAZARD_M },
          district: where.district ? where.name : null,
        };
        hazards.push(hazard);
      }
      const { district } = hazard;
      const effect = { kind: 'hazard' as const, index: hazards.indexOf(hazard) };
      const area = hazard.area ?? around(shapes.filter((s) => s.name === district));
      notes.push({
        ...{ at: hazard.from!, icon: h.icon, text: h.text, minor: false, effect },
        spot: area?.center ?? null,
        radiusM: area ? area.radiusM * 1.5 : undefined,
      });
    } else if (h.kind === 'airdrop') {
      if (/is coming|called off/.test(h.text)) continue;
      // Fresh supplies at the bars are small news.
      if (!h.text.includes('has landed')) {
        add(null, true);
        continue;
      }
      const drop = landedAt(airdrops, at);
      if (!drop) {
        const where = roughly('airdrop', 'is coming', at);
        const text = where ? `The airdrop has landed near ${where.name}!` : h.text;
        const spot = where?.spot ?? null;
        const effect = spot ? { kind: 'drop' as const, at: spot } : undefined;
        notes.push({ at, icon: h.icon, text, spot, effect, minor: false });
        continue;
      }
      const spot = { lat: drop.lat, lng: drop.lng };
      const effect = { kind: 'drop' as const, at: spot };
      notes.push({ at: drop.from!, icon: h.icon, text: h.text, spot, effect, minor: false });
    } else if (h.kind === 'airstrike' || h.kind === 'explosion') {
      const strike = [...strikes.values()].find((s) => Math.abs(s.at - at) < 5000);
      // Only the landing: players calling and the Gamemakers ordering it are secrets kept short.
      if (!/flattened|exploded/.test(h.text)) continue;
      const place = strike ?? places.find((p) => h.text.includes(plain(p.name)));
      if (!place) {
        add(null);
        continue;
      }
      const spot = { lat: place.lat, lng: place.lng };
      const { radiusM } = place;
      const plane = h.kind === 'airstrike';
      const effect = { kind: 'blast' as const, at: spot, radiusM, plane };
      notes.push({ at, icon: h.icon, text: h.text, spot, effect, minor: false });
      ruins.set(
        plain(places.find((p) => p.lat === place.lat && p.lng === place.lng)?.name ?? ''),
        at,
      );
    }
  }

  // Gadgets were secret while playing: the film tells.
  const names = new Map(rows.map(({ t, name }) => [t.id, name]));
  const nameOf = (id: number) => names.get(id) ?? 'Someone';
  const news = await db
    .select()
    .from(gameEvents)
    .where(
      and(
        eq(gameEvents.gameId, game.id),
        isNotNull(gameEvents.tributeId),
        inArray(gameEvents.kind, ['mine', 'spycam', 'scanner', 'airstrike']),
      ),
    )
    .orderBy(asc(gameEvents.id));
  const gadgets = gadgetNotes(
    news.map((e) => ({
      tributeId: e.tributeId!,
      at: e.createdAt.getTime(),
      kind: e.kind,
      message: e.message ?? '',
    })),
    nameOf,
    (name) => places.find((p) => p.kind !== 'airdrop' && plain(p.name) === name),
    spotOf,
  );
  notes.push(...gadgets.notes);
  for (const { at, tributeId, targetId } of tracked) {
    const from = spotOf(tributeId, at);
    const to = spotOf(targetId, at);
    const text = `${nameOf(tributeId)} is tracking ${nameOf(targetId)}`;
    notes.push(
      from && to
        ? signal(at, '📡', text, from, to)
        : { at, icon: '📡', text, spot: from ?? to, minor: false },
    );
  }
  // An airstrike takes the mines and spycams with it.
  for (const p of gadgets.planted) {
    const place = places.find((h) => h.lat === p.lat && h.lng === p.lng);
    const ruined = place && ruins.get(plain(place.name));
    if (ruined !== undefined && p.to === null && p.from < ruined) p.to = ruined;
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
          videoS: 0,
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
          filmS: 0,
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
              name: plain(h.name),
              lat: h.lat,
              lng: h.lng,
              radiusM: h.radiusM,
              ruinedAt:
                strikes.get(h.id)?.at ?? ruins.get(plain(h.name)) ?? (h.ruined ? end : null),
            },
          ],
    ),
    hazards,
    airdrops,
    planted: gadgets.planted,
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
