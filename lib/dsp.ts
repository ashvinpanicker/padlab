// Small offline DSP helpers. Everything works on plain AudioBuffers, so results can be cached and reused
// by both live playback and the offline WAV renderer.

export function newBuffer(channels: number, length: number, sampleRate: number) {
  return new AudioBuffer({ numberOfChannels: channels, length: Math.max(1, length), sampleRate });
}

/** Copy [start, end) seconds into a new buffer, optionally reversed. */
export function slice(buf: AudioBuffer, start: number, end: number, reverse = false) {
  const a = Math.max(0, Math.floor(start * buf.sampleRate)), b = Math.min(buf.length, Math.floor(end * buf.sampleRate));
  const out = newBuffer(buf.numberOfChannels, b - a, buf.sampleRate);
  for (let c = 0; c < buf.numberOfChannels; c++) {
    const d = buf.getChannelData(c).slice(a, b);
    out.getChannelData(c).set(reverse ? d.reverse() : d);
  }
  return out;
}

/**
 * WSOLA time-stretch: changes length by `k` (2 = twice as long) without changing pitch.
 * Good enough for drums, vocals and loops; cheap enough to run on a phone.
 */
export function stretch(buf: AudioBuffer, k: number) {
  if (Math.abs(k - 1) < 0.001) return buf;
  const N = 2048, Hs = N / 2, Ha = Hs / k, tol = 512;
  const n = buf.length, outLen = Math.round(n * k), chans = buf.numberOfChannels;
  const ins = Array.from({ length: chans }, (_, c) => buf.getChannelData(c));
  const mono = chans === 1 ? ins[0] : ins[0].map((v, i) => (v + ins[1][i]) / 2);
  const out = newBuffer(chans, outLen, buf.sampleRate);
  const outs = Array.from({ length: chans }, (_, c) => out.getChannelData(c));
  const norm = new Float32Array(outLen);
  const win = new Float32Array(N).map((_, i) => 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / N));
  const at = (i: number) => (i >= 0 && i < n ? mono[i] : 0);

  // correlation of candidate frame start `p` against the natural continuation `q` (subsampled for speed)
  const corr = (p: number, q: number) => {
    let s = 0;
    for (let j = 0; j < N; j += 8) s += at(p + j) * at(q + j);
    return s;
  };

  let prev = 0;
  for (let m = 0, o = 0; o < outLen; m++, o += Hs) {
    const nominal = Math.round(m * Ha);
    let best = nominal;
    if (m > 0) {
      const target = prev + Hs;
      let bestC = -Infinity;
      for (let d = -tol; d <= tol; d += 16) { const c = corr(nominal + d, target); if (c > bestC) { bestC = c; best = nominal + d; } }
      const coarse = best;
      for (let d = -16; d <= 16; d += 2) { const c = corr(coarse + d, target); if (c > bestC) { bestC = c; best = coarse + d; } }
    }
    for (let j = 0; j < N && o + j < outLen; j++) {
      const src = best + j;
      if (src < 0 || src >= n) continue;
      const w = win[j];
      for (let c = 0; c < chans; c++) outs[c][o + j] += ins[c][src] * w;
      norm[o + j] += w;
    }
    prev = best;
  }
  for (let i = 0; i < outLen; i++) if (norm[i] > 1e-3) for (let c = 0; c < chans; c++) outs[c][i] /= norm[i];
  return out;
}

/** Highest absolute sample value in [start, end). */
export function peakOf(buf: AudioBuffer, start: number, end: number) {
  const a = Math.floor(start * buf.sampleRate), b = Math.floor(end * buf.sampleRate);
  let p = 0;
  for (let c = 0; c < buf.numberOfChannels; c++) {
    const d = buf.getChannelData(c);
    for (let i = a; i < b; i++) { const v = Math.abs(d[i]); if (v > p) p = v; }
  }
  return p;
}

/** Tighten [start, end) to where the sound actually is (drops quiet lead-in/tail). */
export function trimSilence(buf: AudioBuffer, start: number, end: number, threshold = 0.03) {
  const sr = buf.sampleRate, d = buf.getChannelData(0), a = Math.floor(start * sr), b = Math.floor(end * sr);
  const limit = peakOf(buf, start, end) * threshold;
  let i = a, j = b - 1;
  while (i < j && Math.abs(d[i]) < limit) i++;
  while (j > i && Math.abs(d[j]) < limit) j--;
  const pad = Math.floor(sr * 0.005);
  return { start: Math.max(start, (i - pad) / sr), end: Math.min(end, (j + pad) / sr) };
}

/** Downsampled peaks of [from, to) seconds for drawing. */
export function peaks(buf: AudioBuffer, bins: number, from = 0, to = buf.duration) {
  const d = buf.getChannelData(0), a = Math.floor(from * buf.sampleRate), b = Math.floor(to * buf.sampleRate);
  const step = Math.max(1, (b - a) / bins), out = new Float32Array(bins);
  for (let i = 0; i < bins; i++) {
    let m = 0;
    const s = Math.floor(a + i * step), e = Math.min(b, Math.floor(a + (i + 1) * step));
    for (let j = s; j < e; j += step > 64 ? 8 : 1) m = Math.max(m, Math.abs(d[j]));
    out[i] = m;
  }
  return out;
}
