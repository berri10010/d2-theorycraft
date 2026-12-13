# Duet backlog

Open formula and data items, ranked by how much they change what the site shows. Started 2026-12-13 from
`formula-review-2026-10-19.md` (the October review), re-checked against `main` at 92eebbe, plus what the
all-weapon comparison for PR #10 turned up. Source order for any number: Bungie notes, then Clarity, then
Mossy's sheet. Items marked **decision** need the owner.

## Ranked

1. **Shotgun sustained DPS is higher than optimal DPS (143 shotguns).** Every Aggressive, Pinpoint Slug,
   Lightweight and Precision shotgun shows sustained (mag + reload) above continuous-fire DPS, which can't
   happen. Likely the shell-by-shell reload is counted as one shell's time in `dpsCalc.ts`. Bug fix, no new
   game numbers needed. Found 2026-12-13. In progress: PR #12.
2. **Firing Line boosts body shots too.** Clarity: "20% increased Precision Damage". `buffs.json` has 1.2, but
   TTK and DPS apply buff multipliers to body and crit alike. Needs a precision-only buff flag. In progress: PR #13.
3. **DPS panel ignores general damage buffs.** Kill Clip, Radiant and other all-damage buffs change TTK but
   not DPS: `DpsPanel.tsx` passes `calcDps` only the weapon's exotic effects, never the active buff
   multiplier (PR #13 adds precision-only buffs, not these). Wiring fix, no new game numbers. Found 2026-12-13.
4. **Enhanced perks and impact vs explosion damage not modelled.** Clarity: Enhanced Surrounded 47% (base 40%),
   sword 41.75% (base 35%, already in `buffs.json`), GL and rocket explosive 35% / 41.75%. Separately, the site
   applies grenade-launcher perk bonuses (Explosive Light's 60%, Surrounded) to the whole shot, because it
   doesn't split impact and explosion damage; in game they boost only the explosion.
5. **PvE damage model predates 9.7.0 (decision).** `combatantScalars.json` comes from Mossy's sheet, which its
   author marks outdated. 9.7.0 changed primary, special, bow, trace, rocket, heavy GL, crossbow and LFR damage
   against combatant tiers, and the notes don't say how this combines with the sheet. Needs the updated
   sheet or a call on how to apply the notes.
6. **No timing rows for Rockets, Swords and Heavy GLs (~360 weapons have no TTK/DPS).** The comparison shows
   147 GLs, 109 swords and 107 rockets with no lookup. The Heavy GL scalar row is wired up in PR #10 and
   waits on these rows. Needs a sourced table (Compendium or the WeaponStat Chart).
7. **Exotics sharing the Adaptive AR and Aggressive HC rows.** The owner chose Bungie's 27.1 and 90.1
   precision damage (PR #10, applied to the base frames only). Hard Light, Monte Carlo, Sturm and the Aggressive
   Explosive Payload variant still use the sheet's 27.21 and 90.30. Needs a source saying they share the frame.
8. **9.7.0 variants not updated.** Legacy PR-55 pulse and the Aggressive HC variants (Explosive / Timed
   Payload) still share pre-9.7.0 numbers; the notes only name the base frames. Needs a source per variant.
9. **9.7.0 ADS falloff scalars.** High-Impact AR 1.7 to 1.6, Lightweight Pulse Legacy 1.6 to 1.7 (per the
   October review's reading of the notes). Check against Bungie notes, then apply.
10. **Combatant-scalar rows 36 (Breech GL) and 37 (Rocket Sidearm) are unreachable.** Those weapons are
    Bungie subtypes 23 and 17, so they get the plain GL and Sidearm rows. Needs a frame-based mapping.
11. **Compendium sheet sanity check.** In October the Compendium "Gear Perks" sheet returned an HTMLView
    placeholder page instead of data. Confirm the build and the data-health report reject that page.
12. **Duplicate damage tables.** `weaponStats.json` and `archetypes.json` hold the same numbers; PR #10 had to
    hand-sync five rows. Derive the archetype card from `weaponStats.json` to remove this drift.
13. **Unverified constants.** Reload/handling coefficients, `adsMultiplier`, PvP resilience HP, PvE health
    tiers (336/1344/2500/4000/3024), the flat 3.0 PvE scale and the +30 PL-delta clamp have no checked source.

## Done or no longer open

- Weapon type ids, Glaive frames, burst sustained DPS, float tolerance in shot counts, shared scalar lookup,
  9.7.0 archetype rows, Golden Tricorn labels: PR #10.
- 9.7.0 numbers in `weaponStats.json`, Rampage, Adrenaline Junkie, Bait and Switch (Clarity 30%), High Ground,
  Desperado, Successful Warm-Up: already on `main`.
- Explosive Light 60% on grenade launchers, 25% on rockets: already on `main` (329a0db, covered by
  `buffAudit.test.ts`). The October review's note was out of date.
- Fusion/bow charge timing: TTK and DPS on `main` now both use charge + recovery gap per shot.
