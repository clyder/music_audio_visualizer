// Layout presets: save/load the whole layer stack + render settings as JSON in media/layouts.
// The current session is also autosaved (media/layouts/.autosave.json) and restored on startup.

import { state, restoreLayer, defaultLayers } from './state.js';
import { el, setStatus, emit } from './dom.js';
import { refreshEditor } from './editor.js';
import { loadTrack } from './audio-engine.js';
import { hasSavedCredits, applyCredits } from './credits.js';

const AUTOSAVE_NAME = '.autosave';
const AUTOSAVE_INTERVAL_MS = 2000;

let lastAutosaveJson = '';
/** name → { name, path } of the song each saved layout was saved with (or null) */
let layoutSongs = new Map();

function api() {
  return window.studioAPI?.layouts || null;
}

/**
 * The song that is open now, as stored in a layout: its path inside media (or full path for
 * files picked from elsewhere) plus its credits. Songs dropped onto the window have no path.
 */
function songSnapshot() {
  if (state.audioMode !== 'file' || !state.track) return null;
  const t = state.track;
  const persistent = !String(t.url).startsWith('blob:');
  return {
    track: { name: t.name, path: persistent ? t.key : '' },
    credits: { ...state.metadata }
  };
}

export function serializeLayout(name) {
  return {
    app: 'sid-paula-studio',
    version: 1,
    name,
    savedAt: new Date().toISOString(),
    settings: {
      crtScanlines: state.crtScanlines,
      export: { ...state.exportSettings }
    },
    channelCredit: state.metadata.remixer,
    media: songSnapshot(),
    layers: state.layers.map(({ id: _id, ...rest }) => structuredClone(rest))
  };
}

const isAbsolutePath = (p) => /^[a-zA-Z]:[\\/]|^\\\\/.test(String(p || ''));

/** Find a layout's song again: in media/tracks, or at its full path for files from elsewhere. */
export async function resolveSong(song) {
  if (!song?.path) return null;
  const local = state.media.tracks.find((t) => t.relPath === song.path);
  if (local) return { name: local.name, url: local.url, key: local.relPath };
  if (isAbsolutePath(song.path) && window.studioAPI?.externalUrl) {
    const url = await window.studioAPI.externalUrl(song.path);
    if (url) return { name: song.name, url, key: song.path };
  }
  return null;
}

export function applyLayout(data) {
  const layers = Array.isArray(data?.layers) ? data.layers.map(restoreLayer).filter(Boolean) : [];
  if (layers.length === 0) throw new Error('Layout has no layers');

  state.layers = layers;
  state.selectedLayerId = null;
  if (typeof data.settings?.crtScanlines === 'boolean') {
    state.crtScanlines = data.settings.crtScanlines;
    el.chkCrtScanlines.checked = state.crtScanlines;
  }
  if (data.settings?.export) {
    state.exportSettings = { ...state.exportSettings, ...data.settings.export };
  }
  if (data.channelCredit && !state.track) {
    state.metadata.remixer = data.channelCredit;
  }
  refreshEditor();
  emit('layout-applied');
}

async function refreshLayoutList(selectName) {
  const summaries = api() ? await api().summaries() : [];
  layoutSongs = new Map(summaries.map((l) => [l.name, l.song]));
  const names = summaries.map((l) => l.name);
  el.layoutSelect.innerHTML = '';
  const placeholder = document.createElement('option');
  placeholder.value = '';
  placeholder.textContent = names.length ? '— Saved layouts —' : '— No saved layouts yet —';
  el.layoutSelect.appendChild(placeholder);
  for (const name of names) {
    const opt = document.createElement('option');
    opt.value = name;
    const song = layoutSongs.get(name);
    opt.textContent = song ? `${name}  ♪` : name;
    if (song) opt.title = `Saved with: ${song.name}`;
    el.layoutSelect.appendChild(opt);
  }
  el.layoutSelect.value = selectName && names.includes(selectName) ? selectName : '';
  updateButtons();
}

function updateButtons() {
  const hasSelection = Boolean(el.layoutSelect.value);
  const song = hasSelection ? layoutSongs.get(el.layoutSelect.value) : null;
  el.btnLayoutLoad.disabled = !hasSelection;
  el.btnLayoutLoadSong.disabled = !song?.path;
  el.btnLayoutLoadSong.title = song?.path
    ? `Load the layout together with "${song.name}"`
    : hasSelection ? 'This layout was saved without a song' : 'Load the layout together with the song it was saved with';
  el.layoutSongNote.textContent = !hasSelection ? ''
    : song ? `♪ Saved with: ${song.name}${song.path ? '' : ' (dropped file — can\'t be reopened)'}`
      : 'Saved without a song (older layout or no song was open).';
  el.btnLayoutDelete.disabled = !hasSelection;
  el.btnLayoutSave.disabled = !el.layoutNameInput.value.trim();
}

async function saveLayout() {
  const name = el.layoutNameInput.value.trim().replace(/[<>:"/\\|?*]/g, '_');
  if (!name || !api()) return;
  const existing = await api().list();
  if (existing.includes(name) && !window.confirm(`Overwrite layout "${name}"?`)) return;
  const data = serializeLayout(name);
  await api().write(name, data);
  await refreshLayoutList(name);
  setStatus(`Saved layout "${name}"${data.media ? ` with the song "${data.media.track.name}"` : ''} to media/layouts/${name}.json`);
}

/**
 * Load the selected layout. With `withSong` it also opens the song the layout was saved with
 * (and its credits, unless the song has newer credits of its own); otherwise the layout is
 * applied to whatever song is open now.
 */
async function loadSelectedLayout(withSong = false) {
  const name = el.layoutSelect.value;
  if (!name || !api()) return;
  let data;
  try {
    data = await api().read(name);
    applyLayout(data);
  } catch (err) {
    setStatus(`Could not load layout "${name}": ${err.message}`, 'err');
    return;
  }
  el.layoutNameInput.value = name;
  updateButtons();

  if (!withSong) {
    setStatus(`Loaded layout "${name}"${state.track ? ` onto "${state.track.name}"` : ''}`);
    return;
  }
  const song = data.media?.track;
  const track = await resolveSong(song);
  if (!track) {
    setStatus(`Loaded layout "${name}", but its song "${song?.name || '?'}" was not found (${song?.path || 'no path'}) — loaded the layout only.`, 'warn');
    return;
  }
  loadTrack(track, { autoplay: false });
  // Credits saved for the song itself are newer; use the layout's copy only for songs without them
  if (data.media.credits && !hasSavedCredits(track)) applyCredits(data.media.credits);
  setStatus(`Loaded layout "${name}" with the song "${track.name}"`);
}

async function deleteSelectedLayout() {
  const name = el.layoutSelect.value;
  if (!name || !api()) return;
  if (!window.confirm(`Delete layout "${name}"? This removes media/layouts/${name}.json.`)) return;
  await api().remove(name);
  await refreshLayoutList();
  setStatus(`Deleted layout "${name}"`);
}

function resetToDefault() {
  if (!window.confirm('Replace the current layers with the default layout?')) return;
  state.layers = defaultLayers();
  state.selectedLayerId = null;
  refreshEditor();
  setStatus('Restored the default layout');
}

async function autosave() {
  if (!api()) return;
  const data = serializeLayout(AUTOSAVE_NAME);
  const { savedAt: _ignored, ...comparable } = data;
  const json = JSON.stringify(comparable);
  if (json === lastAutosaveJson) return;
  lastAutosaveJson = json;
  try {
    await api().write(AUTOSAVE_NAME, data);
  } catch {
    // Autosave is best effort
  }
}

export async function initLayouts() {
  el.layoutSelect.addEventListener('change', () => {
    if (el.layoutSelect.value) el.layoutNameInput.value = el.layoutSelect.value;
    updateButtons();
  });
  el.layoutNameInput.addEventListener('input', updateButtons);
  el.layoutNameInput.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') saveLayout();
  });
  el.btnLayoutSave.addEventListener('click', saveLayout);
  el.btnLayoutLoad.addEventListener('click', () => loadSelectedLayout(false));
  el.btnLayoutLoadSong.addEventListener('click', () => loadSelectedLayout(true));
  el.layoutSelect.addEventListener('dblclick', () => loadSelectedLayout(false));
  el.btnLayoutDelete.addEventListener('click', deleteSelectedLayout);
  el.btnLayoutReset.addEventListener('click', resetToDefault);

  if (!api()) {
    updateButtons();
    return;
  }

  // Restore the previous session
  try {
    const last = await api().read(AUTOSAVE_NAME);
    if (last) {
      applyLayout(last);
      setStatus('Restored your last session layout');
    }
  } catch (err) {
    setStatus(`Could not restore last session: ${err.message}`, 'warn');
  }

  await refreshLayoutList();
  setInterval(autosave, AUTOSAVE_INTERVAL_MS);
  window.addEventListener('beforeunload', autosave);
}
