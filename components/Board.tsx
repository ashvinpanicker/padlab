'use client';
import { useEffect, useMemo, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import { voiceLength } from '@/lib/audio';
import type { Group, Sample } from '@/lib/types';
import type { Studio } from '@/lib/useStudio';
import ClipEditor from './ClipEditor';
import Sheet from './Sheet';
import { Chip, Icon } from './ui';

/** Soundboard: unlimited pads in collapsible groups. Tap plays, tap again stops. */
export default function Board({ s, onNewSound }: { s: Studio; onNewSound: (groupId: string) => void }) {
  const [q, setQ] = useState('');
  const [edit, setEdit] = useState(false);
  const [playing, setPlaying] = useState<Record<string, number>>({}); // id -> length ms (keyed restarts the progress bar)
  const [runs, setRuns] = useState<Record<string, number>>({});
  const timers = useRef<Record<string, number>>({});
  const [picker, setPicker] = useState<string | null>(null); // group id
  const [padMenu, setPadMenu] = useState<string | null>(null); // sample id
  const [editing, setEditing] = useState<Sample | null>(null);

  const total = s.groups.reduce((n, g) => n + g.items.length, 0);
  const results = useMemo(() => {
    const t = q.trim().toLowerCase();
    if (!t) return null;
    return s.groups.flatMap((g) => g.items).filter((id) => s.byId[id]?.name.toLowerCase().includes(t));
  }, [q, s.groups, s.byId]);

  // header "Stop all" clears progress bars
  useEffect(() => {
    const clear = () => { Object.values(timers.current).forEach(clearTimeout); timers.current = {}; setPlaying({}); };
    window.addEventListener('padlab:stopall', clear);
    return () => window.removeEventListener('padlab:stopall', clear);
  }, []);

  function tap(id: string) {
    if (edit) return setPadMenu(id);
    const smp = s.byId[id];
    if (!smp) return;
    clearTimeout(timers.current[id]);
    if (s.toggleSound(id)) {
      const ms = voiceLength(smp) * 1000;
      setPlaying((p) => ({ ...p, [id]: ms }));
      setRuns((r) => ({ ...r, [id]: (r[id] ?? 0) + 1 }));
      timers.current[id] = window.setTimeout(() => setPlaying((p) => { const n = { ...p }; delete n[id]; return n; }), ms);
    } else setPlaying((p) => { const n = { ...p }; delete n[id]; return n; });
  }

  const grid = (ids: string[], gid?: string) => (
    <div className="grid grid-cols-3 sm:grid-cols-4 md:grid-cols-5 gap-2">
      {ids.map((id) => {
        const smp = s.byId[id];
        if (!smp) return null;
        const ms = playing[id];
        const st = s.status[smp.sourceId]?.state;
        return (
          <motion.button key={id} layout onClick={() => tap(id)} whileTap={{ scale: 0.94 }}
            className={`relative h-20 rounded-2xl overflow-hidden text-left px-3 pt-2.5 border select-none ${edit ? 'border-dashed border-white/25' : 'border-white/5'} ${ms ? 'bg-zinc-800' : 'bg-zinc-900'}`}
            style={ms ? { boxShadow: `inset 0 0 0 1.5px ${smp.color}` } : undefined}>
            <span className="absolute left-0 top-0 bottom-0 w-1" style={{ background: smp.color }} />
            <span className="block text-[13px] leading-tight font-medium line-clamp-2 pr-1">{smp.name}</span>
            <span className={`absolute bottom-2 left-3 text-[10px] tabular-nums ${st === 'error' ? 'text-rose-400' : 'text-zinc-500'}`}>
              {st === 'error' ? 'failed to load' : st === 'loading' ? 'loading…' : `${voiceLength(smp).toFixed(1)}s`}
            </span>
            {ms && (
              <motion.span key={runs[id]} className="absolute bottom-0 left-0 h-1" style={{ background: smp.color }}
                initial={{ width: '0%' }} animate={{ width: '100%' }} transition={{ duration: ms / 1000, ease: 'linear' }} />
            )}
          </motion.button>
        );
      })}
      {gid && !edit && (
        <button onClick={() => setPicker(gid)}
          className="h-20 rounded-2xl border border-dashed border-white/10 text-zinc-500 text-xs flex flex-col items-center justify-center gap-1">
          <span className="text-lg leading-none">＋</span>Add
        </button>
      )}
    </div>
  );

  return (
    <div className="flex flex-col gap-4">
      <div className="flex items-center gap-2">
        <input value={q} onChange={(e) => setQ(e.target.value)} placeholder={`Search ${total} sounds`}
          className="flex-1 min-w-0 h-10 px-4 rounded-full bg-zinc-900 border border-white/5 outline-none focus:ring-2 ring-white/15 text-base sm:text-sm" />
        <Chip on={edit} onClick={() => setEdit(!edit)}>{edit ? 'Done' : 'Edit'}</Chip>
      </div>

      {results ? (
        results.length ? grid(results) : <p className="text-sm text-zinc-500 py-6 text-center">No sounds match “{q}”.</p>
      ) : !total && s.groups.length <= 1 ? (
        <div className="rounded-3xl border border-white/10 bg-gradient-to-br from-rose-500/15 to-violet-500/10 p-6 flex flex-col gap-4">
          <div>
            <p className="font-semibold text-lg">Your soundboard is empty</p>
            <p className="text-sm text-zinc-400">Add sounds from your library, record new ones, or start with the drum kit. No limit on pads.</p>
          </div>
          <div className="flex flex-wrap gap-2">
            <button onClick={() => setPicker(s.groups[0]?.id ?? s.addGroup('Sounds'))} className="h-10 px-4 rounded-full bg-white text-black text-sm font-semibold">Add sounds</button>
            <button onClick={() => onNewSound(s.groups[0]?.id ?? s.addGroup('Sounds'))} className="h-10 px-4 rounded-full bg-zinc-800 text-sm">Record or upload</button>
          </div>
        </div>
      ) : (
        <div className="flex flex-col gap-3">
          {s.groups.map((g, i) => (
            <GroupBlock key={g.id} g={g} s={s} edit={edit} first={i === 0} last={i === s.groups.length - 1} onAdd={() => setPicker(g.id)}>
              {grid(g.items, g.id)}
            </GroupBlock>
          ))}
        </div>
      )}

      {!results && (
        <button onClick={() => s.addGroup()} className="h-11 rounded-2xl border border-dashed border-white/10 text-sm text-zinc-400">＋ New group</button>
      )}

      <Sheet open={!!picker} onClose={() => setPicker(null)} title={`Add to ${s.groups.find((g) => g.id === picker)?.name ?? 'group'}`}>
        {picker && <Picker s={s} gid={picker} onDone={() => setPicker(null)} onNew={() => { const g = picker; setPicker(null); onNewSound(g); }} />}
      </Sheet>

      <Sheet open={!!padMenu} onClose={() => setPadMenu(null)} title={padMenu ? s.byId[padMenu]?.name ?? '' : ''}>
        {padMenu && <PadMenu s={s} id={padMenu} onEdit={() => { setEditing(s.byId[padMenu]); setPadMenu(null); }} onDone={() => setPadMenu(null)} />}
      </Sheet>

      <Sheet open={!!editing} onClose={() => setEditing(null)} title="Edit sound">
        {editing && (() => {
          const src = s.sources.find((x) => x.id === editing.sourceId);
          return src ? <ClipEditor s={s} source={src} sample={editing} onDone={() => setEditing(null)} /> : null;
        })()}
      </Sheet>
    </div>
  );
}

function GroupBlock({ g, s, edit, first, last, onAdd, children }: {
  g: Group; s: Studio; edit: boolean; first: boolean; last: boolean; onAdd: () => void; children: React.ReactNode;
}) {
  const [armed, setArmed] = useState(false);
  return (
    <section className="rounded-3xl bg-zinc-950 border border-white/5">
      <div className="flex items-center gap-2 pl-2 pr-3 h-14">
        {edit ? (
          <div className="flex items-center gap-2 flex-1 min-w-0 pl-2">
            <input defaultValue={g.name} onBlur={(e) => e.target.value.trim() && s.renameGroup(g.id, e.target.value.trim())}
              onKeyDown={(e) => e.key === 'Enter' && (e.target as HTMLInputElement).blur()}
              className="min-w-0 flex-1 h-9 px-3 rounded-lg bg-zinc-900 outline-none focus:ring-2 ring-white/15 text-base sm:text-sm font-medium" />
          </div>
        ) : (
          <button onClick={() => s.toggleGroup(g.id)} className="flex items-center gap-2.5 flex-1 min-w-0 h-full pl-2 text-left">
            <motion.span animate={{ rotate: g.collapsed ? -90 : 0 }} className="text-zinc-500 text-[10px]">▼</motion.span>
            <span className="font-medium truncate">{g.name}</span>
            <span className="shrink-0 text-xs text-zinc-500 tabular-nums">{g.items.length}</span>
          </button>
        )}
        {edit ? (
          <div className="flex items-center gap-1">
            <button disabled={first} onClick={() => s.moveGroup(g.id, -1)} className="size-9 rounded-lg bg-zinc-900 text-zinc-400 disabled:opacity-30">↑</button>
            <button disabled={last} onClick={() => s.moveGroup(g.id, 1)} className="size-9 rounded-lg bg-zinc-900 text-zinc-400 disabled:opacity-30">↓</button>
            <button onClick={() => (armed ? s.removeGroup(g.id) : (setArmed(true), setTimeout(() => setArmed(false), 2500)))}
              className={`h-9 rounded-lg text-xs ${armed ? 'px-2.5 bg-rose-500 text-white' : 'w-9 bg-zinc-900 text-zinc-500'}`}>{armed ? 'Delete?' : '✕'}</button>
          </div>
        ) : (
          <button onClick={onAdd} className="size-9 rounded-full bg-zinc-900 text-zinc-400" aria-label="Add sounds">＋</button>
        )}
      </div>
      <AnimatePresence initial={false}>
        {!g.collapsed && (
          <motion.div initial={{ height: 0, opacity: 0 }} animate={{ height: 'auto', opacity: 1 }} exit={{ height: 0, opacity: 0 }}
            transition={{ duration: 0.2 }} className="overflow-hidden">
            <div className="px-3 pb-3">{children}</div>
          </motion.div>
        )}
      </AnimatePresence>
    </section>
  );
}

/** Pick existing library sounds to add to a group. */
function Picker({ s, gid, onDone, onNew }: { s: Studio; gid: string; onDone: () => void; onNew: () => void }) {
  const [q, setQ] = useState('');
  const [sel, setSel] = useState<string[]>([]);
  const inGroup = new Set(s.groups.find((g) => g.id === gid)?.items ?? []);
  const t = q.trim().toLowerCase();
  const list = s.samples
    .filter((x) => !inGroup.has(x.id) && (!t || x.name.toLowerCase().includes(t)))
    .sort((a, b) => Number(b.projectId === s.project?.id) - Number(a.projectId === s.project?.id) || a.name.localeCompare(b.name));
  const toggle = (id: string) => setSel((x) => (x.includes(id) ? x.filter((y) => y !== id) : [...x, id]));

  return (
    <div className="flex flex-col gap-4">
      <div className="grid grid-cols-2 gap-2">
        <button onClick={onNew} className="h-12 rounded-2xl bg-rose-500 text-white text-sm font-semibold">Record or upload new</button>
        <button onClick={() => { s.loadKit({ group: gid }); onDone(); }} className="h-12 rounded-2xl bg-zinc-800 text-sm">Add drum kit</button>
      </div>
      {s.samples.length > 0 && (
        <>
          <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search your library"
            className="h-11 px-4 rounded-xl bg-zinc-800 outline-none focus:ring-2 ring-white/15 text-base" />
          <div className="flex flex-col gap-1 max-h-[40dvh] overflow-y-auto -mx-1 px-1">
            {list.map((x) => (
              <button key={x.id} onClick={() => toggle(x.id)}
                className={`flex items-center gap-3 p-3 rounded-xl text-left ${sel.includes(x.id) ? 'bg-white/10' : 'bg-zinc-800/50'}`}>
                <span className={`grid place-items-center size-5 rounded-md border ${sel.includes(x.id) ? 'bg-white border-white text-black' : 'border-white/20'}`}>
                  {sel.includes(x.id) && <span className="text-[11px] font-bold">✓</span>}
                </span>
                <span className="size-2.5 rounded-full" style={{ background: x.color }} />
                <span className="flex-1 truncate">{x.name}</span>
                <span className="text-xs text-zinc-500 tabular-nums">{voiceLength(x).toFixed(1)}s</span>
              </button>
            ))}
            {!list.length && <p className="text-sm text-zinc-500 py-4 text-center">Nothing else in your library{t ? ' matches' : ''}.</p>}
          </div>
          <div className="sticky -bottom-5 -mx-5 px-5 pt-3 pb-5 bg-zinc-900">
            <button disabled={!sel.length} onClick={() => { s.addToGroup(gid, sel); onDone(); }}
              className="w-full h-12 rounded-2xl bg-white text-black font-semibold disabled:opacity-30">
              {sel.length ? `Add ${sel.length} sound${sel.length > 1 ? 's' : ''}` : 'Select sounds'}
            </button>
          </div>
        </>
      )}
    </div>
  );
}

/** Edit-mode actions for one pad. */
function PadMenu({ s, id, onEdit, onDone }: { s: Studio; id: string; onEdit: () => void; onDone: () => void }) {
  const cur = s.groups.find((g) => g.items.includes(id));
  return (
    <div className="flex flex-col gap-5">
      <button onClick={onEdit} className="h-12 rounded-2xl bg-white text-black font-semibold flex items-center justify-center gap-2">
        <Icon name="wave" className="size-4" /> Edit sound
      </button>
      <div className="flex flex-col gap-2">
        <p className="text-xs text-zinc-500">Move to group</p>
        <div className="flex flex-wrap gap-1.5">
          {s.groups.map((g) => <Chip key={g.id} on={g.id === cur?.id} onClick={() => { s.moveItem(id, g.id); onDone(); }}>{g.name}</Chip>)}
        </div>
      </div>
      <div className="grid grid-cols-2 gap-2">
        <button onClick={() => s.shiftItem(id, -1)} className="h-11 rounded-xl bg-zinc-800 text-sm">← Earlier</button>
        <button onClick={() => s.shiftItem(id, 1)} className="h-11 rounded-xl bg-zinc-800 text-sm">Later →</button>
      </div>
      <button onClick={() => { s.removeFromBoard(id); onDone(); }} className="h-11 rounded-xl bg-zinc-800 text-sm text-rose-400">Remove from board</button>
      <p className="text-xs text-zinc-500 -mt-2">The sound stays in your library.</p>
    </div>
  );
}
