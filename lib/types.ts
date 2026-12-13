export type Source = {
  id: string; name: string; kind: 'audio' | 'video'; projectId?: string;
  blob?: Blob; // original file (kept for video preview)
  pcm?: { sr: number; ch: ArrayBuffer[] }; // decoded 16-bit audio, so reloads never need to decode again
};

export type Sample = {
  id: string;
  sourceId: string;
  name: string;
  start: number; // seconds into source
  end: number;
  color: string;
  gain: number;
  fx?: Partial<Fx>; // older samples have none → defaults
  projectId?: string; // project it was made in (the library itself is shared)
};

export type Fx = {
  semis: number; // pitch, -24..24 semitones
  cents: number; // fine tune, -100..100
  speed: number; // 0.5..2, playback speed
  tape: boolean; // true: pitch and speed move together (classic sampler / vinyl). false: independent
  reverse: boolean;
  filter: 'off' | 'lowpass' | 'highpass';
  cutoff: number; // Hz
  q: number;
  drive: number; // 0..1
  pan: number; // -1..1
  attack: number; // seconds
  release: number; // seconds
  delay: number; // send 0..1
  delayTime: number; // seconds
  reverb: number; // send 0..1
  choke: boolean; // a new hit cuts the previous one (hats, vocals)
};

export const DEFAULT_FX: Fx = {
  semis: 0, cents: 0, speed: 1, tape: false, reverse: false, filter: 'off', cutoff: 2000, q: 1, drive: 0, pan: 0,
  attack: 0.002, release: 0.01, delay: 0, delayTime: 0.25, reverb: 0, choke: false,
};

// Samples made before the speed control existed were transposed tape-style; keep them sounding the same.
export const fxOf = (s: { fx?: Partial<Fx> }): Fx => ({ ...DEFAULT_FX, ...(s.fx?.semis && s.fx.tape === undefined ? { tape: true } : {}), ...s.fx });

export type SceneEvent = { t: number; sampleId: string; pad: number; semis?: number }; // semis: keys mode

export type Scene = {
  id: string;
  name: string;
  createdAt: number;
  duration: number;
  events: SceneEvent[];
  projectId?: string;
};

export const PAD_COUNT = 16;

export const COLORS = ['#f43f5e', '#f97316', '#eab308', '#22c55e', '#06b6d4', '#3b82f6', '#a855f7', '#ec4899'];

export const PAD_KEYS = ['1', '2', '3', '4', 'q', 'w', 'e', 'r', 'a', 's', 'd', 'f', 'z', 'x', 'c', 'v'];

export const uid = () => Math.random().toString(36).slice(2, 10) + Date.now().toString(36);

export const STEPS = 16;
export type Pattern = Record<number, boolean[]>; // pad index -> 16 steps
export type Settings = { bpm: number; click: boolean; snap: boolean };
export const DEFAULT_SETTINGS: Settings = { bpm: 90, click: true, snap: true };

// ---- projects ----
// A project is one song or one setup. Beat projects: 16 pads + sequencer + scenes.
// Soundboards: unlimited pads in collapsible groups (e.g. a Discord board).
export type Group = { id: string; name: string; collapsed: boolean; items: string[] }; // items: sample ids
export type Project = {
  id: string;
  name: string;
  kind: 'beat' | 'board';
  createdAt: number;
  updatedAt: number;
  pads: (string | null)[];
  pattern: Pattern;
  settings: Settings;
  groups: Group[];
};
export type Target = { pad?: number | null; group?: string | null }; // where a new sample lands

export const newProject = (kind: Project['kind'], name: string, base?: Partial<Project>): Project => ({
  id: uid(), name, kind, createdAt: Date.now(), updatedAt: Date.now(),
  pads: Array(PAD_COUNT).fill(null), pattern: {}, settings: DEFAULT_SETTINGS,
  groups: kind === 'board' ? [{ id: uid(), name: 'Favourites', collapsed: false, items: [] }] : [],
  ...base,
});

export type Routing = { outputId: string; monitor: boolean; mic: boolean; micId: string }; // outputId '' = normal speakers
export const DEFAULT_ROUTING: Routing = { outputId: '', monitor: true, mic: false, micId: '' };
