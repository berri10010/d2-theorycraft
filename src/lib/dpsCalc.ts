// DPS calculation using weaponStats timing data and reloadTimes formulas.

import { lookupWeaponStat, isChargeWeapon, isBurstWeapon, pveMultiplier } from './weaponStats';
import { calcFullReloadTime } from './reloadTimes';
import rawCombatantScalars from '../data/combatantScalars.json';
import { sheetSubType } from './subtypes';
import { applyEffects, type WeaponEffects } from './weaponEffects';

export interface DpsResult {
  /** Continuous fire, all-crit (PvP damage). */
  optimalDpsPvp: number;
  /** Mag + reload cycle, all-crit (PvP damage). */
  sustainedDpsPvp: number;
  optimalDpsPve: number;
  sustainedDpsPve: number;
  bodyDamage: number;
  critDamage: number;
  /** Projectiles per trigger pull (>1 for burst/fusion/pellet shotgun). */
  burstSize: number;
  /** Time to refill an empty magazine (for shotguns, every shell). */
  reloadMs: number | null;
  magSize: number;
  /** RPM derived from timing data. */
  rpm: number;
}

const COMBATANT_SCALARS = rawCombatantScalars as Record<string, Record<string, number>>;
const FALLBACK_PVE_SCALAR = 3.0;

function getPveScalar(itemSubType: number, enemyTier: string): number {
  return COMBATANT_SCALARS[String(sheetSubType(itemSubType))]?.[enemyTier] ?? FALLBACK_PVE_SCALAR;
}

export function calcDps(
  itemSubType: number,
  ammoType: number,
  intrinsicName: string | null,
  itemTypeDisplayName: string,
  reloadStat: number,
  magStat: number,
  enemyTier = 'Major / Elite',
  effects?: WeaponEffects,
  weaponName?: string,
): DpsResult | null {
  const base = lookupWeaponStat(itemSubType, ammoType, intrinsicName, weaponName);
  if (!base) return null;
  const entry = applyEffects(base, effects);

  const burstSize = entry.shotsPerBurst ?? 1;
  const pellets   = entry.pellets ?? 1; // projectiles per bullet (shotgun pellets, fusion bolts)
  const magSize   = Math.max(1, Math.round(magStat));
  // Shotguns reload shell by shell, so the sustained cycle pays for every shell, not just one.
  const reloadMs  = calcFullReloadTime(itemTypeDisplayName, ammoType, reloadStat, magSize, weaponName);

  // ── Time per trigger pull (seconds) ────────────────────────────────────────
  let timePerShot_s: number;

  if (isChargeWeapon(entry)) {
    const chargeS   = (entry.chargeMs ?? 500) / 1000;
    // Every trigger pull needs a fresh charge/draw, plus the recovery gap (none for bows).
    const betweenS  = entry.shotDelay != null ? entry.shotDelay / 30 : 0;
    timePerShot_s   = chargeS + betweenS;
  } else if (isBurstWeapon(entry)) {
    const intra  = entry.burstDelay ?? 1;
    const inter  = entry.shotDelay  ?? 1;
    const cycleF = (burstSize - 1) * intra + inter;
    timePerShot_s = cycleF / 30;
  } else {
    timePerShot_s = (entry.shotDelay ?? 30) / 30;
  }

  const rpm = Math.round(60 / timePerShot_s);

  // ── Optimal DPS (continuous fire, all crits) ───────────────────────────────
  const pveScalar      = getPveScalar(itemSubType, enemyTier) * pveMultiplier(base, enemyTier);
  const critPerTrigger = entry.critDamage * burstSize * pellets;
  const optimalDpsPvp  = critPerTrigger / timePerShot_s;
  const optimalDpsPve  = optimalDpsPvp * pveScalar;

  // ── Sustained DPS (mag + reload) ───────────────────────────────────────────
  let magDuration_s: number;

  if (isChargeWeapon(entry)) {
    const chargeS  = (entry.chargeMs ?? 500) / 1000;
    const betweenS = entry.shotDelay != null ? entry.shotDelay / 30 : 0; // bows have no recovery gap
    // First shot: just charge. Subsequent shots: charge + gap between shots.
    magDuration_s = chargeS + (magSize - 1) * (chargeS + betweenS);
  } else {
    magDuration_s = (magSize - 1) * timePerShot_s;
  }

  const totalDmg       = magSize * critPerTrigger;
  const reloadS        = reloadMs != null ? reloadMs / 1000 : 2.0;
  // After the last shot, the next mag's first shot waits for the reload, but it can't come sooner
  // than the fire rate allows either (e.g. Conditional Finality reloads both shells faster than
  // its shot interval). Charge weapons already pay a full charge for that first shot.
  const afterLastShot_s = isChargeWeapon(entry) ? reloadS : Math.max(reloadS, timePerShot_s);
  const cycleTime_s    = magDuration_s + afterLastShot_s;
  const sustainedDpsPvp = totalDmg / cycleTime_s;
  const sustainedDpsPve = sustainedDpsPvp * pveScalar;

  return {
    optimalDpsPvp:  Math.round(optimalDpsPvp),
    sustainedDpsPvp: Math.round(sustainedDpsPvp),
    optimalDpsPve:  Math.round(optimalDpsPve),
    sustainedDpsPve: Math.round(sustainedDpsPve),
    bodyDamage:  Math.round(entry.bodyDamage  * burstSize * pellets * 100) / 100,
    critDamage:  Math.round(entry.critDamage  * burstSize * pellets * 100) / 100,
    burstSize,
    reloadMs,
    magSize,
    rpm,
  };
}
