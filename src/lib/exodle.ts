/** Exodle: guess the exotic. Pure game logic (comparison, daily pick, sharing), no React. */

export interface ExodleItem {
  hash: string;
  name: string;
  kind: 'weapon' | 'armor';
  icon: string;
  slot: string;
  type: string;
  element: string;
  ammo: string;
  class: string;
  season: number;
  source: string | null;
  flavor: string | null;
}

/** A season's name and icon (a white mark, used as a mask), from public/data/exodle-seasons.json. */
export interface ExodleSeason { season: number; name: string; icon: string | null }

export type Verdict = 'exact' | 'close' | 'miss';
export type ColumnKey = 'class' | 'slot' | 'type' | 'element' | 'ammo' | 'season';

export interface Cell {
  key: ColumnKey;
  value: string;
  verdict: Verdict;
  /** Season only: the answer is newer ('up') or older ('down') than the guess. */
  direction?: 'up' | 'down';
}

export const MAX_GUESSES = 5;
/** A season within this many of the answer counts as close. */
export const SEASON_CLOSE = 2;

export const COLUMNS: { key: ColumnKey; label: string; short?: string; help: string }[] = [
  { key: 'class', label: 'Class', help: 'Hunter, Titan or Warlock for armor. Weapons are usable by any class.' },
  { key: 'slot', label: 'Slot', help: 'Kinetic, Energy or Power for weapons; Helmet, Arms, Chest, Legs or Class Item for armor. Yellow: same kind of item (both weapons or both armor), different slot.' },
  { key: 'type', label: 'Type', help: 'Weapon type. Yellow: the same family (rifles, sidearms, launchers, swords and glaives, precision, shotguns and fusions).' },
  { key: 'element', label: 'Element', short: 'Elem', help: 'Damage type. Yellow: the same side, Light (Arc, Solar, Void) or Darkness (Stasis, Strand). Armor has none.' },
  { key: 'ammo', label: 'Ammo', help: 'Primary, Special or Heavy. Armor has none.' },
  { key: 'season', label: 'Season', short: 'Szn', help: `The season it first appeared in. Yellow: within ${SEASON_CLOSE} seasons. The arrow points toward the answer.` },
];

/** Weapon families: two different types in one family are a close match. */
const TYPE_FAMILY: Record<string, string> = {
  'Auto Rifle': 'rifle', 'Pulse Rifle': 'rifle', 'Scout Rifle': 'rifle', 'Trace Rifle': 'rifle',
  'Hand Cannon': 'sidearm', 'Sidearm': 'sidearm', 'Submachine Gun': 'sidearm',
  'Grenade Launcher': 'launcher', 'Rocket Launcher': 'launcher',
  'Sword': 'melee', 'Glaive': 'melee',
  'Sniper Rifle': 'precision', 'Linear Fusion Rifle': 'precision', 'Combat Bow': 'precision',
  'Shotgun': 'close', 'Fusion Rifle': 'close',
  'Machine Gun': 'rifle',
};

const ELEMENT_SIDE: Record<string, string> = { Arc: 'light', Solar: 'light', Void: 'light', Stasis: 'dark', Strand: 'dark' };

function verdictFor(key: ColumnKey, g: ExodleItem, t: ExodleItem): Verdict {
  if (key === 'season') {
    if (g.season === t.season) return 'exact';
    return Math.abs(g.season - t.season) <= SEASON_CLOSE ? 'close' : 'miss';
  }
  if (g[key] === t[key]) return 'exact';
  switch (key) {
    case 'slot': return g.kind === t.kind ? 'close' : 'miss';
    case 'type': {
      const f = TYPE_FAMILY[g.type];
      return f && f === TYPE_FAMILY[t.type] ? 'close' : 'miss';
    }
    case 'element': {
      const s = ELEMENT_SIDE[g.element];
      return s && s === ELEMENT_SIDE[t.element] ? 'close' : 'miss';
    }
    default: return 'miss';
  }
}

export function compare(guess: ExodleItem, target: ExodleItem): Cell[] {
  return COLUMNS.map(({ key }) => {
    const verdict = verdictFor(key, guess, target);
    const value = key === 'season' ? `S${guess.season}` : guess[key] === 'None' ? '—' : guess[key];
    const cell: Cell = { key, value, verdict };
    if (key === 'season' && guess.season !== target.season) cell.direction = target.season > guess.season ? 'up' : 'down';
    return cell;
  });
}

// ── Daily puzzle ─────────────────────────────────────────────────────────────

/** Destiny's daily reset is 17:00 UTC; a new puzzle starts then. */
const RESET_HOUR_UTC = 17;
/** Puzzle #1 is the day that began at reset on 2026-12-04. */
const EPOCH = Date.UTC(2026, 11, 4, RESET_HOUR_UTC);
const DAY_MS = 86_400_000;

export function dayNumber(now = Date.now()): number {
  return Math.floor((now - EPOCH) / DAY_MS) + 1;
}

export function msUntilNextDay(now = Date.now()): number {
  return DAY_MS - (((now - EPOCH) % DAY_MS) + DAY_MS) % DAY_MS;
}

function mulberry32(seed: number) {
  return () => {
    seed |= 0; seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * The answer for a given day. Items are shuffled once with a fixed seed (ordered by hash first, so the
 * order doesn't depend on how the data file is sorted) and the days walk through that order, so no
 * exotic repeats until every one has had a turn.
 */
export function dailyAnswer(items: ExodleItem[], day: number): ExodleItem {
  const sorted = [...items].sort((a, b) => Number(a.hash) - Number(b.hash));
  const rand = mulberry32(0xe60d1e);
  for (let i = sorted.length - 1; i > 0; i--) {
    const j = Math.floor(rand() * (i + 1));
    [sorted[i], sorted[j]] = [sorted[j], sorted[i]];
  }
  const n = sorted.length;
  return sorted[(((day - 1) % n) + n) % n];
}

// ── Hints and sharing ────────────────────────────────────────────────────────

/** Flavor text with the exotic's own name blanked out, so the hint doesn't give it away. */
export function maskedFlavor(item: ExodleItem): string | null {
  if (!item.flavor) return null;
  const words = item.name.split(/\s+/).filter((w) => w.length > 3).map((w) => w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
  let text = item.flavor;
  for (const w of [item.name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), ...words]) text = text.replace(new RegExp(w, 'gi'), '▇▇▇');
  return text;
}

export function cleanSource(source: string | null): string | null {
  return source ? source.replace(/^Source:\s*/i, '') : null;
}

const EMOJI: Record<Verdict, string> = { exact: '🟩', close: '🟨', miss: '⬛' };

export function shareText(opts: { label: string; rows: Cell[][]; won: boolean; hintsUsed: number }): string {
  const score = opts.won ? `${opts.rows.length}/${MAX_GUESSES}` : `X/${MAX_GUESSES}`;
  const hints = opts.hintsUsed > 0 ? ` · ${opts.hintsUsed} hint${opts.hintsUsed > 1 ? 's' : ''}` : '';
  const grid = opts.rows.map((r) => r.map((c) => EMOJI[c.verdict]).join('')).join('\n');
  return `${opts.label} ${score}${hints}\n${grid}`;
}

/** Case- and punctuation-insensitive search key, so "wishender" finds "Wish-Ender". */
export function searchKey(s: string): string {
  return s.toLowerCase().normalize('NFD').replace(/[^a-z0-9]/g, '');
}

/**
 * Icon file in public/exodle-icons for a tile value (class, slot, type, element or ammo). Most are from
 * destiny-icons (CC0); Strand is Bungie's own. Returns null for "—" (armor has no element or ammo).
 */
export function iconFile(value: string): string | null {
  if (value === '—') return null;
  if (value === 'Strand') return '/exodle-icons/strand.png';
  return `/exodle-icons/${value.toLowerCase().replace(/\s+/g, '-')}.svg`;
}
