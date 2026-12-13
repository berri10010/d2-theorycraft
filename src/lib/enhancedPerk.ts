import type { Perk } from '../types/weapon';

export { buffForEnhanced } from './buffDatabase';

/** The weapon fields that decide whether the crafted / Enhanced toggle upgrades every perk. */
export interface EnhancedPerkWeapon { seasonNumber?: number | null; rarity?: string | null }

/**
 * Whether a selected perk acts as its Enhanced version, for stats and damage alike.
 *  - The Enhanced hash itself was picked (or the column lists the Enhanced perk directly): yes.
 *  - Pre-Season 27 weapons that are crafted or marked Enhanced: every perk with an Enhanced version is.
 *  - Season 27+ tiered legendaries: only an explicitly picked Enhanced hash counts.
 * `basePerk` is the column's base perk for `perkHash` (see resolveBasePerk in the weapon store).
 */
export function perkUsesEnhanced(
  weapon: EnhancedPerkWeapon,
  basePerk: Pick<Perk, 'hash' | 'isEnhanced' | 'enhancedVersion'>,
  perkHash: string,
  isCrafted: boolean,
  isEnhanced: boolean,
): boolean {
  if (basePerk.enhancedVersion && perkHash === basePerk.enhancedVersion.hash) return true;
  if (perkHash === basePerk.hash && basePerk.isEnhanced) return true;
  const isTiered = (weapon.seasonNumber ?? 0) >= 27 && weapon.rarity !== 'Exotic';
  return !isTiered && (isCrafted || isEnhanced) && !!basePerk.enhancedVersion;
}
