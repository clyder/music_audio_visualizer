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
