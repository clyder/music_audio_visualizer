const { app, BrowserWindow, ipcMain, protocol, shell, dialog, powerSaveBlocker } = require('electron');
const path = require('path');
const fs = require('fs');
const { Readable } = require('stream');

/**
 * Where tracks, sprites, layouts and exports live:
 *  - development (npm start): ./media in the project folder
 *  - portable .exe: a "media" folder next to the .exe (electron-builder sets
 *    PORTABLE_EXECUTABLE_DIR, because the app itself runs from a temp folder)
 *  - other packaged builds: next to the executable
 */
function resolveMediaDir() {
  if (!app.isPackaged) {
    // Development: ./media in the project, or the media folder one level up when the code
    // lives in a sub-folder next to the portable .exe (e.g. <app>/_src + <app>/media)
    const local = path.join(__dirname, 'media');
    const parent = path.join(__dirname, '..', 'media');
    if (!fs.existsSync(local) && fs.existsSync(parent)) return parent;
    return local;
  }
  const base = process.env.PORTABLE_EXECUTABLE_DIR || path.dirname(process.execPath);
  return path.join(base, 'media');
}

const MEDIA_DIR = resolveMediaDir();
const TRACKS_DIR = path.join(MEDIA_DIR, 'tracks');
const SPRITES_DIR = path.join(MEDIA_DIR, 'sprites');
const EXPORTS_DIR = path.join(MEDIA_DIR, 'exports');
const VIDEOS_DIR = path.join(MEDIA_DIR, 'videos');
const LAYOUTS_DIR = path.join(MEDIA_DIR, 'layouts');
const TRACK_INFO_FILE = path.join(MEDIA_DIR, 'track-info.json');
const QUEUE_FILE = path.join(MEDIA_DIR, 'render-queue.json');

const AUDIO_EXTENSIONS = new Set(['.mp3', '.wav', '.ogg', '.flac', '.m4a', '.aac', '.opus']);
const IMAGE_EXTENSIONS = new Set(['.png', '.jpg', '.jpeg', '.gif', '.webp', '.svg', '.bmp']);
const VIDEO_EXTENSIONS = new Set(['.webm', '.mp4', '.mkv', '.mov']);
/** Gameplay clips the Video layer can play (formats Chromium decodes) */
const CLIP_EXTENSIONS = new Set(['.mp4', '.webm', '.mkv', '.mov', '.m4v']);

// Must be called before app.whenReady() so media:// supports fetch, Range streaming, and CORS-safe canvas/audio
protocol.registerSchemesAsPrivileged([
  {
    scheme: 'media',
    privileges: {
      standard: true,
      secure: true,
      supportFetchAPI: true,
      corsEnabled: true,
      stream: true
    }
  }
]);

function ensureMediaDirectories() {
  for (const dir of [MEDIA_DIR, TRACKS_DIR, SPRITES_DIR, EXPORTS_DIR, LAYOUTS_DIR, VIDEOS_DIR]) {
    fs.mkdirSync(dir, { recursive: true });
  }
}

function toMediaUrl(relPath) {
  return `media://local/${relPath.split('/').map(encodeURIComponent).join('/')}`;
}

/** Recursively list files under `rootDir` whose extension is in `extensions`. */
function scanTree(rootDir, extensions, category) {
  const items = [];
  const walk = (dir) => {
    let entries;
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      if (entry.name.startsWith('.')) continue;
      const fullPath = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        walk(fullPath);
        continue;
      }
      if (!entry.isFile()) continue;
      const ext = path.extname(entry.name).toLowerCase();
      if (!extensions.has(ext)) continue;
      let stats;
      try {
        stats = fs.statSync(fullPath);
      } catch {
        continue;
      }
      const relPath = path.relative(MEDIA_DIR, fullPath).split(path.sep).join('/');
      const folder = path.relative(rootDir, dir).split(path.sep).join('/');
      items.push({
        name: entry.name,
        category,
        folder,
        ext,
        size: stats.size,
        mtimeMs: stats.mtimeMs,
        relPath,
        path: fullPath,
        url: toMediaUrl(relPath)
      });
    }
  };
  walk(rootDir);
  items.sort((a, b) => a.folder.localeCompare(b.folder) || a.name.localeCompare(b.name));
  return items;
}

function listAllMedia() {
  ensureMediaDirectories();
  return {
    mediaDir: MEDIA_DIR,
    tracks: scanTree(TRACKS_DIR, AUDIO_EXTENSIONS, 'tracks'),
    sprites: scanTree(SPRITES_DIR, IMAGE_EXTENSIONS, 'sprites'),
    videos: scanTree(VIDEOS_DIR, CLIP_EXTENSIONS, 'videos'),
    exports: scanTree(EXPORTS_DIR, VIDEO_EXTENSIONS, 'exports').sort((a, b) => b.mtimeMs - a.mtimeMs)
  };
}

function sanitizeFilename(filename, fallback) {
  const base = path.basename(String(filename || ''));
  const cleaned = base.replace(/[<>:"/\\|?*\x00-\x1f]/g, '_').trim();
  return cleaned || fallback;
}

/** Returns a path in `dir` for `filename` that does not exist yet (adds -2, -3, ...). */
function uniquePath(dir, filename) {
  const ext = path.extname(filename);
  const stem = path.basename(filename, ext);
  let candidate = path.join(dir, filename);
  for (let i = 2; fs.existsSync(candidate); i++) {
    candidate = path.join(dir, `${stem}-${i}${ext}`);
  }
  return candidate;
}

function toBuffer(data) {
  if (Buffer.isBuffer(data)) return data;
  if (ArrayBuffer.isView(data)) return Buffer.from(data.buffer, data.byteOffset, data.byteLength);
  if (data instanceof ArrayBuffer) return Buffer.from(data);
  throw new Error('Invalid binary payload');
}

const CONTENT_TYPES = {
  '.mp3': 'audio/mpeg', '.wav': 'audio/wav', '.ogg': 'audio/ogg', '.flac': 'audio/flac',
  '.m4a': 'audio/mp4', '.aac': 'audio/aac', '.opus': 'audio/ogg',
  '.mp4': 'video/mp4', '.m4v': 'video/mp4', '.webm': 'video/webm', '.mkv': 'video/x-matroska', '.mov': 'video/quicktime',
  '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.gif': 'image/gif',
  '.webp': 'image/webp', '.svg': 'image/svg+xml', '.bmp': 'image/bmp', '.json': 'application/json'
};

/**
 * Serve a file with HTTP range support (206 Partial Content), so audio/video can seek and
 * the exporter can read clips at any position without loading whole files.
 */
function serveFile(filePath, request) {
  const size = fs.statSync(filePath).size;
  const headers = new Headers({
    'Content-Type': CONTENT_TYPES[path.extname(filePath).toLowerCase()] || 'application/octet-stream',
    'Accept-Ranges': 'bytes',
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Expose-Headers': 'Content-Range, Content-Length, Accept-Ranges',
    'Cross-Origin-Resource-Policy': 'cross-origin'
  });

  const range = /^bytes=(\d*)-(\d*)$/.exec(request.headers.get('range') || '');
  let startByte = 0;
  let endByte = size - 1;
  let status = 200;
  if (range && (range[1] !== '' || range[2] !== '')) {
    if (range[1] === '') {
      // "bytes=-N": the last N bytes
      startByte = Math.max(0, size - Number(range[2]));
    } else {
      startByte = Number(range[1]);
      if (range[2] !== '') endByte = Math.min(size - 1, Number(range[2]));
    }
    if (startByte >= size || startByte > endByte) {
      headers.set('Content-Range', `bytes */${size}`);
      return new Response(null, { status: 416, headers });
    }
    status = 206;
    headers.set('Content-Range', `bytes ${startByte}-${endByte}/${size}`);
  }
  headers.set('Content-Length', String(endByte - startByte + 1));
  if (request.method === 'HEAD' || size === 0) return new Response(null, { status, headers });
  const stream = Readable.toWeb(fs.createReadStream(filePath, { start: startByte, end: endByte }));
  return new Response(stream, { status, headers });
}

function registerMediaProtocol() {
  protocol.handle('media', async (request) => {
    try {
      const reqUrl = new URL(request.url);
      // media://ext/<id>/<name> serves a file the user explicitly picked outside ./media
      if (reqUrl.hostname === 'ext') {
        const id = reqUrl.pathname.replace(/^\/+/, '').split('/')[0];
        const extPath = externalFiles.get(id);
        if (!extPath || !fs.existsSync(extPath)) return new Response('Not found', { status: 404 });
        return serveFile(extPath, request);
      }
      if (reqUrl.hostname !== 'local') {
        return new Response('Invalid media host', { status: 400 });
      }
      const decodedSegments = reqUrl.pathname
        .replace(/^\/+/, '')
        .split('/')
        .filter(Boolean)
        .map((s) => decodeURIComponent(s));

      const targetPath = path.resolve(MEDIA_DIR, ...decodedSegments);
      const mediaRootWithSep = MEDIA_DIR.endsWith(path.sep) ? MEDIA_DIR : MEDIA_DIR + path.sep;
      if (targetPath !== MEDIA_DIR && !targetPath.startsWith(mediaRootWithSep)) {
        return new Response('Forbidden', { status: 403 });
      }
      if (!fs.existsSync(targetPath) || !fs.statSync(targetPath).isFile()) {
        return new Response('Not found', { status: 404 });
      }
      return serveFile(targetPath, request);
    } catch (err) {
      return new Response(`Media error: ${err.message}`, { status: 500 });
    }
  });
}

// ---------------------------------------------------------------------------
// Media folder watcher
// ---------------------------------------------------------------------------
let watcher = null;
let watchDebounceTimer = null;
let lastMediaSignature = '';
const activeExportPaths = new Set();

function mediaSignature(payload) {
  return JSON.stringify([payload.tracks, payload.sprites, payload.videos, payload.exports]
    .map((list) => list.map((f) => `${f.relPath}|${f.size}|${f.mtimeMs}`)));
}

function notifyMediaChanged({ force = false } = {}) {
  const payload = listAllMedia();
  // Windows reports reads (access-time updates) as changes; only notify on real differences
  const signature = mediaSignature(payload);
  if (!force && signature === lastMediaSignature) return;
  lastMediaSignature = signature;
  for (const win of BrowserWindow.getAllWindows()) {
    if (!win.isDestroyed()) {
      win.webContents.send('media:changed', payload);
    }
  }
}

function setupMediaWatcher() {
  try {
    watcher = fs.watch(MEDIA_DIR, { persistent: false, recursive: true }, (_eventType, filename) => {
      const rel = String(filename || '').split(path.sep).join('/');
      // Our own bookkeeping files and in-progress exports should not trigger rescans
      if (rel.startsWith('layouts') || rel === 'track-info.json' || rel.startsWith('render-queue.json')) return;
      if (activeExportPaths.has(path.join(MEDIA_DIR, rel))) return;
      if (watchDebounceTimer) clearTimeout(watchDebounceTimer);
      watchDebounceTimer = setTimeout(() => {
        ensureMediaDirectories();
        notifyMediaChanged();
      }, 250);
    });
    watcher.on('error', () => {});
  } catch {
    // ignore watcher setup failures on unsupported filesystems
  }
}

// ---------------------------------------------------------------------------
// Window
// ---------------------------------------------------------------------------
function createWindow() {
  const mainWindow = new BrowserWindow({
    width: 1480,
    height: 920,
    minWidth: 1100,
    minHeight: 720,
    show: false,
    backgroundColor: '#090b12',
    title: 'SID & Paula Studio',
    icon: path.join(__dirname, 'build', 'icon.ico'),
    autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      // Keep exporting at full speed even when the window is minimized / in the background
      backgroundThrottling: false
    }
  });

  mainWindow.once('ready-to-show', () => {
    mainWindow.show();
    mainWindow.focus();
  });

  mainWindow.webContents.on('did-fail-load', (_event, errorCode, errorDescription) => {
    console.error('Failed to load index.html:', errorCode, errorDescription);
  });

  mainWindow.webContents.on('console-message', (event) => {
    if (process.env.STUDIO_DEBUG) {
      console.log(`[renderer:${event.level}] ${event.message}`);
    }
  });

  mainWindow.loadFile(path.join(__dirname, 'index.html'));
}

// ---------------------------------------------------------------------------
// IPC: media listing & sprite import
// ---------------------------------------------------------------------------
ipcMain.handle('media:list', async () => {
  const payload = listAllMedia();
  lastMediaSignature = mediaSignature(payload);
  return payload;
});

// ---------------------------------------------------------------------------
// Download an image (e.g. a game logo link found by Claude) into media/sprites/<folder>/
// ---------------------------------------------------------------------------
const DOWNLOAD_TYPES = {
  'image/png': '.png', 'image/jpeg': '.jpg', 'image/gif': '.gif', 'image/webp': '.webp', 'image/svg+xml': '.svg'
};
const DOWNLOAD_MAX_BYTES = 10 * 1024 * 1024;

function isPublicHttpsUrl(raw) {
  let u;
  try {
    u = new URL(String(raw));
  } catch {
    return false;
  }
  if (u.protocol !== 'https:') return false;
  const host = u.hostname.toLowerCase();
  // No local or private-network addresses
  if (host === 'localhost' || host.endsWith('.local') || host.endsWith('.localhost')) return false;
  if (/^(127\.|10\.|192\.168\.|169\.254\.|172\.(1[6-9]|2\d|3[01])\.|0\.)/.test(host)) return false;
  if (host.includes(':') || host === '[::1]') return false;
  return true;
}

ipcMain.handle('media:downloadImage', async (_event, url, folder, baseName) => {
  ensureMediaDirectories();
  if (!isPublicHttpsUrl(url)) throw new Error('only https links to public websites are allowed');
  const response = await fetch(url, {
    redirect: 'follow',
    signal: AbortSignal.timeout(20000),
    headers: { 'User-Agent': 'SID-Paula-Studio/1.0 (desktop music visualizer)', Accept: 'image/*' }
  });
  if (!isPublicHttpsUrl(response.url || url)) throw new Error('the link redirected to a non-public address');
  if (!response.ok) throw new Error(`the server answered ${response.status}`);
  const type = String(response.headers.get('content-type') || '').split(';')[0].trim().toLowerCase();
  const ext = DOWNLOAD_TYPES[type];
  if (!ext) throw new Error(`the link is not an image (${type || 'unknown type'}) — it may point to a web page instead of the image file`);
  const declared = Number(response.headers.get('content-length') || 0);
  if (declared > DOWNLOAD_MAX_BYTES) throw new Error('the image is larger than 10 MB');

  // Read with a size cap (content-length can be missing or wrong)
  const chunks = [];
  let total = 0;
  for await (const chunk of response.body) {
    total += chunk.length;
    if (total > DOWNLOAD_MAX_BYTES) throw new Error('the image is larger than 10 MB');
    chunks.push(Buffer.from(chunk));
  }
  const dir = path.join(SPRITES_DIR, sanitizeFilename(folder, 'Downloads'));
  fs.mkdirSync(dir, { recursive: true });
  const target = uniquePath(dir, `${sanitizeFilename(baseName, 'logo')}${ext}`);
  await fs.promises.writeFile(target, Buffer.concat(chunks));
  const relPath = path.relative(MEDIA_DIR, target).split(path.sep).join('/');
  return { name: path.basename(target), relPath, url: toMediaUrl(relPath), bytes: total, type };
});

ipcMain.handle('media:importSprite', async (_event, filename, data) => {
  ensureMediaDirectories();
  const safeName = sanitizeFilename(filename, `sprite-${Date.now()}.png`);
  const buffer = toBuffer(data);
  // Re-use an identical file if it is already in the sprites folder
  const existing = path.join(SPRITES_DIR, safeName);
  if (fs.existsSync(existing) && fs.statSync(existing).size === buffer.length) {
    const relPath = `sprites/${safeName}`;
    return { name: safeName, relPath, url: toMediaUrl(relPath) };
  }
  const targetPath = uniquePath(SPRITES_DIR, safeName);
  await fs.promises.writeFile(targetPath, buffer);
  const relPath = `sprites/${path.basename(targetPath)}`;
  return { name: path.basename(targetPath), relPath, url: toMediaUrl(relPath) };
});

// Files picked via the open dialog that live outside ./media (id -> absolute path)
const externalFiles = new Map();
let nextExternalId = 1;

function isInsideMedia(fullPath) {
  const rel = path.relative(MEDIA_DIR, fullPath);
  return rel && !rel.startsWith('..') && !path.isAbsolute(rel);
}

ipcMain.handle('dialog:pickAudio', async (event) => {
  ensureMediaDirectories();
  const win = BrowserWindow.fromWebContents(event.sender);
  const result = await dialog.showOpenDialog(win, {
    title: 'Load audio track',
    defaultPath: TRACKS_DIR,
    properties: ['openFile'],
    filters: [{ name: 'Audio', extensions: [...AUDIO_EXTENSIONS].map((e) => e.slice(1)) }]
  });
  if (result.canceled || !result.filePaths[0]) return null;
  const fullPath = result.filePaths[0];
  const name = path.basename(fullPath);
  if (isInsideMedia(fullPath)) {
    const relPath = path.relative(MEDIA_DIR, fullPath).split(path.sep).join('/');
    return { name, key: relPath, url: toMediaUrl(relPath) };
  }
  const id = String(nextExternalId++);
  externalFiles.set(id, fullPath);
  return { name, key: fullPath, url: `media://ext/${id}/${encodeURIComponent(name)}` };
});

// Re-register an audio file outside ./media (e.g. from a saved render queue) and return its URL
ipcMain.handle('media:externalUrl', async (_event, fullPath) => {
  const resolved = path.resolve(String(fullPath || ''));
  if (!fs.existsSync(resolved) || !AUDIO_EXTENSIONS.has(path.extname(resolved).toLowerCase())) return null;
  for (const [id, p] of externalFiles) {
    if (p === resolved) return `media://ext/${id}/${encodeURIComponent(path.basename(resolved))}`;
  }
  const id = String(nextExternalId++);
  externalFiles.set(id, resolved);
  return `media://ext/${id}/${encodeURIComponent(path.basename(resolved))}`;
});

ipcMain.handle('dialog:pickSprite', async (event) => {
  ensureMediaDirectories();
  const win = BrowserWindow.fromWebContents(event.sender);
  const result = await dialog.showOpenDialog(win, {
    title: 'Add image sprite',
    defaultPath: SPRITES_DIR,
    properties: ['openFile'],
    filters: [{ name: 'Images', extensions: [...IMAGE_EXTENSIONS].map((e) => e.slice(1)) }]
  });
  if (result.canceled || !result.filePaths[0]) return null;
  const fullPath = result.filePaths[0];
  // Sprites are copied into ./media/sprites so saved layouts can always find them
  let targetPath = fullPath;
  if (!isInsideMedia(fullPath)) {
    targetPath = uniquePath(SPRITES_DIR, sanitizeFilename(path.basename(fullPath), 'sprite.png'));
    await fs.promises.copyFile(fullPath, targetPath);
  }
  const relPath = path.relative(MEDIA_DIR, targetPath).split(path.sep).join('/');
  return { name: path.basename(targetPath), relPath, url: toMediaUrl(relPath) };
});

// Keep the PC from sleeping while a (batch) export runs
let sleepBlockerId = null;
ipcMain.handle('power:keepAwake', async (_event, on) => {
  if (on && sleepBlockerId === null) {
    sleepBlockerId = powerSaveBlocker.start('prevent-app-suspension');
  } else if (!on && sleepBlockerId !== null) {
    powerSaveBlocker.stop(sleepBlockerId);
    sleepBlockerId = null;
  }
  return sleepBlockerId !== null;
});

ipcMain.handle('dialog:pickVideo', async (event) => {
  ensureMediaDirectories();
  const win = BrowserWindow.fromWebContents(event.sender);
  const result = await dialog.showOpenDialog(win, {
    title: 'Add gameplay video',
    defaultPath: VIDEOS_DIR,
    properties: ['openFile'],
    filters: [{ name: 'Video', extensions: [...CLIP_EXTENSIONS].map((e) => e.slice(1)) }]
  });
  if (result.canceled || !result.filePaths[0]) return null;
  const fullPath = result.filePaths[0];
  // Clips are copied into ./media/videos so layouts and the render queue can always find them
  let targetPath = fullPath;
  if (!isInsideMedia(fullPath)) {
    targetPath = uniquePath(VIDEOS_DIR, sanitizeFilename(path.basename(fullPath), 'clip.mp4'));
    await fs.promises.copyFile(fullPath, targetPath);
  }
  const relPath = path.relative(MEDIA_DIR, targetPath).split(path.sep).join('/');
  return { name: path.basename(targetPath), relPath, url: toMediaUrl(relPath) };
});

ipcMain.handle('shell:showItem', async (_event, fullPath) => {
  const resolved = path.resolve(String(fullPath || ''));
  if (!resolved.startsWith(MEDIA_DIR)) return false;
  shell.showItemInFolder(resolved);
  return true;
});

// Opens a web link (e.g. the original tune's CSDb page) in the default browser. http(s) only.
ipcMain.handle('shell:openLink', async (_event, url) => {
  let parsed;
  try { parsed = new URL(String(url || '').trim()); } catch { return false; }
  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return false;
  await shell.openExternal(parsed.href);
  return true;
});

// ---------------------------------------------------------------------------
// IPC: layouts (media/layouts/*.json)
// ---------------------------------------------------------------------------
function layoutPath(name) {
  const safe = sanitizeFilename(String(name || '').replace(/\.json$/i, ''), '');
  if (!safe) throw new Error('Invalid layout name');
  return path.join(LAYOUTS_DIR, `${safe}.json`);
}

ipcMain.handle('layouts:list', async () => {
  ensureMediaDirectories();
  return fs.readdirSync(LAYOUTS_DIR, { withFileTypes: true })
    .filter((e) => e.isFile() && e.name.toLowerCase().endsWith('.json') && !e.name.startsWith('.'))
    .map((e) => e.name.replace(/\.json$/i, ''))
    .sort((a, b) => a.localeCompare(b));
});

// Layout names plus the song each one was saved with (for the layout picker)
ipcMain.handle('layouts:summaries', async () => {
  ensureMediaDirectories();
  const names = fs.readdirSync(LAYOUTS_DIR, { withFileTypes: true })
    .filter((e) => e.isFile() && e.name.toLowerCase().endsWith('.json') && !e.name.startsWith('.'))
    .map((e) => e.name.replace(/\.json$/i, ''))
    .sort((a, b) => a.localeCompare(b));
  return names.map((name) => {
    try {
      const data = JSON.parse(fs.readFileSync(path.join(LAYOUTS_DIR, `${name}.json`), 'utf8'));
      const track = data?.media?.track;
      return { name, song: track?.name ? { name: String(track.name), path: String(track.path || '') } : null };
    } catch {
      return { name, song: null };
    }
  });
});

ipcMain.handle('layouts:read', async (_event, name) => {
  const file = name === '.autosave' ? path.join(LAYOUTS_DIR, '.autosave.json') : layoutPath(name);
  if (!fs.existsSync(file)) return null;
  return JSON.parse(await fs.promises.readFile(file, 'utf8'));
});

ipcMain.handle('layouts:write', async (_event, name, data) => {
  ensureMediaDirectories();
  const file = name === '.autosave' ? path.join(LAYOUTS_DIR, '.autosave.json') : layoutPath(name);
  await fs.promises.writeFile(file, JSON.stringify(data, null, 2), 'utf8');
  return true;
});

ipcMain.handle('layouts:delete', async (_event, name) => {
  const file = layoutPath(name);
  if (fs.existsSync(file)) await fs.promises.unlink(file);
  return true;
});

// ---------------------------------------------------------------------------
// IPC: per-track credits (media/track-info.json)
// ---------------------------------------------------------------------------
async function readTrackInfo() {
  try {
    return JSON.parse(await fs.promises.readFile(TRACK_INFO_FILE, 'utf8'));
  } catch {
    return {};
  }
}

ipcMain.handle('trackInfo:readAll', async () => readTrackInfo());

ipcMain.handle('trackInfo:write', async (_event, key, info) => {
  const all = await readTrackInfo();
  all[String(key)] = info;
  await fs.promises.writeFile(TRACK_INFO_FILE, JSON.stringify(all, null, 2), 'utf8');
  return true;
});

// ---------------------------------------------------------------------------
// IPC: render queue (media/render-queue.json)
// ---------------------------------------------------------------------------
// With every saved layout in it the queue is several MB, so saves can overlap: they run one at
// a time, and the file is only replaced once the new one is complete.
let queueWrites = Promise.resolve();

ipcMain.handle('queue:read', async () => {
  await queueWrites.catch(() => {});
  try {
    return JSON.parse(await fs.promises.readFile(QUEUE_FILE, 'utf8'));
  } catch {
    return [];
  }
});

ipcMain.handle('queue:write', async (_event, jobs) => {
  const write = async () => {
    ensureMediaDirectories();
    const temp = `${QUEUE_FILE}.tmp`;
    await fs.promises.writeFile(temp, JSON.stringify(jobs), 'utf8');
    await fs.promises.rename(temp, QUEUE_FILE);
  };
  queueWrites = queueWrites.catch(() => {}).then(write);
  await queueWrites;
  return true;
});

// ---------------------------------------------------------------------------
// IPC: streaming video export (renderer encodes, main writes chunks to disk)
// ---------------------------------------------------------------------------
const openExports = new Map();
let nextExportId = 1;

ipcMain.handle('export:begin', async (_event, filename) => {
  ensureMediaDirectories();
  const safeName = sanitizeFilename(filename, `sid-paula-export-${Date.now()}.mp4`);
  const targetPath = uniquePath(EXPORTS_DIR, safeName);
  const handle = await fs.promises.open(targetPath, 'w');
  const id = nextExportId++;
  openExports.set(id, { handle, path: targetPath, bytes: 0 });
  activeExportPaths.add(targetPath);
  return { id, path: targetPath, filename: path.basename(targetPath) };
});

ipcMain.handle('export:write', async (_event, id, data, position) => {
  const entry = openExports.get(id);
  if (!entry) throw new Error('Export not open');
  const buffer = toBuffer(data);
  await entry.handle.write(buffer, 0, buffer.length, position);
  entry.bytes = Math.max(entry.bytes, position + buffer.length);
  return true;
});

async function closeExport(id, { remove }) {
  const entry = openExports.get(id);
  if (!entry) return null;
  openExports.delete(id);
  await entry.handle.close();
  activeExportPaths.delete(entry.path);
  if (remove) {
    await fs.promises.unlink(entry.path).catch(() => {});
  }
  notifyMediaChanged();
  return entry;
}

ipcMain.handle('export:end', async (_event, id) => {
  const entry = await closeExport(id, { remove: false });
  if (!entry) throw new Error('Export not open');
  const size = fs.statSync(entry.path).size;
  return { path: entry.path, filename: path.basename(entry.path), size };
});

ipcMain.handle('export:abort', async (_event, id) => {
  await closeExport(id, { remove: true });
  return true;
});

// ---------------------------------------------------------------------------
app.whenReady().then(() => {
  ensureMediaDirectories();
  registerMediaProtocol();
  setupMediaWatcher();
  createWindow();

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) {
      createWindow();
    }
  });
});

app.on('window-all-closed', () => {
  try {
    watcher?.close();
  } catch {
    // ignore
  }
  for (const id of [...openExports.keys()]) {
    closeExport(id, { remove: true });
  }
  if (process.platform !== 'darwin') {
    app.quit();
  }
});
