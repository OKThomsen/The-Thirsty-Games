import type { Circle, LatLng } from './geo.js';

/**
 * Districts: the arena circle cut into named parts (Midtbyen, Eventyrhaven, …). The gamemaster
 * draws cuts, each a line of points from the circle's edge to the edge (or to another cut), and
 * puts a name somewhere inside each part. A part takes the name of the first label inside it, so
 * names survive cuts being changed, and moving a label moves its text on the map.
 */
export interface DistrictName {
  name: string;
  /** Where the name is written; the part around it gets the name. */
  at: LatLng;
}

export interface Districts {
  cuts: LatLng[][];
  names: DistrictName[];
}

export const MAX_CUTS = 30;
export const MAX_CUT_POINTS = 50;
export const MAX_DISTRICT_NAMES = 30;

/** A district part: its outline and the name it got (null: no label inside it). */
export interface DistrictShape {
  name: string | null;
  /** Index of its label in `names` (for colours), or -1. */
  index: number;
  outline: LatLng[];
}

type Point = { x: number; y: number };

/** How far a cut's ends are stretched past the line they end on, so they cross it cleanly. */
const REACH_M = 25;
/** A cut's end this close to the zone edge or another cut is moved onto it. */
export const SNAP_M = 50;
const EPS = 1e-6;
/** Points around the circle. */
const CIRCLE_SIDES = 120;

/** Flat metres around the circle's centre: plenty exact for a city. */
function projection(center: LatLng) {
  const kx = 111_320 * Math.cos((center.lat * Math.PI) / 180);
  const ky = 110_540;
  return {
    to: (p: LatLng): Point => ({ x: (p.lng - center.lng) * kx, y: (p.lat - center.lat) * ky }),
    from: (p: Point): LatLng => ({ lat: center.lat + p.y / ky, lng: center.lng + p.x / kx }),
  };
}

const sub = (a: Point, b: Point): Point => ({ x: a.x - b.x, y: a.y - b.y });
const cross = (a: Point, b: Point) => a.x * b.y - a.y * b.x;
const lerp = (a: Point, b: Point, t: number): Point => ({
  x: a.x + (b.x - a.x) * t,
  y: a.y + (b.y - a.y) * t,
});
const dist = (a: Point, b: Point) => Math.hypot(a.x - b.x, a.y - b.y);

/** Where segments ab and cd cross: the fractions along each, or null. */
function intersect(a: Point, b: Point, c: Point, d: Point): { t: number; u: number } | null {
  const r = sub(b, a);
  const s = sub(d, c);
  const denom = cross(r, s);
  if (Math.abs(denom) < EPS) return null;
  const t = cross(sub(c, a), s) / denom;
  const u = cross(sub(c, a), r) / denom;
  return t >= -EPS && t <= 1 + EPS && u >= -EPS && u <= 1 + EPS ? { t, u } : null;
}

function pointInPolygon(p: Point, poly: Point[]): boolean {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const a = poly[i]!;
    const b = poly[j]!;
    if (a.y > p.y !== b.y > p.y && p.x < ((b.x - a.x) * (p.y - a.y)) / (b.y - a.y) + a.x) {
      inside = !inside;
    }
  }
  return inside;
}

/** The nearest point on any part's outline, and how far away it is. */
function nearestOnOutlines(parts: Point[][], p: Point): { point: Point; d: number } {
  let best = { point: p, d: Infinity };
  for (const poly of parts) {
    for (let i = 0; i < poly.length; i++) {
      const a = poly[i]!;
      const b = poly[(i + 1) % poly.length]!;
      const ab = sub(b, a);
      const len2 = ab.x * ab.x + ab.y * ab.y;
      const t =
        len2 === 0 ? 0 : Math.min(1, Math.max(0, ((p.x - a.x) * ab.x + (p.y - a.y) * ab.y) / len2));
      const q = lerp(a, b, t);
      const d = dist(p, q);
      if (d < best.d) best = { point: q, d };
    }
  }
  return best;
}

/** A cut whose ends, when near a line (the zone edge or an earlier cut), are moved onto it. */
function snapEnds(parts: Point[][], path: Point[]): Point[] {
  const snap = (p: Point) => {
    const near = nearestOnOutlines(parts, p);
    return near.d <= SNAP_M ? near.point : p;
  };
  return [snap(path[0]!), ...path.slice(1, -1), snap(path[path.length - 1]!)];
}

/** Where on the outline a point lies: edge index plus the fraction along it. */
function outlinePosition(poly: Point[], p: Point): number {
  let best = { d: Infinity, pos: 0 };
  for (let i = 0; i < poly.length; i++) {
    const a = poly[i]!;
    const b = poly[(i + 1) % poly.length]!;
    const ab = sub(b, a);
    const len2 = ab.x * ab.x + ab.y * ab.y;
    const t =
      len2 === 0 ? 0 : Math.min(1, Math.max(0, ((p.x - a.x) * ab.x + (p.y - a.y) * ab.y) / len2));
    const d = dist(p, lerp(a, b, t));
    if (d < best.d) best = { d, pos: i + t };
  }
  return best.pos;
}

/** The outline's corners met walking forward from position `from` to `to`. */
function walk(poly: Point[], from: number, to: number): Point[] {
  const n = poly.length;
  const end = to > from ? to : to + n;
  const out: Point[] = [];
  for (let k = Math.floor(from) + 1; k < end - EPS; k++) out.push(poly[k % n]!);
  return out;
}

/** Drops points on top of their neighbour. */
function tidy(poly: Point[]): Point[] {
  return poly.filter((p, i) => dist(p, poly[(i + 1) % poly.length]!) > 0.01);
}

/** Splits a part in two along a path whose ends lie on its outline and whose middle is inside. */
function split(poly: Point[], path: Point[]): [Point[], Point[]] | null {
  const from = outlinePosition(poly, path[0]!);
  const to = outlinePosition(poly, path[path.length - 1]!);
  if (Math.abs(from - to) < EPS) return null;
  const a = tidy([...path, ...walk(poly, to, from)]);
  const b = tidy([...[...path].reverse(), ...walk(poly, from, to)]);
  return a.length >= 3 && b.length >= 3 ? [a, b] : null;
}

/** The point at `t` along a path (segment index plus fraction). */
const pathAt = (path: Point[], t: number): Point => {
  const i = Math.min(Math.floor(t), path.length - 2);
  return lerp(path[i]!, path[i + 1]!, t - i);
};

/** A cut with both ends stretched outward a little. */
function stretch(path: Point[]): Point[] {
  if (path.length < 2) return path;
  const out = [...path];
  const reach = (end: Point, toward: Point) => {
    const d = dist(end, toward);
    return d === 0 ? end : lerp(toward, end, (d + REACH_M) / d);
  };
  out[0] = reach(path[0]!, path[1]!);
  out[out.length - 1] = reach(path[path.length - 1]!, path[path.length - 2]!);
  return out;
}

/** Cuts the parts along one path: every stretch of it that crosses a part from side to side. */
function cutAlong(parts: Point[][], path: Point[]): Point[][] {
  // Where the path crosses any part's outline, in order along the path.
  const hits: number[] = [];
  for (const poly of parts) {
    for (let i = 0; i < poly.length; i++) {
      const c = poly[i]!;
      const d = poly[(i + 1) % poly.length]!;
      for (let s = 0; s + 1 < path.length; s++) {
        const hit = intersect(path[s]!, path[s + 1]!, c, d);
        if (hit) hits.push(s + hit.t);
      }
    }
  }
  hits.sort((x, y) => x - y);
  const stops = hits.filter(
    (t, i) => i === 0 || dist(pathAt(path, t), pathAt(path, hits[i - 1]!)) > 0.05,
  );
  let result = parts;
  for (let k = 0; k + 1 < stops.length; k++) {
    const t0 = stops[k]!;
    const t1 = stops[k + 1]!;
    const middle = pathAt(path, (t0 + t1) / 2);
    const index = result.findIndex((poly) => pointInPolygon(middle, poly));
    if (index === -1) continue;
    const piece = [
      pathAt(path, t0),
      ...path.slice(Math.floor(t0) + 1, Math.ceil(t1)),
      pathAt(path, t1),
    ];
    const halves = split(result[index]!, piece);
    if (halves) result = [...result.slice(0, index), ...halves, ...result.slice(index + 1)];
  }
  return result;
}

/** The arena cut into its parts, each with the name of the label inside it. */
export function districtShapes(
  area: Circle,
  districts: Districts | null | undefined,
): DistrictShape[] {
  if (!districts || (districts.cuts.length === 0 && districts.names.length === 0)) return [];
  const proj = projection(area.center);
  const circle: Point[] = Array.from({ length: CIRCLE_SIDES }, (_, i) => {
    const angle = (2 * Math.PI * i) / CIRCLE_SIDES;
    return { x: Math.cos(angle) * area.radiusM, y: Math.sin(angle) * area.radiusM };
  });
  let parts = [circle];
  for (const cut of districts.cuts) {
    if (cut.length >= 2) parts = cutAlong(parts, stretch(snapEnds(parts, cut.map(proj.to))));
  }
  const labels = districts.names.map((n) => proj.to(n.at));
  return parts.map((poly) => {
    const index = labels.findIndex((l) => pointInPolygon(l, poly));
    return {
      name: index === -1 ? null : districts.names[index]!.name,
      index,
      outline: poly.map(proj.from),
    };
  });
}

/**
 * A clicked point moved onto the zone edge or a cut when it is within `maxM` of one (the arena
 * editor snaps cut points this way, so a cut visibly meets the line it ends on).
 */
export function snapToDistrictLines(
  area: Circle,
  districts: Districts | null | undefined,
  spot: LatLng,
  maxM: number,
): LatLng {
  const proj = projection(area.center);
  const circle: Point[] = Array.from({ length: CIRCLE_SIDES }, (_, i) => {
    const angle = (2 * Math.PI * i) / CIRCLE_SIDES;
    return { x: Math.cos(angle) * area.radiusM, y: Math.sin(angle) * area.radiusM };
  });
  const lines = [circle, ...(districts?.cuts ?? []).map((c) => c.map(proj.to))];
  const p = proj.to(spot);
  let best = { point: p, d: Infinity };
  for (const line of lines) {
    // A cut is an open line: its last point doesn't join back to its first.
    const closed = line === circle;
    for (let i = 0; i + (closed ? 0 : 1) < line.length; i++) {
      const near = nearestOnOutlines([[line[i]!, line[(i + 1) % line.length]!]], p);
      if (near.d < best.d) best = near;
    }
  }
  return best.d <= maxM ? proj.from(best.point) : spot;
}

/** The name of the district a spot is in: null outside the arena or in a part with no name. */
export function districtAt(
  area: Circle,
  districts: Districts | null | undefined,
  spot: LatLng,
): string | null {
  const proj = projection(area.center);
  const p = proj.to(spot);
  for (const shape of districtShapes(area, districts)) {
    if (shape.name && pointInPolygon(p, shape.outline.map(proj.to))) return shape.name;
  }
  return null;
}
