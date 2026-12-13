import { describe, it, expect } from 'vitest';
import { BUFF_DATABASE, buffMultiplierLabel, resolveBuffEffects, resolveBuffMultiplier } from './buffDatabase';
import { combineEffects, applyEffects } from './weaponEffects';
import { calculateTTK } from './damageMath';
import { calcDps } from './dpsCalc';
import { lookupWeaponStat } from './weaponStats';
import { buildDamageProfile } from './weaponSystemAdapter';
import { findWeapon, loadRealData } from '../test/realData';
import type { Weapon } from '../types/weapon';

/**
 * Regression: Firing Line used to be a whole-damage ×1.2, so body shots got +20% too.
 * Clarity (hashes 1771339417 and 395388285): "20% increased Precision Damage".
 */
const fl = BUFF_DATABASE['firing_line'];
const flEffects = (mode: 'pve' | 'pvp') => combineEffects([resolveBuffEffects(fl, mode, null)]);

const hasTiming = (x: Weapon) => lookupWeaponStat(x.itemSubType, x.ammoType, x.intrinsicTrait?.name ?? null, x.baseName ?? x.name) != null;
const canRollFl = (x: Weapon) => x.perkSockets.some((c) => c.perks.some((p) => p.name === 'Firing Line'));
/** Every weapon that can roll Firing Line and has timing data. */
const rollers = loadRealData().weapons.filter((x) => canRollFl(x) && hasTiming(x));
// A Legendary sniper that can roll Firing Line (snipers have an archetype row, so the damage profile works).
const w = findWeapon((x) => x.rarity === 'Legendary' && x.itemTypeDisplayName === 'Sniper Rifle' && canRollFl(x) && hasTiming(x));
const base = lookupWeaponStat(w.itemSubType, w.ammoType, w.intrinsicTrait?.name ?? null, w.baseName ?? w.name)!;

describe('Firing Line boosts precision damage only', () => {
  it('leaves body damage alone and adds 20% to precision damage', () => {
    for (const mode of ['pve', 'pvp'] as const) {
      expect(resolveBuffMultiplier(fl, mode, w)).toBe(1);
      const entry = applyEffects(base, flEffects(mode));
      expect(entry.bodyDamage).toBe(base.bodyDamage);
      expect(entry.critDamage).toBeCloseTo(base.critDamage * 1.2, 6);
    }
  });

  it('TTK treats it as +20% precision damage, not +20% to every hit', () => {
    const precisionOnly = { critMult: 1.2, shotDelayMult: 1, chargeMult: 1 };
    const tiers = ['Minor', 'Major / Elite', 'Miniboss', 'Boss', 'Champion'];
    let differs = 0;
    for (const x of rollers) {
      for (const tier of tiers) {
        const withFl = calculateTTK('pve', x, resolveBuffMultiplier(fl, 'pve', x), 230, tier, undefined, flEffects('pve'));
        const wanted = calculateTTK('pve', x, 1, 230, tier, undefined, precisionOnly);
        const wholeDamage = calculateTTK('pve', x, 1.2, 230, tier);
        expect(withFl).toEqual(wanted);
        if (JSON.stringify(wanted) !== JSON.stringify(wholeDamage)) differs++;
      }
    }
    // The old ×1.2-on-everything model gives a different kill on at least some of these weapons.
    expect(differs).toBeGreaterThan(0);
  });

  it('all-precision DPS goes up by 20%', () => {
    const args = [w.itemSubType, w.ammoType, w.intrinsicTrait?.name ?? null, w.itemTypeDisplayName,
      w.baseStats['Reload'] ?? 0, w.baseStats['Magazine'] ?? 1, 'Minor'] as const;
    const off = calcDps(...args, undefined, w.baseName ?? w.name)!;
    const on = calcDps(...args, flEffects('pve'), w.baseName ?? w.name)!;
    expect(on.bodyDamage).toBe(off.bodyDamage);
    expect(on.critDamage).toBeCloseTo(off.critDamage * 1.2, 1);
  });

  it('the damage profile, which uses a precision hit, still counts Firing Line', () => {
    const off = buildDamageProfile(w, w.baseStats, 'pvp', 1);
    const on = buildDamageProfile(w, w.baseStats, 'pvp', resolveBuffMultiplier(fl, 'pvp', w), flEffects('pvp'));
    expect(off).not.toBeNull();
    expect(on).not.toBeNull();
    expect(JSON.stringify(on!.result)).not.toBe(JSON.stringify(off!.result));
  });

  it('is labelled by its precision bonus, not ×1.00', () => {
    expect(buffMultiplierLabel(fl)).toBe('1.20 precision');
    expect(buffMultiplierLabel(BUFF_DATABASE['bait_and_switch'])).toBe('1.30');
  });
});
