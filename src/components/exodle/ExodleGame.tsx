'use client';

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import { BUNGIE_URL } from '../../lib/bungieUrl';
import {
  COLUMNS, MAX_GUESSES, cleanSource, compare, dailyAnswer, dayNumber, maskedFlavor, msUntilNextDay,
  iconFile, searchKey, shareText, type Cell, type ExodleItem, type ExodleSeason, type Verdict,
} from '../../lib/exodle';
import { copyText } from '../../lib/clipboard';
import { Tooltip } from '../ui/Tooltip';

// ── Persistence ──────────────────────────────────────────────────────────────

type Mode = 'daily' | 'endless';
type Pool = 'all' | 'weapon' | 'armor';

/** `hints` is only in rounds saved before hints became automatic; it's ignored. */
interface Round { answer: string; guesses: string[]; hints?: number; pool: Pool; day?: number }
interface Stats { played: number; wins: number; streak: number; maxStreak: number; dist: number[] }

const EMPTY_STATS: Stats = { played: 0, wins: 0, streak: 0, maxStreak: 0, dist: Array(MAX_GUESSES).fill(0) };
/** "No Hunters" games are their own puzzles, so they keep their own saved round and stats. */
const variant = (noHunters: boolean) => (noHunters ? ':nohunters' : '');
const KEY = {
  round: (m: Mode, nh: boolean) => `exodle:round:${m}${variant(nh)}`,
  stats: (m: Mode, nh: boolean) => `exodle:stats:${m}${variant(nh)}`,
  noHunters: 'exodle:noHunters',
};

function load<T>(key: string): T | null {
  try { const raw = localStorage.getItem(key); return raw ? JSON.parse(raw) as T : null; } catch { return null; }
}
function save(key: string, value: unknown) {
  try { localStorage.setItem(key, JSON.stringify(value)); } catch { /* storage full or blocked: play on without saving */ }
}

/** One bucket per possible winning guess count; stats saved when the limit was higher are trimmed to fit. */
function fitDist(dist: number[] | undefined): number[] {
  return Array.from({ length: MAX_GUESSES }, (_, i) => dist?.[i] ?? 0);
}

function recordResult(mode: Mode, nh: boolean, won: boolean, guesses: number) {
  const s = { ...EMPTY_STATS, ...load<Stats>(KEY.stats(mode, nh)) };
  s.dist = fitDist(s.dist);
  s.played++;
  if (won) { s.wins++; s.streak++; s.maxStreak = Math.max(s.maxStreak, s.streak); s.dist[guesses - 1]++; } else s.streak = 0;
  save(KEY.stats(mode, nh), s);
}

// ── Visual helpers ───────────────────────────────────────────────────────────

const VERDICT_CLASS: Record<Verdict, string> = {
  exact: 'bg-emerald-500/90 border-emerald-300/60 text-zinc-950',
  close: 'bg-amber-400/90 border-amber-200/60 text-zinc-950',
  miss: 'bg-white/[0.04] border-white/10 text-ink-3',
};
/** Element colour for icons on grey (miss) tiles; on green and yellow tiles icons take the tile's dark text colour. */
const ELEMENT_TEXT: Record<string, string> = {
  Kinetic: 'text-zinc-200', Arc: 'text-blue-400', Solar: 'text-orange-400', Void: 'text-purple-400', Stasis: 'text-cyan-400', Strand: 'text-emerald-400',
};

/** A single-colour icon drawn in the current text colour (the file is used as a mask). */
function AttrIcon({ src, className = 'w-6 h-6' }: { src: string; className?: string }) {
  const mask = `url(${src}) center / contain no-repeat`;
  return <span aria-hidden="true" className={`inline-block shrink-0 bg-current ${className}`} style={{ WebkitMask: mask, mask }} />;
}

/** Wide icons (weapon silhouettes) get a wider box so they aren't shrunk to a speck. */
const WIDE_KEYS = new Set(['type']);

type SeasonMap = Map<number, ExodleSeason>;

/** Hover text: just what the tile shows, e.g. "Any Class", "Solar", "Season of the Lost". */
function cellTooltip(c: Cell, seasons: SeasonMap): string {
  if (c.key === 'season') { const n = Number(c.value.slice(1)); return seasons.get(n)?.name ?? `Season ${n}`; }
  if (c.value === '—') return c.key === 'element' ? 'No Element' : 'No Ammo';
  if (c.key === 'class' && c.value === 'Any') return 'Any Class';
  return c.value;
}
const GRID = 'grid grid-cols-[2.75rem_repeat(6,minmax(0,1fr))] sm:grid-cols-[minmax(0,2.4fr)_repeat(6,minmax(0,1fr))] gap-1 sm:gap-1.5';

function Icon({ item, size = 'w-10 h-10' }: { item: ExodleItem; size?: string }) {
  return <img src={BUNGIE_URL + item.icon} alt="" loading="lazy" decoding="async" className={`${size} rounded-md border border-white/10 shrink-0 bg-white/5`} />;
}

function formatCountdown(ms: number) {
  const s = Math.max(0, Math.floor(ms / 1000));
  const p = (n: number) => String(n).padStart(2, '0');
  return `${p(Math.floor(s / 3600))}:${p(Math.floor((s % 3600) / 60))}:${p(s % 60)}`;
}

// ── Game ─────────────────────────────────────────────────────────────────────

export function ExodleGame() {
  const [items, setItems] = useState<ExodleItem[] | null>(null);
  const [seasons, setSeasons] = useState<SeasonMap>(new Map());
  const [error, setError] = useState(false);
  const [mode, setMode] = useState<Mode>('daily');
  const [pool, setPool] = useState<Pool>('all');
  const [round, setRound] = useState<Round | null>(null);
  const [fresh, setFresh] = useState<number>(-1); // index of the row to flip in
  const [modal, setModal] = useState<'help' | 'stats' | null>(null);
  const [day, setDay] = useState(0);
  const [noHunters, setNoHunters] = useState(false);
  const [, tick] = useState(0);

  useEffect(() => { setNoHunters(load<boolean>(KEY.noHunters) === true); }, []);
  const toggleNoHunters = () => setNoHunters((v) => { save(KEY.noHunters, !v); return !v; });

  const fetchItems = useCallback(() => {
    setError(false);
    fetch('/data/exodle.json').then((r) => { if (!r.ok) throw new Error(); return r.json(); })
      .then((d: ExodleItem[]) => setItems(d)).catch(() => setError(true));
  }, []);
  useEffect(fetchItems, [fetchItems]);
  // Season names and icons are a nicety: without them tiles fall back to "S12".
  useEffect(() => {
    fetch('/data/exodle-seasons.json').then((r) => (r.ok ? r.json() : [])).then((d: ExodleSeason[]) => setSeasons(new Map(d.map((x) => [x.season, x])))).catch(() => {});
  }, []);

  const byHash = useMemo(() => new Map((items ?? []).map((i) => [i.hash, i])), [items]);
  /** Everything that can be an answer or a guess: Hunter exotics are left out entirely with No Hunters on. */
  const eligible = useMemo(() => (items ?? []).filter((i) => !(noHunters && i.class === 'Hunter')), [items, noHunters]);
  const poolItems = useCallback((p: Pool) => eligible.filter((i) => p === 'all' || i.kind === p), [eligible]);

  const newEndless = useCallback((p: Pool) => {
    const list = poolItems(p);
    if (!list.length) return;
    const r: Round = { answer: list[Math.floor(Math.random() * list.length)].hash, guesses: [], hints: 0, pool: p };
    setRound(r); setFresh(-1); save(KEY.round('endless', noHunters), r);
  }, [poolItems, noHunters]);

  // Load (or start) the round for the current mode once the data is in.
  useEffect(() => {
    if (!items) return;
    if (mode === 'daily') {
      const d = dayNumber();
      setDay(d);
      const saved = load<Round>(KEY.round('daily', noHunters));
      const answer = dailyAnswer(eligible, d).hash;
      setRound(saved && saved.day === d && saved.answer === answer ? saved : { answer, guesses: [], hints: 0, pool: 'all', day: d });
      setFresh(-1);
    } else {
      const saved = load<Round>(KEY.round('endless', noHunters));
      if (saved && eligible.some((i) => i.hash === saved.answer)) { setRound(saved); setPool(saved.pool); setFresh(-1); } else newEndless(pool);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [items, mode, noHunters]);

  // Countdown to the next daily; roll over to the new puzzle when it arrives.
  useEffect(() => {
    if (mode !== 'daily' || !items) return;
    const id = setInterval(() => {
      tick((n) => n + 1);
      if (dayNumber() !== day) {
        const d = dayNumber();
        setDay(d);
        setRound({ answer: dailyAnswer(eligible, d).hash, guesses: [], hints: 0, pool: 'all', day: d });
      }
    }, 1000);
    return () => clearInterval(id);
  }, [mode, items, eligible, day]);

  const answer = round ? byHash.get(round.answer) : undefined;
  const guesses = useMemo(() => (round?.guesses ?? []).map((h) => byHash.get(h)).filter((x): x is ExodleItem => !!x), [round, byHash]);
  const rows = useMemo(() => (answer ? guesses.map((g) => compare(g, answer)) : []), [guesses, answer]);
  const won = !!answer && guesses.some((g) => g.hash === answer.hash);
  const over = won || guesses.length >= MAX_GUESSES;

  const submit = (item: ExodleItem) => {
    if (!round || !answer || over || round.guesses.includes(item.hash)) return;
    const next = { ...round, guesses: [...round.guesses, item.hash] };
    setFresh(next.guesses.length - 1);
    setRound(next);
    save(KEY.round(mode, noHunters), next);
    const done = item.hash === answer.hash || next.guesses.length >= MAX_GUESSES;
    if (done) recordResult(mode, noHunters, item.hash === answer.hash, next.guesses.length);
  };


  const label = `${mode === 'daily' ? `Exodle #${day}` : 'Exodle Endless'}${noHunters ? ' · No Hunters' : ''}`;
  const share = rows.length ? shareText({ label, rows, won }) : '';
  const suggestions = useMemo(() => poolItems(round?.pool ?? 'all'), [poolItems, round?.pool]);

  return (
    <div className="max-w-4xl mx-auto px-3 sm:px-6 py-6 sm:py-10">
      {/* Title row */}
      <div className="flex items-center justify-between gap-3">
        <div>
          <h1 className="text-3xl sm:text-4xl font-black tracking-tight text-white leading-none">
            Exo<span className="text-amber-400">dle</span>
          </h1>
          <p className="mt-1.5 text-xs text-ink-4">
            Guess the exotic in {MAX_GUESSES} tries.{' '}
            {mode === 'daily' && day > 0 && <>Daily #{day} · next in <span className="tabular-nums text-ink-3">{formatCountdown(msUntilNextDay())}</span></>}
          </p>
        </div>
        <div className="flex gap-2 shrink-0">
          <button onClick={() => setModal('help')} className="whitespace-nowrap text-sm font-semibold px-3 py-1.5 rounded-lg bg-white/5 hover:bg-white/10 text-ink-2 border border-white/10 transition-colors">How to play</button>
          <button onClick={() => setModal('stats')} className="text-sm font-semibold px-3 py-1.5 rounded-lg bg-white/5 hover:bg-white/10 text-ink-2 border border-white/10 transition-colors">Stats</button>
        </div>
      </div>

      {/* Mode + pool */}
      <div className="mt-5 flex flex-wrap items-center gap-3">
        <div role="tablist" aria-label="Mode" className="inline-flex p-1 rounded-lg bg-white/5 border border-white/10">
          {(['daily', 'endless'] as Mode[]).map((m) => (
            <button key={m} role="tab" aria-selected={mode === m} onClick={() => setMode(m)}
              className={`relative px-4 py-1.5 text-sm font-semibold rounded-md transition-colors ${mode === m ? 'text-white' : 'text-ink-4 hover:text-ink-2'}`}>
              {mode === m && <motion.span layoutId="exodle-mode-pill" className="absolute inset-0 rounded-md bg-white/10" transition={{ type: 'spring', stiffness: 500, damping: 40 }} />}
              <span className="relative">{m === 'daily' ? 'Daily' : 'Endless'}</span>
            </button>
          ))}
        </div>
        <button role="switch" aria-checked={noHunters} onClick={toggleNoHunters}
          title="Leave every Hunter exotic out: it can't be the answer and can't be guessed. Has its own daily puzzle and stats."
          className={`inline-flex items-center gap-2 px-3 py-2 rounded-lg border text-xs font-semibold transition-colors ${noHunters ? 'bg-red-500/15 border-red-400/40 text-red-300' : 'bg-white/5 border-white/10 text-ink-4 hover:text-ink-2'}`}>
          <span className={`relative w-7 h-4 rounded-full transition-colors ${noHunters ? 'bg-red-400/70' : 'bg-white/15'}`}>
            <motion.span className="absolute top-0.5 left-0.5 w-3 h-3 rounded-full bg-white shadow" animate={{ x: noHunters ? 12 : 0 }} transition={{ type: 'spring', stiffness: 500, damping: 35 }} />
          </span>
          No Hunters
        </button>
        <AnimatePresence initial={false}>
          {mode === 'endless' && (
            <motion.div key="pool" initial={{ opacity: 0, x: -8 }} animate={{ opacity: 1, x: 0 }} exit={{ opacity: 0, x: -8 }} transition={{ duration: 0.2 }}
              className="flex items-center gap-2">
              <div role="radiogroup" aria-label="Exotic pool" className="inline-flex p-1 rounded-lg bg-white/5 border border-white/10">
                {(['all', 'weapon', 'armor'] as Pool[]).map((p) => (
                  <button key={p} role="radio" aria-checked={pool === p} onClick={() => { setPool(p); newEndless(p); }}
                    className={`relative px-3 py-1.5 text-xs font-semibold rounded-md transition-colors ${pool === p ? 'text-white' : 'text-ink-4 hover:text-ink-2'}`}>
                    {pool === p && <motion.span layoutId="exodle-pool-pill" className="absolute inset-0 rounded-md bg-white/10" transition={{ type: 'spring', stiffness: 500, damping: 40 }} />}
                    <span className="relative">{p === 'all' ? 'All' : p === 'weapon' ? 'Weapons' : 'Armor'}</span>
                  </button>
                ))}
              </div>
              <button onClick={() => newEndless(pool)} className="text-xs font-semibold px-3 py-2 rounded-lg bg-amber-400/10 hover:bg-amber-400/20 text-amber-300 border border-amber-400/30 transition-colors">
                {over ? 'Next exotic' : 'Skip'}
              </button>
            </motion.div>
          )}
        </AnimatePresence>
      </div>

      {error && (
        <div className="mt-8 rounded-xl border border-red-500/30 bg-red-500/10 p-4 text-sm text-red-200">
          Couldn&apos;t load the exotic list. <button onClick={fetchItems} className="underline underline-offset-2">Try again</button>
        </div>
      )}
      {!items && !error && <p className="mt-10 text-center text-sm text-ink-4 animate-pulse">Loading exotics…</p>}

      {items && round && answer && (
        <div key={`${mode}-${round.answer}`} className="tab-in">
          {/* Board */}
          <div className="mt-6">
            <div>
              <div className={`${GRID} mb-1.5 text-2xs font-bold uppercase sm:tracking-wider text-ink-4`}>
                <div className="px-2 hidden sm:block">Exotic</div><div className="sm:hidden" />
                {COLUMNS.map((c) => <div key={c.key} className="text-center" title={c.help}><span className="sm:hidden">{c.short ?? c.label}</span><span className="hidden sm:inline">{c.label}</span></div>)}
              </div>
              <div className="space-y-1.5">
                {Array.from({ length: MAX_GUESSES }, (_, i) => {
                  const g = guesses[i];
                  return g ? (
                    <GuessRow key={g.hash} item={g} cells={rows[i]} animate={i === fresh} seasons={seasons} />
                  ) : (
                    <div key={`empty-${i}`} className={GRID} aria-hidden="true">
                      <div className="h-14 rounded-lg border border-dashed border-white/10" />
                      {COLUMNS.map((c) => <div key={c.key} className="h-14 rounded-lg border border-dashed border-white/[0.07]" />)}
                    </div>
                  );
                })}
              </div>
            </div>
          </div>

          {/* Guess input, under the board */}
          {!over && (
            <div className="mt-4">
              <GuessInput items={suggestions} guessed={round.guesses} onGuess={submit} remaining={MAX_GUESSES - guesses.length} />
            </div>
          )}

          {/* The one hint: flavor text, shown by itself on the last attempt */}
          <FlavorHint answer={answer} guesses={guesses.length} over={over} />

          {/* Result */}
          <AnimatePresence>
            {over && (
              <motion.div key="result" initial={{ opacity: 0, y: 12 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: fresh >= 0 ? 0.9 : 0, duration: 0.35, ease: [0.16, 1, 0.3, 1] }}
                className={`mt-6 rounded-2xl border p-5 ${won ? 'border-emerald-400/30 bg-emerald-500/[0.07]' : 'border-white/10 bg-white/[0.03]'}`}>
                <ResultCard answer={answer} seasonName={seasons.get(answer.season)?.name} won={won} tries={guesses.length} mode={mode} share={share}
                  onNext={() => newEndless(pool)} onStats={() => setModal('stats')} />
              </motion.div>
            )}
          </AnimatePresence>
        </div>
      )}

      <AnimatePresence>
        {modal && (
          <Modal key={modal} title={modal === 'help' ? 'How to play' : `${mode === 'daily' ? 'Daily' : 'Endless'} stats${noHunters ? ' · No Hunters' : ''}`} onClose={() => setModal(null)}>
            {modal === 'help' ? <HowToPlay /> : <StatsView mode={mode} noHunters={noHunters} />}
          </Modal>
        )}
      </AnimatePresence>
    </div>
  );
}

// ── Rows ─────────────────────────────────────────────────────────────────────

function GuessRow({ item, cells, animate, seasons }: { item: ExodleItem; cells: Cell[]; animate: boolean; seasons: SeasonMap }) {
  return (
    <div className={GRID} role="row" aria-label={`${item.name}: ${cells.map((c) => `${c.key} ${c.value} ${c.verdict === 'exact' ? 'correct' : c.verdict === 'close' ? 'close' : 'wrong'}${c.direction ? `, answer is ${c.direction === 'up' ? 'newer' : 'older'}` : ''}`).join('; ')}`}>
      <Tooltip content={item.name}>
        <motion.div initial={animate ? { opacity: 0, x: -10 } : false} animate={{ opacity: 1, x: 0 }} transition={{ duration: 0.25 }}
          className="h-14 flex items-center justify-center sm:justify-start gap-2 px-1 sm:px-1.5 rounded-lg border border-white/10 bg-white/[0.03] min-w-0">
          <Icon item={item} />
          <span className="sr-only sm:not-sr-only text-sm font-semibold text-ink leading-tight line-clamp-2">{item.name}</span>
        </motion.div>
      </Tooltip>
      {cells.map((c, i) => (
        <Tooltip key={c.key} content={cellTooltip(c, seasons)}>
          <motion.div style={{ transformPerspective: 600 }} tabIndex={0}
            initial={animate ? { rotateX: -90, opacity: 0 } : false} animate={{ rotateX: 0, opacity: 1 }}
            transition={{ delay: animate ? 0.1 + i * 0.12 : 0, duration: 0.35, ease: [0.16, 1, 0.3, 1] }}
            className={`h-14 rounded-lg border flex flex-col items-center justify-center px-0.5 sm:px-1 text-center cursor-default focus:outline-none focus-visible:ring-2 focus-visible:ring-amber-400/60 ${VERDICT_CLASS[c.verdict]}`}>
            <TileFace cell={c} seasons={seasons} />
          </motion.div>
        </Tooltip>
      ))}
    </div>
  );
}

function TileFace({ cell: c, seasons }: { cell: Cell; seasons: SeasonMap }) {
  if (c.key === 'season') {
    const icon = seasons.get(Number(c.value.slice(1)))?.icon;
    const arrow = c.direction && <span aria-hidden="true" className="leading-none">{c.direction === 'up' ? '▲' : '▼'}</span>;
    if (!icon) {
      return (
        <>
          <span className="text-xs sm:text-sm font-bold leading-tight">{c.value}</span>
          {arrow && <span className="mt-0.5">{arrow}</span>}
        </>
      );
    }
    // The icon names the season; the number with its arrow keeps "newer / older" easy to reason about.
    return (
      <>
        <AttrIcon src={icon} className="w-5 h-5 sm:w-6 sm:h-6" />
        <span className="flex items-center gap-0.5 mt-1 text-2xs font-bold leading-none">
          {c.value}
          {arrow}
        </span>
      </>
    );
  }
  if (c.key === 'class' && c.value === 'Any') {
    return (
      <span className="flex items-center gap-0.5">
        {['hunter', 'titan', 'warlock'].map((k) => <AttrIcon key={k} src={iconFile(k)!} className="w-3 h-3 sm:w-4 sm:h-4" />)}
      </span>
    );
  }
  const src = iconFile(c.value);
  if (!src) return <span className="text-base font-bold leading-none opacity-70">—</span>;
  const tint = c.key === 'element' && c.verdict === 'miss' ? ELEMENT_TEXT[c.value] ?? '' : '';
  return <AttrIcon src={src} className={`${WIDE_KEYS.has(c.key) ? 'w-9 h-5 sm:w-11 sm:h-6' : 'w-6 h-6 sm:w-7 sm:h-7'} ${tint}`} />;
}

// ── Input ────────────────────────────────────────────────────────────────────

function GuessInput({ items, guessed, onGuess, remaining }: { items: ExodleItem[]; guessed: string[]; onGuess: (i: ExodleItem) => void; remaining: number }) {
  const [q, setQ] = useState('');
  const [active, setActive] = useState(0);
  const [open, setOpen] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLUListElement | null>(null);
  /** Where the list was scrolled to, so closing it (clicking away) and reopening it lands back in the same place. */
  const scrollTop = useRef(0);

  const matches = useMemo(() => {
    const k = searchKey(q);
    const left = items.filter((i) => !guessed.includes(i.hash));
    if (!k) return left; // nothing typed: the whole list, A–Z, to scroll through
    const starts = left.filter((i) => searchKey(i.name).startsWith(k));
    const contains = left.filter((i) => !searchKey(i.name).startsWith(k) && searchKey(i.name).includes(k));
    return [...starts, ...contains];
  }, [q, items, guessed]);

  // New search text means a new list: start from the top.
  useEffect(() => { setActive(0); scrollTop.current = 0; }, [q]);

  // Keyboard moves keep the highlighted row in view; mouse hover only highlights with CSS, so it never
  // re-renders the list or yanks the scroll position while the wheel is moving.
  const moveTo = (i: number) => {
    setActive(i);
    (listRef.current?.children[i] as HTMLElement | undefined)?.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
  };
  const restoreScroll = useCallback((el: HTMLUListElement | null) => {
    listRef.current = el;
    if (el) el.scrollTop = scrollTop.current;
  }, []);

  const onGuessRef = useRef(onGuess);
  useEffect(() => { onGuessRef.current = onGuess; }, [onGuess]);
  // Stable, so the memoised rows don't all re-render whenever the game state changes.
  const pick = useCallback((i: ExodleItem) => { onGuessRef.current(i); setQ(''); setOpen(false); inputRef.current?.focus(); }, []);
  const showList = open && matches.length > 0;

  return (
    <div className="relative">
      <label htmlFor="exodle-input" className="sr-only">Guess an exotic weapon or armor piece</label>
      <input
        id="exodle-input" ref={inputRef} value={q} autoComplete="off" spellCheck={false}
        role="combobox" aria-expanded={showList} aria-controls="exodle-list" aria-autocomplete="list"
        aria-activedescendant={open && matches[active] ? `exodle-opt-${matches[active].hash}` : undefined}
        placeholder={`Type or browse exotics… (${remaining} ${remaining === 1 ? 'guess' : 'guesses'} left)`}
        onChange={(e) => { setQ(e.target.value); setOpen(true); }}
        onClick={() => setOpen(true)}
        onBlur={() => setTimeout(() => setOpen(false), 120)}
        onKeyDown={(e) => {
          if (e.key === 'ArrowDown') { e.preventDefault(); if (!open) setOpen(true); else moveTo(Math.min(active + 1, matches.length - 1)); }
          else if (e.key === 'ArrowUp') { e.preventDefault(); moveTo(Math.max(active - 1, 0)); }
          else if (e.key === 'Enter' && matches[active]) { e.preventDefault(); pick(matches[active]); }
          else if (e.key === 'Escape') setOpen(false);
        }}
        className="w-full pl-4 pr-12 py-3 rounded-xl bg-white/5 border border-white/10 focus:border-amber-400/60 focus:outline-none focus:ring-2 focus:ring-amber-400/20 text-ink placeholder:text-ink-4 transition-colors"
      />
      <button type="button" tabIndex={-1} aria-label={showList ? 'Hide the exotic list' : 'Show every exotic'}
        onMouseDown={(e) => e.preventDefault()}
        onClick={() => { setOpen((o) => !o); inputRef.current?.focus(); }}
        className="absolute right-1.5 top-1.5 w-9 h-9 rounded-lg flex items-center justify-center text-ink-4 hover:text-ink-2 hover:bg-white/10 transition-colors">
        <motion.svg width="14" height="14" viewBox="0 0 14 14" aria-hidden="true" animate={{ rotate: showList ? 0 : 180 }} transition={{ duration: 0.2 }}>
          <path d="M3 5l4 4 4-4" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />
        </motion.svg>
      </button>
      <AnimatePresence>
        {showList && (
          // Solid background (no backdrop blur): a blur behind a scrolling list repaints on every frame.
          <motion.ul id="exodle-list" ref={restoreScroll} role="listbox" onScroll={(e) => { scrollTop.current = e.currentTarget.scrollTop; }}
            initial={{ opacity: 0, y: 4 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: 4 }} transition={{ duration: 0.15 }}
            className="absolute z-30 bottom-full mb-1.5 w-full max-h-[min(24rem,60vh)] overflow-y-auto overscroll-contain rounded-xl border border-white/10 bg-zinc-950 shadow-2xl p-1">
            {matches.map((m, i) => <OptionRow key={m.hash} item={m} active={i === active} onPick={pick} />)}
          </motion.ul>
        )}
      </AnimatePresence>
    </div>
  );
}

/** One row of the exotic list. Memoised, so moving the highlight re-renders two rows, not all of them. */
const OptionRow = React.memo(function OptionRow({ item: m, active, onPick }: { item: ExodleItem; active: boolean; onPick: (i: ExodleItem) => void }) {
  return (
    <li id={`exodle-opt-${m.hash}`} role="option" aria-selected={active}
      onMouseDown={(e) => { e.preventDefault(); onPick(m); }}
      style={{ contentVisibility: 'auto', containIntrinsicSize: 'auto 48px' }}
      className={`flex items-center gap-3 px-2.5 py-2 rounded-lg cursor-pointer hover:bg-white/10 ${active ? 'bg-white/10' : ''}`}>
      <Icon item={m} size="w-8 h-8" />
      <span className="text-sm font-semibold text-ink">{m.name}</span>
      <span className="ml-auto text-xs text-ink-4">{m.kind === 'weapon' ? m.type : `${m.class} ${m.slot}`}</span>
    </li>
  );
});

// ── Hints ────────────────────────────────────────────────────────────────────

function FlavorHint({ answer, guesses, over }: { answer: ExodleItem; guesses: number; over: boolean }) {
  const lastTry = guesses >= MAX_GUESSES - 1;
  if (over) return null; // the result card shows the full flavor text
  return (
    <div className="mt-3 rounded-xl border border-white/10 bg-white/[0.02] px-3 py-2 min-h-[44px] flex items-center">
      <AnimatePresence mode="wait" initial={false}>
        {lastTry ? (
          <motion.p key="shown" initial={{ opacity: 0, y: 4 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.3 }}
            className="text-xs text-ink-2 leading-relaxed">
            <span className="font-bold text-amber-300/90">Last try. Flavor text: </span>&ldquo;{maskedFlavor(answer)}&rdquo;
          </motion.p>
        ) : (
          <motion.p key="waiting" exit={{ opacity: 0 }} className="text-xs font-semibold text-ink-4">
            Hint: the flavor text appears on your last attempt.
          </motion.p>
        )}
      </AnimatePresence>
    </div>
  );
}

// ── Result ───────────────────────────────────────────────────────────────────

function ResultCard({ answer, seasonName, won, tries, mode, share, onNext, onStats }: {
  answer: ExodleItem; seasonName?: string; won: boolean; tries: number; mode: Mode; share: string; onNext: () => void; onStats: () => void;
}) {
  const [copied, setCopied] = useState(false);
  const [, tick] = useState(0);
  useEffect(() => { if (mode !== 'daily') return; const id = setInterval(() => tick((n) => n + 1), 1000); return () => clearInterval(id); }, [mode]);
  return (
    <div className="flex flex-col sm:flex-row gap-5">
      <Icon item={answer} size="w-20 h-20" />
      <div className="flex-1 min-w-0">
        <p className={`text-xs font-bold uppercase tracking-wider ${won ? 'text-emerald-300' : 'text-ink-4'}`}>
          {won ? `Got it in ${tries}!` : 'Out of guesses — it was'}
        </p>
        <h2 className="text-2xl font-black text-white mt-0.5">{answer.name}</h2>
        <p className="text-sm text-ink-3 mt-0.5">
          {answer.kind === 'weapon' ? `${answer.element} ${answer.type} · ${answer.slot} · ${answer.ammo} ammo` : `${answer.class} ${answer.slot}`} · Season {answer.season}{seasonName && seasonName !== `Season ${answer.season}` ? ` (${seasonName})` : ''}
        </p>
        {answer.flavor && <p className="text-xs italic text-ink-4 mt-2 leading-relaxed">&ldquo;{answer.flavor}&rdquo;</p>}
        {answer.source && <p className="text-xs text-ink-4 mt-1">{cleanSource(answer.source)}</p>}
        <div className="mt-4 flex flex-wrap items-center gap-2">
          <button onClick={async () => { if (await copyText(share)) { setCopied(true); setTimeout(() => setCopied(false), 1800); } }}
            className="text-sm font-semibold px-4 py-2 rounded-lg bg-amber-400 hover:bg-amber-300 text-zinc-950 transition-colors">
            {copied ? 'Copied!' : 'Share result'}
          </button>
          {mode === 'endless'
            ? <button onClick={onNext} className="text-sm font-semibold px-4 py-2 rounded-lg bg-white/5 hover:bg-white/10 text-ink-2 border border-white/10 transition-colors">Next exotic</button>
            : <span className="text-xs text-ink-4">Next daily in <span className="tabular-nums text-ink-3">{formatCountdown(msUntilNextDay())}</span> · try Endless meanwhile</span>}
          <button onClick={onStats} className="text-sm font-semibold px-4 py-2 rounded-lg bg-white/5 hover:bg-white/10 text-ink-2 border border-white/10 transition-colors">Stats</button>
        </div>
      </div>
    </div>
  );
}

// ── Modals ───────────────────────────────────────────────────────────────────

function Modal({ title, onClose, children }: { title: string; onClose: () => void; children: React.ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const prev = document.activeElement as HTMLElement | null;
    ref.current?.focus();
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
    window.addEventListener('keydown', onKey);
    return () => { window.removeEventListener('keydown', onKey); prev?.focus?.(); };
  }, [onClose]);
  return (
    <motion.div className="fixed inset-0 z-50 flex items-center justify-center p-4" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} transition={{ duration: 0.18 }}>
      <div className="absolute inset-0 bg-black/70 backdrop-blur-sm" onClick={onClose} />
      <motion.div ref={ref} tabIndex={-1} role="dialog" aria-modal="true" aria-label={title}
        initial={{ opacity: 0, y: 16, scale: 0.98 }} animate={{ opacity: 1, y: 0, scale: 1 }} exit={{ opacity: 0, y: 8, scale: 0.98 }} transition={{ duration: 0.22, ease: [0.16, 1, 0.3, 1] }}
        className="relative w-full max-w-lg max-h-[85vh] overflow-y-auto rounded-2xl border border-white/10 bg-zinc-950 p-6 shadow-2xl focus:outline-none">
        <div className="flex items-center justify-between mb-4">
          <h2 className="text-lg font-bold text-white">{title}</h2>
          <button onClick={onClose} aria-label="Close" className="w-8 h-8 rounded-lg hover:bg-white/10 text-ink-3 transition-colors">✕</button>
        </div>
        {children}
      </motion.div>
    </motion.div>
  );
}

function HowToPlay() {
  const swatch = (v: Verdict) => <span className={`inline-block w-4 h-4 rounded border align-[-3px] mr-1.5 ${VERDICT_CLASS[v]}`} />;
  return (
    <div className="space-y-3 text-sm text-ink-2 leading-relaxed">
      <p>Guess the exotic weapon or armor piece in {MAX_GUESSES} tries. Each guess shows how it compares to the answer, as icons: hover over (or tap) a tile to see what it says.</p>
      <ul className="space-y-1">
        <li>{swatch('exact')}Same value</li>
        <li>{swatch('close')}Close, but not the same</li>
        <li>{swatch('miss')}Nothing in common</li>
        <li><span className="inline-block w-4 text-center mr-1.5">▲▼</span>The answer is newer / older</li>
      </ul>
      <ul className="space-y-1.5 text-xs text-ink-3">
        {COLUMNS.map((c) => <li key={c.key}><span className="font-bold text-ink-2">{c.label}: </span>{c.help}</li>)}
      </ul>
      <p className="text-xs text-ink-3">
        Weapon families: rifles (auto, pulse, scout, trace, machine gun), sidearms (hand cannon, sidearm, SMG), launchers (grenade, rocket),
        melee (sword, glaive), precision (sniper, linear fusion, bow), close range (shotgun, fusion).
      </p>
      <p className="text-xs text-ink-3">
        On your last attempt you get one hint: the exotic&apos;s flavor text, with its name blanked out.
      </p>
      <p className="text-xs text-ink-3">
        <span className="font-bold text-ink-2">Daily</span> is the same exotic for everyone, changing at Destiny&apos;s reset (17:00 UTC).{' '}
        <span className="font-bold text-ink-2">Endless</span> gives you a new random exotic whenever you like, from all exotics, weapons only or armor only.
      </p>
      <p className="text-xs text-ink-3">
        <span className="font-bold text-ink-2">No Hunters</span> leaves every Hunter exotic out, so it can&apos;t be the answer and won&apos;t show up when you search.
        It&apos;s a separate daily puzzle with its own stats, and shared results say so.
      </p>
    </div>
  );
}

function StatsView({ mode, noHunters }: { mode: Mode; noHunters: boolean }) {
  const s = { ...EMPTY_STATS, ...load<Stats>(KEY.stats(mode, noHunters)) };
  s.dist = fitDist(s.dist);
  const max = Math.max(1, ...s.dist);
  const tiles = [
    ['Played', s.played], ['Win %', s.played ? Math.round((s.wins / s.played) * 100) : 0], ['Streak', s.streak], ['Best', s.maxStreak],
  ] as const;
  return (
    <div>
      <div className="grid grid-cols-4 gap-2">
        {tiles.map(([l, v]) => (
          <div key={l} className="rounded-xl bg-white/[0.04] border border-white/10 py-3 text-center">
            <div className="text-2xl font-black text-white tabular-nums">{v}</div>
            <div className="text-2xs text-ink-4 uppercase tracking-wider">{l}</div>
          </div>
        ))}
      </div>
      <h3 className="mt-5 mb-2 text-xs font-bold uppercase tracking-wider text-ink-4">Guess distribution</h3>
      <div className="space-y-1">
        {s.dist.map((n, i) => (
          <div key={i} className="flex items-center gap-2 text-xs">
            <span className="w-3 text-ink-4 tabular-nums">{i + 1}</span>
            <motion.div initial={{ width: 0 }} animate={{ width: `${Math.max(6, (n / max) * 100)}%` }} transition={{ duration: 0.5, delay: i * 0.04, ease: [0.16, 1, 0.3, 1] }}
              className={`h-5 rounded flex items-center justify-end px-1.5 font-bold tabular-nums ${n ? 'bg-amber-400 text-zinc-950' : 'bg-white/10 text-ink-4'}`}>{n}</motion.div>
          </div>
        ))}
      </div>
    </div>
  );
}
