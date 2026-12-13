import { describe, it, expect, beforeEach } from 'vitest';
import { BUFF_DATABASE, resolveBuffMultiplier, buffForEnhanced } from './buffDatabase';
import { perkUsesEnhanced } from './enhancedPerk';
import { useWeaponStore } from '../store/useWeaponStore';
import { findWeapon } from '../test/realData';
import type { Weapon, Perk, PerkColumn } from '../types/weapon';

/**
 * Enhanced perks that change damage, from Clarity's Enhanced trait text (public/data/clarity.json):
 *  - Surrounded: 47% (base 40%), swords 41.75% (base 35%). "Damage is increased by a further 5%."
 *  - Target Lock: up to 45% [30% PvP] (base 40% [25%]).
 * Before this, an Enhanced perk always used the base buff.
 */
const surrounded = BUFF_DATABASE.surrounded;
const targetLock = BUFF_DATABASE.target_lock;
const sword = { itemTypeDisplayName: 'Sword' };
const gl = { itemTypeDisplayName: 'Grenade Launcher' };

describe('Enhanced buff values', () => {
  it('Enhanced Surrounded is +47%, +41.75% on swords; the base perk is unchanged', () => {
    expect(resolveBuffMultiplier(surrounded, 'pve', null, undefined, true)).toBeCloseTo(1.47, 6);
    expect(resolveBuffMultiplier(surrounded, 'pve', sword, undefined, true)).toBeCloseTo(1.4175, 6);
    expect(resolveBuffMultiplier(surrounded, 'pve', null)).toBe(1.4);
    expect(resolveBuffMultiplier(surrounded, 'pve', sword)).toBe(1.35);
  });

  it('grenade launchers keep the whole-shot (impact) value, as the base perk does', () => {
    // Clarity: impact +47%, explosion +41.75%. The site has no impact / explosion split to apply the two to.
    expect(resolveBuffMultiplier(surrounded, 'pve', gl, undefined, true)).toBeCloseTo(1.47, 6);
    expect(resolveBuffMultiplier(surrounded, 'pve', gl)).toBe(1.4);
  });

  it('Enhanced Target Lock is +45% in PvE and +30% in PvP', () => {
    expect(resolveBuffMultiplier(targetLock, 'pve', null, undefined, true)).toBeCloseTo(1.45, 6);
    expect(resolveBuffMultiplier(targetLock, 'pvp', null, undefined, true)).toBeCloseTo(1.3, 6);
    expect(resolveBuffMultiplier(targetLock, 'pve', null)).toBe(1.4);
    expect(resolveBuffMultiplier(targetLock, 'pvp', null)).toBe(1.25);
  });

  it('a buff with no Enhanced values is the same either way', () => {
    const killClip = BUFF_DATABASE.kill_clip;
    expect(buffForEnhanced(killClip, true)).toBe(killClip);
  });
});

describe('perkUsesEnhanced', () => {
  const enh = { hash: 'e', isEnhanced: true, enhancedVersion: null };
  const base = { hash: 'b', isEnhanced: false, enhancedVersion: enh as unknown as Perk };
  const old = { seasonNumber: 20, rarity: 'Legendary' };
  const tiered = { seasonNumber: 27, rarity: 'Legendary' };

  it('the Enhanced hash always counts', () => {
    expect(perkUsesEnhanced(tiered, base, 'e', false, false)).toBe(true);
  });
  it('crafted or Enhanced pre-Season 27 weapons upgrade the base pick', () => {
    expect(perkUsesEnhanced(old, base, 'b', true, false)).toBe(true);
    expect(perkUsesEnhanced(old, base, 'b', false, true)).toBe(true);
    expect(perkUsesEnhanced(old, base, 'b', false, false)).toBe(false);
  });
  it('tiered legendaries only count the explicit Enhanced pick', () => {
    expect(perkUsesEnhanced(tiered, base, 'b', false, true)).toBe(false);
  });
  it('a perk with no Enhanced version never counts', () => {
    expect(perkUsesEnhanced(old, { hash: 'x', isEnhanced: false, enhancedVersion: null }, 'x', true, true)).toBe(false);
  });
});

/** A real weapon whose column has Surrounded with an Enhanced version. */
function surroundedSword(pred: (w: Weapon) => boolean): { weapon: Weapon; column: PerkColumn; perk: Perk } {
  const hasIt = (w: Weapon) => w.perkSockets.some((c) => c.perks.some((p) => p.buffKey === 'surrounded' && p.enhancedVersion));
  const weapon = findWeapon((w) => w.itemTypeDisplayName === 'Sword' && hasIt(w) && pred(w));
  const column = weapon.perkSockets.find((c) => c.perks.some((p) => p.buffKey === 'surrounded' && p.enhancedVersion))!;
  return { weapon, column, perk: column.perks.find((p) => p.buffKey === 'surrounded')! };
}

const store = () => useWeaponStore.getState();

/** The damage multiplier with the perk's effect on, divided by the same roll with it off. */
function surroundedRatio(column: PerkColumn, perkHash: string): number {
  store().selectPerk(column.name, perkHash);
  store().setEffectState(perkHash, 0);
  const off = store().getDamageMultiplier();
  store().setEffectState(perkHash, 1);
  return store().getDamageMultiplier() / off;
}

describe('the damage multiplier uses the Enhanced value for an Enhanced perk', () => {
  beforeEach(() => {
    useWeaponStore.setState({ mode: 'pve', activeBuffs: [], buffStacks: {} });
  });

  it('picking Enhanced Surrounded on a sword gives +41.75%, the base pick +35%', () => {
    const { weapon, column, perk } = surroundedSword((w) => (w.seasonNumber ?? 0) >= 27);
    store().loadWeapon(weapon);
    expect(surroundedRatio(column, perk.enhancedVersion!.hash)).toBeCloseTo(1.4175, 6);
    expect(surroundedRatio(column, perk.hash)).toBeCloseTo(1.35, 6);
  });

  it('a crafted pre-Season 27 sword upgrades the base Surrounded pick', () => {
    const { weapon, column, perk } = surroundedSword((w) => (w.seasonNumber ?? 0) < 27 && w.rarity !== 'Exotic');
    store().loadWeapon(weapon);
    store().setCrafted(true);
    expect(surroundedRatio(column, perk.hash)).toBeCloseTo(1.4175, 6);
    store().setCrafted(false);
    expect(surroundedRatio(column, perk.hash)).toBeCloseTo(1.35, 6);
  });

  it('a tiered sword marked Enhanced keeps the base value for the base pick', () => {
    const { weapon, column, perk } = surroundedSword((w) => (w.seasonNumber ?? 0) >= 27);
    store().loadWeapon(weapon);
    store().setEnhanced(true);
    expect(surroundedRatio(column, perk.hash)).toBeCloseTo(1.35, 6);
  });
});
