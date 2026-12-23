import { describe, expect, it } from 'vitest';
import { ODENSE } from './geo.js';
import {
  afterTrade,
  withoutAll,
  giveItem,
  hasRoomFor,
  LOOT_TABLE,
  lootPercentages,
  lootWeightsFor,
  DEFAULT_LOOT_WEIGHTS,
  addedItems,
  photoNeeded,
  presetLoot,
  RANDOM_ITEM,
  rollItems,
  startingStock,
  rollLoot,
  takeItem,
  withoutItem,
} from './loot.js';
import { duePenalties, intervalText, recordHits, ZONE_INTERVAL_S } from './penalties.js';

describe('loot', () => {
  it('maps the whole random range onto the table', () => {
    expect(rollLoot(() => 0)).toBe(LOOT_TABLE[0]!.key);
    expect(rollLoot(() => 0.999999)).toBe(LOOT_TABLE[LOOT_TABLE.length - 1]!.key);
  });

  it('rolls only items the gamemaster gave a weight', () => {
    const weights = { knife: 1, bow: 3, bread: 0 };
    expect(rollLoot(() => 0, weights)).toBe('knife');
    expect(rollLoot(() => 0.3, weights)).toBe('bow');
    expect(rollItems(50, Math.random, weights).every((k) => k === 'knife' || k === 'bow')).toBe(
      true,
    );
    expect(startingStock([RANDOM_ITEM], () => 0.99, weights)).toEqual(['bow']);
    expect(lootPercentages(weights)).toEqual({ knife: 25, bow: 75 });
  });

  it('falls back to the default table when every weight is 0', () => {
    expect(rollLoot(() => 0, { knife: 0 })).toBe(LOOT_TABLE[0]!.key);
    expect(lootWeightsFor(null, 'poi')).toBe(DEFAULT_LOOT_WEIGHTS);
    expect(lootWeightsFor({ bar: { knife: 1 }, poi: { bow: 1 } }, 'poi')).toEqual({ bow: 1 });
  });

  it('holds back a weapon when both hands are full', () => {
    expect(giveItem(['knife'], 'bow')).toEqual({ items: ['knife', 'bow'], pending: null });
    expect(giveItem(['knife', 'axe', 'bread'], 'bow')).toEqual({
      items: ['knife', 'axe', 'bread'],
      pending: 'bow',
    });
    expect(giveItem(['knife', 'axe'], 'medkit').pending).toBeNull();
  });

  it('holds back a supply when the backpack is full', () => {
    const full = ['bread', 'bread', 'bandage', 'medkit'];
    expect(hasRoomFor(full, 'bread')).toBe(false);
    expect(hasRoomFor(full, 'knife')).toBe(true);
    expect(giveItem(full, 'bandage').pending).toBe('bandage');
  });

  it('takes items, swapping within the same slot only', () => {
    expect(takeItem(['knife'], 'bow')).toEqual(['knife', 'bow']);
    expect(takeItem(['knife', 'axe'], 'bow')).toBeNull();
    expect(takeItem(['knife', 'axe'], 'bow', 'axe')).toEqual(['knife', 'bow']);
    expect(takeItem(['knife', 'axe', 'bread'], 'bow', 'bread')).toBeNull();
    expect(takeItem(['knife', 'axe'], 'bow', 'sword')).toBeNull();
  });

  it('rolls a stock of items', () => {
    expect(rollItems(3, () => 0)).toEqual(['bread', 'bread', 'bread']);
  });

  it('removes one copy of an item', () => {
    expect(withoutItem(['bread', 'knife', 'bread'], 'bread')).toEqual(['knife', 'bread']);
    expect(withoutItem(['knife'], 'bow')).toBeNull();
  });
});

describe('preset bar loot', () => {
  it('gives STARTING_STOCK random items when the arena sets none', () => {
    expect(presetLoot(undefined)).toEqual([RANDOM_ITEM, RANDOM_ITEM, RANDOM_ITEM]);
    expect(startingStock(undefined, () => 0)).toEqual(['bread', 'bread', 'bread']);
  });

  it('keeps preset items and rolls only the random ones', () => {
    expect(startingStock(['sword', RANDOM_ITEM, 'medkit'], () => 0)).toEqual([
      'sword',
      'bread',
      'medkit',
    ]);
  });

  it('allows an empty bar', () => {
    expect(startingStock([])).toEqual([]);
  });
});

describe('photos before loot', () => {
  it('asks for a first photo', () => {
    expect(photoNeeded(null, null, null)).toBe(true);
  });
  it('does not ask again until a restock', () => {
    expect(photoNeeded(100, null, 50)).toBe(false);
    expect(photoNeeded(100, 80, 200)).toBe(false);
  });
  it('asks again after a restock only if they came back after it', () => {
    // Stood there through the airdrop.
    expect(photoNeeded(100, 150, 90)).toBe(false);
    // Left and came back after the airdrop.
    expect(photoNeeded(100, 150, 160)).toBe(true);
  });
  it('finds what was added to a pile', () => {
    expect(addedItems(['bread', 'knife'], ['knife', 'bread', 'bread'])).toEqual(['bread']);
    expect(addedItems(['bread', 'knife'], ['knife'])).toEqual([]);
  });
});

describe('penalties', () => {
  const zone = { center: ODENSE, radiusM: 500 };
  const now = new Date('2026-12-20T20:00:00Z');
  const outside = { lat: ODENSE.lat + 0.01, lng: ODENSE.lng, seenAt: now };
  const inside = { ...ODENSE, seenAt: now };
  const fog = {
    id: 7,
    name: 'Poison fog',
    area: { center: ODENSE, radiusM: 50 },
    district: null,
    damage: 2,
    intervalS: 180,
    startsAt: now.toISOString(),
    started: true,
    endsAt: null,
  };

  it('hurts tributes outside the zone, once per interval', () => {
    expect(duePenalties(outside, zone, [], {}, now)).toEqual([
      { key: 'zone', label: 'Outside the arena', damage: 1, first: true },
    ]);
    const ago = (s: number) => ({ zone: new Date(now.getTime() - s * 1000).toISOString() });
    expect(duePenalties(outside, zone, [], ago(ZONE_INTERVAL_S - 5), now)).toEqual([]);
    expect(duePenalties(outside, zone, [], ago(ZONE_INTERVAL_S), now)).toHaveLength(1);
    // The server's timer may run a little early.
    expect(duePenalties(outside, zone, [], ago(ZONE_INTERVAL_S - 0.01), now)).toHaveLength(1);
  });

  it('knows the first hit from the next ones in a row', () => {
    const after = (s: number) => new Date(now.getTime() + s * 1000);
    const seen = (at: Date) => ({ ...outside, seenAt: at });
    const hits = duePenalties(outside, zone, [], {}, now);
    const log = recordHits({}, hits, now);
    const next = (s: number) => duePenalties(seen(after(s)), zone, [], log, after(s))[0]?.first;
    expect(next(ZONE_INTERVAL_S)).toBe(false);
    expect(next(ZONE_INTERVAL_S * 10)).toBe(true);
    // A grace period isn't a hit.
    const grace = { zone: after(-ZONE_INTERVAL_S).toISOString() };
    expect(duePenalties(outside, zone, [], grace, now)[0]?.first).toBe(true);
  });

  it('leaves tributes alone until a hazard has started', () => {
    expect(duePenalties(inside, zone, [{ ...fog, started: false }], {}, now)).toEqual([]);
  });

  it('hurts everyone in a district a hazard fills, and nobody else', () => {
    const flood = { ...fog, area: null, district: 'Vest' };
    expect(duePenalties(inside, zone, [flood], {}, now, 'Vest')).toHaveLength(1);
    expect(duePenalties(inside, zone, [flood], {}, now, 'Øst')).toEqual([]);
    expect(duePenalties(inside, zone, [flood], {}, now, null)).toEqual([]);
  });

  it('writes intervals in words', () => {
    expect([15, 60, 90, 300].map(intervalText)).toEqual([
      '15 seconds',
      'minute',
      '90 seconds',
      '5 minutes',
    ]);
  });

  it('hurts tributes inside a hazard', () => {
    expect(duePenalties(inside, zone, [fog], {}, now).map((p) => p.key)).toEqual(['hazard:7']);
    const old = new Date(now.getTime() - 3 * 60_000).toISOString();
    expect(duePenalties(inside, zone, [fog], { 'hazard:7': old }, now)).toHaveLength(1);
  });

  it('ignores stale positions', () => {
    const stale = { ...outside, seenAt: new Date(now.getTime() - 11 * 60_000) };
    expect(duePenalties(stale, zone, [fog], {}, now)).toEqual([]);
    expect(duePenalties(null, zone, [fog], {}, now)).toEqual([]);
  });
});

describe('trading', () => {
  it('removes items as a multiset', () => {
    expect(withoutAll(['bread', 'bread', 'knife'], ['bread', 'knife'])).toEqual(['bread']);
    expect(withoutAll(['bread'], ['bread', 'bread'])).toBeNull();
  });

  it('checks what each side ends up with', () => {
    expect(afterTrade(['knife', 'bread'], ['knife'], ['sword'])).toEqual(['bread', 'sword']);
    expect(afterTrade(['knife'], ['bow'], [])).toBe('missing');
    expect(afterTrade(['knife', 'axe'], [], ['sword'])).toBe('full');
    expect(afterTrade(['knife', 'axe'], ['axe'], ['sword'])).toEqual(['knife', 'sword']);
  });
});
