# Third-party software and notices

SID & Paula Studio is licensed under the GNU Affero General Public License v3.0; see
[LICENSE](LICENSE). It includes or builds on the following work.

## Essentia / essentia.js

**essentia.js 0.1.3** (Essentia, Music Technology Group, Universitat Pompeu Fabra) is used for beat
tracking (RhythmExtractor2013) and melody extraction (PredominantPitchMelodia).

- Website: https://essentia.upf.edu
- Source: https://github.com/MTG/essentia.js
- License: GNU Affero General Public License v3.0 (AGPL-3.0). The full text ships with the app at
  `resources/app.asar/node_modules/essentia.js/LICENSE`.
- Reference: Albin Correya, Dmitry Bogdanov, Luis Joglar-Ongay, Xavier Serra, "Essentia.js: A
  JavaScript Library for Music and Audio Analysis on the Web", ISMIR 2020.

Because Essentia is AGPL-3.0, anyone who receives this app is entitled to its complete source code
(including SID & Paula Studio's own source) under the same license. When you share the app, share
the source with it or offer it on request.

## Mediabunny and @mediabunny/aac-encoder

Version 1.65.2, by Vanilagy. Used to write videos, read gameplay clips and encode AAC audio.

- Website: https://mediabunny.dev
- Source: https://github.com/Vanilagy/mediabunny
- License: Mozilla Public License 2.0 (MPL-2.0)

The AAC encoder contains an unmodified build of **FFmpeg**'s encoder (https://ffmpeg.org), licensed
under the LGPL v2.1 or later. Its license files ship with the app in
`node_modules/@mediabunny/aac-encoder/licenses/ffmpeg`.

## Electron

Version 45.5.0, MIT license, https://www.electronjs.org. Electron includes Chromium, Node.js and
FFmpeg; their licenses are in `LICENSES.chromium.html`, which is part of the packaged app.

## Winamp AVS

The superscope layer is modelled on the superscope of Advanced Visualization Studio (AVS) for Winamp.
The formulas of the presets "AVS Spiral" and "AVS 3D Scope Dish" are adapted from the examples in
AVS ("Spiral" and "3D Scope Dish"), which was released under this license:

```text
Copyright 2005 Nullsoft, Inc.
All rights reserved.

Redistribution and use in source and binary forms, with or without modification,
are permitted provided that the following conditions are met:

  * Redistributions of source code must retain the above copyright notice,
    this list of conditions and the following disclaimer.

  * Redistributions in binary form must reproduce the above copyright notice,
    this list of conditions and the following disclaimer in the documentation
    and/or other materials provided with the distribution.

  * Neither the name of Nullsoft nor the names of its contributors may be used to
    endorse or promote products derived from this software without specific prior written permission.

THIS SOFTWARE IS PROVIDED BY THE COPYRIGHT HOLDERS AND CONTRIBUTORS "AS IS" AND ANY EXPRESS OR
IMPLIED WARRANTIES, INCLUDING, BUT NOT LIMITED TO, THE IMPLIED WARRANTIES OF MERCHANTABILITY AND
FITNESS FOR A PARTICULAR PURPOSE ARE DISCLAIMED. IN NO EVENT SHALL THE COPYRIGHT OWNER OR
CONTRIBUTORS BE LIABLE FOR ANY DIRECT, INDIRECT, INCIDENTAL, SPECIAL, EXEMPLARY, OR CONSEQUENTIAL
DAMAGES (INCLUDING, BUT NOT LIMITED TO, PROCUREMENT OF SUBSTITUTE GOODS OR SERVICES; LOSS OF USE,
DATA, OR PROFITS; OR BUSINESS INTERRUPTION) HOWEVER CAUSED AND ON ANY THEORY OF LIABILITY, WHETHER
IN CONTRACT, STRICT LIABILITY, OR TORT (INCLUDING NEGLIGENCE OR OTHERWISE) ARISING IN ANY WAY OUT
OF THE USE OF THIS SOFTWARE, EVEN IF ADVISED OF THE POSSIBILITY OF SUCH DAMAGE.

```
