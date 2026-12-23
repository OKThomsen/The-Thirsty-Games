import { GlobalFonts, type Canvas, type Image, type SKRSContext2D } from '@napi-rs/canvas';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';

/** Everything is drawn on a picture this size, then scaled to the video's. */
export const W = 1280;
export const H = 720;

export const GOLD = '#d9a62e';
export const PAPER = '#f3ead6';

const require = createRequire(import.meta.url);

/** The app's own fonts. Emoji come from the system (font-noto-emoji in the Docker image). */
export function loadFonts() {
  const add = (pack: 'inter' | 'cinzel', weight: number, family: string) => {
    const dir = join(dirname(require.resolve(`@fontsource/${pack}/package.json`)), 'files');
    // Their own names: under one name, only one of the two would be used.
    for (const [subset, name] of [
      ['latin', family],
      ['latin-ext', `${family}Ext`],
    ])
      GlobalFonts.registerFromPath(join(dir, `${pack}-${subset}-${weight}-normal.woff2`), name);
  };
  add('inter', 400, 'Text');
  add('inter', 600, 'Bold');
  add('cinzel', 800, 'Title');
}

export const text = (size: number) => `${size}px Text, TextExt`;
export const bold = (size: number) => `${size}px Bold, BoldExt`;
export const title = (size: number) => `${size}px Title, TitleExt`;

/** Colours and faces. */
export interface Look {
  font(size: number): string;
  district(index: number, alpha: number): string;
  /** By place in the list. */
  tribute(index: number): string;
  tributeById(id: number): string;
  face(id: number): Canvas;
}

/** Writes text no wider than `max`: smaller if needed, then cut off. */
export function fitted(
  ctx: SKRSContext2D,
  words: string,
  x: number,
  y: number,
  max: number,
  size: number,
  font: (size: number) => string,
) {
  let s = size;
  ctx.font = font(s);
  while (ctx.measureText(words).width > max && s > size * 0.55) ctx.font = font(--s);
  let shown = words;
  while (ctx.measureText(shown).width > max && shown.length > 2)
    shown = `${[...shown].slice(0, -2).join('')}…`;
  ctx.fillText(shown, x, y);
}

/** Splits text into lines no wider than `max`; what doesn't fit in `lines` is cut off. */
export function wrapped(ctx: SKRSContext2D, words: string, max: number, lines: number): string[] {
  const out: string[] = [];
  let line = '';
  for (const word of words.split(' ')) {
    const longer = line ? `${line} ${word}` : word;
    if (line && ctx.measureText(longer).width > max) {
      out.push(line);
      line = word;
    } else line = longer;
  }
  out.push(line);
  return out.length <= lines
    ? out
    : [
        ...out.slice(0, lines - 1),
        `${out
          .slice(lines - 1)
          .join(' ')
          .slice(0, 60)}…`,
      ];
}

/** Small text on a dark pill, centred on a point. */
export function label(
  ctx: SKRSContext2D,
  words: string,
  x: number,
  y: number,
  { size, color = 'white' }: { size: number; color?: string },
) {
  ctx.font = bold(size);
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  const w = ctx.measureText(words).width + size;
  ctx.fillStyle = 'rgba(14, 14, 17, 0.72)';
  ctx.beginPath();
  ctx.roundRect(x - w / 2, y - size * 0.75, w, size * 1.5, size * 0.75);
  ctx.fill();
  ctx.fillStyle = color;
  ctx.fillText(words, x, y + 1);
}

/** A square picture as a circle with a coloured edge. */
export function circlePicture(
  ctx: SKRSContext2D,
  picture: Canvas | Image,
  x: number,
  y: number,
  radius: number,
  edge: string,
) {
  ctx.beginPath();
  ctx.arc(x, y, radius + 3, 0, 2 * Math.PI);
  ctx.fillStyle = edge;
  ctx.fill();
  ctx.save();
  ctx.beginPath();
  ctx.arc(x, y, radius, 0, 2 * Math.PI);
  ctx.clip();
  ctx.drawImage(picture, x - radius, y - radius, 2 * radius, 2 * radius);
  ctx.restore();
}

export function panel(ctx: SKRSContext2D, x: number, y: number, w: number, h: number) {
  ctx.beginPath();
  ctx.roundRect(x, y, w, h, 14);
  ctx.fillStyle = 'rgba(18, 18, 22, 0.88)';
  ctx.fill();
  ctx.strokeStyle = 'rgba(217, 166, 46, 0.55)';
  ctx.lineWidth = 1.5;
  ctx.stroke();
}
