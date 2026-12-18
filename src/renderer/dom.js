// DOM references and small UI helpers shared across modules.

const $ = (id) => {
  const node = document.getElementById(id);
  if (!node) throw new Error(`Missing element #${id}`);
  return node;
};

export const el = {
  canvas: $('visualizerCanvas'),
  stageFrame: $('stageFrame'),
  stageOverlay: $('stageOverlay'),
  audioEl: $('audioElement'),
  btnPlayPause: $('btnPlayPause'),
  btnSynthLoop: $('btnSynthLoop'),
  synthPresetSelect: $('synthPresetSelect'),
  btnLoadAudio: $('btnLoadAudio'),
  audioFileInput: $('audioFileInput'),
  audioSourceBadge: $('audioSourceBadge'),
  masterVol: $('masterVol'),
  exportResSelect: $('exportResSelect'),
  exportFpsSelect: $('exportFpsSelect'),
  exportFormatSelect: $('exportFormatSelect'),
  exportQualitySelect: $('exportQualitySelect'),
  exportAaSelect: $('exportAaSelect'),
  btnExport: $('btnExport'),
  btnBatchExport: $('btnBatchExport'),
  stageResBadge: $('stageResBadge'),
  seekSlider: $('seekSlider'),
  currentTimeText: $('currentTimeText'),
  chkShowGuides: $('chkShowGuides'),
  chkCrtScanlines: $('chkCrtScanlines'),
  layerList: $('layerList'),
  layoutSelect: $('layoutSelect'),
  layoutNameInput: $('layoutNameInput'),
  btnLayoutLoad: $('btnLayoutLoad'),
  btnLayoutLoadSong: $('btnLayoutLoadSong'),
  layoutSongNote: $('layoutSongNote'),
  btnLayoutSave: $('btnLayoutSave'),
  btnLayoutDelete: $('btnLayoutDelete'),
  btnLayoutReset: $('btnLayoutReset'),
  mediaTracksList: $('mediaTracksList'),
  trackFilterInput: $('trackFilterInput'),
  mediaSpritesList: $('mediaSpritesList'),
  mediaExportsList: $('mediaExportsList'),
  btnRefreshMedia: $('btnRefreshMedia'),
  btnUploadSprite: $('btnUploadSprite'),
  spriteFileInput: $('spriteFileInput'),
  noLayerSelected: $('noLayerSelected'),
  inspectorBody: $('inspectorBody'),
  inspLayerTypeTitle: $('inspLayerTypeTitle'),
  btnDupLayer: $('btnDupLayer'),
  btnDelLayer: $('btnDelLayer'),
  inspName: $('inspName'),
  inspX: $('inspX'),
  inspY: $('inspY'),
  inspW: $('inspW'),
  inspH: $('inspH'),
  inspOpacity: $('inspOpacity'),
  inspBlend: $('inspBlend'),
  curveGraph: $('curveGraph'),
  curvePresets: $('curvePresets'),
  curveReadout: $('curveReadout'),
  reactSource: $('reactSource'),
  reactMode: $('reactMode'),
  songPresets: $('songPresets'),
  beatEvery: $('beatEvery'),
  beatEveryRow: $('beatEveryRow'),
  sourceStatusNote: $('sourceStatusNote'),
  inspScaleReact: $('inspScaleReact'),
  inspHop: $('inspHop'),
  inspGlow: $('inspGlow'),
  inspTilt: $('inspTilt'),
  inspGlowColor: $('inspGlowColor'),
  inspGlowAuto: $('inspGlowAuto'),
  valX: $('valX'),
  valY: $('valY'),
  valW: $('valW'),
  valH: $('valH'),
  valOpacity: $('valOpacity'),
  valScaleReact: $('valScaleReact'),
  valHop: $('valHop'),
  valGlow: $('valGlow'),
  valTilt: $('valTilt'),
  inspTypeSpecificFields: $('inspTypeSpecificFields'),
  metaTrackName: $('metaTrackName'),
  metaGame: $('metaGame'),
  metaComposer: $('metaComposer'),
  metaSystemYear: $('metaSystemYear'),
  metaRemixer: $('metaRemixer'),
  metaOriginalLink: $('metaOriginalLink'),
  btnUndo: $('btnUndo'),
  btnRedo: $('btnRedo'),
  btnOpenOriginalLink: $('btnOpenOriginalLink'),
  metaSavedNote: $('metaSavedNote'),
  metaSprite1: $('metaSprite1'),
  metaSprite2: $('metaSprite2'),
  btnPickSprite1: $('btnPickSprite1'),
  btnPickSprite2: $('btnPickSprite2'),
  metaVideo1: $('metaVideo1'),
  btnPickVideo1: $('btnPickVideo1'),
  youtubeCreditsPreview: $('youtubeCreditsPreview'),
  btnCopyYouTubeCredits: $('btnCopyYouTubeCredits'),
  copyCreditsStatus: $('copyCreditsStatus'),
  meterSub: $('meterSub'),
  meterLowMid: $('meterLowMid'),
  meterHighMid: $('meterHighMid'),
  meterTreble: $('meterTreble'),
  meterFull: $('meterFull'),
  statusLeft: $('statusLeft'),
  statusRight: $('statusRight'),
  exportModal: $('exportModal'),
  exportModalTitle: $('exportModalTitle'),
  exportModalTrack: $('exportModalTrack'),
  exportModalSpec: $('exportModalSpec'),
  exportProgressFill: $('exportProgressFill'),
  exportProgressText: $('exportProgressText'),
  exportProgressStats: $('exportProgressStats'),
  btnExportCancel: $('btnExportCancel'),
  btnExportShow: $('btnExportShow'),
  btnExportClose: $('btnExportClose')
};

export function setStatus(msg, level = 'ok') {
  el.statusLeft.textContent = msg;
  el.statusLeft.className = level === 'err' ? 'status-err' : level === 'warn' ? 'status-warn' : 'status-ok';
}

export function formatTime(sec) {
  if (!Number.isFinite(sec) || sec < 0) return '00:00';
  const m = Math.floor(sec / 60);
  const s = Math.floor(sec % 60);
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

export function escapeHtml(s) {
  return String(s).replace(/[&<>"']/g, (ch) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
  }[ch]));
}

/** Turns "Turbo_Outrun_c64_(Cover).mp3" into "Turbo Outrun c64 (Cover)". */
export function prettifyFilename(name) {
  return String(name || '')
    .replace(/\.[^.]+$/, '')
    .replace(/_{3}/g, ' - ')
    .replace(/[_]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

// Minimal event bus so modules can react to each other without import cycles
const listeners = new Map();

export function on(event, fn) {
  if (!listeners.has(event)) listeners.set(event, new Set());
  listeners.get(event).add(fn);
}

export function emit(event, payload) {
  for (const fn of listeners.get(event) || []) fn(payload);
}
