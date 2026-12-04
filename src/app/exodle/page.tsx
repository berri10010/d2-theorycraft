import type { Metadata } from 'next';
import Link from 'next/link';
import { ExodleGame } from '../../components/exodle/ExodleGame';
import { SiteFooter } from '../../components/layout/SiteFooter';

export const metadata: Metadata = {
  title: 'Exodle — guess the Destiny 2 exotic · D2 Theorycraft',
  description: 'A daily Destiny 2 guessing game: name the exotic weapon or armor in 5 tries, with hints, stats and an endless mode.',
};

export default function ExodlePage() {
  return (
    <div className="min-h-screen min-h-dvh safe-pad bg-black text-ink font-sans flex flex-col overflow-x-hidden">
      <div
        aria-hidden="true"
        className="pointer-events-none fixed inset-0 z-0"
        style={{ background: 'radial-gradient(ellipse 80% 50% at 50% -10%, rgba(245,158,11,0.10) 0%, transparent 70%)' }}
      />
      <nav className="relative z-10 flex items-center justify-between px-6 py-4 border-b border-white/5">
        <Link href="/" className="font-bold text-base tracking-tight text-white hover:text-amber-400 transition-colors">
          D2 Theorycraft
        </Link>
        <Link
          href="/editor"
          className="text-sm font-semibold px-4 py-2 rounded-lg bg-white/5 hover:bg-white/10 text-ink-2 border border-white/10 transition-colors"
        >
          Open Editor
        </Link>
      </nav>
      <main id="main-content" className="relative z-10 flex-1">
        <ExodleGame />
      </main>
      <SiteFooter />
    </div>
  );
}
