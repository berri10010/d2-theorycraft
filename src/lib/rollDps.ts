// DPS for the roll in the weapon store, as the DPS panel shows it.

import type { Weapon, StatMap, GameMode } from '../types/weapon';
import type { WeaponEffects } from './weaponEffects';
import { calcDps, type DpsResult } from './dpsCalc';

/** The parts of the weapon store the DPS numbers depend on. */
export interface RollDpsState {
  activeWeapon:        Weapon | null;
  enemyTier:           string;
  getCalculatedStats:  () => StatMap;
  getDamageMultiplier: (forMode?: GameMode) => number;
  getWeaponEffects:    () => WeaponEffects;
}

/**
 * DPS for the active roll with the same damage multiplier the TTK panel uses (Kill Clip, Radiant and other
 * active buffs, the mod, surge and the Weapons stat), resolved for PvP and PvE separately because the panel
 * shows both columns at once. Power delta is applied by the panel on top of the PvE numbers.
 */
export function calcRollDps(state: RollDpsState, calcStats: StatMap = state.getCalculatedStats()): DpsResult | null {
  const w = state.activeWeapon;
  if (!w) return null;
  const reloadStat = calcStats['Reload']   ?? w.baseStats['Reload']   ?? 0;
  const magStat    = calcStats['Magazine'] ?? w.baseStats['Magazine'] ?? 1;
  return calcDps(
    w.itemSubType,
    w.ammoType,
    w.intrinsicTrait?.name ?? null,
    w.itemTypeDisplayName,
    reloadStat,
    magStat,
    state.enemyTier,
    state.getWeaponEffects(),
    w.baseName ?? w.name,
    { pvp: state.getDamageMultiplier('pvp'), pve: state.getDamageMultiplier('pve') },
  );
}
