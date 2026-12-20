// Scene renderer: draws all layers for one frame onto any 2D canvas context.
//
// Rendering is a pure function of (layers, metadata, time, analysis) plus a small per-layer
// "runtime" (oscilloscope trails, spectrum peak caps). The live preview and the offline
// exporter each own their own runtime, so they never interfere with each other.

import { getPixelSpriteCanvas, getCustomImage, spriteFrame, pixelArtFrames, svgDataUrl } from './sprites.js';
import { curveEnergyRaw, curveFluxRaw, smoothEnergy } from './analysis.js';
import { frameIndex, sourceLevelRaw, sourceFluxRaw, ensureMusic, beatAt, beatAccents, effectiveCurve } from './sources.js';
import { previewVideoFrame } from './video.js';
import { layerPosition, creditsLayout } from './state.js';

/** Reference resolution all pixel sizes are designed for. */
const BASE_W = 1280;
const BASE_H = 720;

// ---------------------------------------------------------------------------
// Per-layer runtime state
// ---------------------------------------------------------------------------
export function createRuntime() {
  return { layers: new Map(), lastT: null };
}

function layerRuntime(runtime, layer) {
  let rt = runtime.layers.get(layer.id);
  if (!rt) {
    rt = {
      peaks: new Float32Array(96),
      peakVel: new Float32Array(96),
      oscHistory: []
    };
    runtime.layers.set(layer.id, rt);
  }
  return rt;
}

// ---------------------------------------------------------------------------
// Superscope formula compiler (shared cache; formulas are pure)
// ---------------------------------------------------------------------------
const compiledScopes = new Map();

export function compileScopeFormula(layer) {
  const key = `${layer.fx}|||${layer.fy}`;
  const prev = compiledScopes.get(key);
  if (prev) return prev;

  const preamble = 'const { sin, cos, tan, asin, acos, atan, abs, sqrt, pow, min, max, floor, ceil, round, sign, atan2, exp, log, PI } = Math; const sqr = (x) => x * x;';
  let fnX = null;
  let fnY = null;
  let error = '';
  try {
    fnX = new Function('t', 'n', 'v', 'b', 'm', 'h', 'i', `${preamble} return (${layer.fx});`);
    fnY = new Function('t', 'n', 'v', 'b', 'm', 'h', 'i', `${preamble} return (${layer.fy});`);
    const tx = fnX(0, 0.5, 0, 0.5, 0.5, 0.5, 0.5);
    const ty = fnY(0, 0.5, 0, 0.5, 0.5, 0.5, 0.5);
    if (typeof tx !== 'number' || typeof ty !== 'number') {
      error = 'Formula must return numeric values';
    }
  } catch (err) {
    error = err.message;
  }
  const entry = { fnX, fnY, error };
  if (compiledScopes.size > 200) compiledScopes.clear();
  compiledScopes.set(key, entry);
  return entry;
}

// ---------------------------------------------------------------------------
// Layer renderers. All draw centred on (0, 0) inside a W × H box.
// ---------------------------------------------------------------------------

/** Small deterministic PRNG so star positions are random-looking but identical every run. */
function mulberry32(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let x = a;
    x = Math.imul(x ^ (x >>> 15), x | 1);
    x ^= x + Math.imul(x ^ (x >>> 7), x | 61);
    return ((x ^ (x >>> 14)) >>> 0) / 4294967296;
  };
}

/** Integer hash to [0, 1). Used for per-star random blink events. */
function hash01(a, b) {
  let h = Math.imul(a ^ 0x9e3779b9, 0x85ebca6b) ^ Math.imul(b + 0x7f4a7c15, 0xc2b2ae35);
  h = Math.imul(h ^ (h >>> 16), 0x45d9f3b);
  h ^= h >>> 13;
  return (h >>> 0) / 4294967296;
}

const MAX_STARS = 600;
const STARS = (() => {
  const rand = mulberry32(0x5eed64);
  return Array.from({ length: MAX_STARS }, () => ({
    x: rand() * 2 - 1,
    y: rand() * 2 - 1,
    z0: rand(),
    phase: rand(),
    rate: 0.6 + rand() * 2.2
  }));
})();

const fract = (x) => x - Math.floor(x);

/** '#rrggbb' + alpha to 'rgba(...)' */
function withAlpha(hex, alpha) {
  const m = /^#?([0-9a-f]{6})$/i.exec(String(hex).trim());
  if (!m) return hex;
  const n = parseInt(m[1], 16);
  return `rgba(${(n >> 16) & 255}, ${(n >> 8) & 255}, ${n & 255}, ${Math.max(0, Math.min(1, alpha)).toFixed(3)})`;
}

/**
 * 3D fly-through starfield. Stars travel from the vanishing point (vpx, vpy) towards the
 * viewer; `travel` is the accumulated distance (speed x time, boosted by the music).
 */
function drawStarfield(ctx, rc, W, H, opts, t, travel) {
  const count = Math.min(MAX_STARS, Math.max(0, Math.round(Number(opts.count) || 0)));
  if (count === 0) return;
  const baseAlpha = ctx.globalAlpha;
  const size = (opts.size ?? 1) * rc.scale;
  const twinkle = Math.max(0, Math.min(1, Number(opts.twinkle) || 0));
  const streak = Math.max(0, Math.min(1, Number(opts.streak) || 0));
  const spread = Math.max(W, H) * 0.5;
  const color = opts.color || '#ffffff';
  ctx.fillStyle = color;
  ctx.strokeStyle = color;

  for (let i = 0; i < count; i++) {
    const s = STARS[i];
    // z: 1 = far away, towards 0 = passing the camera
    const z = 1 - fract(s.z0 + travel);
    const depth = Math.max(0.04, z);
    const px = opts.vpx + (s.x / depth) * spread * 0.35;
    const py = opts.vpy + (s.y / depth) * spread * 0.35;
    if (px < -W / 2 || px > W / 2 || py < -H / 2 || py > H / 2) continue;

    const near = 1 - z;
    let alpha = Math.min(1, 0.3 + near * 1.5);
    const r = (1.1 + near * near * 3.2) * size;

    let flash = 0;
    if (twinkle > 0) {
      alpha *= 1 - twinkle * 0.6 * (0.5 + 0.5 * Math.sin(t * s.rate * 5 + s.phase * 6.283));
      // Occasional random blink: a short bright sparkle on a few stars at a time
      const cycleT = t * 0.8 + s.phase * 17;
      if (hash01(i, Math.floor(cycleT)) < twinkle * 0.06) flash = Math.max(0, 1 - fract(cycleT) * 3);
    }

    ctx.globalAlpha = baseAlpha * Math.min(1, alpha + flash);
    if (streak > 0 && near > 0.2) {
      // Warp streak back towards the vanishing point
      const z2 = Math.min(1, depth + streak * 0.25);
      ctx.lineWidth = Math.max(1, r * 0.8);
      ctx.beginPath();
      ctx.moveTo(px, py);
      ctx.lineTo(opts.vpx + (s.x / z2) * spread * 0.35, opts.vpy + (s.y / z2) * spread * 0.35);
      ctx.stroke();
    }
    ctx.fillRect(px - r / 2, py - r / 2, r, r);

    if (flash > 0) {
      const arm = (3 + flash * 9) * size;
      const thick = Math.max(1, size);
      ctx.fillRect(px - arm, py - thick / 2, arm * 2, thick);
      ctx.fillRect(px - thick / 2, py - arm, thick, arm * 2);
    }
  }
  ctx.globalAlpha = baseAlpha;
}

/** Advance a layer's starfield travel distance by one frame. */
function advanceTravel(lrt, layer, f, energy) {
  const speed = Number(layer.starSpeed ?? 0.08);
  const react = Number(layer.starReact ?? 1);
  lrt.travel = (lrt.travel || 0) + f.dt * speed * (1 + energy * react);
  return lrt.travel;
}

/** Default depth curve: back colour at the horizon blending evenly into the front colour. */
export const DEFAULT_DEPTH_CURVE = [0, 0.25, 0.5, 0.75, 1];

/** Value of a depth curve (evenly spaced points, 0..1 each) at depth p (0 = horizon, 1 = front). */
export function depthCurveAt(curve, p) {
  const pts = Array.isArray(curve) && curve.length >= 2 ? curve : DEFAULT_DEPTH_CURVE;
  const x = Math.max(0, Math.min(1, p)) * (pts.length - 1);
  const i = Math.min(pts.length - 2, Math.floor(x));
  const k = x - i;
  const v = (Number(pts[i]) || 0) * (1 - k) + (Number(pts[i + 1]) || 0) * k;
  return Math.max(0, Math.min(1, v));
}

/** Grid colour at depth p (0 = horizon, 1 = front): one colour, or back → front through the curve. */
function gridColorAt(layer, p) {
  const front = layer.accent || '#38f2ff';
  if (!layer.gridDepthColors) return front;
  return mixHex(layer.accent2 || '#ff47b8', front, depthCurveAt(layer.depthCurve, p));
}

/**
 * Perspective floor grid. The lines are drawn as a mask in an off-screen buffer, then either
 * coloured (normal) or punched out of a solid floor (inverted), coloured by depth and faded
 * towards the horizon. The buffer covers the floor: from the horizon to the bottom of the box.
 */
function drawFloorGrid(ctx, rc, layer, W, H, t, energy, lrt, baseAlpha, horizonY, floorH) {
  const bw = Math.max(1, Math.ceil(W));
  const bh = Math.max(1, Math.ceil(floorH));
  if (!lrt.grid || lrt.grid.canvas.width !== bw || lrt.grid.canvas.height !== bh) {
    const canvas = new OffscreenCanvas(bw, bh);
    lrt.grid = { canvas, ctx: canvas.getContext('2d') };
  }
  const g = lrt.grid.ctx;
  g.globalCompositeOperation = 'source-over';
  g.globalAlpha = 1;
  g.clearRect(0, 0, bw, bh);

  const invert = Boolean(layer.gridInvert);
  const fade = Math.max(0, Math.min(1, Number(layer.gridFade ?? 0.85)));
  const rows = Math.max(2, Math.min(60, Math.round(Number(layer.gridRows) || 14)));
  const cols = Math.max(2, Math.min(64, Math.round(Number(layer.gridCols) || 16)));
  const lineWidth = Math.max(0.5, Number(layer.gridWidth ?? 1.4)) * rc.scale;
  const scroll = (t * Number(layer.gridSpeed ?? 0.9)) % 1;
  const cx = bw / 2;

  // 1. Line mask: rows scrolling towards the viewer + columns converging on the horizon
  g.strokeStyle = '#ffffff';
  g.lineWidth = lineWidth;
  g.beginPath();
  for (let i = 0; i < rows; i++) {
    const p = (i + ((scroll % 1) + 1) % 1) / rows; // 0 = horizon, 1 = front
    const y = Math.pow(p, 1.9) * floorH;
    g.moveTo(0, y);
    g.lineTo(bw, y);
  }
  // Spacing scales with the column count; at 16 columns this matches the original look
  const topStep = (W * 0.48) / cols;
  const bottomStep = (W * 2.56) / cols;
  for (let i = -cols; i <= cols; i++) {
    g.moveTo(cx + i * topStep, 0);
    g.lineTo(cx + i * bottomStep, floorH);
  }
  g.stroke();

  // 2. Colour: tint the lines, or fill the floor everywhere except the lines
  const colorGrad = g.createLinearGradient(0, 0, 0, bh);
  const alphaGrad = g.createLinearGradient(0, 0, 0, bh);
  const STOPS = 12;
  for (let s = 0; s <= STOPS; s++) {
    const yFrac = s / STOPS;
    const p = Math.pow(yFrac, 1 / 1.9); // screen height → depth (inverse of the perspective)
    colorGrad.addColorStop(yFrac, gridColorAt(layer, p));
    alphaGrad.addColorStop(yFrac, `rgba(0,0,0,${((1 - fade) + fade * Math.pow(p, 1.3)).toFixed(3)})`);
  }
  g.globalCompositeOperation = invert ? 'source-out' : 'source-in';
  g.fillStyle = colorGrad;
  g.fillRect(0, 0, bw, bh);

  // 3. Fade towards the horizon
  g.globalCompositeOperation = 'destination-in';
  g.fillStyle = alphaGrad;
  g.fillRect(0, 0, bw, bh);
  g.globalCompositeOperation = 'source-over';

  ctx.save();
  // A solid floor needs more presence than thin lines
  const brightness = Math.max(0, Number(layer.gridBrightness ?? 1));
  ctx.globalAlpha = Math.min(1, baseAlpha * brightness * (invert ? 0.7 + energy * 0.3 : 0.25 + energy * 0.35));
  ctx.drawImage(lrt.grid.canvas, -W / 2, horizonY, bw, bh);
  ctx.restore();
}

function renderBackdrop(ctx, rc, layer, W, H, f, energy, lrt) {
  const t = f.t;
  const g = ctx.createLinearGradient(0, -H / 2, 0, H / 2);
  g.addColorStop(0, layer.colorA || '#0b1026');
  g.addColorStop(1, layer.colorB || '#1b1140');
  ctx.fillStyle = g;
  ctx.fillRect(-W / 2, -H / 2, W, H);

  const accent = layer.accent || '#38f2ff';
  const style = layer.style || 'copper-grid';
  const baseAlpha = ctx.globalAlpha;
  const hasGrid = style === 'copper-grid' || style === 'synth-grid';
  const horizonY = H * 0.06;
  const floorH = H * 0.44;

  // Fly-through stars (kept above the horizon when there is a floor grid)
  const travel = advanceTravel(lrt, layer, f, energy);
  if ((Number(layer.stars) || 0) > 0) {
    ctx.save();
    if (hasGrid) {
      ctx.beginPath();
      ctx.rect(-W / 2, -H / 2, W, H / 2 + horizonY);
      ctx.clip();
    }
    drawStarfield(ctx, rc, W, H, {
      count: layer.stars,
      size: 1 + energy * 0.6,
      twinkle: layer.twinkle ?? 0.35,
      color: layer.starColor || '#ffffff',
      vpx: 0,
      vpy: hasGrid ? horizonY - H * 0.12 : 0
    }, t, travel);
    ctx.restore();
  }

  if (style === 'copper-grid' || style === 'copper-bars') {
    // Amiga horizontal copper shimmer bars
    // Each bar fades relative to the one above it, so the stack tapers off downwards
    const barCount = 12;
    let barAlpha = baseAlpha;
    for (let i = 0; i < barCount; i++) {
      const cy = -H * 0.42 + (i / barCount) * H * 0.45 + Math.sin(t * 1.6 + i * 0.5) * 8 * rc.scale;
      const alpha = (0.04 + energy * 0.08) * (1 - i / barCount);
      ctx.fillStyle = i % 2 === 0 ? accent : '#ff47b8';
      barAlpha = Math.min(1, barAlpha * (0.4 + alpha * 4));
      ctx.globalAlpha = barAlpha;
      ctx.fillRect(-W / 2, cy, W, Math.max(2, H * 0.008));
    }
    ctx.globalAlpha = baseAlpha;
  }

  if (hasGrid) {
    drawFloorGrid(ctx, rc, layer, W, H, t, energy, lrt, baseAlpha, horizonY, floorH);

    // Horizon haze hides where the grid converges and adds depth
    const haze = Math.max(0, Math.min(1, Number(layer.haze ?? 0.7)));
    if (haze > 0) {
      const hazeColor = layer.hazeColor || '#3a2a6e';
      const band = H * 0.22;
      const hg = ctx.createLinearGradient(0, horizonY - band, 0, horizonY + band * 1.2);
      hg.addColorStop(0, withAlpha(hazeColor, 0));
      hg.addColorStop(0.45, withAlpha(hazeColor, haze));
      hg.addColorStop(0.6, withAlpha(hazeColor, haze * 0.85));
      hg.addColorStop(1, withAlpha(hazeColor, 0));
      ctx.globalAlpha = baseAlpha;
      ctx.fillStyle = hg;
      ctx.fillRect(-W / 2, horizonY - band, W, band * 2.2);
    }
  }
  ctx.globalAlpha = baseAlpha;
}

function renderStarfield(ctx, rc, layer, W, H, f, energy, lrt) {
  const travel = advanceTravel(lrt, layer, f, energy);
  drawStarfield(ctx, rc, W, H, {
    count: layer.stars,
    size: (Number(layer.starSize) || 1) * (1 + energy * 0.5),
    twinkle: layer.twinkle,
    streak: layer.streak,
    color: layer.starColor,
    vpx: (Number(layer.vpX) || 0) * W,
    vpy: (Number(layer.vpY) || 0) * H
  }, f.t, travel);
}

// ---------------------------------------------------------------------------
// Smoke / fog: tileable fBm noise texture scrolled in sheets, faded towards the top
// ---------------------------------------------------------------------------
let smokeTexture = null;

function getSmokeTexture() {
  if (smokeTexture) return smokeTexture;
  const TW = 256;
  const TH = 128;
  const rand = mulberry32(0xf06);
  const octaves = [4, 8, 16, 32].map((p) => {
    const py = Math.max(1, p / 2);
    const g = new Float32Array(p * py);
    for (let i = 0; i < g.length; i++) g[i] = rand();
    return { px: p, py, g };
  });
  const smooth = (x) => x * x * (3 - 2 * x);
  const canvas = new OffscreenCanvas(TW, TH);
  const c2 = canvas.getContext('2d');
  const img = c2.createImageData(TW, TH);
  for (let y = 0; y < TH; y++) {
    for (let x = 0; x < TW; x++) {
      let v = 0;
      let amp = 0.55;
      let norm = 0;
      for (const { px, py, g } of octaves) {
        // Lattice wraps with its period, so the texture tiles seamlessly
        const fx = (x / TW) * px;
        const fy = (y / TH) * py;
        const x0 = Math.floor(fx);
        const y0 = Math.floor(fy);
        const tx = smooth(fx - x0);
        const ty = smooth(fy - y0);
        const at = (ix, iy) => g[(iy % py) * px + (ix % px)];
        const a = at(x0, y0) + (at(x0 + 1, y0) - at(x0, y0)) * tx;
        const b = at(x0, y0 + 1) + (at(x0 + 1, y0 + 1) - at(x0, y0 + 1)) * tx;
        v += (a + (b - a) * ty) * amp;
        norm += amp;
        amp *= 0.5;
      }
      v /= norm;
      const alpha = Math.max(0, Math.min(1, (v - 0.35) * 2.2));
      const o = (y * TW + x) * 4;
      img.data[o] = 255;
      img.data[o + 1] = 255;
      img.data[o + 2] = 255;
      img.data[o + 3] = Math.round(alpha * alpha * 255);
    }
  }
  c2.putImageData(img, 0, 0);
  smokeTexture = canvas;
  return canvas;
}

function renderSmoke(ctx, rc, layer, W, H, f, energy, lrt) {
  const tex = getSmokeTexture();
  // Work at half resolution: smoke is soft anyway
  const bw = Math.max(16, Math.ceil(W / 2));
  const bh = Math.max(16, Math.ceil(H / 2));
  if (!lrt.smoke || lrt.smoke.canvas.width !== bw || lrt.smoke.canvas.height !== bh) {
    const canvas = new OffscreenCanvas(bw, bh);
    lrt.smoke = { canvas, ctx: canvas.getContext('2d') };
  }
  const s = lrt.smoke.ctx;
  s.globalCompositeOperation = 'source-over';
  s.globalAlpha = 1;
  s.clearRect(0, 0, bw, bh);
  // A repeating pattern lets the GPU wrap the texture itself, so there are no tile edges
  // (drawing separate tiles leaves visible seams where neighbouring copies meet)
  if (!lrt.smokePattern || lrt.smokePatternCtx !== s) {
    lrt.smokePattern = s.createPattern(tex, 'repeat');
    lrt.smokePatternCtx = s;
  }

  const speed = Number(layer.smokeSpeed ?? 0.04);
  const scale = Math.max(0.3, Number(layer.smokeScale ?? 1));
  // Three sheets at different sizes and speeds (one drifting the other way) = evolving smoke
  const sheets = [
    { k: 1.0, v: 1.0, a: 0.75 },
    { k: 0.62, v: -1.6, a: 0.55 },
    { k: 1.7, v: 0.55, a: 0.6 }
  ];
  s.fillStyle = lrt.smokePattern;
  for (const sh of sheets) {
    const th = bh * 1.1 * sh.k * scale;
    const tw = th * (tex.width / tex.height);
    const offset = (((f.t * speed * sh.v * bw) % tw) + tw) % tw;
    const yOff = bh - th + Math.sin(f.t * 0.13 * sh.v) * th * 0.05;
    lrt.smokePattern.setTransform(
      new DOMMatrix().translateSelf(-offset, yOff).scaleSelf(tw / tex.width, th / tex.height)
    );
    s.globalAlpha = sh.a;
    s.fillRect(0, 0, bw, bh);
  }

  // Fade towards the top, then tint
  s.globalAlpha = 1;
  s.globalCompositeOperation = 'destination-in';
  const mask = s.createLinearGradient(0, 0, 0, bh);
  mask.addColorStop(0, 'rgba(0,0,0,0)');
  mask.addColorStop(0.55, 'rgba(0,0,0,0.6)');
  mask.addColorStop(1, 'rgba(0,0,0,1)');
  s.fillStyle = mask;
  s.fillRect(0, 0, bw, bh);
  s.globalCompositeOperation = 'source-in';
  s.fillStyle = layer.colorA || '#8c96c8';
  s.fillRect(0, 0, bw, bh);

  const density = Math.max(0, Math.min(1, Number(layer.density ?? 0.5)));
  const puff = 1 + energy * Number(layer.smokeReact ?? 0.6);
  ctx.save();
  ctx.globalAlpha *= Math.min(1, density * puff);
  ctx.imageSmoothingEnabled = true;
  ctx.drawImage(lrt.smoke.canvas, -W / 2, -H / 2, W, H);
  ctx.restore();
}


function renderSuperscope(ctx, rc, layer, W, H, f) {
  const compiled = compileScopeFormula(layer);
  if (!compiled.fnX || !compiled.fnY) return;

  const t = f.t;
  const bands = f.analysis.bands;
  const waveData = f.analysis.waveData;
  const pts = Math.max(32, Math.min(512, Number(layer.points) || 200));
  const b = bands.sub;
  const m = (bands.lowMid + bands.highMid) * 0.5;
  const h = bands.treble;

  const grad = ctx.createLinearGradient(-W / 2, -H / 2, W / 2, H / 2);
  grad.addColorStop(0, layer.colorA || '#38f2ff');
  grad.addColorStop(1, layer.colorB || '#ff47b8');
  ctx.strokeStyle = grad;
  ctx.fillStyle = grad;
  ctx.lineWidth = (Number(layer.lineWidth) || 2.5) * rc.scale;
  ctx.lineJoin = 'round';
  ctx.lineCap = 'round';

  const sample = (n) => {
    const wi = Math.min(waveData.length - 1, Math.floor(n * (waveData.length - 1)));
    return (waveData[wi] - 128) / 128;
  };

  const mode = layer.scopeMode || 'lines';
  if (mode === 'dots') {
    const dotR = Math.max(1.5, ctx.lineWidth * 1.15);
    for (let i = 0; i < pts; i++) {
      const n = i / (pts - 1);
      const v = sample(n);
      let px, py;
      try {
        px = compiled.fnX(t, n, v, b, m, h, n);
        py = compiled.fnY(t, n, v, b, m, h, n);
      } catch {
        continue;
      }
      if (!Number.isFinite(px) || !Number.isFinite(py)) continue;
      ctx.beginPath();
      ctx.arc(px * (W * 0.45), py * (H * 0.45), dotR, 0, Math.PI * 2);
      ctx.fill();
    }
  } else {
    ctx.beginPath();
    let started = false;
    for (let i = 0; i < pts; i++) {
      const n = i / (pts - 1);
      const v = sample(n);
      let px, py;
      try {
        px = compiled.fnX(t, n, v, b, m, h, n);
        py = compiled.fnY(t, n, v, b, m, h, n);
      } catch {
        continue;
      }
      if (!Number.isFinite(px) || !Number.isFinite(py)) continue;
      const cx = px * (W * 0.45);
      const cy = py * (H * 0.45);
      if (!started) {
        ctx.moveTo(cx, cy);
        started = true;
      } else {
        ctx.lineTo(cx, cy);
      }
    }
    ctx.stroke();

    if (mode === 'ribbon') {
      ctx.globalAlpha *= 0.3;
      ctx.lineWidth *= 2.4;
      ctx.stroke();
    }
  }
}

/** Mix two '#rrggbb' colours. */
function mixHex(a, b, k) {
  const pa = parseInt(String(a).slice(1), 16);
  const pb = parseInt(String(b).slice(1), 16);
  if (!Number.isFinite(pa) || !Number.isFinite(pb)) return a;
  const ch = (shift) => Math.round(((pa >> shift) & 255) * (1 - k) + ((pb >> shift) & 255) * k);
  return `#${((1 << 24) | (ch(16) << 16) | (ch(8) << 8) | ch(0)).toString(16).slice(1)}`;
}

/** Bottom / middle / top colours of a spectrum layer and where the middle and top zones start. */
function spectrumPalette(layer) {
  const low = layer.colorA || '#38f2ff';
  const high = layer.colorB || '#ff47b8';
  const mid = layer.colorMid || mixHex(low, high, 0.5);
  const midStart = Math.max(0, Math.min(1, Number(layer.midStart ?? 0.55)));
  const highStart = Math.max(midStart, Math.min(1, Number(layer.highStart ?? 0.8)));
  return { low, mid, high, midStart, highStart };
}

function renderSpectrum(ctx, rc, layer, W, H, f, _energy, lrt) {
  const freqData = f.analysis.freqData;
  const bars = Math.max(8, Math.min(96, Number(layer.barCount) || 48));
  const mode = layer.specMode || 'led';
  const stepW = W / bars;
  const barW = Math.max(2, stepW * 0.72);
  const pal = spectrumPalette(layer);
  const zones = layer.colorMode === 'zones';
  const interp = layer.colorMode === 'interp';
  const peakStyle = layer.peakStyle || 'cap';
  const peakColor = layer.peakColor || '#ffffff';
  const baseAlpha = ctx.globalAlpha;

  // Vertical colour ramp: smooth gradient through the three colours
  const grad = ctx.createLinearGradient(0, H / 2, 0, -H / 2);
  grad.addColorStop(0, pal.low);
  grad.addColorStop(pal.midStart, pal.mid);
  grad.addColorStop(Math.min(1, Math.max(pal.midStart, pal.highStart)), pal.high);
  grad.addColorStop(1, pal.high);
  const colorAt = (frac) => (frac >= pal.highStart ? pal.high : frac >= pal.midStart ? pal.mid : pal.low);
  // Smoothly interpolated solid colour at a height fraction (bottom → middle → top)
  const blendAt = (frac) => {
    if (frac <= 0) return pal.low;
    if (frac < pal.midStart) return mixHex(pal.low, pal.mid, frac / pal.midStart);
    if (frac < pal.highStart) return mixHex(pal.mid, pal.high, (frac - pal.midStart) / Math.max(1e-6, pal.highStart - pal.midStart));
    return pal.high;
  };

  // Peak caps fall with gravity; expressed per 60 Hz reference frame and scaled to dt
  const steps = Math.min(6, f.dt * 60);
  const gravity = 0.35 * rc.scale;

  // LED geometry: a fixed number of rows over the full layer height
  const rows = Math.max(4, Math.min(48, Math.round(Number(layer.ledRows) || 14)));
  const pitch = H / rows;
  const gapFrac = Math.max(0.05, Math.min(0.8, Number(layer.ledGap ?? 0.3)));
  const segH = Math.max(1, pitch * (1 - gapFrac));
  const unlit = Math.max(0, Math.min(1, Number(layer.unlitAlpha ?? 0.08)));

  for (let i = 0; i < bars; i++) {
    // Logarithmic distribution across musical spectrum
    const frac = i / bars;
    const bin = Math.min(freqData.length - 1, Math.floor(Math.pow(frac, 1.55) * (freqData.length * 0.55)));
    const mag = Math.max(0.04, Math.min(1, freqData[bin] / 255));
    const bh = mag * H * 0.92;
    const bx = -W / 2 + i * stepW + (stepW - barW) * 0.5;

    if (bh >= lrt.peaks[i]) {
      lrt.peaks[i] = bh;
      lrt.peakVel[i] = 0;
    } else {
      lrt.peakVel[i] += gravity * steps;
      lrt.peaks[i] = Math.max(0, lrt.peaks[i] - lrt.peakVel[i] * steps);
    }

    if (mode === 'led') {
      const lit = Math.floor(bh / pitch);
      for (let s = 0; s < rows; s++) {
        const isLit = s < lit;
        if (!isLit && unlit <= 0) break;
        const sy = H / 2 - (s + 1) * pitch + (pitch - segH) / 2;
        ctx.fillStyle = zones ? colorAt((s + 0.5) / rows) : interp ? blendAt((s + 0.5) / rows) : grad;
        ctx.globalAlpha = baseAlpha * (isLit ? 1 : unlit);
        ctx.fillRect(bx, sy, barW, segH);
      }
      ctx.globalAlpha = baseAlpha;
      if (peakStyle !== 'off') {
        ctx.fillStyle = peakColor;
        if (peakStyle === 'led') {
          // Classic: the peak is a lit LED that falls down the column
          const row = Math.min(rows - 1, Math.floor(lrt.peaks[i] / pitch));
          if (row >= lit) ctx.fillRect(bx, H / 2 - (row + 1) * pitch + (pitch - segH) / 2, barW, segH);
        } else {
          const capH = Math.max(2, Math.min(4 * rc.scale, segH * 0.65));
          ctx.fillRect(bx, H / 2 - lrt.peaks[i] - capH - 2 * rc.scale, barW, capH);
        }
      }
    } else {
      const y0 = mode === 'mirror' ? -bh * 0.5 : H / 2 - bh;
      if (interp) {
        // Whole bar takes the blended colour of its current height
        ctx.fillStyle = blendAt(mag);
        ctx.fillRect(bx, y0, barW, bh);
      } else if (zones && mode === 'mirror') {
        // Mirrored bars: one colour per bar, by its height
        ctx.fillStyle = colorAt(mag);
        ctx.fillRect(bx, y0, barW, bh);
      } else if (zones) {
        // Hard colour bands, each clipped to the bar
        for (const [from, to, color] of [[0, pal.midStart, pal.low], [pal.midStart, pal.highStart, pal.mid], [pal.highStart, 1, pal.high]]) {
          const top = Math.max(H / 2 - to * H, y0);
          const bottom = H / 2 - from * H;
          if (bottom > top) {
            ctx.fillStyle = color;
            ctx.fillRect(bx, top, barW, bottom - top);
          }
        }
      } else {
        ctx.fillStyle = grad;
        ctx.fillRect(bx, y0, barW, bh);
      }
      if (mode !== 'mirror' && peakStyle !== 'off') {
        const capH = 2.5 * rc.scale;
        ctx.fillStyle = peakColor;
        ctx.fillRect(bx, H / 2 - lrt.peaks[i] - capH - 2 * rc.scale, barW, capH);
      }
    }
  }
}

function renderOscilloscope(ctx, rc, layer, W, H, f, energy, lrt) {
  const nowSec = f.t;
  const bandLevel = Math.max(0, Math.min(2, Number(energy) || 0));
  const fadeDuration = Math.max(0.05, Math.min(3.0, Number(layer.fadeTime ?? 0.65)));

  const waveData = f.analysis.waveData;
  const hasWave = f.analysis.hasAudio;
  const points = 256;
  const wave = new Float32Array(points);

  // Band reactivity boosts waveform gain/punch dynamically on the chosen band
  const bandBoost = 0.75 + bandLevel * 1.15;

  for (let i = 0; i < points; i++) {
    const frac = i / (points - 1);
    if (hasWave) {
      const idx = Math.min(waveData.length - 1, Math.floor(frac * (waveData.length - 1)));
      wave[i] = ((waveData[idx] - 128) / 128) * bandBoost;
    } else {
      wave[i] = Math.sin(frac * Math.PI * 6 + nowSec * 5) * (0.18 + bandLevel * 0.45);
    }
  }

  // Record snapshot with timestamp and prune frames older than fadeDuration
  const history = lrt.oscHistory;
  history.push({ time: nowSec, wave });
  while (history.length > 0 && (nowSec - history[0].time) > fadeDuration) {
    history.shift();
  }
  if (history.length > 120) history.shift();

  const colorA = layer.colorA || '#38f2ff';
  const colorB = layer.colorB || '#ff47b8';
  const baseWidth = Math.max(1, Number(layer.lineWidth ?? 2.5)) * rc.scale;
  const ampScale = H * 0.42 * (layer.waveGain || 1.2);
  const mode = String(layer.oscMode || 'phosphor').toLowerCase();
  const baseAlpha = ctx.globalAlpha;
  const isCircular = mode.includes('circ');
  const isFilled = !isCircular && mode.includes('fill');
  const minDim = Math.min(W, H);

  ctx.save();
  ctx.lineJoin = 'round';
  ctx.lineCap = 'round';

  function tracePoints(g, frameWave, circular) {
    g.beginPath();
    if (circular) {
      const baseRadius = minDim * 0.30;
      for (let i = 0; i <= points; i++) {
        const idx = i % points;
        const angle = (i / points) * Math.PI * 2 - Math.PI / 2;
        const r = Math.max(4, baseRadius + frameWave[idx] * (minDim * 0.16));
        const px = Math.cos(angle) * r;
        const py = Math.sin(angle) * r;
        if (i === 0) g.moveTo(px, py);
        else g.lineTo(px, py);
      }
      g.closePath();
    } else {
      for (let i = 0; i < points; i++) {
        const px = -W / 2 + (i / (points - 1)) * W;
        const py = Math.max(-H / 2, Math.min(H / 2, frameWave[i] * ampScale));
        if (i === 0) g.moveTo(px, py);
        else g.lineTo(px, py);
      }
    }
  }

  // Older traces (phosphor afterimages). Wide canvas strokes are expensive (~1 ms each at
  // 1080p), hairlines are nearly free. So the trails are drawn as 1-pixel hairlines into a
  // buffer at 1/k resolution and scaled back up by k, which gives soft k-pixel-wide lines.
  // Glow is added afterwards by the layer glow pass.
  function drawTrails(strokeStyle, alphaFor, trailWidth) {
    const older = history.length - 1;
    if (older < 1) return;
    const k = Math.max(1, trailWidth);
    const pad = 4 * k;
    const bw = Math.ceil((W + pad * 2) / k);
    const bh = Math.ceil((H + pad * 2) / k);
    if (!lrt.trail || lrt.trail.canvas.width !== bw || lrt.trail.canvas.height !== bh) {
      const canvas = new OffscreenCanvas(bw, bh);
      lrt.trail = { canvas, ctx: canvas.getContext('2d') };
    }
    const tctx = lrt.trail.ctx;
    tctx.setTransform(1, 0, 0, 1, 0, 0);
    tctx.clearRect(0, 0, bw, bh);
    tctx.setTransform(1 / k, 0, 0, 1 / k, bw / 2, bh / 2);
    tctx.lineWidth = k; // = 1 device pixel in the reduced buffer
    tctx.strokeStyle = typeof strokeStyle === 'function' ? strokeStyle(tctx) : strokeStyle;

    for (let hIdx = 0; hIdx < older; hIdx++) {
      const entry = history[hIdx];
      const life = Math.max(0, 1 - Math.max(0, nowSec - entry.time) / fadeDuration);
      tracePoints(tctx, entry.wave, isCircular);
      tctx.globalAlpha = alphaFor(life);
      tctx.stroke();
    }

    ctx.save();
    ctx.globalAlpha = baseAlpha;
    ctx.imageSmoothingEnabled = true;
    ctx.drawImage(lrt.trail.canvas, -bw * k / 2, -bh * k / 2, bw * k, bh * k);
    ctx.restore();
  }

  if (isFilled) {
    drawTrails(colorB, (life) => Math.pow(life, 1.8) * 0.35, baseWidth * 0.8);

    tracePoints(ctx, wave, false);
    ctx.lineTo(W / 2, 0);
    ctx.lineTo(-W / 2, 0);
    ctx.closePath();
    const fillGrad = ctx.createLinearGradient(0, -H / 2, 0, H / 2);
    fillGrad.addColorStop(0, colorA);
    fillGrad.addColorStop(0.5, colorB);
    fillGrad.addColorStop(1, colorA);
    ctx.fillStyle = fillGrad;
    ctx.globalAlpha = baseAlpha * 0.45;
    ctx.fill();

    tracePoints(ctx, wave, false);
    ctx.strokeStyle = colorA;
    ctx.globalAlpha = baseAlpha * 0.95;
    ctx.lineWidth = baseWidth;
    ctx.stroke();
  } else {
    const trailStyle = !isCircular ? colorB : (g) => {
      const baseRadius = minDim * 0.30;
      const grad = g.createLinearGradient(-baseRadius, -baseRadius, baseRadius, baseRadius);
      grad.addColorStop(0, colorA);
      grad.addColorStop(1, colorB);
      return grad;
    };
    drawTrails(trailStyle, (life) => Math.pow(life, 1.7) * 0.55, baseWidth * 0.8);

    // Newest trace at full brightness
    tracePoints(ctx, wave, isCircular);
    ctx.strokeStyle = colorA;
    ctx.globalAlpha = baseAlpha * 0.98;
    ctx.lineWidth = baseWidth;
    ctx.stroke();
  }

  ctx.restore();
}

function fitContain(srcW, srcH, W, H) {
  const aspect = srcW / Math.max(1, srcH);
  let dw = W;
  let dh = W / aspect;
  if (dh > H) {
    dh = H;
    dw = H * aspect;
  }
  return [dw, dh];
}

function renderPixelSprite(ctx, rc, layer, W, H, f) {
  // Custom pixel art stored in the layout (e.g. drawn by Claude) replaces the built-in sprite
  const art = layer.pixelArt ? pixelArtFrames(layer.pixelArt) : null;
  const spriteCanvas = art
    ? art.frames[Math.floor(f.t * art.fps * (Number(layer.animSpeed) || 1)) % art.frames.length]
    : getPixelSpriteCanvas(layer.spriteKey || 'boing');
  const prevSmooth = ctx.imageSmoothingEnabled;
  ctx.imageSmoothingEnabled = layer.pixelCrisp === false;
  const [dw, dh] = fitContain(spriteCanvas.width, spriteCanvas.height, W, H);
  ctx.drawImage(spriteCanvas, -dw / 2, -dh / 2, dw, dh);
  ctx.imageSmoothingEnabled = prevSmooth;
}

/**
 * Image sequence: a folder of numbered frames played at `sheetFps`. All frames are requested
 * up front; while a frame is still loading (preview only) the last shown frame is kept.
 */
/** SVG frames stored in the layout, as image URLs. */
function svgFrameUrls(layer) {
  return Array.isArray(layer.svgFrames)
    ? layer.svgFrames.filter((svg) => typeof svg === 'string' && svg.trim()).map(svgDataUrl).filter(Boolean)
    : [];
}

function sequenceFrame(layer, lrt, clock) {
  const urls = layer.source === 'svg'
    ? svgFrameUrls(layer)
    : (Array.isArray(layer.sequenceUrls) ? layer.sequenceUrls : []);
  if (urls.length === 0) return null;
  const key = urls.join('|');
  if (lrt.seqKey !== key) {
    urls.forEach((u) => getCustomImage(u));
    lrt.seqKey = key;
    lrt.seqLast = null;
  }
  const fps = Math.max(0.1, Number(layer.sheetFps) || 10);
  const index = ((Math.floor(clock * fps) % urls.length) + urls.length) % urls.length;
  const entry = getCustomImage(urls[index]);
  if (entry.loaded) lrt.seqLast = entry;
  const shown = entry.loaded ? entry : lrt.seqLast;
  if (!shown) return null;
  const img = shown.img;
  const sw = img.naturalWidth || 512;
  const sh = img.naturalHeight || 512;
  return { source: img, sx: 0, sy: 0, sw, sh };
}

/** Every image URL a sprite layer may draw (used to preload before export). */
export function spriteUrlsFor(layer, metadata) {
  if (layer.source === 'sequence') return Array.isArray(layer.sequenceUrls) ? layer.sequenceUrls : [];
  if (layer.source === 'svg') return svgFrameUrls(layer);
  const url = spriteUrlFor(layer, metadata);
  return url ? [url] : [];
}

/** Which image a sprite layer shows: its own file, or the current track's Game Sprite slot. */
export function spriteUrlFor(layer, metadata) {
  if (layer.source === 'track1') return metadata?.sprite1 || '';
  if (layer.source === 'track2') return metadata?.sprite2 || '';
  return layer.imageUrl;
}

function renderImageSprite(ctx, rc, layer, W, H, f, energy, lrt) {
  const url = spriteUrlFor(layer, f.metadata);
  const entry = getCustomImage(url);

  // Animation clock: steady speed, or driven by the music (faster on loud parts)
  const speed = Number(layer.animSpeed ?? 1);
  if (layer.animMode === 'music') {
    lrt.animClock = (lrt.animClock || 0) + f.dt * speed * (0.25 + Math.min(2, energy) * 1.75);
  } else {
    lrt.animClock = f.t * speed;
  }
  const frame = layer.source === 'sequence' || layer.source === 'svg'
    ? sequenceFrame(layer, lrt, lrt.animClock)
    : spriteFrame(entry, layer, lrt.animClock);

  if (!frame) {
    if (f.isExport) return; // never bake the placeholder into a video
    ctx.strokeStyle = 'rgba(255, 184, 56, 0.7)';
    ctx.setLineDash([6, 4]);
    ctx.strokeRect(-W / 2, -H / 2, W, H);
    ctx.setLineDash([]);
    ctx.fillStyle = '#ffb838';
    ctx.font = `600 ${Math.max(12, Math.round(H * 0.12))}px monospace`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    const hint = layer.source?.startsWith('track') ? 'No Game Sprite set for this track'
      : layer.source === 'sequence' ? 'Choose an image sequence folder'
        : layer.source === 'svg' ? 'No vector art in this layer' : 'Select Image Sprite';
    ctx.fillText(hint, 0, 0, W * 0.95);
    return;
  }
  const prevSmooth = ctx.imageSmoothingEnabled;
  ctx.imageSmoothingEnabled = !layer.pixelCrisp;
  const [dw, dh] = fitContain(frame.sw, frame.sh, W, H);
  if (layer.flipX) ctx.scale(-1, 1);
  ctx.drawImage(frame.source, frame.sx, frame.sy, frame.sw, frame.sh, -dw / 2, -dh / 2, dw, dh);
  if (layer.flipX) ctx.scale(-1, 1);
  ctx.imageSmoothingEnabled = prevSmooth;
}

// ---------------------------------------------------------------------------
// How strongly a layer reacts right now
// ---------------------------------------------------------------------------
const HIT_DECAY_SEC = 0.15;

/**
 * A layer's reaction, 0..1.5. "Level" follows how loud its frequency range is; "Hits" reacts
 * to sudden rises (onsets) in that range and lets each one fade. With a song analysis, the
 * source can be the percussive, harmonic or centre part instead of the full mix; without one
 * (still analysing, or the synth loop) everything falls back to the full mix.
 */
function layerEnergy(frame, layer, lrt) {
  const tl = frame.sources?.timeline || null;
  const gains = effectiveCurve(layer, tl); // Song presets follow this song's zones
  const idx = tl ? frameIndex(tl, frame.sources.t) : -1;
  let source = layer.react || 'mix';
  if (source === 'melody' && tl) {
    ensureMusic(tl, 'melody'); // starts Essentia once; until it's done, follow the centre
    if (!tl.data.melody) source = 'center';
  }

  // Beat: pulses on the beats Essentia tracked (every beat, every 2nd, or once per bar). Each
  // pulse is as big as the layer's part of the song (source + graph) is loud on that beat.
  if (layer.reactMode === 'beat' && tl) {
    ensureMusic(tl, 'beats');
    const t = frame.sources.t;
    const beat = beatAt(tl, t);
    if (beat) {
      const every = [1, 2, 4].includes(Number(layer.beatEvery)) ? Number(layer.beatEvery) : 1;
      const acc = beatAccents(tl, source, gains, every);
      const j = beat.index - (((beat.index - acc.phase) % every) + every) % every;
      if (j < 0) {
        lrt.energy = 0;
        return 0;
      }
      // Pulse size: how hard this beat hits in the layer's range, times the curve's height
      // (1× on the graph = normal). Beats with no hit in the range still give a small tick.
      const size = Math.min(1.5, Math.max(0.1, Math.min(1, acc.acc[j])) * Math.max(...gains));
      const decay = beat.period * (every === 1 ? 0.3 : 0.25 * every);
      lrt.energy = size * Math.exp(-(t - tl.beats[j]) / Math.max(0.06, decay));
      return lrt.energy;
    }
    // no beats yet (analysing, or before the first beat): fall through to Hits
  }

  if (layer.reactMode === 'hits' || layer.reactMode === 'beat') {
    let flux = 0;
    let fresh = true;
    if (tl) {
      const from = lrt.hitIdx ?? idx - 1;
      fresh = idx > from;
      if (fresh && idx - from < 64) flux = sourceFluxRaw(tl, source, from, idx, gains);
      lrt.hitIdx = idx;
    } else {
      flux = curveFluxRaw(frame.analysis, gains);
    }
    if (fresh) {
      // Adaptive threshold: only rises well above the recent average count as hits
      const prevAvg = lrt.fluxAvg ?? flux;
      lrt.fluxAvg = prevAvg + (flux - prevAvg) * (1 - Math.exp(-Math.max(frame.dt, 0.005) / 1.5));
    }
    const avg = lrt.fluxAvg ?? 0;
    const onset = fresh ? Math.max(0, Math.min(1.3, (flux - avg * 1.4) / (avg * 2.5 + 0.015))) : 0;
    lrt.energy = Math.max(onset, (lrt.energy || 0) * Math.exp(-frame.dt / HIT_DECAY_SEC));
    return lrt.energy;
  }

  const raw = tl && source !== 'mix'
    ? sourceLevelRaw(tl, source, idx, gains)
    : curveEnergyRaw(frame.analysis, gains);
  lrt.energy = smoothEnergy(lrt.energy || 0, raw, frame.dt);
  return lrt.energy;
}

/** Which clip a video layer plays: its own file, or the current song's Game Video. */
export function videoUrlFor(layer, metadata) {
  return layer.source === 'track' ? (metadata?.video1 || '') : (layer.videoUrl || '');
}

/**
 * Gameplay video. In the live preview it draws a <video> element kept in sync with the song;
 * in export the exporter decodes the exact clip frame and passes it in frame.videoFrames.
 */
function renderVideo(ctx, rc, layer, W, H, f) {
  let src = null;
  let sw = 0;
  let sh = 0;
  if (f.isExport) {
    src = f.videoFrames?.get(layer.id) || null;
    if (src) { sw = src.width; sh = src.height; }
  } else {
    const v = previewVideoFrame(videoUrlFor(layer, f.metadata), layer, f.t);
    if (v) { src = v; sw = v.videoWidth; sh = v.videoHeight; }
  }

  if (!src || !sw || !sh) {
    if (f.isExport) return;
    ctx.strokeStyle = 'rgba(56, 242, 255, 0.6)';
    ctx.setLineDash([6, 4]);
    ctx.strokeRect(-W / 2, -H / 2, W, H);
    ctx.setLineDash([]);
    ctx.fillStyle = '#38f2ff';
    ctx.font = `600 ${Math.max(12, Math.round(H * 0.08))}px monospace`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    const url = videoUrlFor(layer, f.metadata);
    ctx.fillText(!url ? (layer.source === 'track' ? 'No Game Video for this song' : 'Choose a video') : 'Loading video…', 0, 0, W * 0.95);
    return;
  }

  // Fit the clip into the layer box
  const fit = layer.fit || 'cover';
  let sx = 0;
  let sy = 0;
  let cw = sw;
  let ch = sh;
  let dx = -W / 2;
  let dy = -H / 2;
  let dw = W;
  let dh = H;
  if (fit === 'cover') {
    const k = Math.max(W / sw, H / sh);
    cw = W / k;
    ch = H / k;
    sx = (sw - cw) / 2;
    sy = (sh - ch) / 2;
  } else if (fit === 'contain') {
    const k = Math.min(W / sw, H / sh);
    dw = sw * k;
    dh = sh * k;
    dx = -dw / 2;
    dy = -dh / 2;
  }

  ctx.save();
  const radius = Math.max(0, Number(layer.cornerRadius) || 0) * rc.scale;
  if (radius > 0) {
    ctx.beginPath();
    ctx.roundRect(dx, dy, dw, dh, radius);
    ctx.clip();
  }
  ctx.imageSmoothingEnabled = !layer.pixelCrisp;
  const filters = [];
  const blur = Math.max(0, Number(layer.blur) || 0);
  if (blur > 0) filters.push(`blur(${(blur * rc.scale).toFixed(2)}px)`);
  const darken = Math.max(0, Math.min(1, Number(layer.darken) || 0));
  if (darken > 0) filters.push(`brightness(${(1 - darken).toFixed(3)})`);
  const sat = Number(layer.saturation ?? 1);
  if (Number.isFinite(sat) && sat !== 1) filters.push(`saturate(${Math.max(0, sat).toFixed(3)})`);
  if (filters.length) ctx.filter = filters.join(' ');
  ctx.drawImage(src, sx, sy, cw, ch, dx, dy, dw, dh);
  ctx.filter = 'none';

  // Colour tint: keeps the clip's brightness, takes the hue of the tint colour
  const tint = Math.max(0, Math.min(1, Number(layer.tintAmount) || 0));
  if (tint > 0) {
    ctx.globalAlpha *= tint;
    ctx.globalCompositeOperation = 'color';
    ctx.fillStyle = layer.tintColor || '#38f2ff';
    ctx.fillRect(dx, dy, dw, dh);
  }
  ctx.restore();

  const frameWidth = Math.max(0, Number(layer.frameWidth) || 0) * rc.scale;
  if (frameWidth > 0) {
    ctx.save();
    ctx.strokeStyle = layer.frameColor || '#38f2ff';
    ctx.lineWidth = frameWidth;
    ctx.beginPath();
    ctx.roundRect(dx, dy, dw, dh, radius);
    ctx.stroke();
    ctx.restore();
  }
}

function renderTrackTitle(ctx, rc, layer, W, H, f) {
  const s = rc.scale;
  const align = layer.align || 'left';
  const tx = align === 'center' ? 0 : align === 'right' ? W / 2 - 12 * s : -W / 2 + 12 * s;
  ctx.textAlign = align;
  ctx.textBaseline = 'top';

  const prefixSize = Math.max(10, Math.round(H * 0.24));
  const titleSize = Math.max(14, Math.round(H * 0.44));

  ctx.fillStyle = layer.colorB || '#38f2ff';
  ctx.font = `700 ${prefixSize}px "Cascadia Code", Consolas, monospace`;
  ctx.fillText(layer.prefix || '', tx, -H / 2 + 4 * s);

  ctx.fillStyle = layer.colorA || '#edf2ff';
  ctx.font = `800 ${titleSize}px "Segoe UI", system-ui, sans-serif`;
  ctx.fillText(f.metadata.trackName || 'Untitled Remix', tx, -H / 2 + prefixSize + 8 * s, W - 24 * s);
}

function renderSongCredits(ctx, rc, layer, W, H, f) {
  const s = rc.scale;
  const card = creditsLayout(layer, H / s);
  const padY = card.pad * s;
  const pad = Math.max(7, card.pad) * s;
  const bgAlpha = Number(layer.bgAlpha ?? 0.68);

  ctx.fillStyle = `rgba(9, 13, 24, ${bgAlpha})`;
  ctx.strokeStyle = layer.colorB || '#ffb838';
  ctx.lineWidth = Math.max(1.2, 1.5 * s);
  ctx.beginPath();
  ctx.roundRect(-W / 2, -H / 2, W, H, 8 * s);
  ctx.fill();
  ctx.stroke();

  const m = f.metadata;
  const lineH = card.rowH * s;
  const fontSize = Math.max(layer.fontSize > 0 ? 1 : 10, card.fontSize * s);
  ctx.textAlign = 'left';
  ctx.textBaseline = 'middle';

  const rows = [
    ['TRACK', m.trackName],
    ['GAME', m.game],
    ['COMPOSER', m.composer],
    ['SYSTEM', m.systemYear]
  ];

  // The values start after the widest label, so big text needs a wider label column
  const labelFont = `700 ${Math.round(fontSize * 0.85)}px "Cascadia Code", Consolas, monospace`;
  ctx.font = labelFont;
  const labelW = Math.max(88 * s, ctx.measureText('COMPOSER').width + fontSize * 0.6);

  rows.forEach(([label, val], idx) => {
    const ry = -H / 2 + padY + lineH * (idx + 0.5);
    ctx.fillStyle = layer.colorB || '#ffb838';
    ctx.font = labelFont;
    ctx.fillText(label, -W / 2 + pad, ry);

    ctx.fillStyle = layer.colorA || '#edf2ff';
    ctx.font = `600 ${Math.round(fontSize)}px "Segoe UI", system-ui, sans-serif`;
    ctx.fillText(val || '—', -W / 2 + pad + labelW, ry, Math.max(1, W - pad * 2 - labelW - 4 * s));
  });
}

// ---------------------------------------------------------------------------
// Glow (bloom) pass
//
// Canvas shadowBlur on every line/bar is very slow, especially at 1080p+. Instead, a glowing
// layer is drawn sharp into a scratch buffer; a tinted copy is blurred at reduced resolution
// and drawn underneath, then the sharp layer on top. One cheap blur per layer.
// ---------------------------------------------------------------------------

/** The glow's colour: the layer's own glowColor, or automatically its main colour. */
export function glowColorFor(layer) {
  return layer.glowColor || layer.colorA || layer.accent || layer.frameColor || '#38f2ff';
}

/** Glow radius in output pixels (same meaning as the old shadowBlur value). */
function layerGlowPx(layer, energy, resScale) {
  const glow = Number(layer.glow) || 0;
  // A full-frame backdrop is opaque, so a glow around it would never be visible
  if (layer.type === 'backdrop' || layer.type === 'smoke') return 0;
  // The oscilloscope always glows a little, more on its band
  if (layer.type === 'oscilloscope') return glow * (0.7 + Math.min(2, energy) * 0.6) * resScale;
  return energy * glow * resScale;
}

function scratchLayer(runtime, W, H) {
  let s = runtime.scratch;
  if (!s || s.canvas.width !== W || s.canvas.height !== H) {
    const canvas = new OffscreenCanvas(W, H);
    s = { canvas, ctx: canvas.getContext('2d') };
    runtime.scratch = s;
  }
  s.ctx.setTransform(1, 0, 0, 1, 0, 0);
  s.ctx.clearRect(0, 0, W, H);
  return s.ctx;
}

function glowBuffer(runtime, w, h) {
  let g = runtime.glow;
  if (!g || g.canvas.width !== w || g.canvas.height !== h) {
    const canvas = new OffscreenCanvas(w, h);
    g = { canvas, ctx: canvas.getContext('2d') };
    runtime.glow = g;
  }
  return g;
}

// ---------------------------------------------------------------------------
// Floor reflections
// ---------------------------------------------------------------------------

/** Frame Y of the horizon: from the first visible backdrop, else a little below the middle. */
function horizonLineY(layers, CH) {
  const bd = layers.find((l) => l.visible && l.type === 'backdrop');
  // The backdrop draws its horizon 6% of its height below its centre
  return bd ? (bd.y + bd.h * 0.56) * CH : CH * 0.56;
}

/**
 * Draw a layer's mirror image below lineY: flipped (and flattened by "squash" for a floor
 * perspective), blurred, and fading out with distance. Uses the layer already drawn in the
 * scratch buffer and works at half resolution, since reflections are soft anyway.
 */
function drawReflection(ctx, runtime, layer, lineY, opacity, blend, scale) {
  const src = runtime.scratch.canvas;
  const W = src.width;
  const H = src.height;
  const rw = Math.ceil(W / 2);
  const rh = Math.ceil(H / 2);
  let r = runtime.reflect;
  if (!r || r.canvas.width !== rw || r.canvas.height !== rh) {
    const canvas = new OffscreenCanvas(rw, rh);
    r = { canvas, ctx: canvas.getContext('2d') };
    runtime.reflect = r;
  }
  const g = r.ctx;
  const strength = Math.max(0, Math.min(1, Number(layer.reflectStrength ?? 0.35)));
  const fade = Math.max(0.02, Math.min(1, Number(layer.reflectFade ?? 0.35)));
  const squash = Math.max(0.2, Math.min(1, Number(layer.reflectSquash ?? 0.7)));
  const blur = Math.max(0, Number(layer.reflectBlur ?? 2)) * scale / 2;
  if (strength <= 0 || lineY >= H) return;
  const ly = lineY / 2; // in the half-resolution buffer

  g.save();
  g.setTransform(1, 0, 0, 1, 0, 0);
  g.globalCompositeOperation = 'copy';
  g.globalAlpha = 1;
  g.clearRect(0, 0, rw, rh);
  // Mirror around the line, flattened by squash; only what lands below the line is kept
  g.beginPath();
  g.rect(0, ly, rw, rh - ly);
  g.clip();
  g.setTransform(0.5, 0, 0, -0.5 * squash, 0, ly + ly * squash);
  if (blur > 0.3) g.filter = `blur(${blur.toFixed(2)}px)`;
  g.drawImage(src, 0, 0);
  g.filter = 'none';
  g.restore();

  // Fade with distance below the line
  g.save();
  g.globalCompositeOperation = 'destination-in';
  const fadeEnd = ly + fade * rh;
  const grad = g.createLinearGradient(0, ly, 0, Math.max(ly + 1, fadeEnd));
  grad.addColorStop(0, 'rgba(0,0,0,1)');
  grad.addColorStop(1, 'rgba(0,0,0,0)');
  g.fillStyle = grad;
  g.fillRect(0, 0, rw, rh);
  g.restore();

  ctx.save();
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.globalAlpha = opacity * strength;
  ctx.globalCompositeOperation = blend;
  ctx.drawImage(r.canvas, 0, 0, rw, rh, 0, 0, W, H);
  ctx.restore();
}

function compositeWithGlow(ctx, runtime, { glowPx, color, opacity, blend }) {
  const src = runtime.scratch.canvas;
  const W = src.width;
  const H = src.height;
  // shadowBlur N ≈ gaussian sigma N/2. Blur at 1/4 (or 1/2 for small glows) resolution.
  const down = glowPx >= 12 ? 4 : 2;
  const gw = Math.ceil(W / down);
  const gh = Math.ceil(H / down);
  const g = glowBuffer(runtime, gw, gh);
  const gctx = g.ctx;

  gctx.save();
  gctx.globalCompositeOperation = 'copy';
  gctx.filter = `blur(${(glowPx / 2 / down).toFixed(2)}px)`;
  gctx.drawImage(src, 0, 0, gw, gh);
  gctx.filter = 'none';
  // Tint the blurred silhouette with the glow colour
  gctx.globalCompositeOperation = 'source-in';
  gctx.fillStyle = color;
  gctx.fillRect(0, 0, gw, gh);
  gctx.restore();

  ctx.save();
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.globalAlpha = opacity;
  ctx.globalCompositeOperation = blend;
  ctx.drawImage(g.canvas, 0, 0, gw, gh, 0, 0, W, H);
  ctx.drawImage(src, 0, 0);
  ctx.restore();
}

const RENDERERS = {
  backdrop: renderBackdrop,
  starfield: renderStarfield,
  smoke: renderSmoke,
  video: renderVideo,
  superscope: renderSuperscope,
  spectrum: renderSpectrum,
  oscilloscope: renderOscilloscope,
  sprite: renderPixelSprite,
  'image-sprite': renderImageSprite,
  title: renderTrackTitle,
  credits: renderSongCredits
};

/**
 * Draw one complete frame.
 * @param {CanvasRenderingContext2D} ctx
 * @param {object} runtime from createRuntime()
 * @param {object} scene { layers, metadata, crtScanlines }
 * @param {object} frame { t, dt, analysis, isExport }
 */
export function renderScene(ctx, runtime, scene, frame) {
  const CW = ctx.canvas.width;
  const CH = ctx.canvas.height;
  const rc = { width: CW, height: CH, scale: CW / BASE_W };
  const resScale = CH / BASE_H;

  // Time jumped (seek, new track, export start): drop trails so nothing smears across the cut
  if (runtime.lastT === null || frame.t < runtime.lastT - 0.001 || frame.t - runtime.lastT > 1) {
    runtime.layers.clear();
  }
  runtime.lastT = frame.t;

  const f = { ...frame, metadata: scene.metadata };


  ctx.save();
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.globalAlpha = 1;
  ctx.globalCompositeOperation = 'source-over';
  if (scene.transparentBg) {
    // Pixel picking draws one layer onto a clear canvas and looks at its alpha
    ctx.clearRect(0, 0, CW, CH);
  } else {
    ctx.fillStyle = '#05070e';
    ctx.fillRect(0, 0, CW, CH);
  }
  ctx.restore();

  for (const layer of scene.layers) {
    if (!layer.visible) continue;
    const render = RENDERERS[layer.type];
    if (!render) continue;
    const lrt = layerRuntime(runtime, layer);
    const energy = layerEnergy(frame, layer, lrt);

    const lw = layer.w * CW;
    const lh = layer.h * CH;
    const pos = layerPosition(layer, frame.songT ?? frame.t);
    const cx = pos.x * CW + lw * 0.5;
    const cy = pos.y * CH + lh * 0.5;

    const scaleFactor = 1 + energy * (Number(layer.scaleReact) || 0);
    const hopOffset = -energy * (Number(layer.hop) || 0) * resScale;
    const tiltRad = ((Number(layer.tilt) || 0) * energy * Math.sin(frame.t * 3.1)) * (Math.PI / 180);
    const glowPx = layerGlowPx(layer, energy, resScale);
    const opacity = Math.max(0.05, Math.min(1, Number(layer.opacity ?? 1)));
    const blend = layer.blend || 'source-over';

    // Glowing or reflecting layers are drawn into a scratch buffer first, then composited
    const useGlow = glowPx > 0.5;
    const reflect = Boolean(layer.reflect) && layer.type !== 'backdrop';
    const buffered = useGlow || reflect;
    const target = buffered ? scratchLayer(runtime, CW, CH) : ctx;

    target.save();
    if (!buffered) {
      target.globalAlpha = opacity;
      target.globalCompositeOperation = blend;
    }
    target.translate(cx, cy + hopOffset);
    target.rotate(tiltRad);
    target.scale(scaleFactor, scaleFactor);
    render(target, rc, layer, lw, lh, f, energy, lrt);
    target.restore();

    if (reflect) {
      // Mirror line: the element's own bottom edge (standing on the floor) or the horizon
      const lineY = layer.reflectMode === 'horizon'
        ? horizonLineY(scene.layers, CH)
        : (pos.y + layer.h) * CH;
      drawReflection(ctx, runtime, layer, lineY, opacity, blend, rc.scale);
    }
    if (useGlow) {
      compositeWithGlow(ctx, runtime, {
        glowPx,
        color: glowColorFor(layer),
        opacity,
        blend
      });
    } else if (buffered) {
      ctx.save();
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.globalAlpha = opacity;
      ctx.globalCompositeOperation = blend;
      ctx.drawImage(runtime.scratch.canvas, 0, 0);
      ctx.restore();
    }
  }

  // Subtle optional CRT scanline pass
  if (scene.crtScanlines) {
    ctx.save();
    ctx.fillStyle = 'rgba(0, 0, 0, 0.14)';
    const step = Math.max(3, Math.round(4 * resScale));
    const lineH = Math.max(1, Math.round(resScale));
    for (let y = 0; y < CH; y += step) {
      ctx.fillRect(0, y, CW, lineH);
    }
    ctx.restore();
  }
}
