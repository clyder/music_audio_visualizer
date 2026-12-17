// "Reacts To" graph: edit which frequencies drive the selected layer, and how strongly.
//
// X axis: frequency (log scale, 20 Hz – 20 kHz). Y axis: reaction gain (0 – 2×, 1× dashed).
// The live spectrum is drawn behind the curve; the bar on the right is the layer's current
// reaction. Drag a point up/down, drag across to paint, double-click a point to reset to 1×.

import { getSelectedLayer, state } from './state.js';
import { el, on } from './dom.js';
import { SOURCES, BAND_FREQS, sourceStatus, musicStatus, frameIndex } from './sources.js';
import {
  CURVE_FREQS, CURVE_MAX_GAIN, CURVE_PRESETS, layerCurve, curveGainAt, BIN_COUNT, FFT_SIZE
} from './analysis.js';

const PAD = { left: 34, right: 26, top: 10, bottom: 24 };
const F_MIN = 20;
const F_MAX = 20000;
const FREQ_LABELS = ['32', '64', '125', '250', '500', '1k', '2k', '4k', '8k', '16k'];

let onCurveChanged = () => {};
let dragging = false;

function geometry() {
  const c = el.curveGraph;
  const plotW = c.width - PAD.left - PAD.right;
  const plotH = c.height - PAD.top - PAD.bottom;
  const xOf = (f) => PAD.left + (Math.log(f / F_MIN) / Math.log(F_MAX / F_MIN)) * plotW;
  const fOf = (x) => F_MIN * Math.pow(F_MAX / F_MIN, (x - PAD.left) / plotW);
  const yOf = (g) => PAD.top + (1 - g / CURVE_MAX_GAIN) * plotH;
  const gOf = (y) => (1 - (y - PAD.top) / plotH) * CURVE_MAX_GAIN;
  return { c, plotW, plotH, xOf, fOf, yOf, gOf };
}

/** Pointer position in canvas pixel coordinates. */
function canvasPoint(e) {
  const rect = el.curveGraph.getBoundingClientRect();
  return {
    x: ((e.clientX - rect.left) / rect.width) * el.curveGraph.width,
    y: ((e.clientY - rect.top) / rect.height) * el.curveGraph.height
  };
}

function nearestIndex(x) {
  const { xOf } = geometry();
  let best = 0;
  let bestD = Infinity;
  CURVE_FREQS.forEach((f, i) => {
    const d = Math.abs(xOf(f) - x);
    if (d < bestD) { bestD = d; best = i; }
  });
  return best;
}

function setGain(layer, index, gain) {
  const curve = [...layerCurve(layer)];
  curve[index] = Math.round(Math.max(0, Math.min(CURVE_MAX_GAIN, gain)) * 20) / 20;
  layer.curve = curve;
  layer.band = 'custom';
  onCurveChanged(layer);
}

function applyPreset(key) {
  const layer = getSelectedLayer();
  if (!layer) return;
  layer.curve = [...CURVE_PRESETS[key].gains];
  layer.band = key;
  onCurveChanged(layer);
  refreshCurveEditor();
}

export function curveLabel(layer) {
  return CURVE_PRESETS[layer.band]?.label || 'Custom';
}

function updateSourceNote() {
  const layer = getSelectedLayer();
  const usesSource = layer && layer.react && layer.react !== 'mix';
  const s = sourceStatus.state;
  let text =
    s === 'analysing' ? `Analysing song… ${Math.round(sourceStatus.progress * 100)}% (full mix is used until it's done)`
      : s === 'ready' ? (usesSource ? '✓ Song analysed — this layer follows its chosen part.' : '✓ Song analysed — Percussive / Harmonic / Center are available.')
        : s === 'failed' ? `Song analysis failed: ${sourceStatus.error}`
          : usesSource || layer?.reactMode === 'beat' ? 'No song loaded: the full mix is used.' : '';
  if (s === 'ready' && layer) {
    const essentiaLine = (kind, busy, done) =>
      musicStatus[kind] === 'analysing' ? busy
        : musicStatus[kind] === 'ready' ? done
          : musicStatus[kind] === 'failed' ? `Essentia ${kind} failed: ${musicStatus.error}` : '';
    if (layer.reactMode === 'beat') {
      text += ' ' + essentiaLine('beats', 'Essentia is finding the beats (~6 s, Hits until then)…', `♩ ${Math.round(musicStatus.bpm)} BPM`);
    }
    if (layer.react === 'melody') {
      text += ' ' + essentiaLine('melody', 'Essentia is tracing the melody (~10–20 s, Center until then)…', '♪ Melody traced.');
    }
  }
  el.sourceStatusNote.textContent = text.trim();
}

export function refreshCurveEditor() {
  const layer = getSelectedLayer();
  if (layer) {
    el.reactSource.value = layer.react || 'mix';
    el.reactMode.value = layer.reactMode || 'level';
  }
  updateSourceNote();
  for (const btn of el.curvePresets.querySelectorAll('button')) {
    btn.classList.toggle('active', Boolean(layer) && layer.band === btn.dataset.preset);
  }
}

function draw() {
  requestAnimationFrame(draw);
  const layer = getSelectedLayer();
  if (!layer || el.curveGraph.offsetParent === null) return; // hidden

  const { c, plotW, plotH, xOf, fOf, yOf } = geometry();
  const g = c.getContext('2d');
  const gains = layerCurve(layer);
  const bottom = PAD.top + plotH;

  g.clearRect(0, 0, c.width, c.height);
  g.fillStyle = '#070a12';
  g.fillRect(PAD.left, PAD.top, plotW, plotH);

  // Spectrum (dim) and the part of it this layer listens to (bright): the chosen source from
  // the song analysis while the song plays, otherwise the live full mix
  const a = state.live?.analysis;
  const tl = state.sourceTimeline;
  const source = layer.react || 'mix';
  const audio = document.getElementById('audioElement');
  if (tl && source !== 'mix' && state.sourceTrackKey === state.track?.key && !audio.paused) {
    const data = tl.data[source] || tl.data.center;
    const off = frameIndex(tl, audio.currentTime) * tl.bands;
    const step = 3;
    let b = 0;
    for (let x = PAD.left; x < PAD.left + plotW; x += step) {
      const f = fOf(x + step / 2);
      while (b < BAND_FREQS.length - 1 && BAND_FREQS[b + 1] <= f) b++;
      const v = f < BAND_FREQS[0] || f > 18000 ? 0 : data[off + b] / 255;
      const h = v * plotH;
      g.fillStyle = 'rgba(255, 184, 56, 0.3)';
      g.fillRect(x, bottom - h, step - 1, h);
      const w = Math.min(1, curveGainAt(gains, f) / CURVE_MAX_GAIN * 2);
      if (w > 0) {
        g.fillStyle = `rgba(255, 184, 56, ${0.2 + 0.6 * w})`;
        g.fillRect(x, bottom - h * Math.min(1, w), step - 1, h * Math.min(1, w));
      }
    }
  } else if (a) {
    const step = 3;
    for (let x = PAD.left; x < PAD.left + plotW; x += step) {
      const f = fOf(x + step / 2);
      const bin = Math.min(BIN_COUNT - 1, Math.max(1, Math.round((f * FFT_SIZE) / a.sampleRate)));
      const v = a.freqData[bin] / 255;
      const h = v * plotH;
      g.fillStyle = 'rgba(110, 125, 166, 0.35)';
      g.fillRect(x, bottom - h, step - 1, h);
      const w = Math.min(1, curveGainAt(gains, f) / CURVE_MAX_GAIN * 2);
      if (w > 0) {
        g.fillStyle = `rgba(56, 242, 255, ${0.15 + 0.55 * w})`;
        g.fillRect(x, bottom - h * Math.min(1, w), step - 1, h * Math.min(1, w));
      }
    }
  }

  // Grid: 1× line and frequency ticks
  g.strokeStyle = 'rgba(164, 177, 212, 0.25)';
  g.lineWidth = 1;
  g.setLineDash([4, 4]);
  g.beginPath();
  g.moveTo(PAD.left, yOf(1));
  g.lineTo(PAD.left + plotW, yOf(1));
  g.stroke();
  g.setLineDash([]);
  g.font = '15px Consolas, monospace';
  g.fillStyle = '#6e7da6';
  g.textAlign = 'center';
  g.textBaseline = 'top';
  CURVE_FREQS.forEach((f, i) => {
    const x = xOf(f);
    g.fillRect(x, bottom, 1, 4);
    g.fillText(FREQ_LABELS[i], x, bottom + 5);
  });
  g.textAlign = 'right';
  g.textBaseline = 'middle';
  g.fillText('2×', PAD.left - 5, yOf(2) + 6);
  g.fillText('1×', PAD.left - 5, yOf(1));
  g.fillText('0', PAD.left - 5, yOf(0) - 4);

  // Curve (filled) and its control points
  g.beginPath();
  g.moveTo(xOf(F_MIN), yOf(gains[0]));
  CURVE_FREQS.forEach((f, i) => g.lineTo(xOf(f), yOf(gains[i])));
  g.lineTo(xOf(18000), yOf(gains[gains.length - 1]));
  g.lineTo(xOf(18000), bottom);
  g.lineTo(xOf(F_MIN), bottom);
  g.closePath();
  g.fillStyle = 'rgba(255, 71, 184, 0.12)';
  g.fill();
  g.beginPath();
  g.moveTo(xOf(F_MIN), yOf(gains[0]));
  CURVE_FREQS.forEach((f, i) => g.lineTo(xOf(f), yOf(gains[i])));
  g.lineTo(xOf(18000), yOf(gains[gains.length - 1]));
  g.strokeStyle = '#ff47b8';
  g.lineWidth = 2.5;
  g.stroke();
  CURVE_FREQS.forEach((f, i) => {
    g.beginPath();
    g.arc(xOf(f), yOf(gains[i]), 6, 0, Math.PI * 2);
    g.fillStyle = '#ffb838';
    g.fill();
  });

  // Live reaction meter on the right edge
  const energy = state.live?.runtime?.layers.get(layer.id)?.energy || 0;
  const meterX = PAD.left + plotW + 8;
  const meterH = Math.min(1.5, energy) / 1.5 * plotH;
  g.fillStyle = '#141a2b';
  g.fillRect(meterX, PAD.top, 12, plotH);
  g.fillStyle = '#3dff9e';
  g.fillRect(meterX, bottom - meterH, 12, meterH);

  const srcLabel = source !== 'mix' ? ` • ${source}` : '';
  const modeLabel = layer.reactMode && layer.reactMode !== 'level' ? ` • ${layer.reactMode}` : '';
  el.curveReadout.textContent = `${curveLabel(layer)}${srcLabel}${modeLabel} • ${Math.round(energy * 100)}%`;
}

export function initCurveEditor(changed) {
  onCurveChanged = changed;

  for (const [key, label] of Object.entries(SOURCES)) {
    const opt = document.createElement('option');
    opt.value = key;
    opt.textContent = label;
    el.reactSource.appendChild(opt);
  }
  el.reactSource.addEventListener('change', () => {
    const layer = getSelectedLayer();
    if (!layer) return;
    layer.react = el.reactSource.value;
    updateSourceNote();
    onCurveChanged(layer);
  });
  el.reactMode.addEventListener('change', () => {
    const layer = getSelectedLayer();
    if (!layer) return;
    layer.reactMode = el.reactMode.value;
    updateSourceNote();
    onCurveChanged(layer);
  });
  on('sources-status', updateSourceNote);

  for (const [key, preset] of Object.entries(CURVE_PRESETS)) {
    const btn = document.createElement('button');
    btn.textContent = preset.label;
    btn.dataset.preset = key;
    btn.onclick = () => applyPreset(key);
    el.curvePresets.appendChild(btn);
  }

  const paint = (e) => {
    const layer = getSelectedLayer();
    if (!layer) return;
    const p = canvasPoint(e);
    setGain(layer, nearestIndex(p.x), geometry().gOf(p.y));
  };

  el.curveGraph.addEventListener('pointerdown', (e) => {
    dragging = true;
    el.curveGraph.setPointerCapture(e.pointerId);
    paint(e);
  });
  el.curveGraph.addEventListener('pointermove', (e) => {
    if (dragging) paint(e);
  });
  el.curveGraph.addEventListener('pointerup', () => {
    dragging = false;
    refreshCurveEditor();
  });
  el.curveGraph.addEventListener('dblclick', (e) => {
    const layer = getSelectedLayer();
    if (layer) setGain(layer, nearestIndex(canvasPoint(e).x), 1);
  });

  requestAnimationFrame(draw);
}
