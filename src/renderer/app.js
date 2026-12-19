// Entry point: wires all modules together and runs the live preview loop.

import { state } from './state.js';
import { el } from './dom.js';
import { FFT_SIZE, createAnalysisState, analyzeWindow, decayAnalysis } from './analysis.js';
import { createRuntime, renderScene, videoUrlFor } from './scene.js';
import { pauseUnusedPreviewVideos } from './video.js';
import { wireTransport, sampleLiveAudio, filePlaybackTime, songPosition, updateTransportUI, updateSeekUI } from './audio-engine.js';
import { wireEditor, refreshEditor, clearSolo, updatePathBoxes } from './editor.js';
import { initCredits } from './credits.js';
import { initMedia } from './media.js';
import { initLayouts } from './layouts.js';
import { initExporter } from './exporter.js';
import { initBatch } from './batch.js';
import { initReset } from './reset.js';
import { initSources } from './sources.js';
import { initClaudeBridge } from './claude-bridge.js';
import { initHistory } from './history.js';

// ---------------------------------------------------------------------------
// Live preview loop
// ---------------------------------------------------------------------------
const previewCtx = el.canvas.getContext('2d', { alpha: false });
const liveRuntime = createRuntime();
const liveAnalysis = createAnalysisState();
const liveSamples = new Float32Array(FFT_SIZE);
// Shared with the editor's response-curve graph (live spectrum + layer meters)
state.live = { analysis: liveAnalysis, runtime: liveRuntime };

let lastWallMs = null;
let previewClock = 0;

function updateMeters(bands) {
  el.meterSub.style.width = `${Math.round(bands.sub * 100)}%`;
  el.meterLowMid.style.width = `${Math.round(bands.lowMid * 100)}%`;
  el.meterHighMid.style.width = `${Math.round(bands.highMid * 100)}%`;
  el.meterTreble.style.width = `${Math.round(bands.treble * 100)}%`;
  el.meterFull.style.width = `${Math.round(bands.full * 100)}%`;
}

function tick(nowMs) {
  requestAnimationFrame(tick);
  const dt = lastWallMs === null ? 1 / 60 : Math.min(0.1, Math.max(0, (nowMs - lastWallMs) / 1000));
  lastWallMs = nowMs;

  // The exporter draws its own progress preview onto the canvas while it runs
  if (state.isExporting) {
    pauseUnusedPreviewVideos(new Set());
    return;
  }

  if (sampleLiveAudio(liveSamples)) {
    analyzeWindow(liveAnalysis, liveSamples, dt);
  } else {
    decayAnalysis(liveAnalysis, dt);
  }

  // While a file plays, scene time follows the song position (exactly what the export uses);
  // otherwise it keeps running so animations stay alive while editing.
  const fileTime = filePlaybackTime();
  previewClock = fileTime !== null ? fileTime : previewClock + dt;

  // Solo: show only the soloed layers (even hidden ones) — preview only
  const scene = state.soloIds.size
    ? {
      layers: state.layers.filter((l) => state.soloIds.has(l.id)).map((l) => (l.visible ? l : { ...l, visible: true })),
      metadata: state.metadata,
      crtScanlines: state.crtScanlines
    }
    : state;
  // Song analysis (percussive / harmonic / centre) while the analysed song is playing
  const sources = fileTime !== null && state.sourceTimeline && state.sourceTrackKey === state.track?.key
    ? { timeline: state.sourceTimeline, t: fileTime }
    : null;
  // Layer paths follow the song position, so they also stand still while the song is paused
  const frame = { t: previewClock, songT: songPosition() ?? previewClock, dt, analysis: liveAnalysis, isExport: false, sources };
  renderScene(previewCtx, liveRuntime, scene, frame);
  // Kept for picking layers by their pixels on the stage (pick.js)
  state.live.lastFrame = frame;
  updatePathBoxes();
  pauseUnusedPreviewVideos(new Set(state.layers
    .filter((l) => l.visible && l.type === 'video')
    .map((l) => videoUrlFor(l, state.metadata))));
  updateMeters(liveAnalysis.bands);
  updateSeekUI();
}

// ---------------------------------------------------------------------------
// Panel tabs
// ---------------------------------------------------------------------------
function wireTabs(attr, panels) {
  const buttons = document.querySelectorAll(`[${attr}]`);
  buttons.forEach((btn) => {
    btn.addEventListener('click', () => {
      buttons.forEach((b) => b.classList.toggle('active', b === btn));
      const tab = btn.getAttribute(attr);
      for (const [name, id] of Object.entries(panels)) {
        document.getElementById(id).classList.toggle('hidden', name !== tab);
      }
    });
  });
}

// ---------------------------------------------------------------------------
// Bootstrap
// ---------------------------------------------------------------------------
async function main() {
  wireTabs('data-left-tab', { layers: 'leftTabLayers', media: 'leftTabMedia' });
  wireTabs('data-right-tab', { inspector: 'rightTabInspector', credits: 'rightTabCredits' });

  wireTransport();
  wireEditor();
  document.getElementById('soloBadge').addEventListener('click', clearSolo);
  initExporter();
  initBatch();
  initReset();
  initSources();
  initClaudeBridge();
  refreshEditor();
  updateTransportUI();
  requestAnimationFrame(tick);

  await initCredits();
  await initMedia();
  await initLayouts();
  // After the last session is restored, so undo starts from what you see
  initHistory();
}

main().catch((err) => {
  console.error(err);
  el.statusLeft.textContent = `Startup error: ${err.message}`;
  el.statusLeft.className = 'status-err';
});
