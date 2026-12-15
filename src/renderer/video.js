// Gameplay video for the Video layer.
//
// Preview: a muted <video> element per clip, kept in sync with the song position.
// Export:  frames are decoded in order with mediabunny's CanvasSink, so every exported frame
//          shows exactly the clip frame for that moment, however fast or slow rendering is.

import { Input, ALL_FORMATS, UrlSource, CanvasSink } from 'mediabunny';

/** Clip position (seconds) for song time `t`, applying offset, speed and looping. */
export function clipTime(layer, t, duration) {
  const speed = Number.isFinite(Number(layer.speed)) ? Number(layer.speed) : 1;
  let vt = (Number(layer.offset) || 0) + t * speed;
  if (!(duration > 0)) return Math.max(0, vt);
  if (layer.loop === false) return Math.min(Math.max(0, vt), Math.max(0, duration - 0.001));
  vt %= duration;
  return vt < 0 ? vt + duration : vt;
}

// ---------------------------------------------------------------------------
// Live preview
// ---------------------------------------------------------------------------
const previewVideos = new Map();

function previewElement(url) {
  let v = previewVideos.get(url);
  if (!v) {
    v = document.createElement('video');
    v.muted = true;
    v.playsInline = true;
    v.preload = 'auto';
    v.loop = true;
    v.crossOrigin = 'anonymous';
    v.src = url;
    previewVideos.set(url, v);
  }
  return v;
}

/**
 * The <video> element to draw for a layer in the live preview, nudged towards the right clip
 * position for song time t. Returns null until the first frame is available.
 */
export function previewVideoFrame(url, layer, t) {
  if (!url) return null;
  const v = previewElement(url);
  if (v.readyState < 2) return null;
  const speed = Math.min(4, Math.max(0.1, Number(layer.speed) || 1));
  if (v.playbackRate !== speed) v.playbackRate = speed;
  const target = clipTime(layer, t, v.duration);
  // Re-sync when the clip drifts noticeably (song seek, pause, speed or offset change)
  if (Math.abs(v.currentTime - target) > 0.35 && !v.seeking) v.currentTime = target;
  if (v.paused) v.play().catch(() => {});
  return v;
}

/** Stop preview clips that are no longer shown (saves CPU while editing). */
export function pauseUnusedPreviewVideos(activeUrls) {
  for (const [url, v] of previewVideos) {
    if (!activeUrls.has(url) && !v.paused) v.pause();
  }
}

// ---------------------------------------------------------------------------
// Export: exact frames
// ---------------------------------------------------------------------------
export class ClipReader {
  /** Open a clip for frame-exact reading. Throws if it has no decodable video track. */
  static async open(url) {
    const input = new Input({ source: new UrlSource(url), formats: ALL_FORMATS });
    const track = await input.getPrimaryVideoTrack();
    if (!track) {
      input.dispose();
      throw new Error('the file has no video track');
    }
    if (!(await track.canDecode())) {
      input.dispose();
      throw new Error(`this system cannot decode its video (${(await track.getCodec()) || 'unknown codec'})`);
    }
    const duration = await input.computeDuration([track]);
    return new ClipReader(input, track, duration);
  }

  constructor(input, track, duration) {
    this.input = input;
    this.duration = duration;
    // A small pool: the frame being shown + the next one + one being decoded
    this.sink = new CanvasSink(track, { poolSize: 3 });
    this.iter = null;
    this.current = null;
    this.next = null;
  }

  async restart(time) {
    if (this.iter) await this.iter.return?.();
    this.iter = this.sink.canvases(time);
    this.current = (await this.iter.next()).value || null;
    this.next = this.current ? (await this.iter.next()).value || null : null;
  }

  /** Canvas with the clip frame showing at clip time `vt` (seconds). */
  async frameAt(vt) {
    const c = this.current;
    // Jumped backwards (loop wrapped) or far ahead: start decoding from there
    if (!c || vt < c.timestamp - 1e-4 || vt > c.timestamp + 2) await this.restart(vt);
    while (this.next && this.next.timestamp <= vt + 1e-4) {
      this.current = this.next;
      this.next = (await this.iter.next()).value || null;
    }
    return this.current?.canvas || null;
  }

  async close() {
    try {
      if (this.iter) await this.iter.return?.();
    } catch {
      // ignore
    }
    this.input.dispose();
  }
}
