# Third-party material

Design Chamber is MIT licensed (see `LICENSE`). This file lists what it ships that other people made, under which
licence, and where it came from. Each entry was checked against its upstream source on the date given.

## Whiteboard fonts

The whiteboard draws text with four bundled font families, so a board looks the same in the editor, in the
pictures `dc check` takes and in exports, offline. All four are under the **SIL Open Font License 1.1**. Each
family's licence text sits next to its font files in `src/shared/board/fonts/files/<folder>/OFL.txt`, and the
build copies both into `dist/panel/fonts/<folder>/`.

| Board font | Family | Version | Licence | Copyright | Upstream | Checked |
|---|---|---|---|---|---|---|
| sans | Inter | 4.1 (fonts say 4.001) | SIL OFL 1.1 | Copyright (c) 2016 The Inter Project Authors (https://github.com/rsms/inter) | https://github.com/rsms/inter | 2026-12-20 |
| serif | Source Serif 4 | 4.005R (fonts say 4.005) | SIL OFL 1.1, Reserved Font Name "Source" | Copyright 2014 - 2023 Adobe (http://www.adobe.com/), with Reserved Font Name 'Source'. All Rights Reserved. Source is a trademark of Adobe in the United States and/or other countries. | https://github.com/adobe-fonts/source-serif | 2026-12-20 |
| mono | JetBrains Mono | 2.304 | SIL OFL 1.1 | Copyright 2020 The JetBrains Mono Project Authors (https://github.com/JetBrains/JetBrainsMono) | https://github.com/JetBrains/JetBrainsMono | 2026-12-20 |
| hand | Shantell Sans | 1.011 | SIL OFL 1.1 | Copyright 2022 The Shantell Sans Project Authors (https://github.com/arrowtype/shantell-sans) | https://github.com/arrowtype/shantell-sans | 2026-12-20 |

Each face ships in four styles: regular, bold, italic and bold italic (16 files, 748,100 bytes in all).

### Where each file came from

**Inter** (folder `inter/`)
- Licence: `LICENSE.txt` from https://raw.githubusercontent.com/rsms/inter/master/LICENSE.txt, identical to the
  `LICENSE.txt` inside the release archive.
- Fonts: `web/Inter-Regular.woff2`, `Inter-Bold.woff2`, `Inter-Italic.woff2`, `Inter-BoldItalic.woff2` from the
  release archive `Inter-4.1.zip` (https://github.com/rsms/inter/releases/download/v4.1/Inter-4.1.zip, SHA-256
  `9883fdd4a49d4fb66bd8177ba6625ef9a64aa45899767dde3d36aa425756b11e`).
- Changed: subset (see "How the subsets were made").

**Source Serif 4** (folder `source-serif-4/`)
- Licence: `LICENSE.md` from https://raw.githubusercontent.com/adobe-fonts/source-serif/release/LICENSE.md, saved as
  `OFL.txt`. Its text matches the `LICENSE.md` in the release's desktop archive apart from one trailing space.
- Fonts: `TTF/SourceSerif4-Regular.ttf.woff2`, `-Bold`, `-It` and `-BoldIt` from the release archive
  `source-serif-4.005_WOFF2.zip` (https://github.com/adobe-fonts/source-serif/releases/download/4.005R/source-serif-4.005_WOFF2.zip,
  SHA-256 `af10e80dcd2296748b04cb9917db9f7ba0ae65101165fd2f0c16b9812d9abd28`), saved as `SourceSerif4-Regular.woff2`,
  `-Bold`, `-Italic` and `-BoldItalic`.
- **Not changed.** The font data is byte for byte Adobe's. The licence reserves the name "Source", and a subset is a
  Modified Version that could not keep it, so the files ship whole rather than renamed. Only the file names differ.

**JetBrains Mono** (folder `jetbrains-mono/`)
- Licence: `OFL.txt` from https://raw.githubusercontent.com/JetBrains/JetBrainsMono/master/OFL.txt. It differs from
  the `OFL.txt` in the release archive only in the address of the licence FAQ.
- Fonts: `fonts/webfonts/JetBrainsMono-Regular.woff2`, `-Bold`, `-Italic` and `-BoldItalic` from the release archive
  `JetBrainsMono-2.304.zip` (https://github.com/JetBrains/JetBrainsMono/releases/download/v2.304/JetBrainsMono-2.304.zip,
  SHA-256 `6f6376c6ed2960ea8a963cd7387ec9d76e3f629125bc33d1fdcd7eb7012f7bbf`).
- Changed: subset.

**Shantell Sans** (folder `shantell-sans/`)
- Licence: `OFL.txt` from https://raw.githubusercontent.com/arrowtype/shantell-sans/main/OFL.txt, identical to
  `2 - License.txt` inside the release archive.
- Fonts: the "Normal" static styles `Web/Static/Shantell_Sans-Normal-Regular.woff2`, `-Normal-Bold`,
  `-Normal-Regular_Italic` and `-Normal-Bold_Italic` from the release archive `Shantell_Sans_1.011.zip`
  (https://github.com/arrowtype/shantell-sans/releases/download/1.011/Shantell_Sans_1.011.zip, SHA-256
  `7562b90399eae6339f89079c917235823fca1cabda3bab624bbacaefa7abe558`), saved as `ShantellSans-Regular.woff2`,
  `-Bold`, `-Italic` and `-BoldItalic`.
- Changed: subset.

### How the subsets were made

Inter, JetBrains Mono and Shantell Sans reserve no font name, so they are cut down to what a whiteboard needs with
fontTools 4.69.1 (`fonttools subset`, WOFF2 written with Brotli 1.2.1):

- Characters kept, where the font has them: Basic Latin, Latin-1, Latin Extended-A and -B, IPA extensions and
  spacing modifiers, combining diacritics, Greek, Latin Extended Additional, general punctuation, currency signs,
  letterlike symbols, number forms, arrows, mathematical operators, miscellaneous technical, enclosed
  alphanumerics, box drawing, block elements, geometric shapes, miscellaneous symbols, dingbats, miscellaneous
  symbols and arrows, the Latin ligatures at U+FB00 to U+FB06, U+FEFF and U+FFFD.
- Layout features kept: `ccmp`, `locl`, `mark`, `mkmk`. Kerning (`kern`), ligatures (`liga`) and contextual
  alternates (`calt`) are dropped, so every renderer draws each character at the advance width the board's own
  text layout uses.
- Hinting removed. Every name table entry is kept, including the copyright notice and the licence fields.

The command, per file:

```
fonttools subset <font>.woff2 --unicodes="U+0000-024F,U+0250-02FF,U+0300-036F,U+0370-03FF,U+1E00-1EFF,U+2000-206F,U+20A0-20CF,U+2100-214F,U+2150-218F,U+2190-21FF,U+2200-22FF,U+2300-23FF,U+2460-24FF,U+2500-257F,U+2580-259F,U+25A0-25FF,U+2600-26FF,U+2700-27BF,U+2B00-2BFF,U+FB00-FB06,U+FEFF,U+FFFD" \
  --layout-features='ccmp,locl,mark,mkmk' --name-IDs='*' --name-languages='*' --name-legacy \
  --no-hinting --notdef-outline --flavor=woff2 --output-file=<out>.woff2
```

The modified fonts stay under the SIL Open Font License 1.1, as the licence requires.

### Metrics

`src/shared/board/fonts/metrics.generated.ts` holds numbers read from these fonts (advance widths and vertical
metrics) by `scripts/gen-board-metrics.mjs`. Run it again after changing any font file; a test fails until you do.

## Emoji picker data

The whiteboard's emoji picker (Insert, Emoji) searches a bundled list of emoji: each one's character, English name,
search words, group and whether it takes a skin tone. The list is the committed file
`src/ui/whiteboard/emoji/emoji-data.generated.ts` (1,923 emoji, about 87 KB), made from the `emojibase-data` package by
`scripts/gen-emoji-data.mjs`. No emoji picture is bundled: the emoji itself is drawn by the computer's own emoji font.

| Part | What it is | Version | Licence | Copyright | Upstream | Checked |
|---|---|---|---|---|---|---|
| Package | `emojibase-data` (and `emojibase`) | 18.0.0 | MIT | Copyright (c) 2017-2019 Miles Johnson | https://github.com/milesj/emojibase | 2026-12-21 |
| Names and search words | English emoji names from the Unicode emoji data files, search words from the Unicode CLDR annotations, both as packaged by `emojibase-data` | the data in `emojibase-data` 18.0.0 | Unicode License v3 (https://www.unicode.org/license.txt) | Copyright © 1991-2026 Unicode, Inc. | https://www.unicode.org | 2026-12-21 |

- The MIT line above is copied from the `LICENSE` file inside the installed `emojibase-data` 18.0.0 package. Its
  `package.json` says version 18.0.0 and licence MIT, the same as the header of the generated file. The full MIT
  licence text follows below.
- The Unicode line is copied from the Unicode License v3 text as published at https://www.unicode.org/license.txt on
  the date above. The licence asks that its copyright and permission notice appear with all copies of the data. The
  full licence text follows below.
- `emojibase-data` is not a dependency of the extension. It is read only to make the committed file, and its code is
  not shipped.
- Changed: every emoji of the picker's nine groups is kept in Unicode order, without skin tone variants (the picker adds
  the tone itself) and without the "component" characters; names are lower case, and each emoji keeps at most five
  search words that its name does not already say.

How to make it again: install the package in a scratch folder, never in this repo, and point the script at it.

```
npm install emojibase-data --prefix /tmp/emoji-src
node scripts/gen-emoji-data.mjs /tmp/emoji-src/node_modules/emojibase-data
```

Then update the version and date in this section and commit the generated file.

### MIT licence (emojibase-data)

Copied from the `LICENSE` file inside the installed `emojibase-data` 18.0.0 package.

```
MIT License

Copyright (c) 2017-2019 Miles Johnson

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
```

### Unicode License v3 (emoji names and search words)

Copied from https://www.unicode.org/license.txt on 2026-12-21.

```
UNICODE LICENSE V3

COPYRIGHT AND PERMISSION NOTICE

Copyright © 1991-2026 Unicode, Inc.

NOTICE TO USER: Carefully read the following legal agreement. BY
DOWNLOADING, INSTALLING, COPYING OR OTHERWISE USING DATA FILES, AND/OR
SOFTWARE, YOU UNEQUIVOCALLY ACCEPT, AND AGREE TO BE BOUND BY, ALL OF THE
TERMS AND CONDITIONS OF THIS AGREEMENT. IF YOU DO NOT AGREE, DO NOT
DOWNLOAD, INSTALL, COPY, DISTRIBUTE OR USE THE DATA FILES OR SOFTWARE.

Permission is hereby granted, free of charge, to any person obtaining a
copy of data files and any associated documentation (the "Data Files") or
software and any associated documentation (the "Software") to deal in the
Data Files or Software without restriction, including without limitation
the rights to use, copy, modify, merge, publish, distribute, and/or sell
copies of the Data Files or Software, and to permit persons to whom the
Data Files or Software are furnished to do so, provided that either (a)
this copyright and permission notice appear with all copies of the Data
Files or Software, or (b) this copyright and permission notice appear in
associated Documentation.

THE DATA FILES AND SOFTWARE ARE PROVIDED "AS IS", WITHOUT WARRANTY OF ANY
KIND, EXPRESS OR IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF
MERCHANTABILITY, FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT OF
THIRD PARTY RIGHTS.

IN NO EVENT SHALL THE COPYRIGHT HOLDER OR HOLDERS INCLUDED IN THIS NOTICE
BE LIABLE FOR ANY CLAIM, OR ANY SPECIAL INDIRECT OR CONSEQUENTIAL DAMAGES,
OR ANY DAMAGES WHATSOEVER RESULTING FROM LOSS OF USE, DATA OR PROFITS,
WHETHER IN AN ACTION OF CONTRACT, NEGLIGENCE OR OTHER TORTIOUS ACTION,
ARISING OUT OF OR IN CONNECTION WITH THE USE OR PERFORMANCE OF THE DATA
FILES OR SOFTWARE.

Except as contained in this notice, the name of a copyright holder shall
not be used in advertising or otherwise to promote the sale, use or other
dealings in these Data Files or Software without prior written
authorization of the copyright holder.
```

## OpenChamber SDK

The panel and the other guests build on `@openchamber/sdk`, the contract that OpenChamber provides
to its extensions. Its UI kit (`@openchamber/sdk/ui`) is bundled into the panel bundle in
`dist/panel/`; its host bridge is bundled into the panel and the other guests. It is under the
**MIT** licence. The licence line, the copyright and the full licence text below are copied from
the `LICENSE` file inside the installed `@openchamber/sdk` 2.8.1 package; its `package.json` says
version 2.8.1 and licence MIT.

| Part | What it is | Version | Licence | Copyright | Upstream | Checked |
|---|---|---|---|---|---|---|
| Package | `@openchamber/sdk` (the UI kit and host bridge bundled into the guests) | 2.8.1 | MIT | Copyright (c) 2025 Bohdan Triapitsyn | https://github.com/openchamber/openchamber (packages/sdk) | 2026-12-21 |

### MIT licence (@openchamber/sdk)

Copied from the `LICENSE` file inside the installed `@openchamber/sdk` 2.8.1 package.

```
MIT License

Copyright (c) 2025 Bohdan Triapitsyn

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
```

## Excalidraw (ideas and three ported rules)

No Excalidraw package is shipped and no Excalidraw file is copied. Three rules in our own code follow theirs closely,
and one more idea (arrow tips stopping a few units short of an item) comes from the same source.

| Our code | Follows | Licence | Upstream | Checked |
|---|---|---|---|---|
| `src/shared/board/route.ts` (`simpleElbow`) | `getSimpleRoute` in `packages/element/src/elbowArrow.ts` | MIT | https://github.com/excalidraw/excalidraw (commit c2afe49) | 2026-12-22 |
| `src/ui/model/board/tools/connect.ts` (`nearestOf`) | `getHoveredElementForBinding` in `packages/element/src/collision.ts` | MIT | same | 2026-12-22 |
| `src/ui/model/board/flow.ts` | `placeCluster`, `findNearestFreeSlot`, `FlowChartNavigator` (`packages/element/src/flowchart.ts`) | MIT | same | 2026-12-22 |

### MIT licence (Excalidraw)

```
MIT License

Copyright (c) 2020 Excalidraw

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
```

## OpenPencil (three ported rules)

No OpenPencil package is shipped and no OpenPencil file is copied. These parts of our own code follow theirs, rewritten
for our boards.

| Our code | Follows | Licence | Upstream | Checked |
|---|---|---|---|---|
| `src/ui/model/check-markers-model.ts` (placing markers, pinning them to the edge) | `packages/core/src/canvas/issues/layout.ts` | MIT | https://github.com/open-pencil/open-pencil (commit e76454ceba1fbba3806c263e2c212b8e3ec929c7) | 2026-12-22 |
| `src/ui/model/check-markers-model.ts` (merging markers) | `packages/core/src/canvas/marks/group.ts` | MIT | same | 2026-12-22 |
| `src/ui/model/measure-model.ts` (the inset rule) | `computeMeasurementSegments` in `packages/core/src/canvas/overlays/measurement.ts` | MIT | same | 2026-12-22 |

### MIT licence (OpenPencil)

```
MIT License

Copyright (c) 2026 Danila Poyarkov and OpenPencil contributors

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
```
