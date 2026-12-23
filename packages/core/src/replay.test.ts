import { describe, expect, it } from 'vitest';
import { ODENSE } from './geo.js';
import {
  aliveAt,
  buildStoryboard,
  groupPhotos,
  replayZone,
  trackAt,
  type ReplayFight,
  type ReplayInput,
  type ReplayPhoto,
} from './replay.js';

const MIN = 60_000;
const photo = (id: number, at: number, where: string | null = 'at A'): ReplayPhoto => ({
  id,
  tributeId: 1,
  at,
  video: false,
  where,
  spot: ODENSE,
});
const tribute = (id: number, diedAt: number | null = null) => ({
  id,
  name: `T${id}`,
  maxHp: 20,
  diedAt,
  track: [],
});
const kill = (id: number, loser: number, endedAt: number): ReplayFight => ({
  id,
  attackerId: 1,
  defenderId: loser,
  endedAt,
  outcome: 'killed',
  winner: 'attacker',
  log: [{ side: 'attacker', kind: 'hit', dice: [6, 6], damage: 5, hp: 0 }],
  spot: ODENSE,
  filmed: false,
});
const game: ReplayInput = {
  name: 'Test',
  arenaName: null,
  startedAt: 0,
  finishedAt: 120 * MIN,
  startZone: { center: ODENSE, radiusM: 1000 },
  zones: [],
  tributes: [tribute(1), tribute(2, 30 * MIN), tribute(3, 60 * MIN), tribute(4, 90 * MIN)],
  photos: [],
  fights: [],
  notes: [],
  fallen: [],
  winners: [1],
  awards: 7,
};

describe('trackAt', () => {
  it('walks between fixes, and holds the first and last', () => {
    const track: [number, number, number][] = [
      [1000, 1, 1],
      [2000, 2, 3],
    ];
    expect(trackAt([], 5)).toBeNull();
    expect(trackAt(track, 0)).toEqual({ lat: 1, lng: 1 });
    expect(trackAt(track, 1500)).toEqual({ lat: 1.5, lng: 2 });
    expect(trackAt(track, 9000)).toEqual({ lat: 2, lng: 3 });
  });
  it('stands still through a long gap instead of gliding across town', () => {
    const track: [number, number, number][] = [
      [0, 1, 1],
      [60 * MIN, 2, 2],
    ];
    expect(trackAt(track, 58 * MIN)).toEqual({ lat: 1, lng: 1 });
    expect(trackAt(track, 59.5 * MIN)!.lat).toBeCloseTo(1.5);
  });
});

describe('replayZone', () => {
  it('follows each shrink', () => {
    const to = { center: ODENSE, radiusM: 400 };
    const zones = [{ from: game.startZone, to, startAt: 10, endAt: 20 }];
    const at = (t: number) => replayZone({ ...game, zones }, t).radiusM;
    expect([at(5), at(15), at(25)]).toEqual([1000, 700, 400]);
  });
});

describe('aliveAt', () => {
  it('counts a death only after its moment', () => {
    expect([29, 30, 31].map((m) => aliveAt(game.tributes, m * MIN))).toEqual([4, 4, 3]);
  });
});

describe('groupPhotos', () => {
  it('puts photos of one place and moment together', () => {
    const groups = groupPhotos([
      photo(1, 0),
      photo(3, 2 * MIN, 'at B'),
      photo(2, MIN),
      photo(4, 60 * MIN),
    ]);
    expect(groups.map((g) => g.map((p) => p.id))).toEqual([[1, 2], [3], [4]]);
  });
  it('never makes more than 40 moments, and loses no photo', () => {
    const many = Array.from({ length: 300 }, (_, i) => photo(i, i * 6 * MIN));
    const groups = groupPhotos(many);
    expect(groups.length).toBeLessThanOrEqual(40);
    expect(groups.flat()).toHaveLength(300);
  });
});

describe('buildStoryboard', () => {
  it('tells the game in order, without going back in time', () => {
    const scenes = buildStoryboard({
      ...game,
      fights: [kill(1, 2, 30 * MIN), kill(2, 3, 60 * MIN), kill(3, 4, 90 * MIN)],
      photos: [photo(1, 45 * MIN), photo(2, 5 * MIN)],
      fallen: [{ at: 70 * MIN, names: ['T2', 'T3'], remaining: 2 }],
    });
    const times = scenes.flatMap((s) =>
      s.kind === 'map' ? [s.from, s.to] : 'at' in s ? [s.at] : [],
    );
    expect(times).toEqual([...times].sort((a, b) => a - b));
    expect(scenes.filter((s) => s.kind === 'chapter').map((s) => s.title)).toEqual([
      'Let the games begin',
      'First blood',
      'The final three',
      'The final two',
      'The fallen',
    ]);
    expect(scenes.slice(-5).map((s) => s.kind)).toEqual([
      'winner',
      'standings',
      'awards',
      'awards',
      'end',
    ]);
  });
  it('works for a game where nothing happened', () => {
    const scenes = buildStoryboard({ ...game, finishedAt: 0, awards: 0, winners: [] });
    expect(scenes.every((s) => s.durationS > 0)).toBe(true);
  });
  it('shares a moment between small news', () => {
    const note = (at: number) => ({ at, icon: '🤝', text: 'x', spot: null, minor: true });
    const scenes = buildStoryboard({ ...game, notes: [0, 1, 2, 60].map((m) => note(m * MIN)) });
    expect(scenes.flatMap((s) => (s.kind === 'notes' ? [s.notes.length] : []))).toEqual([3, 1]);
  });
});
