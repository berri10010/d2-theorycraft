import fs from 'fs';
import path from 'path';
import { describe, expect, it } from 'vitest';
import { compare, dailyAnswer, iconFile, dayNumber, maskedFlavor, msUntilNextDay, searchKey, shareText, type ExodleItem } from './exodle';

const base: ExodleItem = {
  hash: '1', name: 'Ace of Spades', kind: 'weapon', icon: '', slot: 'Kinetic', type: 'Hand Cannon',
  element: 'Kinetic', ammo: 'Primary', class: 'Any', season: 4, source: null, flavor: null,
};
const item = (o: Partial<ExodleItem>): ExodleItem => ({ ...base, ...o });
const verdicts = (g: ExodleItem, t: ExodleItem) => Object.fromEntries(compare(g, t).map((c) => [c.key, c.verdict]));

describe('compare', () => {
  it('marks everything exact against itself', () => {
    expect(Object.values(verdicts(base, base)).every((v) => v === 'exact')).toBe(true);
  });

  it('gives close for same weapon family, same element side and nearby season, with a direction', () => {
    const g = item({ type: 'Sidearm', element: 'Arc', slot: 'Energy', season: 6 });
    const t = item({ type: 'Hand Cannon', element: 'Solar', slot: 'Kinetic', season: 4 });
    expect(verdicts(g, t)).toMatchObject({ type: 'close', element: 'close', slot: 'close', season: 'close' });
    expect(compare(g, t).find((c) => c.key === 'season')?.direction).toBe('down');
  });

  it('separates Light from Darkness and weapons from armor', () => {
    const armor = item({ kind: 'armor', slot: 'Helmet', type: 'Armor', element: 'None', ammo: 'None', class: 'Hunter', season: 20 });
    expect(verdicts(item({ element: 'Void' }), item({ element: 'Strand' })).element).toBe('miss');
    expect(verdicts(base, armor)).toMatchObject({ slot: 'miss', type: 'miss', class: 'miss', season: 'miss' });
    expect(compare(base, armor).find((c) => c.key === 'season')?.direction).toBe('up');
    expect(compare(armor, armor).find((c) => c.key === 'ammo')?.value).toBe('—');
  });
});

describe('daily', () => {
  const items = Array.from({ length: 50 }, (_, i) => item({ hash: String(1000 + i), name: `X${i}` }));

  it('is stable for a day, ignores input order, and cycles without repeats', () => {
    expect(dailyAnswer(items, 3)).toBe(dailyAnswer([...items].reverse(), 3));
    const seen = new Set(Array.from({ length: 50 }, (_, d) => dailyAnswer(items, d + 1).hash));
    expect(seen.size).toBe(50);
  });

  it('rolls over at 17:00 UTC', () => {
    expect(dayNumber(Date.UTC(2026, 11, 4, 17))).toBe(1);
    expect(dayNumber(Date.UTC(2026, 11, 5, 16, 59))).toBe(1);
    expect(dayNumber(Date.UTC(2026, 11, 5, 17))).toBe(2);
    expect(msUntilNextDay(Date.UTC(2026, 11, 5, 16))).toBe(3_600_000);
  });
});

describe('helpers', () => {
  it('masks the name in flavor text', () => {
    expect(maskedFlavor(item({ name: 'Ace of Spades', flavor: 'The Ace of Spades never folds. Spades!' }))).toBe('The ▇▇▇ never folds. ▇▇▇!');
  });

  it('searches without case or punctuation', () => {
    expect(searchKey('Wish-Ender')).toBe(searchKey('wishender'));
  });

  it('shares a score and emoji grid', () => {
    const rows = [compare(item({ type: 'Sidearm' }), base), compare(base, base)];
    expect(shareText({ label: 'Exodle #3', rows, won: true, hintsUsed: 1 })).toBe('Exodle #3 2/7 · 1 hint\n🟩🟩🟨🟩🟩🟩\n🟩🟩🟩🟩🟩🟩');
  });
});

describe('tile icons', () => {
  it('every tile value in the exotic list has an icon file', () => {
    const items = JSON.parse(fs.readFileSync(path.join(process.cwd(), 'public', 'data', 'exodle.json'), 'utf8')) as ExodleItem[];
    const values = new Set(['hunter', 'titan', 'warlock']);
    for (const it of items) for (const c of compare(it, it)) if (c.key !== 'season' && c.value !== 'Any') values.add(c.value);
    for (const v of values) {
      const f = iconFile(v);
      if (f) expect(fs.existsSync(path.join(process.cwd(), 'public', f)), `${v} -> ${f}`).toBe(true);
    }
  });
});
