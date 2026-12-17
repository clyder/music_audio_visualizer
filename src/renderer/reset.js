// "Reset" button: put the working state back to how the app looks on a fresh install.
//
// Resets: layers, export settings, CRT/guides, credits form, loaded track, volume.
// Keeps (on disk): saved layouts, per-track credits, the render queue and all media files.

import {
  state, defaultLayers, defaultMetadata, defaultExportSettings, defaultSelectedLayerId
} from './state.js';
import { el, setStatus, emit } from './dom.js';
import { unloadTrack, setMasterVolume } from './audio-engine.js';
import { refreshEditor } from './editor.js';
import { syncMetadataInputs } from './credits.js';

export function resetToDefaults() {
  if (state.isExporting) return;
  const ok = window.confirm(
    'Reset the app to its default state?\n\n' +
    'This resets the layers, export settings and credits form, and unloads the current track.\n' +
    'Saved layouts, saved track credits, the render queue and your media files are kept.'
  );
  if (!ok) return;

  unloadTrack();
  state.layers = defaultLayers();
  state.selectedLayerId = defaultSelectedLayerId();
  state.showGuides = true;
  state.crtScanlines = true;
  state.metadata = defaultMetadata();
  state.exportSettings = defaultExportSettings();

  el.chkShowGuides.checked = true;
  el.chkCrtScanlines.checked = true;
  el.masterVol.value = '0.8';
  setMasterVolume(0.8);
  el.layoutNameInput.value = '';
  el.layoutSelect.value = '';
  el.layoutSelect.dispatchEvent(new Event('change'));

  refreshEditor();
  syncMetadataInputs();
  el.metaSavedNote.textContent = 'Load a track to keep credits per track.';
  emit('layout-applied'); // export settings UI re-syncs from state
  setStatus('Reset to default state');
}

export function initReset() {
  document.getElementById('btnResetApp').addEventListener('click', resetToDefaults);
}
