/**
 * Frame damage where Bungie's own patch notes and huwugo's WeaponStat Chart disagree. Bungie wins
 * (source order: Bungie notes, then Clarity, then community sheets). Applied on top of weaponStats.json
 * at lookup time, so the daily data refresh, which rewrites weaponStats.json from the sheet, can't undo it.
 *
 * Only the base frames Bungie names are listed. Exotics and variants that share a frame's numbers in
 * the sheet (Hard Light, Monte Carlo, Sturm, the Aggressive Explosive Payload variant) keep the sheet's.
 */
export interface DamageOverride {
  bodyDamage?: number;
  critDamage?: number;
  /** Where the number comes from. */
  source: string;
}

const NOTES_9_7_0 = 'Bungie, Destiny 2 Update 9.7.0 (June 9, 2026): https://www.bungie.net/7/en/news/article/destiny_update_9_7_0';

/** Keyed by weaponStats.json `lookup`. */
export const BUNGIE_DAMAGE_OVERRIDES: Record<string, DamageOverride> = {
  // "Increased base damage from 15 to 15.5 and critical hit damage from 26.25 to 27.1." Sheet: 27.2087.
  'Auto_p_Adaptive': { critDamage: 27.1, source: NOTES_9_7_0 },
  // "Reduced base damage from 49 to 48.7 and critical hit damage from 90.65 to 90.1." Sheet: 90.3012.
  'Hand Cannon_p_Aggressive': { critDamage: 90.1, source: NOTES_9_7_0 },
};
