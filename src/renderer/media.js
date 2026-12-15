// Media folder panel: tracks (grouped by sub-folder), sprites and exported videos.

import { state, makeLayer } from './state.js';
import { el, escapeHtml, on, emit, prettifyFilename } from './dom.js';
import { loadTrack } from './audio-engine.js';
import { addLayer, renderInspector, refreshSequenceLayers } from './editor.js';

function emptyNote(text) {
  return `<div class="media-empty">${escapeHtml(text)}</div>`;
}

function renderTracks() {
  const filter = el.trackFilterInput.value.trim().toLowerCase();
  const tracks = state.media.tracks.filter((t) => !filter || t.relPath.toLowerCase().includes(filter));
  el.mediaTracksList.innerHTML = '';

  if (state.media.tracks.length === 0) {
    el.mediaTracksList.innerHTML = emptyNote('Drop .mp3/.wav/.ogg/.flac files (or folders of them) in ./media/tracks');
    return;
  }
  if (tracks.length === 0) {
    el.mediaTracksList.innerHTML = emptyNote('No tracks match the filter.');
    return;
  }

  let currentFolder = null;
  for (const t of tracks) {
    if (t.folder !== currentFolder) {
      currentFolder = t.folder;
      const header = document.createElement('div');
      header.className = 'media-folder';
      header.textContent = t.folder ? `📁 ${t.folder.replace(/_/g, ' ')}` : '📁 (top level)';
      el.mediaTracksList.appendChild(header);
    }
    const row = document.createElement('button');
    row.className = 'media-item media-track' + (state.track?.key === t.relPath ? ' active' : '');
    row.title = `${t.relPath}\nClick to load`;
    row.innerHTML = `<span class="media-name">${escapeHtml(prettifyFilename(t.name))}</span>`;
    row.onclick = () => loadTrack({ name: t.name, url: t.url, key: t.relPath });
    el.mediaTracksList.appendChild(row);
  }
}

function renderSprites() {
  el.mediaSpritesList.innerHTML = '';
  if (state.media.sprites.length === 0) {
    el.mediaSpritesList.innerHTML = emptyNote('Place .png/.webp/.gif sprites in ./media/sprites');
    return;
  }
  for (const sp of state.media.sprites) {
    const row = document.createElement('div');
    row.className = 'media-item';
    const img = document.createElement('img');
    img.className = 'media-thumb';
    img.src = sp.url;
    const span = document.createElement('span');
    span.className = 'media-name';
    span.textContent = sp.folder ? `${sp.folder}/${sp.name}` : sp.name;
    const btn = document.createElement('button');
    btn.textContent = '+ Add';
    btn.style.padding = '3px 7px';
    btn.onclick = () => addLayer(makeLayer('image-sprite', { name: sp.name, imageUrl: sp.url, imageName: sp.name }));
    row.append(img, span, btn);
    el.mediaSpritesList.appendChild(row);
  }
}

function renderVideos() {
  const list = document.getElementById('mediaVideosList');
  list.innerHTML = '';
  const videos = state.media.videos || [];
  if (videos.length === 0) {
    list.innerHTML = emptyNote('Put gameplay clips (.mp4 / .webm) in ./media/videos — a folder per game (e.g. videos/Turrican 2/) is matched to songs automatically.');
    return;
  }
  for (const v of videos) {
    const row = document.createElement('div');
    row.className = 'media-item';
    const span = document.createElement('span');
    span.className = 'media-name';
    span.textContent = v.folder ? `${v.folder}/${v.name}` : v.name;
    span.title = `${v.relPath} • ${(v.size / (1024 * 1024)).toFixed(1)} MB`;
    const btn = document.createElement('button');
    btn.textContent = '+ Add';
    btn.style.padding = '3px 7px';
    btn.title = 'Add a Video layer playing this clip';
    btn.onclick = () => addLayer(makeLayer('video', { name: v.name.replace(/\.[^.]+$/, ''), source: 'file', videoUrl: v.url }));
    row.append(span, btn);
    list.appendChild(row);
  }
}

function renderExports() {
  el.mediaExportsList.innerHTML = '';
  if (state.media.exports.length === 0) {
    el.mediaExportsList.innerHTML = emptyNote('Exported videos appear here.');
    return;
  }
  for (const ex of state.media.exports) {
    const row = document.createElement('div');
    row.className = 'media-item';
    const mb = (ex.size / (1024 * 1024)).toFixed(1);
    row.innerHTML = `<span class="media-name" title="${escapeHtml(ex.name)}">${escapeHtml(ex.name)}</span>
      <span class="pill">${mb} MB</span>`;
    const btn = document.createElement('button');
    btn.className = 'icon-btn';
    btn.textContent = '📂';
    btn.title = 'Show in folder';
    btn.onclick = () => window.studioAPI?.showInFolder(ex.path);
    row.appendChild(btn);
    el.mediaExportsList.appendChild(row);
  }
}

export function renderMediaLists() {
  renderTracks();
  renderSprites();
  renderVideos();
  renderExports();
}

function applyMediaPayload(data) {
  state.media = {
    tracks: data.tracks || [],
    sprites: data.sprites || [],
    videos: data.videos || [],
    exports: data.exports || []
  };
  el.statusRight.textContent = `${state.media.tracks.length} tracks • ${state.media.sprites.length} sprites • ${state.media.videos.length} videos • ${state.media.exports.length} exports`;
  renderMediaLists();
  refreshSequenceLayers();
  renderInspector(); // sprite dropdown may have changed
  emit('media-updated');
}

export async function refreshMedia() {
  if (!window.studioAPI?.listMedia) {
    el.statusRight.textContent = 'Browser mode (no media folder access)';
    renderMediaLists();
    return;
  }
  try {
    applyMediaPayload(await window.studioAPI.listMedia());
  } catch (err) {
    el.statusRight.textContent = `IPC Error: ${err.message}`;
  }
}

export function initMedia() {
  window.studioAPI?.onMediaChanged?.((data) => {
    applyMediaPayload(data);
  });
  el.btnRefreshMedia.addEventListener('click', refreshMedia);
  document.getElementById('btnAddVideoFile').addEventListener('click', async () => {
    const v = await window.studioAPI?.pickVideo?.();
    if (v) addLayer(makeLayer('video', { name: v.name.replace(/\.[^.]+$/, ''), source: 'file', videoUrl: v.url }));
  });
  el.trackFilterInput.addEventListener('input', renderTracks);
  on('track-loaded', renderTracks);
  on('track-unloaded', renderTracks);
  return refreshMedia();
}
