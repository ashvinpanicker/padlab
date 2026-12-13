'use client';
import { useState } from 'react';
import { motion } from 'framer-motion';
import type { Project } from '@/lib/types';
import type { Studio } from '@/lib/useStudio';
import Sheet from './Sheet';

const ago = (t: number) => {
  const m = Math.round((Date.now() - t) / 60000);
  if (m < 1) return 'just now';
  if (m < 60) return `${m}m ago`;
  const h = Math.round(m / 60);
  if (h < 24) return `${h}h ago`;
  const d = Math.round(h / 24);
  return d < 30 ? `${d}d ago` : new Date(t).toLocaleDateString();
};

const KindIcon = ({ kind, className = 'size-4' }: { kind: Project['kind']; className?: string }) => (
  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.8} strokeLinecap="round" className={className} aria-hidden>
    {kind === 'beat'
      ? <path d="M4 4h6v6H4zM14 4h6v6h-6zM4 14h6v6H4zM14 14h6v6h-6z" />
      : <path d="M4 6h16M4 12h16M4 18h10" />}
  </svg>
);

/** Header button showing the current project; opens the project list. */
export default function Projects({ s }: { s: Studio }) {
  const [open, setOpen] = useState(false);
  const p = s.project;
  return (
    <>
      <button onClick={() => setOpen(true)} className="flex items-center gap-2 min-w-0 h-9 pl-2.5 pr-3 rounded-full bg-zinc-900 border border-white/5">
        {p && <KindIcon kind={p.kind} className="size-3.5 shrink-0 text-rose-400" />}
        <span className="truncate text-sm font-medium">{p?.name ?? '…'}</span>
        <span className="text-zinc-500 text-[10px]">▼</span>
      </button>
      <Sheet open={open} onClose={() => setOpen(false)} title="Projects">
        <ProjectList s={s} onOpen={() => setOpen(false)} />
      </Sheet>
    </>
  );
}

function ProjectList({ s, onOpen }: { s: Studio; onOpen: () => void }) {
  const [q, setQ] = useState('');
  const t = q.trim().toLowerCase();
  const list = [...s.projects].sort((a, b) => b.updatedAt - a.updatedAt).filter((p) => !t || p.name.toLowerCase().includes(t));

  return (
    <div className="flex flex-col gap-5">
      <div className="grid grid-cols-2 gap-2.5">
        {(['beat', 'board'] as const).map((k) => (
          <motion.button key={k} whileTap={{ scale: 0.97 }} onClick={async () => { await s.createProject(k); onOpen(); }}
            className={`flex flex-col items-start gap-2 rounded-2xl p-4 text-left border border-white/5 ${k === 'beat' ? 'bg-gradient-to-br from-rose-500/25 to-rose-500/5' : 'bg-zinc-800/60'}`}>
            <KindIcon kind={k} className="size-5" />
            <span>
              <span className="block font-medium">{k === 'beat' ? 'New beat' : 'New soundboard'}</span>
              <span className="block text-xs text-zinc-400">{k === 'beat' ? '16 pads, sequencer, scenes' : 'Unlimited pads in groups'}</span>
            </span>
          </motion.button>
        ))}
      </div>

      {s.projects.length > 6 && (
        <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search projects"
          className="h-11 px-4 rounded-xl bg-zinc-800 outline-none focus:ring-2 ring-white/15 text-base" />
      )}

      <div className="flex flex-col gap-1.5">
        {list.map((p) => <ProjectRow key={p.id} p={p} s={s} onOpen={onOpen} />)}
      </div>
    </div>
  );
}

function ProjectRow({ p, s, onOpen }: { p: Project; s: Studio; onOpen: () => void }) {
  const [renaming, setRenaming] = useState(false);
  const [armed, setArmed] = useState(false);
  const current = p.id === s.project?.id;
  const sounds = p.kind === 'board' ? p.groups.reduce((n, g) => n + g.items.length, 0) : p.pads.filter(Boolean).length;
  const extra = p.kind === 'board' ? `${p.groups.length} group${p.groups.length === 1 ? '' : 's'}` : `${p.settings.bpm} bpm`;

  if (renaming)
    return (
      <form className="flex gap-2" onSubmit={(e) => {
        e.preventDefault();
        const name = String(new FormData(e.currentTarget).get('n') || '').trim();
        if (name) s.renameProject(p.id, name);
        setRenaming(false);
      }}>
        <input name="n" autoFocus defaultValue={p.name} className="flex-1 h-14 px-4 rounded-2xl bg-zinc-800 outline-none focus:ring-2 ring-white/20 text-base" />
        <button className="h-14 px-5 rounded-2xl bg-white text-black font-medium">Save</button>
      </form>
    );

  return (
    <div className={`flex items-center gap-1 rounded-2xl pr-1.5 border ${current ? 'bg-zinc-800 border-rose-500/40' : 'bg-zinc-900 border-white/5'}`}>
      <button onClick={() => { s.openProject(p.id); onOpen(); }} className="flex-1 flex items-center gap-3 p-3 text-left min-w-0">
        <span className={`grid place-items-center size-10 shrink-0 rounded-xl ${current ? 'bg-rose-500 text-white' : 'bg-zinc-800 text-zinc-300'}`}>
          <KindIcon kind={p.kind} />
        </span>
        <span className="min-w-0">
          <span className="block truncate font-medium">{p.name}</span>
          <span className="block text-xs text-zinc-500 truncate">
            {p.kind === 'beat' ? 'Beat' : 'Soundboard'} · {sounds} sound{sounds === 1 ? '' : 's'} · {extra} · {ago(p.updatedAt)}
          </span>
        </span>
      </button>
      <button onClick={() => setRenaming(true)} className="size-9 rounded-lg text-zinc-400" aria-label="Rename">✎</button>
      <button onClick={() => s.duplicateProject(p.id)} className="size-9 rounded-lg text-zinc-400" aria-label="Duplicate">⧉</button>
      <button onClick={() => (armed ? s.deleteProject(p.id) : (setArmed(true), setTimeout(() => setArmed(false), 2500)))}
        className={`h-9 rounded-lg text-xs ${armed ? 'px-2.5 bg-rose-500 text-white' : 'w-9 text-zinc-500'}`} aria-label="Delete">
        {armed ? 'Delete?' : '✕'}
      </button>
    </div>
  );
}
