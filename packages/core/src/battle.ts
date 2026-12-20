import { DEFAULT_WEAPON, itemByKey, type HitRule, type Weapon } from './items.js';

/**
 * Battles with physical dice. Each round both tributes pick a weapon; the faster weapon strikes
 * first (the attacker on a tie). A strike is one roll of two dice, which the striker taps in; the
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

/** Who strikes first this round. */
export const firstStriker = (attacker: Weapon, defender: Weapon): Side =>
  defender.speed > attacker.speed ? 'defender' : 'attacker';
