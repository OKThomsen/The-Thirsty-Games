import type { ReplayEffect, ReplayNote } from '@thirsty/core';

/** A line of a tribute's private news, from the game's tables. */
export interface GadgetNews {
  tributeId: number;
  at: number;
  kind: string;
  message: string;
}
interface Place {
  name: string;
  lat: number;
  lng: number;
  radiusM: number;
}
/** A mine or spycam that lay at a place for a while. */
export interface Planted {
  icon: string;
  lat: number;
  lng: number;
  from: number;
  to: number | null;
}

/**
 * Mines, spycams, scanners and radios used during the game, read from the private news their owners
 * got (written in routes/player.ts, routes/games.ts and games/strikes.ts: keep the two in step).
 * `news` is oldest first.
 */
export function gadgetNotes(
  news: GadgetNews[],
  name: (tributeId: number) => string,
  placeCalled: (name: string) => Place | undefined,
  spotOf: (tributeId: number, at: number) => { lat: number; lng: number } | null,
): { notes: ReplayNote[]; planted: Planted[] } {
  const notes: ReplayNote[] = [];
  const planted: (Planted & { place: string; owner: number })[] = [];
  for (const { tributeId, at, message } of news) {
    const who = name(tributeId);
    const add = (
      icon: string,
      text: string,
      place: Place | undefined,
      effect?: (p: Place) => ReplayEffect,
    ) =>
      notes.push({
        at,
        icon,
        text,
        spot: place ? { lat: place.lat, lng: place.lng } : spotOf(tributeId, at),
        effect: place && effect?.(place),
        minor: false,
      });

    let m = /You planted a (mine|spycam) at (.+?)\. (?:The next one|You see everyone)/.exec(
      message,
    );
    if (m) {
      const icon = m[1] === 'mine' ? '💣' : '📹';
      const place = placeCalled(m[2]!);
      add(icon, `${who} planted a ${m[1]} at ${m[2]}`, place, (p) => ({
        kind: 'plant',
        at: p,
        icon,
      }));
      if (place) {
        const { lat, lng } = place;
        planted.push({ icon, lat, lng, from: at, to: null, place: m[2]!, owner: tributeId });
      }
      continue;
    }
    m = /A mine went off at (.+)! You lost (\d+) HP/.exec(message);
    if (m) {
      // The oldest one there.
      const mine = planted.find((p) => p.icon === '💣' && p.place === m![1] && p.to === null);
      if (mine) mine.to = at;
      const whose = !mine
        ? 'a mine'
        : mine.owner === tributeId
          ? 'their own mine'
          : `${name(mine.owner)}’s mine`;
      add('💥', `${who} set off ${whose} at ${m[1]}: −${m[2]} HP`, placeCalled(m[1]!), (p) => ({
        kind: 'blast',
        at: p,
        radiusM: p.radiusM,
        plane: false,
      }));
      continue;
    }
    m = /You scanned (.+): (no mines|a mine is|\d+ mines are)/.exec(message);
    if (m) {
      const found = m[2]!.replace(/ (is|are)$/, '');
      const result = found === 'no mines' ? found : `${found} found!`;
      add('🔍', `${who} scanned ${m[1]}: ${result}`, placeCalled(m[1]!), (p) => ({
        kind: 'scan',
        at: p,
        radiusM: p.radiusM,
      }));
      continue;
    }
    m = /You called in an airstrike on (.+)\. The Gamemakers will decide/.exec(message);
    if (m) {
      const place = placeCalled(m[1]!);
      const from = spotOf(tributeId, at);
      const text = `${who} radioed in an airstrike on ${m[1]}`;
      if (from && place) notes.push(signal(at, '📻', text, from, place));
      else add('📻', text, place);
      continue;
    }
    m = /turned down your airstrike on (.+)\.$/.exec(message);
    if (m)
      add('📻', `The Gamemakers turned down ${who}’s airstrike on ${m[1]}`, placeCalled(m[1]!));
  }
  return {
    notes,
    planted: planted.map(({ icon, lat, lng, from, to }) => ({ icon, lat, lng, from, to })),
  };
}

/** A note that reaches from one spot to another, with both in the picture. */
export function signal(
  at: number,
  icon: string,
  text: string,
  from: { lat: number; lng: number },
  to: { lat: number; lng: number },
): ReplayNote {
  const start = { lat: from.lat, lng: from.lng };
  const end = { lat: to.lat, lng: to.lng };
  const north = (end.lat - start.lat) * 111_195;
  const east = (end.lng - start.lng) * 111_195 * Math.cos((start.lat * Math.PI) / 180);
  return {
    at,
    icon,
    text,
    spot: { lat: (start.lat + end.lat) / 2, lng: (start.lng + end.lng) / 2 },
    // Room for the names above and the text below.
    radiusM: Math.hypot(north, east) * 0.85,
    effect: { kind: 'signal', from: start, to: end },
    minor: false,
  };
}
