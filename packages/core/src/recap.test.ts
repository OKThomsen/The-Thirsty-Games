import { describe, expect, it } from 'vitest';
import { computeRecap, type RecapInput } from './recap.js';

const t = (id: number, name: string, diedAt: string | null, extra = {}) => ({
  id,
  name,
  alive: diedAt === null,
  diedAt,
  death: null,
  stats: {},
  ...extra,
});

const input: RecapInput = {
  startedAt: '2026-12-20T18:00:00Z',
  finishedAt: '2026-12-20T23:00:00Z',
  tributes: [
    t(1, 'Anna', null, { stats: { bars: [1, 2, 3], walkedM: 4200.4 } }),
    t(2, 'Bo', '2026-12-20T20:00:00Z', { death: { cause: 'battle', by: 1 } }),
    t(3, 'Cille', '2026-12-20T21:00:00Z', { death: { cause: 'zone' } }),
  ],
  battles: [
    {
      attackerId: 1,
      defenderId: 2,
      outcome: 'killed',
      winner: 'attacker',
      endedAt: '2026-12-20T20:00:00Z',
      log: [
        { side: 'attacker', kind: 'miss', dice: [1, 1] },
        { side: 'defender', kind: 'hit', dice: [3, 4], damage: 3 },
        { side: 'attacker', kind: 'hit', dice: [6, 6], damage: 10 },
      ],
    },
    {
      attackerId: 3,
      defenderId: 1,
      outcome: 'fled',
      winner: 'defender',
      endedAt: '2026-12-20T20:30:00Z',
      log: [{ side: 'attacker', kind: 'fled', dice: [5, 4] }],
    },
    // Called off before anything happened: not a battle.
    { attackerId: 2, defenderId: 3, outcome: 'cancelled', winner: null, endedAt: null, log: [] },
  ],
  gifts: [{ tributeId: 3 }, { tributeId: 3 }],
  trades: [{ fromId: 2, toId: 3 }],
  photos: [{ tributeId: 2 }, { tributeId: 2 }, { tributeId: 1 }],
};

describe('recap', () => {
  const recap = computeRecap(input);
  const p = (id: number) => recap.players.find((x) => x.id === id)!;
  const award = (key: string) => recap.awards.find((a) => a.key === key);

  it('places survivors first, then the fallen by how long they lasted', () => {
    expect(recap.winners).toEqual([1]);
    expect(recap.players.map((x) => [x.name, x.place])).toEqual([
      ['Anna', 1],
      ['Cille', 2],
      ['Bo', 3],
    ]);
    expect(p(2).survivedMs).toBe(2 * 3600_000);
    expect(p(1).survivedMs).toBe(5 * 3600_000);
  });

  it('counts kills, hits, damage, dice and escapes from the battle logs', () => {
    expect(p(1)).toMatchObject({ kills: 1, battles: 2, hits: 1, misses: 1, damageDealt: 10 });
    expect(p(1)).toMatchObject({ damageTaken: 3, doubles: 2, snakeEyes: 1, boxcars: 1 });
    expect(p(2)).toMatchObject({ battles: 1, damageDealt: 3, damageTaken: 10 });
    expect(p(3)).toMatchObject({ escapes: 1, battles: 1, gifts: 2, trades: 1 });
  });

  it('hands out awards, sharing them on a tie', () => {
    expect(award('first_blood')?.tributeIds).toEqual([1]);
    expect(award('kills')).toMatchObject({ tributeIds: [1], value: '1 kill' });
    expect(award('gifts')).toMatchObject({ tributeIds: [3], value: '2 gifts' });
    expect(award('walked')?.value).toBe('4.2 km walked');
    expect(award('bars')?.value).toBe('3 bars visited');
    expect(award('trades')?.tributeIds).toEqual([3, 2]);
    expect(award('pacifist')?.tributeIds).toEqual([3]);
    expect(award('photos')).toMatchObject({ tributeIds: [2], value: '2 photos taken' });
    // Nobody healed: no medic.
    expect(award('medic')).toBeUndefined();
  });
});
