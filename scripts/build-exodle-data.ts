/**
 * Builds public/data/exodle.json: every exotic weapon and exotic armor piece, with the
 * attributes the Exodle guessing game compares (slot, type, element, ammo, class, season).
 *
 * Run: npx tsx scripts/build-exodle-data.ts
 * Needs BUNGIE_API_KEY (read from .env.local if not set), like build-static-data.ts.
 */
import fs from 'fs';
import path from 'path';

const ROOT = path.resolve(__dirname, '..');
const OUT = path.join(ROOT, 'public', 'data', 'exodle.json');
const BUNGIE = 'https://www.bungie.net';

if (!process.env.BUNGIE_API_KEY) {
  const envPath = path.join(ROOT, '.env.local');
  if (fs.existsSync(envPath)) {
    for (const line of fs.readFileSync(envPath, 'utf-8').split(/\r?\n/)) {
      const t = line.trim();
      const i = t.indexOf('=');
      if (t && !t.startsWith('#') && i > 0) process.env[t.slice(0, i).trim()] ??= t.slice(i + 1).trim().replace(/^["']|["']$/g, '');
    }
  }
}

async function getJson(url: string, headers: Record<string, string> = {}) {
  const res = await fetch(url, { headers, signal: AbortSignal.timeout(180_000) });
  if (!res.ok) throw new Error(`Fetch failed (${res.status}): ${url}`);
  return res.json();
}

const SLOT_BY_BUCKET: Record<number, string> = {
  1498876634: 'Kinetic',
  2465295065: 'Energy',
  953998645: 'Power',
  3448274439: 'Helmet',
  3551918588: 'Arms',
  14239492: 'Chest',
  20886954: 'Legs',
  1585787867: 'Class Item',
};
const ELEMENT: Record<number, string> = { 1: 'Kinetic', 2: 'Arc', 3: 'Solar', 4: 'Void', 6: 'Stasis', 7: 'Strand' };
const AMMO: Record<number, string> = { 1: 'Primary', 2: 'Special', 3: 'Heavy' };
const CLASS: Record<number, string> = { 0: 'Titan', 1: 'Hunter', 2: 'Warlock', 3: 'Any' };
const DUMMY_CATEGORY = 3109687656;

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

async function main() {
  const key = process.env.BUNGIE_API_KEY;
  if (!key) throw new Error('BUNGIE_API_KEY is not set');
  console.log('[exodle] Fetching manifest…');
  const manifest = await getJson(`${BUNGIE}/Platform/Destiny2/Manifest/`, { 'X-API-Key': key });
  const paths = manifest.Response.jsonWorldComponentContentPaths.en as Record<string, string>;
  const [items, collectibles, seasons, dimWatermarks, dimSeasons] = await Promise.all([
    getJson(BUNGIE + paths.DestinyInventoryItemDefinition),
    getJson(BUNGIE + paths.DestinyCollectibleDefinition),
    getJson(BUNGIE + paths.DestinySeasonDefinition),
    getJson('https://raw.githubusercontent.com/DestinyItemManager/d2-additional-info/master/output/watermark-to-season.json').catch(() => ({})),
    // DIM's curated item hash → season it first appeared in; preferred over watermarks, which reissues change.
    getJson('https://raw.githubusercontent.com/DestinyItemManager/d2-additional-info/master/output/seasons.json').catch(() => ({})),
  ]);

  // Watermark → season, with each season's artifact watermark as a fallback for seasons DIM hasn't mapped yet.
  const watermarkSeason: Record<string, number> = {};
  for (const s of Object.values(seasons) as any[]) {
    const art = s.artifactItemHash && items[s.artifactItemHash];
    if (art?.iconWatermark && s.seasonNumber) watermarkSeason[art.iconWatermark] = s.seasonNumber;
  }
  Object.assign(watermarkSeason, dimWatermarks);
  const seasonByHash: Record<string, number> = {};
  for (const s of Object.values(seasons) as any[]) if (s.hash && s.seasonNumber) seasonByHash[s.hash] = s.seasonNumber;

  const byName = new Map<string, ExodleItem>();
  let skipped = 0;
  for (const it of Object.values(items) as any[]) {
    if (it.inventory?.tierType !== 6 || it.redacted || it.blacklisted) continue;
    if (it.itemType !== 2 && it.itemType !== 3) continue;
    if ((it.itemCategoryHashes ?? []).includes(DUMMY_CATEGORY)) continue;
    const name: string | undefined = it.displayProperties?.name?.trim();
    const icon: string | undefined = it.displayProperties?.icon;
    const slot = SLOT_BY_BUCKET[it.inventory?.bucketTypeHash] ?? SLOT_BY_BUCKET[it.equippingBlock?.equipmentSlotTypeHash];
    if (!name || !icon || !slot) continue;

    const wm: string | undefined = it.iconWatermark ?? it.quality?.displayVersionWatermarkIcons?.[0];
    const season = (dimSeasons as Record<string, number>)[it.hash] || (wm && watermarkSeason[wm]) || (it.seasonHash && seasonByHash[it.seasonHash]) || 0;
    if (!season) { skipped++; continue; }

    const weapon = it.itemType === 3;
    const entry: ExodleItem = {
      hash: String(it.hash),
      name,
      kind: weapon ? 'weapon' : 'armor',
      icon,
      slot,
      type: weapon ? it.itemTypeDisplayName : 'Armor',
      element: weapon ? ELEMENT[it.defaultDamageType] ?? 'Kinetic' : 'None',
      ammo: weapon ? AMMO[it.equippingBlock?.ammoType] ?? 'Primary' : 'None',
      class: weapon ? 'Any' : CLASS[it.classType] ?? 'Any',
      season,
      source: (it.collectibleHash && collectibles[it.collectibleHash]?.sourceString?.trim()) || null,
      flavor: it.flavorText?.trim() || null,
    };
    // Reissues share a name: keep the original release (earliest season), but prefer one with a source line.
    const prev = byName.get(name);
    if (!prev || entry.season < prev.season || (entry.season === prev.season && !prev.source && entry.source)) {
      byName.set(name, { ...entry, source: entry.source ?? prev?.source ?? null, flavor: entry.flavor ?? prev?.flavor ?? null });
    }
  }

  const out = [...byName.values()].sort((a, b) => a.name.localeCompare(b.name));
  fs.writeFileSync(OUT, JSON.stringify(out));
  const w = out.filter((x) => x.kind === 'weapon').length;
  console.log(`[exodle] Wrote ${out.length} exotics (${w} weapons, ${out.length - w} armor); ${skipped} skipped with no season.`);
}

main().catch((e) => {
  // A failed refresh shouldn't break the site build if there's already a list from an earlier run.
  if (fs.existsSync(OUT)) { console.warn('[exodle] Refresh failed, keeping the existing list:', e); return; }
  console.error(e);
  process.exit(1);
});
