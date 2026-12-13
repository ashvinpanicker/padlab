'use client';
import { motion } from 'framer-motion';
import type { ReactNode } from 'react';

/** Shared controls so every panel looks and spaces the same. */

export function Group({ title, hint, children }: { title: string; hint?: string; children: ReactNode }) {
  return (
    <section className="flex flex-col gap-3">
      <div className="flex items-baseline justify-between">
        <h3 className="text-[13px] font-medium text-zinc-300">{title}</h3>
        {hint && <span className="text-xs text-zinc-500">{hint}</span>}
      </div>
      <div className="flex flex-col gap-3 rounded-2xl bg-zinc-800/40 border border-white/5 p-4">{children}</div>
    </section>
  );
}

export function Slider({ label, value, min, max, step, fmt, onChange, onReset }: {
  label: string; value: number; min: number; max: number; step: number;
  fmt: (v: number) => string; onChange: (v: number) => void; onReset?: () => void;
}) {
  return (
    <label className="grid grid-cols-[4.5rem_1fr_3.75rem] items-center gap-3 text-sm">
      <span className="text-zinc-400">{label}</span>
      <input type="range" min={min} max={max} step={step} value={value} onChange={(e) => onChange(+e.target.value)}
        onDoubleClick={onReset} className="w-full accent-white h-8" />
      <span className="text-right tabular-nums text-xs text-zinc-300">{fmt(value)}</span>
    </label>
  );
}

export function Toggle({ label, hint, on, onChange }: { label: string; hint?: string; on: boolean; onChange: (v: boolean) => void }) {
  return (
    <button type="button" onClick={() => onChange(!on)} className="flex items-center justify-between gap-4 text-left min-h-10">
      <span>
        <span className="block text-sm text-zinc-300">{label}</span>
        {hint && <span className="block text-xs text-zinc-500">{hint}</span>}
      </span>
      <span className={`shrink-0 w-11 h-6 rounded-full p-0.5 transition-colors ${on ? 'bg-rose-500' : 'bg-zinc-700'}`}>
        <motion.span layout className={`block size-5 rounded-full bg-white ${on ? 'ml-auto' : ''}`} />
      </span>
    </button>
  );
}

export function Segmented<T extends string>({ value, options, onChange }: { value: T; options: { id: T; label: string }[]; onChange: (v: T) => void }) {
  return (
    <div className="grid gap-1 p-1 rounded-xl bg-zinc-900" style={{ gridTemplateColumns: `repeat(${options.length}, minmax(0, 1fr))` }}>
      {options.map((o) => (
        <button key={o.id} type="button" onClick={() => onChange(o.id)} className="relative h-9 rounded-lg text-xs">
          {value === o.id && <motion.span layoutId={`seg-${options.map((x) => x.id).join()}`} className="absolute inset-0 rounded-lg bg-white" transition={{ type: 'spring', damping: 30, stiffness: 400 }} />}
          <span className={`relative ${value === o.id ? 'text-black font-medium' : 'text-zinc-400'}`}>{o.label}</span>
        </button>
      ))}
    </div>
  );
}

export function Chip({ on, onClick, children }: { on?: boolean; onClick: () => void; children: ReactNode }) {
  return (
    <button type="button" onClick={onClick}
      className={`shrink-0 h-9 px-3.5 rounded-full text-xs transition-colors ${on ? 'bg-white text-black' : 'bg-zinc-800 text-zinc-300'}`}>
      {children}
    </button>
  );
}

export function Stepper({ value, fmt, onChange, steps }: { value: number; fmt: (v: number) => string; onChange: (v: number) => void; steps: number[] }) {
  const small = steps.filter((x) => x > 0);
  return (
    <div className="flex items-center gap-1.5">
      {[...small].reverse().map((d) => (
        <button key={-d} type="button" onClick={() => onChange(value - d)} className="h-10 min-w-11 px-2 rounded-xl bg-zinc-800 text-sm text-zinc-300">−{d}</button>
      ))}
      <span className="flex-1 text-center tabular-nums text-lg font-semibold">{fmt(value)}</span>
      {small.map((d) => (
        <button key={d} type="button" onClick={() => onChange(value + d)} className="h-10 min-w-11 px-2 rounded-xl bg-zinc-800 text-sm text-zinc-300">+{d}</button>
      ))}
    </div>
  );
}

/** Minimal line icons (24px grid). */
const PATHS: Record<string, string> = {
  upload: 'M12 16V4m0 0-4 4m4-4 4 4M4 16v3a1 1 0 0 0 1 1h14a1 1 0 0 0 1-1v-3',
  mic: 'M12 3a3 3 0 0 0-3 3v6a3 3 0 0 0 6 0V6a3 3 0 0 0-3-3Zm-7 9a7 7 0 0 0 14 0M12 19v2',
  tab: 'M3 6a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V6Zm0 3h18M10 13l3 2-3 2v-4Z',
  link: 'M10 14a4 4 0 0 0 5.66 0l3-3a4 4 0 0 0-5.66-5.66l-1 1M14 10a4 4 0 0 0-5.66 0l-3 3a4 4 0 0 0 5.66 5.66l1-1',
  drum: 'M4 8c0-1.66 3.58-3 8-3s8 1.34 8 3-3.58 3-8 3-8-1.34-8-3Zm0 0v8c0 1.66 3.58 3 8 3s8-1.34 8-3V8M8 2l3 6m5-6-3 6',
  video: 'M3 7a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V7Zm13 3 5-3v10l-5-3',
  wave: 'M3 12h2l2-6 3 12 3-9 2 6 2-3h4',
  pack: 'M4 7l8-4 8 4v10l-8 4-8-4V7Zm0 0 8 4m0 0 8-4m-8 4v10',
};
export function Icon({ name, className = 'size-5' }: { name: keyof typeof PATHS | string; className?: string }) {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.7} strokeLinecap="round" strokeLinejoin="round" className={className} aria-hidden>
      <path d={PATHS[name]} />
    </svg>
  );
}
