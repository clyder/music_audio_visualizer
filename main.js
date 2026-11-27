const { app, BrowserWindow, ipcMain, protocol, net } = require('electron');
const path = require('path');
const fs = require('fs');
const { pathToFileURL } = require('url');

const MEDIA_DIR = path.join(__dirname, 'media');
const TRACKS_DIR = path.join(MEDIA_DIR, 'tracks');
const SPRITES_DIR = path.join(MEDIA_DIR, 'sprites');
const EXPORTS_DIR = path.join(MEDIA_DIR, 'exports');

const AUDIO_EXTENSIONS = new Set(['.mp3', '.wav', '.ogg', '.flac', '.m4a', '.aac', '.opus', '.webm']);
const IMAGE_EXTENSIONS = new Set(['.png', '.jpg', '.jpeg', '.gif', '.webp', '.svg', '.bmp']);
const VIDEO_EXTENSIONS = new Set(['.webm', '.mp4', '.mkv']);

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
  for (const dir of [MEDIA_DIR, TRACKS_DIR, SPRITES_DIR, EXPORTS_DIR]) {
    fs.mkdirSync(dir, { recursive: true });
  }
}

function classifyExtension(ext) {
  if (AUDIO_EXTENSIONS.has(ext)) return 'audio';
  if (IMAGE_EXTENSIONS.has(ext)) return 'image';
  if (VIDEO_EXTENSIONS.has(ext)) return 'video';
  return null;
}

function scanDirectory(dirPath, category) {
  const items = [];
  if (!fs.existsSync(dirPath)) return items;

  const entries = fs.readdirSync(dirPath, { withFileTypes: true });
  for (const entry of entries) {
    if (!entry.isFile()) continue;
    const ext = path.extname(entry.name).toLowerCase();
    const type = classifyExtension(ext);
    if (!type) continue;

    // In exports, only list exported videos; in tracks, audio; in sprites, images; in root media, audio/image
    if (category === 'tracks' && type !== 'audio') continue;
    if (category === 'sprites' && type !== 'image') continue;
    if (category === 'exports' && type !== 'video') continue;
    if (category === 'root' && type !== 'audio' && type !== 'image') continue;

    const fullPath = path.join(dirPath, entry.name);
    let stats = null;
    try {
      stats = fs.statSync(fullPath);
    } catch {
      continue;
    }

    const relPath = category === 'root'
      ? entry.name
      : `${category}/${entry.name}`;

    const encodedRel = relPath.split('/').map(encodeURIComponent).join('/');
    items.push({
      name: entry.name,
      category,
      type,
      ext,
      size: stats.size,
      mtimeMs: stats.mtimeMs,
      relPath,
      url: `media://local/${encodedRel}`
    });
  }

  items.sort((a, b) => a.name.localeCompare(b.name));
  return items;
}

function listAllMedia() {
  ensureMediaDirectories();
  const tracks = [
    ...scanDirectory(TRACKS_DIR, 'tracks'),
    ...scanDirectory(MEDIA_DIR, 'root').filter((item) => item.type === 'audio')
  ];
  const sprites = [
    ...scanDirectory(SPRITES_DIR, 'sprites'),
    ...scanDirectory(MEDIA_DIR, 'root').filter((item) => item.type === 'image')
  ];
  const exportsList = scanDirectory(EXPORTS_DIR, 'exports');

  return {
    mediaDir: MEDIA_DIR,
    tracks,
    sprites,
    exports: exportsList,
    files: [...tracks, ...sprites, ...exportsList]
  };
}

function sanitizeFilename(filename) {
  const base = path.basename(String(filename || 'sid-paula-export.webm'));
  const cleaned = base.replace(/[<>:"/\\|?*\x00-\x1f]/g, '_').trim();
  const safe = cleaned || `sid-paula-export-${Date.now()}.webm`;
  return safe.toLowerCase().endsWith('.webm') ? safe : `${safe}.webm`;
}

function registerMediaProtocol() {
  protocol.handle('media', async (request) => {
    try {
      const reqUrl = new URL(request.url);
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

      const fileResponse = await net.fetch(pathToFileURL(targetPath).toString(), {
        headers: request.headers
      });

      const headers = new Headers(fileResponse.headers);
      headers.set('Access-Control-Allow-Origin', '*');
      headers.set('Cross-Origin-Resource-Policy', 'cross-origin');
      return new Response(fileResponse.body, {
        status: fileResponse.status,
        statusText: fileResponse.statusText,
        headers
      });
    } catch (err) {
      return new Response(`Media error: ${err.message}`, { status: 500 });
    }
  });
}

let watchers = [];
let watchDebounceTimer = null;

function notifyMediaChanged() {
  const payload = listAllMedia();
  for (const win of BrowserWindow.getAllWindows()) {
    if (!win.isDestroyed()) {
      win.webContents.send('media:changed', payload);
    }
  }
}

function setupMediaWatchers() {
  for (const w of watchers) {
    try {
      w.close();
    } catch {
      // ignore close errors
    }
  }
  watchers = [];

  const watchDirs = [MEDIA_DIR, TRACKS_DIR, SPRITES_DIR, EXPORTS_DIR];
  for (const dir of watchDirs) {
    try {
      const watcher = fs.watch(dir, { persistent: false }, (_eventType, filename) => {
        if (watchDebounceTimer) clearTimeout(watchDebounceTimer);
        watchDebounceTimer = setTimeout(() => {
          ensureMediaDirectories();
          notifyMediaChanged();
        }, 180);
      });
      watcher.on('error', () => {});
      watchers.push(watcher);
    } catch {
      // ignore watcher setup failures on unsupported filesystems
    }
  }
}

function createWindow() {
  const mainWindow = new BrowserWindow({
    width: 1480,
    height: 920,
    minWidth: 1100,
    minHeight: 720,
    show: false,
    backgroundColor: '#090b12',
    title: 'SID & Paula Studio',
    autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true
    }
  });

  mainWindow.once('ready-to-show', () => {
    mainWindow.show();
    mainWindow.focus();
  });

  mainWindow.webContents.on('did-fail-load', (_event, errorCode, errorDescription) => {
    console.error('Failed to load index.html:', errorCode, errorDescription);
  });

  mainWindow.loadFile(path.join(__dirname, 'index.html'));
  setTimeout(() => {
    if (!mainWindow.isDestroyed() && !mainWindow.isVisible()) {
      mainWindow.show();
    }
  }, 1500);
}

ipcMain.handle('media:list', async () => {
  return listAllMedia();
});

ipcMain.handle('media:saveExport', async (_event, filename, arrayBuffer) => {
  ensureMediaDirectories();
  const safeName = sanitizeFilename(filename);
  let targetPath = path.join(EXPORTS_DIR, safeName);

  // Avoid overwriting an existing export with the exact same name
  if (fs.existsSync(targetPath)) {
    const ext = path.extname(safeName);
    const stem = path.basename(safeName, ext);
    targetPath = path.join(EXPORTS_DIR, `${stem}-${Date.now()}${ext}`);
  }

  let buffer;
  if (Buffer.isBuffer(arrayBuffer)) {
    buffer = arrayBuffer;
  } else if (ArrayBuffer.isView(arrayBuffer)) {
    buffer = Buffer.from(arrayBuffer.buffer, arrayBuffer.byteOffset, arrayBuffer.byteLength);
  } else if (arrayBuffer instanceof ArrayBuffer) {
    buffer = Buffer.from(arrayBuffer);
  } else {
    throw new Error('Invalid export buffer payload');
  }

  await fs.promises.writeFile(targetPath, buffer);
  const savedName = path.basename(targetPath);

  return {
    ok: true,
    filename: savedName,
    path: targetPath,
    relPath: `exports/${savedName}`,
    size: buffer.length
  };
});

app.whenReady().then(() => {
  ensureMediaDirectories();
  registerMediaProtocol();
  setupMediaWatchers();
  createWindow();

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) {
      createWindow();
    }
  });
});

app.on('window-all-closed', () => {
  for (const w of watchers) {
    try {
      w.close();
    } catch {
      // ignore
    }
  }
  watchers = [];
  if (process.platform !== 'darwin') {
    app.quit();
  }
});
