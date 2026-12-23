import {
  aliveAt,
  AWARDS_PER_PAGE,
  buildStoryboard,
  itemByKey,
  type Cut,
  replayZone,
  type ReplayFight,
  type Scene,
  type View,
} from '@thirsty/core';
import {
  createCanvas,
  loadImage,
  type Canvas,
  type Image,
  type SKRSContext2D,
} from '@napi-rs/canvas';
import { rm } from 'node:fs/promises';
import { join } from 'node:path';
import type { ReplayJob } from './data.js';
import {
  bold,
  circlePicture,
  fitted,
  GOLD,
  H,
  loadFonts,
  panel,
  PAPER,
  text,
  title,
  W,
  wrapped,
  type Look,
} from './draw.js';
import { ATTRIBUTION, loadMap } from './map.js';
import { clip, encoder, FPS, HEIGHT, soundtrack, toJpeg, videoLength, WIDTH } from './media.js';

/** Told apart on a dark map; reused when there are more tributes. */
const COLORS = [
  '#4da3ff',
  '#ff6b6b',
  '#5ad17a',
  '#ffb347',
  '#c58bff',
  '#40d9d0',
  '#ff8ad1',
  '#d6e04f',
  '#8fa8ff',
  '#ff8552',
  '#9be28a',
  '#e0b0a0',
];
const DISTRICTS = ['#e0803a', '#4da3ff', '#5ad17a', '#c58bff', '#ffd23f', '#ff6b6b', '#40d9d0'];

const clamp = (x: number) => Math.min(1, Math.max(0, x));
const ease = (x: number) => {
  const u = clamp(x);
  return u * u * (3 - 2 * u);
};
const mix = (a: number, b: number, u: number) => a + (b - a) * u;
/** In at the start of a scene, out at its end. */
const fade = (u: number, seconds: number, length = 0.35) => ease(Math.min(u, seconds - u) / length);
/** Zooms evenly: by factors rather than metres. */
const mixView = (a: View, b: View, u: number): View => ({
  center: {
    lat: mix(a.center.lat, b.center.lat, u),
    lng: mix(a.center.lng, b.center.lng, u),
  },
  radiusM: a.radiusM * (b.radiusM / a.radiusM) ** u,
});

const clock = new Intl.DateTimeFormat('en-GB', {
  timeZone: 'Europe/Copenhagen',
  hour: '2-digit',
  minute: '2-digit',
});
const date = new Intl.DateTimeFormat('en-GB', {
  timeZone: 'Europe/Copenhagen',
  day: 'numeric',
  month: 'long',
  year: 'numeric',
});
const hours = (ms: number) => {
  const min = Math.round(ms / 60_000);
  return min < 60 ? `${min} min` : `${Math.floor(min / 60)} h ${min % 60} min`;
};
const count = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`;

/** A photo, or a clip that shows its frames one after the other. */
interface Picture {
  image: Image | null;
  /** Clips: files with the frames, and which one `image` is. */
  frames: string[];
  shown: number;
  /** Clips: what's heard. */
  sound: Buffer | null;
}

/** Finds out how long the videos are: the storyboard depends on it. */
async function measure(job: ReplayJob) {
  for (const p of job.input.photos) {
    const file = p.video && job.photos[p.id];
    if (file) p.videoS = await videoLength(file.path);
  }
  for (const f of job.input.fights) {
    const path = job.clips[f.id];
    if (path) f.filmS = await videoLength(path);
  }
}

/** Seconds of a fight's scene before its clip (or its blows) start; buildStoryboard counts on it. */
const FIGHT_INTRO_S = 1.5;

const readable = (path: string) =>
  loadImage(path).then(
    (image) => (image.width > 0 ? image : null),
    () => null,
  );

/** Loads what a scene shows: only while it's on, so a game with hundreds of photos fits in memory. */
async function picturesFor(
  scene: Scene,
  job: ReplayJob,
  temp: string,
  index: number,
): Promise<Picture[]> {
  const film = async (path: string, cuts: Cut[]): Promise<Picture> => {
    const { frames, sound } = await clip(path, temp, `clip${index}`, cuts);
    return { frames, sound, shown: 0, image: frames[0] ? await readable(frames[0]) : null };
  };
  if (scene.kind === 'fight') {
    const path = scene.clipS > 0 && job.clips[scene.id];
    return path ? [await film(path, scene.cuts)] : [];
  }
  if (scene.kind !== 'photos') return [];
  return Promise.all(
    scene.ids.map(async (id) => {
      const file = job.photos[id];
      if (!file) return { frames: [], shown: 0, sound: null, image: null };
      if (file.video) return film(file.path, [{ from: 0, s: scene.clipS }]);
      let image = await readable(file.path);
      if (!image) {
        const jpeg = await toJpeg(file.path, join(temp, `still${id}.jpg`));
        image = jpeg ? await readable(jpeg) : null;
      }
      return { frames: [], shown: 0, sound: null, image };
    }),
  );
}

/**
 * From how many seconds into a scene its picture stands still, and how long before its end it
 * moves again: the frames in between are all the same, and drawn once.
 */
function held(
  scene: Scene,
  pictures: Picture[],
  tributes: number,
): [settled: number, leaves: number] {
  const never: [number, number] = [Infinity, 0];
  switch (scene.kind) {
    case 'map':
    case 'winner':
      return never;
    case 'cast':
      return [0.8 + 0.09 * tributes, 0.5];
    case 'fight':
      return [FIGHT_INTRO_S + scene.clipS + scene.logS + 0.4, 0.4];
    case 'photos':
      return pictures.some((p) => p.frames.length > 1)
        ? never
        : [0.5 + 0.22 * pictures.length, 0.4];
    case 'notes':
      if (scene.effect) return never;
      return [0.35 + 0.7 * scene.notes.length, 0.4];
    default:
      return [0.45, 0.5];
  }
}

/** Moves clips to the frame for this time. */
async function play(pictures: Picture[], seconds: number) {
  for (const p of pictures) {
    if (p.frames.length < 2 || seconds < 0) continue;
    const frame = Math.min(p.frames.length - 1, Math.floor(seconds * FPS + 1e-6));
    if (frame === p.shown) continue;
    p.image = (await readable(p.frames[frame]!)) ?? p.image;
    p.shown = frame;
  }
}

/** Renders the whole video. `progress` gets 0–1. Returns its length in seconds. */
export async function renderReplay(job: ReplayJob, progress: (done: number) => void) {
  const { input, temp } = job;
  loadFonts();
  await measure(job);
  const names = new Map(input.tributes.map((t) => [t.id, t.name]));
  const name = (id: number) => names.get(id) ?? 'Someone';
  const colors = new Map(input.tributes.map((t, i) => [t.id, COLORS[i % COLORS.length]!]));
  const color = (id: number) => colors.get(id) ?? '#999';
  const faces = new Map<number, Canvas>();
  for (const t of input.tributes)
    faces.set(t.id, await face(t.name, color(t.id), job.avatars[t.id]));
  const look: Look = {
    font: bold,
    district: (i, alpha) =>
      `${DISTRICTS[Math.max(0, i) % DISTRICTS.length]}${Math.round(alpha * 255)
        .toString(16)
        .padStart(2, '0')}`,
    tribute: (i) => COLORS[i % COLORS.length]!,
    tributeById: color,
    face: (id) => faces.get(id)!,
  };
  const map = await loadMap(job, look);
  const scenes = buildStoryboard(input);
  const lengths = scenes.map((s) => Math.max(1, Math.round(s.durationS * FPS)));
  const total = lengths.reduce((a, b) => a + b, 0);

  const canvas = createCanvas(WIDTH, HEIGHT);
  const ctx = canvas.getContext('2d');
  ctx.scale(WIDTH / W, HEIGHT / H);
  // The map behind a scene that stands still is drawn once.
  const behind = createCanvas(WIDTH, HEIGHT);
  const back = behind.getContext('2d');
  back.scale(WIDTH / W, HEIGHT / H);

  const film = join(temp, 'film.mp4');
  const out = encoder(film);
  const heard = await soundtrack(join(temp, 'sound.pcm'));
  let done = 0;
  let view: View = {
    center: input.startZone.center,
    radiusM: input.startZone.radiusM * 1.15,
  };
  for (const [i, scene] of scenes.entries()) {
    const frames = lengths[i]!;
    const seconds = frames / FPS;
    const from = view;
    if ('view' in scene) view = scene.view;
    const pictures = await picturesFor(scene, job, temp, i);
    for (const { sound } of pictures)
      if (sound) await heard.add(sound, done / FPS + (scene.kind === 'fight' ? FIGHT_INTRO_S : 0));
    // Scenes standing still start where the travelling before them ended.
    const still = 'at' in scene;
    // Before a fight (and its chapter) nobody has fallen yet; everything else is the aftermath.
    const before = scene.kind === 'fight' || scenes[i + 1]?.kind === 'fight';
    const now = still ? scene.at + (before ? 0 : 1) : 0;
    if (still) map.draw(back, now, view);
    const [settled, leaves] = held(scene, pictures, input.tributes.length);
    let last: Buffer | null = null;
    for (let f = 0; f < frames; f++) {
      const u = f / FPS;
      if (last && u > settled + 2 / FPS && u < seconds - leaves) {
        await out.write(last);
        if (++done % FPS === 0) progress(done / total);
        continue;
      }
      await play(pictures, scene.kind === 'fight' ? u - FIGHT_INTRO_S : u);
      ctx.globalAlpha = 1;
      if (scene.kind === 'map') {
        const w = (f + 1) / frames;
        const t = mix(scene.from, scene.to, w);
        // Between two places the camera rises to show the whole zone, longer trips more so.
        const zone = replayZone(input, t);
        const wide: View = { center: zone.center, radiusM: zone.radiusM * 1.15 };
        const rise = Math.sin(Math.PI * w) ** 0.8 * clamp((seconds - 0.8) / 2);
        map.draw(ctx, t, mixView(mixView(from, view, ease(w)), wide, rise));
        hud(ctx, t);
        if (scene.caption) lowerThird(ctx, null, scene.caption, fade(u, seconds));
      } else if (still) {
        ctx.save();
        ctx.setTransform(1, 0, 0, 1, 0, 0);
        ctx.drawImage(behind, 0, 0);
        ctx.restore();
        drawStill(ctx, scene, now, u, seconds, pictures);
      } else drawCard(ctx, scene, u, seconds);
      last = canvas.data();
      await out.write(last);
      if (++done % FPS === 0) progress(done / total);
    }
    // Hundreds of frames each: gone as soon as they've been shown.
    for (const file of new Set(pictures.flatMap((p) => p.frames))) await rm(file, { force: true });
  }
  await out.finish();
  await heard.finish(film, total / FPS, job.out);
  return total / FPS;

  /** The time, and how many are left. */
  function hud(c: SKRSContext2D, t: number) {
    c.textBaseline = 'middle';
    panel(c, 24, 22, 128, 50);
    c.textAlign = 'center';
    c.fillStyle = PAPER;
    c.font = bold(27);
    c.fillText(clock.format(t), 88, 48);
    const alive = `${aliveAt(input.tributes, t)} of ${input.tributes.length} alive`;
    c.font = bold(19);
    const w = c.measureText(alive).width + 40;
    panel(c, W - 24 - w, 22, w, 50);
    c.fillStyle = PAPER;
    c.fillText(alive, W - 24 - w / 2, 48);
    c.textAlign = 'right';
    c.font = text(10);
    c.fillStyle = 'rgba(255,255,255,0.5)';
    c.fillText(ATTRIBUTION, W - 10, H - 9);
  }

  /** A line of text at the bottom, with an icon. */
  function lowerThird(
    c: SKRSContext2D,
    icon: string | null,
    words: string,
    alpha: number,
    row = 0,
  ) {
    c.save();
    c.globalAlpha = alpha;
    c.font = bold(25);
    const w = Math.min(W - 120, c.measureText(words).width + (icon ? 100 : 60));
    const y = H - 104 - row * 62 + (1 - alpha) * 14;
    panel(c, W / 2 - w / 2, y, w, 54);
    c.fillStyle = PAPER;
    c.textBaseline = 'middle';
    c.textAlign = 'left';
    if (icon) c.fillText(icon, W / 2 - w / 2 + 22, y + 28);
    fitted(c, words, W / 2 - w / 2 + (icon ? 68 : 30), y + 28, w - (icon ? 90 : 60), 25, bold);
    c.restore();
  }

  function shade(c: SKRSContext2D, alpha: number) {
    c.fillStyle = `rgba(8, 8, 11, ${alpha})`;
    c.fillRect(0, 0, W, H);
  }

  /** Scenes on top of the map, with game time standing still. */
  function drawStill(
    c: SKRSContext2D,
    scene: Extract<Scene, { at: number }>,
    now: number,
    u: number,
    seconds: number,
    pictures: Picture[],
  ) {
    const a = fade(u, seconds);
    if (scene.kind === 'chapter') {
      shade(c, 0.62 * a);
      c.save();
      c.globalAlpha = a;
      heading(c, scene.title, H / 2 - 14, 64);
      c.font = text(26);
      c.fillStyle = PAPER;
      wrapped(c, scene.text, W - 260, 3).forEach((line, i) =>
        c.fillText(line, W / 2, H / 2 + 52 + i * 36),
      );
      c.restore();
    } else if (scene.kind === 'notes') {
      if (scene.effect) {
        c.save();
        c.globalAlpha = a;
        map.effect(c, scene.view, scene.effect, u);
        c.restore();
      }
      hud(c, now);
      scene.notes.forEach((n, i) =>
        lowerThird(
          c,
          n.icon,
          n.text,
          Math.min(a, ease((u - i * 0.7) / 0.35)),
          scene.notes.length - 1 - i,
        ),
      );
    } else if (scene.kind === 'photos') {
      hud(c, now);
      drawPhotos(c, scene, u, seconds, pictures);
    } else if (scene.kind === 'fight') {
      const fight = input.fights.find((f) => f.id === scene.id)!;
      drawFight(c, scene, fight, u, seconds, pictures[0]);
    } else {
      shade(c, 0.8 * ease(u / 0.6));
      drawWinner(c, u, seconds);
    }
  }

  function heading(c: SKRSContext2D, words: string, y: number, size: number) {
    c.textAlign = 'center';
    c.textBaseline = 'middle';
    c.fillStyle = GOLD;
    fitted(c, words, W / 2, y, W - 160, size, title);
  }

  function drawPhotos(
    c: SKRSContext2D,
    scene: Extract<Scene, { kind: 'photos' }>,
    u: number,
    seconds: number,
    pictures: Picture[],
  ) {
    shade(c, 0.35 * fade(u, seconds));
    const n = pictures.length;
    const columns = n <= 3 ? n : Math.ceil(n / 2);
    const rows = n <= 3 ? 1 : 2;
    const alone = scene.clipS > 0 ? 960 : 560;
    const cellW = Math.min(rows === 1 ? alone : 400, (W - 120) / columns);
    const cellH = (H - 230) / rows;
    pictures.forEach((p, i) => {
      const photo = input.photos.find((x) => x.id === scene.ids[i])!;
      const a = Math.min(ease((u - 0.15 - i * 0.22) / 0.35), ease((seconds - u) / 0.35));
      if (a <= 0) return;
      const row = Math.floor(i / columns);
      const inRow = row === rows - 1 ? n - row * columns : columns;
      const x = W / 2 + ((i % columns) - (inRow - 1) / 2) * cellW;
      const y = 92 + cellH * (row + 0.5);
      const { image } = p;
      const [iw, ih] = image ? [image.width, image.height] : [400, 300];
      const k = Math.min((cellW - 40) / iw, (cellH - 62) / ih);
      const w = iw * k;
      const h = ih * k;
      c.save();
      c.globalAlpha = a;
      c.translate(x, y);
      c.rotate((((photo.id * 37) % 7) - 3) * 0.008);
      c.scale(mix(1.12, 1, a), mix(1.12, 1, a));
      c.fillStyle = PAPER;
      c.shadowColor = 'rgba(0,0,0,0.6)';
      c.shadowBlur = 18;
      c.fillRect(-w / 2 - 9, -h / 2 - 19, w + 18, h + 46);
      c.shadowBlur = 0;
      if (image) c.drawImage(image, -w / 2, -h / 2 - 10, w, h);
      else {
        c.fillStyle = '#333';
        c.fillRect(-w / 2, -h / 2 - 10, w, h);
      }
      c.fillStyle = '#26221b';
      c.textAlign = 'center';
      c.textBaseline = 'middle';
      fitted(c, `${name(photo.tributeId)} · ${clock.format(photo.at)}`, 0, h / 2 + 9, w, 16, bold);
      c.restore();
    });
    const what = scene.where
      ? scene.where.charAt(0).toUpperCase() + scene.where.slice(1)
      : 'Somewhere in the arena';
    lowerThird(
      c,
      scene.clipS > 0 ? '🎥' : '📸',
      scene.more > 0 ? `${what} · and ${scene.more} more` : what,
      fade(u, seconds),
    );
  }

  function drawFight(
    c: SKRSContext2D,
    scene: Extract<Scene, { kind: 'fight' }>,
    fight: ReplayFight,
    u: number,
    seconds: number,
    clip: Picture | undefined,
  ) {
    const a = fade(u, seconds);
    shade(c, 0.84 * a);
    c.save();
    c.globalAlpha = a;
    const clipStart = FIGHT_INTRO_S;
    const image = clip?.image;
    if (image && u >= clipStart && u < clipStart + scene.clipS) {
      const k = Math.min(1000 / image.width, 560 / image.height);
      const w = image.width * k;
      const h = image.height * k;
      c.globalAlpha = fade(u - clipStart, scene.clipS);
      c.fillStyle = GOLD;
      c.fillRect(W / 2 - w / 2 - 3, 60 - 3, w + 6, h + 6);
      c.drawImage(image, W / 2 - w / 2, 60, w, h);
      lowerThird(
        c,
        '🎥',
        `${name(fight.attackerId)} against ${name(fight.defenderId)}`,
        c.globalAlpha,
      );
      c.restore();
      return;
    }
    const logAt = clipStart + scene.clipS;
    const done = clamp((u - logAt) / scene.logS) * fight.log.length;
    const resultAt = logAt + scene.logS;
    const over = ease((u - resultAt) / 0.4);
    const sides = [
      { side: 'attacker' as const, id: fight.attackerId, x: 250 },
      { side: 'defender' as const, id: fight.defenderId, x: W - 250 },
    ];
    for (const s of sides) {
      const lost = over > 0 && fight.winner !== null && fight.winner !== s.side;
      const enter = (1 - ease(u / 0.5)) * (s.side === 'attacker' ? -160 : 160);
      const x = s.x + enter;
      c.globalAlpha = a * (lost && fight.outcome === 'killed' ? mix(1, 0.4, over) : 1);
      circlePicture(c, look.face(s.id), x, 230, 100, color(s.id));
      c.globalAlpha = a;
      if (lost && fight.outcome === 'killed') {
        c.globalAlpha = a * over;
        c.font = bold(90);
        c.textAlign = 'center';
        c.textBaseline = 'middle';
        c.fillStyle = 'white';
        c.fillText('☠', x, 232);
        c.globalAlpha = a;
      }
      c.textAlign = 'center';
      c.textBaseline = 'middle';
      c.fillStyle = PAPER;
      fitted(c, name(s.id), x, 372, 360, 34, bold);
      const max = input.tributes.find((t) => t.id === s.id)?.maxHp ?? 20;
      const hp = hpAt(fight, s.side, done, max);
      c.fillStyle = '#3a1414';
      c.beginPath();
      c.roundRect(x - 130, 402, 260, 22, 11);
      c.fill();
      if (hp > 0) {
        c.fillStyle = hp / max > 0.35 ? '#4caf6a' : '#e0803a';
        c.beginPath();
        c.roundRect(x - 130, 402, Math.max(22, 260 * Math.min(1, hp / max)), 22, 11);
        c.fill();
      }
      c.font = bold(15);
      c.fillStyle = 'white';
      c.fillText(`${Math.round(hp)} HP`, x, 414);
    }
    c.textAlign = 'center';
    c.textBaseline = 'middle';
    c.font = bold(84);
    c.fillStyle = GOLD;
    c.fillText('⚔', W / 2, 150);
    // The blows, newest at the bottom.
    const blows = fight.log.slice(0, Math.ceil(done)).slice(-6);
    blows.forEach((e, i) => {
      const who = e.side === 'attacker' ? fight.attackerId : fight.defenderId;
      const weapon = itemByKey(e.weapon ?? '');
      const roll = `${e.dice[0]} + ${e.dice[1]}`;
      const line =
        e.kind === 'hit'
          ? `${weapon?.icon ?? '👊'} ${name(who)} hits for ${e.damage ?? 0} (${roll})`
          : e.kind === 'miss'
            ? `${weapon?.icon ?? '👊'} ${name(who)} misses (${roll})`
            : e.kind === 'fled'
              ? `🏃 ${name(who)} gets away (${roll})`
              : `🏃 ${name(who)} tries to flee (${roll})`;
      c.globalAlpha = a * (0.45 + (0.55 * (i + 1)) / blows.length);
      c.fillStyle = e.kind === 'hit' ? '#ffcf9f' : PAPER;
      fitted(c, line, W / 2, 232 + i * 36, 400, 21, text);
    });
    c.globalAlpha = a * over;
    const winner = fight.winner === 'attacker' ? fight.attackerId : fight.defenderId;
    const loser = fight.winner === 'attacker' ? fight.defenderId : fight.attackerId;
    const last = [...fight.log].reverse().find((e) => e.kind === 'hit')?.weapon;
    const weapon = itemByKey(last ?? '');
    const result =
      fight.winner === null || fight.outcome === 'stopped'
        ? 'The Gamemakers stopped the fight'
        : fight.outcome === 'killed'
          ? `${name(winner)} killed ${name(loser)}`
          : `${name(loser)} escaped`;
    heading(c, result, 520, 46);
    c.font = text(24);
    c.fillStyle = PAPER;
    const left = aliveAt(input.tributes, scene.at + 1);
    if (fight.outcome === 'killed')
      c.fillText(
        `${weapon ? `With ${weapon.icon} ${weapon.name.toLowerCase()} · ` : ''}${count(left, 'tribute')} left`,
        W / 2,
        574,
      );
    c.restore();
  }

  function drawWinner(c: SKRSContext2D, u: number, seconds: number) {
    const a = Math.min(ease((u - 0.3) / 0.6), ease((seconds - u) / 0.4));
    c.save();
    c.globalAlpha = a;
    const shown = input.winners.slice(0, 5);
    if (shown.length === 0) {
      heading(c, 'No one survived', H / 2, 64);
      c.restore();
      return;
    }
    // Slowly turning rays of light.
    c.save();
    c.translate(W / 2, 270);
    c.rotate(u * 0.08);
    c.fillStyle = 'rgba(217, 166, 46, 0.09)';
    for (let i = 0; i < 12; i++) {
      c.rotate(Math.PI / 6);
      c.beginPath();
      c.moveTo(0, 0);
      c.lineTo(-90, -900);
      c.lineTo(90, -900);
      c.fill();
    }
    c.restore();
    const radius = shown.length === 1 ? 130 : 85;
    shown.forEach((id, i) => {
      const x = W / 2 + (i - (shown.length - 1) / 2) * (radius * 2 + 40);
      circlePicture(c, look.face(id), x, 270, radius, GOLD);
      c.font = bold(56);
      c.textAlign = 'center';
      c.textBaseline = 'middle';
      c.fillStyle = 'white';
      c.fillText('👑', x, 270 - radius - 28);
    });
    if (shown.length === 1) {
      const p = job.players.find((x) => x.id === shown[0]);
      heading(c, `${name(shown[0]!)} won the Thirsty Games`, 480, 54);
      if (p) {
        c.font = text(24);
        c.fillStyle = PAPER;
        c.fillText(
          [
            count(p.kills, 'kill'),
            `${(p.walkedM / 1000).toFixed(1)} km walked`,
            `${count(p.barsVisited, 'bar')} visited`,
          ].join('  ·  '),
          W / 2,
          548,
        );
      }
    } else {
      heading(c, 'Still standing', 440, 54);
      c.fillStyle = PAPER;
      fitted(c, input.winners.map(name).join(', '), W / 2, 510, W - 200, 28, bold);
    }
    c.restore();
  }

  /** Cards without the map. */
  function drawCard(
    c: SKRSContext2D,
    scene: Exclude<Scene, { at: number } | { kind: 'map' }>,
    u: number,
    seconds: number,
  ) {
    const glow = c.createRadialGradient(W / 2, H * 0.4, 40, W / 2, H / 2, 800);
    glow.addColorStop(0, '#2b2116');
    glow.addColorStop(1, '#0c0c0f');
    c.fillStyle = glow;
    c.fillRect(0, 0, W, H);
    c.save();
    c.globalAlpha = fade(u, seconds, 0.45);
    if (scene.kind === 'title') {
      heading(c, input.name, H / 2 - 40, 84);
      c.font = text(28);
      c.fillStyle = PAPER;
      const line = [date.format(input.startedAt), input.arenaName].filter(Boolean).join('  ·  ');
      c.fillText(line, W / 2, H / 2 + 40);
      c.fillStyle = 'rgba(243,234,214,0.65)';
      c.font = text(22);
      c.fillText(
        `${count(input.tributes.length, 'tribute')}  ·  ${hours(input.finishedAt - input.startedAt)}`,
        W / 2,
        H / 2 + 84,
      );
    } else if (scene.kind === 'cast') {
      heading(c, 'The tributes', 84, 48);
      const all = input.tributes;
      const columns = Math.min(8, Math.max(4, Math.ceil(Math.sqrt(all.length * 1.9))));
      const rows = Math.ceil(all.length / columns);
      const cellH = Math.min(230, (H - 170) / rows);
      const radius = Math.min(68, cellH * 0.3);
      const cellW = Math.min(210, (W - 100) / columns);
      all.forEach((t, i) => {
        const row = Math.floor(i / columns);
        const inRow = Math.min(columns, all.length - row * columns);
        const x = W / 2 + ((i % columns) - (inRow - 1) / 2) * cellW;
        const y = 150 + (H - 170) / 2 + (row - rows / 2) * cellH + cellH * 0.38;
        c.globalAlpha = Math.min(fade(u, seconds, 0.45), ease((u - 0.3 - i * 0.09) / 0.4));
        circlePicture(c, look.face(t.id), x, y, radius, color(t.id));
        c.fillStyle = PAPER;
        c.textAlign = 'center';
        c.textBaseline = 'middle';
        fitted(c, t.name, x, y + radius + 26, cellW - 16, 20, bold);
      });
    } else if (scene.kind === 'standings') drawStandings(c);
    else if (scene.kind === 'awards') {
      heading(c, 'Awards', 84, 48);
      const page = job.awards.slice(
        scene.page * AWARDS_PER_PAGE,
        (scene.page + 1) * AWARDS_PER_PAGE,
      );
      const columns = Math.min(3, page.length);
      const rows = Math.ceil(page.length / 3);
      page.forEach((award, i) => {
        const row = Math.floor(i / 3);
        const inRow = row === rows - 1 ? page.length - row * 3 : columns;
        const x = W / 2 + ((i % 3) - (inRow - 1) / 2) * 390;
        const y = 150 + (rows === 1 ? 120 : 0) + row * 265;
        panel(c, x - 180, y, 360, 240);
        c.textAlign = 'center';
        c.textBaseline = 'middle';
        c.fillStyle = 'white';
        c.font = bold(54);
        c.fillText(award.icon, x, y + 56);
        c.fillStyle = GOLD;
        fitted(c, award.title, x, y + 114, 330, 27, title);
        c.fillStyle = PAPER;
        fitted(c, award.tributeIds.map(name).join(', '), x, y + 156, 330, 25, bold);
        c.fillStyle = 'rgba(243,234,214,0.65)';
        fitted(c, award.value, x, y + 198, 330, 18, text);
      });
    } else {
      heading(c, 'The Thirsty Games', H / 2 - 16, 60);
      c.font = text(26);
      c.fillStyle = PAPER;
      c.fillText('Until next time. Cheers! 🍻', W / 2, H / 2 + 48);
    }
    c.restore();
  }

  function drawStandings(c: SKRSContext2D) {
    heading(c, 'How it ended', 70, 46);
    const columns = job.players.length > 11 ? 2 : 1;
    const perColumn = Math.ceil(job.players.length / columns);
    const rowH = Math.min(50, (H - 150) / perColumn);
    const wide = columns === 1 ? 1000 : 600;
    job.players.forEach((p, i) => {
      const column = Math.floor(i / perColumn);
      const x = W / 2 + (column - (columns - 1) / 2) * (wide + 20) - wide / 2;
      const y = 125 + (i % perColumn) * rowH + rowH / 2;
      c.fillStyle = i % 2 === 0 ? 'rgba(255,255,255,0.05)' : 'rgba(255,255,255,0.02)';
      c.fillRect(x, y - rowH / 2, wide, rowH - 3);
      const size = Math.min(21, rowH * 0.5);
      c.textBaseline = 'middle';
      c.textAlign = 'right';
      c.fillStyle = p.alive ? GOLD : PAPER;
      c.font = bold(size);
      c.fillText(String(p.place), x + 38, y);
      circlePicture(c, look.face(p.id), x + 68, y, rowH * 0.34, color(p.id));
      c.textAlign = 'left';
      const half = wide * (columns === 1 ? 0.28 : 0.3);
      fitted(c, p.name, x + 98, y, half - 20, size, bold);
      c.fillStyle = 'rgba(243,234,214,0.8)';
      fitted(c, fate(p), x + 98 + half, y, wide - half - 230, size * 0.85, text);
      c.textAlign = 'right';
      fitted(
        c,
        `${count(p.kills, 'kill')} · ${(p.walkedM / 1000).toFixed(1)} km`,
        x + wide - 14,
        y,
        120,
        size * 0.85,
        text,
      );
    });
  }

  function fate(p: ReplayJob['players'][number]): string {
    if (p.alive) return p.place === 1 && input.winners.length === 1 ? '👑 Winner' : '👑 Survived';
    const after = p.survivedMs !== null ? ` after ${hours(p.survivedMs)}` : '';
    const d = p.death;
    switch (d?.cause) {
      case 'battle':
        return `Killed by ${d.by !== undefined ? name(d.by) : 'another tribute'}${after}`;
      case 'zone':
        return `Caught outside the zone${after}`;
      case 'hazard':
        return `${d.detail ?? 'A hazard'}${after}`;
      case 'explosion':
      case 'airstrike':
        return `Blown up${d.detail ? ` at ${d.detail}` : ''}${after}`;
      case 'mine':
        return `Stepped on a mine${after}`;
      default:
        return `Taken by the Gamemakers${after}`;
    }
  }
}

/** HP of one side after the first `done` (a fraction runs down slowly) entries of the log. */
function hpAt(fight: ReplayFight, side: 'attacker' | 'defender', done: number, max: number) {
  const hits = fight.log
    .map((e, i) => ({ ...e, i }))
    .filter((e) => e.kind === 'hit' && e.side !== side && e.hp !== undefined);
  const first = hits[0];
  if (!first) return max;
  let hp = first.hp! + (first.damage ?? 0);
  for (const hit of hits) hp = mix(hp, hit.hp!, ease((done - hit.i) / 0.6));
  return hp;
}

/** A profile picture, or initials on the tribute's colour. */
async function face(name: string, color: string, path: string | undefined): Promise<Canvas> {
  const size = 320;
  const canvas = createCanvas(size, size);
  const ctx = canvas.getContext('2d');
  const image = path ? await loadImage(path).catch(() => null) : null;
  if (image && image.width > 0) {
    const k = Math.max(size / image.width, size / image.height);
    ctx.drawImage(
      image,
      (size - image.width * k) / 2,
      (size - image.height * k) / 2,
      image.width * k,
      image.height * k,
    );
    return canvas;
  }
  ctx.fillStyle = '#22222a';
  ctx.fillRect(0, 0, size, size);
  ctx.fillStyle = color;
  ctx.font = bold(130);
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText([...name].slice(0, 2).join('').toUpperCase(), size / 2, size / 2 + 6);
  return canvas;
}
