// Shared spectrum / waveform / band analysis.
//
// Both the live preview and the offline exporter feed raw time-domain samples through
// `analyzeWindow`, so the visuals are identical in both. The maths mirrors the Web Audio
// AnalyserNode (Blackman window, magnitude smoothing, dB → byte mapping), but smoothing is
// expressed per second instead of per call, so the result does not depend on frame rate.

export const FFT_SIZE = 2048;
export const BIN_COUNT = FFT_SIZE / 2;
export const ANALYSIS_SAMPLE_RATE = 48000;

const MIN_DB = -100;
const MAX_DB = -30;
/** AnalyserNode smoothingTimeConstant, defined at a 60 Hz reference rate. */
const SPECTRUM_SMOOTHING = 0.72;
const REFERENCE_HZ = 60;

export const BAND_RANGES = {
  sub: [20, 250],
  lowMid: [250, 1000],
  highMid: [1000, 4000],
  treble: [4000, 16000],
  full: [20, 16000]
};

// Band envelope follower: fast attack, slower release (per 60 Hz reference frame)
const BAND_ATTACK = 0.55;
const BAND_RELEASE = 0.18;

// ---------------------------------------------------------------------------
// Radix-2 FFT with precomputed tables
// ---------------------------------------------------------------------------
const LOG2N = Math.log2(FFT_SIZE);
const bitReverse = new Uint32Array(FFT_SIZE);
for (let i = 0; i < FFT_SIZE; i++) {
  let r = 0;
  for (let b = 0; b < LOG2N; b++) r |= ((i >> b) & 1) << (LOG2N - 1 - b);
  bitReverse[i] = r;
}
const cosTable = new Float64Array(FFT_SIZE / 2);
const sinTable = new Float64Array(FFT_SIZE / 2);
for (let i = 0; i < FFT_SIZE / 2; i++) {
  cosTable[i] = Math.cos((2 * Math.PI * i) / FFT_SIZE);
  sinTable[i] = -Math.sin((2 * Math.PI * i) / FFT_SIZE);
}
const blackman = new Float64Array(FFT_SIZE);
for (let i = 0; i < FFT_SIZE; i++) {
  const x = i / FFT_SIZE;
  blackman[i] = 0.42 - 0.5 * Math.cos(2 * Math.PI * x) + 0.08 * Math.cos(4 * Math.PI * x);
}

const re = new Float64Array(FFT_SIZE);
const im = new Float64Array(FFT_SIZE);

/** Blackman-windowed FFT magnitudes (|X| / N) of FFT_SIZE samples into `out` (BIN_COUNT values). */
export function fftMagnitudes(samples, out) {
  for (let i = 0; i < FFT_SIZE; i++) {
    const j = bitReverse[i];
    re[j] = samples[i] * blackman[i];
    im[j] = 0;
  }
  for (let size = 2; size <= FFT_SIZE; size <<= 1) {
    const half = size >> 1;
    const step = FFT_SIZE / size;
    for (let start = 0; start < FFT_SIZE; start += size) {
      for (let k = 0; k < half; k++) {
        const c = cosTable[k * step];
        const s = sinTable[k * step];
        const a = start + k;
        const b = a + half;
        const tr = re[b] * c - im[b] * s;
        const ti = re[b] * s + im[b] * c;
        re[b] = re[a] - tr;
        im[b] = im[a] - ti;
        re[a] += tr;
        im[a] += ti;
      }
    }
  }
  for (let k = 0; k < BIN_COUNT; k++) {
    out[k] = Math.hypot(re[k], im[k]) / FFT_SIZE;
  }
}

// ---------------------------------------------------------------------------
// Analysis state
// ---------------------------------------------------------------------------
export function createAnalysisState(sampleRate = ANALYSIS_SAMPLE_RATE) {
  return {
    sampleRate,
    magnitudes: new Float64Array(BIN_COUNT),
    smoothed: new Float64Array(BIN_COUNT),
    freqData: new Uint8Array(BIN_COUNT),
    /** freqData of the previous analysis step, for onset ("Hits") detection */
    prevFreqData: new Uint8Array(BIN_COUNT),
    waveData: new Uint8Array(FFT_SIZE).fill(128),
    bands: { sub: 0, lowMid: 0, highMid: 0, treble: 0, full: 0 },
    hasAudio: false
  };
}

/** Converts a per-reference-frame rate into the equivalent rate for a step of `dt` seconds. */
function rateForDt(rate, dt) {
  return 1 - Math.pow(1 - rate, Math.max(0, dt) * REFERENCE_HZ);
}

function avgFreqRange(a, minHz, maxHz) {
  const nyquist = a.sampleRate / 2;
  const start = Math.max(0, Math.floor((minHz / nyquist) * BIN_COUNT));
  const end = Math.min(BIN_COUNT - 1, Math.ceil((maxHz / nyquist) * BIN_COUNT));
  if (end <= start) return 0;
  let sum = 0;
  for (let i = start; i <= end; i++) sum += a.freqData[i];
  const norm = sum / ((end - start + 1) * 255);
  return Math.min(1, Math.pow(norm, 0.8) * 1.35);
}

function updateBands(a, dt) {
  const attack = rateForDt(BAND_ATTACK, dt);
  const release = rateForDt(BAND_RELEASE, dt);
  for (const [key, [lo, hi]] of Object.entries(BAND_RANGES)) {
    const raw = avgFreqRange(a, lo, hi);
    const cur = a.bands[key];
    a.bands[key] = cur + (raw - cur) * (raw > cur ? attack : release);
  }
}

/**
 * Analyse one window of FFT_SIZE mono samples (most recent sample last).
 * @param {object} a analysis state from createAnalysisState
 * @param {Float32Array} samples FFT_SIZE samples in [-1, 1]
 * @param {number} dt seconds since the previous analysis call
 */
export function analyzeWindow(a, samples, dt) {
  for (let i = 0; i < FFT_SIZE; i++) {
    const v = Math.round(128 * (1 + samples[i]));
    a.waveData[i] = v < 0 ? 0 : v > 255 ? 255 : v;
  }

  a.prevFreqData.set(a.freqData);
  fftMagnitudes(samples, a.magnitudes);
  const tau = Math.pow(SPECTRUM_SMOOTHING, Math.max(0, dt) * REFERENCE_HZ);
  const scale = 255 / (MAX_DB - MIN_DB);
  for (let k = 0; k < BIN_COUNT; k++) {
    const s = tau * a.smoothed[k] + (1 - tau) * a.magnitudes[k];
    a.smoothed[k] = Number.isFinite(s) ? s : 0;
    const db = a.smoothed[k] > 0 ? 20 * Math.log10(a.smoothed[k]) : -Infinity;
    const byte = Math.floor(scale * (db - MIN_DB));
    a.freqData[k] = byte < 0 ? 0 : byte > 255 ? 255 : byte;
  }

  a.hasAudio = true;
  updateBands(a, dt);
}

/** Let everything fall back to silence when no audio is flowing. */
export function decayAnalysis(a, dt) {
  const k = Math.pow(0.86, Math.max(0, dt) * REFERENCE_HZ);
  for (const key of Object.keys(a.bands)) a.bands[key] *= k;
}

// ---------------------------------------------------------------------------
// Per-layer frequency response curves
// ---------------------------------------------------------------------------

/** Control-point frequencies of a response curve (Hz, log spaced like a 10-band EQ). */
export const CURVE_FREQS = [32, 64, 125, 250, 500, 1000, 2000, 4000, 8000, 16000];
export const CURVE_MAX_GAIN = 2;

/** Quick shapes; the first five match the old fixed bands. */
export const CURVE_PRESETS = {
  sub: { label: 'Bass', gains: [1, 1, 1, 1, 0, 0, 0, 0, 0, 0] },
  kick: { label: 'Kick', gains: [0.7, 1.4, 0.6, 0, 0, 0, 0, 0, 0, 0] },
  lowMid: { label: 'Low-Mid', gains: [0, 0, 0, 1, 1, 1, 0, 0, 0, 0] },
  snare: { label: 'Snare', gains: [0, 0, 0.3, 0.9, 0.5, 0.3, 0.7, 1, 0.3, 0] },
  highMid: { label: 'High-Mid', gains: [0, 0, 0, 0, 0, 1, 1, 1, 0, 0] },
  hats: { label: 'Hi-Hats', gains: [0, 0, 0, 0, 0, 0, 0, 0.5, 1.4, 1.2] },
  treble: { label: 'Treble', gains: [0, 0, 0, 0, 0, 0, 0, 1, 1, 1] },
  full: { label: 'Full', gains: [1, 1, 1, 1, 1, 1, 1, 1, 1, 1] }
};

/** A layer's curve: its own, or the preset matching its (older) band setting. */
/** Generic stand-ins for the Song presets when the song hasn't been measured. */
const SONG_FALLBACK = { 'song-kick': 'kick', 'song-bass': 'sub', 'song-lead': 'highMid', 'song-hats': 'hats' };

export function layerCurve(layer) {
  if (Array.isArray(layer.curve) && layer.curve.length === CURVE_FREQS.length) return layer.curve;
  return (CURVE_PRESETS[layer.band] || CURVE_PRESETS[SONG_FALLBACK[layer.band]] || CURVE_PRESETS.full).gains;
}

/** Gain of a curve at frequency f, interpolated in log-frequency. */
export function curveGainAt(gains, f) {
  if (f <= CURVE_FREQS[0]) return gains[0];
  const last = CURVE_FREQS.length - 1;
  if (f >= CURVE_FREQS[last]) return f > 18000 ? 0 : gains[last];
  const lf = Math.log2(f);
  for (let i = 0; i < last; i++) {
    if (f <= CURVE_FREQS[i + 1]) {
      const a = Math.log2(CURVE_FREQS[i]);
      const b = Math.log2(CURVE_FREQS[i + 1]);
      const k = (lf - a) / (b - a);
      return gains[i] + (gains[i + 1] - gains[i]) * k;
    }
  }
  return 0;
}

const weightCache = new Map();

function curveWeights(gains, sampleRate) {
  const key = `${sampleRate}|${gains.join(',')}`;
  let entry = weightCache.get(key);
  if (!entry) {
    const w = new Float32Array(BIN_COUNT);
    let sum = 0;
    let max = 0;
    for (let k = 1; k < BIN_COUNT; k++) {
      const f = (k * sampleRate) / FFT_SIZE;
      w[k] = f < 20 ? 0 : Math.max(0, curveGainAt(gains, f));
      sum += w[k];
      max = Math.max(max, w[k]);
    }
    entry = { w, sum, max };
    if (weightCache.size > 64) weightCache.clear();
    weightCache.set(key, entry);
  }
  return entry;
}

/**
 * Instant (unsmoothed) reaction of a curve to the current spectrum, 0..1.5.
 * The curve's shape chooses where to listen; its height sets how strongly to react.
 */
export function curveEnergyRaw(a, gains) {
  const { w, sum, max } = curveWeights(gains, a.sampleRate);
  if (sum <= 0 || max <= 0) return 0;
  let acc = 0;
  for (let k = 1; k < BIN_COUNT; k++) if (w[k] > 0) acc += w[k] * a.freqData[k];
  const norm = acc / (sum * 255);
  return Math.min(1.5, Math.min(1, Math.pow(norm, 0.8) * 1.35) * max);
}

/**
 * Onset strength ("flux") of the live spectrum within a curve: how much the weighted spectrum
 * rose since the previous analysis step, 0..1. Used for Hits when no song analysis exists.
 */
export function curveFluxRaw(a, gains) {
  const { w, sum } = curveWeights(gains, a.sampleRate);
  if (sum <= 0) return 0;
  let acc = 0;
  for (let k = 1; k < BIN_COUNT; k++) {
    if (w[k] > 0) {
      const d = a.freqData[k] - a.prevFreqData[k];
      if (d > 0) acc += w[k] * d;
    }
  }
  return acc / (sum * 255);
}

/** Envelope follower (fast attack, slower release) for a layer's curve energy. */
export function smoothEnergy(prev, raw, dt) {
  const rate = rateForDt(raw > prev ? BAND_ATTACK : BAND_RELEASE, dt);
  return prev + (raw - prev) * rate;
}

// ---------------------------------------------------------------------------
// Offline helper: analyse a decoded AudioBuffer at arbitrary times
// ---------------------------------------------------------------------------
export class BufferAnalyzer {
  constructor(audioBuffer) {
    this.sampleRate = audioBuffer.sampleRate;
    this.length = audioBuffer.length;
    // Down-mix to mono the same way AnalyserNode does (average of channels)
    const mono = new Float32Array(audioBuffer.length);
    const channels = audioBuffer.numberOfChannels;
    for (let c = 0; c < channels; c++) {
      const data = audioBuffer.getChannelData(c);
      for (let i = 0; i < data.length; i++) mono[i] += data[i] / channels;
    }
    this.mono = mono;
    this.window = new Float32Array(FFT_SIZE);
    this.state = createAnalysisState(this.sampleRate);
  }

  /** Analyse the FFT_SIZE samples that end at time `t` seconds. */
  analyzeAt(t, dt) {
    const end = Math.round(t * this.sampleRate);
    const start = end - FFT_SIZE;
    for (let i = 0; i < FFT_SIZE; i++) {
      const idx = start + i;
      this.window[i] = idx >= 0 && idx < this.length ? this.mono[idx] : 0;
    }
    analyzeWindow(this.state, this.window, dt);
    return this.state;
  }
}
