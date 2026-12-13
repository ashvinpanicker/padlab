'use client';
import { useEffect, useState } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import { useStudio } from '@/lib/useStudio';
import { audioCtx, stopAll } from '@/lib/audio';
import type { Target } from '@/lib/types';
import PadGrid from '@/components/PadGrid';
import Library from '@/components/Library';
import Scenes from '@/components/Scenes';
import Sequencer from '@/components/Sequencer';
import Board from '@/components/Board';
import Projects from '@/components/Projects';
import Output from '@/components/Output';

const TABS = {
  beat: [
    { id: 'pads', label: 'Pads', icon: '▦' },
    { id: 'beat', label: 'Beat', icon: '⋮⋮' },
    { id: 'samples', label: 'Sounds', icon: '✂' },
    { id: 'scenes', label: 'Scenes', icon: '◉' },
  ],
  board: [
    { id: 'board', label: 'Board', icon: '▤' },
    { id: 'samples', label: 'Sounds', icon: '✂' },
  ],
} as const;
type Tab = 'pads' | 'beat' | 'samples' | 'scenes' | 'board';

export default function Home() {
  const s = useStudio();
  const kind = s.project?.kind ?? 'beat';
  const tabs = TABS[kind];
  const [tab, setTab] = useState<Tab>('pads');
  const [target, setTarget] = useState<Target | undefined>();
  const playing = s.scenes.find((x) => x.id === s.playingId);

  // switching project: land on its main tab
  useEffect(() => { setTab(kind === 'board' ? 'board' : 'pads'); setTarget(undefined); }, [s.project?.id]);

  useEffect(() => { if (!s.notice) return; const t = setTimeout(() => s.setNotice(''), 7000); return () => clearTimeout(t); }, [s.notice]);
  const stopEverything = () => { stopAll(); s.stopScene(); s.stopSeq(); window.dispatchEvent(new Event('padlab:stopall')); };

  return (
    // first touch anywhere unlocks audio on iOS/Android and re-applies a saved output route
    <main className="min-h-dvh flex flex-col" onPointerDownCapture={() => { audioCtx(); s.ensureRouting(); }}>
      <header className="sticky top-0 z-30 bg-zinc-950/80 backdrop-blur border-b border-white/5 pt-[env(safe-area-inset-top)]">
        <div className={`mx-auto ${kind === 'board' ? 'max-w-3xl' : 'max-w-xl'} px-4 h-14 flex items-center gap-2`}>
          <span className="font-black tracking-tight text-lg shrink-0">
            <span className="sm:hidden">P<span className="text-rose-500">L</span></span>
            <span className="hidden sm:inline">PAD<span className="text-rose-500">LAB</span></span>
          </span>
          <div className="min-w-0 flex-1 flex">{s.ready && <Projects s={s} />}</div>
          <AnimatePresence>
            {playing && (
              <motion.button initial={{ opacity: 0, x: 10 }} animate={{ opacity: 1, x: 0 }} exit={{ opacity: 0 }}
                onClick={s.stopScene} className="h-9 px-3 rounded-full bg-white text-black text-xs font-medium truncate max-w-32">
                ■ {playing.name}
              </motion.button>
            )}
          </AnimatePresence>
          {s.ready && <Output s={s} />}
          <button onClick={stopEverything} className="h-9 px-3 rounded-full bg-zinc-800 text-xs text-zinc-300 shrink-0">Stop</button>
        </div>
      </header>

      <div className={`flex-1 mx-auto w-full ${kind === 'board' && tab === 'board' ? 'max-w-3xl' : 'max-w-xl'} px-4 pt-4 pb-28`}>
        {(() => {
          const bad = s.sources.filter((x) => s.status[x.id]?.state === 'error');
          return bad.length ? (
            <button onClick={() => setTab('samples')} className="w-full mb-4 rounded-2xl bg-rose-500/15 border border-rose-500/30 p-3 text-left text-sm">
              <span className="font-medium text-rose-300">Couldn’t load {bad.map((x) => `“${x.name}”`).join(', ')}.</span>{' '}
              <span className="text-zinc-400">Delete and import again from Sounds.</span>
            </button>
          ) : null;
        })()}
        {!s.ready ? (
          <p className="text-zinc-500 text-sm">Loading…</p>
        ) : (
          <AnimatePresence mode="wait">
            <motion.div key={`${s.project?.id}-${tab}`} initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -8 }} transition={{ duration: 0.15 }}>
              {tab === 'pads' && (
                <>
                  {!s.pads.some(Boolean) && (
                    <div className="mb-4 rounded-2xl bg-gradient-to-br from-rose-500/20 to-violet-500/20 border border-white/10 p-4">
                      <p className="font-semibold">Start here</p>
                      <p className="text-sm text-zinc-400 mb-3">Load the built-in drums, or record, upload or chop a song or video.</p>
                      <div className="flex gap-2">
                        <button onClick={() => s.loadKit()} className="h-10 px-4 rounded-full bg-white text-black text-sm font-semibold">Load drum kit</button>
                        <button onClick={() => setTab('samples')} className="h-10 px-4 rounded-full bg-zinc-800 text-sm">Add sounds →</button>
                      </div>
                    </div>
                  )}
                  <PadGrid s={s} />
                </>
              )}
              {tab === 'board' && <Board s={s} onNewSound={(group) => { setTarget({ group }); setTab('samples'); }} />}
              {tab === 'beat' && <Sequencer s={s} />}
              {tab === 'samples' && <Library s={s} target={target} />}
              {tab === 'scenes' && <Scenes s={s} />}
            </motion.div>
          </AnimatePresence>
        )}
      </div>

      <AnimatePresence>
        {s.notice && (
          <motion.button initial={{ opacity: 0, y: 12 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: 12 }} onClick={() => s.setNotice('')}
            className="fixed z-50 bottom-20 inset-x-4 mx-auto max-w-md rounded-2xl bg-white text-black text-sm px-4 py-3 shadow-xl text-left">
            {s.notice}
          </motion.button>
        )}
      </AnimatePresence>

      <nav className="fixed bottom-0 inset-x-0 z-40 bg-zinc-950/90 backdrop-blur border-t border-white/5 pb-[env(safe-area-inset-bottom)]">
        <div className="mx-auto max-w-xl grid" style={{ gridTemplateColumns: `repeat(${tabs.length}, minmax(0, 1fr))` }}>
          {tabs.map((t) => (
            <button key={t.id} onClick={() => { setTab(t.id); if (t.id !== 'samples') setTarget(undefined); }}
              className="relative h-16 flex flex-col items-center justify-center gap-0.5 text-xs">
              {tab === t.id && <motion.span layoutId="tab" className="absolute top-0 h-0.5 w-10 bg-rose-500 rounded-full" />}
              <span className={`text-lg ${tab === t.id ? 'text-white' : 'text-zinc-500'}`}>{t.icon}</span>
              <span className={tab === t.id ? 'text-white' : 'text-zinc-500'}>
                {t.label}
                {t.id === 'scenes' && s.scenes.length > 0 && <span className="ml-1 text-rose-400">{s.scenes.length}</span>}
              </span>
            </button>
          ))}
        </div>
      </nav>
    </main>
  );
}
