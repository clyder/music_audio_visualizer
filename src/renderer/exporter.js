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
import { createRuntime, renderScene, spriteUrlsFor, videoUrlFor } from './scene.js';
import { ClipReader, clipTime } from './video.js';
import { timelineFor, ensureMusic, musicNeeds } from './sources.js';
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

export class ExportCancelled extends Error {}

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

/**
 * Set once the GPU's video encoder has refused to start. The GPU can get into that state after
 * many hours of exporting (seen on an AMD card after 10 songs in a batch): it still says it can
 * encode, but every new encoder fails. From then on this session uses the software encoder.
 */
let hardwareEncoderFailed = false;

/** Errors from a video encoder that would not start or stopped working. */
function isEncoderFailure(err) {
  const msg = String(err?.message || err);
  return /encoder|encoding/i.test(msg) && !/cannot encode/i.test(msg);
}

async function pickCodecs(format, width, height, fps, bitrate) {
  if (FORMATS[format].audio.includes('aac')) await ensureAacEncoder();
  // Prefer a hardware encoder per codec (much faster); fall back to software when the GPU has
  // none for that codec (e.g. most GPUs cannot encode VP9), or when it stopped working.
  let video = null;
  let hardwareAcceleration = hardwareEncoderFailed ? 'prefer-software' : 'no-preference';
  for (const codec of FORMATS[format].video) {
    const opts = { width, height, bitrate, frameRate: fps };
    if (hardwareEncoderFailed) {
      if (await canEncodeVideo(codec, { ...opts, hardwareAcceleration })) {
        video = codec;
        break;
      }
      continue;
    }
    if (await canEncodeVideo(codec, { ...opts, hardwareAcceleration: 'prefer-hardware' })) {
      video = codec;
      hardwareAcceleration = 'prefer-hardware';
      break;
    }
    if (await canEncodeVideo(codec, opts)) {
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
  return { video, audio, hardwareAcceleration };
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

/** The file name an export of this track would get, e.g. "turbo-outrun_1080p60.mp4". */
export function exportFilenameFor(trackName, settings = state.exportSettings) {
  const format = FORMATS[settings.format] ? settings.format : 'mp4';
  return `${slugify(trackName)}_${settings.res}${settings.fps}.${FORMATS[format].ext}`;
}

/** Human-readable summary of export settings, e.g. "1920×1080 • 60 fps • MP4 • 24.0 Mbit/s". */
export function describeSettings(settings = state.exportSettings) {
  const [width, height] = RESOLUTIONS[settings.res];
  const bitrate = videoBitrate(settings.res, settings.fps, settings.quality);
  const ss = AA_FACTOR[settings.aa] || 1;
  return `${width}×${height} • ${settings.fps} fps • ${settings.format.toUpperCase()} • ${(bitrate / 1e6).toFixed(1)} Mbit/s${ss > 1 ? ` • ${ss}× AA` : ''}`;
}

/**
 * Antialiasing resolve on the GPU: averages each ss×ss block of the big supersampled canvas
 * into one output pixel (an exact box filter) and reads the result back as RGBA rows, top row
 * first. About twice as fast as drawImage with imageSmoothingQuality 'high' plus getImageData,
 * and more accurate. Returns null if WebGL2 is unavailable, so the caller can fall back.
 */
export function createBoxResolver(width, height, ss) {
  const glCanvas = document.createElement('canvas');
  glCanvas.width = width;
  glCanvas.height = height;
  const gl = glCanvas.getContext('webgl2', {
    alpha: false, antialias: false, depth: false, stencil: false,
    premultipliedAlpha: false, preserveDrawingBuffer: false, powerPreference: 'high-performance'
  });
  if (!gl) return null;

  const compile = (type, src) => {
    const sh = gl.createShader(type);
    gl.shaderSource(sh, src);
    gl.compileShader(sh);
    if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(sh));
    return sh;
  };
  let program;
  try {
    program = gl.createProgram();
    gl.attachShader(program, compile(gl.VERTEX_SHADER, `#version 300 es
      void main() {
        vec2 p = vec2(float((gl_VertexID << 1) & 2), float(gl_VertexID & 2));
        gl_Position = vec4(p * 2.0 - 1.0, 0.0, 1.0);
      }`));
    // Output row j (readPixels row j, counted from the bottom of the GL framebuffer) takes
    // source rows j*ss… counted from the top of the canvas, so readPixels returns the image
    // top row first, as the encoder expects.
    gl.attachShader(program, compile(gl.FRAGMENT_SHADER, `#version 300 es
      precision highp float;
      uniform sampler2D src;
      uniform int ss;
      out vec4 o;
      void main() {
        ivec2 base = ivec2(gl_FragCoord.xy) * ss;
        vec3 acc = vec3(0.0);
        for (int y = 0; y < 4; y++) { if (y >= ss) break;
          for (int x = 0; x < 4; x++) { if (x >= ss) break;
            acc += texelFetch(src, base + ivec2(x, y), 0).rgb; } }
        o = vec4(acc / float(ss * ss), 1.0);
      }`));
    gl.linkProgram(program);
    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(program));
  } catch (err) {
    console.warn('GPU antialiasing unavailable, using canvas scaling:', err);
    return null;
  }

  gl.useProgram(program);
  gl.uniform1i(gl.getUniformLocation(program, 'src'), 0);
  gl.uniform1i(gl.getUniformLocation(program, 'ss'), ss);
  const tex = gl.createTexture();
  gl.activeTexture(gl.TEXTURE0);
  gl.bindTexture(gl.TEXTURE_2D, tex);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
  gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
  gl.pixelStorei(gl.PACK_ALIGNMENT, 1);
  gl.viewport(0, 0, width, height);
  const out = new Uint8Array(width * height * 4);

  return {
    /** Downscale `bigCanvas` and return its pixels (RGBA, top row first). Reuses one buffer. */
    resolve(bigCanvas) {
      if (gl.isContextLost()) throw new Error('The graphics card reset during export (WebGL context lost).');
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, gl.RGBA, gl.UNSIGNED_BYTE, bigCanvas);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
      gl.readPixels(0, 0, width, height, gl.RGBA, gl.UNSIGNED_BYTE, out);
      return out;
    },
    dispose() {
      gl.deleteTexture(tex);
      gl.deleteProgram(program);
      gl.getExtension('WEBGL_lose_context')?.loseContext();
    }
  };
}

/**
 * Render one track to a video file in media/exports. No UI of its own: progress is reported
 * through `onProgress({ fraction, text, stats, spec })`. Set `job.cancelled = true` to abort
 * (throws ExportCancelled). On any failure the partial file is deleted.
 *
 * @param {object} opts
 * @param {{ name: string, url: string }} opts.track
 * @param {object} opts.metadata  credits for this track (title, game, sprites, …)
 * @param {object[]} opts.layers  layer stack to render (copied)
 * @param {boolean} opts.crtScanlines
 * @param {object} opts.settings  { res, fps, format, quality, aa }
 * @returns {Promise<{ path: string, filename: string, size: number, duration: number, elapsed: number }>}
 */
export async function renderTrackToFile(args) {
  const usedHardware = !hardwareEncoderFailed;
  try {
    return await renderOnce(args);
  } catch (err) {
    if (!usedHardware || err instanceof ExportCancelled || args.job.cancelled || !isEncoderFailure(err)) throw err;
    // The GPU encoder failed: start this song again with the software encoder (slower)
    console.warn('Hardware video encoder failed, switching to the software encoder:', err);
    hardwareEncoderFailed = true;
    setStatus('The graphics card\'s video encoder stopped working. Using the software encoder until the app restarts.', 'warn');
    return await renderOnce(args);
  }
}

async function renderOnce({ track, metadata, layers, crtScanlines, settings, job, onProgress = () => {} }) {
  const fileApi = window.studioAPI?.exportFile;
  if (!fileApi) throw new Error('Export needs the Electron app (media folder access).');

  const { res, fps, format, quality, aa } = settings;
  const ss = AA_FACTOR[aa] || 1;
  const [width, height] = RESOLUTIONS[res];
  const bitrate = videoBitrate(res, fps, quality);

  let fileHandle = null;
  let output = null;
  const clipReaders = [];
  let resolver = null;
  const startedAt = performance.now();

  try {
    // 1. Decode audio
    onProgress({ fraction: 0, text: 'Decoding audio…' });
    const response = await fetch(track.url);
    if (!response.ok) throw new Error(`Could not read audio file (${response.status})`);
    const decodeCtx = new OfflineAudioContext(2, 1, ANALYSIS_SAMPLE_RATE);
    const audioBuffer = await decodeCtx.decodeAudioData(await response.arrayBuffer());
    if (job.cancelled) throw new ExportCancelled();

    const duration = audioBuffer.duration;
    const totalFrames = Math.max(1, Math.ceil(duration * fps));

    // 2. Pick codecs and prepare assets
    onProgress({ fraction: 0, text: 'Checking encoders…' });
    const codecs = await pickCodecs(format, width, height, fps, bitrate);
    onProgress({
      fraction: 0,
      text: 'Preparing…',
      spec: `${width}×${height} • ${fps} fps • ${format.toUpperCase()} (${CODEC_LABELS[codecs.video]} + ${CODEC_LABELS[codecs.audio]})` +
        ` • ${(bitrate / 1e6).toFixed(1)} Mbit/s${ss > 1 ? ` • ${ss}× AA` : ''} • ${formatTime(duration)}` +
        (codecs.hardwareAcceleration === 'prefer-software' ? ' • software encoder' : '')
    });

    const scene = {
      // Render-queue snapshots store layers without ids; per-layer state (reaction smoothing,
      // trails, peaks) is keyed by id, so give every layer a unique one
      layers: structuredClone(layers).map((l, i) => ({ ...l, id: l.id || `export-layer-${i}` })),
      metadata: { ...metadata },
      crtScanlines
    };
    await waitForImages(scene.layers
      .filter((l) => l.visible && l.type === 'image-sprite')
      .flatMap((l) => spriteUrlsFor(l, scene.metadata)));
    await document.fonts.ready;

    // Gameplay clips: open a frame-exact reader for every visible video layer
    for (const layer of scene.layers.filter((l) => l.visible && l.type === 'video')) {
      const url = videoUrlFor(layer, scene.metadata);
      if (!url) continue;
      try {
        clipReaders.push({ layer, reader: await ClipReader.open(url) });
      } catch (err) {
        throw new Error(`Video layer "${layer.name}": ${err.message}`);
      }
    }
    const videoFrames = new Map();

    // Song analysis for layers reacting to percussive / harmonic / centre parts (cached per song)
    let sourceTimeline = null;
    if (scene.layers.some((l) => l.visible && ((l.react && l.react !== 'mix') || (l.reactMode && l.reactMode !== 'level')))) {
      onProgress({ fraction: 0, text: 'Analysing song (drums / melody / centre)…' });
      sourceTimeline = await timelineFor(track, audioBuffer);
      if (job.cancelled) throw new ExportCancelled();
      // Essentia beats / melody (cached if the preview already found them)
      const needs = [...musicNeeds(scene.layers)];
      if (needs.length) {
        onProgress({ fraction: 0, text: `Essentia: finding ${needs.join(' and ')}… (melody takes ~10–20 s)` });
        await Promise.all(needs.map((kind) => ensureMusic(sourceTimeline, kind)));
        if (job.cancelled) throw new ExportCancelled();
      }
    }

    // 3. Open the output file and the muxer
    fileHandle = await fileApi.begin(exportFilenameFor(scene.metadata.trackName || track.name, settings));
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

    // Antialiasing: render the scene ss× larger, then average each ss×ss block on the GPU
    // (falls back to high-quality canvas scaling if WebGL2 is unavailable)
    let renderCtx = ctx;
    if (ss > 1) {
      const big = document.createElement('canvas');
      big.width = width * ss;
      big.height = height * ss;
      renderCtx = big.getContext('2d', { alpha: false, willReadFrequently: false });
      resolver = createBoxResolver(width, height, ss);
      if (!resolver) {
        ctx.imageSmoothingEnabled = true;
        ctx.imageSmoothingQuality = 'high';
      }
    }
    // What the progress preview shows: the frame canvas, or the big one when the GPU resolves
    const previewSource = resolver ? renderCtx.canvas : canvas;

    const videoSource = new VideoSampleSource({
      codec: codecs.video,
      bitrate,
      keyFrameInterval: 2,
      latencyMode: 'quality',
      hardwareAcceleration: codecs.hardwareAcceleration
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
    const perf = { gpuResolve: !!resolver, frames: 0, audio: 0, render: 0, downscale: 0, readback: 0, video: 0, codecs };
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
      for (const { layer, reader } of clipReaders) {
        videoFrames.set(layer.id, await reader.frameAt(clipTime(layer, t, reader.duration)));
      }
      renderScene(renderCtx, runtime, scene, {
        t, dt, analysis, isExport: true, videoFrames,
        sources: sourceTimeline ? { timeline: sourceTimeline, t } : null
      });
      perf.render += performance.now() - mark;
      mark = performance.now();
      let pixels;
      if (resolver) {
        pixels = resolver.resolve(renderCtx.canvas); // waits for the GPU to finish
        perf.readback += performance.now() - mark;
      } else {
        if (ss > 1) ctx.drawImage(renderCtx.canvas, 0, 0, width, height);
        perf.downscale += performance.now() - mark;
        mark = performance.now();
        pixels = ctx.getImageData(0, 0, width, height).data; // waits for the GPU to finish
        perf.readback += performance.now() - mark;
      }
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
        onProgress({
          fraction: done / totalFrames,
          text: `Rendering frame ${done.toLocaleString()} / ${totalFrames.toLocaleString()}`,
          stats: `${formatTime(t)} / ${formatTime(duration)} • ${speed.toFixed(1)}× realtime • ~${formatTime(eta)} left`,
          speed
        });
        previewCtx.drawImage(previewSource, 0, 0, el.canvas.width, el.canvas.height);
        await yieldToUI();
      }
    }

    await feedAudioUntil(duration + 1);

    // 5. Finish the file
    if (job.cancelled) throw new ExportCancelled();
    onProgress({ fraction: 1, text: 'Finalizing file…', finalizing: true });
    await output.finalize();
    const result = await fileApi.end(fileHandle.id);
    fileHandle = null;

    return { ...result, duration, elapsed: (performance.now() - startedAt) / 1000 };
  } catch (err) {
    if (output && output.state !== 'finalized' && output.state !== 'canceled') {
      await output.cancel().catch(() => {});
    }
    if (fileHandle) {
      await fileApi.abort(fileHandle.id).catch(() => {});
    }
    throw err;
  } finally {
    for (const { reader } of clipReaders) await reader.close();
    resolver?.dispose();
  }
}

/** Export the track that is loaded in the player, with the single-export progress dialog. */
export async function exportCurrentTrack() {
  if (state.isExporting) return;
  const track = state.track;
  if (state.audioMode !== 'file' || !track) {
    setStatus('Load a track first (Media Folder tab or 📂 Load Audio), then export.', 'warn');
    return;
  }

  const job = { cancelled: false };
  currentJob = job;
  pausePlayback();
  state.isExporting = true;
  el.btnExport.disabled = true;
  el.btnBatchExport.disabled = true;
  showModal({
    title: 'Exporting video…',
    track: state.metadata.trackName || track.name,
    spec: describeSettings()
  });

  try {
    const result = await renderTrackToFile({
      track,
      metadata: state.metadata,
      layers: state.layers,
      crtScanlines: state.crtScanlines,
      settings: { ...state.exportSettings },
      job,
      onProgress: ({ fraction, text, stats = '', spec, finalizing }) => {
        if (spec) el.exportModalSpec.textContent = spec;
        if (finalizing) el.btnExportCancel.disabled = true;
        setProgress(fraction, text, stats);
      }
    });
    const mb = (result.size / (1024 * 1024)).toFixed(1);
    finishModal({
      title: 'Export complete',
      ok: true,
      text: `Saved ${result.filename} (${mb} MB) to media/exports`,
      stats: `${formatTime(result.duration)} of video rendered in ${formatTime(result.elapsed)} (${(result.duration / result.elapsed).toFixed(1)}× realtime)`,
      savedPath: result.path
    });
    setStatus(`Exported ${result.filename} (${mb} MB)`);
  } catch (err) {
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
    el.btnBatchExport.disabled = false;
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
