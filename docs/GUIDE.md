# User guide

- [Example: from song to finished video](#example-from-song-to-finished-video)
- [The window](#the-window)
- [The media folder](#the-media-folder)
- [Working on the stage](#working-on-the-stage)
- [Layer settings](#layer-settings)
- [Reacts To: how a layer follows the music](#reacts-to-how-a-layer-follows-the-music)
- [Layer types](#layer-types)
- [Song credits](#song-credits)
- [Layouts](#layouts)
- [Export settings](#export-settings)
- [Batch export](#batch-export)
- [Designing layouts with Claude](#designing-layouts-with-claude)
- [Using it for other music](#using-it-for-other-music)
- [Keyboard shortcuts](#keyboard-shortcuts)
- [Good to know](#good-to-know)

## Example: from song to finished video

1. **Add the song.** Copy the file to `media/tracks` and click it in the **Media Folder** tab. The app
   starts analyzing it in the background.
2. **Fill in the credits.** In the **Song Credits** tab, type the track name, game, composer, system and
   year. They are saved for this song automatically.
3. **Choose a starting point.** Load a saved layout, or begin with the default one and delete what you
   don't need.
4. **Build the scene.** Add layers from **Add Layer**. A combination that works well:
   - a *Backdrop* at the bottom, with a *Starfield* above it
   - a wide *Spectrum* across the frame
   - an *Oscilloscope* in **Circular Scope** mode, or a *Superscope*, as the centerpiece
   - one or two sprites at the sides, with **Reflect on the floor** switched on
   - *Track Title* at the top and *Song Credits* at the bottom
5. **Make it move.** Select a sprite, click **Song Kick** under *Reacts To*, choose **Hits**, and raise
   **Hop** and **Scale** a little. Set the centerpiece to **Song Lead** so it follows the melody.
   Giving each layer a different part of the song looks better than everything jumping at once.
6. **Play the song** and adjust. Check a quiet part and a loud part.
7. **Save the layout** under a name. It remembers the song too.
8. **Make a test export** at 720p with AA off. It is quick, and shows exactly what you will get.
9. **Export the real one,** for example at 1440p, 60 fps, Q: High, AA: 2×. The video is in
   `media/exports`.
10. **Copy the description.** **Copy Credits** in the Song Credits tab gives you text for the YouTube
    description.

For the next song, load the same layout with **Load layout**, change the colors and sprites, and save
it under a new name. When you have several, export them together with [Batch](#batch-export).

## The window

![The app window](images/app.png)

| Area | What it does |
| --- | --- |
| Top bar | Play, volume, synth loop, loading a song, export settings, **Export Video** and **Batch** |
| Left, **Layers** | Saved layouts, adding layers, and the **Canvas Stack** (all layers, topmost first) |
| Left, **Media Folder** | Songs, sprites, gameplay clips and finished videos |
| Middle | The stage, a live preview of the video, with the song position below it |
| Right, **Inspector** | All settings of the selected layer |
| Right, **Song Credits** | Information about the song, and the YouTube text |

**♪ Synth Loop** plays a built-in tune, for trying things without a song. **⟲ Reset** returns the app
to its starting state; saved layouts, song credits and the batch queue are kept.

## The media folder

```text
media/
  tracks/          songs (mp3, wav, ogg, flac, m4a, aac, opus), sub-folders allowed
  sprites/         images (png, jpg, gif, webp, svg, bmp), sub-folders allowed
  videos/          gameplay clips (mp4, webm, mkv, mov, m4v)
  layouts/         saved layouts
  exports/         finished videos
  track-info.json  song credits
  render-queue.json  the batch queue
```

With the portable exe, `media` is next to the exe. To back up your work, copy this folder.

Images and clips in a folder named after the game, for example `sprites/Turbo Outrun/`, are matched to
its songs automatically.

You can also drop a song or an image straight onto the stage. For songs you want to keep working on,
use `media/tracks`: a dropped song can't be reopened later from a layout or the batch queue.

## Working on the stage

| To do this | Do that |
| --- | --- |
| Select a layer | Click it on the stage or in the Canvas Stack. Only visible pixels count, not the frame. |
| Move the selected layer | Hold the mouse button anywhere on the stage and drag |
| Resize it | Drag the corner handles |
| Reach a layer behind others | Click again in the same place, or right-click for a list of the layers there |
| Deselect | Esc |
| Change the order | Drag in the Canvas Stack, or use ▲ ▼. The top of the list is in front. |
| Hide a layer | 👁 in the Canvas Stack. Hidden layers are not exported. |
| See one layer alone | ◎ (solo) in the Canvas Stack. Solo affects only the preview, never the export. |
| Hide frames and handles | Untick **Guides**. You can't select or drag on the stage while it is off. |

**CRT Scanlines**, below the stage, adds old-monitor lines over the whole picture, also in the video.

## Layer settings

Every layer has these:

| Setting | Meaning |
| --- | --- |
| X, Y, Width, Height | Position and size, as a percentage of the frame |
| Opacity | How see-through the layer is |
| Blend Mode | **Normal** covers what is behind. **Screen** and **Additive** add light, good for scopes and glows. |
| Scale | How much it grows with the music |
| Hop | How far it jumps up with the music |
| Glow, Glow Color | Size and color of the glow. **Auto** uses the layer's own color. |
| Tilt | How far it swings from side to side |
| Floor Reflection | A mirrored copy below the layer, at its bottom edge or at the horizon, with strength, fade, squash and blur. Not for the backdrop. |

Hop and glow are in pixels at 720p and grow with the export resolution, so the picture looks the same
at every size.

## Reacts To: how a layer follows the music

![The Reacts To panel](images/reacts-to.png)

**The graph** shows frequencies from bass (left) to treble (right). The line sets how strongly each
one drives the layer: drag the points up or down, drag across to paint, double-click a point to reset
it. The bar on the right shows the current reaction.

**Presets** set the line for you:

- **Bass, Kick, Low-Mid, Snare, High-Mid, Hi-Hats, Treble, Full** are fixed ranges.
- **Song Kick, Song Bass, Song Lead, Song Hats** use the ranges measured in this song. A layer set to one
  of these adjusts itself to every song you load, which makes layouts easy to reuse.

**Source** chooses which part of the song is used:

| Source | What it follows |
| --- | --- |
| Full mix | Everything |
| Percussive | Drums and other short sounds |
| Harmonic | Melody, bass, vocals and other sustained sounds |
| Center | What sits in the middle of the stereo mix, usually the lead or vocal |
| Melody | The lead notes |

**Mode** chooses how it reacts:

| Mode | Behavior | Good for |
| --- | --- | --- |
| Level | Follows how loud the range is | Smooth movement, spectrums, scopes |
| Hits | Reacts to sudden hits | Kicks and snares |
| Beat | A steady pulse on every beat, every 2nd beat or once per bar | Steady bouncing |

The song-based options need the song to be analyzed first, which takes a little while after loading.
The separation is a fast approximation, not AI stem splitting, so some sound leaks between sources.

## Layer types

| Layer | What it is | Main options |
| --- | --- | --- |
| **Backdrop** | Background with sky, copper bars and a moving floor grid | Style, colors, grid lines, speed, horizon haze, stars |
| **Starfield** | Stars flying towards you | Amount, speed, size, warp streaks, vanishing point |
| **Smoke / Fog** | Drifting smoke | Color, density, speed, pulse with the music |
| **Spectrum** | Equalizer bars | LED, solid or mirrored; number of bars; three colors; falling peaks |
| **Oscilloscope** | The sound wave | Phosphor trace, filled or circular; line width; trail |
| **Superscope** | Shapes drawn by formulas, as in Winamp AVS | Presets or your own formulas; lines, ribbon or dots |
| **Pixel Sprite** | Built-in pixel art, or pixel art made by Claude | Boing ball, C64, floppy disk, SID chip, joystick, invader |
| **Image Sprite** | Your own image, GIF, sprite sheet or numbered image sequence | Source, animation speed, sheet columns and rows, crisp pixels, mirror |
| **Video** | A gameplay clip | Fit, loop, start, speed, darken, blur, saturation, tint, frame |
| **Track Title** | The song name from Song Credits | Text above the title, alignment, colors |
| **Song Credits** | A card with track, game, composer and system | Font size, colors, card opacity |

**Superscope formulas** give `x` and `y` from -1 to 1 for each point of a line. You can use:

| Name | Value |
| --- | --- |
| `i` or `n` | Position along the line, 0 to 1 |
| `t` | Time in seconds |
| `v` | The sound wave at this point, -1 to 1 |
| `b`, `m`, `h` | Bass, middle and treble level |

Functions such as `sin`, `cos`, `abs`, `pow`, `exp` and `floor` work, and so does `PI`. A circle that
moves with the sound:

```text
x = cos(i * PI * 2) * (0.5 + v * 0.3)
y = sin(i * PI * 2) * (0.5 + v * 0.3)
```

**Image sequences:** files named `frame_001.png`, `frame_002.png` and so on in `media/sprites` are
recognized as an animation.

**Credits font size:** larger text first uses up the free space in the card. The card only grows when
the text can't fit any other way.

## Song credits

The **Song Credits** tab holds the track name, game, composer, system and year, a link to the original
tune, and your own remix or channel credit. They fill the Track Title and Song Credits layers and the
YouTube text. Everything is saved per song as you type.

**Game Sprite 1 and 2** and **Game Video** are images and a clip for this song. A layout whose layers use
them shows the right pictures for every song.

For C64 and Amiga tunes, [CSDb](https://csdb.dk) and the
[High Voltage SID Collection](https://www.hvsc.c64.org) are good places to look up who wrote what.

## Layouts

A layout stores all layers, the export settings and the scanlines switch, plus the song that was open.

- **Load layout** puts the look on the song that is open now.
- **Load + ♪ song** also opens the song it was saved with.
- **Save** with an existing name replaces that layout, after asking.

Loading a layout also changes the export settings in the top bar to the ones saved with it. Your last
session is restored when you start the app.

## Export settings

| Setting | Choices | Tip |
| --- | --- | --- |
| Resolution | 720p, 1080p, 1440p | 1440p usually looks better on YouTube, even for people watching in 1080p |
| Frame rate | 30, 60 fps | 60 is smoother for fast movement; 30 is quicker to export |
| Format | MP4, WebM | MP4 (H.264 and AAC) plays almost everywhere; WebM uses VP9 and Opus |
| Q | Standard, High, Max | Video bitrate: 1×, 2× or 3× YouTube's recommended upload bitrate. Higher means larger files. |
| AA | Off, 2×, 3× | Smooths edges by drawing every frame larger. 3× is the slowest. |

Video bitrates in Mbit/s:

| | 30 fps: Standard / High / Max | 60 fps: Standard / High / Max |
| --- | --- | --- |
| 720p | 5 / 10 / 15 | 7.5 / 15 / 22.5 |
| 1080p | 8 / 16 / 24 | 12 / 24 / 36 |
| 1440p | 16 / 32 / 48 | 24 / 48 / 72 |

Exporting the same song again never overwrites the earlier video.

## Batch export

![The render queue with three songs](images/batch.png)

**⬇ Batch…** opens the render queue, for exporting several songs in one go.

- **＋ Add current to queue** adds the open song with its layers, credits and export settings.
- **＋ Add all saved layouts** adds every layout together with its song. Clicking it again refreshes the
  entries without making duplicates. Layouts without a song are skipped and listed.
- **Same export settings for all songs** exports the whole list with the settings you choose there. Each
  entry keeps its own settings for when you untick it.
- On each entry: **▲ ▼** change the order, **⟲** opens it in the editor, **↻** marks it to be exported
  again, **✕** removes it.

To change an entry, press **⟲**, edit it, open Batch again and press **⟳ Update entry in queue**. An entry
is a copy: changing the layout afterwards doesn't change the queue.

While exporting you can stop after the current song or cancel right away. The PC is kept awake, and the
queue is saved, so you can close the app and go on later.

## Designing layouts with Claude

This part is optional. It works through the normal [Claude](https://claude.ai) chat: you copy a prompt
from the app and bring the answer back.

1. Load the song and give the app a moment to analyze it. The tempo and instrument ranges become part of
   the prompt.
2. Click **📋 Copy for Claude** for a new design, or **✏️ Refine with Claude** to change the current one.
3. Choose a visual style and click **📋 Copy prompt**:
   - **Modern pixel art, audio first** includes detailed art direction
   - **Vector art** asks for smooth shapes
   - **Free choice** adds no style rules
4. Paste it into a Claude chat and replace the `<<< … >>>` line with your idea, such as "night race, calm
   colors, the car bounces on the kick".
5. Click **📥 Import from Claude**. Paste the whole answer, or open or drop the `.json` file you were given.
6. Read the list of changes, then click **Apply**. **↶ Undo import** brings the previous layout back.

When refining, existing artwork is sent only as a placeholder and put back on import, which keeps the
prompt short. Tick **Include full artwork** if Claude should edit the artwork, or **Redraw in this style**
to have the whole layout redrawn.

Claude may suggest a game logo from the web. The app shows where it comes from and downloads it only if
you click to do so. Check that you are allowed to use it.

## Using it for other music

The app doesn't care what kind of music it plays. To move away from the retro computer look:

- Replace the pixel sprites with your own images: an album cover, a band logo, a photo.
- Choose the **Synthwave Grid** or **Deep CRT Starfield** backdrop, or cover the backdrop with a
  full-frame image or video.
- Turn off **CRT Scanlines**.
- The **Song Credits** card always has the labels *Track, Game, Composer* and *System*. Use **Track
  Title** alone if they don't suit your song.
- Check the YouTube text before you post it. Its labels are the same, and empty fields show *N/A* or
  *Commodore 64 / Amiga*.

In **Copy for Claude** you can describe any theme you like in the `<<< … >>>` line.

## Keyboard shortcuts

| Key | Action |
| --- | --- |
| Ctrl+Z | Undo |
| Ctrl+Y or Ctrl+Shift+Z | Redo |
| Esc | Deselect the layer, or close a window |

Undo covers changes to layers. It doesn't cover song credits or export settings.

## Good to know

- **Export is slow?** Lower AA first, then the resolution or frame rate. Glow, smoke, reflections and many
  layers also take time.
- **Files are large?** Use Q: Standard. YouTube compresses every upload again anyway.
- **Keep the app open** while it exports.
- **Song Kick, Song Bass and the others are greyed out?** The song isn't analyzed yet, or you are using the
  synth loop.
- **A song or image is missing after moving files?** Layouts remember the place inside `media`. Put the file
  back, or choose it again.
