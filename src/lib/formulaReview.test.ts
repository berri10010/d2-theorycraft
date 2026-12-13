// Regression tests for the formula-review fixes (rebased onto main, December 2026).
import { describe, it, expect } from 'vitest';
import { scalarKey } from './subtypes';
import { getCombatantScalar, findOptimalShots } from './damageMath';
import { calcDps } from './dpsCalc';
import { lookupWeaponStat, isBurstWeapon } from './weaponStats';
import { calcReloadTime } from './reloadTimes';
import { getArchetype } from './archetypes';
import buffs from '../data/buffs.json';
import scalars from '../data/combatantScalars.json';
import { loadRealData } from '../test/realData';

const SCALARS = scalars as Record<string, Record<string, number>>;

describe('combatant scalars', () => {
  it('Heavy Grenade Launchers use their own row (35), Special ones keep row 25', () => {
    expect(scalarKey(23, 3)).toBe('35');
    expect(scalarKey(23, 2)).toBe('25');
    expect(scalarKey(23)).toBe('25');
    expect(getCombatantScalar(23, 'Minor', 3)).toBe(SCALARS['35'].Minor);
    expect(getCombatantScalar(23, 'Minor', 2)).toBe(SCALARS['25'].Minor);
  });

  it('every weapon in the real data maps to an existing scalar row', () => {
    for (const w of loadRealData().weapons) {
      expect(SCALARS[scalarKey(w.itemSubType, w.ammoType)], `${w.name} (${w.itemSubType}/${w.ammoType})`).toBeDefined();
    }
  });
});

describe('Glaive frame lookup', () => {
  it('"<Frame> Glaive" intrinsics resolve to the Glaive rows', () => {
    expect(lookupWeaponStat(33, 2, 'Aggressive Glaive')?.lookup).toBe('Glaive_s_Aggressive');
    expect(lookupWeaponStat(33, 2, 'Adaptive Glaive')?.lookup).toBe('Glaive_s_Adaptive');
    expect(lookupWeaponStat(33, 2, 'Rapid-Fire Glaive')?.lookup).toBe('Glaive_s_Rapid Fire');
  });
});

describe('findOptimalShots', () => {
  it('does not add a shot when HP is an exact multiple of crit damage but float division lands above it', () => {
    // 0.9 / 0.03 === 30.000000000000004 and 30 * 0.03 === 0.8999999999999999 in floating point,
    // so a bare ceil() said 31 shots and the damage check rejected an all-crit 30.
    expect(0.9 / 0.03).toBeGreaterThan(30);
    expect(findOptimalShots(0.01, 0.03, 0.9)).toEqual([30, 30, 0]);
  });
});

describe('burst weapon sustained DPS', () => {
  it('spends one magazine round per bullet, not per burst', () => {
    const w = loadRealData().weapons.find((x) => {
      const e = lookupWeaponStat(x.itemSubType, x.ammoType, x.intrinsicTrait?.name ?? null, x.baseName ?? x.name);
      return x.itemSubType === 13 && e != null && isBurstWeapon(e) && (e.shotsPerBurst ?? 1) === 3 && !e.pellets;
    });
    expect(w, 'a three-round-burst pulse rifle in the real data').toBeDefined();
    const weapon = w!;
    const name = weapon.baseName ?? weapon.name;
    const entry = lookupWeaponStat(weapon.itemSubType, weapon.ammoType, weapon.intrinsicTrait?.name ?? null, name)!;
    const mag = 30;
    const reloadStat = 50;
    const dps = calcDps(weapon.itemSubType, weapon.ammoType, weapon.intrinsicTrait?.name ?? null, weapon.itemTypeDisplayName, reloadStat, mag, 'Major / Elite', undefined, name)!;

    // 30 rounds = 10 bursts: 9 full burst cycles after the first bullet's burst finishes, plus 2 intra-burst gaps.
    const intra = entry.burstDelay ?? 1;
    const inter = entry.shotDelay ?? 1;
    const frames = 9 * (2 * intra + inter) + 2 * intra;
    const reloadS = calcReloadTime(weapon.itemTypeDisplayName, weapon.ammoType, reloadStat)! / 1000;
    const expected = (mag * entry.critDamage) / (frames / 30 + reloadS);
    expect(dps.sustainedDpsPvp).toBe(Math.round(expected));
    // Sustained fire (with a reload) can never beat continuous fire.
    expect(dps.sustainedDpsPvp).toBeLessThan(dps.optimalDpsPvp);
  });
});

describe('9.7.0 archetype rows', () => {
  it('High-Impact Auto Rifles sit at 400 RPM with 22 body damage', () => {
    const a = getArchetype(6, 400);
    expect(a?.label).toBe('High-Impact Frame');
    expect(a?.pvp.body).toBe(22);
  });
  it('archetype rows for frames changed in 9.7.0 match weaponStats.json', () => {
    const pairs: Array<[number, number, string]> = [
      [9, 120, 'Hand Cannon_p_Aggressive'], [6, 600, 'Auto_p_Adaptive'],
      [13, 450, 'Pulse_p_Lightweight'], [14, 260, 'Scout_p_Rapid Fire'], [6, 400, 'Auto_p_High-Impact'],
    ];
    for (const [sub, rpm, lookup] of pairs) {
      const row = lookupWeaponStat(sub, 1, lookup.split('_')[2] + ' Frame');
      const a = getArchetype(sub, rpm)!;
      expect(row?.lookup, lookup).toBe(lookup);
      expect(a.pvp.body, lookup).toBeCloseTo(row!.bodyDamage, 1);
      expect(a.pvp.crit, lookup).toBeCloseTo(row!.critDamage, 1);
    }
  });
});

describe("Bungie's 9.7.0 precision damage wins over the sheet", () => {
  it('Adaptive Auto Rifles crit for 27.1 and Aggressive Hand Cannons for 90.1', () => {
    expect(lookupWeaponStat(6, 1, 'Adaptive Frame')?.critDamage).toBe(27.1);
    expect(lookupWeaponStat(9, 1, 'Aggressive Frame')?.critDamage).toBe(90.1);
    expect(getArchetype(6, 600)?.pvp.crit).toBe(27.1);
    expect(getArchetype(9, 120)?.pvp.crit).toBe(90.1);
  });
  it('body damage and the exotics that share those frames keep the sheet values', () => {
    expect(lookupWeaponStat(6, 1, 'Adaptive Frame')?.bodyDamage).toBe(15.5044);
    expect(lookupWeaponStat(9, 1, 'Aggressive Frame')?.bodyDamage).toBe(48.734);
    expect(lookupWeaponStat(9, 1, null, 'Sturm')?.critDamage).toBe(90.3012);
  });
});

describe('Golden Tricorn stacks', () => {
  it('are labelled ×1 (+15%) and ×2 (+50%) as in Clarity', () => {
    const gt = (buffs as unknown as Record<string, { stacks?: Array<{ label: string; multiplier: number }> }>).golden_tricorn;
    expect(gt.stacks?.map((s) => [s.label, s.multiplier])).toEqual([['×1', 1.15], ['×2', 1.5]]);
  });
});
