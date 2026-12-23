import type { Circle, LatLng } from './geo.js';
import { distanceM } from './geo.js';

/** Where a tribute was: [time in ms, lat, lng], oldest first. */
export type TrackPoint = [number, number, number];

export interface ReplayTribute {
  id: number;
  name: string;
  maxHp: number;
  /** When they died (ms); null for survivors. */
  diedAt: number | null;
  track: TrackPoint[];
}

export interface ReplayPhoto {
  id: number;
  tributeId: number;
  at: number;
  video: boolean;
  /** Videos: how long they are, in seconds (0: can't be played, so it's left out). */
  videoS: number;
  /** "at Demo bar East", "in Midtbyen", or null. */
  where: string | null;
  spot: LatLng | null;
}

type Side = 'attacker' | 'defender';

export interface ReplayFight {
  id: number;
  attackerId: number;
  defenderId: number;
  endedAt: number;
  outcome: 'killed' | 'fled' | 'stopped';
  winner: Side | null;
  log: {
    side: Side;
    kind: 'hit' | 'miss' | 'flee' | 'fled';
    dice: [number, number];
    weapon?: string;
    damage?: number;
    hp?: number;
  }[];
  spot: LatLng | null;
  /** Seconds of film of it; 0 when nobody filmed it. */
  filmS: number;
}

/** What's drawn on top of the map while a note is shown. */
export type ReplayEffect =
  /** An airdrop comes down. */
  | { kind: 'drop'; at: LatLng }
  /** A hazard spreads: which one of the game's. */
  | { kind: 'hazard'; index: number }
  /** An explosion; an airstrike's plane flies over first. */
  | { kind: 'blast'; at: LatLng; radiusM: number; plane: boolean }
  | { kind: 'scan'; at: LatLng; radiusM: number }
  /** A mine or spycam is put down. */
  | { kind: 'plant'; at: LatLng; icon: string }
  /** A tracker or radio reaches from one spot to another. */
  | { kind: 'signal'; from: LatLng; to: LatLng };

/** Something that happened, told in one line. */
export interface ReplayNote {
  at: number;
  icon: string;
  text: string;
  spot: LatLng | null;
  /** How far around the spot the camera must show; a street corner when left out. */
  radiusM?: number;
  effect?: ReplayEffect;
  /** Small news (gifts, trades): shares its moment with other small news around the same time. */
  minor: boolean;
}

export interface ReplayInput {
  name: string;
  arenaName: string | null;
  startedAt: number;
  finishedAt: number;
  startZone: Circle;
  /** Every time the zone closed in. */
  zones: { from: Circle; to: Circle; startAt: number; endAt: number }[];
  tributes: ReplayTribute[];
  photos: ReplayPhoto[];
  fights: ReplayFight[];
  notes: ReplayNote[];
  /** The announcements of the fallen. */
  fallen: { at: number; names: string[]; remaining: number | null }[];
  winners: number[];
  awards: number;
}

/** What the camera shows: a circle fitted to the height of the picture. */
export type View = Circle;

/** One part of the video. Everything but `map` stands still in game time, at `at`. */
export type Scene = { durationS: number } & (
  | { kind: 'title' }
  | { kind: 'cast' }
  | { kind: 'chapter'; at: number; title: string; text: string; view: View }
  /** Game time runs from `from` to `to` while the camera travels to `view`. */
  | { kind: 'map'; from: number; to: number; view: View; caption: string | null }
  | {
      kind: 'notes';
      at: number;
      notes: { icon: string; text: string }[];
      effect: ReplayEffect | null;
      view: View;
    }
  /** `clipS`: a video, alone on the screen, plays this long. 0: photos. */
  | {
      kind: 'photos';
      at: number;
      ids: number[];
      more: number;
      where: string | null;
      clipS: number;
      view: View;
    }
  /** `cuts`: the parts of its film that are shown, `clipS` seconds together. */
  | { kind: 'fight'; at: number; id: number; cuts: Cut[]; clipS: number; logS: number; view: View }
  | { kind: 'winner'; at: number }
  | { kind: 'standings' }
  | { kind: 'awards'; page: number }
  | { kind: 'end' }
);

/** Close enough to see a street corner, or a photo's surroundings. */
export const CLOSE_VIEW_M = 320;
/** Photos next to each other on the screen; the rest of a big group is counted. */
export const PHOTOS_SHOWN = 6;
export const AWARDS_PER_PAGE = 6;
/** Part of a video: `s` seconds, `from` seconds into it. */
export interface Cut {
  from: number;
  s: number;
}

const MIN = 60_000;
/** More photo moments than this are put together, so the video doesn't drag on. */
const MAX_PHOTO_MOMENTS = 40;
/** Seconds shown of one uploaded video, and of all of them together (many: less of each). */
const VIDEO_S = { least: 5, most: 20, all: 180 };
/** The same for filmed fights. */
const FILM_S = { least: 12, most: 28, all: 240 };
/** Longer gaps between two fixes: the tribute stands still, then hurries over in the last minute. */
const GAP_MS = 5 * MIN;

const mix = (a: number, b: number, u: number) => a + (b - a) * u;

/** Where a tribute was at `t`, or null when they were never seen. */
export function trackAt(track: TrackPoint[], t: number): LatLng | null {
  const first = track[0];
  if (!first) return null;
  if (t <= first[0]) return { lat: first[1], lng: first[2] };
  let low = 0;
  let high = track.length - 1;
  while (low < high) {
    const middle = Math.ceil((low + high) / 2);
    if (track[middle]![0] <= t) low = middle;
    else high = middle - 1;
  }
  const a = track[low]!;
  const b = track[low + 1];
  if (!b) return { lat: a[1], lng: a[2] };
  const from = b[0] - a[0] > GAP_MS ? b[0] - MIN : a[0];
  const u = Math.max(0, (t - from) / (b[0] - from));
  return { lat: mix(a[1], b[1], u), lng: mix(a[2], b[2], u) };
}

/** The zone as it was at `t`. */
export function replayZone(input: Pick<ReplayInput, 'startZone' | 'zones'>, t: number): Circle {
  let zone = input.startZone;
  for (const z of input.zones) {
    if (t < z.startAt) break;
    const u = z.endAt > z.startAt ? Math.min(1, (t - z.startAt) / (z.endAt - z.startAt)) : 1;
    zone = {
      center: {
        lat: mix(z.from.center.lat, z.to.center.lat, u),
        lng: mix(z.from.center.lng, z.to.center.lng, u),
      },
      radiusM: mix(z.from.radiusM, z.to.radiusM, u),
    };
  }
  return zone;
}

/** Tributes still alive at `t` (at the moment of a death: before it, so the count spoils nothing). */
export const aliveAt = (tributes: Pick<ReplayTribute, 'diedAt'>[], t: number) =>
  tributes.filter((x) => x.diedAt === null || x.diedAt >= t).length;

/** Photos taken near each other in time (and place): one moment in the video. */
export function groupPhotos(photos: ReplayPhoto[]): ReplayPhoto[][] {
  const sorted = [...photos].sort((a, b) => a.at - b.at);
  for (let windowMs = 5 * MIN; ; windowMs *= 2) {
    // The first try keeps places apart; with too many photos only the time counts.
    const strict = windowMs === 5 * MIN;
    const groups: ReplayPhoto[][] = [];
    for (const p of sorted) {
      const group = groups.at(-1);
      const first = group?.[0];
      const together =
        first !== undefined &&
        p.at - first.at <= windowMs &&
        (!strict ||
          (p.where === first.where &&
            (!p.spot || !first.spot || distanceM(p.spot, first.spot) < 150)));
      if (together) group!.push(p);
      else groups.push([p]);
    }
    if (groups.length <= MAX_PHOTO_MOMENTS) return groups;
  }
}

/**
 * What to show of a filmed fight in at most `maxS` seconds: all of it if it fits, else mostly how it
 * began and how it ended, with a glimpse of the middle.
 */
export function fightCuts(filmS: number, maxS: number): Cut[] {
  if (filmS <= 0) return [];
  if (filmS <= maxS) return [{ from: 0, s: filmS }];
  const start = maxS * 0.4;
  const middle = maxS * 0.15;
  const end = maxS * 0.45;
  return [
    { from: 0, s: start },
    { from: (start + filmS - end - middle) / 2, s: middle },
    { from: filmS - end, s: end },
  ];
}

/** Seconds each of `n` videos may take. */
const share = (n: number, { least, most, all }: typeof VIDEO_S) =>
  Math.min(most, Math.max(least, all / Math.max(1, n)));

/** "45 minutes later", "2 hours later". */
function later(ms: number): string {
  const min = Math.round(ms / MIN);
  if (min < 90) return `${min} minutes later`;
  const hours = Math.round(min / 60);
  return `${hours} hours later`;
}

const NUMBERS: Record<number, string> = { 2: 'two', 3: 'three' };

/** Turns a finished game into the scenes of its recap video, in the order things happened. */
export function buildStoryboard(input: ReplayInput): Scene[] {
  const { startedAt: start, finishedAt: end, tributes } = input;
  const overview = (t: number): View => {
    const zone = replayZone(input, t);
    return { center: zone.center, radiusM: zone.radiusM * 1.15 };
  };
  const viewOf = (spot: LatLng | null, t: number, radiusM = 0): View => {
    if (!spot) return overview(t);
    // Something big or far apart may need more than the zone as it is now, never more than the arena.
    if (radiusM > CLOSE_VIEW_M)
      return { center: spot, radiusM: Math.min(radiusM, input.startZone.radiusM * 1.15) };
    return { center: spot, radiusM: Math.min(CLOSE_VIEW_M, overview(t).radiusM) };
  };
  const videos = input.photos.filter((p) => p.video && p.videoS > 0);
  const videoMaxS = share(videos.length, VIDEO_S);
  const filmMaxS = share(input.fights.filter((f) => f.filmS > 0).length, FILM_S);

  /** Everything the film stops for. `rank` orders things that happened at the same moment. */
  const beats: { at: number; rank: number; scenes: Scene[] }[] = [];

  let blood = false;
  const told = new Set<number>();
  /** Opens a chapter when a death leaves the last three or two. */
  const finalFew = (at: number): Scene[] => {
    const left = aliveAt(tributes, at + 1);
    if ((left !== 3 && left !== 2) || left >= tributes.length || told.has(left)) return [];
    told.add(left);
    const names = tributes.filter((t) => t.diedAt === null || t.diedAt > at).map((t) => t.name);
    return [
      {
        kind: 'chapter',
        durationS: 3.5,
        at,
        title: `The final ${NUMBERS[left]}`,
        text: `${names.slice(0, -1).join(', ')} and ${names.at(-1)}`,
        view: overview(at),
      },
    ];
  };

  type Moment =
    | { at: number; fight: ReplayFight }
    | { at: number; note: ReplayNote }
    | { at: number; fallen: ReplayInput['fallen'][number] }
    | { at: number; photos: ReplayPhoto[] };
  const inGame = (at: number) => Math.min(end, Math.max(start, at));
  const moments: Moment[] = [
    ...input.fights.map((fight) => ({ at: inGame(fight.endedAt), fight })),
    ...input.notes.map((note) => ({ at: inGame(note.at), note })),
    ...input.fallen.map((fallen) => ({ at: inGame(fallen.at), fallen })),
    ...groupPhotos(input.photos.filter((p) => !p.video)).map((photos) => ({
      at: inGame(photos[0]!.at),
      photos,
    })),
    // Videos play one at a time: they're heard, too.
    ...videos.map((p) => ({ at: inGame(p.at), photos: [p] })),
  ].sort((a, b) => a.at - b.at);

  /** The small news being collected into one moment. */
  let small: { at: number; notes: { icon: string; text: string }[]; scene: Scene } | null = null;
  for (const m of moments) {
    const { at } = m;
    if ('note' in m && m.note.minor) {
      const line = { icon: m.note.icon, text: m.note.text };
      if (small && at - small.at < 5 * MIN && small.notes.length < 3) {
        small.notes.push(line);
        small.scene.durationS += 0.9;
        continue;
      }
      const notes = [line];
      const scene: Scene = {
        kind: 'notes',
        durationS: 2.4,
        at,
        notes,
        effect: null,
        view: viewOf(m.note.spot, at),
      };
      small = { at, notes, scene };
      beats.push({ at, rank: 1, scenes: [scene] });
    } else if ('note' in m) {
      const { icon, text, spot, radiusM, effect = null } = m.note;
      const died = tributes.some((t) => t.diedAt !== null && Math.abs(t.diedAt - m.note.at) < 1);
      beats.push({
        at,
        rank: 1,
        scenes: [
          {
            kind: 'notes',
            durationS: effect ? 4.5 : 3,
            at,
            notes: [{ icon, text }],
            effect,
            view: viewOf(spot, at, radiusM),
          },
          ...(died ? finalFew(at) : []),
        ],
      });
    } else if ('fight' in m) {
      const { fight } = m;
      const cuts = fightCuts(fight.filmS, filmMaxS);
      const clipS = cuts.reduce((sum, c) => sum + c.s, 0);
      const logS = Math.min(9, Math.max(1.5, fight.log.length * 0.75));
      const first = fight.outcome === 'killed' && !blood;
      if (first) blood = true;
      const view = viewOf(fight.spot, at);
      beats.push({
        at,
        rank: 0,
        scenes: [
          ...(first
            ? [
                {
                  kind: 'chapter' as const,
                  durationS: 2.8,
                  at,
                  title: 'First blood',
                  text: 'The first kill of the games',
                  view,
                },
              ]
            : []),
          {
            kind: 'fight',
            durationS: 1.5 + clipS + logS + 3,
            at,
            id: fight.id,
            cuts,
            clipS,
            logS,
            view,
          },
          ...(fight.outcome === 'killed' ? finalFew(at) : []),
        ],
      });
    } else if ('fallen' in m) {
      const { names, remaining } = m.fallen;
      if (names.length === 0) continue;
      beats.push({
        at,
        rank: 2,
        scenes: [
          {
            kind: 'chapter',
            durationS: 3.2,
            at,
            title: 'The fallen',
            text: names.join(', ') + (remaining !== null ? ` · ${remaining} remain` : ''),
            view: overview(at),
          },
        ],
      });
    } else {
      const { photos } = m;
      const ids = photos.slice(0, PHOTOS_SHOWN).map((p) => p.id);
      const clipS = Math.min(videoMaxS, photos[0]!.videoS);
      const same = photos.every((p) => p.where === photos[0]!.where);
      beats.push({
        at,
        rank: 3,
        scenes: [
          {
            kind: 'photos',
            durationS: clipS > 0 ? Math.max(2, clipS) : 2.4 + 0.7 * ids.length,
            at,
            ids,
            more: photos.length - ids.length,
            where: same ? photos[0]!.where : null,
            clipS,
            view: viewOf(photos[0]!.spot, at),
          },
        ],
      });
    }
  }
  beats.sort((a, b) => a.at - b.at || a.rank - b.rank);

  // The walking in between: long gaps get more time, but far from in proportion.
  const stops = [start, ...beats.map((b) => b.at), end];
  const weights = stops.slice(1).map((at, i) => Math.sqrt(Math.max(0, at - stops[i]!)));
  const total = weights.reduce((a, b) => a + b, 0);
  const budget = Math.min(110, 40 + beats.length * 1.5);
  const travelS = (i: number) =>
    total === 0 ? 1 : Math.min(9, Math.max(1.1, (budget * weights[i]!) / total));

  const firstView = overview(start);
  const scenes: Scene[] = [
    { kind: 'title', durationS: 4.5 },
    { kind: 'cast', durationS: Math.min(8, 3.5 + tributes.length * 0.25) },
    {
      kind: 'chapter',
      durationS: 3.2,
      at: start,
      title: 'Let the games begin',
      text: `${tributes.length} tributes at the cornucopia`,
      view: firstView,
    },
  ];
  const travel = (i: number, view: View) => {
    const from = stops[i]!;
    const to = stops[i + 1]!;
    scenes.push({
      kind: 'map',
      durationS: travelS(i),
      from,
      to,
      view,
      caption: to - from >= 15 * MIN ? later(to - from) : null,
    });
  };
  beats.forEach((beat, i) => {
    const [next] = beat.scenes;
    travel(i, next && 'view' in next ? next.view : overview(beat.at));
    scenes.push(...beat.scenes);
  });
  travel(beats.length, overview(end));
  scenes.push({ kind: 'winner', durationS: 6, at: end });
  scenes.push({ kind: 'standings', durationS: Math.min(10, 4 + tributes.length * 0.35) });
  for (let page = 0; page * AWARDS_PER_PAGE < input.awards; page++)
    scenes.push({ kind: 'awards', durationS: 5.5, page });
  scenes.push({ kind: 'end', durationS: 3 });
  return scenes;
}
