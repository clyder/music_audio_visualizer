// Offline video export.
//
// Instead of recording the screen in real time, the exporter:
//   1. decodes the whole audio file,
//   2. renders every video frame off-screen as fast as the machine allows (analysing the
//      audio at that exact frame time, so the visuals match the live preview),
//   3. encodes video (H.264 / VP9) and the original audio (AAC / Opus) with WebCodecs,
//   4. streams the muxed MP4 / WebM straight to media/exports through the main process.

import {
  Output,
  Mp4OutputFormat,
  WebMOutputFormat,
  StreamTarget,
  VideoSampleSource,
  VideoSample,
  AudioBufferSource,
  canEncodeVideo,
  canEncodeAudio
} from 'mediabunny';
import { registerAacEncoder } from '@mediabunny/aac-encoder';

import { state } from './state.js';
import { el, setStatus, formatTime, on } from './dom.js';
import { BufferAnalyzer, ANALYSIS_SAMPLE_RATE } from './analysis.js';
import { createRuntime, renderScene, spriteUrlsFor } from './scene.js';
import { waitForImages } from './sprites.js';
import { pausePlayback } from './audio-engine.js';

export const RESOLUTIONS = {
  '720p': [1280, 720],
  '1080p': [1920, 1080],
  '1440p': [2560, 1440]
};

// YouTube's recommended SDR upload bitrates in Mbit/s, [30 fps, 60 fps]
const YOUTUBE_BITRATE_MBPS = {
  '720p': [5, 7.5],
  '1080p': [8, 12],
  '1440p': [16, 24]
};

const QUALITY_MULTIPLIER = { youtube: 1, high: 2, max: 3 };

/** Supersampling factor per antialiasing setting (render N× larger, then scale down). */
const AA_FACTOR = { off: 1, '2x': 2, '3x': 3 };

const FORMATS = {
  mp4: {
    ext: 'mp4',
    video: ['avc', 'vp9'],
    audio: ['aac', 'opus'],
    makeFormat: () => new Mp4OutputFormat({ fastStart: false })
  },
  webm: {
    ext: 'webm',
    video: ['vp9', 'vp8'],
    audio: ['opus'],
    makeFormat: () => new WebMOutputFormat()
  }
};

const CODEC_LABELS = { avc: 'H.264', vp9: 'VP9', vp8: 'VP8', aac: 'AAC', opus: 'Opus' };
const AUDIO_BITRATE = 256_000;
/** Seconds of audio kept queued ahead of the video so the muxer can interleave. */
const AUDIO_LEAD_SECONDS = 1;

class ExportCancelled extends Error {}

let currentJob = null;

function videoBitrate(res, fps, quality) {
  const [b30, b60] = YOUTUBE_BITRATE_MBPS[res];
  const base = fps > 30 ? b60 : b30;
  return Math.round(base * (QUALITY_MULTIPLIER[quality] || 1) * 1_000_000);
}

let aacReady = false;

/** Electron has no built-in AAC encoder; fall back to a WebAssembly build of FFmpeg's. */
async function ensureAacEncoder() {
  if (aacReady) return;
  const native = await canEncodeAudio('aac', { numberOfChannels: 2, sampleRate: ANALYSIS_SAMPLE_RATE, bitrate: AUDIO_BITRATE });
  if (!native) registerAacEncoder();
  aacReady = true;
}

async function pickCodecs(format, width, height, fps, bitrate) {
  if (FORMATS[format].audio.includes('aac')) await ensureAacEncoder();
  let video = null;
  for (const codec of FORMATS[format].video) {
    if (await canEncodeVideo(codec, { width, height, bitrate, frameRate: fps })) {
      video = codec;
      break;
    }
  }
  let audio = null;
  for (const codec of FORMATS[format].audio) {
    if (await canEncodeAudio(codec, { numberOfChannels: 2, sampleRate: ANALYSIS_SAMPLE_RATE, bitrate: AUDIO_BITRATE })) {
      audio = codec;
      break;
    }
  }
  if (!video) throw new Error(`This system cannot encode ${format.toUpperCase()} video at ${width}×${height}`);
  if (!audio) throw new Error(`This system cannot encode audio for ${format.toUpperCase()}`);
  return { video, audio };
}

function slugify(text) {
  return String(text || '')
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 60) || 'sid-paula-mix';
}

/** Copy [startSample, endSample) of `buffer` into a new stereo AudioBuffer. */
function sliceStereo(buffer, startSample, endSample) {
  const length = Math.max(1, endSample - startSample);
  const out = new AudioBuffer({ length, numberOfChannels: 2, sampleRate: buffer.sampleRate });
  for (let c = 0; c < 2; c++) {
    const src = buffer.getChannelData(Math.min(c, buffer.numberOfChannels - 1));
    out.copyToChannel(src.subarray(startSample, endSample), c);
  }
  return out;
}

const yieldToUI = () => (globalThis.scheduler?.yield ? globalThis.scheduler.yield() : new Promise((r) => setTimeout(r, 0)));

// ---------------------------------------------------------------------------
// Modal UI
// ---------------------------------------------------------------------------
function showModal({ title, track, spec }) {
  el.exportModalTitle.textContent = title;
  el.exportModalTrack.textContent = track;
  el.exportModalSpec.textContent = spec;
  el.exportProgressFill.style.width = '0%';
  el.exportProgressFill.classList.remove('done', 'failed');
  el.exportProgressText.textContent = '';
  el.exportProgressStats.textContent = '';
  el.btnExportCancel.classList.remove('hidden');
  el.btnExportCancel.disabled = false;
  el.btnExportShow.classList.add('hidden');
  el.btnExportClose.classList.add('hidden');
  el.exportModal.classList.remove('hidden');
}

function setProgress(fraction, text, stats = '') {
  el.exportProgressFill.style.width = `${Math.max(0, Math.min(1, fraction)) * 100}%`;
  el.exportProgressText.textContent = text;
  el.exportProgressStats.textContent = stats;
}

function finishModal({ title, ok, text, stats = '', savedPath = null }) {
  el.exportModalTitle.textContent = title;
  el.exportProgressFill.classList.toggle('done', ok);
  el.exportProgressFill.classList.toggle('failed', !ok);
  if (ok) el.exportProgressFill.style.width = '100%';
  el.exportProgressText.textContent = text;
  el.exportProgressStats.textContent = stats;
  el.btnExportCancel.classList.add('hidden');
  el.btnExportClose.classList.remove('hidden');
  el.btnExportShow.classList.toggle('hidden', !savedPath);
  el.btnExportShow.onclick = () => savedPath && window.studioAPI?.showInFolder(savedPath);
}

// ---------------------------------------------------------------------------
// Export job
// ---------------------------------------------------------------------------
export async function exportCurrentTrack() {
  if (state.isExporting) return;
  const track = state.track;
  if (state.audioMode !== 'file' || !track) {
    setStatus('Load a track first (Media Folder tab or 📂 Load Audio), then export.', 'warn');
    return;
  }
  const fileApi = window.studioAPI?.exportFile;
  if (!fileApi) {
    setStatus('Export needs the Electron app (media folder access).', 'err');
    return;
  }

  const { res, fps, format, quality, aa } = state.exportSettings;
  const ss = AA_FACTOR[aa] || 1;
  const [width, height] = RESOLUTIONS[res];
  const bitrate = videoBitrate(res, fps, quality);
  const job = { cancelled: false };
  currentJob = job;

  pausePlayback();
  state.isExporting = true;
  el.btnExport.disabled = true;
  showModal({
    title: 'Exporting video…',
    track: state.metadata.trackName || track.name,
    spec: `${width}×${height} • ${fps} fps • ${format.toUpperCase()} • ${(bitrate / 1e6).toFixed(1)} Mbit/s`
  });

  let fileHandle = null;
  let output = null;
  const startedAt = performance.now();

  try {
    // 1. Decode audio
    setProgress(0, 'Decoding audio…');
    const response = await fetch(track.url);
    if (!response.ok) throw new Error(`Could not read audio file (${response.status})`);
    const decodeCtx = new OfflineAudioContext(2, 1, ANALYSIS_SAMPLE_RATE);
    const audioBuffer = await decodeCtx.decodeAudioData(await response.arrayBuffer());
    if (job.cancelled) throw new ExportCancelled();

    const duration = audioBuffer.duration;
    const totalFrames = Math.max(1, Math.ceil(duration * fps));

    // 2. Pick codecs and prepare assets
    setProgress(0, 'Checking encoders…');
    const codecs = await pickCodecs(format, width, height, fps, bitrate);
    el.exportModalSpec.textContent =
      `${width}×${height} • ${fps} fps • ${format.toUpperCase()} (${CODEC_LABELS[codecs.video]} + ${CODEC_LABELS[codecs.audio]})` +
      ` • ${(bitrate / 1e6).toFixed(1)} Mbit/s${ss > 1 ? ` • ${ss}× AA` : ""} • ${formatTime(duration)}`;

    const scene = {
      layers: structuredClone(state.layers),
      metadata: { ...state.metadata },
      crtScanlines: state.crtScanlines
    };
    await waitForImages(scene.layers
      .filter((l) => l.visible && l.type === 'image-sprite')
      .flatMap((l) => spriteUrlsFor(l, scene.metadata)));
    await document.fonts.ready;

    // 3. Open the output file and the muxer
    const filename = `${slugify(scene.metadata.trackName || track.name)}_${res}${fps}.${FORMATS[format].ext}`;
    fileHandle = await fileApi.begin(filename);
    const writable = new WritableStream({
      write: (chunk) => fileApi.write(fileHandle.id, chunk.data, chunk.position)
    });

    output = new Output({
      format: FORMATS[format].makeFormat(),
      target: new StreamTarget(writable, { chunked: true })
    });

    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    // GPU-accelerated canvas. Frames are read back as raw pixels rather than handed to the
    // encoder as a canvas: canvas-backed frames are throttled to ~30 fps by Chromium, raw
    // frames go straight to the (hardware) encoder at well over 100 fps.
    // willReadFrequently must be *explicitly* false, or Chromium moves the canvas to slow
    // CPU rendering after the first few readbacks (~8 ms vs ~70 ms per 1080p frame).
    const ctx = canvas.getContext('2d', { alpha: false, willReadFrequently: false });

    // Antialiasing: render the scene ss× larger, then scale down with high-quality filtering
    let renderCtx = ctx;
    if (ss > 1) {
      const big = document.createElement('canvas');
      big.width = width * ss;
      big.height = height * ss;
      renderCtx = big.getContext('2d', { alpha: false, willReadFrequently: false });
      ctx.imageSmoothingEnabled = true;
      ctx.imageSmoothingQuality = 'high';
    }

    const videoSource = new VideoSampleSource({
      codec: codecs.video,
      bitrate,
      keyFrameInterval: 2,
      latencyMode: 'quality',
      hardwareAcceleration: 'prefer-hardware'
    });
    output.addVideoTrack(videoSource, { frameRate: fps });

    const audioSource = new AudioBufferSource({ codec: codecs.audio, bitrate: AUDIO_BITRATE });
    output.addAudioTrack(audioSource);

    output.setMetadataTags({
      title: scene.metadata.trackName || undefined,
      artist: scene.metadata.remixer || undefined,
      description: [scene.metadata.game, scene.metadata.composer, scene.metadata.systemYear].filter(Boolean).join(' • ') || undefined
    });

    await output.start();

    // 4. Render + encode every frame
    const analyzer = new BufferAnalyzer(audioBuffer);
    const runtime = createRuntime();
    // Per-stage timings, inspectable from DevTools as window.__exportPerf
    const perf = { frames: 0, audio: 0, render: 0, video: 0, codecs };
    window.__exportPerf = perf;
    const dt = 1 / fps;
    const sampleRate = audioBuffer.sampleRate;
    const totalSamples = audioBuffer.length;
    let audioFed = 0;
    const previewCtx = el.canvas.getContext('2d');
    let lastUiUpdate = 0;

    const feedAudioUntil = async (seconds) => {
      const target = Math.min(totalSamples, Math.round(seconds * sampleRate));
      while (audioFed < target) {
        const end = Math.min(target, audioFed + sampleRate);
        await audioSource.add(sliceStereo(audioBuffer, audioFed, end));
        audioFed = end;
      }
    };

    for (let i = 0; i < totalFrames; i++) {
      if (job.cancelled) throw new ExportCancelled();
      const t = i / fps;

      let mark = performance.now();
      await feedAudioUntil(t + AUDIO_LEAD_SECONDS);
      perf.audio += performance.now() - mark;
      mark = performance.now();
      const analysis = analyzer.analyzeAt(t, dt);
      renderScene(renderCtx, runtime, scene, { t, dt, analysis, isExport: true });
      if (ss > 1) ctx.drawImage(renderCtx.canvas, 0, 0, width, height);
      const pixels = ctx.getImageData(0, 0, width, height).data;
      perf.render += performance.now() - mark;
      mark = performance.now();
      const sample = new VideoSample(pixels, {
        format: 'RGBX',
        codedWidth: width,
        codedHeight: height,
        timestamp: t,
        duration: dt
      });
      try {
        await videoSource.add(sample);
      } finally {
        sample.close();
      }
      perf.video += performance.now() - mark;
      perf.frames++;

      const now = performance.now();
      if (now - lastUiUpdate > 120 || i === totalFrames - 1) {
        lastUiUpdate = now;
        const elapsed = (now - startedAt) / 1000;
        const done = i + 1;
        const speed = (done / fps) / Math.max(0.001, elapsed);
        const eta = ((totalFrames - done) / fps) / Math.max(0.001, speed);
        setProgress(
          done / totalFrames,
          `Rendering frame ${done.toLocaleString()} / ${totalFrames.toLocaleString()}`,
          `${formatTime(t)} / ${formatTime(duration)} • ${speed.toFixed(1)}× realtime • ~${formatTime(eta)} left`
        );
        previewCtx.drawImage(canvas, 0, 0, el.canvas.width, el.canvas.height);
        await yieldToUI();
      }
    }

    await feedAudioUntil(duration + 1);

    // 5. Finish the file
    if (job.cancelled) throw new ExportCancelled();
    setProgress(1, 'Finalizing file…');
    el.btnExportCancel.disabled = true;
    await output.finalize();
    const result = await fileApi.end(fileHandle.id);
    fileHandle = null;

    const elapsed = (performance.now() - startedAt) / 1000;
    const mb = (result.size / (1024 * 1024)).toFixed(1);
    finishModal({
      title: 'Export complete',
      ok: true,
      text: `Saved ${result.filename} (${mb} MB) to media/exports`,
      stats: `${formatTime(duration)} of video rendered in ${formatTime(elapsed)} (${(duration / elapsed).toFixed(1)}× realtime)`,
      savedPath: result.path
    });
    setStatus(`Exported ${result.filename} (${mb} MB)`);
  } catch (err) {
    if (output && output.state !== 'finalized' && output.state !== 'canceled') {
      await output.cancel().catch(() => {});
    }
    if (fileHandle) {
      await fileApi.abort(fileHandle.id).catch(() => {});
    }
    if (err instanceof ExportCancelled) {
      finishModal({ title: 'Export cancelled', ok: false, text: 'The partial file was deleted.' });
      setStatus('Export cancelled', 'warn');
    } else {
      console.error(err);
      finishModal({ title: 'Export failed', ok: false, text: err.message || String(err) });
      setStatus(`Export failed: ${err.message || err}`, 'err');
    }
  } finally {
    state.isExporting = false;
    el.btnExport.disabled = false;
    currentJob = null;
  }
}

// ---------------------------------------------------------------------------
// Settings UI
// ---------------------------------------------------------------------------
export function updateResolutionBadge() {
  const [w, h] = RESOLUTIONS[state.exportSettings.res];
  const aa = AA_FACTOR[state.exportSettings.aa] > 1 ? ` • ${state.exportSettings.aa} AA` : '';
  el.stageResBadge.textContent = `Export ${w}×${h} • ${state.exportSettings.fps} fps${aa}`;
}

function syncSettingsUI() {
  const s = state.exportSettings;
  if (!RESOLUTIONS[s.res]) s.res = '1080p';
  if (!FORMATS[s.format]) s.format = 'mp4';
  if (!QUALITY_MULTIPLIER[s.quality]) s.quality = 'high';
  s.fps = Number(s.fps) === 30 ? 30 : 60;
  if (!AA_FACTOR[s.aa]) s.aa = '2x';
  el.exportResSelect.value = s.res;
  el.exportFpsSelect.value = String(s.fps);
  el.exportFormatSelect.value = s.format;
  el.exportQualitySelect.value = s.quality;
  el.exportAaSelect.value = s.aa;
  updateResolutionBadge();
}

export function initExporter() {
  syncSettingsUI();
  el.exportResSelect.addEventListener('change', () => { state.exportSettings.res = el.exportResSelect.value; updateResolutionBadge(); });
  el.exportFpsSelect.addEventListener('change', () => { state.exportSettings.fps = Number(el.exportFpsSelect.value); updateResolutionBadge(); });
  el.exportFormatSelect.addEventListener('change', () => { state.exportSettings.format = el.exportFormatSelect.value; });
  el.exportQualitySelect.addEventListener('change', () => { state.exportSettings.quality = el.exportQualitySelect.value; });
  el.exportAaSelect.addEventListener('change', () => { state.exportSettings.aa = el.exportAaSelect.value; updateResolutionBadge(); });

  el.btnExport.addEventListener('click', exportCurrentTrack);
  el.btnExportCancel.addEventListener('click', () => {
    if (currentJob) {
      currentJob.cancelled = true;
      el.btnExportCancel.disabled = true;
      setProgress(Number.parseFloat(el.exportProgressFill.style.width) / 100 || 0, 'Cancelling…');
    }
  });
  el.btnExportClose.addEventListener('click', () => el.exportModal.classList.add('hidden'));

  on('layout-applied', syncSettingsUI);
}
