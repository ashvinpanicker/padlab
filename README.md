# PadLab

Mobile-first web sampler and soundboard. Next.js 16, Tailwind 4, Framer Motion. No backend — all data lives in the browser (IndexedDB).

- **Add a sound**: upload audio/video, record with the mic, record another tab's audio (desktop), import a direct file link, import a **Soundbo pack** (.zip, or a Google Drive/Dropbox link), or load the built-in drum kit
- **Sample editor** (Trim / Sound / Effects / Chop tabs): zoomable waveform, trim silence, normalize, fades; pitch and speed independently (or linked in tape mode); chop a selection into 2/4/8/16 pads
- **Projects**: each song or setup is its own project (switcher in the header). Beat projects have 16 pads, sequencer and scenes; Soundboards have unlimited pads in collapsible groups with search and tap-to-stop. The sound library is shared, so any clip can be reused anywhere
- **Audio output** (desktop Chrome/Edge/Firefox): send pads, plus your mic, to another device such as BlackHole 2ch, then pick that as your Discord input
- **Drum kit**: built-in, synthesized in code (no sample files)
- **Effects** per sample: transpose, fine tune, reverse, choke, low/high-pass filter, drive, pan, fades, delay, reverb + presets
- **Pads**: tap to play (desktop keys 1234 / QWER / ASDF / ZXCV). "Assign" to remap. **Keys** plays the last-hit sample chromatically (+0…+15)
- **Record scene**: BPM, click and snap-to-16ths; snapped takes are trimmed to whole bars so they loop tight
- **Beat**: 16-step sequencer per pad; Save turns the loop into a scene
- **Scenes**: play / loop, rename, delete, export as WAV

```
npm i
npm run dev      # http://localhost:3000
npm run build    # static export to ./out — deploy anywhere (Vercel, Netlify, S3)
```

Code map: `lib/audio.ts` (Web Audio engine, WAV render), `lib/dsp.ts` (time-stretch, trim, normalize), `lib/packs.ts` (Soundbo pack import), `worker/index.js` (`/api/fetch` link import, `/api/pack` pack links), `lib/useStudio.ts` (state + persistence), `lib/db.ts` (IndexedDB), `components/*` (UI).

Note: iPhone's silent switch mutes Web Audio.
