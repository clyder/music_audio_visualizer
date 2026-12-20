// Shared application state, layer defaults and superscope presets.

export const DEFAULT_TRACK_TITLE = 'SID & Paula Overdrive (Test Loop)';

export const SUPERSCOPE_PRESETS = {
  'sid-lissajous': {
    label: 'SID Lissajous',
    fx: 'sin(n * PI * 4 + t * 1.4) * (0.58 + b * 0.32) + v * 0.16 * cos(t)',
    fy: 'cos(n * PI * 6 - t * 1.1) * (0.58 + m * 0.32) + v * 0.16 * sin(t)'
  },
  'paula-spiral': {
    label: 'Paula Spiral',
    fx: 'cos(n * PI * 14 + t * 2.2) * (n * (0.62 + b * 0.32) + v * 0.14)',
    fy: 'sin(n * PI * 14 + t * 2.2) * (n * (0.62 + m * 0.32) + v * 0.14)'
  },
  'copper-vortex': {
    label: 'Copper Vortex',
    fx: '(n * 2 - 1) * 0.88',
    fy: 'sin(n * PI * 8 + t * 3.0) * (0.24 + b * 0.35) + v * (0.34 + h * 0.28)'
  },
  'hyperbolic-star': {
    label: 'Hyperbolic Star',
    fx: '(0.46 + 0.24 * cos(n * PI * 10 + t)) * cos(n * PI * 2 + t * 0.7) * (1 + v * 0.32 + b * 0.22)',
    fy: '(0.46 + 0.24 * cos(n * PI * 10 + t)) * sin(n * PI * 2 + t * 0.7) * (1 + v * 0.32 + m * 0.22)'
  },
  'amiga-flower': {
    label: 'Amiga Flower',
    fx: 'cos(n * PI * 2) * (0.48 + 0.25 * sin(n * PI * 12 + t * 2.4) + v * 0.2 + b * 0.2)',
    fy: 'sin(n * PI * 2) * (0.48 + 0.25 * sin(n * PI * 12 + t * 2.4) + v * 0.2 + h * 0.2)'
  },
  'dual-ribbon': {
    label: 'Dual Ribbon',
    fx: 'sin(n * PI * 2 + t * 1.5) * 0.8',
    fy: 'sin(n * PI * 6 - t * 2.4) * (0.28 + m * 0.34) + v * (0.26 + b * 0.24)'
  },
  // --- Classic AVS-style shapes (i = n = 0..1 along the scope) ---
  // Spiral and 3D Scope Dish are adapted from Winamp AVS's own examples (Copyright 2005
  // Nullsoft, Inc., BSD license, see THIRD-PARTY-NOTICES.md)
  'avs-spiral': {
    label: 'AVS Spiral',
    fx: 'cos(t * 0.8 + i * PI * 4) * (i * 0.9 + v * 0.2)',
    fy: 'sin(t * 0.8 + i * PI * 4) * (i * 0.9 + v * 0.2)',
    mode: 'lines', points: 260
  },
  'avs-dish': {
    label: 'AVS 3D Scope Dish',
    fx: 'cos(t * 0.6 + i * PI * 2) * (v + 0.5) * 0.88 / (1.3 + sin(t * 0.6 + i * PI * 2) * (v + 0.5) * 0.88)',
    fy: '(-0.3 + abs(cos(v * PI))) / (1.3 + sin(t * 0.6 + i * PI * 2) * (v + 0.5) * 0.88)',
    mode: 'dots', points: 200
  },
  'avs-ring': {
    label: 'AVS Ring Scope',
    fx: 'cos(i * PI * 2) * (0.55 + v * 0.35)',
    fy: 'sin(i * PI * 2) * (0.55 + v * 0.35)',
    mode: 'lines', points: 320
  },
  'avs-worm': {
    label: 'AVS Vibrating Worm',
    fx: 'cos(i * PI * 2 + t * 1.2) * 0.35 * (1 + b * 0.4) + sin(t * 0.9) * 0.35',
    fy: 'sin(i * PI * 4 + t * 1.7) * 0.28 + v * 0.18 + cos(t * 1.3) * 0.25',
    mode: 'ribbon', points: 220
  },
  'avs-swirlie': {
    label: 'AVS Swirlie Dots',
    fx: 'cos(i * PI * 24 + t * 1.5) * (i * 0.85 + v * 0.12) * (1 + b * 0.25)',
    fy: 'sin(i * PI * 24 + t * 1.5) * (i * 0.85 + v * 0.12) * (1 + b * 0.25)',
    mode: 'dots', points: 320
  },
  'warp-rings': {
    label: 'Warp Rings',
    fx: 'cos(i * PI * 12) * (((floor(i * 6) + t * 0.5) % 6) / 6 * 0.95 + v * 0.04) * (1 + b * 0.15)',
    fy: 'sin(i * PI * 12) * (((floor(i * 6) + t * 0.5) % 6) / 6 * 0.95 + v * 0.04) * (1 + b * 0.15)',
    mode: 'dots', points: 384
  },
  'torus-knot': {
    label: 'Spinning Torus Knot',
    fx: '((2 + cos(3 * i * PI * 2)) * cos(2 * i * PI * 2) * cos(t * 0.7) + sin(3 * i * PI * 2) * sin(t * 0.7)) / 3.2 * (1 + b * 0.25)',
    fy: '(2 + cos(3 * i * PI * 2)) * sin(2 * i * PI * 2) / 3.2 * (1 + m * 0.25) + v * 0.06',
    mode: 'lines', points: 400
  },
  'rose-curve': {
    label: 'Rose Curve',
    fx: 'cos(5 * i * PI * 2 + t * 0.4) * cos(i * PI * 2) * (0.75 + b * 0.3) + v * 0.05',
    fy: 'cos(5 * i * PI * 2 + t * 0.4) * sin(i * PI * 2) * (0.75 + b * 0.3)',
    mode: 'lines', points: 400
  },
  'heart-beat': {
    label: 'Heart Beat',
    fx: '16 * pow(sin(i * PI * 2), 3) / 17 * (0.75 + b * 0.35)',
    fy: '-(13 * cos(i * PI * 2) - 5 * cos(i * PI * 4) - 2 * cos(i * PI * 6) - cos(i * PI * 8)) / 17 * (0.75 + b * 0.35) + v * 0.05',
    mode: 'lines', points: 260
  },
  'butterfly': {
    label: 'Butterfly Curve',
    fx: 'sin(i * PI * 12) * (exp(cos(i * PI * 12)) - 2 * cos(4 * i * PI * 12) - pow(sin(i * PI), 5)) / 4.2 * (0.8 + b * 0.3)',
    fy: '-cos(i * PI * 12) * (exp(cos(i * PI * 12)) - 2 * cos(4 * i * PI * 12) - pow(sin(i * PI), 5)) / 4.2 * (0.8 + b * 0.3) + v * 0.05',
    mode: 'lines', points: 420
  },
  'sine-ribbon': {
    label: 'Sine Scroller Wave',
    fx: '(i * 2 - 1) * 0.95',
    fy: 'sin(i * PI * 3 + t * 4) * (0.2 + b * 0.25) + v * 0.45',
    mode: 'ribbon', points: 240
  },
  'starburst': {
    label: 'Starburst Dots',
    fx: 'cos(i * PI * 2 * 61) * (abs(v) * 0.6 + 0.15 + (i * 7 % 1) * 0.3) * (1 + b * 0.3)',
    fy: 'sin(i * PI * 2 * 61) * (abs(v) * 0.6 + 0.15 + (i * 7 % 1) * 0.3) * (1 + b * 0.3)',
    mode: 'dots', points: 400
  }
};

const LAYER_DEFAULTS = {
  backdrop: {
    name: 'Copper Grid Backdrop',
    x: 0, y: 0, w: 1, h: 1,
    band: 'sub', scaleReact: 0.04, hop: 0, glow: 14, tilt: 0,
    opacity: 1, blend: 'source-over',
    style: 'copper-grid', colorA: '#0b1026', colorB: '#1b1140', accent: '#38f2ff',
    stars: 160, starSpeed: 0.08, starReact: 1, twinkle: 0.35, starColor: '#ffffff',
    gridSpeed: 0.9, gridFade: 0.85, haze: 0.7, hazeColor: '#3a2a6e',
    gridWidth: 1.4, gridCols: 16, gridRows: 14, gridInvert: false, gridBrightness: 1,
    gridDepthColors: false, accent2: '#ff47b8', depthCurve: [0, 0.25, 0.5, 0.75, 1]
  },
  starfield: {
    name: 'Starfield',
    x: 0, y: 0, w: 1, h: 1,
    band: 'sub', scaleReact: 0, hop: 0, glow: 0, tilt: 0,
    opacity: 1, blend: 'screen',
    stars: 220, starSpeed: 0.12, starReact: 1.5, twinkle: 0.4, streak: 0,
    starSize: 1, starColor: '#ffffff', vpX: 0, vpY: 0
  },
  video: {
    name: 'Gameplay Video',
    x: 0.3, y: 0.08, w: 0.4, h: 0.4,
    band: 'kick', scaleReact: 0, hop: 0, glow: 0, tilt: 0,
    opacity: 1, blend: 'source-over',
    source: 'track', videoUrl: '', fit: 'cover', loop: true, offset: 0, speed: 1,
    pixelCrisp: true, darken: 0, blur: 0, saturation: 1, tintColor: '#38f2ff', tintAmount: 0,
    frameWidth: 2, frameColor: '#38f2ff', cornerRadius: 6
  },
  smoke: {
    name: 'Ground Smoke',
    x: 0, y: 0.6, w: 1, h: 0.4,
    band: 'sub', scaleReact: 0, hop: 0, glow: 0, tilt: 0,
    opacity: 1, blend: 'screen',
    colorA: '#8c96c8', density: 0.45, smokeSpeed: 0.04, smokeScale: 1, smokeReact: 0.6
  },
  superscope: {
    name: 'AVS Superscope',
    x: 0.22, y: 0.14, w: 0.56, h: 0.56,
    band: 'highMid', scaleReact: 0.24, hop: 12, glow: 22, tilt: 8,
    opacity: 0.95, blend: 'screen',
    preset: 'sid-lissajous',
    fx: SUPERSCOPE_PRESETS['sid-lissajous'].fx,
    fy: SUPERSCOPE_PRESETS['sid-lissajous'].fy,
    points: 220, scopeMode: 'lines', lineWidth: 2.5,
    colorA: '#38f2ff', colorB: '#ff47b8'
  },
  spectrum: {
    name: 'Spectrum Analyzer',
    x: 0.06, y: 0.54, w: 0.88, h: 0.30,
    band: 'full', scaleReact: 0.08, hop: 10, glow: 16, tilt: 0,
    opacity: 0.92, blend: 'source-over',
    barCount: 48, specMode: 'led', colorMode: 'smooth',
    colorA: '#38f2ff', colorMid: '#9a7cff', colorB: '#ff47b8', midStart: 0.55, highStart: 0.8,
    peakColor: '#ffffff', peakStyle: 'cap', ledRows: 14, ledGap: 0.3, unlitAlpha: 0.08
  },
  oscilloscope: {
    name: 'SID Oscilloscope',
    x: 0.12, y: 0.32, w: 0.76, h: 0.22,
    band: 'lowMid', scaleReact: 0.10, hop: 14, glow: 18, tilt: 0,
    opacity: 0.9, blend: 'screen',
    oscMode: 'phosphor', lineWidth: 2.8, fadeTime: 0.65, colorA: '#3dff9e', colorB: '#38f2ff'
  },
  sprite: {
    name: 'Amiga Boing Ball',
    x: 0.06, y: 0.14, w: 0.14, h: 0.24,
    band: 'sub', scaleReact: 0.32, hop: 38, glow: 18, tilt: 16,
    opacity: 1, blend: 'source-over',
    spriteKey: 'boing', pixelCrisp: true
  },
  'image-sprite': {
    name: 'Custom Image Sprite',
    x: 0.78, y: 0.14, w: 0.16, h: 0.28,
    band: 'treble', scaleReact: 0.25, hop: 24, glow: 16, tilt: -12,
    opacity: 1, blend: 'source-over',
    imageUrl: '', imageName: 'No image selected', pixelCrisp: false
  },
  title: {
    name: 'Track Title',
    x: 0.04, y: 0.04, w: 0.62, h: 0.10,
    band: 'sub', scaleReact: 0.06, hop: 6, glow: 16, tilt: 0,
    opacity: 1, blend: 'source-over',
    prefix: 'NOW PLAYING //', colorA: '#edf2ff', colorB: '#38f2ff', align: 'left'
  },
  credits: {
    name: 'Song Credits',
    x: 0.04, y: 0.80, w: 0.52, h: 0.16,
    band: 'full', scaleReact: 0.03, hop: 4, glow: 10, tilt: 0,
    opacity: 0.96, blend: 'source-over',
    colorA: '#edf2ff', colorB: '#ffb838', bgAlpha: 0.68,
    fontSize: 0 // px at 720p; 0 = automatic, from the box height
  }
};

export const LAYER_TYPES = Object.keys(LAYER_DEFAULTS);

let nextLayerId = 1;

export function newLayerId() {
  return `layer-${nextLayerId++}`;
}

export function makeLayer(type, overrides = {}) {
  return {
    id: newLayerId(),
    type,
    visible: true,
    ...LAYER_DEFAULTS[type],
    ...overrides
  };
}

/** One coordinate of a layer's path at time t: straight lines between points, held at both ends. */
function pathValue(path, key, t, fallback) {
  let prev = null;
  for (const p of path) {
    if (!Number.isFinite(p[key])) continue;
    if (p.t > t) {
      if (!prev) return p[key];
      return prev[key] + (p[key] - prev[key]) * ((t - prev.t) / (p.t - prev.t));
    }
    prev = p;
  }
  return prev ? prev[key] : fallback;
}

/** Where a layer is at `t` seconds into the song: its own x/y, or a point along its path. */
export function layerPosition(layer, t) {
  if (!layer.path?.length) return { x: layer.x, y: layer.y };
  return { x: pathValue(layer.path, 'x', t, layer.x), y: pathValue(layer.path, 'y', t, layer.y) };
}

/** Move a layer to x/y; a path moves along by the same distance. `from` is where it started. */
export function placeLayer(layer, x, y, from = { x: layer.x, y: layer.y, path: layer.path }) {
  if (from.path?.length) {
    const shift = (v, d) => Math.round((v + d) * 10000) / 10000;
    layer.path = from.path.map((p) => ({
      ...p,
      ...(Number.isFinite(p.x) ? { x: shift(p.x, x - from.x) } : {}),
      ...(Number.isFinite(p.y) ? { y: shift(p.y, y - from.y) } : {})
    }));
  }
  layer.x = x;
  layer.y = y;
}

// Song credits card: 4 rows inside a padded box (pixels at 720p)
const CREDITS_ROWS = 4;
const CREDITS_PAD = 12;
const CREDITS_MIN_PAD = 4;

/**
 * Text size, edge space and row height of a credits card, in pixels at 720p.
 * Text of a chosen size that needs more room first uses up the edge space and the space between
 * the lines; it only gets smaller when the box is too low even for tightly packed lines.
 */
export function creditsLayout(layer, boxHeight = layer.h * 720) {
  const rowH = Math.max(1, (boxHeight - CREDITS_PAD * 2) / CREDITS_ROWS);
  const chosen = Number(layer.fontSize) || 0;
  if (chosen <= 0) return { fontSize: Math.min(24, rowH * 0.68), pad: CREDITS_PAD, rowH };

  const fontSize = Math.max(6, Math.min(chosen, (boxHeight - CREDITS_MIN_PAD * 2) / CREDITS_ROWS));
  if (rowH >= fontSize * 1.25) return { fontSize, pad: CREDITS_PAD, rowH };
  // 1 = full edge space and 1.25 line spacing, 0 = tightest
  const room = (boxHeight - CREDITS_MIN_PAD * 2 - fontSize * CREDITS_ROWS)
    / ((CREDITS_PAD - CREDITS_MIN_PAD) * 2 + fontSize * 0.25 * CREDITS_ROWS);
  const k = Math.max(0, room);
  return { fontSize, pad: CREDITS_MIN_PAD + (CREDITS_PAD - CREDITS_MIN_PAD) * k, rowH: fontSize * (1 + 0.25 * k) };
}

/** Lowest box (fraction of the frame) that can hold credits text of this size. */
export function creditsMinHeight(fontSize) {
  return (fontSize * CREDITS_ROWS + CREDITS_MIN_PAD * 2) / 720;
}

/** Rebuilds a layer from saved data, filling in any fields added since the layout was saved. */
export function restoreLayer(saved) {
  if (!saved || !LAYER_DEFAULTS[saved.type]) return null;
  const { id: _ignored, ...rest } = saved;
  return makeLayer(saved.type, rest);
}

export function defaultLayers() {
  return [
    makeLayer('backdrop'),
    makeLayer('spectrum'),
    makeLayer('oscilloscope'),
    makeLayer('superscope'),
    makeLayer('sprite', { name: 'Amiga Boing Ball', spriteKey: 'boing', x: 0.05, y: 0.20, w: 0.14, h: 0.25, band: 'sub', hop: 42, tilt: 18 }),
    makeLayer('sprite', { name: 'C64 Breadbin', spriteKey: 'c64', x: 0.81, y: 0.22, w: 0.14, h: 0.24, band: 'treble', scaleReact: 0.22, hop: 20, tilt: -10 }),
    makeLayer('smoke'),
    makeLayer('title'),
    makeLayer('credits')
  ];
}

export function defaultMetadata() {
  return {
    trackName: DEFAULT_TRACK_TITLE,
    game: 'Original Studio Jam',
    composer: 'Built-in 6581 / Paula Synth',
    systemYear: 'Commodore 64 & Amiga • 2026',
    remixer: 'SID & Paula Studio',
    originalLink: '',
    sprite1: '',
    sprite2: '',
    video1: ''
  };
}

export function defaultExportSettings() {
  return {
    res: '1080p',
    fps: 60,
    format: 'mp4',
    quality: 'high',
    aa: '2x'
  };
}

export const state = {
  layers: defaultLayers(),
  selectedLayerId: null,
  /** Layers shown alone in the preview (Canvas Stack ◎). Preview only; never saved or exported. */
  soloIds: new Set(),
  showGuides: true,
  crtScanlines: true,
  metadata: defaultMetadata(),
  media: {
    tracks: [],
    sprites: [],
    videos: [],
    exports: []
  },
  audioMode: 'synth', // 'synth' | 'file'
  /** The currently loaded audio file: { name, url, key } */
  track: null,
  isPlaying: false,
  isExporting: false,
  exportSettings: defaultExportSettings()
};

/** The layer selected when the app starts (the superscope). */
export function defaultSelectedLayerId(layers = state.layers) {
  return (layers.find((l) => l.type === 'superscope') || layers[0])?.id || null;
}

state.selectedLayerId = defaultSelectedLayerId();

export function getSelectedLayer() {
  return state.layers.find((l) => l.id === state.selectedLayerId) || null;
}
