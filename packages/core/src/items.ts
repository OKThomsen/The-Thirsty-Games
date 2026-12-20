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
  icon: string;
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
  icon: string;
  description: string;
  /** HP restored when used (0 for non-healing supplies). */
  heal: number;
}

export type Item = Weapon | Supply;

export const ITEMS: readonly Item[] = [
  { key: 'fists', icon: '👊', kind: 'weapon', name: 'Fists', damage: 1, speed: 3, hitRule: 'Any double' },
  { key: 'knife', icon: '🔪', kind: 'weapon', name: 'Knife', damage: 2, speed: 5, hitRule: 'Sum of 7 or more' },
  { key: 'spear', icon: '🗡️', kind: 'weapon', name: 'Spear', damage: 3, speed: 3, hitRule: 'Sum of 8 or more' },
  { key: 'axe', icon: '🪓', kind: 'weapon', name: 'Axe', damage: 4, speed: 2, hitRule: 'Sum of 9 or more' },
  { key: 'sword', icon: '⚔️', kind: 'weapon', name: 'Sword', damage: 3, speed: 4, hitRule: 'Sum of 8 or more' },
  { key: 'bow', icon: '🏹', kind: 'weapon', name: 'Bow', damage: 3, speed: 6, hitRule: 'At least one 6' },
  { key: 'trident', icon: '🔱', kind: 'weapon', name: 'Trident', damage: 5, speed: 2, hitRule: 'Sum of 10 or more' },
  { key: 'bandage', icon: '🩹', kind: 'supply', name: 'Bandage', description: 'Restores 2 HP', heal: 2 },
  { key: 'medkit', icon: '💊', kind: 'supply', name: 'Medkit', description: 'Restores 5 HP', heal: 5 },
  { key: 'bread', icon: '🍞', kind: 'supply', name: 'District bread', description: 'Restores 1 HP', heal: 1 },
];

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
