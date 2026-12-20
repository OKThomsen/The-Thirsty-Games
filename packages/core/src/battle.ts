import { DEFAULT_WEAPON, itemByKey, type HitRule, type Weapon } from './items.js';
import { inSlot } from './loot.js';

/**
 * Battles with physical dice, run from one phone or both. Each fighter holds a weapon (kept from
 * round to round, changed whenever); each round the faster weapon strikes first (the attacker on a
 * tie). A strike is one roll of two dice, which the striker taps in; the
 * weapon's hit rule decides, and a hit deals the weapon's damage. Instead of striking, a tribute
 * may try to flee: it needs a total of FLEE_TARGET, and a failed attempt costs the strike.
 */
export type Side = 'attacker' | 'defender';
export type Dice = [number, number];

/** Total two dice must reach to get away. A placeholder, open for tuning. */
export const FLEE_TARGET = 8;

export const other = (side: Side): Side => (side === 'attacker' ? 'defender' : 'attacker');

export const validDice = (dice: readonly number[]): dice is Dice =>
  dice.length === 2 && dice.every((d) => Number.isInteger(d) && d >= 1 && d <= 6);

export function isHit(rule: HitRule, [a, b]: Dice): boolean {
  if ('sum' in rule) return a + b >= rule.sum;
  if ('double' in rule) return a === b;
  return a === rule.face || b === rule.face;
}

export function describeHit(rule: HitRule): string {
  if ('sum' in rule) return `a total of ${rule.sum} or more`;
  if ('double' in rule) return 'any double';
  return `at least one ${rule.face}`;
}

export const fleeSucceeds = ([a, b]: Dice): boolean => a + b >= FLEE_TARGET;

/** The weapon a tribute fights with: a carried weapon by key, otherwise fists. */
export function weaponFor(key: string | null, carried: readonly string[]): Weapon {
  const item =
    key && (key === DEFAULT_WEAPON || carried.includes(key)) ? itemByKey(key) : undefined;
  return (item?.kind === 'weapon' ? item : itemByKey(DEFAULT_WEAPON)) as Weapon;
}

/** The weapons a fighter can choose from: fists and what's in their hands. */
export const weaponChoices = (carried: readonly string[]): string[] => [
  DEFAULT_WEAPON,
  ...new Set(inSlot(carried, 'hands')),
];

/** What a fighter starts a battle holding: their first carried weapon, else fists. */
export const startingWeapon = (carried: readonly string[]): string =>
  inSlot(carried, 'hands')[0] ?? DEFAULT_WEAPON;

/** Who strikes first this round. */
export const firstStriker = (attacker: Weapon, defender: Weapon): Side =>
  defender.speed > attacker.speed ? 'defender' : 'attacker';
