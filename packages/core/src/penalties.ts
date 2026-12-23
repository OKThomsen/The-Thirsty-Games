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
  area: Circle;
  damage: number;
  /** Minutes between hits for a tribute who stays inside. */
  intervalMin: number;
}

/** When each source last hurt a tribute: "zone" or "hazard:<id>" → ISO time. */
export type PenaltyLog = Record<string, string>;

export interface Penalty {
  key: string;
  label: string;
  damage: number;
}

export const hazardKey = (id: number) => `hazard:${id}`;

/**
 * Whether a zone hit now is the first since the tribute went outside (not the next in a row), so
 * they are told once and not every ZONE_INTERVAL_S seconds.
 */
export function justLeftZone(log: PenaltyLog, now: Date): boolean {
  const last = log.zone;
  return !last || now.getTime() - new Date(last).getTime() > 3 * ZONE_INTERVAL_S * 1000;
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
): Penalty[] {
  if (!position || now.getTime() - position.seenAt.getTime() > POSITION_FRESH_MS) return [];
  const due = (key: string, intervalMs: number) => {
    const last = log[key];
    return !last || now.getTime() - new Date(last).getTime() >= intervalMs - TIMER_SLACK_MS;
  };
  const penalties: Penalty[] = [];
  if (!insideCircle(position, zone) && due('zone', ZONE_INTERVAL_S * 1000)) {
    penalties.push({ key: 'zone', label: 'Outside the arena', damage: ZONE_DAMAGE });
  }
  for (const hazard of hazards) {
    const key = hazardKey(hazard.id);
    if (insideCircle(position, hazard.area) && due(key, hazard.intervalMin * 60_000)) {
      penalties.push({ key, label: hazard.name, damage: hazard.damage });
    }
  }
  return penalties;
}
