import {
  distanceM,
  districtShapes,
  trackAt,
  replayZone,
  type Circle,
  type LatLng,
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

  const draw = (ctx: SKRSContext2D, t: number, view: View) => {
    const k = H / 2 / (view.radiusM * perM);
    const c = toBase(view.center);
    const at = (p: LatLng): Point => {
      const b = toBase(p);
      return { x: (b.x - c.x) * k + W / 2, y: (b.y - c.y) * k + H / 2 };
    };
    const px = (m: number) => m * perM * k;
    ctx.fillStyle = '#232227';
    ctx.fillRect(0, 0, W, H);
    ctx.drawImage(base, W / 2 - c.x * k, H / 2 - c.y * k, base.width * k, base.height * k);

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
      if (t < h.from || (h.to !== null && t >= h.to)) continue;
      ctx.beginPath();
      if (h.area) circle(h.area);
      else for (const s of shapes) if (s.name === h.district) line(s.outline);
      ctx.fillStyle = 'rgba(155, 61, 255, 0.28)';
      ctx.fill();
      ctx.strokeStyle = '#9b3dff';
      ctx.lineWidth = 2;
      ctx.stroke();
      const spot = h.area?.center ?? job.districts?.names.find((n) => n.name === h.district)?.at;
      if (spot) label(ctx, `☣ ${h.name}`, at(spot).x, at(spot).y, { size: 17, color: '#dcc2ff' });
    }

    const close = view.radiusM < 700;
    const mark = (p: LatLng, icon: string, size: number) => {
      const q = at(p);
      ctx.font = look.font(size);
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillStyle = 'white';
      ctx.fillText(icon, q.x, q.y);
    };
    mark(job.cornucopia, '🏛️', 30);
    for (const p of job.places) {
      const ruined = p.ruinedAt !== null && t >= p.ruinedAt;
      ctx.beginPath();
      circle({ center: p, radiusM: p.radiusM });
      ctx.fillStyle = ruined ? 'rgba(120,120,120,0.2)' : 'rgba(224, 128, 58, 0.16)';
      ctx.fill();
      mark(p, ruined ? '🏚️' : p.kind === 'poi' ? '📸' : '🍺', close ? 30 : 22);
      if (close) label(ctx, p.name, at(p).x, at(p).y + 30, { size: 15, color: '#e8d9c0' });
    }
    for (const d of job.airdrops) if (t >= d.from && (d.to === null || t < d.to)) mark(d, '📦', 34);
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
        mark(spot, '☠', 24);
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
  };
  return { draw, tiles };
}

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
