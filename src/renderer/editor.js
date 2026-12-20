// Layer editor: layer stack list, inspector panel, and drag/resize overlay on the stage.

import { state, makeLayer, newLayerId, getSelectedLayer, layerPosition, placeLayer, creditsLayout, creditsMinHeight, SUPERSCOPE_PRESETS } from './state.js';
import { PIXEL_SPRITE_DEFS, pixelArtFrames, normalizeSvg } from './sprites.js';
import { compileScopeFormula, glowColorFor, depthCurveAt, DEFAULT_DEPTH_CURVE } from './scene.js';
import { el, setStatus, escapeHtml, emit } from './dom.js';
import { loadTrack } from './audio-engine.js';
import { initCurveEditor, refreshCurveEditor, curveLabel } from './curve-editor.js';
import { layersAtPoint } from './pick.js';

/** Re-render every part of the editor that depends on the layer list. */
export function refreshEditor() {
  renderLayerList();
  renderStageOverlay();
  renderInspector();
}

export function selectLayer(id) {
  state.selectedLayerId = id;
  refreshEditor();
}

export function addLayer(layer) {
  state.layers.push(layer);
  selectLayer(layer.id);
}

function moveLayer(id, delta) {
  const idx = state.layers.findIndex((l) => l.id === id);
  const target = idx + delta;
  if (idx < 0 || target < 0 || target >= state.layers.length) return;
  const [item] = state.layers.splice(idx, 1);
  state.layers.splice(target, 0, item);
  renderLayerList();
  renderStageOverlay();
}

/** Copy a picked/dropped image into media/sprites so layouts can reference it later. */
async function importImageFile(file) {
  if (window.studioAPI?.importSprite) {
    try {
      const saved = await window.studioAPI.importSprite(file.name, await file.arrayBuffer());
      return { url: saved.url, name: saved.name };
    } catch (err) {
      setStatus(`Could not copy image into media/sprites: ${err.message}`, 'warn');
    }
  }
  return { url: URL.createObjectURL(file), name: file.name };
}

// ---------------------------------------------------------------------------
// Stage overlay (selection boxes, drag & resize)
// ---------------------------------------------------------------------------
let dragState = null;
// A press on the stage that has not moved yet: becomes a drag of the selected layer once the
// pointer moves, or a click that picks a layer under the pointer when released in place.
let pressState = null;
const DRAG_THRESHOLD_PX = 4;

/** Where a layer is drawn right now (a layer with a path moves during the song). */
const currentPosition = (layer) => layerPosition(layer, state.live?.lastFrame?.songT ?? 0);

/** Keep the frames of moving layers on their layers. Called for every preview frame. */
export function updatePathBoxes() {
  for (const layer of state.layers) {
    if (!layer.path?.length || !layer.visible) continue;
    const box = el.stageOverlay.querySelector(`.overlay-box[data-layer-id="${CSS.escape(layer.id)}"]`);
    if (!box) continue;
    const pos = currentPosition(layer);
    box.style.left = `${pos.x * 100}%`;
    box.style.top = `${pos.y * 100}%`;
  }
}

export function renderStageOverlay() {
  el.stageOverlay.classList.toggle('hidden-guides', !state.showGuides);
  el.stageOverlay.innerHTML = '';

  state.layers.forEach((layer, idx) => {
    if (!layer.visible) return;
    const box = document.createElement('div');
    box.className = 'overlay-box' + (layer.id === state.selectedLayerId ? ' selected' : '');
    const pos = currentPosition(layer);
    box.style.left = `${pos.x * 100}%`;
    box.style.top = `${pos.y * 100}%`;
    box.style.width = `${layer.w * 100}%`;
    box.style.height = `${layer.h * 100}%`;
    // The selected box sits on top so its resize handles stay reachable under other layers
    box.style.zIndex = String(layer.id === state.selectedLayerId ? state.layers.length + 1 : idx + 1);
    box.dataset.layerId = layer.id;

    const label = document.createElement('div');
    label.className = 'overlay-label';
    label.textContent = layer.name;
    box.appendChild(label);

    for (const dir of ['nw', 'ne', 'sw', 'se']) {
      const handle = document.createElement('div');
      handle.className = `resize-handle ${dir}`;
      handle.dataset.handle = dir;
      box.appendChild(handle);
    }

    el.stageOverlay.appendChild(box);
  });
}

function startDrag(layer, mode, e) {
  const rect = el.stageOverlay.getBoundingClientRect();
  dragState = {
    layerId: layer.id,
    mode,
    startX: e.clientX,
    startY: e.clientY,
    rectW: rect.width,
    rectH: rect.height,
    origX: layer.x,
    origY: layer.y,
    origW: layer.w,
    origH: layer.h,
    from: { x: layer.x, y: layer.y, path: layer.path }
  };
}

/** Layers that draw something right under the pointer (not just their frame), topmost first. */
function layersAt(e) {
  return layersAtPoint(e.clientX, e.clientY, CLICK_RADIUS_PX).drawn;
}

// ---------------------------------------------------------------------------
// Right-click menu: every layer drawn near the pointer
// ---------------------------------------------------------------------------
const CLICK_RADIUS_PX = 4;
const MENU_RADIUS_PX = 20;
let pickMenu = null;

function highlightBox(id, on) {
  el.stageOverlay.querySelector(`.overlay-box[data-layer-id="${CSS.escape(id)}"]`)?.classList.toggle('pick-hover', on);
}

export function closePickMenu() {
  if (!pickMenu) return false;
  pickMenu.remove();
  pickMenu = null;
  el.stageOverlay.querySelectorAll('.pick-hover').forEach((b) => b.classList.remove('pick-hover'));
  return true;
}

function openPickMenu(e) {
  closePickMenu();
  const { drawn, frameOnly } = layersAtPoint(e.clientX, e.clientY, MENU_RADIUS_PX);
  const menu = document.createElement('div');
  menu.className = 'pick-menu';
  const addHeading = (text) => {
    const h = document.createElement('div');
    h.className = 'pick-menu-heading';
    h.textContent = text;
    menu.appendChild(h);
  };
  const addItem = (layer, dim) => {
    const item = document.createElement('button');
    item.type = 'button';
    item.className = 'pick-menu-item' + (dim ? ' dim' : '') + (layer.id === state.selectedLayerId ? ' selected' : '');
    item.innerHTML = `<span>${escapeHtml(layer.name || layer.type)}</span><small>${escapeHtml(layer.type)}${layer.visible ? '' : ' · hidden'}</small>`;
    item.addEventListener('mouseenter', () => highlightBox(layer.id, true));
    item.addEventListener('mouseleave', () => highlightBox(layer.id, false));
    item.addEventListener('click', () => {
      closePickMenu();
      selectLayer(layer.id);
    });
    menu.appendChild(item);
  };
  addHeading(drawn.length ? 'Drawn here (top first)' : 'Nothing is drawn here');
  drawn.forEach((l) => addItem(l, false));
  if (frameOnly.length) {
    addHeading('Frame only (nothing drawn here now)');
    frameOnly.forEach((l) => addItem(l, true));
  }
  document.body.appendChild(menu);
  // Keep the menu on screen
  const mw = menu.offsetWidth;
  const mh = menu.offsetHeight;
  menu.style.left = `${Math.max(4, Math.min(e.clientX, window.innerWidth - mw - 4))}px`;
  menu.style.top = `${Math.max(4, Math.min(e.clientY, window.innerHeight - mh - 4))}px`;
  pickMenu = menu;
}

/**
 * Click in place: pick a layer under the pointer. Clicking again on the same spot steps down
 * through the stack (the layer below the selected one), so buried layers can be reached.
 */
function pickLayerAt(e) {
  const hits = layersAt(e);
  if (!hits.length) return;
  const idx = hits.findIndex((l) => l.id === state.selectedLayerId);
  const next = idx < 0 ? hits[0] : hits[(idx + 1) % hits.length];
  if (next.id !== state.selectedLayerId) selectLayer(next.id);
}

function onStagePointerDown(e) {
  if (e.button !== 0 || !state.showGuides) return;
  const selected = getSelectedLayer();
  const handleDir = e.target.dataset?.handle;
  // Resize handles only exist on the selected box: resize straight away
  if (handleDir && selected) {
    e.preventDefault();
    startDrag(selected, `resize-${handleDir}`, e);
    return;
  }
  const hits = layersAt(e);
  // Nothing selected yet: select what is under the pointer and let it be dragged right away
  if (!selected || !selected.visible) {
    if (!hits.length) return;
    e.preventDefault();
    selectLayer(hits[0].id);
    startDrag(hits[0], 'move', e);
    return;
  }
  // A layer is selected: holding and moving drags it from anywhere on the stage; a short click
  // in place picks a layer under the pointer instead (see pointerup).
  e.preventDefault();
  pressState = { layer: selected, startX: e.clientX, startY: e.clientY, down: e };
}

function wireStage() {
  el.stageOverlay.addEventListener('pointerdown', onStagePointerDown);
  el.stageOverlay.addEventListener('contextmenu', (e) => {
    e.preventDefault();
    openPickMenu(e);
  });
  // Close the menu on any press outside it, or when the window changes
  window.addEventListener('pointerdown', (e) => {
    if (pickMenu && !pickMenu.contains(e.target)) closePickMenu();
  }, true);
  window.addEventListener('resize', closePickMenu);
  window.addEventListener('wheel', (e) => {
    if (pickMenu && !pickMenu.contains(e.target)) closePickMenu();
  }, { passive: true });

  window.addEventListener('pointermove', (e) => {
    if (pressState && !dragState) {
      if (Math.hypot(e.clientX - pressState.startX, e.clientY - pressState.startY) < DRAG_THRESHOLD_PX) return;
      startDrag(pressState.layer, 'move', pressState.down);
      pressState = null;
    }
    if (!dragState) return;
    const layer = state.layers.find((l) => l.id === dragState.layerId);
    if (!layer) return;

    const dx = (e.clientX - dragState.startX) / dragState.rectW;
    const dy = (e.clientY - dragState.startY) / dragState.rectH;

    if (dragState.mode === 'move') {
      placeLayer(
        layer,
        Math.max(-0.4, Math.min(0.95, dragState.origX + dx)),
        Math.max(-0.4, Math.min(0.95, dragState.origY + dy)),
        dragState.from
      );
    } else {
      const minSize = 0.05;
      const dir = dragState.mode.slice('resize-'.length);
      let nx = dragState.origX;
      let ny = dragState.origY;
      if (dir.includes('e')) layer.w = Math.max(minSize, Math.min(1.4, dragState.origW + dx));
      if (dir.includes('s')) layer.h = Math.max(minSize, Math.min(1.4, dragState.origH + dy));
      if (dir.includes('w')) {
        const nw = Math.max(minSize, dragState.origW - dx);
        nx += dragState.origW - nw;
        layer.w = nw;
      }
      if (dir.includes('n')) {
        const nh = Math.max(minSize, dragState.origH - dy);
        ny += dragState.origH - nh;
        layer.h = nh;
      }
      placeLayer(layer, nx, ny, dragState.from);
    }

    renderStageOverlay();
    syncInspectorTransformValues(layer);
  });

  window.addEventListener('pointerup', (e) => {
    if (pressState && !dragState) pickLayerAt(pressState.down);
    pressState = null;
    dragState = null;
  });

  // Esc deselects the layer (unless typing in a field or a dialog is open)
  document.addEventListener('keydown', (e) => {
    if (e.key !== 'Escape') return;
    if (closePickMenu()) return;
    if (!state.selectedLayerId) return;
    if (e.target.closest?.('input, textarea, select, [contenteditable]')) return;
    if (document.querySelector('.modal-backdrop:not(.hidden)')) return;
    dragState = null;
    pressState = null;
    selectLayer(null);
  });

  // OS file drop onto stage (audio or image sprite)
  el.stageFrame.addEventListener('dragover', (e) => {
    e.preventDefault();
    el.stageFrame.classList.add('drag-over');
  });
  el.stageFrame.addEventListener('dragleave', () => {
    el.stageFrame.classList.remove('drag-over');
  });
  el.stageFrame.addEventListener('drop', async (e) => {
    e.preventDefault();
    el.stageFrame.classList.remove('drag-over');
    const file = e.dataTransfer?.files?.[0];
    if (!file) return;

    if (file.type.startsWith('audio/')) {
      loadTrack({ name: file.name, url: URL.createObjectURL(file), key: file.name });
    } else if (file.type.startsWith('image/')) {
      const rect = el.stageFrame.getBoundingClientRect();
      const dropX = Math.max(0, Math.min(0.82, (e.clientX - rect.left) / rect.width - 0.08));
      const dropY = Math.max(0, Math.min(0.75, (e.clientY - rect.top) / rect.height - 0.12));
      const img = await importImageFile(file);
      addLayer(makeLayer('image-sprite', {
        name: img.name, imageName: img.name, imageUrl: img.url, x: dropX, y: dropY
      }));
      setStatus(`Added image sprite: ${img.name}`);
    }
  });
}

// ---------------------------------------------------------------------------
// Layer stack list
// ---------------------------------------------------------------------------
/** Move layer `id` next to `targetId`: above it in the stack (drawn on top) or below it. */
function moveLayerTo(id, targetId, above) {
  if (id === targetId) return;
  const from = state.layers.findIndex((l) => l.id === id);
  if (from < 0) return;
  const [item] = state.layers.splice(from, 1);
  const target = state.layers.findIndex((l) => l.id === targetId);
  if (target < 0) {
    state.layers.splice(from, 0, item);
    return;
  }
  // The list shows the top of the stack first: "above" in the list = later in the array
  state.layers.splice(above ? target + 1 : target, 0, item);
  renderLayerList();
  renderStageOverlay();
}

/** Forget soloed layers that no longer exist (e.g. after loading a layout). */
function pruneSolo() {
  for (const id of [...state.soloIds]) {
    if (!state.layers.some((l) => l.id === id)) state.soloIds.delete(id);
  }
}

export function clearSolo() {
  state.soloIds.clear();
  renderLayerList();
}

let draggedLayerId = null;

export function renderLayerList() {
  el.layerList.innerHTML = '';
  pruneSolo();
  el.layerList.classList.toggle('solo-active', state.soloIds.size > 0);
  document.getElementById('soloBadge')?.classList.toggle('hidden', state.soloIds.size === 0);
  // Display top-most layer first in UI stack
  for (let i = state.layers.length - 1; i >= 0; i--) {
    const layer = state.layers[i];
    const row = document.createElement('div');
    const soloed = state.soloIds.has(layer.id);
    row.className = 'layer-item' + (layer.id === state.selectedLayerId ? ' selected' : '') + (soloed ? ' soloed' : '');
    row.onclick = () => selectLayer(layer.id);

    // Drag a row onto another to change the stacking order
    row.draggable = true;
    row.addEventListener('dragstart', (e) => {
      draggedLayerId = layer.id;
      e.dataTransfer.effectAllowed = 'move';
      e.dataTransfer.setData('text/x-layer-id', layer.id);
      row.classList.add('dragging');
    });
    row.addEventListener('dragend', () => {
      draggedLayerId = null;
      row.classList.remove('dragging');
      el.layerList.querySelectorAll('.drop-above, .drop-below').forEach((r) => r.classList.remove('drop-above', 'drop-below'));
    });
    row.addEventListener('dragover', (e) => {
      if (!draggedLayerId || draggedLayerId === layer.id) return;
      e.preventDefault();
      e.dataTransfer.dropEffect = 'move';
      const above = e.offsetY < row.offsetHeight / 2;
      row.classList.toggle('drop-above', above);
      row.classList.toggle('drop-below', !above);
    });
    row.addEventListener('dragleave', () => row.classList.remove('drop-above', 'drop-below'));
    row.addEventListener('drop', (e) => {
      if (!draggedLayerId) return;
      e.preventDefault();
      e.stopPropagation();
      const above = row.classList.contains('drop-above');
      row.classList.remove('drop-above', 'drop-below');
      moveLayerTo(draggedLayerId, layer.id, above);
    });

    const soloBtn = document.createElement('button');
    soloBtn.className = 'icon-btn solo-btn' + (soloed ? ' active' : '');
    soloBtn.textContent = '◎';
    soloBtn.title = soloed ? 'Stop showing this layer alone' : 'Solo: show only this layer in the preview (export always uses all layers)';
    soloBtn.onclick = (e) => {
      e.stopPropagation();
      if (soloed) state.soloIds.delete(layer.id); else state.soloIds.add(layer.id);
      renderLayerList();
    };

    const visBtn = document.createElement('button');
    visBtn.className = 'icon-btn';
    visBtn.textContent = layer.visible ? '👁' : '🚫';
    visBtn.title = 'Toggle visibility';
    visBtn.onclick = (e) => {
      e.stopPropagation();
      layer.visible = !layer.visible;
      renderLayerList();
      renderStageOverlay();
    };

    const meta = document.createElement('div');
    meta.className = 'layer-meta';
    meta.innerHTML = `<div class="layer-name">${escapeHtml(layer.name)}</div>
      <div class="layer-sub">${escapeHtml(layer.type.toUpperCase())} • ${escapeHtml(curveLabel(layer))}${layer.react && layer.react !== 'mix' ? ` • ${escapeHtml(layer.react)}` : ''}${layer.reactMode && layer.reactMode !== 'level' ? ` • ${escapeHtml(layer.reactMode)}` : ''}</div>`;

    const upBtn = document.createElement('button');
    upBtn.className = 'icon-btn';
    upBtn.textContent = '▲';
    upBtn.disabled = i === state.layers.length - 1;
    upBtn.onclick = (e) => { e.stopPropagation(); moveLayer(layer.id, 1); };

    const dnBtn = document.createElement('button');
    dnBtn.className = 'icon-btn';
    dnBtn.textContent = '▼';
    dnBtn.disabled = i === 0;
    dnBtn.onclick = (e) => { e.stopPropagation(); moveLayer(layer.id, -1); };

    row.append(visBtn, soloBtn, meta, upBtn, dnBtn);
    el.layerList.appendChild(row);
  }
}

// ---------------------------------------------------------------------------
// Inspector
// ---------------------------------------------------------------------------
function syncInspectorTransformValues(layer) {
  if (!layer || layer.id !== state.selectedLayerId) return;
  el.inspX.value = layer.x;
  el.inspY.value = layer.y;
  el.inspW.value = layer.w;
  el.inspH.value = layer.h;
  el.valX.textContent = `${Math.round(layer.x * 100)}%`;
  el.valY.textContent = `${Math.round(layer.y * 100)}%`;
  el.valW.textContent = `${Math.round(layer.w * 100)}%`;
  el.valH.textContent = `${Math.round(layer.h * 100)}%`;
}

function addField(parent, labelText, inputEl, full = false) {
  const wrap = document.createElement('div');
  wrap.className = 'field' + (full ? ' full' : '');
  const lbl = document.createElement('label');
  lbl.textContent = labelText;
  if (inputEl.type === 'range') {
    // Live value readout next to every slider
    const val = document.createElement('span');
    val.className = 'val';
    const decimals = (String(inputEl.step).split('.')[1] || '').length;
    const show = () => { val.textContent = Number(inputEl.value).toFixed(decimals); };
    show();
    inputEl.addEventListener('input', show);
    lbl.append(' ', val);
  }
  wrap.append(lbl, inputEl);
  parent.appendChild(wrap);
}

function makeSelect(options, value, onChange) {
  const s = document.createElement('select');
  for (const [val, label] of options) {
    const opt = document.createElement('option');
    opt.value = val;
    opt.textContent = label;
    if (val === value) opt.selected = true;
    s.appendChild(opt);
  }
  s.onchange = () => onChange(s.value);
  return s;
}

function makeColor(value, onChange) {
  const c = document.createElement('input');
  c.type = 'color';
  c.value = value || '#38f2ff';
  c.oninput = () => onChange(c.value);
  return c;
}

function makeRange(min, max, step, value, onChange) {
  const r = document.createElement('input');
  r.type = 'range';
  r.min = min;
  r.max = max;
  r.step = step;
  r.value = value;
  r.oninput = () => onChange(parseFloat(r.value));
  return r;
}

/**
 * Font size slider of a credits card. The lines move closer together to keep the box as it is.
 * The box only grows when even tight lines don't fit (upwards at the bottom of the frame), and
 * goes back to its own size when the slider is moved back.
 */
function makeCreditsFontSize(layer) {
  let own = null; // the box before this slider changed it
  let last = null; // the box as this slider left it
  return makeRange(10, 60, 1, Math.round(creditsLayout(layer).fontSize), (size) => {
    if (!last || layer.h !== last.h || layer.y !== last.y) own = { y: layer.y, h: layer.h };
    layer.fontSize = size;
    const h = Math.max(own.h, creditsMinHeight(size));
    const bottom = Math.max(0.98, own.y + own.h);
    const y = Math.max(Math.min(own.y, 0), Math.min(own.y, bottom - h));
    placeLayer(layer, layer.x, y);
    layer.h = h;
    last = { y, h };
    syncInspectorTransformValues(layer);
    renderStageOverlay();
  });
}

function addNote(container, text) {
  const note = document.createElement('div');
  note.className = 'meta-note';
  note.textContent = text;
  const wrap = document.createElement('div');
  wrap.className = 'field full';
  wrap.appendChild(note);
  container.appendChild(wrap);
}

/** Shown for layers that move along a path (made by Claude). */
function addPathInfo(container, layer) {
  const time = (t) => `${Math.floor(t / 60)}:${String(Math.floor(t % 60)).padStart(2, '0')}`;
  const { path } = layer;
  addNote(container, `Moves during the song: ${path.length} points from ${time(path[0].t)} to ${time(path[path.length - 1].t)}. Moving the layer moves the whole path.`);
  const btn = document.createElement('button');
  btn.textContent = '✕ Remove path';
  btn.title = 'Keep the layer where it is now';
  btn.onclick = () => {
    const pos = currentPosition(layer);
    delete layer.path;
    // Off-screen positions are brought back to where the layer can be reached
    placeLayer(layer, Math.max(-0.4, Math.min(0.95, pos.x)), Math.max(-0.4, Math.min(0.95, pos.y)));
    refreshEditor();
  };
  const wrap = document.createElement('div');
  wrap.className = 'field full';
  wrap.appendChild(btn);
  container.appendChild(wrap);
}

/**
 * Small graph for the floor grid's depth colours. X: depth from the horizon (left) to the front
 * (right). Y: how much of the front colour is used (bottom = back colour, top = front colour).
 * Drag points up/down (or across to paint); double-click resets to a straight blend.
 * A colour strip under the graph previews the result.
 */
function makeDepthCurve(layer) {
  const W = 560;
  const H = 210;
  const PAD = { l: 14, r: 14, t: 12, b: 52 };
  const plotW = W - PAD.l - PAD.r;
  const plotH = H - PAD.t - PAD.b;
  const canvas = document.createElement('canvas');
  canvas.width = W;
  canvas.height = H;
  canvas.className = 'curve-graph';
  canvas.style.aspectRatio = `${W} / ${H}`;
  canvas.title = 'Left = far (horizon), right = near (front). Up = front color, down = back color. Drag points; double-click to reset.';
  const g = canvas.getContext('2d');
  if (!Array.isArray(layer.depthCurve) || layer.depthCurve.length !== DEFAULT_DEPTH_CURVE.length) {
    layer.depthCurve = [...DEFAULT_DEPTH_CURVE];
  }
  const n = layer.depthCurve.length;
  const xOf = (i) => PAD.l + (i / (n - 1)) * plotW;
  const yOf = (v) => PAD.t + (1 - v) * plotH;

  function redraw() {
    g.clearRect(0, 0, W, H);
    g.fillStyle = '#070a12';
    g.fillRect(PAD.l, PAD.t, plotW, plotH);
    g.strokeStyle = 'rgba(164, 177, 212, 0.2)';
    g.setLineDash([4, 4]);
    g.beginPath();
    g.moveTo(PAD.l, yOf(0.5));
    g.lineTo(PAD.l + plotW, yOf(0.5));
    g.stroke();
    g.setLineDash([]);
    // curve
    g.beginPath();
    for (let x = 0; x <= plotW; x += 2) {
      const y = yOf(depthCurveAt(layer.depthCurve, x / plotW));
      if (x === 0) g.moveTo(PAD.l + x, y); else g.lineTo(PAD.l + x, y);
    }
    g.strokeStyle = '#ff47b8';
    g.lineWidth = 2.5;
    g.stroke();
    layer.depthCurve.forEach((v, i) => {
      g.beginPath();
      g.arc(xOf(i), yOf(v), 7, 0, Math.PI * 2);
      g.fillStyle = '#ffb838';
      g.fill();
    });
    // colour strip preview: horizon → front
    const front = layer.accent || '#38f2ff';
    const back = layer.accent2 || '#ff47b8';
    for (let x = 0; x < plotW; x += 2) {
      const k = depthCurveAt(layer.depthCurve, x / plotW);
      g.fillStyle = mixColors(back, front, k);
      g.fillRect(PAD.l + x, H - 34, 2, 18);
    }
    g.fillStyle = '#6e7da6';
    g.font = '15px Consolas, monospace';
    g.textBaseline = 'top';
    g.textAlign = 'left';
    g.fillText('far (horizon)', PAD.l, H - 14);
    g.textAlign = 'right';
    g.fillText('near (front)', PAD.l + plotW, H - 14);
  }

  let dragging = false;
  const point = (e) => {
    const r = canvas.getBoundingClientRect();
    return { x: ((e.clientX - r.left) / r.width) * W, y: ((e.clientY - r.top) / r.height) * H };
  };
  const nearest = (x) => Math.max(0, Math.min(n - 1, Math.round(((x - PAD.l) / plotW) * (n - 1))));
  const paint = (e) => {
    const p = point(e);
    const v = Math.max(0, Math.min(1, 1 - (p.y - PAD.t) / plotH));
    layer.depthCurve = [...layer.depthCurve];
    layer.depthCurve[nearest(p.x)] = Math.round(v * 100) / 100;
    redraw();
  };
  canvas.addEventListener('pointerdown', (e) => { dragging = true; canvas.setPointerCapture(e.pointerId); paint(e); });
  canvas.addEventListener('pointermove', (e) => { if (dragging) paint(e); });
  canvas.addEventListener('pointerup', () => { dragging = false; });
  canvas.addEventListener('dblclick', () => { layer.depthCurve = [...DEFAULT_DEPTH_CURVE]; redraw(); });
  redraw();
  return { element: canvas, redraw };
}

/** Mix two '#rrggbb' colours (k = 0 → a, 1 → b). */
function mixColors(a, b, k) {
  const pa = parseInt(String(a).slice(1), 16);
  const pb = parseInt(String(b).slice(1), 16);
  const ch = (sh) => Math.round(((pa >> sh) & 255) * (1 - k) + ((pb >> sh) & 255) * k);
  return `rgb(${ch(16)}, ${ch(8)}, ${ch(0)})`;
}

/** "Floor Reflection" card: a mirrored, fading copy of the layer below it or below the horizon. */
function renderReflectionFields(layer) {
  const card = document.getElementById('inspReflectCard');
  const box = document.getElementById('inspReflectFields');
  box.innerHTML = '';
  card.classList.toggle('hidden', layer.type === 'backdrop');
  if (layer.type === 'backdrop') return;

  const on = document.createElement('input');
  on.type = 'checkbox';
  on.checked = Boolean(layer.reflect);
  on.onchange = () => { layer.reflect = on.checked; renderReflectionFields(layer); };
  addField(box, 'Reflect on the floor', on, true);
  if (!layer.reflect) return;

  addField(box, 'Mirror At', makeSelect([
    ['bottom', 'Its bottom edge (stands on the floor)'],
    ['horizon', 'The horizon (floats in the sky)']
  ], layer.reflectMode || 'bottom', (v) => { layer.reflectMode = v; }), true);
  addField(box, 'Strength', makeRange(0, 1, 0.05, layer.reflectStrength ?? 0.35, (v) => { layer.reflectStrength = v; }));
  addField(box, 'Fade Length', makeRange(0.02, 1, 0.01, layer.reflectFade ?? 0.35, (v) => { layer.reflectFade = v; }));
  addField(box, 'Squash', makeRange(0.2, 1, 0.05, layer.reflectSquash ?? 0.7, (v) => { layer.reflectSquash = v; }));
  addField(box, 'Blur', makeRange(0, 12, 0.5, layer.reflectBlur ?? 2, (v) => { layer.reflectBlur = v; }));
}

/** File-name friendly version of a layer name. */
function fileSlug(text) {
  return String(text || 'sprite')
    .normalize('NFD').replace(/[̀-ͯ]/g, '')
    .replace(/\(sequence\)/i, '')
    .trim().replace(/[^a-zA-Z0-9]+/g, '_').replace(/^_+|_+$/g, '').slice(0, 40) || 'sprite';
}

/**
 * Write a layer's custom art (pixel art or SVG frames) into media/sprites as normal image
 * files: one frame → name.png / name.svg, several → name_01, name_02 … (an image sequence).
 * Pixel art is saved 8× larger with hard pixels so it stays sharp anywhere.
 */
async function saveCustomArt(layer) {
  if (!window.studioAPI?.importSprite) {
    setStatus('Saving sprites needs the Electron app.', 'err');
    return;
  }
  const base = fileSlug(layer.name);
  const files = [];
  if (layer.type === 'sprite' && layer.pixelArt) {
    const art = pixelArtFrames(layer.pixelArt);
    for (const frame of art.frames) {
      const big = document.createElement('canvas');
      big.width = frame.width * 8;
      big.height = frame.height * 8;
      const g = big.getContext('2d');
      g.imageSmoothingEnabled = false;
      g.drawImage(frame, 0, 0, big.width, big.height);
      const blob = await new Promise((resolve) => big.toBlob(resolve, 'image/png'));
      files.push({ ext: 'png', data: await blob.arrayBuffer() });
    }
  } else if (Array.isArray(layer.svgFrames)) {
    for (const raw of layer.svgFrames) {
      const { svg, error } = normalizeSvg(raw);
      if (!error) files.push({ ext: 'svg', data: new TextEncoder().encode(svg) });
    }
  }
  if (files.length === 0) return;

  const saved = [];
  for (let i = 0; i < files.length; i++) {
    const name = files.length === 1 ? `${base}.${files[i].ext}` : `${base}_${String(i + 1).padStart(2, '0')}.${files[i].ext}`;
    const res = await window.studioAPI.importSprite(name, files[i].data);
    saved.push(res.name);
  }
  setStatus(files.length === 1
    ? `Saved ${saved[0]} to media/sprites — usable as an image sprite or a song's Game Sprite.`
    : `Saved ${saved.length} frames (${saved[0]} …) to media/sprites — use them as an image sequence.`);
}

function addCustomArtButtons(container, layer, onRemove) {
  const wrap = document.createElement('div');
  wrap.className = 'field full layout-row';
  const save = document.createElement('button');
  save.textContent = '💾 Save to sprites folder';
  save.title = 'Write this art into media/sprites as image files';
  save.onclick = () => saveCustomArt(layer).catch((err) => setStatus(`Could not save: ${err.message}`, 'err'));
  wrap.appendChild(save);
  if (onRemove) {
    const remove = document.createElement('button');
    remove.textContent = '✕ Remove custom art';
    remove.title = 'Go back to the built-in sprite';
    remove.onclick = onRemove;
    wrap.appendChild(remove);
  }
  container.appendChild(wrap);
}

/** "diamond_tone_00012.png" → "diamond_tone_" (null if the name has no frame number). */
function framePrefix(name) {
  const m = /^(.*?)(\d+)\.[^.]+$/.exec(name);
  return m ? m[1] : null;
}

/**
 * Image sequences found in media/sprites. Two kinds, each needing 2+ frames:
 *  - numbered files sharing a name, e.g. diamond_tone_00000.png … (key "folder|diamond_tone_")
 *  - a whole sub-folder of images (key "folder|*")
 */
function sequenceFolders() {
  const groups = new Map();
  const add = (key, label) => {
    const g = groups.get(key) || { folder: key, label, count: 0 };
    g.count++;
    groups.set(key, g);
  };
  for (const sp of state.media.sprites) {
    const prefix = framePrefix(sp.name);
    if (prefix !== null) add(`${sp.folder}|${prefix}`, `${sp.folder ? `${sp.folder}/` : ''}${prefix}###`);
    if (sp.folder) add(`${sp.folder}|*`, `${sp.folder}/ (whole folder)`);
  }
  return [...groups.values()]
    .filter((g) => g.count >= 2)
    .map((g) => ({ ...g, folder: g.folder, label: g.label }))
    .sort((a, b) => a.label.localeCompare(b.label));
}

/** Frame URLs of a sequence (see sequenceFolders), in natural name order (2 before 10). */
export function sequenceUrlsIn(key) {
  if (!key) return [];
  // Older layouts stored just a folder name
  const [folder, prefix = '*'] = key.includes('|') ? key.split('|') : [key, '*'];
  return state.media.sprites
    .filter((sp) => sp.folder === folder && (prefix === '*' || framePrefix(sp.name) === prefix))
    .sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: 'base' }))
    .map((sp) => sp.url);
}

/** Re-read the frame lists of sequence layers after the sprites folder changed. */
export function refreshSequenceLayers() {
  for (const layer of state.layers) {
    if (layer.type === 'image-sprite' && layer.source === 'sequence' && layer.sequenceFolder) {
      const urls = sequenceUrlsIn(layer.sequenceFolder);
      if (urls.length) layer.sequenceUrls = urls;
    }
  }
}

/** [url, label] pairs for every image in media/sprites. */
export function spriteOptions() {
  return state.media.sprites.map((sp) => [sp.url, sp.folder ? `${sp.folder}/${sp.name}` : sp.name]);
}

function addStarFields(container, layer, maxStars) {
  addField(container, 'Star Count', makeRange(0, maxStars, 10, layer.stars ?? 160, (v) => { layer.stars = v; }));
  addField(container, 'Star Color', makeColor(layer.starColor || '#ffffff', (v) => { layer.starColor = v; }));
  addField(container, 'Fly Speed', makeRange(0, 1, 0.01, layer.starSpeed ?? 0.08, (v) => { layer.starSpeed = v; }));
  addField(container, 'Speed-up on Beat', makeRange(0, 6, 0.1, layer.starReact ?? 1, (v) => { layer.starReact = v; }));
  addField(container, 'Twinkle & Blink', makeRange(0, 1, 0.05, layer.twinkle ?? 0.35, (v) => { layer.twinkle = v; }), true);
}

export function renderInspector() {
  const layer = getSelectedLayer();
  if (!layer) {
    el.noLayerSelected.classList.remove('hidden');
    el.inspectorBody.classList.add('hidden');
    return;
  }
  el.noLayerSelected.classList.add('hidden');
  el.inspectorBody.classList.remove('hidden');

  el.inspLayerTypeTitle.textContent = `${layer.type.toUpperCase()} LAYER`;
  el.inspName.value = layer.name;
  syncInspectorTransformValues(layer);
  el.inspOpacity.value = layer.opacity;
  el.valOpacity.textContent = `${Math.round(layer.opacity * 100)}%`;
  el.inspBlend.value = layer.blend || 'source-over';
  refreshCurveEditor();
  el.inspScaleReact.value = layer.scaleReact;
  el.valScaleReact.textContent = Number(layer.scaleReact).toFixed(2);
  el.inspHop.value = layer.hop;
  el.valHop.textContent = `${layer.hop}px`;
  el.inspGlow.value = layer.glow;
  el.valGlow.textContent = `${layer.glow}px`;
  el.inspTilt.value = layer.tilt;
  el.valTilt.textContent = `${layer.tilt}°`;
  el.inspGlowAuto.checked = !layer.glowColor;
  el.inspGlowColor.value = glowColorFor(layer);
  el.inspGlowColor.disabled = !layer.glowColor;

  renderReflectionFields(layer);

  const container = el.inspTypeSpecificFields;
  container.innerHTML = '';
  if (layer.path?.length) addPathInfo(container, layer);

  if (layer.type === 'backdrop') {
    addField(container, 'Style', makeSelect([
      ['copper-grid', 'Amiga Copper + Grid'],
      ['copper-bars', 'Copper Bars + Stars'],
      ['synth-grid', 'Synthwave Grid + Stars'],
      ['stars-only', 'Deep CRT Starfield']
    ], layer.style, (v) => { layer.style = v; }), true);
    addField(container, 'Top Color', makeColor(layer.colorA, (v) => { layer.colorA = v; }));
    addField(container, 'Bottom Color', makeColor(layer.colorB, (v) => { layer.colorB = v; }));
    const depthChk = document.createElement('input');
    depthChk.type = 'checkbox';
    depthChk.checked = Boolean(layer.gridDepthColors);
    depthChk.onchange = () => { layer.gridDepthColors = depthChk.checked; renderInspector(); };
    const accentRow = document.createElement('div');
    accentRow.className = 'layout-row';
    const depthLabel = document.createElement('label');
    depthLabel.className = 'batch-check';
    depthLabel.append(depthChk, ' Depth colors');
    accentRow.append(makeColor(layer.accent, (v) => { layer.accent = v; depthCurveWidget?.redraw(); }), depthLabel);
    addField(container, layer.gridDepthColors ? 'Grid Color (front)' : 'Grid Accent', accentRow, true);
    let depthCurveWidget = null;
    if (layer.gridDepthColors) {
      addField(container, 'Grid Color (back)', makeColor(layer.accent2 || '#ff47b8', (v) => { layer.accent2 = v; depthCurveWidget?.redraw(); }));
      depthCurveWidget = makeDepthCurve(layer);
      addField(container, 'Front ↔ back blend by depth', depthCurveWidget.element, true);
    }
    addField(container, 'Grid Brightness', makeRange(0.2, 3, 0.05, layer.gridBrightness ?? 1, (v) => { layer.gridBrightness = v; }));
    addField(container, 'Line Width', makeRange(0.5, 8, 0.1, layer.gridWidth ?? 1.4, (v) => { layer.gridWidth = v; }));
    addField(container, 'Columns (across)', makeRange(2, 64, 1, layer.gridCols ?? 16, (v) => { layer.gridCols = v; }));
    addField(container, 'Rows (in depth)', makeRange(2, 60, 1, layer.gridRows ?? 14, (v) => { layer.gridRows = v; }));
    const invertChk = document.createElement('input');
    invertChk.type = 'checkbox';
    invertChk.checked = Boolean(layer.gridInvert);
    invertChk.onchange = () => { layer.gridInvert = invertChk.checked; };
    addField(container, 'Invert (solid floor, holes)', invertChk);
    addField(container, 'Grid Speed', makeRange(0, 3, 0.05, layer.gridSpeed ?? 0.9, (v) => { layer.gridSpeed = v; }));
    addField(container, 'Grid Distance Fade', makeRange(0, 1, 0.05, layer.gridFade ?? 0.85, (v) => { layer.gridFade = v; }));
    addField(container, 'Horizon Haze', makeRange(0, 1, 0.05, layer.haze ?? 0.7, (v) => { layer.haze = v; }));
    addField(container, 'Haze Color', makeColor(layer.hazeColor || '#3a2a6e', (v) => { layer.hazeColor = v; }));
    addStarFields(container, layer, 400);
  } else if (layer.type === 'starfield') {
    addStarFields(container, layer, 600);
    addField(container, 'Star Size', makeRange(0.3, 4, 0.1, layer.starSize ?? 1, (v) => { layer.starSize = v; }));
    addField(container, 'Warp Streaks', makeRange(0, 1, 0.05, layer.streak ?? 0, (v) => { layer.streak = v; }));
    addField(container, 'Vanish Point X', makeRange(-0.5, 0.5, 0.01, layer.vpX ?? 0, (v) => { layer.vpX = v; }));
    addField(container, 'Vanish Point Y', makeRange(-0.5, 0.5, 0.01, layer.vpY ?? 0, (v) => { layer.vpY = v; }));
  } else if (layer.type === 'smoke') {
    addField(container, 'Smoke Color', makeColor(layer.colorA, (v) => { layer.colorA = v; }));
    addField(container, 'Density', makeRange(0, 1, 0.02, layer.density ?? 0.45, (v) => { layer.density = v; }));
    addField(container, 'Drift Speed', makeRange(0, 0.3, 0.005, layer.smokeSpeed ?? 0.04, (v) => { layer.smokeSpeed = v; }));
    addField(container, 'Puff Size', makeRange(0.3, 3, 0.05, layer.smokeScale ?? 1, (v) => { layer.smokeScale = v; }));
    addField(container, 'Pulse with Music', makeRange(0, 2, 0.05, layer.smokeReact ?? 0.6, (v) => { layer.smokeReact = v; }), true);
  } else if (layer.type === 'superscope') {
    const presetOpts = Object.entries(SUPERSCOPE_PRESETS).map(([k, p]) => [k, p.label]);
    presetOpts.push(['custom', 'Custom Formula']);
    addField(container, 'Superscope Preset', makeSelect(presetOpts, layer.preset || 'custom', (v) => {
      layer.preset = v;
      if (SUPERSCOPE_PRESETS[v]) {
        layer.fx = SUPERSCOPE_PRESETS[v].fx;
        layer.fy = SUPERSCOPE_PRESETS[v].fy;
        if (SUPERSCOPE_PRESETS[v].mode) layer.scopeMode = SUPERSCOPE_PRESETS[v].mode;
        if (SUPERSCOPE_PRESETS[v].points) layer.points = SUPERSCOPE_PRESETS[v].points;
        renderInspector();
      }
    }), true);

    const fxInput = document.createElement('input');
    fxInput.type = 'text';
    fxInput.className = 'formula-box';
    fxInput.value = layer.fx;
    const fyInput = document.createElement('input');
    fyInput.type = 'text';
    fyInput.className = 'formula-box';
    fyInput.value = layer.fy;
    const errNote = document.createElement('div');
    errNote.style.fontSize = '10px';
    errNote.style.fontFamily = 'var(--font-mono)';

    const updateFormulaStatus = () => {
      const res = compileScopeFormula(layer);
      if (res.error) {
        errNote.textContent = `Syntax error: ${res.error}`;
        errNote.style.color = 'var(--red)';
      } else {
        errNote.textContent = 'Vars: t time, i/n 0..1, v wave, b bass, m mid, h treble';
        errNote.style.color = 'var(--green)';
      }
    };

    fxInput.oninput = () => { layer.fx = fxInput.value; layer.preset = 'custom'; updateFormulaStatus(); };
    fyInput.oninput = () => { layer.fy = fyInput.value; layer.preset = 'custom'; updateFormulaStatus(); };
    updateFormulaStatus();

    addField(container, 'x = (formula)', fxInput, true);
    addField(container, 'y = (formula)', fyInput, true);
    const noteWrap = document.createElement('div');
    noteWrap.className = 'field full';
    noteWrap.appendChild(errNote);
    container.appendChild(noteWrap);

    addField(container, 'Render Mode', makeSelect([
      ['lines', 'Vector Lines'],
      ['ribbon', 'Glow Ribbon'],
      ['dots', 'Particle Dots']
    ], layer.scopeMode, (v) => { layer.scopeMode = v; }));
    addField(container, 'Points', makeRange(48, 512, 4, layer.points, (v) => { layer.points = v; }));
    addField(container, 'Line Width', makeRange(1, 8, 0.5, layer.lineWidth, (v) => { layer.lineWidth = v; }));
    addField(container, 'Color A', makeColor(layer.colorA, (v) => { layer.colorA = v; }));
    addField(container, 'Color B', makeColor(layer.colorB, (v) => { layer.colorB = v; }));
  } else if (layer.type === 'spectrum') {
    addField(container, 'Style', makeSelect([
      ['led', 'Segmented LED'],
      ['solid', 'Solid Bars'],
      ['mirror', 'Mirrored Bars']
    ], layer.specMode, (v) => { layer.specMode = v; renderInspector(); }));
    addField(container, 'Bar Count', makeRange(12, 96, 4, layer.barCount, (v) => { layer.barCount = v; }));

    addField(container, 'Color Blend', makeSelect([
      ['smooth', 'Smooth gradient (within each LED)'],
      ['interp', 'Smooth per LED (one blended colour each)'],
      ['zones', 'Hard zones (VU meter)']
    ], layer.colorMode || 'smooth', (v) => { layer.colorMode = v; }), true);
    addField(container, 'Top Color', makeColor(layer.colorB, (v) => { layer.colorB = v; }));
    addField(container, 'Top Starts At', makeRange(0, 1, 0.01, layer.highStart ?? 0.8, (v) => { layer.highStart = v; }));
    addField(container, 'Middle Color', makeColor(layer.colorMid || '#9a7cff', (v) => { layer.colorMid = v; }));
    addField(container, 'Middle Starts At', makeRange(0, 1, 0.01, layer.midStart ?? 0.55, (v) => { layer.midStart = v; }));
    addField(container, 'Bottom Color', makeColor(layer.colorA, (v) => { layer.colorA = v; }));
    addField(container, 'Peak Color', makeColor(layer.peakColor || '#ffffff', (v) => { layer.peakColor = v; }));
    addField(container, 'Peaks', makeSelect([
      ['cap', 'Falling cap'],
      ['led', 'Falling LED'],
      ['off', 'Off']
    ], layer.peakStyle || 'cap', (v) => { layer.peakStyle = v; }));

    if ((layer.specMode || 'led') === 'led') {
      addField(container, 'LED Rows', makeRange(4, 48, 1, layer.ledRows ?? 14, (v) => { layer.ledRows = v; }));
      addField(container, 'LED Gap', makeRange(0.05, 0.8, 0.01, layer.ledGap ?? 0.3, (v) => { layer.ledGap = v; }));
      addField(container, 'Unlit LED Glow', makeRange(0, 0.5, 0.01, layer.unlitAlpha ?? 0.08, (v) => { layer.unlitAlpha = v; }), true);
    }
  } else if (layer.type === 'oscilloscope') {
    addField(container, 'Mode', makeSelect([
      ['phosphor', 'Phosphor Trace'],
      ['filled', 'Filled Wave'],
      ['circle', 'Circular Scope']
    ], layer.oscMode, (v) => { layer.oscMode = v; }));
    addField(container, 'Line Width', makeRange(1, 8, 0.5, layer.lineWidth, (v) => { layer.lineWidth = v; }));
    addField(container, 'Trail (s)', makeRange(0.05, 2.5, 0.05, layer.fadeTime ?? 0.65, (v) => { layer.fadeTime = v; }));
    addField(container, 'Color A', makeColor(layer.colorA, (v) => { layer.colorA = v; }));
    addField(container, 'Color B', makeColor(layer.colorB, (v) => { layer.colorB = v; }));
  } else if (layer.type === 'sprite') {
    const art = layer.pixelArt ? pixelArtFrames(layer.pixelArt) : null;
    if (art) {
      addNote(container, `Custom pixel art: ${art.width}×${art.height} pixels, ${art.frames.length} frame${art.frames.length > 1 ? 's' : ''} at ${art.fps} fps.`);
      if (art.frames.length > 1) {
        addField(container, 'Anim Speed', makeRange(0, 4, 0.05, layer.animSpeed ?? 1, (v) => { layer.animSpeed = v; }), true);
      }
      addCustomArtButtons(container, layer, () => {
        layer.pixelArt = null;
        renderInspector();
      });
    }
    const opts = Object.entries(PIXEL_SPRITE_DEFS).map(([k, s]) => [k, s.label]);
    addField(container, art ? 'Built-in Sprite (replaces custom art)' : 'Pixel Sprite', makeSelect(opts, layer.spriteKey, (v) => {
      layer.spriteKey = v;
      layer.pixelArt = null;
      layer.name = PIXEL_SPRITE_DEFS[v].label;
      renderLayerList();
      renderStageOverlay();
      renderInspector();
    }), true);
  } else if (layer.type === 'image-sprite') {
    addField(container, 'Image Source', makeSelect([
      ['file', 'Single image / GIF / sprite sheet'],
      ['sequence', 'Image sequence (folder of frames)'],
      ['track1', "Track's Game Sprite 1"],
      ['track2', "Track's Game Sprite 2"],
      ['svg', 'Vector art in the layout (SVG)']
    ], layer.source || 'file', (v) => { layer.source = v; renderInspector(); }), true);

    const isSequence = layer.source === 'sequence' || layer.source === 'svg';
    if (!layer.source || layer.source === 'file') {
      const opts = [['', '— Choose from ./media/sprites —'], ...spriteOptions()];
      if (layer.imageUrl && !state.media.sprites.some((s) => s.url === layer.imageUrl)) {
        opts.push([layer.imageUrl, layer.imageName || 'Loaded Image']);
      }
      addField(container, 'Sprite Image', makeSelect(opts, layer.imageUrl || '', (v) => {
        layer.imageUrl = v;
        const found = state.media.sprites.find((s) => s.url === v);
        if (found) {
          layer.imageName = found.name;
          layer.name = found.name;
          renderLayerList();
          renderStageOverlay();
        }
      }), true);
    } else if (layer.source === 'svg') {
      const count = Array.isArray(layer.svgFrames) ? layer.svgFrames.length : 0;
      addNote(container, count
        ? `Vector art stored in this layout: ${count} frame${count > 1 ? 's' : ''}.`
        : 'No vector art yet. Ask Claude for "svgFrames" (Copy for Claude → Import from Claude).');
      if (count) addCustomArtButtons(container, layer, null);
    } else if (isSequence) {
      const folders = sequenceFolders();
      const opts = [['', folders.length ? '— Choose a sequence from ./media/sprites —' : '— No numbered frames found yet —'],
        ...folders.map(({ folder, label, count }) => [folder, `${label} (${count} frames)`])];
      addField(container, 'Frame Sequence', makeSelect(opts, layer.sequenceFolder || '', (v) => {
        layer.sequenceFolder = v;
        layer.sequenceUrls = sequenceUrlsIn(v);
        if (v) {
          const [folder, prefix] = v.split('|');
          const base = prefix && prefix !== '*' ? prefix.replace(/[ ._-]+$/, '') : folder.split('/').pop();
          layer.name = `${base || 'Frames'} (sequence)`;
          renderLayerList();
          renderStageOverlay();
        }
        renderInspector();
      }), true);
      addNote(container, 'Numbered files (frame_001.png, frame_002.png, …) anywhere in media/sprites are detected as a sequence, or use a whole sub-folder. Frames play in number order.');
    } else {
      addNote(container, 'Set the sprite per track in the Song Credits tab. GIF/WebP/APNG animate automatically.');
    }

    addField(container, 'Animation', makeSelect([
      ['steady', 'Steady speed'],
      ['music', 'Driven by the music']
    ], layer.animMode || 'steady', (v) => { layer.animMode = v; }));
    addField(container, 'Anim Speed', makeRange(0, 4, 0.05, layer.animSpeed ?? 1, (v) => { layer.animSpeed = v; }));
    if (!isSequence) {
      addField(container, 'Sheet Columns', makeRange(1, 32, 1, layer.sheetCols ?? 1, (v) => { layer.sheetCols = v; }));
      addField(container, 'Sheet Rows', makeRange(1, 16, 1, layer.sheetRows ?? 1, (v) => { layer.sheetRows = v; }));
      addField(container, 'Sheet Frames (0 = all)', makeRange(0, 128, 1, layer.sheetFrames ?? 0, (v) => { layer.sheetFrames = v; }));
    }
    addField(container, isSequence ? 'Frames per Second' : 'Sheet FPS', makeRange(1, 60, 1, layer.sheetFps ?? 10, (v) => { layer.sheetFps = v; }));

    const crispChk = document.createElement('input');
    crispChk.type = 'checkbox';
    crispChk.checked = Boolean(layer.pixelCrisp);
    crispChk.onchange = () => { layer.pixelCrisp = crispChk.checked; };
    addField(container, 'Crisp Pixels', crispChk);

    const flipChk = document.createElement('input');
    flipChk.type = 'checkbox';
    flipChk.checked = Boolean(layer.flipX);
    flipChk.onchange = () => { layer.flipX = flipChk.checked; };
    addField(container, 'Mirror Horizontally', flipChk);
  } else if (layer.type === 'video') {
    addField(container, 'Clip', makeSelect([
      ['track', "Song's Game Video (Song Credits)"],
      ['file', 'This video file']
    ], layer.source || 'track', (v) => { layer.source = v; renderInspector(); }), true);
    if (layer.source === 'file') {
      const opts = [['', '— Choose from ./media/videos —'],
        ...(state.media.videos || []).map((v) => [v.url, v.folder ? `${v.folder}/${v.name}` : v.name])];
      if (layer.videoUrl && !opts.some(([u]) => u === layer.videoUrl)) opts.push([layer.videoUrl, '(missing file)']);
      addField(container, 'Video File', makeSelect(opts, layer.videoUrl || '', (v) => {
        layer.videoUrl = v;
        const found = (state.media.videos || []).find((x) => x.url === v);
        if (found) {
          layer.name = found.name.replace(/\.[^.]+$/, '');
          renderLayerList();
          renderStageOverlay();
        }
      }), true);
    } else {
      addNote(container, 'Each song uses the clip set as its Game Video in Song Credits (auto-matched from media/videos/<Game name>/).');
    }
    addField(container, 'Fit', makeSelect([
      ['cover', 'Fill box (crop)'],
      ['contain', 'Whole frame (letterbox)'],
      ['stretch', 'Stretch']
    ], layer.fit || 'cover', (v) => { layer.fit = v; }));
    const loopChk = document.createElement('input');
    loopChk.type = 'checkbox';
    loopChk.checked = layer.loop !== false;
    loopChk.onchange = () => { layer.loop = loopChk.checked; };
    addField(container, 'Loop Clip', loopChk);
    addField(container, 'Start At (s)', makeRange(0, 600, 0.5, layer.offset ?? 0, (v) => { layer.offset = v; }));
    addField(container, 'Speed', makeRange(0.25, 4, 0.05, layer.speed ?? 1, (v) => { layer.speed = v; }));
    const crispChk = document.createElement('input');
    crispChk.type = 'checkbox';
    crispChk.checked = Boolean(layer.pixelCrisp);
    crispChk.onchange = () => { layer.pixelCrisp = crispChk.checked; };
    addField(container, 'Sharp Pixels', crispChk);
    addField(container, 'Darken', makeRange(0, 0.9, 0.05, layer.darken ?? 0, (v) => { layer.darken = v; }));
    addField(container, 'Blur', makeRange(0, 20, 0.5, layer.blur ?? 0, (v) => { layer.blur = v; }));
    addField(container, 'Saturation', makeRange(0, 2, 0.05, layer.saturation ?? 1, (v) => { layer.saturation = v; }));
    addField(container, 'Tint Color', makeColor(layer.tintColor || '#38f2ff', (v) => { layer.tintColor = v; }));
    addField(container, 'Tint Amount', makeRange(0, 1, 0.05, layer.tintAmount ?? 0, (v) => { layer.tintAmount = v; }));
    addField(container, 'Frame Color', makeColor(layer.frameColor || '#38f2ff', (v) => { layer.frameColor = v; }));
    addField(container, 'Frame Width', makeRange(0, 12, 0.5, layer.frameWidth ?? 0, (v) => { layer.frameWidth = v; }));
    addField(container, 'Rounded Corners', makeRange(0, 40, 1, layer.cornerRadius ?? 0, (v) => { layer.cornerRadius = v; }), true);
  } else if (layer.type === 'title') {
    const pfx = document.createElement('input');
    pfx.type = 'text';
    pfx.value = layer.prefix || '';
    pfx.oninput = () => { layer.prefix = pfx.value; };
    addField(container, 'Banner Prefix', pfx, true);
    addField(container, 'Alignment', makeSelect([
      ['left', 'Left'],
      ['center', 'Center'],
      ['right', 'Right']
    ], layer.align, (v) => { layer.align = v; }));
    addField(container, 'Title Color', makeColor(layer.colorA, (v) => { layer.colorA = v; }));
    addField(container, 'Accent Color', makeColor(layer.colorB, (v) => { layer.colorB = v; }));
  } else if (layer.type === 'credits') {
    addField(container, 'Font Size', makeCreditsFontSize(layer), true);
    addField(container, 'Text Color', makeColor(layer.colorA, (v) => { layer.colorA = v; }));
    addField(container, 'Accent Color', makeColor(layer.colorB, (v) => { layer.colorB = v; }));
    addField(container, 'Card Opacity', makeRange(0, 1, 0.05, layer.bgAlpha, (v) => { layer.bgAlpha = v; }), true);
  }
}

function withSelected(fn) {
  const layer = getSelectedLayer();
  if (layer) fn(layer);
}

function wireInspector() {
  document.querySelectorAll('[data-add-layer]').forEach((btn) => {
    btn.addEventListener('click', () => addLayer(makeLayer(btn.dataset.addLayer)));
  });

  el.inspName.addEventListener('input', () => withSelected((l) => {
    l.name = el.inspName.value;
    renderLayerList();
    renderStageOverlay();
  }));

  for (const [slider, key, valEl, fmt] of [
    [el.inspX, 'x', el.valX, (v) => `${Math.round(v * 100)}%`],
    [el.inspY, 'y', el.valY, (v) => `${Math.round(v * 100)}%`],
    [el.inspW, 'w', el.valW, (v) => `${Math.round(v * 100)}%`],
    [el.inspH, 'h', el.valH, (v) => `${Math.round(v * 100)}%`],
    [el.inspOpacity, 'opacity', el.valOpacity, (v) => `${Math.round(v * 100)}%`],
    [el.inspScaleReact, 'scaleReact', el.valScaleReact, (v) => Number(v).toFixed(2)],
    [el.inspHop, 'hop', el.valHop, (v) => `${v}px`],
    [el.inspGlow, 'glow', el.valGlow, (v) => `${v}px`],
    [el.inspTilt, 'tilt', el.valTilt, (v) => `${v}°`]
  ]) {
    slider.addEventListener('input', () => withSelected((l) => {
      const value = parseFloat(slider.value);
      if (key === 'x') placeLayer(l, value, l.y);
      else if (key === 'y') placeLayer(l, l.x, value);
      else l[key] = value;
      valEl.textContent = fmt(l[key]);
      renderStageOverlay();
    }));
  }

  initCurveEditor(() => renderLayerList());
  el.inspBlend.addEventListener('change', () => withSelected((l) => { l.blend = el.inspBlend.value; }));
  el.inspGlowColor.addEventListener('input', () => withSelected((l) => { l.glowColor = el.inspGlowColor.value; }));
  el.inspGlowAuto.addEventListener('change', () => withSelected((l) => {
    // Auto clears the custom colour; unticking starts from the colour the glow has now
    l.glowColor = el.inspGlowAuto.checked ? '' : glowColorFor(l);
    el.inspGlowColor.disabled = el.inspGlowAuto.checked;
    el.inspGlowColor.value = glowColorFor(l);
  }));

  el.btnDupLayer.addEventListener('click', () => withSelected((l) => {
    const copy = { ...structuredClone(l), id: newLayerId(), name: `${l.name} Copy` };
    placeLayer(copy, Math.min(0.85, l.x + 0.03), Math.min(0.85, l.y + 0.03));
    addLayer(copy);
  }));

  el.btnDelLayer.addEventListener('click', () => withSelected((l) => {
    state.layers = state.layers.filter((x) => x.id !== l.id);
    state.selectedLayerId = state.layers[state.layers.length - 1]?.id || null;
    refreshEditor();
  }));

  el.btnUploadSprite.addEventListener('click', async () => {
    if (!window.studioAPI?.pickSprite) {
      el.spriteFileInput.click();
      return;
    }
    const img = await window.studioAPI.pickSprite();
    if (img) addLayer(makeLayer('image-sprite', { name: img.name, imageName: img.name, imageUrl: img.url }));
  });
  el.spriteFileInput.addEventListener('change', async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    e.target.value = '';
    const img = await importImageFile(file);
    addLayer(makeLayer('image-sprite', { name: img.name, imageName: img.name, imageUrl: img.url }));
  });

  el.chkShowGuides.addEventListener('change', () => {
    state.showGuides = el.chkShowGuides.checked;
    renderStageOverlay();
  });
  el.chkCrtScanlines.addEventListener('change', () => {
    state.crtScanlines = el.chkCrtScanlines.checked;
  });
}

export function wireEditor() {
  wireStage();
  wireInspector();
  emit('editor-ready');
}
