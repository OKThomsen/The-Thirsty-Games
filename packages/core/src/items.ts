/**
 * The item catalogue. Dice are physical: a weapon says which roll of two dice counts as a hit,
 * the player marks hits in the app, and the app deducts `damage` per hit.
 * Faster weapons (higher `speed`) roll first.
 */
export type ItemKind = 'weapon' | 'supply';

export interface Weapon {
  key: string;
  kind: 'weapon';
  name: string;
  damage: number;
  /** Higher rolls first. */
  speed: number;
  /** Shown to players: what to roll on two dice to hit. */
  hitRule: string;
}

export interface Supply {
  key: string;
  kind: 'supply';
  name: string;
  description: string;
  /** HP restored when used (0 for non-healing supplies). */
  heal: number;
}

export type Item = Weapon | Supply;

export const ITEMS: readonly Item[] = [
  { key: 'fists', kind: 'weapon', name: 'Fists', damage: 1, speed: 3, hitRule: 'Any double' },
  { key: 'knife', kind: 'weapon', name: 'Knife', damage: 2, speed: 5, hitRule: 'Sum of 7 or more' },
  { key: 'spear', kind: 'weapon', name: 'Spear', damage: 3, speed: 3, hitRule: 'Sum of 8 or more' },
  { key: 'axe', kind: 'weapon', name: 'Axe', damage: 4, speed: 2, hitRule: 'Sum of 9 or more' },
  { key: 'sword', kind: 'weapon', name: 'Sword', damage: 3, speed: 4, hitRule: 'Sum of 8 or more' },
  { key: 'bow', kind: 'weapon', name: 'Bow', damage: 3, speed: 6, hitRule: 'At least one 6' },
  { key: 'trident', kind: 'weapon', name: 'Trident', damage: 5, speed: 2, hitRule: 'Sum of 10 or more' },
  { key: 'bandage', kind: 'supply', name: 'Bandage', description: 'Restores 2 HP', heal: 2 },
  { key: 'medkit', kind: 'supply', name: 'Medkit', description: 'Restores 5 HP', heal: 5 },
  { key: 'bread', kind: 'supply', name: 'District bread', description: 'Restores 1 HP', heal: 1 },
];

/** Fists are always available and never take a weapon slot. */
export const DEFAULT_WEAPON = 'fists';
/** A tribute carries at most this many weapons (fists not counted). */
export const MAX_WEAPONS = 2;
export const STARTING_HP = 10;

export function itemByKey(key: string): Item | undefined {
  return ITEMS.find((item) => item.key === key);
}
