// Background worker running Essentia (essentia.js, AGPL-3.0, https://essentia.upf.edu) so the
// app stays responsive. Two analyses, each requested separately because melody is slow:
//   beats  : RhythmExtractor2013 → beat times (s) and tempo
//   melody : PredominantPitchMelodia → lead melody pitch (Hz, 0 = none) and confidence
// Input is a mono Float32Array at 44.1 kHz (what Essentia's algorithms are tuned for).

import { EssentiaWASM } from '../../node_modules/essentia.js/dist/essentia-wasm.es.js';
import Essentia from '../../node_modules/essentia.js/dist/essentia.js-core.es.js';

const MELODY_HOP = 256;
let essentia = null;

self.onmessage = (e) => {
  const { id, kind, mono, sampleRate } = e.data;
  try {
    if (!essentia) essentia = new Essentia(EssentiaWASM);
    const vec = essentia.arrayToVector(mono);
    if (kind === 'beats') {
      const r = essentia.RhythmExtractor2013(vec, 208, 'multifeature', 40);
      const beats = Float32Array.from(essentia.vectorToArray(r.ticks));
      self.postMessage({ id, ok: true, beats, bpm: r.bpm }, [beats.buffer]);
    } else if (kind === 'melody') {
      const r = essentia.PredominantPitchMelodia(vec, 10, 3, 2048, false, 0.8, MELODY_HOP);
      const pitch = Float32Array.from(essentia.vectorToArray(r.pitch));
      const confidence = Float32Array.from(essentia.vectorToArray(r.pitchConfidence));
      self.postMessage({ id, ok: true, pitch, confidence, hopSec: MELODY_HOP / sampleRate }, [pitch.buffer, confidence.buffer]);
    } else {
      throw new Error(`unknown analysis ${kind}`);
    }
    vec.delete?.();
  } catch (err) {
    self.postMessage({ id, ok: false, error: err?.message || String(err) });
  }
};
