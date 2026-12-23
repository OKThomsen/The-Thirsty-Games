import { insideCircle, type Circle, type LatLng } from './geo.js';

/** Damage for being outside the play zone, every ZONE_INTERVAL_S seconds. */
export const ZONE_DAMAGE = 1;
export const ZONE_INTERVAL_S = 15;
/**
 * The server checks on a 15 s timer that isn't exact: a hit this much early still counts, or
 * every other one would be skipped.
 */
const TIMER_SLACK_MS = 2000;
/** Positions older than this aren't trusted to hurt anyone. */
export const POSITION_FRESH_MS = 10 * 60 * 1000;

export interface Hazard {
  id: number;
  name: string;
  /** Where it is: a circle, or (with `district`) null. */
  area: Circle | null;
  /** The whole district with this name, or null when it's a circle. */
  district: string | null;
  damage: number;
  /** Seconds between hits for a tribute who stays inside: whole steps of HAZARD_INTERVAL_S. */
  intervalS: number;
  /** When it takes effect; until `started` it's a warning on the map and hurts nobody. */
  startsAt: string;
  started: boolean;
  /** When it clears by itself, or null: it stays until the gamemaster clears it. */
  endsAt: string | null;
}

/** Minutes of warning before a new hazard takes effect, unless the gamemaster changes it. */
export const HAZARD_DELAY_MIN = 2;
export const MAX_HAZARD_DELAY_MIN = 60;
/** The longest a hazard can be set to last (without a duration it lasts until cleared). */
export const MAX_HAZARD_DURATION_MIN = 240;

/** What a new hazard does unless the gamemaster changes it: the same as being outside the zone. */
export const HAZARD_DAMAGE = 1;
export const HAZARD_INTERVAL_S = 15;

/** Whether a tribute is in a hazard. `district`: the name of the district they're in, if any. */
export function insideHazard(
  hazard: Pick<Hazard, 'area' | 'district'>,
  spot: LatLng,
  district: string | null,
): boolean {
  if (hazard.district !== null) return hazard.district === district;
  return hazard.area !== null && insideCircle(spot, hazard.area);
}

/** "every …": 15 → "15 seconds", 60 → "minute", 300 → "5 minutes". */
export function intervalText(seconds: number): string {
  if (seconds % 60 !== 0) return `${seconds} seconds`;
  return seconds === 60 ? 'minute' : `${seconds / 60} minutes`;
}

/**
 * When each source last hurt a tribute: "zone" or "hazard:<id>" → ISO time. A grace period sets
 * that time too; "hit:<source>" is only ever a real hit.
 */
export type PenaltyLog = Record<string, string>;

export interface Penalty {
  key: string;
  label: string;
  damage: number;
  /** The first hit since they went in (or outside the zone), not the next in a row. */
  first: boolean;
}

export const hazardKey = (id: number) => `hazard:${id}`;

const hitKey = (key: string) => `hit:${key}`;
/** A hit this long after the previous one was due starts a new row of hits. */
const ROW_GAP_MS = 30_000;

/** The log after these hits. */
export function recordHits(log: PenaltyLog, hits: readonly Penalty[], now: Date): PenaltyLog {
  const next = { ...log };
  for (const { key } of hits) next[key] = next[hitKey(key)] = now.toISOString();
  return next;
}

/**
 * What hurts a tribute right now: being outside the zone and standing in hazards. Each source
 * hits at most once per its interval; the first hit comes as soon as the tribute is in it.
 */
export function duePenalties(
  position: (LatLng & { seenAt: Date }) | null,
  zone: Circle,
  hazards: readonly Hazard[],
  log: PenaltyLog,
  now: Date,
  /** The name of the district they're in, if any. */
  district: string | null = null,
): Penalty[] {
  if (!position || now.getTime() - position.seenAt.getTime() > POSITION_FRESH_MS) return [];
  const due = (key: string, intervalMs: number) => {
    const last = log[key];
    return !last || now.getTime() - new Date(last).getTime() >= intervalMs - TIMER_SLACK_MS;
  };
  const first = (key: string, intervalMs: number) => {
    const last = log[hitKey(key)];
    return !last || now.getTime() - new Date(last).getTime() > intervalMs + ROW_GAP_MS;
  };
  const penalties: Penalty[] = [];
  if (!insideCircle(position, zone) && due('zone', ZONE_INTERVAL_S * 1000)) {
    penalties.push({
      key: 'zone',
      label: 'Outside the arena',
      damage: ZONE_DAMAGE,
      first: first('zone', ZONE_INTERVAL_S * 1000),
    });
  }
  for (const hazard of hazards) {
    if (!hazard.started) continue;
    const key = hazardKey(hazard.id);
    const intervalMs = hazard.intervalS * 1000;
    if (insideHazard(hazard, position, district) && due(key, intervalMs)) {
      penalties.push({
        key,
        label: hazard.name,
        damage: hazard.damage,
        first: first(key, intervalMs),
      });
    }
  }
  return penalties;
}
