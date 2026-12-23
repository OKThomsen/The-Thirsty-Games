import { describe, expect, it } from 'vitest';
import { gadgetNotes } from './gadgets.js';

const places = ['Bar A', 'St. Bar: B'].map((name, i) => ({ name, lat: i, lng: 0, radiusM: 40 }));
const read = (...lines: [tributeId: number, message: string][]) =>
  gadgetNotes(
    lines.map(([tributeId, message], at) => ({ tributeId, at, kind: '', message })),
    (id) => ['', 'Anna', 'Mads'][id]!,
    (name) => places.find((p) => p.name === name),
    () => ({ lat: 5, lng: 5 }),
  );

describe('gadgetNotes', () => {
  it('follows a mine from planting to going off', () => {
    const { notes, planted } = read(
      [
        1,
        '💣 You planted a mine at Bar A. The next one to touch the loot there gets hurt – you too.',
      ],
      [2, '💣 A mine went off at Bar A! You lost 4 HP.'],
      [1, '💣 Your mine at Bar A went off.'],
    );
    expect(notes.map((n) => [n.text, n.effect?.kind])).toEqual([
      ['Anna planted a mine at Bar A', 'plant'],
      ['Mads set off Anna’s mine at Bar A: −4 HP', 'blast'],
    ]);
    expect(planted).toEqual([{ icon: '💣', lat: 0, lng: 0, from: 0, to: 1 }]);
  });
  it('tells about spycams, scanners and radios', () => {
    const { notes, planted } = read(
      [1, '📹 You planted a spycam at St. Bar: B. You see everyone who comes there.'],
      [2, '🔍 You scanned St. Bar: B: no mines.'],
      [2, '🔍 You scanned Bar A: a mine is planted here! Touching the loot sets it off.'],
      [2, '🔍 You scanned Bar A: 2 mines are planted here! Touching the loot sets one off.'],
      [1, '📻 You called in an airstrike on Bar A. The Gamemakers will decide.'],
      [1, '📻 The Gamemakers turned down your airstrike on Bar A.'],
    );
    expect(notes.map((n) => [n.text, n.effect?.kind])).toEqual([
      ['Anna planted a spycam at St. Bar: B', 'plant'],
      ['Mads scanned St. Bar: B: no mines', 'scan'],
      ['Mads scanned Bar A: a mine found!', 'scan'],
      ['Mads scanned Bar A: 2 mines found!', 'scan'],
      ['Anna radioed in an airstrike on Bar A', 'signal'],
      ['The Gamemakers turned down Anna’s airstrike on Bar A', undefined],
    ]);
    expect(planted.map((p) => p.to)).toEqual([null]);
  });
  it('still tells about a place that is gone, without an effect', () => {
    const { notes } = read([1, '🔍 You scanned Old bar: no mines.']);
    expect(notes[0]).toMatchObject({ spot: { lat: 5, lng: 5 }, effect: undefined });
  });
});
