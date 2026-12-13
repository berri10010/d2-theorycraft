import { describe, it, expect, beforeEach } from 'vitest';
import { findWeapon } from '../test/realData';
import { useWeaponStore } from '../store/useWeaponStore';
import { calcRollDps } from './rollDps';
import { calcDps } from './dpsCalc';

// Regression: the DPS panel used to pass calcDps only the exotic-trait effects (crit / timing), never the
// shared damage multiplier, so Kill Clip, Radiant and every other all-damage buff changed TTK but not DPS.

const autoRifle = findWeapon((w) =>
  w.rarity === 'Legendary' && w.itemTypeDisplayName === 'Auto Rifle' &&
  calcDps(w.itemSubType, w.ammoType, w.intrinsicTrait?.name ?? null, w.itemTypeDisplayName, 50, 30) !== null);

const tarrabah = findWeapon((w) => w.rarity === 'Exotic' && w.name === 'Tarrabah');

const dpsNow = () => calcRollDps(useWeaponStore.getState())!;

describe('DPS panel applies the same damage buffs as TTK', () => {
  beforeEach(() => {
    useWeaponStore.setState({
      activeWeapon: autoRifle, selectedPerks: {}, activeEffects: {}, activeBuffs: [], buffStacks: {},
      surgeStacks: 0, weaponsStat: 0, mode: 'pve', enemyTier: 'Major / Elite',
    });
  });

  it('Kill Clip (1.25, both modes) raises optimal and sustained DPS by 25% in PvP and PvE', () => {
    const off = dpsNow();
    useWeaponStore.setState({ activeBuffs: ['kill_clip'] });
    const on = dpsNow();
    expect(useWeaponStore.getState().getDamageMultiplier('pvp')).toBeCloseTo(1.25, 6);
    expect(on.optimalDpsPvp).toBeCloseTo(off.optimalDpsPvp * 1.25, -1);
    expect(on.sustainedDpsPvp).toBeCloseTo(off.sustainedDpsPvp * 1.25, -1);
    expect(on.optimalDpsPve).toBeCloseTo(off.optimalDpsPve * 1.25, -1);
    expect(on.sustainedDpsPve).toBeCloseTo(off.sustainedDpsPve * 1.25, -1);
    // Per-trigger damage chips stay at base damage.
    expect(on.critDamage).toBe(off.critDamage);
  });

  it('Radiant uses its PvE value (1.25) in the PvE column and its PvP value (1.1) in the PvP column', () => {
    const off = dpsNow();
    useWeaponStore.setState({ activeBuffs: ['radiant'] });
    const on = dpsNow();
    expect(on.optimalDpsPve).toBeCloseTo(off.optimalDpsPve * 1.25, -1);
    expect(on.optimalDpsPvp).toBeCloseTo(off.optimalDpsPvp * 1.1, -1);
  });

  it('gives the same numbers whichever mode the site is in, since the panel shows both columns', () => {
    useWeaponStore.setState({ activeBuffs: ['radiant'] });
    const inPve = dpsNow();
    useWeaponStore.setState({ mode: 'pvp' });
    expect(dpsNow()).toEqual(inPve);
  });

  it('matches the plain calculation when nothing is active', () => {
    const w = autoRifle;
    const stats = useWeaponStore.getState().getCalculatedStats();
    const plain = calcDps(
      w.itemSubType, w.ammoType, w.intrinsicTrait?.name ?? null, w.itemTypeDisplayName,
      stats['Reload'] ?? w.baseStats['Reload'] ?? 0, stats['Magazine'] ?? w.baseStats['Magazine'] ?? 1,
      'Major / Elite', useWeaponStore.getState().getWeaponEffects(), w.baseName ?? w.name,
    );
    expect(dpsNow()).toEqual(plain);
  });

  it('Tarrabah: Unleash the Beast raises PvE DPS (shared ×2.87 with the precision split), not lowers it', () => {
    useWeaponStore.setState({ activeWeapon: tarrabah });
    const off = dpsNow();
    useWeaponStore.getState().setEffectState(tarrabah.intrinsicTrait!.hash, 1);
    const on = dpsNow();
    expect(on.optimalDpsPve).toBeGreaterThan(off.optimalDpsPve);
  });
});
