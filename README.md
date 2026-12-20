# SID & Paula Studio

A desktop music visualizer for **Commodore 64 and Amiga game music remixes**. Load an MP3,
stack animated layers on a 16:9 stage, and export a finished video for YouTube, faster than real
time.

Built with Electron. Windows portable build.

## Features

- **Layers:** backdrop with floor grid and horizon, starfield, smoke/fog, spectrum,
  oscilloscope, superscope (formula-driven scopes), pixel sprites (built-in C64/Amiga art),
  image sprites (PNG/GIF/SVG, frame sequences), sprite paths over time, gameplay video, track title and song credits.
- **Music reactivity:** each layer picks a frequency range on the "Reacts To" graph, a source
  (full mix / percussive / harmonic / center / melody) and a mode (level, hits, beat). Song
  analysis finds the song's own kick, bass, lead and hi-hat zones.
- **Beat and melody tracking** with [Essentia](https://essentia.upf.edu) (essentia.js), run in a
  worker.
- **Look:** glow, floor reflections, blend modes, opacity, hop/scale/tilt on the beat, CRT
  scanlines.
- **Editing:** drag and resize on the stage, Canvas Stack with drag reorder and solo, pixel-based
  picking (clicks go to what is actually drawn), right-click list of layers under the pointer,
  undo/redo (Ctrl+Z / Ctrl+Y), Esc to deselect.
- **Layouts:** save and load layouts, optionally with their song and credits; the last session
  is restored on start.
- **Song credits:** track, game, composer, system/year, remixer and a link to the original tune,
  remembered per song; one-click YouTube description text.
- **Export:** MP4 (H.264 + AAC) or WebM (VP9 + Opus), 720p/1080p/1440p, 30/60 fps, 2× or 3×
  supersampled antialiasing resolved on the GPU, hardware encoding. Batch queue for several
  songs: add them one by one or all saved layouts at once, optionally with the same export
  settings for the whole list.
- **Claude bridge:** copy a prompt describing the song and current layout, paste Claude's reply
  (or open its .json file) back to build a new layout or refine the current one; changes are listed before they apply.

## Running from source

Requires [Node.js](https://nodejs.org) (LTS).

```powershell
npm install
npm start
```

## Building the portable exe

```powershell
npm run dist
```

The exe is written to `dist/SID-Paula-Studio-1.1.0-portable.exe`.

## The media folder

The app reads and writes a `media` folder, which is **not** part of this repository:

- Running from source: `./media` in the project, or `../media` when the code lives in a
  sub-folder next to the exe (for example `<app>/_src` and `<app>/media`).
- Portable exe: `media` next to the exe.

```text
media/
  tracks/          songs (MP3 etc.), sub-folders allowed
  sprites/         images for image sprites, sub-folders allowed
  videos/          gameplay clips
  layouts/         saved layouts (.autosave.json is the last session)
  exports/         rendered videos
  track-info.json  song credits per track
  render-queue.json
```

Sprites and videos in a folder named after the game (for example `sprites/Turbo Outrun/`) are
matched to its songs automatically.

## Third-party software and license

Uses Essentia / essentia.js (AGPL-3.0), mediabunny and @mediabunny/aac-encoder (MPL-2.0) and
Electron (MIT). See [THIRD-PARTY-NOTICES.md](THIRD-PARTY-NOTICES.md).

Because Essentia is AGPL-3.0, anyone who receives the app is entitled to its complete source
code under the same license.
