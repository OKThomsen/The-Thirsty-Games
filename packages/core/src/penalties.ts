import { insideCircle, type Circle, type LatLng } from './geo.js';

/** Damage for being outside the play zone, every ZONE_INTERVAL_MIN minutes. */
export const ZONE_DAMAGE = 1;
export const ZONE_INTERVAL_MIN = 5;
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
  const due = (key: string, intervalMin: number) => {
    const last = log[key];
    return !last || now.getTime() - new Date(last).getTime() >= intervalMin * 60 * 1000;
  };
  const penalties: Penalty[] = [];
  if (!insideCircle(position, zone) && due('zone', ZONE_INTERVAL_MIN)) {
    penalties.push({ key: 'zone', label: 'Outside the arena', damage: ZONE_DAMAGE });
  }
  for (const hazard of hazards) {
    const key = hazardKey(hazard.id);
    if (insideCircle(position, hazard.area) && due(key, hazard.intervalMin)) {
      penalties.push({ key, label: hazard.name, damage: hazard.damage });
    }
  }
  return penalties;
}
