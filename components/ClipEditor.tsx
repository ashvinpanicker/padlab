'use client';
import { useEffect, useMemo, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import { audioCtx, getBuffer, peaks, playSample, voiceLength } from '@/lib/audio';
import { peakOf, trimSilence } from '@/lib/dsp';
import { COLORS, DEFAULT_FX, PAD_COUNT, fxOf, uid, type Fx, type Sample, type Source, type Target } from '@/lib/types';
import type { Studio } from '@/lib/useStudio';
import { EffectsPanel, SoundPanel, fadeFmt } from './SoundPanels';
import { Chip, Group, Segmented, Slider } from './ui';

const BINS = 480;
type Tab = 'trim' | 'sound' | 'fx' | 'chop';

type Props = { s: Studio; source: Source; sample?: Sample; onDone: () => void; target?: Target };

export default function ClipEditor(props: Props) {
  const st = props.s.status[props.source.id]?.state ?? (getBuffer(props.source.id) ? 'ready' : 'loading');
  if (st === 'ready' && getBuffer(props.source.id)) return <Editor {...props} />;
  if (st === 'error')
    return (
      <div className="flex flex-col gap-3 py-6 text-center">
        <p className="font-medium">Couldn’t read “{props.source.name}”</p>
        <p className="text-sm text-zinc-400">{props.s.status[props.source.id]?.error}</p>
        <p className="text-sm text-zinc-400">Delete it in Sounds and import it again. Exporting the clip as MP4 or M4A first usually fixes it.</p>
      </div>
    );
  return (
    <div className="flex flex-col items-center gap-3 py-10">
      <span className="size-6 rounded-full border-2 border-white/20 border-t-white animate-spin" />
      <p className="text-sm text-zinc-400">Loading audio…</p>
    </div>
  );
}

function Editor({ s, source, sample, onDone, target }: Props) {
  const board = s.project?.kind === 'board';
  const buf = getBuffer(source.id);
  const dur = buf?.duration ?? 0;
  const [start, setStart] = useState(sample?.start ?? 0);
  const [end, setEnd] = useState(sample?.end ?? Math.min(dur, 2));
  const [name, setName] = useState(sample?.name ?? `${source.name} ${s.samples.filter((x) => x.sourceId === source.id).length + 1}`);
  const [gain, setGain] = useState(sample?.gain ?? 1);
  const [color, setColor] = useState(sample?.color ?? COLORS[s.samples.length % COLORS.length]);
  const [pad, setPad] = useState<number | null>(target?.pad ?? (sample ? s.pads.indexOf(sample.id) : s.pads.indexOf(null)));
  const [group, setGroup] = useState<string | null>(
    target?.group ?? (sample ? s.groups.find((g) => g.items.includes(sample.id))?.id ?? null : s.groups[0]?.id ?? null),
  );
  const where = (): Target => (board ? { group } : { pad: pad !== null && pad >= 0 ? pad : null });
  const [fx, setFx] = useState<Fx>(sample ? fxOf(sample) : DEFAULT_FX);
  const [tab, setTab] = useState<Tab>('trim');
  const [head, setHead] = useState<number | null>(null);
  const [loop, setLoop] = useState(false);
  const [view, setView] = useState<[number, number]>([0, dur]);
  const [slices, setSlices] = useState(4);
  const [note, setNote] = useState('');

  const set = (p: Partial<Fx>) => setFx((f) => ({ ...f, ...p }));
  const flashNote = (m: string) => { setNote(m); setTimeout(() => setNote(''), 2200); };

  const canvas = useRef<HTMLCanvasElement>(null);
  const wrap = useRef<HTMLDivElement>(null);
  const video = useRef<HTMLVideoElement>(null);
  const drag = useRef<'start' | 'end' | null>(null);
  const preview = useRef<{ node: AudioBufferSourceNode | null; raf: number }>({ node: null, raf: 0 });
  const cur = useRef({ start, end, fx, gain, loop });
  cur.current = { start, end, fx, gain, loop };

  const [v0, v1] = view;
  const pk = useMemo(() => (buf ? peaks(buf, BINS, v0, v1) : null), [buf, v0, v1]);
  const url = useMemo(() => (source.kind === 'video' && source.blob ? URL.createObjectURL(source.blob) : ''), [source]);
  useEffect(() => () => { url && URL.revokeObjectURL(url); stopPreview(); }, [url]);
  useEffect(() => { if (dur && v1 === 0) setView([0, dur]); }, [dur]);

  // waveform
  useEffect(() => {
    const c = canvas.current;
    if (!c || !pk) return;
    const dpr = window.devicePixelRatio || 1;
    c.width = c.clientWidth * dpr;
    c.height = c.clientHeight * dpr;
    const g = c.getContext('2d')!;
    const w = c.width / BINS, mid = c.height / 2, max = Math.max(...pk) || 1;
    g.clearRect(0, 0, c.width, c.height);
    pk.forEach((v, i) => {
      const t = v0 + (i / BINS) * (v1 - v0);
      g.fillStyle = t >= start && t <= end ? color : '#3f3f46';
      const h = Math.max(1, (v / max) * mid * 0.92);
      g.fillRect(i * w, mid - h, Math.max(1, w - 0.6 * dpr), h * 2);
    });
    // chop markers
    if (tab === 'chop')
      for (let k = 1; k < slices; k++) {
        const x = ((start + ((end - start) * k) / slices - v0) / (v1 - v0)) * c.width;
        g.fillStyle = '#ffffffcc';
        g.fillRect(x - dpr / 2, 0, dpr, c.height);
      }
  }, [pk, start, end, color, v0, v1, tab, slices]);

  useEffect(() => { if (video.current && head === null) video.current.currentTime = start; }, [start]);

  const toTime = (clientX: number) => {
    const r = wrap.current!.getBoundingClientRect();
    return Math.min(dur, Math.max(0, v0 + ((clientX - r.left) / r.width) * (v1 - v0)));
  };
  const onDown = (e: React.PointerEvent) => {
    const t = toTime(e.clientX);
    drag.current = Math.abs(t - start) < Math.abs(t - end) ? 'start' : 'end';
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    onMove(e);
  };
  const onMove = (e: React.PointerEvent) => {
    if (!drag.current) return;
    const t = toTime(e.clientX);
    if (drag.current === 'start') setStart(Math.min(t, end - 0.01));
    else setEnd(Math.max(t, start + 0.01));
  };

  // ---- preview ----
  const draft = (): Sample => ({ id: sample?.id ?? '_preview', sourceId: source.id, name, start, end, color, gain, fx });

  function stopPreview() {
    try { preview.current.node?.stop(); } catch {}
    cancelAnimationFrame(preview.current.raf);
    video.current?.pause();
    setHead(null);
  }

  function playPreview() {
    stopPreview();
    const d = draft();
    const node = playSample(d);
    if (!node) return;
    const t0 = audioCtx().currentTime, len = voiceLength(d);
    if (video.current && !fx.reverse) {
      video.current.currentTime = start;
      video.current.playbackRate = Math.min(4, Math.max(0.25, (end - start) / len));
      video.current.play().catch(() => {});
    }
    const tick = () => {
      const prog = (audioCtx().currentTime - t0) / len;
      if (prog >= 1) return cur.current.loop ? playPreview() : stopPreview();
      setHead(fx.reverse ? end - prog * (end - start) : start + prog * (end - start));
      preview.current.raf = requestAnimationFrame(tick);
    };
    preview.current = { node, raf: requestAnimationFrame(tick) };
  }

  // ---- quick tools ----
  const nudge = (which: 'start' | 'end', d: number) =>
    which === 'start' ? setStart((v) => Math.max(0, Math.min(end - 0.01, v + d))) : setEnd((v) => Math.min(dur, Math.max(start + 0.01, v + d)));
  const zoomIn = () => { const pad = Math.max(0.05, (end - start) * 0.15); setView([Math.max(0, start - pad), Math.min(dur, end + pad)]); };
  const zoomed = v0 > 0.001 || v1 < dur - 0.001;

  function autoTrim() {
    if (!buf) return;
    const r = trimSilence(buf, start, end);
    setStart(r.start); setEnd(r.end);
    flashNote(`Trimmed to ${(r.end - r.start).toFixed(2)}s`);
  }
  function normalize() {
    if (!buf) return;
    const p = peakOf(buf, start, end);
    if (p < 1e-4) return flashNote('Selection is silent');
    setGain(Math.min(4, +(0.95 / p).toFixed(2)));
    flashNote('Volume set to the loudest clean level');
  }

  async function chop() {
    stopPreview();
    const step = (end - start) / slices;
    const made: Sample[] = Array.from({ length: slices }, (_, i) => ({
      id: uid(), sourceId: source.id, name: `${name.trim() || 'Chop'} ${i + 1}`,
      start: start + i * step, end: start + (i + 1) * step, gain, color, fx,
    }));
    const placed = await s.addSamples(made, board ? { group } : { pad: pad !== null && pad >= 0 ? pad : 0 });
    flashNote(placed < slices ? `${slices} slices saved, ${placed} on pads (no more empty pads)` : board ? `${slices} slices added` : `${slices} slices on pads`);
    setTimeout(onDone, 700);
  }

  async function save(asNew = false) {
    stopPreview();
    await s.saveSample({ id: asNew ? undefined : sample?.id, sourceId: source.id, name: name.trim() || 'Sample', start, end, gain, color, fx }, where());
    onDone();
  }

  if (!buf) return null;

  const pct = (t: number) => `${((t - v0) / (v1 - v0)) * 100}%`;
  const freePads = s.pads.filter((p) => !p).length;
  const groupName = s.groups.find((g) => g.id === group)?.name;
  const outLen = voiceLength(draft());

  return (
    <div className="flex flex-col gap-5">
      {url && (
        <video ref={video} src={url} muted playsInline className="w-full max-h-44 rounded-2xl bg-black object-contain" />
      )}

      {/* waveform */}
      <div className="flex flex-col gap-2">
        <div ref={wrap} className="relative h-32 rounded-2xl bg-zinc-950 touch-none cursor-ew-resize overflow-hidden"
          onPointerDown={onDown} onPointerMove={onMove} onPointerUp={() => (drag.current = null)}>
          <canvas ref={canvas} className="absolute inset-0 w-full h-full" />
          <div className="absolute inset-y-0 bg-black/55 left-0" style={{ width: `max(0%, ${pct(start)})` }} />
          <div className="absolute inset-y-0 bg-black/55 right-0" style={{ left: `min(100%, ${pct(end)})` }} />
          {[start, end].map((t, i) => (
            <div key={i} className="absolute inset-y-0 w-0.5 bg-white" style={{ left: pct(t) }}>
              <div className={`absolute ${i ? 'bottom-1' : 'top-1'} -translate-x-1/2 size-4 rounded-full bg-white shadow`} />
            </div>
          ))}
          {head !== null && <div className="absolute inset-y-0 w-px bg-yellow-300" style={{ left: pct(head) }} />}
        </div>
        <div className="flex items-center justify-between text-xs text-zinc-500 tabular-nums">
          <span>{start.toFixed(2)}s</span>
          <span className="text-zinc-300">{(end - start).toFixed(2)}s selected{Math.abs(outLen - (end - start)) > 0.01 ? ` → plays ${outLen.toFixed(2)}s` : ''}</span>
          <span>{end.toFixed(2)}s</span>
        </div>
      </div>

      {/* transport */}
      <div className="flex items-center gap-2">
        <motion.button whileTap={{ scale: 0.96 }} onClick={head === null ? playPreview : stopPreview}
          className={`flex-1 h-12 rounded-2xl font-semibold ${head === null ? 'bg-white text-black' : 'bg-zinc-800'}`}>
          {head === null ? '▶ Preview' : '■ Stop'}
        </motion.button>
        <Chip on={loop} onClick={() => setLoop(!loop)}>Loop</Chip>
        <Chip on={zoomed} onClick={() => (zoomed ? setView([0, dur]) : zoomIn())}>{zoomed ? 'Fit' : 'Zoom'}</Chip>
      </div>

      <Segmented value={tab} onChange={setTab}
        options={[{ id: 'trim', label: 'Trim' }, { id: 'sound', label: 'Sound' }, { id: 'fx', label: 'Effects' }, { id: 'chop', label: 'Chop' }]} />

      <AnimatePresence mode="wait" initial={false}>
        <motion.div key={tab} initial={{ opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -6 }} transition={{ duration: 0.14 }}>
          {tab === 'trim' && (
            <div className="flex flex-col gap-6">
              <Group title="Edges" hint="Drag on the waveform, or nudge">
                {(['start', 'end'] as const).map((w) => (
                  <div key={w} className="grid grid-cols-[4.5rem_1fr] items-center gap-3">
                    <span className="text-sm text-zinc-400 capitalize">{w}</span>
                    <div className="flex items-center gap-1.5">
                      {[-0.1, -0.01].map((d) => <button key={d} onClick={() => nudge(w, d)} className="h-9 flex-1 rounded-lg bg-zinc-800 text-xs text-zinc-300">{d * 1000}ms</button>)}
                      {[0.01, 0.1].map((d) => <button key={d} onClick={() => nudge(w, d)} className="h-9 flex-1 rounded-lg bg-zinc-800 text-xs text-zinc-300">+{d * 1000}ms</button>)}
                    </div>
                  </div>
                ))}
              </Group>
              <Group title="Quick fixes">
                <div className="grid grid-cols-3 gap-2">
                  {[
                    { l: 'Trim silence', f: autoTrim },
                    { l: 'Normalize', f: normalize },
                    { l: 'Select all', f: () => { setStart(0); setEnd(dur); setView([0, dur]); } },
                  ].map((b) => <button key={b.l} onClick={b.f} className="h-11 rounded-xl bg-zinc-800 text-xs text-zinc-200">{b.l}</button>)}
                </div>
                {note && <p className="text-xs text-emerald-400">{note}</p>}
              </Group>
              <Group title="Fades" hint="Removes clicks at the edges">
                <Slider label="In" value={fx.attack} min={0.002} max={1} step={0.002} fmt={fadeFmt} onChange={(v) => set({ attack: v })} />
                <Slider label="Out" value={fx.release} min={0.01} max={2} step={0.01} fmt={fadeFmt} onChange={(v) => set({ release: v })} />
              </Group>
            </div>
          )}
          {tab === 'sound' && <SoundPanel fx={fx} set={set} gain={gain} setGain={setGain} />}
          {tab === 'fx' && <EffectsPanel fx={fx} set={set} setAll={setFx} />}
          {tab === 'chop' && (
            <div className="flex flex-col gap-6">
              <Group title="Slice into pads" hint={board ? (groupName ? `into ${groupName}` : '') : `${freePads} empty pads`}>
                <p className="text-sm text-zinc-400">Splits the selection into equal slices, each on its own pad. Great for drum loops and vocal phrases.</p>
                <div className="grid grid-cols-4 gap-2">
                  {[2, 4, 8, 16].map((n) => (
                    <button key={n} onClick={() => setSlices(n)}
                      className={`h-11 rounded-xl text-sm ${slices === n ? 'bg-white text-black font-semibold' : 'bg-zinc-800 text-zinc-300'}`}>{n}</button>
                  ))}
                </div>
                <motion.button whileTap={{ scale: 0.97 }} onClick={chop} className="h-12 rounded-xl bg-rose-500 text-white font-semibold">
                  Chop into {slices}
                </motion.button>
                {note && <p className="text-xs text-emerald-400">{note}</p>}
              </Group>
            </div>
          )}
        </motion.div>
      </AnimatePresence>

      <Group title={board ? 'Name & group' : 'Name & pad'}>
        <input value={name} onChange={(e) => setName(e.target.value)} placeholder="Sample name"
          className="h-11 px-3 rounded-xl bg-zinc-900 outline-none focus:ring-2 ring-white/20 text-base" />
        <div className="flex gap-2.5">
          {COLORS.map((c) => (
            <button key={c} onClick={() => setColor(c)} aria-label="colour"
              className={`size-7 rounded-full ${c === color ? 'ring-2 ring-white ring-offset-2 ring-offset-zinc-900' : ''}`} style={{ background: c }} />
          ))}
        </div>
        {board ? (
          <div className="flex flex-wrap gap-1.5">
            {s.groups.map((g) => <Chip key={g.id} on={group === g.id} onClick={() => setGroup(group === g.id ? null : g.id)}>{g.name}</Chip>)}
            {!s.groups.length && <p className="text-xs text-zinc-500">Saved to the library. Add a group on the board to place it.</p>}
          </div>
        ) : (
        <div className="grid grid-cols-8 gap-1.5">
          {Array.from({ length: PAD_COUNT }, (_, i) => (
            <button key={i} onClick={() => setPad(pad === i ? null : i)}
              className={`aspect-square rounded-lg text-xs ${pad === i ? 'bg-white text-black font-semibold' : s.pads[i] ? 'bg-zinc-700 text-zinc-300' : 'bg-zinc-900 text-zinc-500'}`}>
              {i + 1}
            </button>
          ))}
        </div>
        )}
      </Group>

      {/* sticky save bar */}
      <div className="sticky -bottom-5 -mx-5 px-5 pt-3 pb-5 bg-gradient-to-t from-zinc-900 via-zinc-900 to-zinc-900/0 flex gap-2">
        {sample && <button onClick={() => save(true)} className="flex-1 h-12 rounded-2xl bg-zinc-800 font-medium">Save as new</button>}
        <motion.button whileTap={{ scale: 0.97 }} onClick={() => save()} className="flex-1 h-12 rounded-2xl bg-white text-black font-semibold">
          {sample ? 'Update' : 'Save sample'}
        </motion.button>
      </div>
    </div>
  );
}
