// Generates the app icon as pixel art: build/icon.png (256 px) and build/icon.ico (16–256 px).
// Run with:  node build/make-icon.js
//
// The design is drawn on a 32×32 grid and scaled with hard pixels, so every size stays crisp.

const fs = require('fs');
const path = require('path');
const zlib = require('zlib');

const N = 32;
const px = new Uint8Array(N * N * 4); // RGBA

const hex = (h) => [parseInt(h.slice(1, 3), 16), parseInt(h.slice(3, 5), 16), parseInt(h.slice(5, 7), 16)];
function set(x, y, color) {
  if (x < 0 || y < 0 || x >= N || y >= N) return;
  const [r, g, b] = typeof color === 'string' ? hex(color) : color;
  const o = (y * N + x) * 4;
  px[o] = r; px[o + 1] = g; px[o + 2] = b; px[o + 3] = 255;
}

// --- Rounded badge with a cyan edge -----------------------------------------
const RADIUS = 6;
function inBadge(x, y) {
  const cx = Math.min(Math.max(x + 0.5, RADIUS), N - RADIUS);
  const cy = Math.min(Math.max(y + 0.5, RADIUS), N - RADIUS);
  return (x + 0.5 - cx) ** 2 + (y + 0.5 - cy) ** 2 <= RADIUS * RADIUS;
}
for (let y = 0; y < N; y++) {
  for (let x = 0; x < N; x++) {
    if (!inBadge(x, y)) continue;
    const edge = !inBadge(x - 1, y) || !inBadge(x + 1, y) || !inBadge(x, y - 1) || !inBadge(x, y + 1);
    // dark navy, slightly lighter towards the top (like the app's sky)
    const k = y / N;
    const base = [Math.round(22 - 8 * k), Math.round(30 - 12 * k), Math.round(58 - 22 * k)];
    set(x, y, edge ? '#38f2ff' : base);
  }
}

// --- LED spectrum analyzer --------------------------------------------------
const BAR_X = [4, 8, 12, 16, 20, 24];
const BAR_SEGMENTS = [4, 6, 5, 7, 3, 2];
const SEG_COLORS = ['#3dff9e', '#3dff9e', '#ffd23d', '#ffd23d', '#ff8a3d', '#ff8a3d', '#ff3d5a'];
const BOTTOM = 27;
BAR_X.forEach((x0, i) => {
  for (let k = 0; k < BAR_SEGMENTS[i]; k++) {
    for (let x = x0; x < x0 + 3; x++) {
      set(x, BOTTOM - 3 * k - 1, SEG_COLORS[k]);
      set(x, BOTTOM - 3 * k, SEG_COLORS[k]);
    }
  }
  // white peak cap one segment above the bar
  const capY = BOTTOM - 3 * BAR_SEGMENTS[i] - 1;
  for (let x = x0; x < x0 + 3; x++) set(x, capY, '#ffffff');
});

// --- Amiga Boing Ball (top right) --------------------------------------------
const BX = 24.5;
const BY = 7.5;
const BR = 5.2;
for (let y = 1; y < 14; y++) {
  for (let x = 18; x < 31; x++) {
    const dx = x + 0.5 - BX;
    const dy = y + 0.5 - BY;
    if (dx * dx + dy * dy > BR * BR) continue;
    // checker pattern bent around the sphere
    const u = Math.floor((Math.asin(Math.max(-1, Math.min(1, dx / BR))) / Math.PI + 0.5) * 6);
    const v = Math.floor((Math.asin(Math.max(-1, Math.min(1, dy / BR))) / Math.PI + 0.5) * 6);
    const red = (u + v) % 2 === 0;
    const shade = dx + dy > 3.2; // lower-right shadow
    set(x, y, red ? (shade ? '#8a0f28' : '#ff2b4a') : (shade ? '#b8c3dc' : '#f4f7ff'));
  }
}

// --- Encoders ----------------------------------------------------------------
const crcTable = Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});
const crc32 = (buf) => {
  let c = 0xffffffff;
  for (const b of buf) c = crcTable[(c ^ b) & 255] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
};
function chunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length);
  const td = Buffer.concat([Buffer.from(type), data]);
  const c = Buffer.alloc(4);
  c.writeUInt32BE(crc32(td));
  return Buffer.concat([len, td, c]);
}
function png(size, pixels) {
  const raw = Buffer.alloc((size * 4 + 1) * size);
  for (let y = 0; y < size; y++) Buffer.from(pixels.buffer, y * size * 4, size * 4).copy(raw, y * (size * 4 + 1) + 1);
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0);
  ihdr.writeUInt32BE(size, 4);
  ihdr[8] = 8;
  ihdr[9] = 6;
  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    chunk('IHDR', ihdr), chunk('IDAT', zlib.deflateSync(raw, { level: 9 })), chunk('IEND', Buffer.alloc(0))
  ]);
}

/** Nearest-neighbour upscale (hard pixels). */
function upscale(size) {
  const out = new Uint8Array(size * size * 4);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const s = (Math.floor((y * N) / size) * N + Math.floor((x * N) / size)) * 4;
      out.set(px.subarray(s, s + 4), (y * size + x) * 4);
    }
  }
  return out;
}

/** 2×2 box downscale for 16 px (premultiplied so the transparent corners stay clean). */
function half() {
  const S = N / 2;
  const out = new Uint8Array(S * S * 4);
  for (let y = 0; y < S; y++) {
    for (let x = 0; x < S; x++) {
      let r = 0, g = 0, b = 0, a = 0;
      for (const [ox, oy] of [[0, 0], [1, 0], [0, 1], [1, 1]]) {
        const o = ((y * 2 + oy) * N + (x * 2 + ox)) * 4;
        const al = px[o + 3] / 255;
        r += px[o] * al; g += px[o + 1] * al; b += px[o + 2] * al; a += al;
      }
      const o = (y * S + x) * 4;
      out[o] = a ? Math.round(r / a) : 0;
      out[o + 1] = a ? Math.round(g / a) : 0;
      out[o + 2] = a ? Math.round(b / a) : 0;
      out[o + 3] = Math.round((a / 4) * 255);
    }
  }
  return out;
}

// ICO with PNG-compressed images (supported by Windows Vista and later)
const sizes = [16, 24, 32, 48, 64, 128, 256];
const images = sizes.map((s) => png(s, s === 16 ? half() : s === 24 ? upscale(24) : upscale(s)));
const header = Buffer.alloc(6);
header.writeUInt16LE(0, 0);
header.writeUInt16LE(1, 2);
header.writeUInt16LE(sizes.length, 4);
const dir = Buffer.alloc(16 * sizes.length);
let offset = 6 + dir.length;
sizes.forEach((s, i) => {
  const e = i * 16;
  dir[e] = s === 256 ? 0 : s;
  dir[e + 1] = s === 256 ? 0 : s;
  dir.writeUInt16LE(1, e + 4); // colour planes
  dir.writeUInt16LE(32, e + 6); // bits per pixel
  dir.writeUInt32LE(images[i].length, e + 8);
  dir.writeUInt32LE(offset, e + 12);
  offset += images[i].length;
});

const outDir = __dirname;
fs.writeFileSync(path.join(outDir, 'icon.ico'), Buffer.concat([header, dir, ...images]));
fs.writeFileSync(path.join(outDir, 'icon.png'), png(256, upscale(256)));
console.log(`icon.ico (${sizes.join(', ')} px) and icon.png (256 px) written to ${outDir}`);
