// Undo / redo for the layer stack.
//
// Rather than wiring every control, the stack is snapshotted shortly after any user input
// (mouse, keyboard, sliders, drops, imports). A snapshot that differs from the last one becomes
// an undo step, so a slider drag or a burst of typing ends up as one step. Selecting a layer
// on its own is not a step. Song credits and export settings are not part of undo.

import { state } from './state.js';
import { el, on, setStatus } from './dom.js';
import { refreshEditor } from './editor.js';

const MAX_STEPS = 100;
const SETTLE_MS = 400;

const undoStack = [];
const redoStack = [];
let current = null; // JSON of the stack as last recorded
let timer = null;

function snapshot() {
  return JSON.stringify({ layers: state.layers, crtScanlines: state.crtScanlines });
}

/** Record the current stack if it changed since the last snapshot. */
export function recordNow() {
  clearTimeout(timer);
  timer = null;
  if (state.isExporting) return;
  const snap = snapshot();
  if (snap === current) return;
  if (current !== null) {
    undoStack.push({ snap: current, selected: lastSelected });
    if (undoStack.length > MAX_STEPS) undoStack.shift();
    redoStack.length = 0;
  }
  current = snap;
  lastSelected = state.selectedLayerId;
  updateButtons();
}

let lastSelected = null;

function scheduleRecord() {
  clearTimeout(timer);
  timer = setTimeout(recordNow, SETTLE_MS);
}

function restore(entry) {
  const data = JSON.parse(entry.snap);
  state.layers = data.layers;
  state.crtScanlines = data.crtScanlines;
  if (el.chkCrtScanlines) el.chkCrtScanlines.checked = state.crtScanlines;
  // Keep the selection where it makes sense: the layer that was selected at that step, or the
  // current one if it still exists
  const has = (id) => id && state.layers.some((l) => l.id === id);
  state.selectedLayerId = has(entry.selected) ? entry.selected : has(state.selectedLayerId) ? state.selectedLayerId : null;
  current = entry.snap;
  lastSelected = state.selectedLayerId;
  refreshEditor();
  updateButtons();
}

export function undo() {
  recordNow(); // a change still settling becomes its own step first
  const entry = undoStack.pop();
  if (!entry) return;
  redoStack.push({ snap: current, selected: state.selectedLayerId });
  restore(entry);
  setStatus(`Undo (${undoStack.length} more step${undoStack.length === 1 ? '' : 's'})`);
}

export function redo() {
  recordNow();
  const entry = redoStack.pop();
  if (!entry) return;
  undoStack.push({ snap: current, selected: state.selectedLayerId });
  restore(entry);
  setStatus('Redo');
}

function updateButtons() {
  if (el.btnUndo) el.btnUndo.disabled = undoStack.length === 0;
  if (el.btnRedo) el.btnRedo.disabled = redoStack.length === 0;
}

const isTextField = (t) => t?.closest?.('input[type="text"], input[type="url"], input[type="number"], input:not([type]), textarea, [contenteditable]');

export function initHistory() {
  current = snapshot();
  lastSelected = state.selectedLayerId;

  for (const type of ['pointerup', 'input', 'change', 'keyup', 'drop', 'click']) {
    document.addEventListener(type, scheduleRecord, true);
  }
  // Layouts, resets and Claude imports change the whole stack at once
  on('layout-applied', scheduleRecord);

  document.addEventListener('keydown', (e) => {
    if (!(e.ctrlKey || e.metaKey) || e.altKey) return;
    const key = e.key.toLowerCase();
    const isUndo = key === 'z' && !e.shiftKey;
    const isRedo = key === 'y' || (key === 'z' && e.shiftKey);
    if (!isUndo && !isRedo) return;
    // Typing in a field keeps the field's own undo
    if (isTextField(e.target)) return;
    if (document.querySelector('.modal-backdrop:not(.hidden)')) return;
    e.preventDefault();
    if (isUndo) undo(); else redo();
  });

  el.btnUndo?.addEventListener('click', undo);
  el.btnRedo?.addEventListener('click', redo);
  updateButtons();
}
