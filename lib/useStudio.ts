'use client';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { db } from './db';
import {
  KIT, applyRouting, audioCtx, click, forgetBuffer, loadSource, makeKitWav, playScene, playSample, startClock, stopSample, warm,
} from './audio';
import {
  COLORS, DEFAULT_ROUTING, DEFAULT_SETTINGS, PAD_COUNT, STEPS, newProject, uid,
  type Group, type Pattern, type Project, type Routing, type Sample, type Scene, type SceneEvent, type Settings, type Source, type Target,
} from './types';
import type { ParsedPack } from './packs';

const EMPTY_PADS: (string | null)[] = Array(PAD_COUNT).fill(null);
const errText = (e: unknown) => (e as Error)?.message || 'This file could not be read.';

export function useStudio() {
  // shared library
  const [sources, setSources] = useState<Source[]>([]);
  const [samples, setSamples] = useState<Sample[]>([]);
  const [allScenes, setScenes] = useState<Scene[]>([]);
  // projects
  const [projects, setProjects] = useState<Project[]>([]);
  const [currentId, setCurrentId] = useState('');
  const [ready, setReady] = useState(false);
  const [hits, setHits] = useState<number[]>(Array(PAD_COUNT).fill(0));
  const [routing, setRoutingState] = useState<Routing>(DEFAULT_ROUTING);
  const [notice, setNotice] = useState(''); // short page-level message that survives project switches
  // per-source load state, so the UI can show loading / errors instead of silently failing
  const [status, setStatus] = useState<Record<string, { state: 'loading' | 'ready' | 'error'; error?: string }>>({});
  const setSt = (id: string, state: 'loading' | 'ready' | 'error', error?: string) => setStatus((x) => ({ ...x, [id]: { state, error } }));

  const project = projects.find((p) => p.id === currentId) ?? projects[0];
  const pads = project?.pads ?? EMPTY_PADS;
  const pattern = project?.pattern ?? {};
  const settings = project?.settings ?? DEFAULT_SETTINGS;
  const groups = project?.groups ?? [];
  const scenes = useMemo(() => allScenes.filter((s) => s.projectId === project?.id), [allScenes, project?.id]);

  // recording
  const [recording, setRecording] = useState(false);
  const recStart = useRef(0);
  const recEvents = useRef<SceneEvent[]>([]);

  // scene playback
  const [playingId, setPlayingId] = useState<string | null>(null);
  const cancel = useRef<(() => void) | null>(null);

  const byId = useMemo(() => Object.fromEntries(samples.map((s) => [s.id, s])), [samples]);

  // sequencer, keys mode
  const [seqStep, setSeqStep] = useState<number | null>(null);
  const [keysPad, setKeysPad] = useState<number | null>(null);
  const lastPad = useRef<number | null>(null);
  const clocks = useRef<{ rec?: () => void; seq?: () => void }>({});

  // the clock callback runs outside React renders, so it reads the latest state through refs
  const live = useRef({ pads, byId, pattern, settings });
  live.current = { pads, byId, pattern, settings };

  // ---- load + one-time migration from the single-set version ----
  useEffect(() => {
    (async () => {
      const [src, smp, scn, prj, cur, rt] = await Promise.all([
        db.all<Source>('sources'), db.all<Sample>('samples'), db.all<Scene>('scenes'), db.all<Project>('projects'),
        db.get<string>('meta', 'current'), db.get<Routing>('meta', 'routing'),
      ]);
      let list = prj;
      if (!list.length) {
        const [oldPads, oldPattern, oldSettings] = await Promise.all([
          db.get<(string | null)[]>('meta', 'pads'), db.get<Pattern>('meta', 'pattern'), db.get<Settings>('meta', 'settings'),
        ]);
        const first = newProject('beat', smp.length ? 'My first set' : 'Untitled beat', {
          pads: oldPads ?? EMPTY_PADS, pattern: oldPattern ?? {}, settings: { ...DEFAULT_SETTINGS, ...oldSettings },
        });
        list = [first];
        await db.put('projects', first.id, first);
        for (const x of scn) if (!x.projectId) { x.projectId = first.id; await db.put('scenes', x.id, x); }
        for (const x of smp) if (!x.projectId) { x.projectId = first.id; await db.put('samples', x.id, x); }
        for (const x of src) if (!x.projectId) { x.projectId = first.id; await db.put('sources', x.id, x); }
      }
      list.sort((a, b) => b.updatedAt - a.updatedAt);
      setSources(src); setSamples(smp); setScenes(scn.sort((a, b) => b.createdAt - a.createdAt));
      setProjects(list);
      setCurrentId(list.some((p) => p.id === cur) ? cur! : list[0].id);
      if (rt) setRoutingState({ ...DEFAULT_ROUTING, ...rt });
      setReady(true);
      // load one at a time (decoding big videos in parallel can stall phones); stored PCM loads instantly
      setStatus(Object.fromEntries(src.map((x) => [x.id, { state: 'loading' as const }])));
      for (const x of src) {
        try {
          const { pcm } = await loadSource(x);
          if (pcm) await db.put('sources', x.id, { ...x, pcm }); // self-heal: next reload skips decoding
          setSt(x.id, 'ready');
        } catch (e) {
          setSt(x.id, 'error', errText(e));
        }
      }
    })();
  }, []);

  // ---- project helpers ----
  const updateProject = useCallback((id: string, fn: (p: Project) => Project) => {
    setProjects((ps) => ps.map((p) => {
      if (p.id !== id) return p;
      const n = { ...fn(p), updatedAt: Date.now() };
      db.put('projects', n.id, n);
      return n;
    }));
  }, []);
  const updateCurrent = (fn: (p: Project) => Project) => project && updateProject(project.id, fn);
  const updateAll = (fn: (p: Project) => Project) => projects.forEach((p) => updateProject(p.id, fn));

  function openProject(id: string) {
    stopSeq(); stopScene(); setKeysPad(null);
    setCurrentId(id);
    db.put('meta', 'current', id);
  }
  async function createProject(kind: Project['kind'], name?: string) {
    const n = projects.filter((p) => p.kind === kind).length + 1;
    const p = newProject(kind, name ?? (kind === 'beat' ? `Beat ${n}` : `Soundboard ${n}`));
    await db.put('projects', p.id, p);
    setProjects((x) => [p, ...x]);
    openProject(p.id);
    return p;
  }
  const renameProject = (id: string, name: string) => updateProject(id, (p) => ({ ...p, name }));
  async function duplicateProject(id: string) {
    const src = projects.find((p) => p.id === id);
    if (!src) return;
    const copy: Project = { ...structuredClone(src), id: uid(), name: `${src.name} copy`, createdAt: Date.now(), updatedAt: Date.now() };
    copy.groups = copy.groups.map((g) => ({ ...g, id: uid() }));
    await db.put('projects', copy.id, copy);
    const copiedScenes = allScenes.filter((x) => x.projectId === id).map((x) => ({ ...x, id: uid(), projectId: copy.id }));
    await Promise.all(copiedScenes.map((x) => db.put('scenes', x.id, x)));
    setScenes((x) => [...copiedScenes, ...x]);
    setProjects((x) => [copy, ...x]);
  }
  async function deleteProject(id: string) {
    const dead = allScenes.filter((x) => x.projectId === id);
    await Promise.all([db.del('projects', id), ...dead.map((x) => db.del('scenes', x.id))]);
    setScenes((x) => x.filter((y) => y.projectId !== id));
    const rest = projects.filter((p) => p.id !== id);
    setProjects(rest);
    if (id === project?.id) rest.length ? openProject(rest[0].id) : await createProject('beat');
  }

  const savePads = (p: (string | null)[]) => updateCurrent((x) => ({ ...x, pads: p }));
  const flash = (pad: number) => setHits((h) => h.map((v, i) => (i === pad ? v + 1 : v)));
  const setSettings = (p: Partial<Settings>) => updateCurrent((x) => ({ ...x, settings: { ...x.settings, ...p } }));
  const setPattern = (p: Pattern) => updateCurrent((x) => ({ ...x, pattern: p }));
  const toggleStep = (pad: number, step: number) => {
    const row = [...(pattern[pad] ?? Array(STEPS).fill(false))];
    row[step] = !row[step];
    setPattern({ ...pattern, [pad]: row });
  };

  // ---- soundboard groups ----
  const setGroups = (fn: (g: Group[]) => Group[]) => updateCurrent((x) => ({ ...x, groups: fn(x.groups) }));
  const addGroup = (name = `Group ${groups.length + 1}`) => { const g = { id: uid(), name, collapsed: false, items: [] }; setGroups((gs) => [...gs, g]); return g.id; };
  const renameGroup = (id: string, name: string) => setGroups((gs) => gs.map((g) => (g.id === id ? { ...g, name } : g)));
  const toggleGroup = (id: string) => setGroups((gs) => gs.map((g) => (g.id === id ? { ...g, collapsed: !g.collapsed } : g)));
  const removeGroup = (id: string) => setGroups((gs) => gs.filter((g) => g.id !== id));
  const moveGroup = (id: string, dir: -1 | 1) => setGroups((gs) => {
    const i = gs.findIndex((g) => g.id === id), j = i + dir;
    if (i < 0 || j < 0 || j >= gs.length) return gs;
    const n = [...gs]; [n[i], n[j]] = [n[j], n[i]]; return n;
  });
  const addToGroup = (gid: string, ids: string[]) => setGroups((gs) => gs.map((g) => (g.id === gid ? { ...g, collapsed: false, items: [...g.items, ...ids.filter((i) => !g.items.includes(i))] } : g)));
  const removeFromBoard = (sid: string) => setGroups((gs) => gs.map((g) => ({ ...g, items: g.items.filter((i) => i !== sid) })));
  const moveItem = (sid: string, gid: string) => setGroups((gs) => gs.map((g) => ({
    ...g, items: g.id === gid ? (g.items.includes(sid) ? g.items : [...g.items, sid]) : g.items.filter((i) => i !== sid),
  })));
  const shiftItem = (sid: string, dir: -1 | 1) => setGroups((gs) => gs.map((g) => {
    const i = g.items.indexOf(sid), j = i + dir;
    if (i < 0 || j < 0 || j >= g.items.length) return g;
    const items = [...g.items]; [items[i], items[j]] = [items[j], items[i]]; return { ...g, items };
  }));

  /** Put sample ids into the current project: beat → empty pads from `pad`, board → a group. Returns how many were placed. */
  function place(ids: string[], t: Target = {}) {
    if (!project || !ids.length) return 0;
    if (project.kind === 'board') {
      let gid = t.group ?? project.groups[0]?.id;
      if (!gid) gid = addGroup('Sounds');
      // updating via setGroups keeps order even if addGroup ran in this same tick
      setGroups((gs) => gs.map((g) => (g.id === gid ? { ...g, collapsed: false, items: [...g.items.filter((i) => !ids.includes(i)), ...ids] } : { ...g, items: g.items.filter((i) => !ids.includes(i)) })));
      return ids.length;
    }
    const next = [...project.pads];
    let k = 0;
    if (ids.length === 1 && t.pad != null && t.pad >= 0) { next[t.pad] = ids[0]; k = 1; }
    else for (let n = 0; n < next.length && k < ids.length; n++) {
      const i = ((t.pad ?? 0) + n) % next.length;
      if (!next[i]) next[i] = ids[k++];
    }
    savePads(next);
    return k;
  }

  // ---- pads ----
  const hitPad = useCallback((pad: number) => {
    const keySample = keysPad !== null && pads[keysPad] ? byId[pads[keysPad]!] : null;
    const id = keySample ? keySample.id : pads[pad];
    const s = id && byId[id];
    const semis = keySample ? pad : 0;
    flash(pad);
    if (!s) return;
    if (!keySample) lastPad.current = pad;
    playSample(s, 0, undefined, semis);
    if (recording) recEvents.current.push({ t: audioCtx().currentTime - recStart.current, sampleId: s.id, pad, ...(semis ? { semis } : {}) });
  }, [pads, byId, recording, keysPad]);

  /** Soundboard tap: play, or stop if it's already playing. Returns true if it started. */
  function toggleSound(id: string) {
    const s = byId[id];
    if (!s) return false;
    if (stopSample(id)) return false;
    playSample(s);
    return true;
  }

  function toggleKeys() {
    if (keysPad !== null) return setKeysPad(null), true;
    const p = lastPad.current;
    if (p === null || !pads[p]) return false;
    setKeysPad(p);
    return true;
  }

  // ---- library ----
  async function addSource(file: File) {
    const kind = file.type.startsWith('video') || /\.(mov|mp4|m4v|webm)$/i.test(file.name) ? 'video' : 'audio';
    const src: Source = { id: uid(), name: file.name.replace(/\.[^.]+$/, ''), kind, projectId: project?.id };
    const { pcm } = await loadSource({ id: src.id, blob: file }); // throws if the browser can't read the audio
    src.pcm = pcm!;
    if (kind === 'video') src.blob = file; // kept only to show the picture while clipping
    await db.put('sources', src.id, src);
    setSt(src.id, 'ready');
    setSources((x) => [...x, src]);
    return src;
  }

  const forgetSamples = (dead: string[]) => updateAll((p) => ({
    ...p,
    pads: p.pads.map((x) => (x && dead.includes(x) ? null : x)),
    groups: p.groups.map((g) => ({ ...g, items: g.items.filter((i) => !dead.includes(i)) })),
  }));

  async function removeSource(id: string) {
    const dead = samples.filter((s) => s.sourceId === id).map((s) => s.id);
    await Promise.all([db.del('sources', id), ...dead.map((d) => db.del('samples', d))]);
    forgetBuffer(id);
    setSources((x) => x.filter((s) => s.id !== id));
    setSamples((x) => x.filter((s) => s.sourceId !== id));
    forgetSamples(dead);
  }

  async function saveSample(s: Omit<Sample, 'id' | 'color'> & { id?: string; color?: string }, t: Target = {}) {
    const full: Sample = { color: COLORS[samples.length % COLORS.length], projectId: project?.id, ...s, id: s.id ?? uid() } as Sample;
    await db.put('samples', full.id, full);
    warm(full);
    setSamples((x) => [...x.filter((y) => y.id !== full.id), full]);
    if (project?.kind === 'board' ? t.group : t.pad != null && t.pad >= 0) place([full.id], t);
    return full;
  }

  /** Save several new samples and place them in the current project. Returns how many were placed. */
  async function addSamples(made: Sample[], t: Target = {}) {
    made = made.map((m) => ({ projectId: project?.id, ...m }));
    await Promise.all(made.map((m) => db.put('samples', m.id, m)));
    made.forEach(warm);
    setSamples((x) => [...x, ...made]);
    return place(made.map((m) => m.id), t);
  }

  async function removeSample(id: string) {
    await db.del('samples', id);
    setSamples((x) => x.filter((s) => s.id !== id));
    forgetSamples([id]);
  }

  const assignPad = (pad: number, sampleId: string | null) => savePads(pads.map((p, i) => (i === pad ? sampleId : p)));

  /** Where a sample sits in the current project, for labels. */
  function placeOf(id: string) {
    if (!project) return '';
    if (project.kind === 'board') return project.groups.find((g) => g.items.includes(id))?.name ?? '';
    const i = project.pads.indexOf(id);
    return i >= 0 ? `pad ${i + 1}` : '';
  }

  // ---- recording ----
  function startRec() {
    stopScene();
    recEvents.current = [];
    recStart.current = audioCtx().currentTime + 0.05;
    if (settings.click && !clocks.current.seq) clocks.current.rec = startClock(() => live.current.settings.bpm, (st, t) => st % 4 === 0 && click(t, st % 16 === 0), recStart.current);
    setRecording(true);
  }

  async function stopRec() {
    clocks.current.rec?.();
    setRecording(false);
    const events = recEvents.current;
    if (!events.length) return null;
    const end = audioCtx().currentTime - recStart.current;
    let evs = events, shift = events[0].t, duration = end - shift;
    if (settings.snap) {
      const sixteenth = 60 / settings.bpm / 4, bar = sixteenth * STEPS;
      evs = events.map((e) => ({ ...e, t: Math.max(0, Math.round(e.t / sixteenth) * sixteenth) }));
      shift = Math.floor(evs[0].t / bar) * bar;
      duration = Math.max(1, Math.ceil((end - shift - sixteenth / 2) / bar)) * bar;
    }
    return saveScene(evs.map((e) => ({ ...e, t: e.t - shift })), duration);
  }

  async function saveScene(events: SceneEvent[], duration: number, name = `Scene ${scenes.length + 1}`) {
    const scene: Scene = { id: uid(), name, createdAt: Date.now(), duration, events, projectId: project?.id };
    await db.put('scenes', scene.id, scene);
    setScenes((x) => [scene, ...x]);
    return scene;
  }

  // ---- step sequencer ----
  function startSeq() {
    stopScene();
    clocks.current.seq?.();
    const c = audioCtx();
    clocks.current.seq = startClock(() => live.current.settings.bpm, (n, t) => {
      const st = n % STEPS, { pads: p, byId: b, pattern: pt, settings: cfg } = live.current;
      if (cfg.click && st % 4 === 0) click(t, st === 0);
      for (const [pad, row] of Object.entries(pt)) {
        const smp = row[st] && p[+pad] ? b[p[+pad]!] : null;
        if (smp) playSample(smp, t);
      }
      const ms = Math.max(0, (t - c.currentTime) * 1000);
      window.setTimeout(() => {
        setSeqStep(st);
        for (const [pad, row] of Object.entries(live.current.pattern)) if (row[st]) flash(+pad);
      }, ms);
    });
    setSeqStep(0);
  }
  function stopSeq() { clocks.current.seq?.(); clocks.current.seq = undefined; setSeqStep(null); }
  useEffect(() => () => { clocks.current.seq?.(); clocks.current.rec?.(); }, []);

  function patternToScene() {
    const sixteenth = 60 / settings.bpm / 4, events: SceneEvent[] = [];
    for (let st = 0; st < STEPS; st++)
      for (const [pad, row] of Object.entries(pattern)) {
        const id = row[st] ? pads[+pad] : null;
        if (id) events.push({ t: st * sixteenth, sampleId: id, pad: +pad });
      }
    return events.length ? saveScene(events, sixteenth * STEPS, `Beat ${scenes.length + 1}`) : null;
  }

  // ---- built-in drum kit ----
  async function loadKit(t: Target = {}) {
    const { blob, hits } = await makeKitWav();
    const src: Source = { id: uid(), name: 'Drum kit', kind: 'audio', projectId: project?.id };
    src.pcm = (await loadSource({ id: src.id, blob })).pcm!;
    await db.put('sources', src.id, src);
    setSt(src.id, 'ready');
    const made: Sample[] = hits.map((h, i) => ({
      id: uid(), sourceId: src.id, name: h.name, start: h.start, end: h.end, gain: 1, color: COLORS[i % COLORS.length],
      ...(h.name.includes('hat') || h.name === 'Hat' ? { fx: { choke: true } } : {}),
    }));
    setSources((x) => [...x, src]);
    await addSamples(made, t);
    return KIT.length;
  }

  // ---- Soundbo packs ----
  /** Add a decoded pack as sounds. into: 'new' makes a soundboard named after the pack; 'current' adds groups to this board. */
  async function importPack(pack: ParsedPack, into: 'new' | 'current') {
    const target = into === 'current' && project?.kind === 'board' ? project : await createProject('board', pack.name);
    const srcs: Source[] = [], made: Sample[] = [];
    pack.sounds.forEach((x, i) => {
      const src: Source = { id: uid(), name: x.name, kind: 'audio', pcm: x.pcm, projectId: target.id };
      const len = x.pcm.ch[0].byteLength / 2 / x.pcm.sr;
      srcs.push(src);
      made.push({ id: uid(), sourceId: src.id, name: x.name, start: 0, end: len, gain: x.gain, color: COLORS[i % COLORS.length], projectId: target.id });
    });
    for (const x of srcs) { await loadSource(x); await db.put('sources', x.id, x); }
    await Promise.all(made.map((m) => db.put('samples', m.id, m)));
    setSources((x) => [...x, ...srcs]);
    setStatus((x) => ({ ...x, ...Object.fromEntries(srcs.map((y) => [y.id, { state: 'ready' as const }])) }));
    setSamples((x) => [...x, ...made]);
    const clips = made.filter((_, i) => pack.sounds[i].group === 'clips').map((m) => m.id);
    const other = made.filter((_, i) => pack.sounds[i].group === 'other').map((m) => m.id);
    const groups: Group[] = [
      ...(clips.length ? [{ id: uid(), name: into === 'new' ? 'Soundboard' : pack.name, collapsed: false, items: clips }] : []),
      ...(other.length ? [{ id: uid(), name: into === 'new' ? 'Other sounds' : `${pack.name}: other`, collapsed: true, items: other }] : []),
    ];
    // a fresh board starts with an empty "Favourites" group; replace it with the pack's groups
    updateProject(target.id, (p) => ({ ...p, groups: into === 'new' ? groups : [...p.groups, ...groups] }));
    if (target.id !== project?.id) openProject(target.id);
    setNotice(`Imported ${made.length} sound${made.length === 1 ? '' : 's'} from ${pack.name}` + (pack.failed.length ? `. Skipped ${pack.failed.length} that couldn't be read: ${pack.failed.join(', ')}` : ''));
    return made.length;
  }

  // ---- scenes ----
  function stopScene() {
    cancel.current?.();
    cancel.current = null;
    setPlayingId(null);
  }

  function startScene(scene: Scene, loop = false) {
    stopScene();
    stopSeq();
    setPlayingId(scene.id);
    let timer = 0;
    let inner = () => {};
    const run = () => {
      inner = playScene(scene, byId, flash);
      timer = window.setTimeout(() => (loop ? run() : setPlayingId(null)), Math.max(0.25, scene.duration) * 1000);
    };
    run();
    cancel.current = () => { clearTimeout(timer); inner(); };
  }

  async function updateScene(scene: Scene) {
    await db.put('scenes', scene.id, scene);
    setScenes((x) => x.map((s) => (s.id === scene.id ? scene : s)));
  }

  async function removeScene(id: string) {
    if (playingId === id) stopScene();
    await db.del('scenes', id);
    setScenes((x) => x.filter((s) => s.id !== id));
  }

  // ---- audio output (Discord etc.) ----
  async function setRouting(r: Routing) {
    setRoutingState(r);
    db.put('meta', 'routing', r);
    await applyRouting(r);
  }
  // browsers only allow output switching after a user gesture, so re-apply a saved route on the first tap
  const routed = useRef(false);
  function ensureRouting() {
    if (routed.current || !routing.outputId) return;
    routed.current = true;
    applyRouting(routing).catch(() => {});
  }

  return {
    ready, sources, samples, scenes, pads, hits, byId, recording, playingId, status,
    settings, pattern, seqStep, keysPad, projects, project, groups, routing,
    hitPad, toggleSound, addSource, removeSource, saveSample, removeSample, assignPad, placeOf, place,
    startRec, stopRec, startScene, stopScene, updateScene, removeScene,
    setSettings, toggleStep, setPattern, startSeq, stopSeq, patternToScene, toggleKeys, loadKit, addSamples,
    openProject, createProject, renameProject, duplicateProject, deleteProject,
    addGroup, renameGroup, toggleGroup, removeGroup, moveGroup, addToGroup, removeFromBoard, moveItem, shiftItem,
    setRouting, ensureRouting, importPack, notice, setNotice,
  };
}

export type Studio = ReturnType<typeof useStudio>;
