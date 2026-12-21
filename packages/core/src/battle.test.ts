import { describe, expect, it } from 'vitest';
import {
  describeHit,
  firstStriker,
  fleeSucceeds,
  isHit,
  speedEdge,
  startingWeapon,
  validDice,
  weaponChoices,
  weaponFor,
} from './battle.js';
import { itemByKey, type Weapon } from './items.js';

const weapon = (key: string) => itemByKey(key) as Weapon;

describe('battle rules', () => {
  it('checks hit rules', () => {
    expect(isHit({ sum: 8 }, [3, 5])).toBe(true);
    expect(isHit({ sum: 8 }, [3, 4])).toBe(false);
    expect(isHit({ double: true }, [2, 2])).toBe(true);
    expect(isHit({ double: true }, [2, 3])).toBe(false);
    expect(isHit({ face: 6 }, [1, 6])).toBe(true);
    expect(isHit({ face: 6 }, [5, 5])).toBe(false);
    expect(describeHit({ sum: 7 })).toBe('a total of 7 or more');
  });

  it('validates dice', () => {
    expect(validDice([1, 6])).toBe(true);
    expect(validDice([0, 6])).toBe(false);
    expect(validDice([7, 1])).toBe(false);
    expect(validDice([3])).toBe(false);
  });

  it('starts with the first carried weapon and offers fists too', () => {
    expect(startingWeapon(['bread', 'sword', 'knife'])).toBe('sword');
    expect(startingWeapon(['bread'])).toBe('fists');
    // The primary weapon, while it is still carried.
    expect(startingWeapon(['sword', 'knife'], 'knife')).toBe('knife');
    expect(startingWeapon(['sword', 'knife'], 'fists')).toBe('fists');
    expect(startingWeapon(['sword'], 'knife')).toBe('sword');
    expect(speedEdge(weapon('trident'), weapon('sword'))).toEqual({ first: 'defender', by: 2 });
    expect(speedEdge(weapon('knife'), weapon('sword'))).toEqual({ first: 'attacker', by: 1 });
    expect(weaponChoices(['knife', 'bread', 'knife'])).toEqual(['fists', 'knife']);
  });

  it('lets the faster weapon strike first, the attacker on a tie', () => {
    expect(firstStriker(weapon('axe'), weapon('bow'))).toBe('defender');
    expect(firstStriker(weapon('bow'), weapon('axe'))).toBe('attacker');
    expect(firstStriker(weapon('spear'), weapon('fists'))).toBe('attacker');
  });

  it('falls back to fists for weapons not carried', () => {
    expect(weaponFor('sword', ['sword']).key).toBe('sword');
    expect(weaponFor('sword', ['knife']).key).toBe('fists');
    expect(weaponFor('bread', ['bread']).key).toBe('fists');
    expect(weaponFor(null, []).key).toBe('fists');
  });

  it('needs a high enough roll to flee', () => {
    expect(fleeSucceeds([4, 4])).toBe(true);
    expect(fleeSucceeds([3, 4])).toBe(false);
  });
});
