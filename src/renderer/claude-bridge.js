// "Copy for Claude" / "Import from Claude": design a layout together with Claude in chat.
//
// Copy builds a prompt with the current layout as JSON plus a reference of every field and
// its valid values. Import takes Claude's reply, finds the JSON in it, checks every value
// against the same reference (fixing or dropping anything invalid) and applies it.
// One table (FIELDS) drives both, so the reference Claude sees is exactly what is accepted.

import { state, makeLayer, LAYER_TYPES, SUPERSCOPE_PRESETS } from './state.js';
import { PIXEL_SPRITE_DEFS, PIXEL_ART_LIMITS, normalizeSvg } from './sprites.js';
import { CURVE_FREQS, CURVE_MAX_GAIN, CURVE_PRESETS } from './analysis.js';
import { compileScopeFormula } from './scene.js';
import { setStatus } from './dom.js';
import { applyLayout, serializeLayout } from './layouts.js';
import { applyCredits } from './credits.js';
import { songFactsText } from './sources.js';

// ---------------------------------------------------------------------------
// Field reference
// ---------------------------------------------------------------------------
// kind: 'number' (min/max), 'int', 'enum' (values), 'color', 'bool', 'text', 'formula',
//       'curve', 'url', 'urls'
/** Longest superscope formula an import accepts (also stated in the prompt). */
const FORMULA_MAX_CHARS = 600;

const COMMON_FIELDS = {
  name: { kind: 'text', doc: 'label shown in the layer list' },
  visible: { kind: 'bool', doc: 'false hides the layer' },
  x: { kind: 'number', min: -0.4, max: 1, doc: 'left edge, fraction of frame width (0 = left, 1 = right)' },
  y: { kind: 'number', min: -0.4, max: 1, doc: 'top edge, fraction of frame height (0 = top)' },
  w: { kind: 'number', min: 0.05, max: 1.4, doc: 'width, fraction of frame width' },
  h: { kind: 'number', min: 0.05, max: 1.4, doc: 'height, fraction of frame height' },
  opacity: { kind: 'number', min: 0.05, max: 1, doc: 'layer opacity' },
  blend: { kind: 'enum', values: ['source-over', 'screen', 'lighter'], doc: 'source-over = normal, screen = soft light, lighter = additive glow' },
  band: { kind: 'enum', values: [...Object.keys(CURVE_PRESETS), 'song-kick', 'song-bass', 'song-lead', 'song-hats', 'custom'], aliases: Object.fromEntries(Object.entries(CURVE_PRESETS).map(([k, p]) => [p.label.toLowerCase(), k])), doc: 'which part of the music drives the layer (preset name). song-kick / song-bass / song-lead / song-hats are measured in each song and refit to every song (best choice; leave curve out with them). Set "custom" when giving your own curve' },
  curve: { kind: 'curve', doc: `optional: ${CURVE_FREQS.length} gains 0..${CURVE_MAX_GAIN} for ${CURVE_FREQS.join(', ')} Hz — how strongly each frequency drives the layer (1 = normal). Overrides band.` },
  react: { kind: 'enum', values: ['mix', 'percussive', 'harmonic', 'center', 'melody'], doc: 'which part of the song drives the layer: full mix, percussive (drums), harmonic (bass notes, leads, pads, vocals), center (lead vocal / melody) or melody (the lead melody line, traced note by note; pair with reactMode hits to jump on every new note). Combine with band/curve for the frequency range.' },
  reactMode: { kind: 'enum', values: ['level', 'hits', 'beat'], doc: 'level = follow how loud the range is; hits = punch on sudden hits (kicks, snares) and fade; beat = steady pulse on the beats of the tempo, each pulse as big as band/source are loud on that beat' },
  beatEvery: { kind: 'enum', values: ['1', '2', '4'], doc: 'with reactMode beat: pulse on every beat (1), every 2nd beat (2) or once per bar (4)' },
  scaleReact: { kind: 'number', min: 0, max: 1.2, doc: 'grows with the music (0 = no pulse)' },
  hop: { kind: 'number', min: 0, max: 120, doc: 'jumps up with the music, pixels at 720p' },
  glow: { kind: 'number', min: 0, max: 60, doc: 'glow radius with the music, pixels at 720p' },
  glowColor: { kind: 'color', doc: 'glow color (leave out for automatic: the layer\'s main color)' },
  reflect: { kind: 'bool', doc: 'mirror the layer onto the floor (not for backdrops)' },
  reflectMode: { kind: 'enum', values: ['bottom', 'horizon'], doc: 'mirror at the layer\'s bottom edge (standing on the floor) or at the horizon (floating in the sky, like a sun)' },
  reflectStrength: { kind: 'number', min: 0, max: 1, doc: 'reflection opacity' },
  reflectFade: { kind: 'number', min: 0.02, max: 1, doc: 'how far the reflection reaches before fading out (fraction of the frame height)' },
  reflectSquash: { kind: 'number', min: 0.2, max: 1, doc: 'vertical flattening of the reflection (lower = flatter floor perspective)' },
  reflectBlur: { kind: 'number', min: 0, max: 12, doc: 'reflection blur, pixels at 720p' },
  tilt: { kind: 'number', min: -45, max: 45, doc: 'wobble angle with the music, degrees' }
};

const PATH_MAX_POINTS = 100;
const PATH_FIELD = {
  kind: 'path',
  doc: `optional: moves the layer across the screen during the song. Up to ${PATH_MAX_POINTS} points { "t": seconds into the song, "x", "y" } in time order, e.g. walk in from the right and stay: [{ "t": 0, "x": 1.1 }, { "t": 3, "x": 0.7 }]. The layer moves in straight lines at even speed, waits at the first point before it starts and stays at the last one. x / y are the left / top edge, -1.5..1.5 so it can start or end off screen (fully off: x 1 on the right, -w on the left); leave one out to keep the layer's own. To pause on the way, repeat a position at a later t. Set the layer's own x / y to the main position.`
};

const TYPE_FIELDS = {
  backdrop: {
    _doc: 'full-screen background: sky gradient, Amiga copper bars, perspective floor grid, fly-through stars, horizon haze. Usually the first (bottom) layer.',
    style: { kind: 'enum', values: ['copper-grid', 'copper-bars', 'synth-grid', 'stars-only'], doc: 'background style' },
    colorA: { kind: 'color', doc: 'sky top color' },
    colorB: { kind: 'color', doc: 'sky bottom color' },
    accent: { kind: 'color', doc: 'grid and copper bar color (the FRONT grid color when gridDepthColors is true)' },
    gridDepthColors: { kind: 'bool', doc: 'true = the grid blends from accent2 at the horizon to accent at the front' },
    accent2: { kind: 'color', doc: 'BACK grid color (with gridDepthColors)' },
    depthCurve: { kind: 'depthcurve', doc: '5 numbers 0..1 from the horizon to the front: how much of the front color is used at that depth (default [0, 0.25, 0.5, 0.75, 1])' },
    gridBrightness: { kind: 'number', min: 0.2, max: 3, doc: 'grid strength (1 = normal; raise it for bright, solid lines)' },
    gridWidth: { kind: 'number', min: 0.5, max: 8, doc: 'grid line width, pixels at 720p' },
    gridCols: { kind: 'int', min: 2, max: 64, doc: 'grid columns (density across)' },
    gridRows: { kind: 'int', min: 2, max: 60, doc: 'grid rows (density in depth)' },
    gridInvert: { kind: 'bool', doc: 'true = a solid floor with holes where the grid lines are' },
    gridSpeed: { kind: 'number', min: 0, max: 3, doc: 'floor grid scroll speed' },
    gridFade: { kind: 'number', min: 0, max: 1, doc: 'how much far grid lines fade out' },
    haze: { kind: 'number', min: 0, max: 1, doc: 'horizon haze strength' },
    hazeColor: { kind: 'color', doc: 'horizon haze color' },
    stars: { kind: 'int', min: 0, max: 400, doc: 'number of stars' },
    starColor: { kind: 'color', doc: 'star color' },
    starSpeed: { kind: 'number', min: 0, max: 1, doc: 'star fly speed' },
    starReact: { kind: 'number', min: 0, max: 6, doc: 'how much stars speed up with the music' },
    twinkle: { kind: 'number', min: 0, max: 1, doc: 'twinkle and random blink amount' }
  },
  starfield: {
    _doc: 'separate 3D fly-through starfield (can sit in front of other layers).',
    stars: { kind: 'int', min: 0, max: 600, doc: 'number of stars' },
    starColor: { kind: 'color', doc: 'star color' },
    starSize: { kind: 'number', min: 0.3, max: 4, doc: 'star size' },
    starSpeed: { kind: 'number', min: 0, max: 1, doc: 'fly speed' },
    starReact: { kind: 'number', min: 0, max: 6, doc: 'speed-up with the music' },
    twinkle: { kind: 'number', min: 0, max: 1, doc: 'twinkle and blink amount' },
    streak: { kind: 'number', min: 0, max: 1, doc: 'warp streak length' },
    vpX: { kind: 'number', min: -0.5, max: 0.5, doc: 'vanishing point X within the layer' },
    vpY: { kind: 'number', min: -0.5, max: 0.5, doc: 'vanishing point Y within the layer' }
  },
  smoke: {
    _doc: 'drifting smoke / fog, fades towards the top of its box. Good at the bottom of the frame, in front.',
    colorA: { kind: 'color', doc: 'smoke color' },
    density: { kind: 'number', min: 0, max: 1, doc: 'how thick' },
    smokeSpeed: { kind: 'number', min: 0, max: 0.3, doc: 'drift speed' },
    smokeScale: { kind: 'number', min: 0.3, max: 3, doc: 'puff size' },
    smokeReact: { kind: 'number', min: 0, max: 2, doc: 'pulse with the music' }
  },
  superscope: {
    _doc: 'AVS-style "superscope": a line or dots drawn by x/y formulas. Formula variables: t = time (s), i or n = 0..1 along the line, v = waveform value -1..1 at that point, b = bass, m = mids, h = treble (0..1). Functions: sin cos tan asin acos atan atan2 abs sqrt sqr pow exp log min max floor ceil round sign, PI. Output roughly -1..1.',
    preset: { kind: 'enum', values: [...Object.keys(SUPERSCOPE_PRESETS), 'custom'], doc: 'preset name; use "custom" with your own fx/fy' },
    fx: { kind: 'formula', doc: `x formula (JavaScript expression, at most ${FORMULA_MAX_CHARS} characters)` },
    fy: { kind: 'formula', doc: `y formula (JavaScript expression, at most ${FORMULA_MAX_CHARS} characters)` },
    scopeMode: { kind: 'enum', values: ['lines', 'ribbon', 'dots'], doc: 'draw style' },
    points: { kind: 'int', min: 48, max: 512, doc: 'number of points' },
    lineWidth: { kind: 'number', min: 1, max: 8, doc: 'line width' },
    colorA: { kind: 'color', doc: 'gradient start color' },
    colorB: { kind: 'color', doc: 'gradient end color' }
  },
  spectrum: {
    _doc: 'spectrum analyzer bars.',
    specMode: { kind: 'enum', values: ['led', 'solid', 'mirror'], doc: 'segmented LED, solid bars or mirrored bars' },
    barCount: { kind: 'int', min: 12, max: 96, doc: 'number of bars' },
    colorMode: { kind: 'enum', values: ['smooth', 'interp', 'zones'], doc: 'smooth gradient, smooth per LED, or hard VU-meter zones' },
    colorA: { kind: 'color', doc: 'bottom color' },
    colorMid: { kind: 'color', doc: 'middle color' },
    colorB: { kind: 'color', doc: 'top color' },
    midStart: { kind: 'number', min: 0, max: 1, doc: 'height where the middle color starts' },
    highStart: { kind: 'number', min: 0, max: 1, doc: 'height where the top color starts' },
    peakColor: { kind: 'color', doc: 'peak marker color' },
    peakStyle: { kind: 'enum', values: ['cap', 'led', 'off'], doc: 'falling cap, falling LED, or no peaks' },
    ledRows: { kind: 'int', min: 4, max: 48, doc: 'LED rows (LED style)' },
    ledGap: { kind: 'number', min: 0.05, max: 0.8, doc: 'gap between LEDs' },
    unlitAlpha: { kind: 'number', min: 0, max: 0.5, doc: 'brightness of unlit LEDs' }
  },
  oscilloscope: {
    _doc: 'waveform oscilloscope with phosphor afterglow.',
    oscMode: { kind: 'enum', values: ['phosphor', 'filled', 'circle'], doc: 'trace style' },
    lineWidth: { kind: 'number', min: 1, max: 8, doc: 'line width' },
    fadeTime: { kind: 'number', min: 0.05, max: 2.5, doc: 'afterglow length in seconds' },
    colorA: { kind: 'color', doc: 'trace color' },
    colorB: { kind: 'color', doc: 'afterglow color' }
  },
  sprite: {
    _doc: 'pixel-art sprite: a built-in one (spriteKey) or your own pixel art (pixelArt). Great for original characters, ships, items or emblems inspired by the game.',
    spriteKey: { kind: 'enum', values: Object.keys(PIXEL_SPRITE_DEFS), doc: 'built-in sprite, used when there is no pixelArt' },
    pixelArt: { kind: 'pixelart', doc: `your own pixel art: { "palette": { "K": "#1b1b2a", "R": "#e04848", … }, "frames": [ [ "..KK..", ".KRRK.", … ], … ], "fps": 6 }. One character = one pixel; "." is transparent. Up to ${PIXEL_ART_LIMITS.maxWidth}×${PIXEL_ART_LIMITS.maxHeight} pixels and ${PIXEL_ART_LIMITS.maxFrames} frames (same size each); several frames animate at fps. For characters, 16×16 to 32×32 with 4–12 colors looks most authentic.` },
    path: PATH_FIELD,
    animSpeed: { kind: 'number', min: 0, max: 4, doc: 'pixel art animation speed multiplier' },
    pixelCrisp: { kind: 'bool', doc: 'sharp pixels (keep true for pixel art)' }
  },
  'image-sprite': {
    _doc: 'image from media/sprites (PNG, GIF, WebP, SVG; animated GIFs play), a numbered image sequence, or the current track\'s Game Sprite.',
    source: { kind: 'enum', values: ['file', 'sequence', 'track1', 'track2', 'svg'], doc: 'file = imageUrl, track1/track2 = the song\'s Game Sprite slots, svg = your own vector art in svgFrames' },
    svgFrames: { kind: 'svgframes', doc: `your own SVG art (use with source "svg"): an array of complete SVG documents ("<svg viewBox=…>…</svg>"), one per animation frame (max 16, each under 40,000 characters), played at sheetFps. Plain shapes, paths and gradients work; no scripts, external images or fonts.` },
    imageUrl: { kind: 'url', doc: 'one of the sprite URLs listed below' },
    animMode: { kind: 'enum', values: ['steady', 'music'], doc: 'animation speed steady or driven by the music' },
    animSpeed: { kind: 'number', min: 0, max: 4, doc: 'animation speed' },
    sheetCols: { kind: 'int', min: 1, max: 32, doc: 'sprite sheet columns' },
    sheetRows: { kind: 'int', min: 1, max: 16, doc: 'sprite sheet rows' },
    sheetFrames: { kind: 'int', min: 0, max: 128, doc: 'sprite sheet frames (0 = all)' },
    sheetFps: { kind: 'int', min: 1, max: 60, doc: 'frames per second (sheets and sequences)' },
    pixelCrisp: { kind: 'bool', doc: 'sharp pixels' },
    flipX: { kind: 'bool', doc: 'mirror horizontally' },
    path: PATH_FIELD
  },
  video: {
    _doc: 'gameplay video clip (from media/videos), looped and synced to the song. Good as a full-screen background (darken/blur it so the visuals stay readable) or as a framed "TV" window.',
    source: { kind: 'enum', values: ['track', 'file'], doc: 'track = the song\'s Game Video (works for every song), file = videoUrl' },
    videoUrl: { kind: 'videourl', doc: 'one of the video URLs listed below (with source "file")' },
    fit: { kind: 'enum', values: ['cover', 'contain', 'stretch'], doc: 'cover = fill the box (crop), contain = whole frame, stretch' },
    loop: { kind: 'bool', doc: 'loop the clip for the whole song' },
    offset: { kind: 'number', min: 0, max: 600, doc: 'start position in the clip, seconds' },
    speed: { kind: 'number', min: 0.25, max: 4, doc: 'playback speed' },
    pixelCrisp: { kind: 'bool', doc: 'sharp pixel scaling (good for C64/Amiga footage)' },
    darken: { kind: 'number', min: 0, max: 0.9, doc: 'darken the clip' },
    blur: { kind: 'number', min: 0, max: 20, doc: 'blur in pixels at 720p' },
    saturation: { kind: 'number', min: 0, max: 2, doc: '0 = black and white, 1 = normal' },
    tintColor: { kind: 'color', doc: 'tint color' },
    tintAmount: { kind: 'number', min: 0, max: 1, doc: 'how strongly the clip takes the tint color' },
    frameColor: { kind: 'color', doc: 'border color' },
    frameWidth: { kind: 'number', min: 0, max: 12, doc: 'border width (0 = none)' },
    cornerRadius: { kind: 'number', min: 0, max: 40, doc: 'rounded corners' }
  },
  title: {
    _doc: 'track title banner (text comes from the song credits).',
    prefix: { kind: 'text', doc: 'small text above the title, e.g. "NOW PLAYING //"' },
    align: { kind: 'enum', values: ['left', 'center', 'right'], doc: 'alignment' },
    colorA: { kind: 'color', doc: 'title color' },
    colorB: { kind: 'color', doc: 'prefix / accent color' }
  },
  credits: {
    _doc: 'credits card: track, game, composer, system (text comes from the song credits).',
    colorA: { kind: 'color', doc: 'text color' },
    colorB: { kind: 'color', doc: 'labels and border color' },
    bgAlpha: { kind: 'number', min: 0, max: 1, doc: 'card background opacity' },
    fontSize: { kind: 'number', min: 0, max: 60, doc: 'text size, pixels at 720p (0 = automatic from the box height); the box needs h of at least (fontSize * 5 + 24) / 720, and enough w for the text' }
  }
};

/** Fields kept from the app's own data even though they are not in the reference. */
const PASSTHROUGH = new Set(['imageName', 'sequenceFolder', 'sequenceUrls', 'waveGain']);

const SETTINGS_SPEC = {
  res: ['720p', '1080p', '1440p'],
  fps: [30, 60],
  format: ['mp4', 'webm'],
  quality: ['youtube', 'high', 'max'],
  aa: ['off', '2x', '3x']
};

function fieldsFor(type) {
  return { ...COMMON_FIELDS, ...TYPE_FIELDS[type] };
}

function describeField(name, spec) {
  let range = '';
  if (spec.kind === 'number' || spec.kind === 'int') range = `${spec.kind === 'int' ? 'integer ' : ''}${spec.min}..${spec.max}`;
  else if (spec.kind === 'enum') range = spec.values.map((v) => JSON.stringify(v)).join(' | ');
  else if (spec.kind === 'color') range = '"#rrggbb"';
  else if (spec.kind === 'bool') range = 'true | false';
  else if (spec.kind === 'curve') range = `array of ${CURVE_FREQS.length} numbers`;
  else if (spec.kind === 'pixelart') range = 'object';
  else if (spec.kind === 'path') range = 'array of points';
  else if (spec.kind === 'depthcurve') range = 'array of 5 numbers';
  else if (spec.kind === 'svgframes') range = 'array of strings';
  else range = 'string';
  return `  - ${name}: ${range} — ${spec.doc}`;
}

function referenceText() {
  const lines = [];
  lines.push('Layer fields every layer has:');
  for (const [name, spec] of Object.entries(COMMON_FIELDS)) lines.push(describeField(name, spec));
  for (const type of LAYER_TYPES) {
    const spec = TYPE_FIELDS[type];
    if (!spec) continue;
    lines.push('');
    lines.push(`type "${type}": ${spec._doc}`);
    for (const [name, s] of Object.entries(spec)) {
      if (name !== '_doc') lines.push(describeField(name, s));
    }
  }
  return lines.join('\n');
}

// ---------------------------------------------------------------------------
// Visual style: standard art direction added to the prompt
// ---------------------------------------------------------------------------
const PIXEL_ART_DIRECTION = `1. Audio first. The audio elements are the main subject; game art supports them.
   - One big equalizer across the full width, behind the characters: "spectrum", specMode "led", about 32 bars and 20 rows, about 60 % of the frame height, opacity 0.6-0.8, colorMode "zones" with 3 toned colours.
   - One large sound ring around the centerpiece: "oscilloscope", oscMode "circle", lineWidth about 6. It must be clearly wider than the centerpiece.
   - Two speakers with cones that pump on song-kick (scaleReact about 0.25-0.3). Main characters can stand on them.
   - A thin LED meter along the front of the floor (about 64 bars, 6 rows).
   - Build one small meter or scope into the centerpiece (mouth, teeth, screen).
   - Game art must not hide most of the equalizer.

2. Modern pixel art, not vector art.
   - Draw the whole scene on one pixel grid: 320x180 cells, 1 cell = 4x4 px at 720p. No smooth curves, gradients or thin vector lines.
   - Shade with colour ramps of 5-12 steps, light from the top left, a light top/left edge, a dark bottom/right edge and a dark 1-cell outline.
   - Up to ${PIXEL_ART_LIMITS.maxWidth}x${PIXEL_ART_LIMITS.maxHeight}: use "sprite" with pixelArt, one character per cell. Make the layer box match the grid (w = cells / 320, h = cells / 180; full screen = x 0, y 0, w 1, h 1). One full-screen frame is about 58,000 characters, so for large simple areas "image-sprite" with source "svg" is shorter: built only from whole-cell rectangles, viewBox in cells (e.g. "0 0 320 180"), shape-rendering="crispEdges", pixelCrisp true. Set width and height on the <svg> to 4x the viewBox (e.g. width="1280" height="720"), otherwise the cells come out uneven. Merge neighbouring cells of one colour into one rectangle and one path per colour to stay under 40,000 characters.

3. Quiet background with real detail.
   - 4-5 dark shades close together per scene. Depth from 2-3 layers.
   - Simple, but not empty: each scene needs a few recognisable objects.
   - Scenes may change during the song (one SVG or pixelArt frame per scene, sheetFps or fps 1, small animSpeed). animSpeed = number of scenes / song length in seconds.

4. Toned colours. No neon or fully saturated colours. The strongest contrast belongs to the characters, the centerpiece and the audio elements.

5. Calm movement. One centerpiece, 2-3 characters, few particles. Hop about 8-28 px. No extra flying objects, lasers or constant flashing.

6. Composition: logo top center, centerpiece in the middle inside the ring, characters left and right on the speakers, info panel along the bottom with credits left, status center and title right.

7. Technical limits:
   - Keep each superscope fx / fy formula under ${FORMULA_MAX_CHARS} characters. Avoid "%" and very large numbers.
   - To let a character walk or an object cross the screen, give its sprite layer a "path" (see REFERENCE). Do not use superscope tricks for that.
   - hop moves a layer up only.
   - If the tempo is not measured, use reactMode "hits" or "level", not "beat".

8. If the JSON is too long to paste, deliver it as a .json file. List the changes as a short summary plus a text file.`;

const VECTOR_ART_DIRECTION = 'Draw custom artwork as clean vector art: "image-sprite" layers with source "svg", using smooth shapes, paths and gradients. Use pixel art only where I ask for it.';

/** Choices in the prompt dialog. The first one is the default. */
const VISUAL_STYLES = {
  pixel: { label: 'Modern pixel art, audio first', block: PIXEL_ART_DIRECTION },
  vector: { label: 'Vector art', block: VECTOR_ART_DIRECTION },
  free: { label: 'Free choice', block: '' }
};

/** The ART DIRECTION section, or '' for styles without one. */
function artDirectionBlock(style, refine, redraw) {
  const block = VISUAL_STYLES[style]?.block;
  if (!block) return '';
  // In a plain refine the REFINE RULES decide what may change; the style only covers new artwork
  const scope = refine && !redraw
    ? 'applies to anything you add or redraw, unless WHAT I WANT says otherwise; REFINE RULES decide what may change'
    : 'applies unless WHAT I WANT says otherwise';
  const refineLines = refine && style === 'pixel'
    ? `

For this refine:
   - ${redraw ? 'You' : 'If WHAT I WANT asks for this art direction, you'} may redraw artwork, resize and move layers, and add audio layers. Keep all layer names and their order. Hide unwanted layers with visible:false instead of removing them.
   - Never change the logo layer, and keep the character artwork unless asked.`
    : '';
  return `
ART DIRECTION (${scope}):

${block}${refineLines}
`;
}

// Artwork is by far the largest part of a layout. Refine prompts send this word instead, and
// the import puts the current layer's artwork back wherever the reply still has it.
const ARTWORK_FIELDS = ['svgFrames', 'pixelArt'];
const KEEP = 'KEEP';

const isKeep = (v) => (Array.isArray(v) && v.length === 1 ? v[0] : v)?.toString().trim().toUpperCase() === KEEP;

// ---------------------------------------------------------------------------
// Copy for Claude
// ---------------------------------------------------------------------------
/**
 * mode 'new': design a fresh layout. mode 'refine': keep the current layout, change only what is asked.
 * style: a VISUAL_STYLES key. redraw (refine): redraw the layout in the pixel art style.
 * fullArt (refine): send the artwork itself instead of KEEP.
 */
export function buildPrompt(mode = 'new', { style = 'pixel', redraw: wantRedraw = false, fullArt = false } = {}) {
  const refine = mode === 'refine';
  const redraw = refine && style === 'pixel' && wantRedraw;
  const layout = serializeLayout('Claude design');
  delete layout.savedAt;
  delete layout.media; // the current song is described above
  let kept = 0;
  if (refine && !fullArt) {
    for (const layer of layout.layers) {
      for (const field of ARTWORK_FIELDS) {
        if (!layer[field]) continue;
        layer[field] = KEEP;
        kept++;
      }
    }
  }

  const m = state.metadata;
  const song = state.track
    ? `${m.trackName || state.track.name}${m.game ? ` — game: ${m.game}` : ''}${m.composer ? `, composer: ${m.composer}` : ''}${m.systemYear ? `, ${m.systemYear}` : ''}`
    : '(no song loaded)';
  const sprites = state.media.sprites.slice(0, 60).map((s) => `  - ${s.url}`).join('\n') || '  (none)';
  const videos = (state.media.videos || []).slice(0, 40).map((v) => `  - ${v.url}`).join('\n') || '  (none)';
  const presets = Object.entries(SUPERSCOPE_PRESETS).map(([k, p]) => `${k} (${p.label})`).join(', ');

  const intro = redraw
    ? 'Please REDRAW my current visual layout for it (shown at the end as CURRENT LAYOUT) following ART DIRECTION below.'
    : refine
    ? 'Please REFINE my current visual layout for it (shown at the end as CURRENT LAYOUT). I am happy with it overall and only want the changes I describe.'
    : 'Please design a new visual layout for it.';
  const want = redraw
    ? '<<< Describe anything special you want, e.g. "a misty harbour at night, keep the orange title". Or leave this line as it is: then research the game and redraw the layout following ART DIRECTION. >>>'
    : refine
    ? '<<< Describe only what to change, e.g. "make the sprites bounce on the kick and the superscopes follow the melody" or "warmer colours, slower stars". Or leave this line as it is: then research the game and retune the colours and mood to fit it. >>>'
    : '<<< Describe the song, game and mood here, e.g. "Turrican 2 title theme: heroic, metallic, cold blues and chrome, fast stars, strong bass hop". Or leave this line as it is: then research the game and decide the mood yourself. >>>';
  const keepRule = kept
    ? `
- ARTWORK: to keep this prompt short, existing artwork is shown as "${KEEP}" in ${ARTWORK_FIELDS.join(' and ')}. Copy "${KEEP}" into your answer to leave that artwork as it is: the app puts it back by layer name. To replace it, write complete new artwork there instead. If you need to see or edit the existing artwork, say so and I will send it.`
    : '';
  const firstRule = redraw
    ? 'start from CURRENT LAYOUT and redraw the layout following ART DIRECTION. Keep anything that already fits it.'
    : 'start from CURRENT LAYOUT and copy it into your answer. Change only what I asked for (and anything it directly requires). Keep every other layer, field, value, colour, position, sprite and the layer order exactly as they are.';
  const refineRules = refine
    ? `
- REFINE RULES: ${firstRule}
- Keep each existing layer's "name" unchanged, so the app can match your layers to mine. Give any new layer a new, unique name.
- Do not remove layers unless I asked. Leave "settings" and "credits" out unless I asked to change them.
- After the JSON block, list every change you made as "Layer name: field old → new".${keepRule}`
    : '';
  const moodRule = redraw
    ? 'If WHAT I WANT above still shows the <<< … >>> placeholder, do not ask me: research the game as described below. Redraw the layout following ART DIRECTION.'
    : refine
    ? 'If WHAT I WANT above still shows the <<< … >>> placeholder, do not ask me: research the game as described below and retune only colours, glow and mood-related values to fit it, keeping the layout itself.'
    : 'If WHAT I WANT above still shows the <<< … >>> placeholder, do not ask me: research the game and decide the mood yourself.';
  const pixel = style === 'pixel';
  const ownArt = pixel
    ? 'You can draw your own sprites as described in ART DIRECTION.'
    : 'You can draw your own sprites: pixel art ("sprite" layer with "pixelArt") or vector art ("image-sprite" layer with "source": "svg" and "svgFrames").';
  const layoutHeading = refine ? 'CURRENT LAYOUT (start from this one):' : 'CURRENT LAYOUT (example of the format):';
  return `I make YouTube videos of remixed Commodore 64 / Amiga game music with a visualizer app ("SID & Paula Studio"). ${intro}

WHAT I WANT:
${want}
${artDirectionBlock(style, refine, redraw)}
Current song: ${song}
${songAnalysisBlock()}
HOW TO ANSWER:
- Reply with ONE \`\`\`json code block containing a complete layout in the same format as the example below, followed by a short explanation of your choices.${pixel ? ' Only if it is too long to paste, use a .json file instead (ART DIRECTION 8).' : ''}
- Keep "app": "sid-paula-studio" and "version": 1.${refineRules}
- MOOD: ${moodRule} If you can search the web, look up the game (Wikipedia, MobyGames, Lemon64, Lemon Amiga, reviews) for its genre, setting, story and atmosphere, and look for its title screen and in-game screenshots to take colours from. If I attached a screenshot to this chat, use its colours first. My own words in WHAT I WANT always come first. In your explanation, say briefly what you based the mood and colours on (e.g. "MobyGames description: underwater exploration; title screen is deep blue with orange text"), and say so if you could not actually see any image.
- "layers" is drawn bottom first (the first layer is the background). ${refine ? 'Use only' : 'You may change, add, remove and reorder layers, but use only'} the layer types and fields listed in the reference. Leave out "id".
- The frame is 16:9. x/y/w/h are fractions of the frame (0..1).
- Colors are "#rrggbb".
- Optionally add "credits": { "trackName", "game", "composer", "systemYear" } if you know them for this song (only facts you are sure of).
- Optionally change "settings.export" (res, fps, format, quality, aa) and "settings.crtScanlines".
- REACTIONS: use the SONG ANALYSIS (if given) to pick how each layer reacts. Prefer band "song-kick" / "song-bass" / "song-lead" / "song-hats" over fixed bands: they are measured in each song. Suggested: bouncing sprites on reactMode "beat" with react "percussive" and band "song-kick" (beatEvery 2 or 4 when the tempo is fast, 1 when slow); spectra / superscopes on react "melody" with band "song-lead" and reactMode "hits" when the lead is busy, "level" when it is slow; backdrops / smoke on react "harmonic" with band "song-bass". Keep a few layers on react "mix" so the whole picture still breathes with the music. If the drums are light, rely more on melody and harmonic than on beats.
- GAME LOGO: if you can search the web, find the game's logo (a transparent PNG or an SVG is best; Wikipedia / Wikimedia Commons, MobyGames, Lemon64 and Lemon Amiga are good sources). Add it as "assets": [{ "kind": "logo", "url": "<direct https link to the image file itself>", "page": "<web page where you found it>" }]. The url must open the image file (ending in .png, .svg, .jpg, .gif or .webp), not a web page. Only give links you actually found — never guess one. To show the logo, add an "image-sprite" layer with "source": "track1": the app puts the downloaded logo there. You may also add a title-screen image with "kind": "image" (it goes to "track2").
- ${ownArt} Make them ORIGINAL designs inspired by the game's world and mood, not copies of the game's actual sprites or logos.

REFERENCE:
${referenceText()}

Superscope presets: ${presets}
Pixel sprites: ${Object.keys(PIXEL_SPRITE_DEFS).join(', ')}
Image sprites available in media/sprites:
${sprites}
Gameplay videos available in media/videos:
${videos}
Export settings: res ${SETTINGS_SPEC.res.join('/')}, fps 30/60, format mp4/webm, quality youtube/high/max, aa off/2x/3x.

${layoutHeading}
\`\`\`json
${JSON.stringify(layout, null, 2)}
\`\`\`
`;
}

/** Measured facts about the loaded song (tempo, instrument ranges, melody, loudness). */
function songAnalysisBlock() {
  const tl = state.sourceTimeline && state.sourceTrackKey === state.track?.key ? state.sourceTimeline : null;
  const facts = songFactsText(tl);
  return facts ? `\nSONG ANALYSIS (measured by the app):\n${facts}\n` : '';
}

async function copyForClaude(mode = 'new', options = {}) {
  const text = buildPrompt(mode, options);
  let copied = false;
  try {
    await navigator.clipboard.writeText(text);
    copied = true;
  } catch {
    const ta = document.createElement('textarea');
    ta.value = text;
    document.body.appendChild(ta);
    ta.select();
    copied = document.execCommand('copy');
    ta.remove();
  }
  if (!copied) {
    setStatus('Could not copy to the clipboard — click into the app window and try again.', 'err');
    return false;
  }
  const tl = state.sourceTimeline && state.sourceTrackKey === state.track?.key ? state.sourceTimeline : null;
  const partial = state.track && (!tl || !tl.bpm || !tl.melodyStats) ? ' (song analysis still running — copy again in a few seconds for tempo and melody)' : '';
  setStatus(`Copied a ${Math.round(text.length / 1000)} kB ${mode === 'refine' ? 'refine ' : ''}prompt for Claude${partial}. Paste it into Claude chat and replace the <<< … >>> line with ${mode === 'refine' ? 'what to change' : 'your idea'}.`);
  return true;
}

// ---------------------------------------------------------------------------
// Prompt dialog
// ---------------------------------------------------------------------------
const promptUi = {};
let promptMode = 'new';

function promptOptions() {
  return { style: promptUi.style.value, redraw: promptUi.redraw.checked, fullArt: promptUi.fullArt.checked };
}

function updatePromptDialog() {
  const refine = promptMode === 'refine';
  const { style, redraw } = promptOptions();
  promptUi.note.textContent = !refine
    ? 'Claude designs a new layout; this one is sent as an example of the format.'
    : style === 'pixel' && redraw
      ? 'Claude redraws this layout in the chosen style, keeping the layer names, their order, the logo and the characters.'
      : 'Claude keeps this layout and changes only what you describe.';
  promptUi.redrawRow.classList.toggle('hidden', !refine || style !== 'pixel');
  promptUi.fullArtRow.classList.toggle('hidden', !refine);
  promptUi.size.textContent = `Prompt size: about ${Math.round(buildPrompt(promptMode, promptOptions()).length / 1000)} kB`;
}

function openPrompt(mode) {
  promptMode = mode;
  promptUi.title.textContent = mode === 'refine' ? 'Refine with Claude' : 'New layout with Claude';
  updatePromptDialog();
  promptUi.modal.classList.remove('hidden');
  promptUi.copy.focus();
}

function closePrompt() {
  promptUi.modal.classList.add('hidden');
}

function initPromptDialog() {
  for (const [key, id] of Object.entries({
    modal: 'claudePromptModal', title: 'claudePromptTitle', note: 'claudePromptNote', style: 'claudePromptStyle',
    redrawRow: 'claudePromptRedrawRow', redraw: 'claudePromptRedraw', fullArtRow: 'claudePromptFullArtRow',
    fullArt: 'claudePromptFullArt', size: 'claudePromptSize', close: 'claudePromptClose', copy: 'claudePromptCopy'
  })) {
    promptUi[key] = document.getElementById(id);
  }
  for (const [value, { label }] of Object.entries(VISUAL_STYLES)) promptUi.style.add(new Option(label, value));
  for (const input of [promptUi.style, promptUi.redraw, promptUi.fullArt]) input.addEventListener('change', updatePromptDialog);
  document.getElementById('btnCopyForClaude').addEventListener('click', () => openPrompt('new'));
  document.getElementById('btnRefineWithClaude').addEventListener('click', () => openPrompt('refine'));
  promptUi.close.addEventListener('click', closePrompt);
  promptUi.copy.addEventListener('click', async () => {
    if (await copyForClaude(promptMode, promptOptions())) closePrompt();
  });
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && !promptUi.modal.classList.contains('hidden')) closePrompt();
  });
}

// ---------------------------------------------------------------------------
// Import from Claude: find, validate and repair the JSON
// ---------------------------------------------------------------------------

/** Find the layout JSON in a chat reply: a ```json block, any ``` block, or the first {...}. */
export function extractJson(text) {
  const blocks = [...String(text).matchAll(/```(?:json|JSON)?\s*\n?([\s\S]*?)```/g)].map((m) => m[1]);
  // A .json file is the layout itself; a chat reply has it inside a code block
  const candidates = [String(text).replace(/^\uFEFF/, ''), ...blocks];
  const start = text.indexOf('{');
  const end = text.lastIndexOf('}');
  if (start >= 0 && end > start) candidates.push(text.slice(start, end + 1));
  let lastError = null;
  for (const c of candidates) {
    try {
      return JSON.parse(c.trim());
    } catch (err) {
      lastError = err;
    }
  }
  throw new Error(lastError ? `The JSON in the reply is not valid: ${lastError.message}` : 'No JSON found in the pasted text.');
}

function normalizeColor(value) {
  const s = String(value ?? '').trim();
  let m = /^#?([0-9a-f]{6})$/i.exec(s);
  if (m) return `#${m[1].toLowerCase()}`;
  m = /^#?([0-9a-f])([0-9a-f])([0-9a-f])$/i.exec(s);
  if (m) return `#${m[1]}${m[1]}${m[2]}${m[2]}${m[3]}${m[3]}`.toLowerCase();
  m = /^rgba?\(\s*(\d{1,3})\s*,\s*(\d{1,3})\s*,\s*(\d{1,3})/i.exec(s);
  if (m) return `#${[m[1], m[2], m[3]].map((x) => Math.min(255, Number(x)).toString(16).padStart(2, '0')).join('')}`;
  return null;
}

/** Whether a compiled formula gives a finite number anywhere along the line, at a few times. */
function drawsSomething(fn) {
  for (const t of [0, 1, 10, 60, 200]) {
    for (const n of [0, 0.25, 0.5, 0.75, 1]) {
      try {
        if (Number.isFinite(fn(t, n, 0.2, 0.5, 0.5, 0.5, n))) return true;
      } catch {
        // Try the next point
      }
    }
  }
  return false;
}

/**
 * Check one value against its spec. Returns { value } when usable (possibly repaired) and
 * a note when something was changed, or { drop: true, note } when it cannot be used.
 */
function checkValue(spec, value, layer) {
  switch (spec.kind) {
    case 'number':
    case 'int': {
      const n = Number(value);
      if (!Number.isFinite(n)) return { drop: true, note: 'not a number' };
      let v = spec.kind === 'int' ? Math.round(n) : n;
      v = Math.min(spec.max, Math.max(spec.min, v));
      return { value: v, note: v !== n ? `clamped ${n} → ${v}` : null };
    }
    case 'enum': {
      const wanted = String(value).toLowerCase();
      const hit = spec.values.find((x) => String(x).toLowerCase() === wanted) ?? spec.aliases?.[wanted];
      return hit !== undefined ? { value: hit } : { drop: true, note: `"${value}" is not one of ${spec.values.join(', ')}` };
    }
    case 'color': {
      const c = normalizeColor(value);
      if (!c) return { drop: true, note: `"${value}" is not a color` };
      return { value: c, note: c !== value ? `color ${value} → ${c}` : null };
    }
    case 'bool':
      if (typeof value === 'boolean') return { value };
      if (value === 'true' || value === 'false') return { value: value === 'true' };
      return { drop: true, note: 'not true/false' };
    case 'text':
      return { value: String(value).slice(0, 120) };
    case 'formula': {
      const formula = String(value).trim();
      if (formula.length > FORMULA_MAX_CHARS) return { drop: true, note: `is too long (${formula.length} characters, the limit is ${FORMULA_MAX_CHARS})` };
      const probe = compileScopeFormula({ ...layer, fx: formula, fy: formula });
      if (probe.error) return { drop: true, note: `has an error (${probe.error})` };
      if (!drawsSomething(probe.fnX)) return { drop: true, note: 'never gives a usable number, so nothing would be drawn' };
      return { value: formula };
    }
    case 'curve': {
      if (!Array.isArray(value) || value.length !== CURVE_FREQS.length) return { drop: true, note: `needs ${CURVE_FREQS.length} numbers` };
      const gains = value.map((g) => Math.min(CURVE_MAX_GAIN, Math.max(0, Number(g) || 0)));
      const changed = gains.some((g, k) => g !== Number(value[k]));
      return { value: gains, note: changed ? `values limited to 0..${CURVE_MAX_GAIN}` : null };
    }
    case 'depthcurve': {
      if (!Array.isArray(value) || value.length !== 5) return { drop: true, note: 'needs 5 numbers' };
      const pts = value.map((v) => Math.min(1, Math.max(0, Number(v) || 0)));
      const changed = pts.some((v, k) => v !== Number(value[k]));
      return { value: pts, note: changed ? 'values limited to 0..1' : null };
    }
    case 'pixelart':
      return checkPixelArt(value);
    case 'path':
      return checkPath(value);
    case 'svgframes': {
      const list = (Array.isArray(value) ? value : [value]).slice(0, PIXEL_ART_LIMITS.maxFrames);
      const frames = [];
      const notes = [];
      list.forEach((svg, k) => {
        const res = normalizeSvg(svg);
        if (res.error) notes.push(`frame ${k + 1} ${res.error}`);
        else {
          frames.push(res.svg);
          if (res.notes.length) notes.push(`frame ${k + 1}: ${res.notes.join(', ')}`);
        }
      });
      if (frames.length === 0) return { drop: true, note: notes.join('; ') || 'no SVG frames' };
      return { value: frames, note: notes.length ? notes.join('; ') : null, info: `${frames.length} SVG frame${frames.length > 1 ? 's' : ''}` };
    }
    case 'videourl': {
      const url = String(value);
      const videos = state.media.videos || [];
      if (!url || videos.some((v) => v.url === url)) return { value: url };
      const byName = videos.find((v) => url.endsWith(encodeURIComponent(v.name)) || url.endsWith(v.name));
      if (byName) return { value: byName.url, note: `matched ${url} to ${byName.name}` };
      return { drop: true, note: `${url} is not in media/videos` };
    }
    case 'url': {
      const url = String(value);
      if (!url || state.media.sprites.some((s) => s.url === url)) return { value: url };
      const byName = state.media.sprites.find((s) => url.endsWith(encodeURIComponent(s.name)) || url.endsWith(s.name));
      if (byName) return { value: byName.url, note: `matched ${url} to ${byName.name}` };
      return { drop: true, note: `${url} is not in media/sprites` };
    }
    default:
      return { value };
  }
}

/** Validate a movement path: points in time order with usable numbers. */
function checkPath(value) {
  if (value === null || (Array.isArray(value) && value.length === 0)) return { value: undefined }; // no path
  if (!Array.isArray(value)) return { drop: true, note: 'must be a list of { t, x, y } points' };
  const notes = [];
  const num = (v) => (v === null || v === undefined || v === '' ? NaN : Number(v));
  let limited = false;
  let points = [];
  for (const p of value) {
    const t = num(p?.t);
    if (!Number.isFinite(t)) continue;
    const point = { t: Math.max(0, t) };
    for (const key of ['x', 'y']) {
      const v = num(p[key]);
      if (!Number.isFinite(v)) continue;
      point[key] = Math.min(1.5, Math.max(-1.5, v));
      if (point[key] !== v) limited = true;
    }
    if (point.x !== undefined || point.y !== undefined) points.push(point);
  }
  if (points.length < value.length) notes.push(`ignored ${value.length - points.length} point(s) without a usable t and x / y`);
  if (limited) notes.push('positions limited to -1.5..1.5');
  if (points.some((p, i) => i > 0 && p.t < points[i - 1].t)) {
    points.sort((a, b) => a.t - b.t);
    notes.push('points sorted by time');
  }
  if (points.length > PATH_MAX_POINTS) {
    notes.push(`kept the first ${PATH_MAX_POINTS} of ${points.length} points`);
    points = points.slice(0, PATH_MAX_POINTS);
  }
  if (points.length < 2) return { drop: true, note: 'needs at least 2 points with t and x or y' };
  return { value: points, note: notes.length ? notes.join('; ') : null, info: `moves along a path of ${points.length} points` };
}

/** Validate pixel art: palette colors, frame rows, size and frame limits. */
function checkPixelArt(value) {
  if (!value || typeof value !== 'object') return { drop: true, note: 'pixelArt must be an object' };
  const notes = [];
  const palette = {};
  for (const [ch, color] of Object.entries(value.palette || {})) {
    if ([...ch].length !== 1 || ch === '.' || ch === ' ') {
      notes.push(`palette key "${ch}" must be one character other than "." — ignored`);
      continue;
    }
    const c = normalizeColor(color);
    if (c) palette[ch] = c; else notes.push(`palette "${ch}": "${color}" is not a color`);
  }
  if (Object.keys(palette).length === 0) return { drop: true, note: 'pixelArt has no usable palette colors' };

  let frames = Array.isArray(value.frames) ? value.frames : Array.isArray(value.grid) ? [value.grid] : [];
  if (frames.length && typeof frames[0] === 'string') frames = [frames]; // a single frame given directly
  frames = frames.filter((rows) => Array.isArray(rows) && rows.length && rows.every((r) => typeof r === 'string'));
  if (frames.length === 0) return { drop: true, note: 'pixelArt has no frames (arrays of row strings)' };
  const { maxWidth, maxHeight } = PIXEL_ART_LIMITS;
  if (frames.length > PIXEL_ART_LIMITS.maxFrames) {
    notes.push(`kept the first ${PIXEL_ART_LIMITS.maxFrames} of ${frames.length} frames`);
    frames = frames.slice(0, PIXEL_ART_LIMITS.maxFrames);
  }
  const tooBig = frames.some((rows) => rows.length > maxHeight || rows.some((r) => [...r].length > maxWidth));
  if (tooBig) notes.push(`cropped to ${maxWidth}×${maxHeight} pixels`);
  frames = frames.map((rows) => rows.slice(0, maxHeight).map((r) => [...r].slice(0, maxWidth).join('')));
  const unknown = new Set();
  for (const rows of frames) for (const r of rows) for (const ch of r) if (ch !== '.' && ch !== ' ' && !palette[ch]) unknown.add(ch);
  if (unknown.size) notes.push(`characters ${[...unknown].map((c) => `"${c}"`).join(' ')} are not in the palette — drawn transparent`);
  const fps = Math.min(30, Math.max(0.5, Number(value.fps) || 6));
  const w = Math.max(...frames.flatMap((rows) => rows.map((r) => [...r].length)));
  const h = Math.max(...frames.map((rows) => rows.length));
  return {
    value: { palette, frames, fps },
    note: notes.length ? notes.join('; ') : null,
    info: `pixel art ${w}×${h}, ${frames.length} frame${frames.length > 1 ? 's' : ''}, ${Object.keys(palette).length} colors`
  };
}

/**
 * Turn a parsed reply into a clean layout. Returns { layout, credits, report } where report
 * lists every fix, so nothing is changed silently. Artwork given as KEEP is taken from the layer
 * of the same type and name in `currentLayers`.
 */
export function sanitizeLayout(raw, currentLayers = state.layers) {
  const report = [];
  const info = [];
  const data = Array.isArray(raw) ? { layers: raw } : raw;
  if (!data || typeof data !== 'object') throw new Error('The JSON is not a layout object.');
  const inLayers = Array.isArray(data.layers) ? data.layers : null;
  if (!inLayers || inLayers.length === 0) throw new Error('The JSON has no "layers" list.');

  const layers = [];
  // Layers sharing a type and name are told apart by their order
  const seen = new Map();
  inLayers.forEach((src, index) => {
    const label = `layer ${index + 1}${src?.name ? ` "${src.name}"` : ''}`;
    if (!src || typeof src !== 'object') {
      report.push(`✗ ${label}: not an object — skipped`);
      return;
    }
    const type = String(src.type || '').toLowerCase();
    if (!TYPE_FIELDS[type]) {
      report.push(`✗ ${label}: unknown type "${src.type}" — skipped`);
      return;
    }
    const fields = fieldsFor(type);
    const defaults = makeLayer(type);
    const name = String(src.name ?? '').trim();
    const twins = currentLayers.filter((l) => l.type === type && String(l.name ?? '').trim() === name);
    const nth = seen.get(`${type}|${name}`) || 0;
    seen.set(`${type}|${name}`, nth + 1);
    const clean = { type };
    const badFormulas = [];
    for (const [key, value] of Object.entries(src)) {
      if (key === 'type' || key === 'id') continue;
      if (PASSTHROUGH.has(key)) {
        clean[key] = value;
        continue;
      }
      if (ARTWORK_FIELDS.includes(key) && fields[key] && isKeep(value)) {
        const art = (twins[nth] || twins[0])?.[key];
        if (art) clean[key] = structuredClone(art);
        else report.push(`✗ ${label}: the reply says "${KEEP}" for ${key}, but no current ${type} layer with this name has artwork — it will be missing`);
        continue;
      }
      const spec = fields[key];
      if (!spec || key === '_doc') {
        report.push(`• ${label}: ignored unknown field "${key}"`);
        continue;
      }
      const res = checkValue(spec, value, { ...defaults, ...clean });
      if (res.drop && spec.kind === 'formula') {
        badFormulas.push(`${key} ${res.note}`);
      } else if (res.drop) {
        report.push(`• ${label}: ${key} ${res.note} — kept default`);
      } else {
        clean[key] = res.value;
        if (res.note) report.push(`• ${label}: ${key} ${res.note}`);
        if (res.info) info.push(`✓ ${label}: ${res.info}`);
      }
    }
    if (Array.isArray(clean.curve) && !src.band) clean.band = 'custom';
    if (badFormulas.length) {
      // fx and fy belong together: keep the current motion (or the default) rather than mix them
      const cur = twins[nth] || twins[0];
      for (const key of ['preset', 'fx', 'fy']) {
        if (cur) clean[key] = cur[key]; else delete clean[key];
      }
      report.push(`✗ ${label}: ${badFormulas.join('; ')} — ${cur ? 'the layer keeps its current motion' : 'the layer gets the default motion instead'}`);
    } else if (SUPERSCOPE_PRESETS[clean.preset] && !clean.fx && !clean.fy) {
      // Only the preset's name was given: the formulas are what is drawn
      clean.fx = SUPERSCOPE_PRESETS[clean.preset].fx;
      clean.fy = SUPERSCOPE_PRESETS[clean.preset].fy;
    }
    if ((clean.fx || clean.fy) && !clean.preset) clean.preset = 'custom';
    if (type === 'image-sprite' && clean.source === 'svg' && !clean.svgFrames) report.push(`• ${label}: source "svg" but no usable svgFrames — nothing to show`);
    if (type === 'image-sprite' && clean.svgFrames && !clean.source) clean.source = 'svg';
    if (type === 'sprite' && clean.pixelArt && clean.pixelCrisp === undefined) clean.pixelCrisp = true;
    layers.push(clean);
  });
  if (layers.length === 0) throw new Error('None of the layers could be used.');

  const settings = {};
  if (typeof data.settings?.crtScanlines === 'boolean') settings.crtScanlines = data.settings.crtScanlines;
  const exp = data.settings?.export;
  if (exp && typeof exp === 'object') {
    settings.export = {};
    for (const [key, allowed] of Object.entries(SETTINGS_SPEC)) {
      if (exp[key] === undefined) continue;
      const hit = allowed.find((v) => String(v).toLowerCase() === String(exp[key]).toLowerCase());
      if (hit !== undefined) settings.export[key] = hit;
      else report.push(`• export ${key} "${exp[key]}" not supported — kept current`);
    }
  }

  let credits = null;
  if (data.credits && typeof data.credits === 'object') {
    credits = {};
    for (const key of ['trackName', 'game', 'composer', 'systemYear']) {
      if (typeof data.credits[key] === 'string' && data.credits[key].trim()) credits[key] = data.credits[key].trim().slice(0, 160);
    }
    if (Object.keys(credits).length === 0) credits = null;
  }

  const assets = [];
  for (const a of Array.isArray(data.assets) ? data.assets.slice(0, 4) : []) {
    const url = String(a?.url || '').trim();
    let host = '';
    try {
      const u = new URL(url);
      if (u.protocol === 'https:') host = u.hostname;
    } catch {
      // not a URL
    }
    if (!host) {
      report.push(`• asset "${url.slice(0, 80)}" is not an https link — ignored`);
      continue;
    }
    const kind = a.kind === 'image' ? 'image' : 'logo';
    assets.push({ kind, url, host, page: typeof a.page === 'string' ? a.page.slice(0, 300) : '', slot: kind === 'logo' ? 'sprite1' : 'sprite2' });
  }

  return { layout: { layers, settings, channelCredit: data.channelCredit }, credits, report, info, assets };
}

// ---------------------------------------------------------------------------
// What an import would change, compared with the current layout
// ---------------------------------------------------------------------------
const MAX_CHANGE_LINES = 40;

function shortValue(v) {
  if (v === undefined || v === null || v === '') return '—';
  if (Array.isArray(v)) return `[${v.length}]`;
  if (typeof v === 'object') return '{…}';
  if (typeof v === 'number') return String(Math.round(v * 1000) / 1000);
  const s = String(v);
  return s.length > 28 ? `"${s.slice(0, 26)}…"` : typeof v === 'string' ? `"${s}"` : s;
}

const sameValue = (a, b) => JSON.stringify(a) === JSON.stringify(b);

/** Lines describing how `newLayers` (sanitized import) differ from the current layer stack. */
export function describeChanges(newLayers, currentLayers = state.layers, settings = {}) {
  const lines = [];
  const used = new Set();
  const label = (l) => `"${l.name || l.type}"`;
  // Match by type + name first, then by position + type
  const matches = newLayers.map((nl) => {
    const i = currentLayers.findIndex((cl, idx) => !used.has(idx) && cl.type === nl.type && cl.name && cl.name === nl.name);
    if (i >= 0) used.add(i);
    return i;
  });
  newLayers.forEach((nl, n) => {
    if (matches[n] >= 0) return;
    const i = n < currentLayers.length && !used.has(n) && currentLayers[n].type === nl.type ? n : -1;
    if (i >= 0) { used.add(i); matches[n] = i; }
  });

  newLayers.forEach((nl, n) => {
    const i = matches[n];
    const next = makeLayer(nl.type, nl);
    if (i < 0) {
      lines.push(`+ added ${nl.type} layer ${label(next)}`);
      return;
    }
    const cur = currentLayers[i];
    const keys = new Set([...Object.keys(cur), ...Object.keys(next)]);
    const diffs = [];
    for (const key of keys) {
      if (key === 'id' || sameValue(cur[key], next[key])) continue;
      diffs.push(Array.isArray(cur[key]) || Array.isArray(next[key]) ? `${key} changed` : `${key} ${shortValue(cur[key])} → ${shortValue(next[key])}`);
    }
    if (diffs.length) lines.push(`~ ${label(cur)}: ${diffs.slice(0, 6).join(', ')}${diffs.length > 6 ? ` (+${diffs.length - 6} more)` : ''}`);
  });
  currentLayers.forEach((cl, i) => {
    if (!used.has(i)) lines.push(`− removed layer ${label(cl)}`);
  });
  const order = matches.filter((i) => i >= 0);
  if (order.some((v, k) => k > 0 && v < order[k - 1])) lines.push('~ layer order changed');
  if (typeof settings.crtScanlines === 'boolean' && settings.crtScanlines !== state.crtScanlines) lines.push(`~ CRT scanlines ${settings.crtScanlines ? 'on' : 'off'}`);
  for (const [key, value] of Object.entries(settings.export || {})) {
    if (state.exportSettings[key] !== value) lines.push(`~ export ${key} ${shortValue(state.exportSettings[key])} → ${shortValue(value)}`);
  }
  if (lines.length > MAX_CHANGE_LINES) {
    const extra = lines.length - MAX_CHANGE_LINES;
    lines.length = MAX_CHANGE_LINES;
    lines.push(`… and ${extra} more`);
  }
  return lines;
}

// ---------------------------------------------------------------------------
// Import dialog
// ---------------------------------------------------------------------------
const ui = {};
let undoSnapshot = null;

function openImport() {
  ui.text.value = '';
  ui.report.innerHTML = '';
  ui.report.classList.add('hidden');
  ui.assets.innerHTML = '';
  ui.assets.classList.add('hidden');
  ui.undo.classList.add('hidden');
  ui.apply.disabled = false;
  ui.modal.classList.remove('hidden');
  ui.text.focus();
}

let previewTimer = 0;

/** While pasting: show what Apply would change, without changing anything yet. */
function previewImport() {
  clearTimeout(previewTimer);
  previewTimer = setTimeout(() => {
    if (!ui.text.value.trim()) {
      ui.report.classList.add('hidden');
      return;
    }
    let result;
    try {
      result = sanitizeLayout(extractJson(ui.text.value));
    } catch (err) {
      showReport([`✗ ${err.message}`], false);
      return;
    }
    const changes = describeChanges(result.layout.layers, state.layers, result.layout.settings);
    showReport([
      changes.length ? `Apply will make ${changes.length} change(s):` : '✓ Same layers and values as now: Apply changes nothing in the layers.',
      ...result.report.filter((line) => line.startsWith('✗')),
      ...changes
    ], true);
  }, 300);
}

const MAX_IMPORT_FILE_BYTES = 10 * 1024 * 1024;

/** Read a .json file (or a saved chat reply) into the text box, as if it had been pasted. */
async function loadImportFile(files) {
  const list = [...(files || [])];
  // Claude may deliver the layout together with a text file of changes: the .json wins
  const file = list.find((f) => /\.json$/i.test(f.name)) || list.find((f) => /\.(txt|md)$/i.test(f.name));
  if (!file) {
    if (list.length) showReport([`✗ "${list[0].name}" is not a .json, .txt or .md file.`], false);
    return;
  }
  if (file.size > MAX_IMPORT_FILE_BYTES) {
    showReport([`✗ "${file.name}" is too large for a layout (${Math.round(file.size / 1048576)} MB).`], false);
    return;
  }
  try {
    ui.text.value = await file.text();
  } catch (err) {
    showReport([`✗ Could not read "${file.name}": ${err.message}`], false);
    return;
  }
  if (!ui.text.value.trim()) {
    showReport([`✗ "${file.name}" is empty.`], false);
    return;
  }
  previewImport();
}

function wireImportFile() {
  ui.fileBtn.addEventListener('click', () => ui.file.click());
  ui.file.addEventListener('change', async () => {
    await loadImportFile(ui.file.files);
    ui.file.value = ''; // so the same file can be picked again
  });
  ui.modal.addEventListener('dragover', (e) => {
    if (!e.dataTransfer?.types?.includes('Files')) return;
    e.preventDefault();
    ui.text.classList.add('drag-over');
  });
  ui.modal.addEventListener('dragleave', () => ui.text.classList.remove('drag-over'));
  ui.modal.addEventListener('drop', (e) => {
    ui.text.classList.remove('drag-over');
    if (!e.dataTransfer?.files?.length) return; // dragged text goes into the box as usual
    e.preventDefault();
    loadImportFile(e.dataTransfer.files);
  });
}

function closeImport() {
  ui.modal.classList.add('hidden');
}

function showReport(lines, ok) {
  ui.report.classList.remove('hidden');
  ui.report.innerHTML = '';
  for (const line of lines) {
    const div = document.createElement('div');
    div.className = line.startsWith('✓') ? 'ok' : line.startsWith('✗') ? 'fail' : ok ? 'note' : 'fail';
    div.textContent = line;
    ui.report.appendChild(div);
  }
}

function folderForCredits() {
  const m = state.metadata;
  return (m.game || m.trackName || 'Downloads').replace(/[<>:"/\\|?*]+/g, ' ').trim().slice(0, 60) || 'Downloads';
}

function renderAssets(assets) {
  ui.assets.innerHTML = '';
  ui.assets.classList.toggle('hidden', assets.length === 0);
  for (const asset of assets) {
    const row = document.createElement('div');
    row.className = 'claude-asset';
    const info = document.createElement('div');
    info.className = 'claude-asset-info';
    const title = document.createElement('div');
    title.textContent = `🖼 ${asset.kind === 'logo' ? 'Game logo' : 'Image'} from ${asset.host}`;
    const link = document.createElement('div');
    link.className = 'queue-sub';
    link.textContent = asset.url;
    link.title = asset.page ? `Found on: ${asset.page}` : asset.url;
    const result = document.createElement('div');
    result.className = 'queue-sub';
    info.append(title, link, result);
    const btn = document.createElement('button');
    btn.className = 'accent-cyan';
    btn.textContent = `⬇ Download & use as Game Sprite ${asset.slot === 'sprite1' ? 1 : 2}`;
    btn.onclick = async () => {
      btn.disabled = true;
      result.textContent = 'Downloading…';
      try {
        const saved = await window.studioAPI.downloadImage(asset.url, folderForCredits(), asset.kind === 'logo' ? 'logo' : 'title-screen');
        applyCredits({ [asset.slot]: saved.url });
        result.textContent = `✓ Saved ${saved.relPath} (${Math.round(saved.bytes / 1024)} kB) and set as Game Sprite ${asset.slot === 'sprite1' ? 1 : 2}${state.track ? ' for this song' : ''}.`;
        result.style.color = 'var(--green)';
        btn.textContent = '✓ Downloaded';
      } catch (err) {
        result.textContent = `✗ ${String(err.message || err).replace(/^Error invoking remote method '[^']+': (Error: )?/, '')}`;
        result.style.color = 'var(--red)';
        btn.disabled = false;
      }
    };
    row.append(info, btn);
    ui.assets.appendChild(row);
  }
}

function applyImport() {
  let result;
  try {
    result = sanitizeLayout(extractJson(ui.text.value));
  } catch (err) {
    showReport([`✗ ${err.message}`], false);
    return;
  }

  const changes = describeChanges(result.layout.layers, state.layers, result.layout.settings);
  undoSnapshot = {
    layout: serializeLayout('undo'),
    metadata: { ...state.metadata }
  };
  applyLayout(result.layout);
  if (result.credits) applyCredits(result.credits);

  const summary = [`✓ Applied ${result.layout.layers.length} layers${result.credits ? ' and the song credits' : ''}${result.layout.settings.export ? ' and export settings' : ''}.`, ...result.info];
  if (changes.length) summary.push(`Changes (${changes.length}):`, ...changes);
  else summary.push('✓ The layers are the same as before.');
  if (result.report.length === 0) summary.push('✓ Every value was valid.');
  else summary.push(`${result.report.length} value(s) fixed or ignored:`, ...result.report);
  showReport(summary, true);
  renderAssets(result.assets);
  ui.undo.classList.remove('hidden');
  setStatus(`Imported Claude's layout (${result.layout.layers.length} layers, ${result.report.length} fixes). Save it in Layouts to keep it.`);
}

function undoImport() {
  if (!undoSnapshot) return;
  applyLayout(undoSnapshot.layout);
  applyCredits(undoSnapshot.metadata);
  undoSnapshot = null;
  ui.undo.classList.add('hidden');
  showReport(['✓ Restored the layout from before the import.'], true);
  setStatus('Import undone');
}

export function initClaudeBridge() {
  for (const [key, id] of Object.entries({
    modal: 'claudeImportModal', text: 'claudeImportText', report: 'claudeImportReport', assets: 'claudeImportAssets',
    apply: 'claudeImportApply', undo: 'claudeImportUndo', close: 'claudeImportClose',
    file: 'claudeImportFile', fileBtn: 'claudeImportFileBtn'
  })) {
    ui[key] = document.getElementById(id);
  }
  initPromptDialog();
  ui.text.addEventListener('input', previewImport);
  wireImportFile();
  document.getElementById('btnImportFromClaude').addEventListener('click', openImport);
  ui.apply.addEventListener('click', applyImport);
  ui.undo.addEventListener('click', undoImport);
  ui.close.addEventListener('click', closeImport);
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && !ui.modal.classList.contains('hidden')) closeImport();
  });
}
