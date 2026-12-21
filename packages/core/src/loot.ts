import type { HotspotKind } from './arena.js';
import { BACKPACK_SLOTS, DEFAULT_WEAPON, ITEMS, itemByKey, MAX_WEAPONS } from './items.js';

/** What bars stock, and how likely each is (weights, not percentages). */
export const LOOT_TABLE: readonly { key: string; weight: number }[] = [
  { key: 'bread', weight: 30 },
  { key: 'bandage', weight: 25 },
  { key: 'medkit', weight: 8 },
  { key: 'tracker', weight: 4 },
  { key: 'radio', weight: 2 },
  { key: 'mine', weight: 4 },
  { key: 'spycam', weight: 3 },
  { key: 'scanner', weight: 4 },
  { key: 'knife', weight: 10 },
  { key: 'spear', weight: 7 },
  { key: 'sword', weight: 6 },
  { key: 'bow', weight: 5 },
  { key: 'axe', weight: 5 },
  { key: 'trident', weight: 2 },
];

/** How likely each item is to be rolled (weights, not percentages), by item key. */
export type LootWeights = Record<string, number>;

/** The gamemaster's loot weights, separately for bars and points of interest. */
export interface LootChances {
  bar: LootWeights;
  poi: LootWeights;
}

/** The highest weight the gamemaster can give one item. */
export const MAX_LOOT_WEIGHT = 100;

/** The loot table as weights. */
export const DEFAULT_LOOT_WEIGHTS: LootWeights = Object.fromEntries(
  LOOT_TABLE.map((e) => [e.key, e.weight]),
);

/** The weights for one kind of place: the gamemaster's if set, else the default table. */
export const lootWeightsFor = (
  chances: LootChances | null | undefined,
  kind: HotspotKind = 'bar',
): LootWeights => chances?.[kind] ?? DEFAULT_LOOT_WEIGHTS;

/** The table to roll from: items with a weight above 0 (the default table if there are none). */
function tableOf(weights: LootWeights | undefined): readonly { key: string; weight: number }[] {
  if (!weights) return LOOT_TABLE;
  const table = Object.entries(weights)
    .filter(([key, weight]) => weight > 0 && itemByKey(key) && key !== DEFAULT_WEAPON)
    .map(([key, weight]) => ({ key, weight }));
  return table.length > 0 ? table : LOOT_TABLE;
}

/** Each item's chance (0–100 %) of being the one rolled. */
export function lootPercentages(weights: LootWeights | undefined): Record<string, number> {
  const table = tableOf(weights);
  const total = table.reduce((sum, entry) => sum + entry.weight, 0);
  return Object.fromEntries(table.map((e) => [e.key, (e.weight / total) * 100]));
}

/**
 * Picks an item from the loot table, or from `weights` when given. `random` returns [0, 1),
 * like Math.random.
 */
export function rollLoot(random: () => number = Math.random, weights?: LootWeights): string {
  const table = tableOf(weights);
  const total = table.reduce((sum, entry) => sum + entry.weight, 0);
  let roll = random() * total;
  for (const entry of table) {
    roll -= entry.weight;
    if (roll < 0) return entry.key;
  }
  return table[table.length - 1]!.key;
}

/** `count` random items: a bar's stock, or an airdrop. */
export function rollItems(
  count: number,
  random: () => number = Math.random,
  weights?: LootWeights,
): string[] {
  return Array.from({ length: count }, () => rollLoot(random, weights));
}

/** Every item but fists (which everyone always has): what can be given, carried or stocked. */
export const STOCK_KEYS: readonly string[] = ITEMS.filter((i) => i.key !== DEFAULT_WEAPON).map(
  (i) => i.key,
);

/** In an arena's preset bar loot: "roll a random item here when the game starts". */
export const RANDOM_ITEM = 'random';

/** Random items a bar starts a game with when the arena doesn't say otherwise. */
export const STARTING_STOCK = 3;

/** A bar's preset loot as the arena editor shows it: no preset means STARTING_STOCK random. */
export const presetLoot = (stock: readonly string[] | undefined): string[] =>
  stock ? [...stock] : Array.from({ length: STARTING_STOCK }, () => RANDOM_ITEM);

/** What a bar holds when a game starts: the preset with every RANDOM_ITEM rolled. */
export function startingStock(
  stock: readonly string[] | undefined,
  random: () => number = Math.random,
  weights?: LootWeights,
): string[] {
  return presetLoot(stock).map((key) => (key === RANDOM_ITEM ? rollLoot(random, weights) : key));
}

/**
 * How far (metres, beyond a place's own radius) a player can be and still see what lies there:
 * close enough to decide whether to go in for a drink.
 */
export const STOCK_VISIBLE_M = 100;

/** Where an item is carried: weapons in the hands, everything else in the backpack. */
export type Slot = 'hands' | 'backpack';

export const slotOf = (key: string): Slot =>
  itemByKey(key)?.kind === 'weapon' ? 'hands' : 'backpack';

export const SLOT_SIZE: Record<Slot, number> = { hands: MAX_WEAPONS, backpack: BACKPACK_SLOTS };

/** The items carried in one slot. */
export const inSlot = (items: readonly string[], slot: Slot) =>
  items.filter((key) => slotOf(key) === slot);

export const weaponCount = (items: readonly string[]) => inSlot(items, 'hands').length;

/** Whether there's room for this item: a free hand for a weapon, a free backpack slot otherwise. */
export function hasRoomFor(items: readonly string[], key: string): boolean {
  const slot = slotOf(key);
  return inSlot(items, slot).length < SLOT_SIZE[slot];
}

/**
 * Gives a tribute an item (a sponsor's gift). With no room it isn't added: it becomes `pending`,
 * and the player swaps something for it or leaves it.
 */
export function giveItem(
  items: readonly string[],
  key: string,
): { items: string[]; pending: string | null } {
  if (!hasRoomFor(items, key)) return { items: [...items], pending: key };
  return { items: [...items, key], pending: null };
}

/** Removes one of `key` (an item can be carried more than once); null if it isn't carried. */
export function withoutItem(items: readonly string[], key: string): string[] | null {
  const index = items.indexOf(key);
  if (index === -1) return null;
  return [...items.slice(0, index), ...items.slice(index + 1)];
}

/**
 * Takes `key`, giving up `swap` for it if there's no room. Null when it doesn't work out: no room
 * and no swap, or a swap that isn't carried or doesn't free the right slot.
 */
export function takeItem(items: readonly string[], key: string, swap?: string): string[] | null {
  if (swap === undefined) return hasRoomFor(items, key) ? [...items, key] : null;
  if (slotOf(swap) !== slotOf(key)) return null;
  const without = withoutItem(items, swap);
  return without ? [...without, key] : null;
}

/** Removes each of `keys` once (a multiset difference); null if any isn't carried. */
export function withoutAll(items: readonly string[], keys: readonly string[]): string[] | null {
  let rest: string[] | null = [...items];
  for (const key of keys) {
    rest = rest && withoutItem(rest, key);
    if (!rest) return null;
  }
  return rest;
}

/** Whether a set of items fits the hands and backpack. */
export const fitsLimits = (items: readonly string[]) =>
  inSlot(items, 'hands').length <= MAX_WEAPONS &&
  inSlot(items, 'backpack').length <= BACKPACK_SLOTS;

/**
 * A trade from one side: what they end up with after giving `give` and getting `get`.
 * 'missing' when they no longer carry what they offered, 'full' when the result doesn't fit.
 */
export function afterTrade(
  items: readonly string[],
  give: readonly string[],
  get: readonly string[],
): string[] | 'missing' | 'full' {
  const rest = withoutAll(items, give);
  if (!rest) return 'missing';
  const result = [...rest, ...get];
  return fitsLimits(result) ? result : 'full';
}

/** A cache (items left on the ground) shows on a player's map only this close. Open for tuning. */
export const CACHE_VISIBLE_M = 20;
/** Items dropped this close to an existing cache join it. */
export const CACHE_MERGE_M = 5;
/** How long the winner of a fight has to loot the fallen before the rest is left behind. */
export const LOOT_WINDOW_MS = 10 * 60 * 1000;

/** What a bar asks for before its loot opens; points of interest set their own task. */
export const BAR_PHOTO_TASK = 'Take a photo with a drink in your hand 🍻';

/**
 * Whether a tribute must take a photo at a place before taking its items (times in ms): when they
 * have none there yet, or when it was restocked after their last photo and they arrived after the
 * restock (left and came back). Standing there through a restock doesn't ask again.
 */
export function photoNeeded(
  lastPhotoAt: number | null,
  restockedAt: number | null,
  arrivedAt: number | null,
): boolean {
  if (lastPhotoAt === null) return true;
  if (restockedAt === null || restockedAt <= lastPhotoAt) return false;
  return arrivedAt !== null && arrivedAt >= restockedAt;
}

/** The items in `after` that weren't in `before` (counting duplicates). */
export function addedItems(before: readonly string[], after: readonly string[]): string[] {
  const left = [...before];
  return after.filter((key) => {
    const i = left.indexOf(key);
    if (i === -1) return true;
    left.splice(i, 1);
    return false;
  });
}
