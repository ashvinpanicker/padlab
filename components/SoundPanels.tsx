'use client';
import { DEFAULT_FX, type Fx } from '@/lib/types';
import { Chip, Group, Segmented, Slider, Stepper, Toggle } from './ui';

type P = { fx: Fx; set: (p: Partial<Fx>) => void };

const pct = (v: number) => `${Math.round(v * 100)}%`;
const ms = (v: number) => (v >= 1 ? `${v.toFixed(2)}s` : `${Math.round(v * 1000)}ms`);
const toHz = (v: number) => Math.round(20 * Math.pow(1000, v)); // slider 0..1 ↔ 20Hz..20kHz (log)
const fromHz = (hz: number) => Math.log(hz / 20) / Math.log(1000);

/** Pitch, speed and playback behaviour. */
export function SoundPanel({ fx, set, gain, setGain }: P & { gain: number; setGain: (v: number) => void }) {
  return (
    <div className="flex flex-col gap-6">
      <Group title="Pitch" hint={fx.tape ? 'Moves speed too' : 'Speed stays the same'}>
        <Stepper value={fx.semis} steps={[1, 12]} fmt={(v) => `${v > 0 ? '+' : ''}${v} st`}
          onChange={(v) => set({ semis: Math.max(-24, Math.min(24, v)) })} />
        <Slider label="Fine" value={fx.cents} min={-100} max={100} step={1} fmt={(v) => `${v > 0 ? '+' : ''}${v}¢`}
          onChange={(v) => set({ cents: v })} onReset={() => set({ cents: 0 })} />
      </Group>

      <Group title="Speed" hint={fx.tape ? 'Moves pitch too' : 'Pitch stays the same'}>
        <div className="flex gap-1.5 overflow-x-auto -mx-1 px-1">
          {[0.5, 0.75, 1, 1.25, 1.5, 2].map((v) => (
            <Chip key={v} on={Math.abs(fx.speed - v) < 0.001} onClick={() => set({ speed: v })}>{v}×</Chip>
          ))}
        </div>
        <Slider label="Speed" value={fx.speed} min={0.5} max={2} step={0.01} fmt={(v) => `${v.toFixed(2)}×`}
          onChange={(v) => set({ speed: v })} onReset={() => set({ speed: 1 })} />
        <Toggle label="Tape mode" hint="Pitch and speed move together, like slowing a record" on={fx.tape} onChange={(v) => set({ tape: v })} />
      </Group>

      <Group title="Playback">
        <Slider label="Volume" value={gain} min={0} max={4} step={0.05} fmt={pct} onChange={setGain} onReset={() => setGain(1)} />
        <Toggle label="Reverse" on={fx.reverse} onChange={(v) => set({ reverse: v })} />
        <Toggle label="Choke" hint="A new hit cuts off the last one (hats, vocal chops)" on={fx.choke} onChange={(v) => set({ choke: v })} />
      </Group>
    </div>
  );
}

const PRESETS: { name: string; fx: Partial<Fx> }[] = [
  { name: 'Clean', fx: {} },
  { name: 'Lo-fi', fx: { filter: 'lowpass', cutoff: 1800, drive: 0.3 } },
  { name: 'Slowed + reverb', fx: { speed: 0.8, tape: true, reverb: 0.4 } },
  { name: 'Nightcore', fx: { speed: 1.25, tape: true } },
  { name: 'Telephone', fx: { filter: 'highpass', cutoff: 900, q: 4, drive: 0.5 } },
  { name: 'Dub echo', fx: { delay: 0.5, delayTime: 0.375, reverb: 0.2 } },
  { name: 'Ghost', fx: { reverse: true, reverb: 0.6 } },
  { name: 'Chipmunk', fx: { semis: 12 } },
];

/** Colour and space effects. */
export function EffectsPanel({ fx, set, setAll }: P & { setAll: (f: Fx) => void }) {
  return (
    <div className="flex flex-col gap-6">
      <section className="flex flex-col gap-3">
        <h3 className="text-[13px] font-medium text-zinc-300">Presets</h3>
        <div className="flex gap-1.5 overflow-x-auto -mx-5 px-5 pb-1">
          {PRESETS.map((p) => <Chip key={p.name} onClick={() => setAll({ ...DEFAULT_FX, ...p.fx })}>{p.name}</Chip>)}
        </div>
      </section>

      <Group title="Tone">
        <Segmented value={fx.filter} onChange={(v) => set({ filter: v })}
          options={[{ id: 'off', label: 'No filter' }, { id: 'lowpass', label: 'Low-pass' }, { id: 'highpass', label: 'High-pass' }]} />
        {fx.filter !== 'off' && (
          <>
            <Slider label="Cutoff" value={fromHz(fx.cutoff)} min={0} max={1} step={0.005}
              fmt={() => (fx.cutoff >= 1000 ? `${(fx.cutoff / 1000).toFixed(1)}k` : `${fx.cutoff}`) + 'Hz'} onChange={(v) => set({ cutoff: toHz(v) })} />
            <Slider label="Reso" value={fx.q} min={0.5} max={15} step={0.1} fmt={(v) => v.toFixed(1)} onChange={(v) => set({ q: v })} />
          </>
        )}
        <Slider label="Drive" value={fx.drive} min={0} max={1} step={0.01} fmt={pct} onChange={(v) => set({ drive: v })} onReset={() => set({ drive: 0 })} />
      </Group>

      <Group title="Space">
        <Slider label="Pan" value={fx.pan} min={-1} max={1} step={0.05} onReset={() => set({ pan: 0 })}
          fmt={(v) => (Math.abs(v) < 0.01 ? 'C' : v < 0 ? `L${Math.round(-v * 100)}` : `R${Math.round(v * 100)}`)} onChange={(v) => set({ pan: v })} />
        <Slider label="Echo" value={fx.delay} min={0} max={1} step={0.01} fmt={pct} onChange={(v) => set({ delay: v })} />
        {fx.delay > 0 && (
          <Slider label="Echo time" value={fx.delayTime} min={0.05} max={1} step={0.005} fmt={ms} onChange={(v) => set({ delayTime: v })} />
        )}
        <Slider label="Reverb" value={fx.reverb} min={0} max={1} step={0.01} fmt={pct} onChange={(v) => set({ reverb: v })} />
      </Group>
    </div>
  );
}

export const fadeFmt = ms;
