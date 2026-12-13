import type { StatMap } from '../types/weapon';
import type { TTKAmmo } from './damageMath';
import { calcFullReloadTime } from './reloadTimes';

/**
 * Magazine + reload speed for a weapon at its current stats, for reload-aware TTK.
 * Returns undefined when the magazine isn't known (reloads are then left out).
 */
export function ammoFromStats(
  weapon: { itemTypeDisplayName: string; ammoType: number; name?: string; baseName?: string },
  stats: StatMap,
): TTKAmmo | undefined {
  const magSize = stats['Magazine'];
  if (!magSize || magSize < 1) return undefined;
  const reloadStat = stats['Reload'];
  const reloadMs = reloadStat !== undefined
    // A full refill: shotguns load every shell one at a time.
    ? calcFullReloadTime(weapon.itemTypeDisplayName, weapon.ammoType, reloadStat, magSize, weapon.baseName ?? weapon.name)
    : null;
  return { magSize, reloadSeconds: reloadMs === null ? null : reloadMs / 1000 };
}
