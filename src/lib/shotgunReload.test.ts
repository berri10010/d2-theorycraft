import { describe, it, expect } from 'vitest';
import { calcDps } from './dpsCalc';
import { ammoFromStats } from './ttkAmmo';
import { calcReloadTime, calcFullReloadTime, reloadsShellByShell } from './reloadTimes';
import { loadRealData, findWeapon } from '../test/realData';

// Regression: the shotgun reload formula gives the time for ONE shell, but the sustained-DPS
// cycle used it as the whole reload. With a shell taking less time than a shot, 143 shotguns
// showed sustained (mag + reload) DPS above continuous-fire DPS, which can't happen.

describe('shotgun reloads are shell by shell', () => {
  it('a full shotgun reload is one shell per round of magazine', () => {
    const shell = calcReloadTime('Shotgun', 2, 50)!;
    expect(calcFullReloadTime('Shotgun', 2, 50, 5)).toBe(5 * shell);
    expect(calcFullReloadTime('Shotgun', 2, 50, 7)).toBe(7 * shell);
  });

  it('magazine weapons, Lord of Wolves and Conditional Finality keep a single reload', () => {
    expect(calcFullReloadTime('Hand Cannon', 1, 50, 12)).toBe(calcReloadTime('Hand Cannon', 1, 50));
    expect(calcFullReloadTime('Shotgun', 2, 50, 5, 'Lord of Wolves')).toBe(calcReloadTime('Shotgun', 2, 50));
    expect(reloadsShellByShell('Shotgun', 'Lord of Wolves')).toBe(false);
    // Loads both barrels in one reload (site owner, 2026-12-13).
    expect(calcFullReloadTime('Shotgun', 2, 50, 2, 'Conditional Finality')).toBe(calcReloadTime('Shotgun', 2, 50));
    expect(reloadsShellByShell('Shotgun', 'Conditional Finality')).toBe(false);
    expect(reloadsShellByShell('Shotgun')).toBe(true);
    expect(reloadsShellByShell('Auto Rifle')).toBe(false);
  });

  it('sustained DPS uses the full shell-by-shell reload', () => {
    const shotgun = calcDps(7, 2, 'Aggressive Frame', 'Shotgun', 50, 5)!;
    expect(shotgun.reloadMs).toBe(5 * calcReloadTime('Shotgun', 2, 50)!);
    expect(shotgun.sustainedDpsPvp).toBeLessThan(shotgun.optimalDpsPvp);
  });

  it('a reload quicker than the shot interval still waits for the fire rate (Conditional Finality)', () => {
    const cf = findWeapon((w) => w.name === 'Conditional Finality');
    const r = calcDps(cf.itemSubType, cf.ammoType, cf.intrinsicTrait?.name ?? null, cf.itemTypeDisplayName,
      cf.baseStats['Reload'] ?? 50, cf.baseStats['Magazine'] ?? 2, 'Major / Elite', undefined, cf.name)!;
    expect(r.reloadMs).toBe(calcReloadTime('Shotgun', 2, cf.baseStats['Reload'] ?? 50));
    expect(r.sustainedDpsPvp).toBe(r.optimalDpsPvp);
  });

  it('Lord of Wolves reloads its whole magazine at once (site owner, 2026-12-13)', () => {
    const low = findWeapon((w) => w.name === 'Lord of Wolves');
    const reload = low.baseStats['Reload'] ?? 50;
    const r = calcDps(low.itemSubType, low.ammoType, low.intrinsicTrait?.name ?? null, low.itemTypeDisplayName,
      reload, low.baseStats['Magazine'] ?? 5, 'Major / Elite', undefined, low.name)!;
    expect(r.reloadMs).toBe(calcReloadTime('Shotgun', 2, reload));
    expect(ammoFromStats(low, { Magazine: 5, Reload: reload })!.reloadSeconds).toBeCloseTo(calcReloadTime('Shotgun', 2, reload)! / 1000, 6);
  });

  it('reload-aware TTK refills every shell', () => {
    const sg = findWeapon((w) => w.itemTypeDisplayName === 'Shotgun' && w.rarity === 'Legendary');
    const a = ammoFromStats(sg, { Magazine: 6, Reload: 50 })!;
    expect(a.reloadSeconds).toBeCloseTo(6 * calcReloadTime('Shotgun', 2, 50)! / 1000, 6);
  });
});

describe('sustained DPS never beats continuous fire', () => {
  it('holds for every weapon with timing data, at its own stats, in PvP and PvE', () => {
    const offenders: string[] = [];
    for (const w of loadRealData().weapons) {
      const reload = w.baseStats['Reload'] ?? 50;
      const mag = w.baseStats['Magazine'] ?? 1;
      const r = calcDps(w.itemSubType, w.ammoType, w.intrinsicTrait?.name ?? null, w.itemTypeDisplayName,
        reload, mag, 'Major / Elite', undefined, w.baseName ?? w.name);
      if (!r) continue;
      if (r.sustainedDpsPvp > r.optimalDpsPvp || r.sustainedDpsPve > r.optimalDpsPve) {
        offenders.push(`${w.name} (${w.itemTypeDisplayName}): ${r.sustainedDpsPvp} > ${r.optimalDpsPvp}`);
      }
    }
    expect(offenders).toEqual([]);
  });
});
