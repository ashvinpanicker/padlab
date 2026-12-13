'use client';
import { useEffect, useState } from 'react';
import { canRoute, listDevices } from '@/lib/audio';
import type { Studio } from '@/lib/useStudio';
import Sheet from './Sheet';
import { Group, Toggle } from './ui';

/** Small header button + sheet for sending PadLab into a voice app (Discord via BlackHole). Desktop only. */
export default function Output({ s }: { s: Studio }) {
  const [show, setShow] = useState(false);
  const [open, setOpen] = useState(false);
  useEffect(() => setShow(canRoute()), []);
  if (!show) return null;
  const on = !!s.routing.outputId;
  return (
    <>
      <button onClick={() => setOpen(true)} aria-label="Audio output"
        className={`relative grid place-items-center size-9 rounded-full ${on ? 'bg-indigo-500 text-white' : 'bg-zinc-800 text-zinc-300'}`}>
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.8} strokeLinecap="round" strokeLinejoin="round" className="size-4">
          <path d="M11 5 6 9H3v6h3l5 4V5Zm5 4a4 4 0 0 1 0 6m3-9a8 8 0 0 1 0 12" />
        </svg>
      </button>
      <Sheet open={open} onClose={() => setOpen(false)} title="Audio output">
        {open && <OutputPanel s={s} />}
      </Sheet>
    </>
  );
}

function OutputPanel({ s }: { s: Studio }) {
  const [devs, setDevs] = useState<{ outputs: MediaDeviceInfo[]; inputs: MediaDeviceInfo[] } | null>(null);
  const [err, setErr] = useState('');
  const r = s.routing;
  useEffect(() => { listDevices().then(setDevs).catch(() => setErr('Could not list audio devices.')); }, []);

  const apply = async (patch: Partial<typeof r>) => {
    setErr('');
    try { await s.setRouting({ ...r, ...patch }); }
    catch { setErr('That device could not be used. Is it still connected?'); }
  };
  const cable = devs?.outputs.find((d) => /blackhole|vb-?cable|loopback/i.test(d.label));
  const select = 'w-full h-11 px-3 rounded-xl bg-zinc-900 text-sm outline-none focus:ring-2 ring-white/15';

  return (
    <div className="flex flex-col gap-6">
      <Group title="Send pads to">
        <select className={select} value={r.outputId} onChange={(e) => apply({ outputId: e.target.value })}>
          <option value="">This computer (normal)</option>
          {devs?.outputs.map((d) => <option key={d.deviceId} value={d.deviceId}>{d.label || 'Output device'}</option>)}
        </select>
        {!r.outputId && cable && (
          <button onClick={() => apply({ outputId: cable.deviceId })} className="h-10 rounded-xl bg-indigo-500 text-white text-sm font-medium">
            Use {cable.label.replace(/\s*\(.*\)$/, '')} for Discord
          </button>
        )}
        {r.outputId && (
          <>
            <Toggle label="Hear pads here too" hint="Plays on your speakers or headphones as well" on={r.monitor} onChange={(v) => apply({ monitor: v })} />
            <Toggle label="Mix in my mic" hint="So Discord hears your voice and the pads together" on={r.mic} onChange={(v) => apply({ mic: v })} />
            {r.mic && (
              <select className={select} value={r.micId} onChange={(e) => apply({ micId: e.target.value })}>
                <option value="">Default mic</option>
                {devs?.inputs.filter((d) => !/blackhole|vb-?cable/i.test(d.label)).map((d) => <option key={d.deviceId} value={d.deviceId}>{d.label || 'Microphone'}</option>)}
              </select>
            )}
          </>
        )}
        {err && <p className="text-sm text-rose-400">{err}</p>}
      </Group>

      <details className="group rounded-2xl bg-zinc-800/40 border border-white/5 p-4 open:pb-5" open={!cable}>
        <summary className="cursor-pointer list-none flex items-center justify-between text-sm font-medium">
          Discord on Mac: one-time setup <span className="text-zinc-500 text-[10px] group-open:rotate-180 transition-transform">▼</span>
        </summary>
        <ol className="mt-4 flex flex-col gap-3 text-sm text-zinc-300 list-decimal pl-5 marker:text-zinc-500">
          <li>Install <b>BlackHole 2ch</b> (free) from existential.audio, or run <code className="text-xs bg-zinc-900 px-1.5 py-0.5 rounded">brew install blackhole-2ch</code>. Restart Chrome.</li>
          <li>Here: send pads to <b>BlackHole 2ch</b>, turn on <b>Mix in my mic</b>.</li>
          <li>Discord → Settings → Voice &amp; Video: set <b>Input Device</b> to <b>BlackHole 2ch</b>.</li>
          <li>In the same screen, turn off <b>Noise Suppression</b>, <b>Echo Cancellation</b> and <b>Automatic Gain Control</b>, or music gets cut up.</li>
          <li>Use <b>Voice Activity</b> rather than push-to-talk, or sounds only go through while you hold the key.</li>
        </ol>
        <p className="mt-3 text-xs text-zinc-500">Keep this tab open while you're in the call. Works in Chrome, Edge and Firefox.</p>
      </details>
    </div>
  );
}
