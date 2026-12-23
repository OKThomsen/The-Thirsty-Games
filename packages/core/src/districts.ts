import type { Circle, LatLng } from './geo.js';

/**
 * Districts: named parts of the map (Midtbyen, Eventyrhaven, …). The gamemaster draws lines
 * ("cuts") anywhere, and the zone edge counts as a line too. Every area the lines enclose is a
 * part: a cut across the zone, a closed loop inside or outside it, or lines meeting other lines.
 * Lines that enclose nothing are ignored. A name is put somewhere inside a part; the part takes the
 * name of the first label inside it, so names survive lines being changed, and moving a label
 * moves its text on the map.
 */
export interface DistrictName {
  name: string;
  /** Where the name is written; the part around it gets the name. */
  at: LatLng;
  /** Spots in other parts merged into this district: a part holding one belongs to it too. */
  also?: LatLng[];
  /** Its colour on the maps (#rrggbb); none: one from the default palette. */
  color?: string;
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
  /** Parts lying wholly inside this one, cut out of it. */
  holes: LatLng[][];
}

type Point = { x: number; y: number };

/** How far a cut's open ends are stretched past the line they end on, so they cross it cleanly. */
const REACH_M = 25;
/** A cut's end this close to the zone edge, another cut or its own start is moved onto it. */
export const SNAP_M = 50;
const EPS = 1e-9;
/** Points closer than this are the same point. */
const SAME_M = 0.01;
/** Smaller areas are slivers from lines drawn on top of each other, not parts. */
const MIN_AREA_M2 = 1;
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

function circlePoints(radiusM: number): Point[] {
  return Array.from({ length: CIRCLE_SIDES }, (_, i) => {
    const angle = (2 * Math.PI * i) / CIRCLE_SIDES;
    return { x: Math.cos(angle) * radiusM, y: Math.sin(angle) * radiusM };
  });
}

/** Where segment ab meets cd strictly crossing: the fraction along ab, or null. */
function crossing(a: Point, b: Point, c: Point, d: Point): number | null {
  const r = sub(b, a);
  const s = sub(d, c);
  const denom = cross(r, s);
  if (Math.abs(denom) < EPS) return null;
  const t = cross(sub(c, a), s) / denom;
  const u = cross(sub(c, a), r) / denom;
  return t >= -EPS && t <= 1 + EPS && u >= -EPS && u <= 1 + EPS ? t : null;
}

/** The fraction along ab nearest to p, and how far p is from it. */
function project(a: Point, b: Point, p: Point): { t: number; d: number } {
  const ab = sub(b, a);
  const len2 = ab.x * ab.x + ab.y * ab.y;
  const t =
    len2 === 0 ? 0 : Math.min(1, Math.max(0, ((p.x - a.x) * ab.x + (p.y - a.y) * ab.y) / len2));
  return { t, d: dist(p, lerp(a, b, t)) };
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

/** Signed area: positive when the outline runs anticlockwise. */
function area(poly: Point[]): number {
  let sum = 0;
  for (let i = 0; i < poly.length; i++) sum += cross(poly[i]!, poly[(i + 1) % poly.length]!);
  return sum / 2;
}

/** The nearest point on any of the lines (open polylines unless `closed`). */
function nearestOnLines(lines: { points: Point[]; closed: boolean }[], p: Point) {
  let best = { point: p, d: Infinity };
  for (const { points, closed } of lines) {
    for (let i = 0; i + (closed ? 0 : 1) < points.length; i++) {
      const a = points[i]!;
      const b = points[(i + 1) % points.length]!;
      const { t, d } = project(a, b, p);
      if (d < best.d) best = { point: lerp(a, b, t), d };
    }
  }
  return best;
}

/**
 * The cuts made ready for the map: an end near the zone edge or an earlier cut is moved onto it, a
 * cut ending near its own start is closed into a loop, and open ends are stretched a little so they
 * cross the line they end on.
 */
function prepareCuts(circle: Point[], cuts: Point[][]): Point[][] {
  const lines = [{ points: circle, closed: true }];
  const out: Point[][] = [];
  for (const cut of cuts) {
    if (cut.length < 2) continue;
    const path = [...cut];
    const snap = (p: Point) => {
      const near = nearestOnLines(lines, p);
      return near.d <= SNAP_M ? near.point : p;
    };
    const closed = path.length >= 3 && dist(path[0]!, path[path.length - 1]!) <= SNAP_M;
    path[0] = snap(path[0]!);
    if (closed) path[path.length - 1] = path[0]!;
    else {
      path[path.length - 1] = snap(path[path.length - 1]!);
      const reach = (end: Point, toward: Point) => {
        const d = dist(end, toward);
        return d === 0 ? end : lerp(toward, end, (d + REACH_M) / d);
      };
      path[0] = reach(path[0]!, path[1]!);
      path[path.length - 1] = reach(path[path.length - 1]!, path[path.length - 2]!);
    }
    out.push(path);
    lines.push({ points: path, closed: false });
  }
  return out;
}

interface Face {
  points: Point[];
  area: number;
  component: number;
}

/**
 * Every area the segments enclose. The segments are split where they cross or touch, lines that
 * lead nowhere are pruned, and the faces of what is left are walked with the face on the left:
 * enclosed faces come out anticlockwise (positive area), each connected group's outside clockwise.
 */
function faces(segments: [Point, Point][]) {
  // Split points along each segment: crossings, and ends of other segments lying on it.
  const cuts: number[][] = segments.map(() => [0, 1]);
  for (let i = 0; i < segments.length; i++) {
    const [a, b] = segments[i]!;
    const minX = Math.min(a.x, b.x) - SAME_M;
    const maxX = Math.max(a.x, b.x) + SAME_M;
    const minY = Math.min(a.y, b.y) - SAME_M;
    const maxY = Math.max(a.y, b.y) + SAME_M;
    for (let j = i + 1; j < segments.length; j++) {
      const [c, d] = segments[j]!;
      if (
        Math.max(c.x, d.x) < minX ||
        Math.min(c.x, d.x) > maxX ||
        Math.max(c.y, d.y) < minY ||
        Math.min(c.y, d.y) > maxY
      ) {
        continue;
      }
      const t = crossing(a, b, c, d);
      if (t !== null) {
        cuts[i]!.push(t);
        const u = crossing(c, d, a, b);
        if (u !== null) cuts[j]!.push(u);
      }
      // Touching or lying along each other: ends on the other segment split it.
      for (const p of [c, d]) {
        const near = project(a, b, p);
        if (near.d <= SAME_M) cuts[i]!.push(near.t);
      }
      for (const p of [a, b]) {
        const near = project(c, d, p);
        if (near.d <= SAME_M) cuts[j]!.push(near.t);
      }
    }
  }

  // Nodes: points closer than SAME_M are one (found through a grid of SAME_M cells).
  const nodes: Point[] = [];
  const grid = new Map<string, number[]>();
  const cell = (v: number) => Math.floor(v / SAME_M);
  const nodeAt = (p: Point): number => {
    const cx = cell(p.x);
    const cy = cell(p.y);
    for (let dx = -1; dx <= 1; dx++) {
      for (let dy = -1; dy <= 1; dy++) {
        for (const n of grid.get(`${cx + dx},${cy + dy}`) ?? []) {
          if (dist(nodes[n]!, p) <= SAME_M) return n;
        }
      }
    }
    nodes.push(p);
    const key = `${cx},${cy}`;
    grid.set(key, [...(grid.get(key) ?? []), nodes.length - 1]);
    return nodes.length - 1;
  };

  // Edges between consecutive split points; the same edge twice is one.
  const neighbours = new Map<number, Set<number>>();
  const link = (u: number, v: number) => {
    if (!neighbours.has(u)) neighbours.set(u, new Set());
    neighbours.get(u)!.add(v);
  };
  segments.forEach(([a, b], i) => {
    const ts = [...new Set(cuts[i]!)].sort((x, y) => x - y);
    let prev = nodeAt(lerp(a, b, ts[0]!));
    for (const t of ts.slice(1)) {
      const next = nodeAt(lerp(a, b, t));
      if (next !== prev) {
        link(prev, next);
        link(next, prev);
      }
      prev = next;
    }
  });

  // Prune lines that lead nowhere: they enclose nothing.
  const stack = [...neighbours.keys()].filter((n) => neighbours.get(n)!.size < 2);
  while (stack.length > 0) {
    const n = stack.pop()!;
    const around = neighbours.get(n);
    if (!around) continue;
    neighbours.delete(n);
    for (const m of around) {
      const other = neighbours.get(m);
      if (!other) continue;
      other.delete(n);
      if (other.size < 2) stack.push(m);
    }
  }

  // Neighbours of each node in anticlockwise order.
  const order = new Map<number, number[]>();
  for (const [n, around] of neighbours) {
    const p = nodes[n]!;
    order.set(
      n,
      [...around].sort(
        (x, y) =>
          Math.atan2(nodes[x]!.y - p.y, nodes[x]!.x - p.x) -
          Math.atan2(nodes[y]!.y - p.y, nodes[y]!.x - p.x),
      ),
    );
  }

  // Connected groups, so a group's outside can be told from the holes it makes in others.
  const component = new Map<number, number>();
  let groups = 0;
  for (const start of neighbours.keys()) {
    if (component.has(start)) continue;
    const queue = [start];
    component.set(start, groups);
    while (queue.length > 0) {
      for (const m of neighbours.get(queue.pop()!)!) {
        if (!component.has(m)) {
          component.set(m, groups);
          queue.push(m);
        }
      }
    }
    groups++;
  }
  const seen = new Set<string>();
  const inner: Face[] = [];
  const outer: Face[] = [];
  /** Each kept edge's two sides: the inner face on its left going u→v and v→u (or null). */
  const sides: { a: Point; b: Point; left: Face | null; right: Face | null }[] = [];
  const faceOf = new Map<string, Face>();
  for (const [u, around] of order) {
    for (const v of around) {
      if (seen.has(`${u},${v}`)) continue;
      const ring: number[] = [];
      const keys: string[] = [];
      let [from, to] = [u, v];
      while (!seen.has(`${from},${to}`)) {
        seen.add(`${from},${to}`);
        keys.push(`${from},${to}`);
        ring.push(from);
        // Next: the neighbour of `to` just clockwise of where we came from (keeps the face left).
        const list = order.get(to)!;
        const k = list.indexOf(from);
        [from, to] = [to, list[(k - 1 + list.length) % list.length]!];
      }
      const points = ring.map((n) => nodes[n]!);
      const face = { points, area: area(points), component: component.get(u)! };
      if (face.area > MIN_AREA_M2) {
        inner.push(face);
        for (const key of keys) faceOf.set(key, face);
      } else if (face.area < -MIN_AREA_M2) outer.push(face);
    }
  }
  for (const [u, around] of order) {
    for (const v of around) {
      if (u < v) {
        sides.push({
          a: nodes[u]!,
          b: nodes[v]!,
          left: faceOf.get(`${u},${v}`) ?? null,
          right: faceOf.get(`${v},${u}`) ?? null,
        });
      }
    }
  }
  return { inner, outer, sides };
}

interface Part {
  outline: Point[];
  holes: Point[][];
}

const inside = (p: Point, part: Part) =>
  pointInPolygon(p, part.outline) && !part.holes.some((h) => pointInPolygon(p, h));

/** The parts the segments enclose, each with the holes cut out of it by parts lying inside it. */
function partsOf(segments: [Point, Point][]) {
  const { inner, outer, sides } = faces(segments);
  const holes: Point[][][] = inner.map(() => []);
  // A group's outside lies inside the smallest part of another group around it.
  for (const o of outer) {
    let best = -1;
    inner.forEach((f, i) => {
      if (f.component === o.component || !pointInPolygon(o.points[0]!, f.points)) return;
      if (best === -1 || f.area < inner[best]!.area) best = i;
    });
    if (best !== -1) holes[best]!.push(o.points);
  }
  const parts: Part[] = inner.map((f, i) => ({ outline: f.points, holes: holes[i]! }));
  const partOf = new Map(inner.map((f, i) => [f, parts[i]!]));
  return {
    parts,
    sides: sides.map((s) => ({
      ...s,
      left: s.left ? partOf.get(s.left)! : null,
      right: s.right ? partOf.get(s.right)! : null,
    })),
  };
}

/**
 * The map's parts. A part belongs to the first district whose label, or one of whose merged
 * spots, lies inside it; neighbouring parts of the same district are joined into one.
 */
function parts(area_: Circle, districts: Districts) {
  const proj = projection(area_.center);
  const circle = circlePoints(area_.radiusM);
  const cuts = prepareCuts(
    circle,
    districts.cuts.map((c) => c.map(proj.to)),
  );
  const segments: [Point, Point][] = [];
  for (const line of [[...circle, circle[0]!], ...cuts]) {
    for (let i = 0; i + 1 < line.length; i++) {
      if (dist(line[i]!, line[i + 1]!) > SAME_M) segments.push([line[i]!, line[i + 1]!]);
    }
  }
  const spots = districts.names.map((n) => [n.at, ...(n.also ?? [])].map(proj.to));
  const districtOf = (part: Part) => spots.findIndex((list) => list.some((s) => inside(s, part)));

  const first = partsOf(segments);
  const groups = new Map(first.parts.map((p) => [p, districtOf(p)]));
  const kept = first.sides.filter(
    (s) =>
      !(
        s.left &&
        s.right &&
        groups.get(s.left)! >= 0 &&
        groups.get(s.left) === groups.get(s.right)
      ),
  );
  const result = kept.length === first.sides.length ? first : partsOf(kept.map((s) => [s.a, s.b]));
  return {
    proj,
    parts: result.parts.map((part) => ({ part, index: districtOf(part) })),
  };
}

/** The map cut into its parts, each with the name of the district it belongs to. */
export function districtShapes(
  area_: Circle,
  districts: Districts | null | undefined,
): DistrictShape[] {
  if (!districts || (districts.cuts.length === 0 && districts.names.length === 0)) return [];
  const { proj, parts: all } = parts(area_, districts);
  return all.map(({ part, index }) => ({
    name: index === -1 ? null : districts.names[index]!.name,
    index,
    outline: part.outline.map(proj.from),
    holes: part.holes.map((h) => h.map(proj.from)),
  }));
}

/**
 * Which part a spot is in: the index of its district in `names` (-1: a part with no name), or
 * null outside every part.
 */
export function districtIndexAt(
  area_: Circle,
  districts: Districts | null | undefined,
  spot: LatLng,
): number | null {
  if (!districts) return null;
  const { proj, parts: all } = parts(area_, districts);
  const p = proj.to(spot);
  return all.find(({ part }) => inside(p, part))?.index ?? null;
}

/** The names of the districts that cover part of the map (a name can lie outside every part). */
export function districtNames(area_: Circle, districts: Districts | null | undefined): string[] {
  const names = districtShapes(area_, districts).flatMap((s) => (s.name === null ? [] : [s.name]));
  return [...new Set(names)].sort((a, b) => a.localeCompare(b));
}

/**
 * A clicked point moved onto the zone edge or a cut when it is within `maxM` of one (the arena
 * editor snaps cut points this way, so a cut visibly meets the line it ends on).
 */
export function snapToDistrictLines(
  area_: Circle,
  districts: Districts | null | undefined,
  spot: LatLng,
  maxM: number,
): LatLng {
  const proj = projection(area_.center);
  const lines = [
    { points: circlePoints(area_.radiusM), closed: true },
    ...(districts?.cuts ?? []).map((c) => ({ points: c.map(proj.to), closed: false })),
  ];
  const best = nearestOnLines(lines, proj.to(spot));
  return best.d <= maxM ? proj.from(best.point) : spot;
}

/** The name of the district a spot is in: null outside every part or in a part with no name. */
export function districtAt(
  area_: Circle,
  districts: Districts | null | undefined,
  spot: LatLng,
): string | null {
  if (!districts || districts.names.length === 0) return null;
  const index = districtIndexAt(area_, districts, spot);
  return index === null || index === -1 ? null : districts.names[index]!.name;
}
