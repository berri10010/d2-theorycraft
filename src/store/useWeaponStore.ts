import { create } from 'zustand';
import { persist } from 'zustand/middleware';
import { Weapon, StatMap, GameMode, WeaponGroup, Perk, PerkColumn } from '../types/weapon';
import { BUFF_DATABASE, resolveBuffMultiplier, resolveBuffEffects } from '../lib/buffDatabase';
import { perkUsesEnhanced } from '../lib/enhancedPerk';
import { EXOTIC_ARMOR, ExoticClassType } from '../data/exoticArmor';
import { getCurves } from '../lib/archetypes';
import type { Difficulty } from '../lib/plDelta';
import { applyStatDeltas } from '../lib/statCalc';
import { combineEffects, type WeaponEffects } from '../lib/weaponEffects';
import { intrinsicEffectPerk, catalystEffectKeys, catalystEffectId } from '../lib/effectPerks';

// ─── Weapon Mods ────────────────────────────────────────────────────────────

export interface WeaponMod {
  /** mod hash from the Bungie manifest, or 'none' for the no-mod sentinel */
  id: string;
  name: string;
  description: string;
  /** Stat changes extracted from the manifest investmentStats */
  statChanges: Partial<Record<string, number>>;
  /** PvE damage multiplier — not in the manifest, derived from MOD_DAMAGE_MULTIPLIERS lookup */
  damageMultiplier: number;
  /** True for "Adept *" mods (detected by name prefix) */
  adeptOnly: boolean;
  /** Enhanced version of this mod (same name, better stats). Click-twice selects it. */
  enhancedVersion: WeaponMod | null;
}

/**
 * Damage multipliers for mods that boost PvE damage.
 * Not present in the Bungie manifest; sourced from in-game testing.
 * All mods default to 1.0 (no damage change) unless listed here.
 * Adept variants always match their base counterparts.
 */
const MOD_DAMAGE_MULTIPLIERS: Record<string, number> = {
  // Base spec mods
  'Minor Spec':          1.077,
  'Major Spec':          1.077,
  'Boss Spec':           1.077,
  'Big Ones Spec':       1.077,
  'Taken Spec':          1.100,
  'Piercing Sidearm':    1.077,
  // Adept variants (same multipliers as base)
  'Adept Minor Spec':    1.077,
  'Adept Major Spec':    1.077,
  'Adept Boss Spec':     1.077,
  'Adept Big Ones Spec': 1.077,
  'Adept Taken Spec':    1.100,
};

/** The "no mod equipped" sentinel — always the first item in the mod list. */
export const NONE_MOD: WeaponMod = {
  id: 'none',
  name: 'No Mod',
  description: 'No weapon mod equipped.',
  statChanges: {},
  damageMultiplier: 1.0,
  adeptOnly: false,
  enhancedVersion: null,
};

/**
 * Build a ready-to-use WeaponMod list for a weapon from its manifest-derived
 * weaponMods array. The NONE_MOD sentinel is always prepended.
 * Returns [NONE_MOD] for exotic weapons (empty weaponMods array).
 */
export function buildWeaponModsList(weapon: Weapon): WeaponMod[] {
  const mods: WeaponMod[] = [NONE_MOD];
  for (const opt of (weapon.weaponMods ?? [])) {
    const ev = opt.enhancedVersion;
    mods.push({
      id: opt.hash,
      name: opt.name,
      description: opt.description,
      statChanges: opt.statChanges,
      damageMultiplier: MOD_DAMAGE_MULTIPLIERS[opt.name] ?? 1.0,
      adeptOnly: /\badept\b/i.test(opt.name),
      enhancedVersion: ev ? {
        id: ev.hash,
        name: ev.name,
        description: ev.description,
        statChanges: ev.statChanges,
        damageMultiplier: MOD_DAMAGE_MULTIPLIERS[ev.name] ?? 1.0,
        adeptOnly: /\badept\b/i.test(ev.name),
        enhancedVersion: null,
      } : null,
    });
  }
  return mods;
}

// ─── Armor Mods ──────────────────────────────────────────────────────────────
//
// All mods have 3 effective tiers (1 copy, 2 copies, 3 copies).
// Tier 0 = none equipped.

export type ArmorModTier = 0 | 1 | 2 | 3;

// Per-tier values sourced from in-game mod descriptions.
const TARGETING_AA:    [number, number, number, number] = [0,  5,  8, 10];
const LOADER_RELOAD:   [number, number, number, number] = [0, 10, 15, 18];
const DEXTERITY_MULT:  [string, string, string, string] = ['', '0.80×', '0.75×', '0.70×'];
const UNFLINCHING_PCT: [number, number, number, number] = [0, 25, 30, 35];
const INFLIGHT_AE:     [number, number, number, number] = [0, 15, 25, 30];
const AMMO_GEN:        [number, number, number, number] = [0, 20, 40, 50];

// Dexterity → approximate flat Handling bonus for the stat bar.
const DEXTERITY_HANDLING: [number, number, number, number] = [0, 8, 10, 12];

export interface ArmorModState {
  /** Targeting: +5 | +8 | +10 Aim Assist (after ~1s, element-matching) */
  targeting: ArmorModTier;
  /** Loader: +10 | +15 | +18 Reload Speed + 0.85× duration (after ~0.5s, element-matching) */
  loader: ArmorModTier;
  /** Dexterity: 0.80× | 0.75× | 0.70× Ready/Stow Duration (element-matching) */
  dexterity: ArmorModTier;
  /** Unflinching Aim: 25% | 30% | 35% Flinch Resistance while ADS (element-matching) */
  unflinching: ArmorModTier;
  /** In-Flight Compensator: +15 | +25 | +30 Airborne Effectiveness (3-energy each) */
  inFlight: ArmorModTier;
  /** Ammo Generation: +20 | +40 | +50 Ammo Generation stat (element-matching) */
  ammoGeneration: ArmorModTier;
}

export const DEFAULT_ARMOR_MODS: ArmorModState = {
  targeting: 0, loader: 0, dexterity: 0,
  unflinching: 0, inFlight: 0, ammoGeneration: 0,
};

/** Compute stat bonuses from armor mods (reflected in stat bars) */
export function armorModStatDeltas(mods: ArmorModState): Partial<Record<string, number>> {
  return {
    'Aim Assistance':        TARGETING_AA[mods.targeting],
    'Reload':                LOADER_RELOAD[mods.loader],
    'Handling':              DEXTERITY_HANDLING[mods.dexterity],
    'Airborne Effectiveness': INFLIGHT_AE[mods.inFlight],
  };
}

/** Human-readable Dexterity multiplier */
export function dexterityReadout(tier: ArmorModTier): string {
  return tier === 0 ? '' : `${DEXTERITY_MULT[tier]} ready/stow`;
}

/** Human-readable Unflinching flinch resistance */
export function unflinchingReduction(tier: ArmorModTier): string {
  if (tier === 0) return '';
  return `${UNFLINCHING_PCT[tier]}% flinch resist`;
}

/** Ammo Generation stat value for current tier */
export function ammoGenReadout(tier: ArmorModTier): string {
  if (tier === 0) return '';
  return `+${AMMO_GEN[tier]} ammo gen`;
}

// Re-export tier tables for use in UI components
export { TARGETING_AA, LOADER_RELOAD, DEXTERITY_MULT, UNFLINCHING_PCT, INFLIGHT_AE, AMMO_GEN };

// ─── Masterwork stats ────────────────────────────────────────────────────────

export const MASTERWORK_STATS = [
  'Impact', 'Range', 'Stability', 'Handling', 'Reload',
  'Aim Assistance', 'Magazine',
] as const;

/**
 * Any stat name can be a masterwork option — the specific union above is the
 * generic fallback for weapons that don't have per-weapon MW data from the manifest.
 * Swords, bows, and exotic weapons will have different options (e.g. Swing Speed,
 * Draw Time) so we use string here to allow those through.
 */
export type MasterworkStat = string;

// Weapon Surge multipliers — actual in-game values from Weapon Surge mod description.
export const SURGE_PVE: Record<number, number> = { 0: 1.00, 1: 1.10, 2: 1.17, 3: 1.22, 4: 1.25 };
export const SURGE_PVP: Record<number, number> = { 0: 1.00, 1: 1.03, 2: 1.045, 3: 1.055, 4: 1.06 };

// ─── Per-weapon roll cache ────────────────────────────────────────────────────
//
// When you switch weapons, the current weapon's roll (perks, mods, masterwork,
// armor mods, conditional effects) is saved here keyed by weapon hash.
// Switching back to a weapon restores its roll automatically.
// Persisted to localStorage so rolls survive page reloads.
//
// Note: activeBuffs and buffStacks are intentionally global (not per-weapon)
// so subclass / exotic / empowering buff selections carry across weapons.

interface WeaponRoll {
  selectedPerks:  Record<string, string>;
  masterworkStat: MasterworkStat | null;
  isCrafted:      boolean;
  /** Enhanced Legendary: enhanced perks active, +2 secondary bonus, weapon NOT pattern-crafted */
  isEnhanced:     boolean;
  activeModId:    string;           // id field from WEAPON_MODS
  armorMods:      ArmorModState;
  activeEffects:  Record<string, number>;
  catalystActive?: boolean;
}

// ─── Store interface ─────────────────────────────────────────────────────────

interface WeaponState {
  activeWeapon:      Weapon | null;
  /** Persisted hash used to restore the active weapon on page reload. */
  activeWeaponHash:  string | null;
  variantGroup:      Weapon[];
  selectedPerks:     Record<string, string>;
  activeBuffs:       string[];
  buffStacks:        Record<string, number>;
  /**
   * Multi-state activation map for conditional perk effects (Effects Tab).
   *   0  → off (default)
   *   1  → on / first stack
   *   N  → Nth stack
   */
  activeEffects:     Record<string, number>;
  mode:              GameMode;

  masterworkStat:        MasterworkStat | null;
  hoveredMasterworkStat: string | null;
  isCrafted:             boolean;
  /** Enhanced Legendary state — enhanced perks active without crafted pattern. +2 secondary MW bonus. */
  isEnhanced:            boolean;
  /** An exotic's catalyst is complete: its stat bonuses apply. */
  catalystActive:        boolean;
  /** Weapon tier for Season 27+ tiered weapons (1–5). Drives the secondary MW bonus (+1 to +5). */
  weaponTier:            number;
  activeMod:             WeaponMod;
  surgeStacks:           0 | 1 | 2 | 3 | 4;
  weaponsStat:           number;
  /** PvE target for the TTK and DPS panels: a PVE_HEALTH_TIERS key. */
  enemyTier:             string;
  /** PvE power-level delta (-50..+30, see plDelta.ts); scales every PvE damage number. */
  powerDelta:            number;
  /** Which damage-scaling curve the power delta uses (see plDelta.ts). */
  difficulty:            Difficulty;
  armorMods:             ArmorModState;

  /** Per-weapon roll cache, keyed by weapon hash. Persisted to localStorage. */
  weaponRolls:       Record<string, WeaponRoll>;

  /** Exotic armor selected per class — null means none equipped. */
  activeExoticArmor: Record<ExoticClassType, string | null>;

  // Actions
  loadWeapon:        (weapon: Weapon, group?: Weapon[]) => void;
  selectPerk:        (columnName: string, perkHash: string) => void;
  clearPerk:         (columnName: string) => void;
  /** Reset all per-weapon state to defaults and remove its cached roll. */
  clearRoll:         () => void;
  toggleBuff:        (buffHash: string) => void;
  setEffectState:    (perkHash: string, state: number) => void;
  setBuffStack:      (buffHash: string, stackIndex: number) => void;
  setMode:           (mode: GameMode) => void;
  setMasterworkStat:        (stat: MasterworkStat | null) => void;
  setHoveredMasterworkStat: (stat: string | null) => void;
  toggleCrafted:     () => void;
  setCrafted:        (val: boolean) => void;
  toggleEnhanced:    () => void;
  setEnhanced:       (val: boolean) => void;
  setCatalystActive: (on: boolean) => void;
  setWeaponTier:     (tier: number) => void;
  setActiveMod:      (mod: WeaponMod) => void;
  setSurgeStacks:    (stacks: 0 | 1 | 2 | 3 | 4) => void;
  setWeaponsStat:    (stat: number) => void;
  setEnemyTier:      (tier: string) => void;
  setPowerDelta:     (delta: number) => void;
  setDifficulty:     (difficulty: Difficulty) => void;
  setArmorMods:      (mods: Partial<ArmorModState>) => void;
  setExoticArmor:    (classType: ExoticClassType, id: string | null) => void;

  // Computed
  getCalculatedStats:  () => StatMap;
  getDamageMultiplier: () => number;
  /** Timing / crit changes from active exotic-trait effects (Business Time, Silkbound Slayer, ...). */
  getWeaponEffects:    () => WeaponEffects;
}

// ─── Helpers ─────────────────────────────────────────────────────────────────

function resolveBasePerk(column: PerkColumn | undefined, hash: string): Perk | null {
  if (!column) return null;
  const direct = column.perks.find((p) => p.hash === hash);
  if (direct) return direct;
  return column.perks.find((p) => p.enhancedVersion?.hash === hash) ?? null;
}

/**
 * Buff keys of selected perks whose effect is on and which act as their Enhanced version, so the buff uses
 * its Enhanced value (Enhanced Surrounded +47%, base +40%). Same rule as the stat calculation.
 */
function enhancedEffectBuffKeys(
  s: Pick<WeaponState, 'activeWeapon' | 'selectedPerks' | 'activeEffects' | 'isCrafted' | 'isEnhanced'>,
): Set<string> {
  const keys = new Set<string>();
  if (!s.activeWeapon) return keys;
  for (const [columnName, perkHash] of Object.entries(s.selectedPerks)) {
    if ((s.activeEffects[perkHash] ?? 0) === 0) continue;
    const basePerk = resolveBasePerk(s.activeWeapon.perkSockets.find((c) => c.name === columnName), perkHash);
    if (basePerk?.buffKey && perkUsesEnhanced(s.activeWeapon, basePerk, perkHash, s.isCrafted, s.isEnhanced)) keys.add(basePerk.buffKey);
  }
  return keys;
}

/**
 * Pre-select every single-option perk column so their stat modifiers are
 * always active in calculations without any user interaction required.
 * Fixed-slot perks (barrel, mag, exotic intrinsics with only one choice)
 * are not real user choices — they should be auto-applied on load.
 */
function autoSelectFixedPerks(weapon: Weapon): Record<string, string> {
  const result: Record<string, string> = {};
  for (const col of weapon.perkSockets) {
    if (col.perks.length === 1) {
      result[col.name] = col.perks[0].hash;
    }
  }
  return result;
}

function captureRoll(state: WeaponState): WeaponRoll {
  return {
    selectedPerks:  state.selectedPerks,
    masterworkStat: state.masterworkStat,
    isCrafted:      state.isCrafted,
    isEnhanced:     state.isEnhanced,
    activeModId:    state.activeMod.id,
    armorMods:      state.armorMods,
    activeEffects:  state.activeEffects,
    catalystActive: state.catalystActive,
  };
}

/**
 * Returns true if the roll has no meaningful user customisation.
 * Auto-selected fixed-column perks don't count — they're always present
 * by default and would otherwise prevent the cache-skip optimisation.
 */
function isDefaultRoll(roll: WeaponRoll, weapon: Weapon): boolean {
  const fixedKeys = new Set(
    weapon.perkSockets.filter((c) => c.perks.length === 1).map((c) => c.name),
  );
  const userSelectedKeys = Object.keys(roll.selectedPerks).filter((k) => !fixedKeys.has(k));
  return (
    userSelectedKeys.length === 0 &&
    roll.masterworkStat === null &&
    !roll.isCrafted &&
    !roll.isEnhanced &&
    roll.activeModId === 'none' &&
    Object.values(roll.armorMods).every((v) => v === 0) &&
    Object.keys(roll.activeEffects).length === 0 &&
    !roll.catalystActive
  );
}

// ─── Store ───────────────────────────────────────────────────────────────────

export const useWeaponStore = create<WeaponState>()(
  persist(
    (set, get) => ({
      activeWeapon:          null,
      activeWeaponHash:      null,
      variantGroup:          [],
      selectedPerks:         {},
      activeBuffs:           [],
      buffStacks:            {},
      activeEffects:         {},
      mode:                  'pve',
      masterworkStat:        null,
      hoveredMasterworkStat: null,
      isCrafted:             false,
      isEnhanced:        false,
      catalystActive:    false,
      weaponTier:        1,
      activeMod:         NONE_MOD,
      surgeStacks:       0,
      weaponsStat:       0,
      enemyTier:         'Major / Elite',
      powerDelta:        0,
      difficulty:        'standard',
      armorMods:         DEFAULT_ARMOR_MODS,
      weaponRolls:       {},
      activeExoticArmor: { hunter: null, warlock: null, titan: null },

      // ── loadWeapon ──────────────────────────────────────────────────────────
      // Saves the outgoing weapon's roll, then restores the incoming weapon's
      // saved roll (or starts fresh if none exists).
      // Global state — activeBuffs, buffStacks, mode, weaponsStat, surgeStacks
      // — is preserved across weapon switches intentionally.
      loadWeapon: (weapon, group) => {
        const state = get();

        // Save current weapon's roll before switching
        let weaponRolls = state.weaponRolls;
        if (state.activeWeapon && state.activeWeapon.hash !== weapon.hash) {
          const roll = captureRoll(state);
          if (!isDefaultRoll(roll, state.activeWeapon)) {
            weaponRolls = { ...weaponRolls, [state.activeWeapon.hash]: roll };
          }
        }

        // Restore saved roll for the new weapon (or use defaults).
        // Always seed with auto-selected fixed perks first so single-option
        // columns are always active — saved user choices overlay on top.
        const saved      = weaponRolls[weapon.hash];
        const fixedPerks = autoSelectFixedPerks(weapon);
        const availableMods = buildWeaponModsList(weapon);
        const newMod = saved
          ? (availableMods.find((m) => m.id === saved.activeModId) ?? NONE_MOD)
          : NONE_MOD;

        // Override baked-in statCurves with the current archetypes.json values
        // so updates to curve data don't require a full weapon data rebuild.
        const liveCurves = getCurves(weapon.itemSubType);
        const activeWeapon: Weapon = {
          ...weapon,
          statCurves: {
            ...(liveCurves.Range    ? { Range:    liveCurves.Range    } : {}),
            ...(liveCurves.Handling ? { Handling: liveCurves.Handling } : {}),
            ...(liveCurves.Reload   ? { Reload:   liveCurves.Reload   } : {}),
          },
        };

        set({
          activeWeapon,
          activeWeaponHash: weapon.hash,
          variantGroup:     group ?? [weapon],
          weaponRolls,
          selectedPerks:    fixedPerks,
          masterworkStat:   null,
          isCrafted:        false,
          isEnhanced:       false,
          catalystActive:   false,
          weaponTier:       1,
          activeMod:        newMod,
          armorMods:        DEFAULT_ARMOR_MODS,
          activeEffects:    {},
          // activeBuffs / buffStacks intentionally preserved (global)
        });
      },

      // ── clearRoll ───────────────────────────────────────────────────────────
      // Resets all per-weapon state to defaults and removes the cached roll so
      // switching away and back starts fresh too.
      clearRoll: () => {
        const { activeWeapon, weaponRolls } = get();
        if (!activeWeapon) return;
        const { [activeWeapon.hash]: _removed, ...remainingRolls } = weaponRolls;
        set({
          selectedPerks:  autoSelectFixedPerks(activeWeapon),
          masterworkStat: null,
          isCrafted:      false,
          isEnhanced:     false,
          catalystActive: false,
          weaponTier:     1,
          activeMod:      NONE_MOD,
          armorMods:      DEFAULT_ARMOR_MODS,
          activeEffects:  {},
          weaponRolls:    remainingRolls,
        });
      },

       selectPerk: (columnName, perkHash) =>
         set((state) => {
           if (!state.activeWeapon) return state;

           const column = state.activeWeapon.perkSockets.find((c) => c.name === columnName);

           const oldPerk = resolveBasePerk(column, state.selectedPerks[columnName]);

           let activeBuffs = [...state.activeBuffs];

          let buffStacks  = { ...state.buffStacks };
          if (oldPerk?.buffKey && activeBuffs.includes(oldPerk.buffKey)) {
            activeBuffs = activeBuffs.filter((b) => b !== oldPerk.buffKey);
            const { [oldPerk.buffKey]: _removed, ...restStacks } = buffStacks;
            buffStacks = restStacks;
          }

          const { [state.selectedPerks[columnName]]: _oldEffect, ...activeEffects } = state.activeEffects;
          return { selectedPerks: { ...state.selectedPerks, [columnName]: perkHash }, activeBuffs, buffStacks, activeEffects };
        }),

       clearPerk: (columnName) =>
         set((state) => {
           if (!state.activeWeapon) return state;
           const column = state.activeWeapon.perkSockets.find((c) => c.name === columnName);
           const oldPerkHash = state.selectedPerks[columnName];

           const oldPerk = oldPerkHash ? resolveBasePerk(column, oldPerkHash) : null;

           let activeBuffs = [...state.activeBuffs];

          let buffStacks  = { ...state.buffStacks };
          if (oldPerk?.buffKey) {
            activeBuffs = activeBuffs.filter((b) => b !== oldPerk.buffKey);
            const { [oldPerk.buffKey]: _removed, ...restStacks } = buffStacks;
            buffStacks = restStacks;
          }

          const { [columnName]: _removed, ...rest } = state.selectedPerks;
          const { [oldPerkHash ?? '']: _oldEffect, ...activeEffects } = state.activeEffects;
          return { selectedPerks: rest, activeBuffs, buffStacks, activeEffects };
        }),

      toggleBuff: (buffHash) =>
        set((state) => {
          const isActive = state.activeBuffs.includes(buffHash);
          if (isActive) {
            const { [buffHash]: _removed, ...restStacks } = state.buffStacks;
            return {
              activeBuffs: state.activeBuffs.filter((h) => h !== buffHash),
              buffStacks: restStacks,
            };
          }
          const buff = BUFF_DATABASE[buffHash];
          const buffStacks = { ...state.buffStacks };
          if (buff?.stacks?.length) {
            buffStacks[buffHash] = buff.stacks.length - 1;
          }
          return { activeBuffs: [...state.activeBuffs, buffHash], buffStacks };
        }),

      setBuffStack: (buffHash, stackIndex) =>
        set((state) => ({
          buffStacks: { ...state.buffStacks, [buffHash]: stackIndex },
        })),

      setEffectState: (perkHash, state) =>
        set((s) => {
          if (state <= 0) {
            const { [perkHash]: _removed, ...rest } = s.activeEffects;
            return { activeEffects: rest };
          }
          return { activeEffects: { ...s.activeEffects, [perkHash]: state } };
        }),

      setMode:                  (mode)   => set({ mode }),
      setMasterworkStat:        (stat)   => set({ masterworkStat: stat }),
      setHoveredMasterworkStat: (stat)   => set({ hoveredMasterworkStat: stat }),
      // Crafted and Enhanced are mutually exclusive — activating one clears the other.
      toggleCrafted:     ()       => set((s) => s.isCrafted
        ? { isCrafted: false }
        : { isCrafted: true, isEnhanced: false }),
      setCrafted:        (val)    => set(val ? { isCrafted: true, isEnhanced: false } : { isCrafted: false }),
      toggleEnhanced:    ()       => set((s) => s.isEnhanced
        ? { isEnhanced: false }
        : { isEnhanced: true, isCrafted: false }),
      setEnhanced:       (val)    => set(val ? { isEnhanced: true, isCrafted: false } : { isEnhanced: false }),
      setCatalystActive: (on)     => set({ catalystActive: on }),
      setWeaponTier:     (tier)   => set({ weaponTier: Math.max(1, Math.min(5, tier)) }),
      setActiveMod:      (mod)    => set({ activeMod: mod }),
      setSurgeStacks:    (stacks) => set({ surgeStacks: stacks }),
      setWeaponsStat:    (stat)   => set({ weaponsStat: Math.max(0, Math.min(200, stat)) }),
      setEnemyTier:      (tier)   => set({ enemyTier: tier }),
      setDifficulty:     (difficulty) => set({ difficulty }),
      setPowerDelta:     (delta)  => set({ powerDelta: Math.max(-50, Math.min(30, Math.round(delta) || 0)) }),
      setArmorMods:      (mods)   => set((s) => ({ armorMods: { ...s.armorMods, ...mods } })),
      setExoticArmor:    (cls, id) => set((s) => ({ activeExoticArmor: { ...s.activeExoticArmor, [cls]: id } })),

      getCalculatedStats: () => {
        const { activeWeapon, selectedPerks, activeEffects, masterworkStat, isCrafted, isEnhanced, catalystActive, weaponTier, activeMod, armorMods, activeBuffs, activeExoticArmor } = get();
        if (!activeWeapon) return {};

        const baseStats: StatMap = { ...activeWeapon.baseStats };

        // Some stats (e.g. Guard Resistance / Guard Endurance on swords) aren't
        // stored in baseStats because the manifest only includes them via socket
        // plugs, not the base item definition. Pre-seed any such stat to 0 so
        // perk modifier deltas can be applied correctly.
        for (const col of activeWeapon.perkSockets) {
          for (const perk of col.perks) {
            for (const mod of perk.statModifiers) {
              if (!(mod.statName in baseStats)) baseStats[mod.statName] = 0;
            }
          }
        }

        // Every source below contributes a raw delta. They are summed per stat and applied
        // once (with Bungie's display curves and a single clamp) by applyStatDeltas.
        const deltas: Record<string, number> = {};
        const add = (stat: string, value: number) => { deltas[stat] = (deltas[stat] ?? 0) + value; };

        // Perk stat modifiers.
        for (const [columnName, perkHash] of Object.entries(selectedPerks)) {
          const column = activeWeapon.perkSockets.find((c) => c.name === columnName);
          if (!column) continue;

          const basePerk = resolveBasePerk(column, perkHash);
          if (!basePerk) continue;

          // For S27+ tiered legendaries, enhanced stats come only from the explicitly
          // selected enhanced hash — the global crafted/enhanced flag does not apply.
          const usesEnhanced = perkUsesEnhanced(activeWeapon, basePerk, perkHash, isCrafted, isEnhanced);
          const perk = usesEnhanced && basePerk.enhancedVersion ? basePerk.enhancedVersion : basePerk;

          const isEffectActive = (activeEffects[perkHash] ?? 0) > 0;

          for (const mod of perk.statModifiers) {
            if ((mod.isConditional ?? false) && !isEffectActive) continue;
            add(mod.statName, mod.value);
          }
        }

        // ── Masterwork stat bonuses ──────────────────────────────────────────────
        // Primary bonus: use manifest-derived value (e.g. −34 for Bow Draw Time,
        //   +4 for Sword Impact, +10 for everything else). Falls back to +10.
        // Secondary bonus: applied to all OTHER masterwork option stats, plus any
        //   weapon-specific secondary stats (e.g. sword Charge Rate / Guard stats).
        //   Amount depends on weapon tier:
        //     Season 27+ (tiered weapons)        → flat +5, regardless of adept/crafted/enhanced
        //     Enhanced Adept (adept + crafted)   → +4  (pre-s27 only)
        //     Base Adept (fully masterworked)    → +3  (pre-s27 only)
        //     Crafted / Enhanced Legendary       → +2  (pre-s27 only)
        //     Standard Legendary                 → 0   (pre-s27 only)
        if (masterworkStat) {
          const primaryBonus = activeWeapon.masterworkBonuses?.[masterworkStat] ?? 10;
          const isTiered = (activeWeapon.seasonNumber ?? 0) >= 27;
          const secondaryBonus = isTiered ? weaponTier : (
            activeWeapon.isAdept && isCrafted ? 4 :
            activeWeapon.isAdept              ? 3 :
            (isCrafted || isEnhanced)         ? 2 : 0);

          add(masterworkStat, primaryBonus);

          // Secondary bonus: other choosable MW stats + weapon-specific secondary stats
          if (secondaryBonus > 0) {
            const secondaryStats = new Set<string>([
              ...(activeWeapon.masterworkOptions ?? []).filter(s => s !== masterworkStat),
              ...(activeWeapon.masterworkSecondaryStats ?? []),
            ]);
            for (const stat of secondaryStats) add(stat, secondaryBonus);
          }
        }

        // A completed exotic catalyst: its flat stat bonuses (replaces the masterwork on exotics).
        if (catalystActive && activeWeapon.catalyst) {
          for (const [stat, value] of Object.entries(activeWeapon.catalyst.stats)) add(stat, value);
        }

        // Weapon mod stat changes
        for (const [stat, delta] of Object.entries(activeMod.statChanges)) {
          if (delta) add(stat, delta);
        }

        // Armor mod stat bonuses
        for (const [stat, delta] of Object.entries(armorModStatDeltas(armorMods))) {
          if (delta) add(stat, delta);
        }

        // Active external buff stat bonuses (e.g. Amplified +40 Handling)
        // Collect buff keys from: manual activeBuffs + perk-linked buffs where effect is on
        const activeBuffKeys = new Set<string>(activeBuffs);
        for (const [columnName, perkHash] of Object.entries(selectedPerks)) {
          if ((activeEffects[perkHash] ?? 0) === 0) continue;
          const column = activeWeapon.perkSockets.find((c) => c.name === columnName);
          const basePerk = resolveBasePerk(column, perkHash);
          if (basePerk?.buffKey) activeBuffKeys.add(basePerk.buffKey);
        }
        for (const buffKey of activeBuffKeys) {
          const buff = BUFF_DATABASE[buffKey];
          if (!buff?.statBonuses) continue;
          for (const [stat, bonus] of Object.entries(buff.statBonuses)) add(stat, bonus);
        }

        // Exotic armor stat bonuses
        for (const [cls, exoticId] of Object.entries(activeExoticArmor) as [ExoticClassType, string | null][]) {
          if (!exoticId) continue;
          const piece = EXOTIC_ARMOR[cls]?.find((e) => e.id === exoticId);
          if (!piece) continue;
          if (piece.statBonuses) {
            for (const [stat, bonus] of Object.entries(piece.statBonuses)) add(stat, bonus);
          }
          if (piece.weaponTypeStatBonuses && activeWeapon.itemTypeDisplayName) {
            const { types, bonuses } = piece.weaponTypeStatBonuses;
            if (types.includes(activeWeapon.itemTypeDisplayName)) {
              for (const [stat, bonus] of Object.entries(bonuses)) add(stat, bonus);
            }
          }
        }

        // isCrafted is tracked in state; stat impact is via perk slot availability

        return applyStatDeltas(baseStats, deltas, activeWeapon);
      },

      getWeaponEffects: () => {
        const { activeWeapon, selectedPerks, activeEffects, activeBuffs, buffStacks, mode, catalystActive } = get();
        // Same sources and stack levels as getDamageMultiplier: perks with their effect switched on, then manual buffs.
        const stackByKey: Record<string, number | undefined> = {};
        const keys = new Set<string>();
        if (activeWeapon) {
          for (const [columnName, perkHash] of Object.entries(selectedPerks)) {
            const state = activeEffects[perkHash] ?? 0;
            if (state === 0) continue;
            const column = activeWeapon.perkSockets.find((c) => c.name === columnName);
            const buffKey = resolveBasePerk(column, perkHash)?.buffKey;
            if (buffKey && !keys.has(buffKey)) { keys.add(buffKey); stackByKey[buffKey] = state - 1; }
          }
          const intrinsic = intrinsicEffectPerk(activeWeapon);
          const intrinsicState = intrinsic ? activeEffects[intrinsic.hash] ?? 0 : 0;
          if (intrinsic?.buffKey && intrinsicState > 0 && !keys.has(intrinsic.buffKey)) { keys.add(intrinsic.buffKey); stackByKey[intrinsic.buffKey] = intrinsicState - 1; }
          if (catalystActive) for (const key of catalystEffectKeys(activeWeapon)) {
            const state = activeEffects[catalystEffectId(key)] ?? 0;
            if (state > 0 && !keys.has(key)) { keys.add(key); stackByKey[key] = state - 1; }
          }
        }
        for (const hash of activeBuffs) {
          if (!keys.has(hash)) { keys.add(hash); stackByKey[hash] = buffStacks[hash]; }
        }
        const enhancedKeys = enhancedEffectBuffKeys(get());
        return combineEffects([...keys]
          .map((k) => (BUFF_DATABASE[k] ? resolveBuffEffects(BUFF_DATABASE[k], mode, activeWeapon, stackByKey[k], enhancedKeys.has(k)) : null))
          .filter((e): e is NonNullable<typeof e> => e !== null));
      },

      getDamageMultiplier: () => {
        const { activeWeapon, selectedPerks, activeEffects, activeBuffs, buffStacks, activeMod, surgeStacks, mode, weaponsStat, catalystActive } = get();

        const effectBuffEntries: Array<{ key: string; stackIndex: number }> = [];
         if (activeWeapon) {
           for (const [columnName, perkHash] of Object.entries(selectedPerks)) {
             const effectState = activeEffects[perkHash] ?? 0;
             if (effectState === 0) continue;

             const column = activeWeapon.perkSockets.find((c) => c.name === columnName);
             const basePerk = resolveBasePerk(column, perkHash);
             const buffKey = basePerk?.buffKey ?? null;
             if (!buffKey) continue;

             effectBuffEntries.push({ key: buffKey, stackIndex: effectState - 1 });
           }
           const intrinsic = intrinsicEffectPerk(activeWeapon);
           const intrinsicState = intrinsic ? activeEffects[intrinsic.hash] ?? 0 : 0;
           if (intrinsic?.buffKey && intrinsicState > 0) effectBuffEntries.push({ key: intrinsic.buffKey, stackIndex: intrinsicState - 1 });
           if (catalystActive) for (const key of catalystEffectKeys(activeWeapon)) {
             const state = activeEffects[catalystEffectId(key)] ?? 0;
             if (state > 0) effectBuffEntries.push({ key, stackIndex: state - 1 });
           }
         }

         const seenBuffKeys     = new Set<string>();

        const allActiveBuffs:  string[] = [];
        const effectStackByKey: Record<string, number> = {};

        for (const { key, stackIndex } of effectBuffEntries) {
          if (!seenBuffKeys.has(key)) {
            seenBuffKeys.add(key);
            allActiveBuffs.push(key);
            effectStackByKey[key] = stackIndex;
          }
        }
        for (const hash of activeBuffs) {
          if (!seenBuffKeys.has(hash)) {
            seenBuffKeys.add(hash);
            allActiveBuffs.push(hash);
          }
        }

        const enhancedKeys = enhancedEffectBuffKeys(get());
        let multiplicative = 1;
        let maxEmpowering  = 1;
        let maxDebuff      = 1;

        for (const hash of allActiveBuffs) {
          const buff = BUFF_DATABASE[hash];
          if (!buff) continue;
          const stackIdx = hash in effectStackByKey ? effectStackByKey[hash] : buffStacks[hash];
          // PvP values, weapon-type / damage-type restrictions and per-ammo values are resolved here.
          // An Enhanced perk can carry a bigger buff; a buff switched on by hand uses the base value.
          const mult = resolveBuffMultiplier(buff, mode, activeWeapon, stackIdx, hash in effectStackByKey && enhancedKeys.has(hash));
          if (buff.stackType === 'multiplicative') {
            multiplicative *= mult;
          } else if (buff.stackType === 'empowering') {
            if (mult > maxEmpowering) maxEmpowering = mult;
          } else if (buff.stackType === 'debuff') {
            if (mult > maxDebuff) maxDebuff = mult;
          }
        }

        let multiplier = multiplicative * maxEmpowering * maxDebuff;
        multiplier *= activeMod.damageMultiplier;

        if (mode === 'pve') {
          multiplier *= SURGE_PVE[surgeStacks] ?? 1;
          const tier1 = Math.min(weaponsStat, 100) / 100;
          const tier2 = Math.max(0, weaponsStat - 100) / 100;
          multiplier *= (1 + tier1 * 0.15 + tier2 * 0.15);
        } else if (mode === 'pvp') {
          multiplier *= SURGE_PVP[surgeStacks] ?? 1;
          // PvP: only Tier 2 (101–200) gives a bonus (+5% per 100 pts above 100).
          // Tier 1 (0–100) is intentionally 0 in PvP — Bungie does not apply the
          // base Weapons stat bonus in Crucible to avoid undue stat advantage.
          const pvpTier = Math.max(0, weaponsStat - 100) / 100;
          multiplier *= (1 + pvpTier * 0.05);
        }

        return multiplier;
      },
    }),
    {
      name: 'd2tc-weapon',
      // Only persist fields meaningful across reloads.
      // activeWeapon is NOT persisted (large object); it's restored from the DB
      // using activeWeaponHash when weapons load.
      partialize: (state) => ({
        activeWeaponHash: state.activeWeaponHash,
        weaponRolls:      state.weaponRolls,
        mode:             state.mode,
        weaponsStat:      state.weaponsStat,
        enemyTier:        state.enemyTier,
        powerDelta:       state.powerDelta,
        difficulty:       state.difficulty,
        surgeStacks:      state.surgeStacks,
        activeBuffs:      state.activeBuffs,
        buffStacks:       state.buffStacks,
      }),
    }
  )
);

// Silence unused import — WeaponGroup is used by callers that import from this module.
export type { WeaponGroup };
