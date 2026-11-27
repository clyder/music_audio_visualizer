// Render queue (batch export).
//
// Workflow: load a song, set up its look, credits and export settings, then "Add current to
// queue". Each queue entry is a full snapshot (song + layers + credits + export settings), so
// every song can look different. "Export queue" renders all unfinished entries in order.
// The queue is saved to media/render-queue.json and survives restarts.

import { state } from './state.js';
import { el, setStatus, formatTime, prettifyFilename } from './dom.js';
import { syncMetadataInputs } from './credits.js';
import { pausePlayback, loadTrack } from './audio-engine.js';
import { applyLayout } from './layouts.js';
import { renderTrackToFile, describeSettings, ExportCancelled } from './exporter.js';

const $ = (id) => document.getElementById(id);
const ui = {};

/** @type {Array<object>} queue entries, see snapshotCurrent() */
let queue = [];
let run = null; // { stopAfter, job } while the queue is exporting
/** Queue entry that was loaded into the editor with ⟲ (adding again updates it) */
let editingId = null;

// ---------------------------------------------------------------------------
// Persistence
// ---------------------------------------------------------------------------
function saveQueue() {
  window.studioAPI?.queue?.write(queue).catch?.(() => {});
}

const isAbsolutePath = (s) => /^[a-zA-Z]:[\\/]|^\\\\/.test(String(s || ''));

async function loadQueue() {
  if (!window.studioAPI?.queue) return;
  try {
    const saved = await window.studioAPI.queue.read();
    queue = Array.isArray(saved) ? saved : [];
  } catch {
    queue = [];
  }
  // URLs of files outside ./media and of dropped files only live for one session
  for (const job of queue) {
    if (job.status === 'running') job.status = 'pending';
    if (job.track.url.startsWith('media://ext/') && isAbsolutePath(job.track.key)) {
      const url = await window.studioAPI.externalUrl?.(job.track.key);
      if (url) job.track.url = url; else job.status = 'missing';
    } else if (job.track.url.startsWith('blob:')) {
      job.status = 'missing';
    }
  }
}

// ---------------------------------------------------------------------------
// Snapshots
// ---------------------------------------------------------------------------
function previewThumbnail(width = 192, height = 108) {
  try {
    const c = document.createElement('canvas');
    c.width = width;
    c.height = height;
    const g = c.getContext('2d');
    g.imageSmoothingQuality = 'high';
    g.drawImage(el.canvas, 0, 0, width, height);
    return c.toDataURL('image/jpeg', 0.75);
  } catch {
    return '';
  }
}

function snapshotCurrent() {
  const duration = Number.isFinite(el.audioEl.duration) ? el.audioEl.duration : null;
  return {
    id: `job-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
    addedAt: new Date().toISOString(),
    track: { ...state.track },
    metadata: { ...state.metadata },
    layers: state.layers.map(({ id: _id, ...rest }) => structuredClone(rest)),
    crtScanlines: state.crtScanlines,
    settings: { ...state.exportSettings },
    duration,
    thumb: previewThumbnail(),
    status: 'pending'
  };
}

function hasCurrentSong() {
  return state.audioMode === 'file' && Boolean(state.track);
}

function addCurrentToQueue() {
  if (!hasCurrentSong()) return;
  const job = snapshotCurrent();

  // Updating the entry that was loaded with ⟲, or a pending entry for the same song?
  let index = queue.findIndex((j) => j.id === editingId && j.track.key === job.track.key);
  if (index < 0) {
    const existing = queue.findIndex((j) => j.track.key === job.track.key && j.status !== 'done');
    if (existing >= 0 && window.confirm(`"${job.metadata.trackName}" is already in the queue.\n\nOK = update that entry with the current settings\nCancel = add it as another entry`)) {
      index = existing;
    }
  }
  if (index >= 0) {
    job.id = queue[index].id;
    queue[index] = job;
    setStatus(`Updated "${job.metadata.trackName}" in the render queue`);
  } else {
    queue.push(job);
    setStatus(`Added "${job.metadata.trackName}" to the render queue (${queue.length})`);
  }
  editingId = job.id;
  saveQueue();
  renderQueue();
}

/** Put a queue entry back into the editor: its song, layers, credits and export settings. */
function loadJobIntoEditor(job) {
  if (job.status === 'missing') return;
  applyLayout({ layers: job.layers, settings: { crtScanlines: job.crtScanlines, export: job.settings } });
  loadTrack(job.track, { autoplay: false });
  state.metadata = { ...job.metadata };
  syncMetadataInputs();
  el.metaSavedNote.textContent = 'Loaded from the render queue.';
  editingId = job.id;
  closeQueue();
  setStatus(`Loaded "${job.metadata.trackName}" from the queue. Change it, then use Batch → Add current to update the entry.`);
}

// ---------------------------------------------------------------------------
// Queue view
// ---------------------------------------------------------------------------
const STATUS_LABEL = {
  pending: 'queued',
  done: '✓ exported',
  failed: '✗ failed',
  cancelled: 'cancelled',
  missing: 'file missing'
};

function renderCurrent() {
  const g = ui.currentThumb.getContext('2d');
  g.fillStyle = '#05070e';
  g.fillRect(0, 0, ui.currentThumb.width, ui.currentThumb.height);
  if (hasCurrentSong()) {
    g.drawImage(el.canvas, 0, 0, ui.currentThumb.width, ui.currentThumb.height);
    ui.currentTitle.textContent = state.metadata.trackName || prettifyFilename(state.track.name);
    const layerCount = state.layers.filter((l) => l.visible).length;
    ui.currentSpec.textContent = `${describeSettings()} • ${layerCount} layers`;
    ui.addCurrent.disabled = false;
    ui.addCurrent.textContent = queue.some((j) => j.id === editingId && j.track.key === state.track.key)
      ? '⟳ Update entry in queue'
      : '＋ Add current to queue';
  } else {
    ui.currentTitle.textContent = 'No song loaded';
    ui.currentSpec.textContent = 'Load a song, set its style, credits and export settings, then add it here.';
    ui.addCurrent.disabled = true;
    ui.addCurrent.textContent = '＋ Add current to queue';
  }
}

function moveJob(index, delta) {
  const target = index + delta;
  if (target < 0 || target >= queue.length) return;
  const [job] = queue.splice(index, 1);
  queue.splice(target, 0, job);
  saveQueue();
  renderQueue();
}

function iconButton(text, title, onClick, disabled = false) {
  const b = document.createElement('button');
  b.className = 'icon-btn';
  b.textContent = text;
  b.title = title;
  b.disabled = disabled;
  b.onclick = onClick;
  return b;
}

function renderQueue() {
  renderCurrent();
  ui.list.innerHTML = '';
  if (queue.length === 0) {
    ui.list.innerHTML = '<div class="media-empty">The queue is empty. Load a song, style it, then click “Add current to queue”.</div>';
  }

  queue.forEach((job, index) => {
    const item = document.createElement('div');
    item.className = 'queue-item' + (job.id === editingId ? ' editing' : '');

    const thumb = document.createElement('img');
    thumb.className = 'queue-thumb';
    if (job.thumb) thumb.src = job.thumb;

    const info = document.createElement('div');
    info.className = 'queue-info';
    const title = document.createElement('div');
    title.className = 'queue-title';
    title.textContent = `${index + 1}. ${job.metadata.trackName || prettifyFilename(job.track.name)}`;
    title.title = job.track.key;
    const sub1 = document.createElement('div');
    sub1.className = 'queue-sub';
    sub1.textContent = [job.metadata.game, job.metadata.systemYear].filter(Boolean).join(' • ') || job.track.name;
    const sub2 = document.createElement('div');
    sub2.className = 'queue-sub';
    const layers = job.layers.filter((l) => l.visible !== false).length;
    sub2.textContent = `${describeSettings(job.settings)} • ${layers} layers${job.duration ? ` • ${formatTime(job.duration)}` : ''}`;
    if (job.result?.filename) sub2.textContent += ` • ${job.result.filename}`;
    if (job.error) sub2.textContent += ` • ${job.error}`;
    info.append(title, sub1, sub2);

    const tag = document.createElement('span');
    tag.className = `batch-tag ${job.status === 'done' ? 'done' : job.status}`;
    tag.textContent = STATUS_LABEL[job.status] || job.status;

    const actions = document.createElement('div');
    actions.className = 'queue-actions';
    actions.append(
      iconButton('▲', 'Move up', () => moveJob(index, -1), index === 0),
      iconButton('▼', 'Move down', () => moveJob(index, 1), index === queue.length - 1),
      iconButton('⟲', 'Load into the editor to change it', () => loadJobIntoEditor(job), job.status === 'missing'),
      iconButton('↻', 'Export this entry again next time', () => { job.status = 'pending'; delete job.result; delete job.error; saveQueue(); renderQueue(); }, job.status === 'pending' || job.status === 'missing'),
      iconButton('✕', 'Remove from queue', () => {
        queue.splice(index, 1);
        if (editingId === job.id) editingId = null;
        saveQueue();
        renderQueue();
      })
    );
    actions.lastChild.style.color = 'var(--red)';

    item.append(thumb, info, tag, actions);
    ui.list.appendChild(item);
  });

  const todo = queue.filter((j) => j.status === 'pending' || j.status === 'failed' || j.status === 'cancelled');
  const seconds = todo.reduce((sum, j) => sum + (j.duration || 0), 0);
  ui.summary.textContent = queue.length
    ? `${queue.length} in queue • ${todo.length} to export${seconds ? ` • ${formatTime(seconds)} of audio` : ''}`
    : '';
  ui.start.disabled = todo.length === 0;
  ui.start.textContent = `⬇ Export queue (${todo.length})`;
  ui.clearDone.disabled = !queue.some((j) => j.status === 'done');
}

function openQueue() {
  if (state.isExporting) return;
  if (!window.studioAPI?.exportFile) {
    setStatus('Batch export needs the Electron app (media folder access).', 'err');
    return;
  }
  pausePlayback();
  ui.title.textContent = 'Render Queue';
  ui.queueView.classList.remove('hidden');
  ui.runView.classList.add('hidden');
  renderQueue();
  ui.modal.classList.remove('hidden');
}

function closeQueue() {
  if (run) return;
  ui.modal.classList.add('hidden');
}

// ---------------------------------------------------------------------------
// Exporting the queue
// ---------------------------------------------------------------------------
function addResult(cls, text) {
  const line = document.createElement('div');
  line.className = cls;
  line.textContent = text;
  ui.results.appendChild(line);
  ui.results.scrollTop = ui.results.scrollHeight;
  return line;
}

function setBar(fill, fraction) {
  fill.style.width = `${Math.max(0, Math.min(1, fraction)) * 100}%`;
}

function setExporting(on) {
  state.isExporting = on;
  el.btnExport.disabled = on;
  el.btnBatchExport.disabled = on;
  window.studioAPI?.keepAwake?.(on);
}

async function startQueue() {
  const jobs = queue.filter((j) => j.status === 'pending' || j.status === 'failed' || j.status === 'cancelled');
  if (jobs.length === 0) return;

  run = { stopAfter: false, job: null };
  setExporting(true);
  ui.title.textContent = 'Exporting queue…';
  ui.queueView.classList.add('hidden');
  ui.runView.classList.remove('hidden');
  ui.results.innerHTML = '';
  ui.stopAfter.classList.remove('hidden');
  ui.stopAfter.disabled = false;
  ui.stopAfter.textContent = 'Stop after this song';
  ui.cancelNow.classList.remove('hidden');
  ui.cancelNow.disabled = false;
  ui.showFolder.classList.add('hidden');
  ui.back.classList.add('hidden');
  ui.overallFill.classList.remove('done', 'failed');

  const counts = { done: 0, failed: 0 };
  let lastPath = null;
  let videoSeconds = 0;
  let renderSeconds = 0;
  const startedAt = performance.now();
  const totalAudio = jobs.reduce((s, j) => s + (j.duration || 0), 0);
  let audioDone = 0;

  for (let i = 0; i < jobs.length; i++) {
    const entry = jobs[i];
    const title = entry.metadata.trackName || prettifyFilename(entry.track.name);
    if (run.stopAfter) {
      addResult('skip', `■ ${title} — not started (stopped)`);
      continue;
    }

    // Time left from the speed so far (by audio length when known, else by song count)
    const elapsed = (performance.now() - startedAt) / 1000;
    let eta = '';
    if (i > 0 && totalAudio > 0 && audioDone > 0) eta = ` • ~${formatTime((elapsed / audioDone) * (totalAudio - audioDone))} left`;
    else if (i > 0) eta = ` • ~${formatTime((elapsed / i) * (jobs.length - i))} left`;
    ui.overallText.textContent = `Song ${i + 1} of ${jobs.length} • ${counts.done} done, ${counts.failed} failed${eta}`;
    setBar(ui.overallFill, i / jobs.length);
    ui.currentTrack.textContent = `${title} — ${describeSettings(entry.settings)}`;
    setBar(ui.trackFill, 0);
    ui.trackStats.textContent = '';
    const line = addResult('run', `▶ [${i + 1}/${jobs.length}] ${title} …`);

    entry.status = 'running';
    const job = { cancelled: false };
    run.job = job;
    try {
      const result = await renderTrackToFile({
        track: entry.track,
        metadata: entry.metadata,
        layers: entry.layers,
        crtScanlines: entry.crtScanlines,
        settings: entry.settings,
        job,
        onProgress: ({ fraction, text, stats = '' }) => {
          setBar(ui.trackFill, fraction);
          setBar(ui.overallFill, (i + fraction) / jobs.length);
          ui.trackStats.textContent = stats ? `${text} • ${stats}` : text;
        }
      });
      counts.done++;
      lastPath = result.path;
      videoSeconds += result.duration;
      renderSeconds += result.elapsed;
      audioDone += entry.duration || result.duration;
      entry.status = 'done';
      entry.duration = result.duration;
      entry.result = { filename: result.filename, path: result.path, size: result.size };
      delete entry.error;
      const mb = (result.size / (1024 * 1024)).toFixed(1);
      line.className = 'ok';
      line.textContent = `✓ ${title} — ${formatTime(result.duration)} in ${formatTime(result.elapsed)} • ${result.filename} (${mb} MB)`;
    } catch (err) {
      if (err instanceof ExportCancelled) {
        entry.status = 'cancelled';
        line.className = 'skip';
        line.textContent = `■ ${title} — cancelled, partial file deleted`;
        run.stopAfter = true;
      } else {
        counts.failed++;
        console.error(err);
        entry.status = 'failed';
        entry.error = err.message || String(err);
        line.className = 'fail';
        line.textContent = `✗ ${title} — ${entry.error}`;
      }
    }
    saveQueue();
  }

  const stopped = run.stopAfter;
  run = null;
  setExporting(false);

  const totalTime = (performance.now() - startedAt) / 1000;
  const summary = `${counts.done} exported, ${counts.failed} failed`;
  ui.title.textContent = stopped ? 'Queue stopped' : 'Queue finished';
  ui.overallText.textContent = `${summary} • ${formatTime(totalTime)} total` +
    (renderSeconds > 0 ? ` • ${formatTime(videoSeconds)} of video (${(videoSeconds / renderSeconds).toFixed(1)}× realtime)` : '');
  setBar(ui.overallFill, 1);
  ui.overallFill.classList.toggle('done', counts.failed === 0 && !stopped);
  ui.overallFill.classList.toggle('failed', counts.failed > 0);
  ui.currentTrack.textContent = '';
  ui.trackStats.textContent = '';
  setBar(ui.trackFill, 0);
  ui.stopAfter.classList.add('hidden');
  ui.cancelNow.classList.add('hidden');
  ui.back.classList.remove('hidden');
  ui.showFolder.classList.toggle('hidden', !lastPath);
  ui.showFolder.onclick = () => lastPath && window.studioAPI?.showInFolder(lastPath);
  setStatus(`Render queue: ${summary}`, counts.failed ? 'warn' : 'ok');
}

export async function initBatch() {
  for (const [key, id] of Object.entries({
    modal: 'batchModal', title: 'batchTitle',
    queueView: 'batchQueueView', runView: 'batchRunView',
    currentThumb: 'queueCurrentThumb', currentTitle: 'queueCurrentTitle', currentSpec: 'queueCurrentSpec',
    addCurrent: 'queueAddCurrent', list: 'queueList', summary: 'queueSummary',
    clearDone: 'queueClearDone', close: 'queueClose', start: 'queueStart',
    overallText: 'batchOverallText', overallFill: 'batchOverallFill',
    currentTrack: 'batchCurrentTrack', trackFill: 'batchTrackFill', trackStats: 'batchTrackStats',
    results: 'batchResults', stopAfter: 'batchStopAfter', cancelNow: 'batchCancelNow',
    showFolder: 'batchShowFolder', back: 'batchBackToQueue'
  })) {
    ui[key] = $(id);
  }

  el.btnBatchExport.addEventListener('click', openQueue);
  ui.addCurrent.addEventListener('click', addCurrentToQueue);
  ui.close.addEventListener('click', closeQueue);
  ui.start.addEventListener('click', startQueue);
  ui.clearDone.addEventListener('click', () => {
    queue = queue.filter((j) => j.status !== 'done');
    saveQueue();
    renderQueue();
  });
  ui.back.addEventListener('click', () => {
    ui.title.textContent = 'Render Queue';
    ui.runView.classList.add('hidden');
    ui.queueView.classList.remove('hidden');
    renderQueue();
  });
  ui.stopAfter.addEventListener('click', () => {
    if (!run) return;
    run.stopAfter = true;
    ui.stopAfter.disabled = true;
    ui.stopAfter.textContent = 'Stopping after this song…';
  });
  ui.cancelNow.addEventListener('click', () => {
    if (!run) return;
    run.stopAfter = true;
    if (run.job) run.job.cancelled = true;
    ui.cancelNow.disabled = true;
    ui.stopAfter.disabled = true;
  });
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && !ui.modal.classList.contains('hidden')) closeQueue();
  });

  await loadQueue();
}
