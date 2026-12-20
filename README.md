# SID & Paula Studio

A desktop music visualizer and video maker. Load a song, stack animated layers on a 16:9 stage, and
export a finished video for YouTube.

It was made for **Commodore 64 and Amiga game music remixes** (SID and Paula are the sound chips of
those two machines), and the look and built-in sprites come from that world. Nothing in it depends
on that music though: **it works with any song**, in any genre. See
[Using it for other music](docs/GUIDE.md#using-it-for-other-music).

![A frame made with SID & Paula Studio: spectrum, circular scope, superscope and pixel sprites over a neon grid](docs/images/stage.png)

## Download

Get the portable Windows exe (64-bit) from the
[latest release](https://github.com/clyder/music_audio_visualizer/releases/latest). There is nothing
to install: put it in a folder of its own and run it. It creates a `media` folder next to itself for
your songs, images, layouts and finished videos.

The exe is not code-signed, so Windows may show a SmartScreen warning the first time.

## Quick start

1. Put your songs in `media/tracks`, then pick one in the **Media Folder** tab (or use
   **📂 Load Audio**).
2. Add and arrange layers: spectrum, scopes, sprites, starfield, smoke, title and more.
3. Choose what each layer reacts to: the kick, the bass, the melody, the beat.
4. Fill in the **Song Credits** tab.
5. Press **⬇ Export Video**. The result is in `media/exports`.

No song at hand? Press **♪ Synth Loop** to try everything with a built-in tune.

**[Read the user guide](docs/GUIDE.md)** for a full example workflow and an explanation of every option.

![The app: layers on the left, the stage in the middle, the inspector on the right](docs/images/app.png)

## Features

- **Layers:** backdrop with floor grid, starfield, smoke, spectrum, oscilloscope, formula-driven
  superscopes, pixel sprites, images and animations, gameplay video, track title and song credits.
- **Reacts to the music:** every layer has its own frequency curve, and can follow the drums, the
  harmonic part, the center of the mix or the melody, by level, by hits or on the beat.
- **Song analysis:** tempo, beats and melody, plus the song's own kick, bass, lead and hi-hat ranges.
- **Look:** glow, floor reflections, blend modes, CRT scanlines, movement on the beat.
- **Editing:** drag and resize on the stage, solo, right-click layer list, undo/redo.
- **Layouts:** save a look, with or without its song, and reuse it.
- **Export:** MP4 or WebM, 720p to 1440p, 30 or 60 fps, up to 3× antialiasing. Frames are rendered one
  by one, so a slow PC takes longer but never drops frames.
- **Batch:** queue several songs, or all saved layouts at once, and export them in one go.
- **Claude bridge (optional):** copy a prompt into a [Claude](https://claude.ai) chat and import the
  layout it designs. The app has no account or API key and sends nothing to Claude by itself.

## Running from source

Requires [Node.js](https://nodejs.org) (LTS).

```powershell
npm install
npm start
```

To build the portable exe, run `npm run dist`. It is written to
`dist/SID-Paula-Studio-1.1.1-portable.exe`.

When running from source, the app uses `./media` in the project if it exists, otherwise `../media`.

## How it was made

This app is fully "vibe coded": the code was written by AI, first with Google Gemini and then with
Anthropic's Claude. The ideas, direction and testing are by [clyder](https://github.com/clyder).

## Credits

**Software in the app**

| Project | Used for | License |
| --- | --- | --- |
| [Essentia / essentia.js](https://mtg.github.io/essentia.js/) by the Music Technology Group, Universitat Pompeu Fabra | Beat tracking and melody detection | AGPL-3.0 |
| [Mediabunny](https://mediabunny.dev) by Vanilagy | Writing MP4 and WebM files, reading gameplay clips | MPL-2.0 |
| [@mediabunny/aac-encoder](https://mediabunny.dev/guide/extensions/aac-encoder) by Vanilagy, built on [FFmpeg](https://ffmpeg.org) | AAC audio | MPL-2.0, FFmpeg part LGPL-2.1 or later |
| [Electron](https://www.electronjs.org) | The desktop app itself | MIT |

The exe is built with [electron-builder](https://www.electron.build) (MIT).

**Ideas and inspiration**

- **Winamp AVS** (Advanced Visualization Studio) by Justin Frankel and Nullsoft: the superscope, where a
  shape is drawn by x/y formulas, is its idea. The *AVS Spiral* and *AVS 3D Scope Dish* presets are
  adapted from examples that came with AVS; the other presets named *AVS* follow its style. No other
  AVS code is used.
- **Amiga Boing Ball** by Dale Luck and R.J. Mical: the model for the ball sprite.
- **Harmonic/percussive separation** by median filtering (Derry FitzGerald, 2010): the idea behind the
  drums and harmonic sources.
- **Butterfly curve** by Temple H. Fay: the formula behind the superscope preset of that name.
- The composers and the C64 and Amiga scenes, whose music is the reason this exists.

Full notices are in [THIRD-PARTY-NOTICES.md](THIRD-PARTY-NOTICES.md).

## License

[GNU Affero General Public License v3.0](LICENSE), the same license as Essentia, which the app
includes. You may use, change and share the app; if you share it, include or offer the complete source
code under the same license.

The license covers the app, not what you put into it. You need the right to use any songs, logos,
images and gameplay clips in the videos you publish.

This is a fan project. It is not affiliated with or endorsed by the owners of the Commodore, Amiga or
Winamp names, or by any game publisher.
