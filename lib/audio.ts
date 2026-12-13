import { fxOf, type Fx, type Sample, type Scene } from './types';
import { slice, stretch } from './dsp';
export { peaks } from './dsp';

let ctx: AudioContext | null = null;
const buffers = new Map<string, AudioBuffer>(); // sourceId -> decoded audio

let master: GainNode | null = null; // everything you play goes through here, so it can be sent elsewhere (Discord)

export function audioCtx() {
  if (!ctx) {
    ctx = new (window.AudioContext || (window as any).webkitAudioContext)({ latencyHint: 'interactive' });
    master = ctx.createGain();
    master.connect(ctx.destination);
  }
  if (ctx.state === 'suspended') ctx.resume();
  return ctx;
}

/** Output node for a context: the routable master bus live, plain destination when rendering offline. */
const bus = (c: BaseAudioContext): AudioNode => (c === ctx && master ? master : c.destination);

const SR = 44100;

/** Decode with a throwaway offline context, so it never depends on the live (maybe suspended) one. */
function nativeDecode(data: ArrayBuffer): Promise<AudioBuffer> {
  const C = window.OfflineAudioContext || (window as any).webkitOfflineAudioContext;
  const c = new C(2, 1, SR);
  return new Promise((res, rej) => {
    // callback form works on older Safari; the promise form is caught too
    const p = c.decodeAudioData(data, res, rej);
    if (p && typeof (p as Promise<AudioBuffer>).catch === 'function') (p as Promise<AudioBuffer>).catch(rej);
  });
}

/** Decode any audio/video file into an AudioBuffer (native first, then the demuxer for .mov and friends). */
export async function decodeFile(blob: Blob): Promise<AudioBuffer> {
  try {
    return await nativeDecode(await blob.arrayBuffer());
  } catch {
    return await demuxDecode(blob);
  }
}

/** Compact 16-bit copy of decoded audio, stored with the source so reloads never decode again. */
export type Pcm = { sr: number; ch: ArrayBuffer[] };
export function toPcm(buf: AudioBuffer): Pcm {
  const ch: ArrayBuffer[] = [];
  for (let c = 0; c < Math.min(2, buf.numberOfChannels); c++) {
    const f = buf.getChannelData(c), i16 = new Int16Array(f.length);
    for (let i = 0; i < f.length; i++) { const v = Math.max(-1, Math.min(1, f[i])); i16[i] = v < 0 ? v * 0x8000 : v * 0x7fff; }
    ch.push(i16.buffer);
  }
  return { sr: buf.sampleRate, ch };
}
function fromPcm(p: Pcm) {
  const len = p.ch[0].byteLength / 2;
  const out = new AudioBuffer({ numberOfChannels: p.ch.length, length: Math.max(1, len), sampleRate: p.sr });
  p.ch.forEach((ab, c) => {
    const i16 = new Int16Array(ab), f = out.getChannelData(c);
    for (let i = 0; i < len; i++) f[i] = i16[i] / 0x8000;
  });
  return out;
}

/** Make a source playable. Returns the decoded buffer (and fresh PCM if it had to decode). */
export async function loadSource(src: { id: string; blob?: Blob; pcm?: Pcm }) {
  if (buffers.has(src.id)) return { buf: buffers.get(src.id)!, pcm: null };
  if (src.pcm) {
    const buf = fromPcm(src.pcm);
    buffers.set(src.id, buf);
    return { buf, pcm: null };
  }
  if (!src.blob) throw new Error('The original file is missing. Delete it and import it again.');
  const buf = await decodeFile(src.blob);
  buffers.set(src.id, buf);
  return { buf, pcm: toPcm(buf) };
}

/** Fallback: demux with mediabunny (MOV/MP4/MKV/WebM…) and decode via WebCodecs. Loaded only when needed. */
async function demuxDecode(blob: Blob) {
  const { Input, BlobSource, ALL_FORMATS, AudioBufferSink } = await import('mediabunny');
  const input = new Input({ source: new BlobSource(blob), formats: ALL_FORMATS });
  const tracks = await input.getAudioTracks();
  if (!tracks.length) throw new Error('This file has no audio track.');
  // iPhone spatial-audio videos can carry an undecodable track next to a normal AAC one — take the first that works
  let track = null;
  for (const t of tracks) if (await t.canDecode()) { track = t; break; }
  if (!track) throw new Error(`This browser can't decode ${tracks[0].codec ?? 'this'} audio.`);
  const parts: AudioBuffer[] = [];
  for await (const { buffer } of new AudioBufferSink(track).buffers()) parts.push(buffer);
  if (!parts.length) throw new Error('No audio found in this file.');
  const { sampleRate, numberOfChannels } = parts[0];
  const out = new AudioBuffer({ numberOfChannels, length: parts.reduce((n, p) => n + p.length, 0), sampleRate });
  for (let c = 0, o = 0; c < numberOfChannels; c++, o = 0)
    for (const p of parts) { out.getChannelData(c).set(p.getChannelData(Math.min(c, p.numberOfChannels - 1)), o); o += p.length; }
  return out;
}

export const getBuffer = (sourceId: string) => buffers.get(sourceId);
export const forgetBuffer = (sourceId: string) => buffers.delete(sourceId);

type Voice = { src: AudioBufferSourceNode; out: AudioNode[] };
const active = new Set<Voice>();
const lastVoice = new Map<string, Voice>(); // for choke
const bySample = new Map<string, Set<Voice>>(); // for soundboard tap-to-stop
const reverbs = new WeakMap<BaseAudioContext, ConvolverNode>();

// Prepared buffers: the clipped region, reversed and/or time-stretched as needed. Small LRU cache.
const prepared = new Map<string, AudioBuffer>();
function prepare(s: Sample, f: Fx, buf: AudioBuffer) {
  const k = stretchFactor(f);
  const key = `${s.sourceId}:${s.start}:${s.end}:${f.reverse}:${k.toFixed(4)}`;
  let out = prepared.get(key);
  if (out) { prepared.delete(key); prepared.set(key, out); return out; } // refresh LRU position
  out = stretch(slice(buf, s.start, s.end, f.reverse), k);
  prepared.set(key, out);
  if (prepared.size > 48) prepared.delete(prepared.keys().next().value!);
  return out;
}

// Pitch comes from playback rate. In non-tape mode the audio is pre-stretched so the length follows `speed` only.
const pitchRatio = (f: Fx) => Math.pow(2, (f.semis + f.cents / 100) / 12);
const stretchFactor = (f: Fx) => (f.tape ? 1 : pitchRatio(f) / f.speed);
const baseRate = (f: Fx) => (f.tape ? f.speed * pitchRatio(f) : pitchRatio(f));

/** Warm the cache so the first tap doesn't stall on a time-stretch. */
export function warm(s: Sample) {
  const buf = buffers.get(s.sourceId);
  if (buf) prepare(s, fxOf(s), buf);
}

/** One shared reverb per context, generated impulse (no asset files). */
function reverbBus(c: BaseAudioContext) {
  if (!reverbs.has(c)) {
    const len = Math.floor(c.sampleRate * 2.2), ir = c.createBuffer(2, len, c.sampleRate);
    for (let ch = 0; ch < 2; ch++) {
      const d = ir.getChannelData(ch);
      for (let i = 0; i < len; i++) d[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / len, 3);
    }
    const conv = c.createConvolver();
    conv.buffer = ir;
    conv.connect(bus(c));
    reverbs.set(c, conv);
  }
  return reverbs.get(c)!;
}

const driveCurve = (amt: number) => {
  const k = amt * 60, n = 1024, curve = new Float32Array(n);
  for (let i = 0; i < n; i++) { const x = (i / (n - 1)) * 2 - 1; curve[i] = ((1 + k) * x) / (1 + k * Math.abs(x)); }
  return curve;
};

/** Real-time length of a sample after pitch/speed. extraSemis (keys mode) is tape-style. */
export const voiceLength = (s: Sample, extraSemis = 0) => {
  const f = fxOf(s);
  return (Math.max(0.01, s.end - s.start) * stretchFactor(f)) / baseRate(f) / Math.pow(2, extraSemis / 12);
};

/** Play a sample now (or at `when`) through its effect chain. */
export function playSample(s: Sample, when = 0, c: BaseAudioContext = audioCtx(), extraSemis = 0) {
  const buf = buffers.get(s.sourceId);
  if (!buf) return null;
  const f = fxOf(s);
  const t = when || c.currentTime;
  const dur = voiceLength(s, extraSemis);

  const src = c.createBufferSource();
  src.playbackRate.value = baseRate(f) * Math.pow(2, extraSemis / 12);
  let node: AudioNode = src;
  const chain = (n: AudioNode) => { node.connect(n); node = n; };

  if (f.filter !== 'off') {
    const bq = c.createBiquadFilter();
    bq.type = f.filter; bq.frequency.value = f.cutoff; bq.Q.value = f.q;
    chain(bq);
  }
  if (f.drive > 0) {
    const ws = c.createWaveShaper();
    ws.curve = driveCurve(f.drive); ws.oversample = '2x';
    chain(ws);
  }
  // volume envelope (fade in/out) — kills clicks at clip edges
  const env = c.createGain();
  const a = Math.min(f.attack, dur / 2), r = Math.min(f.release, dur / 2), peak = s.gain * (f.drive > 0 ? 1 / (1 + f.drive) : 1);
  env.gain.setValueAtTime(0, t);
  env.gain.linearRampToValueAtTime(peak, t + a);
  env.gain.setValueAtTime(peak, t + dur - r);
  env.gain.linearRampToValueAtTime(0, t + dur);
  chain(env);
  const pan = c.createStereoPanner();
  pan.pan.value = f.pan;
  chain(pan);
  pan.connect(bus(c));
  const outs: AudioNode[] = [pan];

  if (f.delay > 0) {
    const send = c.createGain(), dl = c.createDelay(2), fb = c.createGain();
    send.gain.value = f.delay; dl.delayTime.value = f.delayTime; fb.gain.value = 0.4;
    pan.connect(send).connect(dl).connect(bus(c));
    dl.connect(fb).connect(dl);
    outs.push(send);
  }
  if (f.reverb > 0) {
    const send = c.createGain();
    send.gain.value = f.reverb;
    pan.connect(send).connect(reverbBus(c));
    outs.push(send);
  }

  src.buffer = prepare(s, f, buf);
  src.start(t);

  if (c === ctx) {
    const v = { src, out: outs };
    const prev = f.choke && lastVoice.get(s.id);
    if (prev) { try { prev.src.stop(t); } catch {} }
    lastVoice.set(s.id, v);
    active.add(v);
    if (!bySample.has(s.id)) bySample.set(s.id, new Set());
    bySample.get(s.id)!.add(v);
    src.onended = () => { bySample.get(s.id)?.delete(v); setTimeout(() => active.delete(v), 3000); }; // keep tails stoppable a bit
  }
  return src;
}

/** Stop every voice of one sample. Returns true if anything was playing. */
export function stopSample(id: string) {
  const set = bySample.get(id);
  if (!set?.size) return false;
  set.forEach((v) => { try { v.src.stop(); } catch {} v.out.forEach((o) => o.disconnect()); active.delete(v); });
  set.clear();
  return true;
}

export function stopAll() {
  bySample.clear();
  active.forEach((v) => {
    try { v.src.stop(); } catch {}
    v.out.forEach((o) => o.disconnect()); // cut delay/reverb tails too
  });
  active.clear();
}

/** Schedule a whole scene from now. Returns a cancel fn. */
export function playScene(scene: Scene, samples: Record<string, Sample>, onPad?: (pad: number) => void) {
  const c = audioCtx();
  const t0 = c.currentTime + 0.05;
  const nodes = scene.events.map((e) => {
    const s = samples[e.sampleId];
    return s ? playSample(s, t0 + e.t, c, e.semis) : null;
  });
  const timers = onPad ? scene.events.map((e) => window.setTimeout(() => onPad(e.pad), e.t * 1000 + 50)) : [];
  return () => {
    timers.forEach(clearTimeout);
    nodes.forEach((n) => { try { n?.stop(); } catch {} });
  };
}

/** Render a scene offline and return a WAV blob. */
export async function renderSceneWav(scene: Scene, samples: Record<string, Sample>) {
  const rate = 44100;
  const tail = Math.max(0, ...scene.events.map((e) => {
    const s = samples[e.sampleId];
    if (!s) return 0;
    const f = fxOf(s);
    return e.t + voiceLength(s, e.semis) + (f.delay || f.reverb ? 2.5 : 0); // let echoes/reverb ring out
  }));
  const len = Math.ceil(Math.max(scene.duration, tail) * rate) + rate / 10;
  const off = new OfflineAudioContext(2, len, rate);
  scene.events.forEach((e) => samples[e.sampleId] && playSample(samples[e.sampleId], e.t || 0.0001, off, e.semis));
  return toWav(await off.startRendering());
}

export function toWav(buf: AudioBuffer) {
  const ch = buf.numberOfChannels, n = buf.length, out = new DataView(new ArrayBuffer(44 + n * ch * 2));
  const w = (o: number, s: string) => [...s].forEach((c, i) => out.setUint8(o + i, c.charCodeAt(0)));
  w(0, 'RIFF'); out.setUint32(4, 36 + n * ch * 2, true); w(8, 'WAVEfmt ');
  out.setUint32(16, 16, true); out.setUint16(20, 1, true); out.setUint16(22, ch, true);
  out.setUint32(24, buf.sampleRate, true); out.setUint32(28, buf.sampleRate * ch * 2, true);
  out.setUint16(32, ch * 2, true); out.setUint16(34, 16, true); w(36, 'data'); out.setUint32(40, n * ch * 2, true);
  const data = Array.from({ length: ch }, (_, i) => buf.getChannelData(i));
  let o = 44;
  for (let i = 0; i < n; i++)
    for (let c = 0; c < ch; c++, o += 2) {
      const v = Math.max(-1, Math.min(1, data[c][i]));
      out.setInt16(o, v < 0 ? v * 0x8000 : v * 0x7fff, true);
    }
  return new Blob([out], { type: 'audio/wav' });
}


/** Metronome blip. */
export function click(when: number, accent: boolean) {
  const c = audioCtx(), o = c.createOscillator(), g = c.createGain();
  o.frequency.value = accent ? 1600 : 1000;
  g.gain.setValueAtTime(0.25, when);
  g.gain.exponentialRampToValueAtTime(0.001, when + 0.04);
  o.connect(g).connect(c.destination);
  o.start(when); o.stop(when + 0.05);
}

/** Look-ahead 16th-note clock. cb gets (step, audioTime). Returns stop fn. */
export function startClock(getBpm: () => number, cb: (step: number, time: number) => void, startAt?: number) {
  const c = audioCtx();
  let next = startAt ?? c.currentTime + 0.05, step = 0;
  const id = window.setInterval(() => {
    while (next < c.currentTime + 0.12) {
      cb(step, next);
      next += 60 / getBpm() / 4;
      step++;
    }
  }, 25);
  return () => clearInterval(id);
}

/** Synthesize a basic drum kit into one WAV (no sample files / licensing). Hits sit 0.5s apart. */
export const KIT = ['Kick', 'Snare', 'Clap', 'Hat', 'Open hat', 'Tom', 'Rim', 'Cowbell'];
export async function makeKitWav() {
  const sr = 44100, gap = 0.5, c = new OfflineAudioContext(1, sr * gap * KIT.length, sr);
  const noise = c.createBuffer(1, sr, sr);
  noise.getChannelData(0).forEach((_, i, d) => (d[i] = Math.random() * 2 - 1));
  const env = (t: number, peak: number, decay: number) => {
    const g = c.createGain();
    g.gain.setValueAtTime(peak, t);
    g.gain.exponentialRampToValueAtTime(0.001, t + decay);
    g.connect(c.destination);
    return g;
  };
  const osc = (type: OscillatorType, t: number, f0: number, f1: number, fall: number, out: AudioNode) => {
    const o = c.createOscillator();
    o.type = type;
    o.frequency.setValueAtTime(f0, t);
    o.frequency.exponentialRampToValueAtTime(f1, t + fall);
    o.connect(out); o.start(t); o.stop(t + gap - 0.01);
  };
  const hiss = (t: number, type: BiquadFilterType, f: number, out: AudioNode, len = gap - 0.01) => {
    const n = c.createBufferSource(), bq = c.createBiquadFilter();
    n.buffer = noise; bq.type = type; bq.frequency.value = f;
    n.connect(bq).connect(out); n.start(t); n.stop(t + len);
  };
  const T = (i: number) => i * gap;
  osc('sine', T(0), 150, 45, 0.12, env(T(0), 1, 0.45));                       // kick
  hiss(T(1), 'highpass', 1200, env(T(1), 0.7, 0.2)); osc('triangle', T(1), 200, 160, 0.05, env(T(1), 0.5, 0.1)); // snare
  for (const d of [0, 0.012, 0.024]) hiss(T(2) + d, 'bandpass', 1500, env(T(2) + d, 0.9, d === 0.024 ? 0.2 : 0.01), 0.3); // clap
  hiss(T(3), 'highpass', 7000, env(T(3), 0.5, 0.05));                          // closed hat
  hiss(T(4), 'highpass', 7000, env(T(4), 0.45, 0.4));                          // open hat
  osc('sine', T(5), 220, 110, 0.25, env(T(5), 0.8, 0.35));                     // tom
  osc('square', T(6), 1700, 1600, 0.02, env(T(6), 0.25, 0.03));                // rim
  const bell = c.createBiquadFilter(); bell.type = 'bandpass'; bell.frequency.value = 800; bell.connect(env(T(7), 0.5, 0.3));
  osc('square', T(7), 540, 540, 0.01, bell); osc('square', T(7), 800, 800, 0.01, bell); // cowbell
  const out = await c.startRendering();
  return { blob: toWav(out), hits: KIT.map((name, i) => ({ name, start: i * gap, end: i * gap + gap - 0.02 })) };
}

// ---- output routing: send pads (plus your mic) to another device, e.g. BlackHole for Discord ----
let streamDest: MediaStreamAudioDestinationNode | null = null;
let monitor: GainNode | null = null;
let sink: HTMLAudioElement | null = null;
let mic: { stream: MediaStream; node: MediaStreamAudioSourceNode; id: string } | null = null;

/** Chrome, Edge and Firefox on desktop can pick an output device. Safari and phones can't. */
export const canRoute = () =>
  typeof window !== 'undefined' && 'setSinkId' in HTMLMediaElement.prototype && !/iPhone|iPad|Android/i.test(navigator.userAgent);

export async function listDevices() {
  let all = await navigator.mediaDevices.enumerateDevices();
  if (!all.some((d) => d.label)) {
    // device names only show after mic permission
    try { (await navigator.mediaDevices.getUserMedia({ audio: true })).getTracks().forEach((t) => t.stop()); } catch {}
    all = await navigator.mediaDevices.enumerateDevices();
  }
  const clean = (k: MediaDeviceKind) => all.filter((d) => d.kind === k && d.deviceId && d.deviceId !== 'default' && d.deviceId !== 'communications');
  return { outputs: clean('audiooutput'), inputs: clean('audioinput') };
}

export async function applyRouting(r: { outputId: string; monitor: boolean; mic: boolean; micId: string }) {
  const c = audioCtx();
  master!.disconnect();
  if (!r.outputId) {
    master!.connect(c.destination);
    sink?.pause();
    stopMic();
    return;
  }
  streamDest ??= c.createMediaStreamDestination();
  monitor ??= c.createGain();
  monitor.disconnect();
  monitor.connect(c.destination);
  monitor.gain.value = r.monitor ? 1 : 0;
  master!.connect(streamDest);
  master!.connect(monitor);
  sink ??= new Audio();
  sink.srcObject = streamDest.stream;
  await (sink as HTMLAudioElement & { setSinkId(id: string): Promise<void> }).setSinkId(r.outputId);
  await sink.play();

  if (r.mic) {
    if (!mic || mic.id !== r.micId) {
      stopMic();
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: { deviceId: r.micId ? { exact: r.micId } : undefined, echoCancellation: true, noiseSuppression: true, autoGainControl: true },
      });
      const node = c.createMediaStreamSource(stream);
      node.connect(streamDest); // mic goes to the output only, never to your own speakers
      mic = { stream, node, id: r.micId };
    }
  } else stopMic();
}

function stopMic() {
  mic?.node.disconnect();
  mic?.stream.getTracks().forEach((t) => t.stop());
  mic = null;
}
