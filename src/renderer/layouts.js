// Layout presets: save/load the whole layer stack + render settings as JSON in media/layouts.
// The current session is also autosaved (media/layouts/.autosave.json) and restored on startup.

import { state, restoreLayer, defaultLayers } from './state.js';
import { el, setStatus, emit } from './dom.js';
import { refreshEditor } from './editor.js';

const AUTOSAVE_NAME = '.autosave';
const AUTOSAVE_INTERVAL_MS = 2000;

let lastAutosaveJson = '';

function api() {
  return window.studioAPI?.layouts || null;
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
    layers: state.layers.map(({ id: _id, ...rest }) => structuredClone(rest))
  };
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
  const names = api() ? await api().list() : [];
  el.layoutSelect.innerHTML = '';
  const placeholder = document.createElement('option');
  placeholder.value = '';
  placeholder.textContent = names.length ? '— Saved layouts —' : '— No saved layouts yet —';
  el.layoutSelect.appendChild(placeholder);
  for (const name of names) {
    const opt = document.createElement('option');
    opt.value = name;
    opt.textContent = name;
    el.layoutSelect.appendChild(opt);
  }
  el.layoutSelect.value = selectName && names.includes(selectName) ? selectName : '';
  updateButtons();
}

function updateButtons() {
  const hasSelection = Boolean(el.layoutSelect.value);
  el.btnLayoutLoad.disabled = !hasSelection;
  el.btnLayoutDelete.disabled = !hasSelection;
  el.btnLayoutSave.disabled = !el.layoutNameInput.value.trim();
}

async function saveLayout() {
  const name = el.layoutNameInput.value.trim().replace(/[<>:"/\\|?*]/g, '_');
  if (!name || !api()) return;
  const existing = await api().list();
  if (existing.includes(name) && !window.confirm(`Overwrite layout "${name}"?`)) return;
  await api().write(name, serializeLayout(name));
  await refreshLayoutList(name);
  setStatus(`Saved layout "${name}" to media/layouts/${name}.json`);
}

async function loadSelectedLayout() {
  const name = el.layoutSelect.value;
  if (!name || !api()) return;
  try {
    applyLayout(await api().read(name));
    el.layoutNameInput.value = name;
    updateButtons();
    setStatus(`Loaded layout "${name}"`);
  } catch (err) {
    setStatus(`Could not load layout "${name}": ${err.message}`, 'err');
  }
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
  el.btnLayoutLoad.addEventListener('click', loadSelectedLayout);
  el.layoutSelect.addEventListener('dblclick', loadSelectedLayout);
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
