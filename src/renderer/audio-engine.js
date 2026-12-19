// Live playback: Web Audio graph, the built-in chiptune synth loop, and the transport.
//
// Graph:  <audio> ─ trackGain ─┐
//                              ├─ mixBus ─┬─ analyser            (visuals, volume independent)
//         synth ─── synthGain ─┘          └─ masterGain ─ speakers (volume slider)

import { state } from './state.js';
import { el, setStatus, formatTime, emit } from './dom.js';
import { FFT_SIZE, ANALYSIS_SAMPLE_RATE } from './analysis.js';

let audioCtx = null;
let analyser = null;
let mixBus = null;
let masterGain = null;
let trackGain = null;
let synthGain = null;
let noiseBuffer = null;

export function ensureAudioGraph() {
  if (!audioCtx) {
    audioCtx = new AudioContext({ sampleRate: ANALYSIS_SAMPLE_RATE });

    analyser = audioCtx.createAnalyser();
    analyser.fftSize = FFT_SIZE;

    mixBus = audioCtx.createGain();
    masterGain = audioCtx.createGain();
    masterGain.gain.value = parseFloat(el.masterVol.value);
    trackGain = audioCtx.createGain();
    synthGain = audioCtx.createGain();

    const mediaSourceNode = audioCtx.createMediaElementSource(el.audioEl);
    mediaSourceNode.connect(trackGain);
    trackGain.connect(mixBus);
    synthGain.connect(mixBus);
    mixBus.connect(analyser);
    mixBus.connect(masterGain);
    masterGain.connect(audioCtx.destination);

    // Pre-build 0.5s white noise buffer for SID snare & hi-hat
    const len = Math.floor(audioCtx.sampleRate * 0.5);
    noiseBuffer = audioCtx.createBuffer(1, len, audioCtx.sampleRate);
    const ch = noiseBuffer.getChannelData(0);
    for (let i = 0; i < len; i++) ch[i] = Math.random() * 2 - 1;
  }
  if (audioCtx.state === 'suspended') {
    audioCtx.resume();
  }
}

/** Copies the latest FFT_SIZE samples into `buffer`. Returns false if nothing is playing. */
export function sampleLiveAudio(buffer) {
  if (!analyser || !state.isPlaying) return false;
  analyser.getFloatTimeDomainData(buffer);
  return true;
}

export function setMasterVolume(value) {
  if (masterGain && audioCtx) {
    masterGain.gain.setValueAtTime(value, audioCtx.currentTime);
  }
}

/** Playback position of the loaded file, or null when not playing a file. */
export function filePlaybackTime() {
  if (state.audioMode !== 'file' || el.audioEl.paused) return null;
  return el.audioEl.currentTime;
}

/** Position in the loaded song, playing or paused; null without a song (synth loop). */
export function songPosition() {
  return state.audioMode === 'file' ? el.audioEl.currentTime : null;
}

// ---------------------------------------------------------------------------
// C64 SID + Amiga Paula tracker pattern engine
// ---------------------------------------------------------------------------
function midiToFreq(m) {
  return 440 * Math.pow(2, (m - 69) / 12);
}

const SYNTH_PATTERNS = {
  'sid-hero': {
    bpm: 132,
    // Minor heroic C64 progression: Am - F - C - G
    bass: [
      45, 0, 45, 57, 45, 0, 57, 45, 41, 0, 41, 53, 41, 0, 53, 41,
      48, 0, 48, 60, 48, 0, 60, 48, 43, 0, 43, 55, 43, 55, 43, 47
    ],
    lead: [
      69, 0, 72, 0, 76, 0, 72, 76, 65, 0, 69, 0, 72, 0, 77, 76,
      72, 0, 76, 0, 79, 0, 76, 72, 71, 0, 74, 0, 79, 76, 74, 71
    ],
    arpOffsets: [0, 3, 7],
    chords: [
      [57, 60, 64], null, null, null, null, null, null, null,
      [53, 57, 60], null, null, null, null, null, null, null,
      [60, 64, 67], null, null, null, null, null, null, null,
      [55, 59, 62], null, null, null, null, null, null, null
    ]
  },
  'amiga-funk': {
    bpm: 124,
    bass: [
      40, 0, 52, 40, 0, 40, 43, 45, 47, 0, 59, 47, 0, 47, 50, 47,
      45, 0, 57, 45, 0, 45, 48, 50, 43, 0, 55, 43, 47, 0, 50, 52
    ],
    lead: [
      64, 0, 67, 71, 0, 74, 71, 0, 69, 0, 71, 67, 0, 64, 67, 0,
      69, 0, 72, 76, 0, 74, 72, 0, 71, 74, 71, 67, 64, 0, 67, 71
    ],
    arpOffsets: [0, 4, 7, 10],
    chords: [
      [52, 55, 59, 62], null, null, null, [52, 55, 59, 62], null, null, null,
      [55, 59, 62, 66], null, null, null, null, null, null, null,
      [57, 60, 64, 67], null, null, null, [57, 60, 64, 67], null, null, null,
      [55, 59, 62, 64], null, null, null, null, null, null, null
    ]
  }
};

let synthTimer = null;
let synthStep = 0;
let synthNextTime = 0;

function currentPattern() {
  return SYNTH_PATTERNS[el.synthPresetSelect.value] || SYNTH_PATTERNS['sid-hero'];
}

function scheduleSynthStep(stepIndex, time) {
  if (!audioCtx || !synthGain) return;
  const pat = currentPattern();
  const stepDur = 60 / pat.bpm / 4; // 16th note
  const idx = stepIndex % 32;

  // 1. Kick (steps 0, 4, 8, 12...)
  if (idx % 4 === 0) {
    const osc = audioCtx.createOscillator();
    const gain = audioCtx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(148, time);
    osc.frequency.exponentialRampToValueAtTime(36, time + 0.11);
    gain.gain.setValueAtTime(0.68, time);
    gain.gain.exponentialRampToValueAtTime(0.001, time + 0.15);
    osc.connect(gain);
    gain.connect(synthGain);
    osc.start(time);
    osc.stop(time + 0.16);
  }

  // 2. SID Noise Snare (steps 4, 12, 20, 28)
  if (idx % 8 === 4 && noiseBuffer) {
    const src = audioCtx.createBufferSource();
    src.buffer = noiseBuffer;
    const bp = audioCtx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.frequency.setValueAtTime(1750, time);
    bp.Q.value = 0.8;
    const gain = audioCtx.createGain();
    gain.gain.setValueAtTime(0.32, time);
    gain.gain.exponentialRampToValueAtTime(0.001, time + 0.14);
    src.connect(bp);
    bp.connect(gain);
    gain.connect(synthGain);
    src.start(time);
    src.stop(time + 0.15);
  }

  // 3. Crisp Hi-Hat (offbeat 16ths)
  if (idx % 2 === 1 && noiseBuffer) {
    const src = audioCtx.createBufferSource();
    src.buffer = noiseBuffer;
    const hp = audioCtx.createBiquadFilter();
    hp.type = 'highpass';
    hp.frequency.setValueAtTime(6800, time);
    const gain = audioCtx.createGain();
    gain.gain.setValueAtTime(0.11, time);
    gain.gain.exponentialRampToValueAtTime(0.001, time + 0.045);
    src.connect(hp);
    hp.connect(gain);
    gain.connect(synthGain);
    src.start(time);
    src.stop(time + 0.05);
  }

  // 4. SID/Paula Bass
  const bassMidi = pat.bass[idx];
  if (bassMidi > 0) {
    const osc = audioCtx.createOscillator();
    const filter = audioCtx.createBiquadFilter();
    const gain = audioCtx.createGain();
    osc.type = 'sawtooth';
    osc.frequency.setValueAtTime(midiToFreq(bassMidi), time);
    filter.type = 'lowpass';
    filter.frequency.setValueAtTime(1150, time);
    filter.frequency.exponentialRampToValueAtTime(220, time + stepDur * 0.9);
    filter.Q.value = 3.2;
    gain.gain.setValueAtTime(0.26, time);
    gain.gain.exponentialRampToValueAtTime(0.001, time + stepDur * 0.95);
    osc.connect(filter);
    filter.connect(gain);
    gain.connect(synthGain);
    osc.start(time);
    osc.stop(time + stepDur);
  }

  // 5. C64 Fast-Arp SID Lead
  const leadMidi = pat.lead[idx];
  if (leadMidi > 0) {
    const osc = audioCtx.createOscillator();
    const filter = audioCtx.createBiquadFilter();
    const gain = audioCtx.createGain();
    osc.type = 'square';
    filter.type = 'lowpass';
    filter.frequency.setValueAtTime(3400, time);
    filter.Q.value = 2.0;

    // Classic 50Hz C64 arpeggio step shifts within the note
    const arpTick = 0.036;
    for (let a = 0; a < 4; a++) {
      const off = pat.arpOffsets[a % pat.arpOffsets.length];
      osc.frequency.setValueAtTime(midiToFreq(leadMidi + off), time + a * arpTick);
    }

    gain.gain.setValueAtTime(0.001, time);
    gain.gain.linearRampToValueAtTime(0.14, time + 0.008);
    gain.gain.exponentialRampToValueAtTime(0.001, time + stepDur * 1.45);
    osc.connect(filter);
    filter.connect(gain);
    gain.connect(synthGain);
    osc.start(time);
    osc.stop(time + stepDur * 1.5);
  }

  // 6. Paula Warm Pad Chord
  const chord = pat.chords[idx];
  if (chord) {
    for (const note of chord) {
      const osc = audioCtx.createOscillator();
      const gain = audioCtx.createGain();
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(midiToFreq(note), time);
      osc.detune.setValueAtTime((Math.random() - 0.5) * 10, time);
      gain.gain.setValueAtTime(0.001, time);
      gain.gain.linearRampToValueAtTime(0.065, time + 0.03);
      gain.gain.exponentialRampToValueAtTime(0.001, time + stepDur * 7.5);
      osc.connect(gain);
      gain.connect(synthGain);
      osc.start(time);
      osc.stop(time + stepDur * 7.6);
    }
  }
}

export function startSynthLoop() {
  ensureAudioGraph();
  el.audioEl.pause();
  state.audioMode = 'synth';
  synthGain.gain.setValueAtTime(1, audioCtx.currentTime);
  trackGain.gain.setValueAtTime(0, audioCtx.currentTime);

  if (synthTimer) clearInterval(synthTimer);
  synthNextTime = audioCtx.currentTime + 0.04;
  synthTimer = setInterval(() => {
    if (!state.isPlaying || state.audioMode !== 'synth') return;
    const stepDur = 60 / currentPattern().bpm / 4;
    while (synthNextTime < audioCtx.currentTime + 0.14) {
      scheduleSynthStep(synthStep, synthNextTime);
      synthNextTime += stepDur;
      synthStep = (synthStep + 1) % 32;
    }
  }, 25);

  state.isPlaying = true;
  updateTransportUI();
}

export function stopSynthLoop() {
  if (synthTimer) {
    clearInterval(synthTimer);
    synthTimer = null;
  }
}

// ---------------------------------------------------------------------------
// File playback & transport
// ---------------------------------------------------------------------------

/**
 * Load an audio file for preview and export.
 * @param {{ name: string, url: string, key?: string }} track
 */
export function loadTrack(track, { autoplay = true } = {}) {
  ensureAudioGraph();
  stopSynthLoop();
  state.audioMode = 'file';
  state.track = { key: track.key || track.name, name: track.name, url: track.url };
  trackGain.gain.setValueAtTime(1, audioCtx.currentTime);
  synthGain.gain.setValueAtTime(0, audioCtx.currentTime);

  el.audioEl.src = track.url;
  el.audioEl.load();
  state.isPlaying = false;
  updateTransportUI();
  emit('track-loaded', state.track);

  if (autoplay) {
    el.audioEl.play().then(() => {
      setStatus(`Playing track: ${track.name}`);
    }).catch((err) => {
      setStatus(`Loaded ${track.name} (click Play to start): ${err.message}`, 'warn');
    });
  }
}

export function togglePlayPause() {
  ensureAudioGraph();
  if (state.audioMode === 'synth') {
    if (state.isPlaying) {
      state.isPlaying = false;
      stopSynthLoop();
      updateTransportUI();
    } else {
      startSynthLoop();
    }
  } else if (el.audioEl.paused) {
    el.audioEl.play().catch((e) => setStatus(e.message, 'err'));
  } else {
    el.audioEl.pause();
  }
}

export function pausePlayback() {
  if (state.audioMode === 'synth') {
    state.isPlaying = false;
    stopSynthLoop();
    updateTransportUI();
  } else {
    el.audioEl.pause();
  }
}

/** Stop everything and forget the loaded file (back to the synth test loop, not playing). */
export function unloadTrack() {
  stopSynthLoop();
  el.audioEl.pause();
  el.audioEl.removeAttribute('src');
  el.audioEl.load();
  state.track = null;
  state.audioMode = 'synth';
  state.isPlaying = false;
  el.seekSlider.value = 0;
  updateTransportUI();
  emit('track-unloaded');
}

export function updateTransportUI() {
  el.btnPlayPause.textContent = state.isPlaying ? '⏸ Pause' : '▶ Play';
  if (state.audioMode === 'synth') {
    el.audioSourceBadge.textContent = state.isPlaying ? 'SYNTH LOOP ON' : 'SYNTH READY';
    el.audioSourceBadge.title = '';
    el.seekSlider.disabled = true;
    el.seekSlider.value = 0;
    el.currentTimeText.textContent = 'LOOP // SYNTH';
  } else {
    el.audioSourceBadge.textContent = state.track?.name || 'AUDIO FILE';
    el.audioSourceBadge.title = state.track?.name || '';
    el.seekSlider.disabled = false;
  }
}

let seekDragging = false;

export function updateSeekUI() {
  if (state.audioMode !== 'file' || !el.audioEl.duration) return;
  el.currentTimeText.textContent = `${formatTime(el.audioEl.currentTime)} / ${formatTime(el.audioEl.duration)}`;
  if (!seekDragging) {
    el.seekSlider.max = el.audioEl.duration;
    el.seekSlider.value = el.audioEl.currentTime;
  }
}

export function wireTransport() {
  el.btnPlayPause.addEventListener('click', togglePlayPause);
  el.btnSynthLoop.addEventListener('click', () => {
    startSynthLoop();
    setStatus('Playing built-in C64 / Amiga chiptune synth loop');
  });
  el.synthPresetSelect.addEventListener('change', () => {
    if (state.audioMode === 'synth' && state.isPlaying) {
      setStatus(`Switched synth pattern: ${el.synthPresetSelect.selectedOptions[0].textContent}`);
    }
  });

  el.btnLoadAudio.addEventListener('click', async () => {
    // Native dialog that opens in media/tracks; plain file input as a browser fallback
    if (!window.studioAPI?.pickAudio) {
      el.audioFileInput.click();
      return;
    }
    const picked = await window.studioAPI.pickAudio();
    if (picked) loadTrack(picked);
  });
  el.audioFileInput.addEventListener('change', (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    loadTrack({ name: file.name, url: URL.createObjectURL(file), key: file.name });
    e.target.value = '';
  });

  el.masterVol.addEventListener('input', () => setMasterVolume(parseFloat(el.masterVol.value)));

  el.seekSlider.addEventListener('pointerdown', () => { seekDragging = true; });
  el.seekSlider.addEventListener('pointerup', () => { seekDragging = false; });
  el.seekSlider.addEventListener('input', () => {
    if (state.audioMode === 'file' && el.audioEl.duration) {
      el.audioEl.currentTime = parseFloat(el.seekSlider.value);
    }
  });

  // Keep state in sync with the element, whichever way playback was started or stopped
  el.audioEl.addEventListener('play', () => {
    if (state.audioMode !== 'file') return;
    state.isPlaying = true;
    updateTransportUI();
  });
  for (const evt of ['pause', 'ended']) {
    el.audioEl.addEventListener(evt, () => {
      if (state.audioMode !== 'file') return;
      state.isPlaying = false;
      updateTransportUI();
    });
  }
}
