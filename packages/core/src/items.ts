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
  {
    key: 'radio',
    icon: '📻',
    kind: 'supply',
    name: 'Radio',
    description:
      'Call in an airstrike on a bar. If the Gamemakers agree, it is flattened and everyone there gets hurt.',
    heal: 0,
  },
  {
    key: 'mine',
    icon: '💣',
    kind: 'supply',
    name: 'Mine',
    description:
      'Plant it at the bar you are at. The next tribute to touch the loot there (you too) takes 4 damage.',
    heal: 0,
  },
  {
    key: 'spycam',
    icon: '📹',
    kind: 'supply',
    name: 'Spycam',
    description:
      'Plant it at the bar you are at. You see every tribute who comes there, for as long as they stay.',
    heal: 0,
  },
  {
    key: 'scanner',
    icon: '🔍',
    kind: 'supply',
    name: 'Scanner',
    description:
      'Scan the bar you are at before you touch the loot: it tells you whether a mine is planted there. Used up.',
    heal: 0,
  },
];

/** The item that lets its carrier follow another tribute on the map. */
export const TRACKER = 'tracker';
/** Calls in an airstrike on a place (the gamemaster confirms it). */
export const RADIO = 'radio';
/** Planted at a bar: hurts the next tribute who touches the loot there. */
export const MINE = 'mine';
/** Planted at a bar: shows its planter every tribute standing there. */
export const SPYCAM = 'spycam';
/** Used at a bar: tells whether a mine is planted there. */
export const SCANNER = 'scanner';

/** An airstrike lands this many minutes after the gamemaster confirms it (by default). */
export const AIRSTRIKE_DELAY_MIN = 5;
/** HP an airstrike takes from everyone at the place (by default). */
export const AIRSTRIKE_DAMAGE = 8;
/** HP a mine takes from whoever sets it off. */
export const MINE_DAMAGE = 4;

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
