'use client';
import { useEffect, useRef, useState } from 'react';
import { motion } from 'framer-motion';
import { audioCtx } from '@/lib/audio';
import type { Studio } from '@/lib/useStudio';
import Sheet from './Sheet';
import { Icon } from './ui';

type Mode = 'mic' | 'tab' | 'link' | null;

/** The "get a sound in" grid: upload, mic, tab audio, link, built-in kit. */
export default function AddSound({ s, onFile }: { s: Studio; onFile: (files: File[]) => Promise<void> }) {
  const input = useRef<HTMLInputElement>(null);
  const [mode, setMode] = useState<Mode>(null);
  const [canTab, setCanTab] = useState(false);
  const hasKit = s.sources.some((x) => x.name === 'Drum kit' && x.projectId === s.project?.id);

  // tab capture needs desktop Chrome/Edge/Firefox; iOS and Android browsers don't offer it
  useEffect(() => {
    setCanTab(!!navigator.mediaDevices?.getDisplayMedia && !/iPhone|iPad|Android/i.test(navigator.userAgent));
  }, []);

  const done = async (f: File) => { setMode(null); await onFile([f]); };

  const cards = [
    { id: 'upload', icon: 'upload', title: 'Upload', sub: 'Audio or video file', act: () => input.current?.click() },
    { id: 'mic', icon: 'mic', title: 'Record', sub: 'Use your mic', act: () => setMode('mic') },
    ...(canTab ? [{ id: 'tab', icon: 'tab', title: 'Record a tab', sub: 'YouTube, SoundCloud…', act: () => setMode('tab') }] : []),
    { id: 'link', icon: 'link', title: 'From a link', sub: 'Direct .mp3/.wav/.mp4', act: () => setMode('link') },
    ...(!hasKit ? [{ id: 'kit', icon: 'drum', title: 'Drum kit', sub: '8 built-in hits', act: () => s.loadKit() }] : []),
  ];

  return (
    <>
      <div className="grid grid-cols-2 gap-2.5">
        {cards.map((c, i) => (
          <motion.button key={c.id} onClick={c.act} whileTap={{ scale: 0.97 }}
            className={`group flex flex-col items-start gap-3 rounded-2xl p-4 text-left border border-white/5 ${i === 0 ? 'bg-gradient-to-br from-rose-500/25 to-rose-500/5' : 'bg-zinc-900'}`}>
            <span className={`grid place-items-center size-10 rounded-xl ${i === 0 ? 'bg-rose-500 text-white' : 'bg-zinc-800 text-zinc-200'}`}>
              <Icon name={c.icon} />
            </span>
            <span>
              <span className="block font-medium">{c.title}</span>
              <span className="block text-xs text-zinc-500">{c.sub}</span>
            </span>
          </motion.button>
        ))}
      </div>
      <input ref={input} type="file" accept="audio/*,video/*,.mov,.m4a,.mp4" multiple hidden
        onChange={async (e) => { const f = Array.from(e.target.files ?? []); e.target.value = ''; await onFile(f); }} />

      <Sheet open={mode === 'mic' || mode === 'tab'} onClose={() => setMode(null)} title={mode === 'tab' ? 'Record a tab' : 'Record'}>
        {(mode === 'mic' || mode === 'tab') && <Recorder kind={mode} n={s.sources.length + 1} onDone={done} />}
      </Sheet>
      <Sheet open={mode === 'link'} onClose={() => setMode(null)} title="From a link">
        {mode === 'link' && <LinkImport canTab={canTab} onDone={done} onTab={() => setMode('tab')} onMic={() => setMode('mic')} />}
      </Sheet>
    </>
  );
}

// ---------------------------------------------------------------------------------------------

function pickMime() {
  const opts = ['audio/webm;codecs=opus', 'audio/mp4', 'audio/webm', 'audio/ogg'];
  return opts.find((m) => typeof MediaRecorder !== 'undefined' && MediaRecorder.isTypeSupported?.(m)) ?? '';
}

function Recorder({ kind, n, onDone }: { kind: 'mic' | 'tab'; n: number; onDone: (f: File) => void }) {
  const [state, setState] = useState<'idle' | 'rec' | 'busy'>('idle');
  const [err, setErr] = useState('');
  const [secs, setSecs] = useState(0);
  const [level, setLevel] = useState(0);
  const rec = useRef<{ mr?: MediaRecorder; stream?: MediaStream; raf?: number; timer?: number }>({});
  const MAX = 120;

  useEffect(() => () => cleanup(), []);

  function cleanup() {
    const r = rec.current;
    if (r.raf) cancelAnimationFrame(r.raf);
    if (r.timer) clearInterval(r.timer);
    r.stream?.getTracks().forEach((t) => t.stop());
  }

  async function start() {
    setErr('');
    try {
      const stream = kind === 'mic'
        ? await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false } })
        : await navigator.mediaDevices.getDisplayMedia({ video: true, audio: true });
      const audio = stream.getAudioTracks();
      if (!audio.length) {
        stream.getTracks().forEach((t) => t.stop());
        return setErr('No audio was shared. Pick a tab and turn on "Share tab audio".');
      }
      const audioOnly = new MediaStream(audio);
      const mime = pickMime();
      const mr = new MediaRecorder(audioOnly, mime ? { mimeType: mime } : undefined);
      const chunks: Blob[] = [];
      mr.ondataavailable = (e) => e.data.size && chunks.push(e.data);
      mr.onstop = () => {
        cleanup();
        setState('busy');
        const type = mr.mimeType || mime || 'audio/webm';
        const ext = type.includes('mp4') ? 'm4a' : type.includes('ogg') ? 'ogg' : 'webm';
        onDone(new File([new Blob(chunks, { type })], `${kind === 'mic' ? 'Mic' : 'Tab'} take ${n}.${ext}`, { type }));
      };
      audio[0].onended = () => mr.state === 'recording' && mr.stop(); // user hit "Stop sharing"

      // level meter
      const an = audioCtx().createAnalyser();
      an.fftSize = 512;
      audioCtx().createMediaStreamSource(audioOnly).connect(an);
      const data = new Float32Array(an.fftSize);
      const tick = () => {
        an.getFloatTimeDomainData(data);
        let m = 0; for (const v of data) m = Math.max(m, Math.abs(v));
        setLevel((l) => Math.max(m, l * 0.85));
        rec.current.raf = requestAnimationFrame(tick);
      };
      const t0 = Date.now();
      rec.current = {
        mr, stream, raf: requestAnimationFrame(tick),
        timer: window.setInterval(() => { const s = (Date.now() - t0) / 1000; setSecs(s); if (s >= MAX) mr.stop(); }, 100),
      };
      mr.start(250);
      setState('rec');
    } catch (e) {
      const name = (e as Error)?.name;
      setErr(name === 'NotAllowedError' ? `${kind === 'mic' ? 'Microphone' : 'Screen sharing'} permission was blocked. Allow it in your browser settings and try again.` : 'Recording isn’t available in this browser.');
    }
  }

  const stop = () => rec.current.mr?.state === 'recording' && rec.current.mr.stop();

  return (
    <div className="flex flex-col items-center gap-6 py-2">
      <p className="text-sm text-zinc-400 text-center max-w-xs">
        {kind === 'mic'
          ? 'Hum, beatbox, tap the table or hold your phone up to a speaker.'
          : 'Pick the tab that’s playing, tick “Share tab audio”, then play the part you want.'}
      </p>

      {/* level ring */}
      <div className="relative grid place-items-center size-40">
        <motion.span className="absolute inset-0 rounded-full bg-rose-500/20" animate={{ scale: state === 'rec' ? 0.75 + Math.min(1, level * 1.6) * 0.25 : 0.75 }} transition={{ duration: 0.08 }} />
        <motion.button whileTap={{ scale: 0.92 }} onClick={state === 'rec' ? stop : start} disabled={state === 'busy'}
          className={`relative grid place-items-center size-24 rounded-full ${state === 'rec' ? 'bg-white' : 'bg-rose-500'}`}>
          {state === 'rec' ? <span className="size-7 rounded-md bg-rose-500" /> : <Icon name={kind === 'mic' ? 'mic' : 'tab'} className="size-9 text-white" />}
        </motion.button>
      </div>

      <p className="tabular-nums text-2xl font-semibold">
        {state === 'busy' ? 'Processing…' : `${Math.floor(secs / 60)}:${String(Math.floor(secs % 60)).padStart(2, '0')}`}
      </p>
      <p className="text-xs text-zinc-500 -mt-4">{state === 'rec' ? 'Tap to stop' : state === 'idle' ? `Tap to start · up to ${MAX / 60} min` : ''}</p>
      {err && <p className="text-sm text-rose-400 text-center">{err}</p>}
    </div>
  );
}

// ---------------------------------------------------------------------------------------------

const STREAMING = /(^|\.)(youtube\.com|youtu\.be|soundcloud\.com|spotify\.com|music\.apple\.com|tiktok\.com|instagram\.com)$/i;

function LinkImport({ canTab, onDone, onTab, onMic }: { canTab: boolean; onDone: (f: File) => void; onTab: () => void; onMic: () => void }) {
  const [url, setUrl] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  let host = '';
  try { host = new URL(url).hostname; } catch {}
  const streaming = STREAMING.test(host);

  async function go(e: React.FormEvent) {
    e.preventDefault();
    if (streaming || !url) return;
    setBusy(true); setErr('');
    const name = decodeURIComponent(new URL(url).pathname.split('/').pop() || 'Link sound') || 'Link sound';
    try {
      let res: Response | null = null;
      try { res = await fetch(url); } catch { /* blocked by CORS: go through our worker */ }
      if (!res?.ok) {
        res = await fetch(`/api/fetch?url=${encodeURIComponent(url)}`);
        if (!res.ok) throw new Error(res.status === 404 ? 'Link import only works on the deployed app.' : await res.text());
      }
      const blob = await res.blob();
      if (/text\/html/.test(blob.type)) throw new Error('That link is a web page, not an audio or video file.');
      onDone(new File([blob], name, { type: blob.type }));
    } catch (e) {
      setErr((e as Error).message || 'Could not download that link.');
    }
    setBusy(false);
  }

  return (
    <form onSubmit={go} className="flex flex-col gap-4">
      <input value={url} onChange={(e) => setUrl(e.target.value.trim())} inputMode="url" autoFocus placeholder="https://…/sound.mp3"
        className="h-12 px-4 rounded-xl bg-zinc-800 outline-none focus:ring-2 ring-white/20 text-base" />

      {streaming ? (
        <div className="rounded-2xl bg-zinc-800/60 p-4 text-sm text-zinc-300 flex flex-col gap-3">
          <p>{host.replace(/^www\./, '')} doesn’t allow downloading its audio. Play it and record it instead:</p>
          <div className="flex gap-2">
            {canTab && <button type="button" onClick={onTab} className="h-10 px-4 rounded-full bg-white text-black text-sm font-medium">Record a tab</button>}
            <button type="button" onClick={onMic} className="h-10 px-4 rounded-full bg-zinc-700 text-sm">Record with mic</button>
          </div>
        </div>
      ) : (
        <button disabled={!url || busy} className="h-12 rounded-xl bg-white text-black font-semibold disabled:opacity-40">
          {busy ? 'Downloading…' : 'Get sound'}
        </button>
      )}
      {err && <p className="text-sm text-rose-400">{err}</p>}
      <p className="text-xs text-zinc-500">Works with direct links to audio or video files (archive.org, Freesound previews, your own Drive/Dropbox direct links).</p>
    </form>
  );
}
