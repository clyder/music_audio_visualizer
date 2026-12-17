// Song analysis for "Reacts To" sources: a light-weight, non-AI separation of a song into
//   - percussive : short, sharp sounds (drums)
//   - harmonic   : sustained tones (bass notes, leads, pads, vocals)
//   - center     : what sits in the middle of the stereo mix (lead vocal/melody, bass, kick)
//   - mix        : everything (used for Hits on the full mix)
//
// Done once per song, in a few seconds: a short-time spectrum of the mid (L+R) and side
// (L−R) signals, reduced to log-spaced bands; harmonic/percussive separation by median
// filtering: percussive = energy above each band's steady level over time (and above ~800 Hz
// also spread over many bands, so new melody notes don't count as drums); the
// centre by subtracting the side spectrum from the mid spectrum. The result is a timeline of
// byte spectra (like the live analyser) that preview and export read at any song time.

import { state } from './state.js';
import { setStatus, on, emit } from './dom.js';
import {
  FFT_SIZE, BIN_COUNT, ANALYSIS_SAMPLE_RATE, fftMagnitudes, curveGainAt, CURVE_MAX_GAIN
} from './analysis.js';

export const SOURCES = {
  mix: 'Full mix',
  percussive: 'Percussive (drums)',
  harmonic: 'Harmonic (melody, bass, vocals)',
  center: 'Center (lead / vocal)'
};

const HOP = 1024; // ≈ 21 ms at 48 kHz
const BANDS = 96; // log-spaced, ≈ 10 per octave
const F_LO = 30;
const F_HI = 16000;
const H_MEDIAN = 8; // ±8 frames ≈ ±0.17 s: what lasts longer counts as harmonic
const P_MEDIAN = 4; // ±4 bands ≈ ±0.4 octave: what is spread over many bands counts as percussive
/** Each source and band is scaled to its own loudness in the song: its loudest moments
 *  (99th percentile) map to the top and DB_RANGE dB below that to zero. A fixed scale (as the
 *  live analyser uses) saturates on loud mixes: the bass range sits at the top all song long. */
const DB_RANGE = 36;
const TOP_PERCENTILE = 0.99;

/** Centre frequency of each band and the FFT bins it averages. */
const bandLayout = (() => {
  const binHz = ANALYSIS_SAMPLE_RATE / FFT_SIZE;
  const ratio = Math.pow(F_HI / F_LO, 1 / BANDS);
  const bands = [];
  for (let b = 0; b < BANDS; b++) {
    const lo = F_LO * Math.pow(ratio, b);
    const hi = lo * ratio;
    let k0 = Math.max(1, Math.ceil(lo / binHz));
    let k1 = Math.min(BIN_COUNT - 1, Math.floor(hi / binHz));
    if (k1 < k0) { // narrow low bands: use the nearest bin
      k0 = k1 = Math.min(BIN_COUNT - 1, Math.max(1, Math.round(Math.sqrt(lo * hi) / binHz)));
    }
    bands.push({ freq: Math.sqrt(lo * hi), k0, k1 });
  }
  return bands;
})();

export const BAND_FREQS = bandLayout.map((b) => b.freq);

function toBands(mags, out) {
  for (let b = 0; b < BANDS; b++) {
    const { k0, k1 } = bandLayout[b];
    let acc = 0;
    for (let k = k0; k <= k1; k++) acc += mags[k];
    out[b] = acc / (k1 - k0 + 1);
  }
}

const toDb = (mag) => (mag > 1e-9 ? 20 * Math.log10(mag) : -180);

/** dB values (frames × BANDS) → bytes, each band scaled to its own loudness range in the song. */
function normalizeToBytes(db, out) {
  // Percentile via a 0.5 dB histogram per band (fast for millions of values)
  const MIN = -180;
  const STEPS = 2 * 220;
  const hist = new Uint32Array(STEPS);
  const frames = db.length / BANDS;
  for (let b = 0; b < BANDS; b++) {
    hist.fill(0);
    let count = 0;
    for (let i = 0; i < frames; i++) {
      const v = db[i * BANDS + b];
      if (v <= -170) continue; // silence
      hist[Math.max(0, Math.min(STEPS - 1, Math.floor((v - MIN) * 2)))]++;
      count++;
    }
    let top = -30;
    if (count > 0) {
      const target = count * TOP_PERCENTILE;
      let acc = 0;
      for (let i = 0; i < STEPS; i++) {
        acc += hist[i];
        if (acc >= target) { top = MIN + i / 2; break; }
      }
    }
    const bottom = top - DB_RANGE;
    for (let i = 0; i < frames; i++) {
      const k = i * BANDS + b;
      const v = Math.floor(((db[k] - bottom) / DB_RANGE) * 255);
      out[k] = v < 0 ? 0 : v > 255 ? 255 : v;
    }
  }
}

/** Median of a small Float32Array window (insertion sort, values copied). */
function medianOf(buf, n) {
  for (let i = 1; i < n; i++) {
    const v = buf[i];
    let j = i - 1;
    while (j >= 0 && buf[j] > v) { buf[j + 1] = buf[j]; j--; }
    buf[j + 1] = v;
  }
  return buf[n >> 1];
}

const yieldToUI = () => new Promise((r) => setTimeout(r, 0));

/**
 * Analyse a decoded song. Returns the timeline:
 * { hopSec, frames, bands, data: { mix, percussive, harmonic, center } (Uint8Array frames×bands) }
 */
export async function computeSourceTimeline(audioBuffer, onProgress = () => {}) {
  const sr = audioBuffer.sampleRate;
  const len = audioBuffer.length;
  const L = audioBuffer.getChannelData(0);
  const R = audioBuffer.numberOfChannels > 1 ? audioBuffer.getChannelData(1) : L;
  const frames = Math.max(1, Math.ceil(len / HOP));

  const mid = new Float32Array(frames * BANDS);
  const center = new Float32Array(frames * BANDS);
  const winM = new Float32Array(FFT_SIZE);
  const winS = new Float32Array(FFT_SIZE);
  const magM = new Float64Array(BIN_COUNT);
  const magS = new Float64Array(BIN_COUNT);
  const magC = new Float64Array(BIN_COUNT);
  const bandTmp = new Float32Array(BANDS);

  // 1. Mid and centre band spectra, frame by frame (window ends at the frame time)
  for (let i = 0; i < frames; i++) {
    const end = i * HOP;
    for (let n = 0; n < FFT_SIZE; n++) {
      const idx = end - FFT_SIZE + n;
      const l = idx >= 0 && idx < len ? L[idx] : 0;
      const r = idx >= 0 && idx < len ? R[idx] : 0;
      winM[n] = (l + r) * 0.5;
      winS[n] = (l - r) * 0.5;
    }
    fftMagnitudes(winM, magM);
    fftMagnitudes(winS, magS);
    for (let k = 0; k < BIN_COUNT; k++) magC[k] = Math.max(0, magM[k] - magS[k]);
    toBands(magM, bandTmp);
    mid.set(bandTmp, i * BANDS);
    toBands(magC, bandTmp);
    center.set(bandTmp, i * BANDS);
    if (i % 400 === 0) {
      onProgress((i / frames) * 0.6);
      await yieldToUI();
    }
  }

  // 2. Harmonic / percussive split of the mid spectrum by median filtering
  const harm = new Float32Array(frames * BANDS);
  const perc = new Float32Array(frames * BANDS);
  const buf = new Float32Array(Math.max(2 * H_MEDIAN + 1, 2 * P_MEDIAN + 1));
  for (let b = 0; b < BANDS; b++) {
    for (let i = 0; i < frames; i++) {
      let n = 0;
      for (let j = i - H_MEDIAN; j <= i + H_MEDIAN; j++) {
        buf[n++] = j >= 0 && j < frames ? mid[j * BANDS + b] : 0;
      }
      harm[i * BANDS + b] = medianOf(buf, n);
    }
    if (b % 16 === 0) {
      onProgress(0.6 + (b / BANDS) * 0.2);
      await yieldToUI();
    }
  }
  for (let i = 0; i < frames; i++) {
    for (let b = 0; b < BANDS; b++) {
      let n = 0;
      for (let c = b - P_MEDIAN; c <= b + P_MEDIAN; c++) {
        if (c >= 0 && c < BANDS) buf[n++] = mid[i * BANDS + c];
      }
      perc[i * BANDS + b] = medianOf(buf, n);
    }
    if (i % 2000 === 0) {
      onProgress(0.8 + (i / frames) * 0.15);
      await yieldToUI();
    }
  }

  // 3. Soft masks, then everything to bytes scaled to the song's own loudness range
  const N = frames * BANDS;
  const dbMix = new Float32Array(N);
  const dbHarm = new Float32Array(N);
  const dbPerc = new Float32Array(N);
  const dbCenter = new Float32Array(N);
  for (let k = 0; k < N; k++) {
    const s = mid[k];
    const sustained = harm[k]; // median over time: the band's recent steady level
    // Percussive = energy above the steady level (a kick on top of a bassline)…
    let p = Math.max(0, s - sustained);
    // …and above ~800 Hz it must also be spread over many bands (a drum, not a new melody note).
    // Low down the spectrum is too coarse for that test: a bass tone already looks spread out.
    if (BAND_FREQS[k % BANDS] >= 800) {
      const h2 = sustained * sustained;
      const p2 = perc[k] * perc[k];
      p = Math.min(p, s * (p2 / (h2 + p2 + 1e-12)));
    }
    dbMix[k] = toDb(s);
    dbPerc[k] = toDb(p);
    dbHarm[k] = toDb(Math.max(0, s - p));
    dbCenter[k] = toDb(center[k]);
  }
  const out = {
    mix: new Uint8Array(N),
    percussive: new Uint8Array(N),
    harmonic: new Uint8Array(N),
    center: new Uint8Array(N)
  };
  normalizeToBytes(dbMix, out.mix);
  normalizeToBytes(dbHarm, out.harmonic);
  normalizeToBytes(dbPerc, out.percussive);
  normalizeToBytes(dbCenter, out.center);
  onProgress(1);
  return { hopSec: HOP / sr, frames, bands: BANDS, data: out };
}

// ---------------------------------------------------------------------------
// Reading the timeline
// ---------------------------------------------------------------------------

/** Timeline frame for song time t (seconds). */
export function frameIndex(tl, t) {
  return Math.max(0, Math.min(tl.frames - 1, Math.floor(t / tl.hopSec)));
}

const weightCache = new Map();

function bandWeights(gains) {
  const key = gains.join(',');
  let e = weightCache.get(key);
  if (!e) {
    const w = new Float32Array(BANDS);
    let sum = 0;
    let max = 0;
    for (let b = 0; b < BANDS; b++) {
      w[b] = Math.max(0, curveGainAt(gains, BAND_FREQS[b]));
      sum += w[b];
      max = Math.max(max, w[b]);
    }
    e = { w, sum, max: Math.min(CURVE_MAX_GAIN, max) };
    if (weightCache.size > 64) weightCache.clear();
    weightCache.set(key, e);
  }
  return e;
}

/** Level of a source within a curve at frame i, on the same 0..1.5 scale as the full mix. */
export function sourceLevelRaw(tl, source, i, gains) {
  const d = tl.data[source];
  const { w, sum, max } = bandWeights(gains);
  if (!d || sum <= 0) return 0;
  const off = i * BANDS;
  let acc = 0;
  for (let b = 0; b < BANDS; b++) acc += w[b] * d[off + b];
  const norm = acc / (sum * 255);
  return Math.min(1.5, Math.min(1, Math.pow(norm, 1.5) * 1.4) * max);
}

/**
 * Strongest onset ("flux": weighted rise of the spectrum) between frames fromI (exclusive)
 * and toI (inclusive), 0..1. Checking every frame in between means no hit is missed at
 * any render frame rate.
 */
export function sourceFluxRaw(tl, source, fromI, toI, gains) {
  const d = tl.data[source];
  const { w, sum } = bandWeights(gains);
  if (!d || sum <= 0) return 0;
  let best = 0;
  for (let i = Math.max(1, fromI + 1); i <= toI; i++) {
    const off = i * BANDS;
    const prev = off - BANDS;
    let acc = 0;
    for (let b = 0; b < BANDS; b++) {
      const diff = d[off + b] - d[prev + b];
      if (diff > 0) acc += w[b] * diff;
    }
    best = Math.max(best, acc / (sum * 255));
  }
  return best;
}

// ---------------------------------------------------------------------------
// Per-song cache + analysis of the loaded song
// ---------------------------------------------------------------------------
const cache = new Map(); // track key → Promise<timeline>

/** Timeline for a track (analysed once, then cached). Pass a decoded buffer if you have one. */
export function timelineFor(track, audioBuffer = null, onProgress) {
  if (!track?.key) return Promise.resolve(null);
  let p = cache.get(track.key);
  if (!p) {
    p = (async () => {
      let buffer = audioBuffer;
      if (!buffer) {
        const res = await fetch(track.url);
        if (!res.ok) throw new Error(`could not read the song (${res.status})`);
        const ctx = new OfflineAudioContext(2, 1, ANALYSIS_SAMPLE_RATE);
        buffer = await ctx.decodeAudioData(await res.arrayBuffer());
      }
      return computeSourceTimeline(buffer, onProgress);
    })();
    p.catch(() => cache.delete(track.key));
    cache.set(track.key, p);
    while (cache.size > 4) cache.delete(cache.keys().next().value);
  }
  return p;
}

/** Analysis status of the loaded song, for the UI: idle | analysing | ready | failed */
export const sourceStatus = { state: 'idle', progress: 0, error: '' };

async function analyseLoadedTrack(track) {
  state.sourceTimeline = null;
  state.sourceTrackKey = track.key;
  sourceStatus.state = 'analysing';
  sourceStatus.progress = 0;
  emit('sources-status');
  try {
    const tl = await timelineFor(track, null, (p) => {
      sourceStatus.progress = p;
      emit('sources-status');
    });
    if (state.track?.key !== track.key) return; // another song was loaded meanwhile
    state.sourceTimeline = tl;
    sourceStatus.state = 'ready';
  } catch (err) {
    if (state.track?.key !== track.key) return;
    sourceStatus.state = 'failed';
    sourceStatus.error = err.message || String(err);
    setStatus(`Song analysis failed: ${sourceStatus.error}`, 'warn');
  }
  emit('sources-status');
}

export function initSources() {
  on('track-loaded', (track) => { analyseLoadedTrack(track); });
  on('track-unloaded', () => {
    state.sourceTimeline = null;
    state.sourceTrackKey = null;
    sourceStatus.state = 'idle';
    emit('sources-status');
  });
}
