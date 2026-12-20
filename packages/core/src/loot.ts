import { itemByKey, MAX_WEAPONS } from './items.js';

/** What searching a bar can give, and how likely each is (weights, not percentages). */
export const LOOT_TABLE: readonly { key: string; weight: number }[] = [
  { key: 'bread', weight: 30 },
  { key: 'bandage', weight: 25 },
  { key: 'medkit', weight: 8 },
  { key: 'knife', weight: 10 },
  { key: 'spear', weight: 7 },
  { key: 'sword', weight: 6 },
  { key: 'bow', weight: 5 },
  { key: 'axe', weight: 5 },
  { key: 'trident', weight: 2 },
];

/** Picks an item from the loot table. `random` returns [0, 1), like Math.random. */
export function rollLoot(random: () => number = Math.random): string {
  const total = LOOT_TABLE.reduce((sum, entry) => sum + entry.weight, 0);
  let roll = random() * total;
  for (const entry of LOOT_TABLE) {
    roll -= entry.weight;
    if (roll < 0) return entry.key;
  }
  return LOOT_TABLE[LOOT_TABLE.length - 1]!.key;
}

export const weaponCount = (items: readonly string[]) =>
  items.filter((key) => itemByKey(key)?.kind === 'weapon').length;

/**
 * Gives a tribute an item. A weapon with both hands full isn't added: it becomes `pending`, and
 * the player chooses a weapon to drop for it, or leaves it.
 */
export function giveItem(items: readonly string[], key: string): { items: string[]; pending: string | null } {
  if (itemByKey(key)?.kind === 'weapon' && weaponCount(items) >= MAX_WEAPONS) {
    return { items: [...items], pending: key };
  }
  return { items: [...items, key], pending: null };
}

/** Removes one of `key` (an item can be carried more than once). */
export function withoutItem(items: readonly string[], key: string): string[] | null {
  const index = items.indexOf(key);
  if (index === -1) return null;
  return [...items.slice(0, index), ...items.slice(index + 1)];
}
