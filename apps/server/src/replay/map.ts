import {
  distanceM,
  districtShapes,
  trackAt,
  replayZone,
  type Circle,
  type LatLng,
  type ReplayEffect,
  type View,
} from '@thirsty/core';
import {
  createCanvas,
  loadImage,
  type Canvas,
  type Image,
  type SKRSContext2D,
} from '@napi-rs/canvas';
import type { ReplayJob } from './data.js';
import { circlePicture, H, label, W, type Look } from './draw.js';

const TILES =
  'https://server.arcgisonline.com/ArcGIS/rest/services/Canvas/World_Dark_Gray_Base/MapServer/tile';
export const ATTRIBUTION = 'Tiles © Esri — Esri, HERE, Garmin, © OpenStreetMap contributors';
const TILE = 256;
const MAX_ZOOM = 16;
/** The biggest picture the whole map is kept in. */
const MAX_BASE_PX = 5120;
const EARTH_M = 40_075_016.7;

type Point = { x: number; y: number };

/** Web Mercator: a spot in pixels at a zoom level. */
function mercator(p: LatLng, zoom: number): Point {
  const size = TILE * 2 ** zoom;
  const sin = Math.sin((p.lat * Math.PI) / 180);
  return {
    x: ((p.lng + 180) / 360) * size,
    y: (0.5 - Math.log((1 + sin) / (1 - sin)) / (4 * Math.PI)) * size,
  };
}

export interface GameMap {
  draw(ctx: SKRSContext2D, t: number, view: View): void;
  /** What happens in a note, `u` seconds into its scene, on top of the map drawn with `view`. */
  effect(ctx: SKRSContext2D, view: View, effect: ReplayEffect, u: number): void;
  /** Whether any of the background could be loaded. */
  tiles: number;
}

/** The arena's map with everything on it, ready to be drawn at any time and from any height. */
export async function loadMap(job: ReplayJob, look: Look): Promise<GameMap> {
  const { input } = job;
  const area = input.startZone;
  // The picture is wider than it is high, so the widest view shows this much to each side.
  const reachM = area.radiusM * 1.2 * (W / H);
  const metresPerPx = (zoom: number) =>
    (EARTH_M * Math.cos((area.center.lat * Math.PI) / 180)) / (TILE * 2 ** zoom);
  let zoom = MAX_ZOOM;
  while (zoom > 2 && (2 * reachM) / metresPerPx(zoom) > MAX_BASE_PX) zoom--;
  const middle = mercator(area.center, zoom);
  const half = Math.ceil(reachM / metresPerPx(zoom));
  const halfHeight = Math.ceil((area.radiusM * 1.5) / metresPerPx(zoom));
  const origin = { x: Math.floor(middle.x - half), y: Math.floor(middle.y - halfHeight) };
  const base = createCanvas(2 * half, 2 * halfHeight);
  const tiles = await drawTiles(base, origin, zoom);
  const toBase = (p: LatLng): Point => {
    const m = mercator(p, zoom);
    return { x: m.x - origin.x, y: m.y - origin.y };
  };
  const shapes = districtShapes(area, job.districts);
  /** 1 / metres per pixel of the base map. */
  const perM = 1 / metresPerPx(zoom);

  /** How a view puts the map on the screen. */
  const project = (ctx: SKRSContext2D, view: View) => {
    const k = H / 2 / (view.radiusM * perM);
    const c = toBase(view.center);
    const at = (p: LatLng): Point => {
      const b = toBase(p);
      return { x: (b.x - c.x) * k + W / 2, y: (b.y - c.y) * k + H / 2 };
    };
    const px = (m: number) => m * perM * k;
    const line = (points: LatLng[], close = true) => {
      points.forEach((p, i) => {
        const q = at(p);
        if (i === 0) ctx.moveTo(q.x, q.y);
        else ctx.lineTo(q.x, q.y);
      });
      if (close) ctx.closePath();
    };
    const circle = (z: Circle) => {
      const q = at(z.center);
      ctx.moveTo(q.x + px(z.radiusM), q.y);
      ctx.arc(q.x, q.y, px(z.radiusM), 0, 2 * Math.PI);
    };
    /** Everywhere a hazard is. */
    const hazardArea = (h: ReplayJob['hazards'][number]) => {
      if (h.area) circle(h.area);
      else
        for (const s of shapes)
          if (s.name === h.district) {
            line(s.outline);
            for (const hole of s.holes) line(hole);
          }
    };
    const mark = (q: Point, icon: string, size: number) => {
      ctx.font = look.font(size);
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillStyle = 'white';
      ctx.fillText(icon, q.x, q.y);
    };
    /** Mines and spycams are dark: on a light disc. */
    const gadget = (q: Point, icon: string, size: number) => {
      ctx.beginPath();
      ctx.arc(q.x, q.y, size * 0.8, 0, 2 * Math.PI);
      ctx.fillStyle = '#f3ead6';
      ctx.fill();
      mark(q, icon, size);
    };
    return { k, c, at, px, line, circle, hazardArea, mark, gadget };
  };

  const hazardSpot = (h: ReplayJob['hazards'][number]) =>
    h.area?.center ?? job.districts?.names.find((n) => n.name === h.district)?.at;

  const draw = (ctx: SKRSContext2D, t: number, view: View) => {
    const { k, c, at, px, line, circle, hazardArea, mark, gadget } = project(ctx, view);
    ctx.fillStyle = '#232227';
    ctx.fillRect(0, 0, W, H);
    ctx.drawImage(base, W / 2 - c.x * k, H / 2 - c.y * k, base.width * k, base.height * k);

    for (const s of shapes) {
      if (s.name === null) continue;
      ctx.beginPath();
      line(s.outline);
      for (const hole of s.holes) line(hole);
      ctx.fillStyle = look.district(s.index, 0.1);
      ctx.fill('evenodd');
      ctx.strokeStyle = look.district(s.index, 0.45);
      ctx.lineWidth = 1.5;
      ctx.stroke();
    }

    // Outside the zone it's red.
    const zone = replayZone(input, t);
    ctx.beginPath();
    ctx.rect(0, 0, W, H);
    circle(zone);
    ctx.fillStyle = 'rgba(150, 20, 20, 0.28)';
    ctx.fill('evenodd');
    ctx.beginPath();
    circle(zone);
    ctx.strokeStyle = '#ff5a3c';
    ctx.lineWidth = 3;
    ctx.stroke();

    for (const h of job.hazards) {
      const state = stateOf(h, t);
      if (!state) continue;
      ctx.beginPath();
      hazardArea(h);
      if (state === 'landed') {
        // A whole district stays readable; a small cloud must stand out from far away.
        ctx.fillStyle = `rgba(155, 61, 255, ${h.area ? 0.5 : 0.32})`;
        ctx.fill('evenodd');
      } else ctx.setLineDash([10, 8]);
      ctx.strokeStyle = '#c48bff';
      ctx.lineWidth = 3;
      ctx.stroke();
      ctx.setLineDash([]);
      const spot = hazardSpot(h);
      const words = `☣ ${h.name}${state === 'coming' ? countdown(h.due, t) : ''}`;
      // Under a circle, so the label doesn't hide it.
      const under = h.area ? px(h.area.radiusM) + 16 : 0;
      if (spot) label(ctx, words, at(spot).x, at(spot).y + under, { size: 17, color: '#dcc2ff' });
    }

    const close = view.radiusM < 700;
    mark(at(job.cornucopia), '🏛️', 30);
    for (const p of job.places) {
      const ruined = p.ruinedAt !== null && t > p.ruinedAt + 1;
      ctx.beginPath();
      circle({ center: p, radiusM: p.radiusM });
      ctx.fillStyle = ruined ? 'rgba(120,120,120,0.2)' : 'rgba(224, 128, 58, 0.16)';
      ctx.fill();
      mark(at(p), ruined ? '🏚️' : p.kind === 'poi' ? '📸' : '🍺', close ? 30 : 22);
      if (close) label(ctx, p.name, at(p).x, at(p).y + 30, { size: 15, color: '#e8d9c0' });
    }
    // Mines and spycams lie around their place, next to each other.
    const lying = new Map<string, number>();
    for (const p of job.planted) {
      if (t <= p.from + 1 || (p.to !== null && t >= p.to)) continue;
      const key = `${p.lat},${p.lng}`;
      const n = lying.get(key) ?? 0;
      lying.set(key, n + 1);
      const q = at(p);
      const step = close ? 32 : 20;
      gadget({ x: q.x + step + n * step, y: q.y - step * 0.7 }, p.icon, close ? 18 : 11);
    }
    // Every photo so far leaves a dot where it was taken.
    for (const p of input.photos) {
      if (p.at > t || !p.spot) continue;
      const q = at(p.spot);
      ctx.beginPath();
      ctx.arc(q.x, q.y, 4, 0, 2 * Math.PI);
      ctx.fillStyle = 'rgba(255, 233, 160, 0.9)';
      ctx.fill();
    }

    // The last stretch each of them walked.
    const trailMs = Math.max(4 * 60_000, (input.finishedAt - input.startedAt) * 0.06);
    const markers: { id: number; name: string; at: Point }[] = [];
    for (const [i, who] of input.tributes.entries()) {
      const dead = who.diedAt !== null && t > who.diedAt;
      const spot = trackAt(who.track, dead ? who.diedAt! : t);
      if (!spot) continue;
      const q = at(spot);
      if (dead) {
        ctx.globalAlpha = 0.85;
        mark(q, '☠', 24);
        ctx.globalAlpha = 1;
        if (close) label(ctx, who.name, q.x, q.y + 24, { size: 14, color: '#aaa' });
        continue;
      }
      const steps = 24;
      ctx.lineCap = 'round';
      ctx.lineWidth = 4;
      ctx.strokeStyle = look.tribute(i);
      let from = trackAt(who.track, t - trailMs)!;
      for (let s = 1; s <= steps; s++) {
        const to = trackAt(who.track, t - trailMs * (1 - s / steps))!;
        if (distanceM(from, to) > 1) {
          ctx.globalAlpha = (0.75 * s) / steps;
          ctx.beginPath();
          line([from, to], false);
          ctx.stroke();
        }
        from = to;
      }
      ctx.globalAlpha = 1;
      markers.push({ id: who.id, name: who.name, at: q });
    }
    // Tributes standing together are spread around their spot, so everyone can be seen.
    const size = close ? 27 : 21;
    const left = [...markers];
    while (left.length > 0) {
      const first = left.shift()!;
      const group = [first];
      for (let i = left.length - 1; i >= 0; i--) {
        const m = left[i]!;
        if (Math.hypot(m.at.x - first.at.x, m.at.y - first.at.y) < size * 1.5)
          group.push(...left.splice(i, 1));
      }
      group.sort((a, b) => a.id - b.id);
      const ring = group.length === 1 ? 0 : (size * 1.1) / Math.sin(Math.PI / group.length);
      group.forEach((m, i) => {
        const angle = (2 * Math.PI * i) / group.length - Math.PI / 2;
        const x = first.at.x + Math.cos(angle) * ring;
        const y = first.at.y + Math.sin(angle) * ring;
        circlePicture(ctx, look.face(m.id), x, y, size, look.tributeById(m.id));
        label(ctx, m.name, x, y + size + 11, { size: close ? 15 : 13 });
      });
    }
    // On top of everyone: they all want to be standing there.
    for (const d of job.airdrops) {
      const state = stateOf(d, t);
      if (!state) continue;
      const q = at(d);
      ctx.beginPath();
      ctx.arc(q.x, q.y, 30, 0, 2 * Math.PI);
      ctx.fillStyle = 'rgba(255, 210, 63, 0.22)';
      ctx.fill();
      if (state === 'coming') ctx.setLineDash([7, 6]);
      ctx.strokeStyle = '#ffd23f';
      ctx.lineWidth = 3;
      ctx.stroke();
      ctx.setLineDash([]);
      mark(q, state === 'coming' ? '🪂' : '📦', 32);
      const words = `Airdrop${state === 'coming' ? countdown(d.due, t) : ''}`;
      label(ctx, words, q.x, q.y - 44, { size: 15, color: '#ffe9a0' });
    }
  };

  const effect = (ctx: SKRSContext2D, view: View, e: ReplayEffect, u: number) => {
    const { at, px, hazardArea, mark, gadget } = project(ctx, view);
    const full = ctx.globalAlpha;
    /** Rings running outwards from a spot, one after the other, from `since` on. */
    const rings = (q: Point, reach: number, color: string, since: number, everyS = 0.9) => {
      ctx.strokeStyle = color;
      ctx.lineWidth = 4;
      for (let n = 0; n < 6; n++) {
        const p = (u - since - n * everyS) / 1.6;
        if (p <= 0 || p >= 1) continue;
        ctx.globalAlpha = full * (1 - p);
        ctx.beginPath();
        ctx.arc(q.x, q.y, Math.max(1, reach * p), 0, 2 * Math.PI);
        ctx.stroke();
      }
      ctx.globalAlpha = full;
    };

    if (e.kind === 'drop') {
      const q = at(e.at);
      const p = clamp((u - 0.5) / 1.7);
      const down = 1 - (1 - p) ** 2;
      const x = q.x + Math.sin(u * 3) * 26 * (1 - down);
      const y = q.y - (1 - down) * (q.y + 90);
      // Where it's going to be.
      ctx.setLineDash(p < 1 ? [9, 7] : []);
      ctx.strokeStyle = '#ffd23f';
      ctx.lineWidth = 4;
      ctx.beginPath();
      ctx.arc(q.x, q.y, 46, 0, 2 * Math.PI);
      ctx.stroke();
      ctx.setLineDash([]);
      ctx.fillStyle = `rgba(255, 210, 63, ${0.12 + 0.2 * down})`;
      ctx.fill();
      rings(q, 190, '#ffd23f', 2.2);
      if (p < 1) mark({ x, y: y - 46 }, '🪂', 78);
      mark({ x, y }, '📦', 54);
      if (p >= 1) label(ctx, 'Airdrop', q.x, q.y - 62, { size: 20, color: '#ffe9a0' });
    } else if (e.kind === 'hazard') {
      const h = job.hazards[e.index];
      const spot = h && hazardSpot(h);
      if (!h || !spot) return;
      const q = at(h.area?.center ?? view.center);
      const p = clamp((u - 0.4) / 1.6);
      const spread = 1 - (1 - p) ** 3;
      // It spreads from the middle until it fills its shape, then breathes.
      ctx.save();
      ctx.beginPath();
      hazardArea(h);
      ctx.clip('evenodd');
      const reach = h.area ? px(h.area.radiusM) : Math.hypot(W, H);
      ctx.beginPath();
      ctx.arc(q.x, q.y, Math.max(1, reach * spread), 0, 2 * Math.PI);
      ctx.fillStyle = `rgba(155, 61, 255, ${0.42 + (p >= 1 ? 0.12 * Math.sin((u - 2) * 4) : 0)})`;
      ctx.fill();
      ctx.restore();
      ctx.beginPath();
      hazardArea(h);
      ctx.strokeStyle = '#c48bff';
      ctx.lineWidth = 4;
      ctx.setLineDash(p < 1 ? [10, 8] : []);
      ctx.stroke();
      ctx.setLineDash([]);
      const s = at(spot);
      ctx.globalAlpha = full * clamp((u - 0.6) / 0.4);
      mark({ x: s.x, y: s.y - 34 }, '☣', 64);
      label(ctx, h.name, s.x, s.y + 16, { size: 22, color: '#ecdcff' });
    } else if (e.kind === 'blast') {
      const q = at(e.at);
      const hitAt = e.plane ? 1.5 : 0.7;
      if (e.plane) {
        mark({ x: q.x + ((u - hitAt) / 1.5) * (W * 0.7), y: q.y - 110 }, '✈', 74);
      }
      const p = (u - hitAt) / 0.5;
      if (p > 0) {
        const reach = Math.max(70, px(e.radiusM)) * (0.3 + 0.9 * (1 - (1 - clamp(p)) ** 3));
        const fades = 1 - clamp((u - hitAt - 0.6) / 1.4);
        const fire = ctx.createRadialGradient(q.x, q.y, 0, q.x, q.y, reach);
        fire.addColorStop(0, `rgba(255, 244, 190, ${0.95 * fades})`);
        fire.addColorStop(0.45, `rgba(255, 140, 40, ${0.75 * fades})`);
        fire.addColorStop(1, 'rgba(180, 30, 10, 0)');
        ctx.fillStyle = fire;
        ctx.beginPath();
        ctx.arc(q.x, q.y, reach, 0, 2 * Math.PI);
        ctx.fill();
        rings(q, reach * 1.8, '#ff9a4a', hitAt, 0.35);
        ctx.globalAlpha = full * Math.min(1, 0.25 + fades);
        mark(q, '💥', 40 + 60 * clamp(p));
        ctx.globalAlpha = full;
      }
    } else if (e.kind === 'scan') {
      const q = at(e.at);
      const reach = Math.max(120, px(e.radiusM) * 1.3);
      ctx.fillStyle = 'rgba(64, 217, 208, 0.12)';
      ctx.strokeStyle = '#40d9d0';
      ctx.lineWidth = 3;
      ctx.beginPath();
      ctx.arc(q.x, q.y, reach, 0, 2 * Math.PI);
      ctx.fill();
      ctx.stroke();
      // A radar's beam.
      for (let i = 0; i < 14; i++) {
        const angle = u * 3.2 - i * 0.05;
        ctx.fillStyle = `rgba(64, 217, 208, ${0.3 * (1 - i / 14)})`;
        ctx.beginPath();
        ctx.moveTo(q.x, q.y);
        ctx.arc(q.x, q.y, reach, angle - 0.05, angle);
        ctx.fill();
      }
      rings(q, reach, '#8ff5ee', 0.4);
      mark({ x: q.x, y: q.y - reach - 26 }, '🔍', 44);
    } else if (e.kind === 'plant') {
      const q = at(e.at);
      const p = clamp((u - 0.4) / 0.5);
      ctx.globalAlpha = full * p;
      gadget({ x: q.x, y: q.y - 64 - 70 * (1 - p) ** 2 }, e.icon, 50 + 40 * (1 - p));
      ctx.globalAlpha = full;
      rings(q, 120, '#ff8a6b', 0.9);
    } else {
      const from = at(e.from);
      const to = at(e.to);
      const p = clamp((u - 0.4) / 1.2);
      const tip = { x: from.x + (to.x - from.x) * p, y: from.y + (to.y - from.y) * p };
      ctx.strokeStyle = '#40d9d0';
      ctx.lineWidth = 4;
      ctx.lineCap = 'round';
      ctx.setLineDash([4, 12]);
      ctx.lineDashOffset = -u * 40;
      ctx.beginPath();
      ctx.moveTo(from.x, from.y);
      ctx.lineTo(tip.x, tip.y);
      ctx.stroke();
      ctx.setLineDash([]);
      rings(from, 90, '#40d9d0', 0.1);
      if (p < 1) return;
      // Found: a crosshair closes in on it.
      const r = 44 + 40 * (1 - clamp((u - 1.6) / 0.4));
      ctx.strokeStyle = '#ff5a3c';
      ctx.beginPath();
      ctx.arc(to.x, to.y, r, 0, 2 * Math.PI);
      for (let i = 0; i < 4; i++) {
        const angle = (i * Math.PI) / 2;
        ctx.moveTo(to.x + Math.cos(angle) * (r - 12), to.y + Math.sin(angle) * (r - 12));
        ctx.lineTo(to.x + Math.cos(angle) * (r + 14), to.y + Math.sin(angle) * (r + 14));
      }
      ctx.stroke();
    }
  };
  return { draw, effect, tiles };
}

const clamp = (x: number) => Math.min(1, Math.max(0, x));

/**
 * Whether an airdrop or hazard is on the map at `t`: announced, landed, or not. The moment it lands
 * belongs to its own scene, which draws it.
 */
function stateOf(x: ReplayJob['airdrops'][number] | ReplayJob['hazards'][number], t: number) {
  if (x.to !== null && t >= x.to) return null;
  if (x.from !== null && t >= x.from) return t > x.from + 1 ? 'landed' : null;
  return x.warned !== null && t >= x.warned ? 'coming' : null;
}

/** " in 3 min" */
const countdown = (due: number | null, t: number) =>
  due === null ? '' : ` in ${Math.max(1, Math.ceil((due - t) / 60_000))} min`;

/** Fetches the background. Tiles that can't be loaded stay dark: the film goes on. */
async function drawTiles(base: Canvas, origin: Point, zoom: number): Promise<number> {
  const ctx = base.getContext('2d');
  ctx.fillStyle = '#232227';
  ctx.fillRect(0, 0, base.width, base.height);
  const wanted: { x: number; y: number }[] = [];
  for (let x = Math.floor(origin.x / TILE); x * TILE < origin.x + base.width; x++)
    for (let y = Math.floor(origin.y / TILE); y * TILE < origin.y + base.height; y++)
      wanted.push({ x, y });
  let loaded = 0;
  let misses = 0;
  const fetcher = async () => {
    for (let tile = wanted.pop(); tile; tile = wanted.pop()) {
      // No connection: don't wait for every single one to time out.
      if (loaded === 0 && misses >= 8) return;
      try {
        const response = await fetch(`${TILES}/${zoom}/${tile.y}/${tile.x}`, {
          signal: AbortSignal.timeout(10_000),
        });
        if (!response.ok) throw new Error(String(response.status));
        const image: Image = await loadImage(Buffer.from(await response.arrayBuffer()));
        ctx.drawImage(image, tile.x * TILE - origin.x, tile.y * TILE - origin.y);
        loaded++;
      } catch {
        misses++;
      }
    }
  };
  await Promise.all(Array.from({ length: 8 }, fetcher));
  return loaded;
}
