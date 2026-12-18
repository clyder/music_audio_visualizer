// Song credits / metadata, the YouTube description helper, and per-track credit memory.
//
// Credits typed for a track are saved to media/track-info.json (keyed by the track's path),
// and restored automatically next time that track is loaded.

import { state } from './state.js';
import { el, on, prettifyFilename } from './dom.js';
import { spriteOptions } from './editor.js';

const FIELDS = [
  [el.metaTrackName, 'trackName'],
  [el.metaGame, 'game'],
  [el.metaComposer, 'composer'],
  [el.metaSystemYear, 'systemYear'],
  [el.metaOriginalLink, 'originalLink'],
  [el.metaRemixer, 'remixer']
];

let trackInfo = {};
let saveTimer = null;

function guessSystem(text) {
  const s = String(text).toLowerCase();
  if (/(^|[^a-z0-9])c64([^a-z0-9]|$)|commodore.?64/.test(s)) return 'Commodore 64';
  if (/amiga/.test(s)) return 'Commodore Amiga';
  return '';
}

export function buildYouTubeCreditsText() {
  const m = state.metadata;
  return [
    `Track: ${m.trackName || 'Untitled'}`,
    `Game: ${m.game || 'N/A'}`,
    `Original Composer: ${m.composer || 'N/A'}`,
    `System / Year: ${m.systemYear || 'Commodore 64 / Amiga'}`,
    `Remix / Visualizer: ${m.remixer || 'SID & Paula Studio'}`,
    ...(m.originalLink ? [`Original tune: ${m.originalLink}`] : []),
    '',
    'Created with SID & Paula Studio (C64 / Amiga Music Visualizer)'
  ].join('\n');
}

export function syncMetadataInputs() {
  for (const [input, key] of FIELDS) input.value = state.metadata[key] || '';
  el.youtubeCreditsPreview.value = buildYouTubeCreditsText();
  renderSpriteSlots();
}

/**
 * Set some credit fields from outside the form (e.g. imported from Claude). Updates the form,
 * and saves them for the loaded song unless { save: false }.
 */
export function applyCredits(partial, { save = true } = {}) {
  for (const key of ['trackName', 'game', 'composer', 'systemYear', 'remixer', 'originalLink', 'sprite1', 'sprite2', 'video1']) {
    if (typeof partial?.[key] === 'string') state.metadata[key] = partial[key];
  }
  syncMetadataInputs();
  if (save) scheduleSave();
}

function scheduleSave() {
  const track = state.track;
  if (!track || !window.studioAPI?.trackInfo) return;
  clearTimeout(saveTimer);
  el.metaSavedNote.textContent = 'Saving…';
  saveTimer = setTimeout(async () => {
    const info = { ...state.metadata };
    trackInfo[track.key] = info;
    try {
      await window.studioAPI.trackInfo.write(track.key, info);
      el.metaSavedNote.textContent = `✓ Saved for ${track.name}`;
    } catch (err) {
      el.metaSavedNote.textContent = `Could not save: ${err.message}`;
    }
  }, 600);
}

const normalize = (s) => String(s || '').toLowerCase().replace(/[^a-z0-9]/g, '');

/**
 * Sprites whose folder or file name appears in the track/game name, e.g.
 * media/sprites/Turbo Outrun/car.gif for "Turbo_Outrun_c64_(Cover).mp3".
 */
function matchSprites(track, game) {
  return matchMedia(state.media.sprites, track, game);
}

/** Gameplay clips in media/videos whose folder or file name matches the song or game. */
function matchVideos(track, game) {
  return matchMedia(state.media.videos || [], track, game);
}

/** Files whose top folder (best) or file name appears in the track / game name. */
function matchMedia(files, track, game) {
  const haystack = normalize(`${track.name} ${game}`);
  const scored = [];
  for (const sp of files) {
    const folder = normalize(sp.folder.split('/')[0]);
    const file = normalize(sp.name.replace(/\.[^.]+$/, ''));
    if (folder.length >= 4 && haystack.includes(folder)) scored.push([0, sp]);
    else if (file.length >= 5 && haystack.includes(file)) scored.push([1, sp]);
  }
  scored.sort((a, b) => a[0] - b[0] || a[1].relPath.localeCompare(b[1].relPath));
  return scored.map(([, sp]) => sp.url);
}

/**
 * Credits for a track without loading it: what was saved for it, otherwise defaults from the
 * file name. Sprites are auto-matched from media/sprites when none are set.
 * `channelCredit` fills the remix/channel field for tracks that have never been saved.
 */
export function creditsForTrack(track, channelCredit = state.metadata.remixer) {
  const saved = trackInfo[track.key];
  const blank = { originalLink: '', sprite1: '', sprite2: '', video1: '' };
  const meta = saved
    ? { trackName: prettifyFilename(track.name), game: '', composer: '', systemYear: '', remixer: channelCredit, ...blank, ...saved }
    : {
      trackName: prettifyFilename(track.name),
      game: '',
      composer: '',
      systemYear: guessSystem(track.key),
      // The channel credit usually stays the same from track to track
      remixer: channelCredit,
      ...blank
    };
  if (!meta.sprite1 && !meta.sprite2) {
    const [a = '', b = ''] = matchSprites(track, meta.game);
    meta.sprite1 = a;
    meta.sprite2 = b;
  }
  if (!meta.video1) meta.video1 = matchVideos(track, meta.game)[0] || '';
  return meta;
}

/** Whether credits were ever saved for this track. */
export function hasSavedCredits(track) {
  return Boolean(trackInfo[track.key]);
}

function applyTrackCredits(track) {
  state.metadata = creditsForTrack(track);
  el.metaSavedNote.textContent = hasSavedCredits(track)
    ? `Credits restored for ${track.name}`
    : 'New track — credits you type here are remembered.';
  syncMetadataInputs();
}

function renderSpriteSlots() {
  const videoOptions = (state.media.videos || []).map((v) => [v.url, v.folder ? `${v.folder}/${v.name}` : v.name]);
  for (const [select, key, choices] of [
    [el.metaSprite1, 'sprite1', spriteOptions()],
    [el.metaSprite2, 'sprite2', spriteOptions()],
    [el.metaVideo1, 'video1', videoOptions]
  ]) {
    const current = state.metadata[key] || '';
    select.innerHTML = '';
    const options = [['', '— None —'], ...choices];
    if (current && !options.some(([url]) => url === current)) options.push([current, '(missing file)']);
    for (const [url, label] of options) {
      const opt = document.createElement('option');
      opt.value = url;
      opt.textContent = label;
      select.appendChild(opt);
    }
    select.value = current;
  }
}

export async function initCredits() {
  if (window.studioAPI?.trackInfo) {
    try {
      trackInfo = (await window.studioAPI.trackInfo.readAll()) || {};
    } catch {
      trackInfo = {};
    }
  }

  for (const [input, key] of FIELDS) {
    input.addEventListener('input', () => {
      state.metadata[key] = input.value;
      el.youtubeCreditsPreview.value = buildYouTubeCreditsText();
      scheduleSave();
    });
  }

  el.btnOpenOriginalLink.addEventListener('click', () => {
    const url = (state.metadata.originalLink || '').trim();
    if (url) window.studioAPI?.openLink?.(url);
  });

  el.btnCopyYouTubeCredits.addEventListener('click', async () => {
    try {
      await navigator.clipboard.writeText(buildYouTubeCreditsText());
    } catch {
      el.youtubeCreditsPreview.select();
      document.execCommand('copy');
    }
    el.copyCreditsStatus.textContent = '✓ Copied YouTube credits to clipboard!';
    setTimeout(() => { el.copyCreditsStatus.textContent = ''; }, 2800);
  });

  for (const [select, btn, key] of [
    [el.metaSprite1, el.btnPickSprite1, 'sprite1'],
    [el.metaSprite2, el.btnPickSprite2, 'sprite2'],
    [el.metaVideo1, el.btnPickVideo1, 'video1']
  ]) {
    select.addEventListener('change', () => {
      state.metadata[key] = select.value;
      scheduleSave();
    });
    btn.addEventListener('click', async () => {
      const img = key === 'video1' ? await window.studioAPI?.pickVideo?.() : await window.studioAPI?.pickSprite?.();
      if (!img) return;
      state.metadata[key] = img.url;
      renderSpriteSlots();
      scheduleSave();
    });
  }

  on('track-loaded', applyTrackCredits);
  on('media-updated', renderSpriteSlots);
  syncMetadataInputs();
}
