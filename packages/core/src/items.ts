/**
 * The item catalogue. Dice are physical: a weapon says which roll of two dice counts as a hit,
 * the striker taps what they rolled, and the app deducts `damage` on a hit.
 * Faster weapons (higher `speed`) roll first.
 */
/** A hit on two dice: a total of at least `min`, any double, or at least one die showing `face`. */
export type HitRule = { sum: number } | { double: true } | { face: number };

export type ItemKind = 'weapon' | 'supply';

export interface Weapon {
  key: string;
  kind: 'weapon';
  name: string;
  icon: string;
  damage: number;
  /** Higher rolls first. */
  speed: number;
  /** What a roll of two dice must show to hit. */
  hit: HitRule;
}

export interface Supply {
  key: string;
  kind: 'supply';
  name: string;
  icon: string;
  description: string;
  /** HP restored when used (0 for non-healing supplies). */
  heal: number;
}

export type Item = Weapon | Supply;

export const ITEMS: readonly Item[] = [
  {
    key: 'fists',
    icon: '👊',
    kind: 'weapon',
    name: 'Fists',
    damage: 1,
    speed: 3,
    hit: { double: true },
  },
  { key: 'knife', icon: '🔪', kind: 'weapon', name: 'Knife', damage: 2, speed: 5, hit: { sum: 7 } },
  { key: 'spear', icon: '🗡️', kind: 'weapon', name: 'Spear', damage: 3, speed: 3, hit: { sum: 8 } },
  { key: 'axe', icon: '🪓', kind: 'weapon', name: 'Axe', damage: 4, speed: 2, hit: { sum: 9 } },
  { key: 'sword', icon: '⚔️', kind: 'weapon', name: 'Sword', damage: 3, speed: 4, hit: { sum: 8 } },
  { key: 'bow', icon: '🏹', kind: 'weapon', name: 'Bow', damage: 3, speed: 6, hit: { face: 6 } },
  {
    key: 'trident',
    icon: '🔱',
    kind: 'weapon',
    name: 'Trident',
    damage: 5,
    speed: 2,
    hit: { sum: 10 },
  },
  {
    key: 'bandage',
    icon: '🩹',
    kind: 'supply',
    name: 'Bandage',
    description: 'Restores 2 HP',
    heal: 2,
  },
  {
    key: 'medkit',
    icon: '💊',
    kind: 'supply',
    name: 'Medkit',
    description: 'Restores 5 HP',
    heal: 5,
  },
  {
    key: 'bread',
    icon: '🍞',
    kind: 'supply',
    name: 'District bread',
    description: 'Restores 1 HP',
    heal: 1,
  },
  {
    key: 'tracker',
    icon: '📡',
    kind: 'supply',
    name: 'Tracker',
    description:
      "Shows another tribute's location on your map until they're announced fallen. Kept after use.",
    heal: 0,
  },
];

/** The item that lets its carrier follow another tribute on the map. */
export const TRACKER = 'tracker';

/** Fists are always available and never take a weapon slot. */
export const DEFAULT_WEAPON = 'fists';
/** A tribute carries at most this many weapons, in their hands (fists not counted). */
export const MAX_WEAPONS = 2;
/** And at most this many supplies, in their backpack. */
export const BACKPACK_SLOTS = 4;
export const STARTING_HP = 10;

export function itemByKey(key: string): Item | undefined {
  return ITEMS.find((item) => item.key === key);
}
