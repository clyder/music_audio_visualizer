// Built-in pixel-art sprites and image caches.

export const PIXEL_SPRITE_DEFS = {
  boing: {
    label: 'Amiga Boing Ball',
    palette: { R: '#ff2b4a', W: '#f4f7ff', S: '#8a0f28', G: '#b8c3dc' },
    grid: [
      '.....RRRRRR.....',
      '...RRRWWWWWRR...',
      '..RRWWWRRRRWWWR.',
      '.RWWWWWRRRRWWWW.',
      '.RRRRWWWRRRRWWW.',
      'RRRRRWWWRRRRWWWW',
      'WWWWWRRRRWWWWRRR',
      'WWWWWRRRRWWWWRRR',
      'RRRRRWWWRRRRWWWW',
      'SSSSSWWWRRRRGGGG',
      '.SSSSWWWRRRRGGG.',
      '.SWWWWWSSSSGGGG.',
      '..SSWWWSSSSGGG..',
      '...SSSWWWWWGG...',
      '.....SSSSSS.....',
      '................'
    ]
  },
  c64: {
    label: 'C64 Breadbin',
    palette: {
      B: '#c8bea8', D: '#8c816d', K: '#3a312b',
      R: '#e04848', O: '#f08a24', Y: '#f2d849', G: '#49c96b', C: '#4aa8ff'
    },
    grid: [
      '................',
      '..BBBBBBBBBBBB..',
      '.BBBBBBBBBBBBBB.',
      '.BDDDDDDDDDDDDB.',
      '.BDKKKKKKKKKKDB.',
      '.BDKKKKKKKKKKDB.',
      '.BDKKKKKKKKKKDB.',
      '.BDRGGGGCCCCBDB.',
      '.BBBBBBBBBBBBBB.',
      '.BBBBBBBBBBBBBB.',
      '.BDKKKKKKKKKKDB.',
      '.BDKKKKKKKKKKDB.',
      '.BDKKKDDDDKKKDB.',
      '.BDDDDDDDDDDDDB.',
      '..DDDDDDDDDDDD..',
      '................'
    ]
  },
  floppy: {
    label: '3.5" Floppy Disk',
    palette: { B: '#2748b8', D: '#162768', M: '#cfd8eb', L: '#f4f7ff', R: '#ff5268' },
    grid: [
      '..BBBBBBBBBBB...',
      '.BBMMMMMMMMMBB..',
      '.BBMMDDDDMMMBBB.',
      '.BBMMDDDDMMMBBB.',
      '.BBMMMMMMMMMBBB.',
      '.BBBBBBBBBBBBBB.',
      '.BBBBBBBBBBBBBB.',
      '.BBLLLLLLLLLLBB.',
      '.BBLRRRRRRRRLBB.',
      '.BBLLLLLLLLLLBB.',
      '.BBLDDDDDDDDLBB.',
      '.BBLLLLLLLLLLBB.',
      '.BBLLLLLLLLLLBB.',
      '.BDDDDDDDDDDDDB.',
      '..DDDDDDDDDDDD..',
      '................'
    ]
  },
  sidchip: {
    label: 'MOS 6581 SID',
    palette: { C: '#202636', T: '#36415c', P: '#ffd166', W: '#68f2ff' },
    grid: [
      '..P.P.P.P.P.P...',
      '..P.P.P.P.P.P...',
      '.CCCCCCCCCCCCCC.',
      '.CTTTTTTTTTTTTC.',
      '.CTWWWTWWWTWWTC.',
      '.CTWCTCWTWCTWTC.',
      '.CTWWWTWWWTWWTC.',
      '.CCCCCCCCCCCCCC.',
      '.CTTTTTTTTTTTTC.',
      '.CTWWWTWWWTWWTC.',
      '.CTTTTTTTTTTTTC.',
      '.CCCCCCCCCCCCCC.',
      '..P.P.P.P.P.P...',
      '..P.P.P.P.P.P...',
      '................',
      '................'
    ]
  },
  joystick: {
    label: 'Arcade Joystick',
    palette: { R: '#ff304f', H: '#ff7a8d', K: '#1e222e', G: '#4a526a', B: '#0f121a' },
    grid: [
      '......RRRR......',
      '.....RHHHRR.....',
      '.....RRRRRR.....',
      '......RRRR......',
      '.......GG.......',
      '.......GG.......',
      '.......GG.......',
      '..KKKKKKKKKKKK..',
      '.KGGGGGGGGGGGGK.',
      '.KGKKKRRRRKKKKK.',
      '.KGKKKRRRRKKKKK.',
      '.KKKKKKKKKKKKKK.',
      '.KBBBBBBBBBBBBK.',
      '..BBBBBBBBBBBB..',
      '................',
      '................'
    ]
  },
  invader: {
    label: 'Pixel Invader',
    palette: { C: '#38f2ff', B: '#148ea8', W: '#ffffff' },
    grid: [
      '....C......C....',
      '.....C....C.....',
      '....CCCCCCCC....',
      '...CCWWCCWWCC...',
      '..CCCCCCCCCCCC..',
      '..C.CCCCCCCC.C..',
      '..C.C......C.C..',
      '.....CC..CC.....',
      '....BB....BB....',
      '...BB......BB...',
      '................',
      '................',
      '................',
      '................',
      '................',
      '................'
    ]
  }
};

const pixelSpriteCache = new Map();
const customImageCache = new Map();

export function getPixelSpriteCanvas(key) {
  if (pixelSpriteCache.has(key)) return pixelSpriteCache.get(key);
  const def = PIXEL_SPRITE_DEFS[key] || PIXEL_SPRITE_DEFS.boing;
  const h = def.grid.length;
  const w = def.grid[0].length;
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  const g = c.getContext('2d');
  for (let y = 0; y < h; y++) {
    const row = def.grid[y];
    for (let x = 0; x < w; x++) {
      const ch = row[x];
      if (ch !== '.' && def.palette[ch]) {
        g.fillStyle = def.palette[ch];
        g.fillRect(x, y, 1, 1);
      }
    }
  }
  pixelSpriteCache.set(key, c);
  return c;
}


// ---------------------------------------------------------------------------
// Custom image sprites, including animated GIF / WebP / APNG
// ---------------------------------------------------------------------------
const ANIMATED_TYPES = { gif: 'image/gif', webp: 'image/webp', png: 'image/png', apng: 'image/apng' };

/**
 * Decode every frame of an animated image with the WebCodecs ImageDecoder, so the exporter can
 * pick the exact frame for any time t. Returns null for still images.
 */
async function decodeAnimation(url) {
  if (typeof ImageDecoder === 'undefined') return null;
  const ext = decodeURIComponent(url).split('?')[0].split('.').pop().toLowerCase();
  const type = ANIMATED_TYPES[ext];
  if (!type || !(await ImageDecoder.isTypeSupported(type))) return null;

  const data = await (await fetch(url)).arrayBuffer();
  const decoder = new ImageDecoder({ data, type });
  await decoder.tracks.ready;
  const track = decoder.tracks.selectedTrack;
  if (!track || !track.animated || track.frameCount < 2) {
    decoder.close();
    return null;
  }
  const frames = [];
  let start = 0;
  for (let i = 0; i < track.frameCount; i++) {
    const { image } = await decoder.decode({ frameIndex: i });
    // GIFs often store 0 or 10 ms delays; browsers treat those as 100 ms
    let dur = (image.duration || 0) / 1e6;
    if (dur <= 0.011) dur = 0.1;
    frames.push({ bitmap: await createImageBitmap(image), start, dur });
    start += dur;
    image.close();
  }
  decoder.close();
  return { frames, total: start };
}

export function getCustomImage(url) {
  if (!url) return null;
  if (customImageCache.has(url)) return customImageCache.get(url);

  const entry = { img: new Image(), loaded: false, error: false, anim: null, ready: null };
  entry.img.crossOrigin = 'anonymous';
  const stillLoaded = new Promise((resolve) => {
    entry.img.onload = () => { entry.loaded = true; resolve(); };
    entry.img.onerror = () => { entry.error = true; resolve(); };
  });
  entry.img.src = url;
  entry.ready = Promise.all([
    stillLoaded,
    decodeAnimation(url).then((anim) => { entry.anim = anim; }).catch(() => {})
  ]);
  customImageCache.set(url, entry);
  return entry;
}

/**
 * The image (or sub-rectangle of a sprite sheet) to draw for a layer at animation time `clock`.
 * Returns { source, sx, sy, sw, sh } or null if nothing is loaded yet.
 */
export function spriteFrame(entry, layer, clock) {
  if (!entry || !entry.loaded) return null;

  // Animated GIF / WebP / APNG
  if (entry.anim) {
    const { frames, total } = entry.anim;
    const tt = ((clock % total) + total) % total;
    let lo = 0;
    let hi = frames.length - 1;
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;
      if (frames[mid].start <= tt) lo = mid; else hi = mid - 1;
    }
    const bmp = frames[lo].bitmap;
    return { source: bmp, sx: 0, sy: 0, sw: bmp.width, sh: bmp.height };
  }

  // Sprite sheet: a grid of equally sized frames, read left-to-right, top-to-bottom
  const img = entry.img;
  const cols = Math.max(1, Math.round(Number(layer.sheetCols) || 1));
  const rows = Math.max(1, Math.round(Number(layer.sheetRows) || 1));
  const count = Math.min(cols * rows, Math.max(1, Math.round(Number(layer.sheetFrames) || cols * rows)));
  const fw = img.naturalWidth / cols;
  const fh = img.naturalHeight / rows;
  if (count <= 1) return { source: img, sx: 0, sy: 0, sw: fw, sh: fh };
  const fps = Math.max(0.1, Number(layer.sheetFps) || 10);
  const index = ((Math.floor(clock * fps) % count) + count) % count;
  return { source: img, sx: (index % cols) * fw, sy: Math.floor(index / cols) * fh, sw: fw, sh: fh };
}

/** Resolves once every given image URL has finished loading and decoding (or failed). */
export function waitForImages(urls, timeoutMs = 15000) {
  const pending = urls.filter(Boolean).map((url) => getCustomImage(url).ready);
  const timeout = new Promise((resolve) => setTimeout(resolve, timeoutMs));
  return Promise.race([Promise.all(pending), timeout]);
}

// ---------------------------------------------------------------------------
// Custom sprites stored inside a layout (e.g. drawn by Claude)
// ---------------------------------------------------------------------------
export const PIXEL_ART_LIMITS = { maxWidth: 320, maxHeight: 180, maxFrames: 16 };

const pixelArtCache = new Map();
/** Same cache by object, so drawing does not turn the whole art into text for every frame. */
const pixelArtByObject = new WeakMap();

/**
 * Pixel art as text: { palette: { "R": "#ff2b4a", … }, frames: [ ["..RR..", …], … ], fps }.
 * Each character is one pixel; "." or " " (or any character missing from the palette) is
 * transparent. All frames are padded to the same size. Returns { frames: canvas[], fps }.
 */
export function pixelArtFrames(art) {
  if (!art || !Array.isArray(art.frames) || art.frames.length === 0) return null;
  let entry = pixelArtByObject.get(art);
  if (!entry) {
    entry = buildPixelArt(art);
    if (entry) pixelArtByObject.set(art, entry);
  }
  return entry;
}

function buildPixelArt(art) {
  const key = JSON.stringify(art);
  if (pixelArtCache.has(key)) return pixelArtCache.get(key);

  const frames = art.frames.slice(0, PIXEL_ART_LIMITS.maxFrames).filter(Array.isArray);
  if (frames.length === 0) return null;
  const h = Math.min(PIXEL_ART_LIMITS.maxHeight, Math.max(...frames.map((rows) => rows.length)));
  const w = Math.min(PIXEL_ART_LIMITS.maxWidth, Math.max(...frames.flatMap((rows) => rows.map((r) => String(r).length))));
  const palette = art.palette || {};
  const canvases = frames.map((rows) => {
    const c = document.createElement('canvas');
    c.width = Math.max(1, w);
    c.height = Math.max(1, h);
    const g = c.getContext('2d');
    for (let y = 0; y < Math.min(h, rows.length); y++) {
      const row = String(rows[y]);
      for (let x = 0; x < Math.min(w, row.length); x++) {
        const color = palette[row[x]];
        if (row[x] === '.' || row[x] === ' ' || !color) continue;
        g.fillStyle = color;
        g.fillRect(x, y, 1, 1);
      }
    }
    return c;
  });
  const entry = { frames: canvases, fps: Math.min(30, Math.max(0.5, Number(art.fps) || 6)), width: w, height: h };
  if (pixelArtCache.size > 64) pixelArtCache.clear();
  pixelArtCache.set(key, entry);
  return entry;
}

export const SVG_MAX_CHARS = 40000;

/**
 * Make an SVG string safe and drawable as an image: keep only the <svg> element, remove
 * scripts, event handlers and external references, and add the xmlns and width/height that
 * browsers need to draw an SVG from a data: URL. Returns { svg, notes } or { error }.
 */
export function normalizeSvg(input) {
  const notes = [];
  let svg = String(input || '');
  const start = svg.search(/<svg[\s>]/i);
  const end = svg.toLowerCase().lastIndexOf('</svg>');
  if (start < 0 || end < start) return { error: 'not an <svg> … </svg> document' };
  svg = svg.slice(start, end + 6);
  if (svg.length > SVG_MAX_CHARS) return { error: `too large (${svg.length} characters, max ${SVG_MAX_CHARS})` };

  const before = svg;
  svg = svg
    .replace(/<script[\s\S]*?<\/script>/gi, '')
    .replace(/<foreignObject[\s\S]*?<\/foreignObject>/gi, '')
    .replace(/\son[a-z]+\s*=\s*("[^"]*"|'[^']*')/gi, '')
    .replace(/\s(?:xlink:)?href\s*=\s*("|')(?!#)[^"']*\1/gi, '');
  if (svg !== before) notes.push('removed scripts / links');

  const open = /^<svg\b[^>]*>/i.exec(svg)[0];
  let tag = open;
  if (!/\sxmlns\s*=/.test(tag)) tag = tag.replace(/^<svg/i, '<svg xmlns="http://www.w3.org/2000/svg"');
  const hasW = /\swidth\s*=/.test(tag);
  const hasH = /\sheight\s*=/.test(tag);
  if (!hasW || !hasH) {
    const vb = /viewBox\s*=\s*("|')\s*[-\d.]+[\s,]+[-\d.]+[\s,]+([\d.]+)[\s,]+([\d.]+)/i.exec(tag);
    let w = 512;
    let h = 512;
    if (vb) {
      const vw = Number(vb[2]);
      const vh = Number(vb[3]);
      if (vw > 0 && vh > 0) {
        const k = 512 / Math.max(vw, vh);
        w = Math.round(vw * k);
        h = Math.round(vh * k);
      }
    }
    tag = tag.replace(/\s(width|height)\s*=\s*("[^"]*"|'[^']*')/gi, '').replace(/^<svg/i, `<svg width="${w}" height="${h}"`);
  }
  if (tag !== open) svg = tag + svg.slice(open.length);
  return { svg, notes };
}

const svgUrlCache = new Map();

/** An SVG document string as a data: URL usable as an image (cached). */
export function svgDataUrl(input) {
  let url = svgUrlCache.get(input);
  if (!url) {
    const { svg, error } = normalizeSvg(input);
    url = error ? '' : `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
    if (svgUrlCache.size > 256) svgUrlCache.clear();
    svgUrlCache.set(input, url);
  }
  return url;
}
