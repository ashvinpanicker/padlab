// Soundbo sound packs: a .zip with pack.json (soundboard clips: name, emoji, volume, file) and media/<sound>.mp3.
// Library zips ("Soundbo library.zip") use the same layout.
import { unzipSync, strFromU8 } from 'fflate';
import { decodeFile, toPcm, type Pcm } from './audio';

export type PackSound = { name: string; gain: number; pcm: Pcm; group: 'clips' | 'other' };
export type ParsedPack = { name: string; sounds: PackSound[]; failed: string[] };

const AUDIO = /\.(mp3|wav|ogg|m4a|aac|flac|webm|opus)$/i;
const base = (f: string) => f.split('/').pop() ?? f;
const stem = (f: string) => base(f).replace(/\.[^.]+$/, '');

/** Unzip and decode a Soundbo pack. Soundboard clips first, then any other sounds the pack carries. */
export async function parsePack(data: ArrayBuffer, onProgress?: (done: number, total: number) => void): Promise<ParsedPack> {
  let files: Record<string, Uint8Array>;
  try { files = unzipSync(new Uint8Array(data)); } catch { throw new Error('That file isn’t a .zip.'); }
  const metaFile = Object.keys(files).find((k) => base(k) === 'pack.json');
  if (!metaFile) throw new Error('That isn’t a Soundbo pack (no pack.json inside).');
  let meta: { name?: string; soundboard?: { name?: string; emoji?: string; volume?: number; file?: string }[] };
  try { meta = JSON.parse(strFromU8(files[metaFile])); } catch { throw new Error('The pack’s pack.json is damaged.'); }

  // media files by their plain name, wherever they sit in the zip
  const media = new Map(Object.keys(files).filter((k) => AUDIO.test(k) && !base(k).startsWith('.')).map((k) => [base(k), k]));
  const todo: { name: string; gain: number; key: string; group: PackSound['group'] }[] = [];
  const used = new Set<string>();
  for (const c of meta.soundboard ?? []) {
    const key = c.file ? media.get(base(c.file)) : undefined;
    if (!key || used.has(key)) continue;
    used.add(key);
    todo.push({ name: [c.emoji, c.name || stem(key)].filter(Boolean).join(' '), gain: Math.max(0, Math.min(100, c.volume ?? 100)) / 100, key, group: 'clips' });
  }
  for (const key of media.values()) if (!used.has(key)) todo.push({ name: stem(key), gain: 1, key, group: 'other' });
  if (!todo.length) throw new Error('This pack has no sounds in it.');

  const sounds: PackSound[] = [], failed: string[] = [];
  for (const [i, t] of todo.entries()) {
    onProgress?.(i, todo.length);
    try {
      const bytes = files[t.key];
      const buf = await decodeFile(new Blob([bytes.slice().buffer]));
      sounds.push({ name: t.name.slice(0, 40), gain: t.gain, pcm: toPcm(buf), group: t.group });
    } catch {
      failed.push(t.name);
    }
  }
  onProgress?.(todo.length, todo.length);
  return { name: String(meta.name || 'Soundbo pack').slice(0, 40), sounds, failed };
}

/** Fetch a pack from a share link (Drive, Dropbox, any https .zip) through our Worker. */
export async function fetchPack(url: string) {
  const res = await fetch(`/api/pack?url=${encodeURIComponent(url)}`);
  if (!res.ok) throw new Error(res.status === 404 ? 'Link import only works on the deployed app.' : await res.text());
  return res.arrayBuffer();
}
