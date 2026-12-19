// Picking layers on the stage by what they actually draw, not by their frame.
//
// Each candidate layer is drawn alone onto a clear offscreen canvas for the current preview
// frame, and the pixels around the pointer are checked. A full-screen sprite with a small
// picture in one corner is only "under the pointer" where its picture is.

import { state, layerPosition } from './state.js';
import { el } from './dom.js';
import { createRuntime, renderScene } from './scene.js';

let pickCtx = null;

function pickContext(w, h) {
  if (!pickCtx) {
    pickCtx = document.createElement('canvas').getContext('2d', { willReadFrequently: true });
  }
  if (pickCtx.canvas.width !== w || pickCtx.canvas.height !== h) {
    pickCtx.canvas.width = w;
    pickCtx.canvas.height = h;
  }
  return pickCtx;
}

/** Layers that are on the stage now (solo shows only the soloed ones, even hidden ones). */
function stageLayers() {
  if (state.soloIds?.size) {
    return state.layers.filter((l) => state.soloIds.has(l.id)).map((l) => (l.visible ? l : { ...l, visible: true }));
  }
  return state.layers.filter((l) => l.visible);
}

/** The pointer as a 0..1 stage position, and the radius as a fraction of stage width/height. */
function stagePoint(clientX, clientY, radiusCssPx) {
  const rect = el.stageOverlay.getBoundingClientRect();
  return {
    px: (clientX - rect.left) / rect.width,
    py: (clientY - rect.top) / rect.height,
    rx: radiusCssPx / rect.width,
    ry: radiusCssPx / rect.height
  };
}

/** Whether the layer's frame comes within the radius of the point. */
function frameNear(l, p) {
  const { x, y } = layerPosition(l, state.live?.lastFrame?.songT ?? 0);
  return p.px >= x - p.rx && p.px <= x + l.w + p.rx && p.py >= y - p.ry && p.py <= y + l.h + p.ry;
}

/** Whether the layer draws a visible pixel within the radius (in canvas pixels) of (cx, cy). */
function drawsNear(layer, cx, cy, r, frame) {
  const ctx = pickContext(el.canvas.width, el.canvas.height);
  renderScene(ctx, createRuntime(), {
    layers: [layer],
    metadata: state.metadata,
    crtScanlines: false,
    transparentBg: true
  }, { ...frame, dt: 0 });
  const x0 = Math.max(0, Math.floor(cx - r));
  const y0 = Math.max(0, Math.floor(cy - r));
  const x1 = Math.min(ctx.canvas.width, Math.ceil(cx + r + 1));
  const y1 = Math.min(ctx.canvas.height, Math.ceil(cy + r + 1));
  if (x1 <= x0 || y1 <= y0) return false;
  const data = ctx.getImageData(x0, y0, x1 - x0, y1 - y0).data;
  const w = x1 - x0;
  const r2 = r * r;
  for (let y = y0; y < y1; y++) {
    for (let x = x0; x < x1; x++) {
      const dx = x - cx;
      const dy = y - cy;
      if (dx * dx + dy * dy > r2) continue;
      if (data[((y - y0) * w + (x - x0)) * 4 + 3] > 20) return true;
    }
  }
  return false;
}

/**
 * Layers around a point on the stage, topmost first:
 *  - `drawn`: layers with a visible pixel within `radiusCssPx` of the pointer
 *  - `frameOnly`: layers whose frame is there but that draw nothing there right now
 */
export function layersAtPoint(clientX, clientY, radiusCssPx = 3) {
  const p = stagePoint(clientX, clientY, radiusCssPx);
  const candidates = stageLayers().filter((l) => frameNear(l, p)).reverse();
  const frame = state.live?.lastFrame;
  if (!frame) return { drawn: candidates, frameOnly: [] };

  const cw = el.canvas.width;
  const ch = el.canvas.height;
  const cx = p.px * cw;
  const cy = p.py * ch;
  const r = Math.max(1, p.rx * cw);
  const drawn = [];
  const frameOnly = [];
  for (const layer of candidates) {
    let hit = false;
    try {
      hit = drawsNear(layer, cx, cy, r, frame);
    } catch {
      hit = true; // If a layer cannot be test-drawn, treat its frame as the hit area
    }
    // Hand back the real layer (solo copies hidden layers as visible)
    const real = state.layers.find((l) => l.id === layer.id) || layer;
    (hit ? drawn : frameOnly).push(real);
  }
  return { drawn, frameOnly };
}
