# Design fonts

Eight open-licensed (SIL OFL 1.1) families for designs, shipped beside the design-chamber skill.
Work offline: never use Google Fonts or another CDN. Copy only the family a design uses into
`assets/fonts/<folder>/` together with its `OFL.txt`, then load it with `@font-face`. The design
bundler inlines the woff2 files it references, so the viewer, canvas, check, look, thumbnails,
single-file export and Present all draw the same face.

| Folder | Family | Use for |
|---|---|---|
| `instrument-sans/` | Instrument Sans | Neutral UI sans for product screens, forms, settings and dashboards; a clean default for most layouts. |
| `work-sans/` | Work Sans | Humanist sans for readable body copy, marketing pages and editorial layouts with a softer voice. |
| `bricolage-grotesque/` | Bricolage Grotesque | Characterful display grotesque for headlines, hero type and playful brands; use at large sizes. |
| `big-shoulders/` | Big Shoulders | Condensed display sans for big headlines, posters, campaign stacks and tight editorial covers. |
| `lora/` | Lora | Readable calligraphic serif for body text, articles, stories and warm editorial pages. |
| `fraunces/` | Fraunces | High-contrast display serif for expressive headlines, covers and luxury or heritage tones. |
| `ibm-plex-mono/` | IBM Plex Mono | Monospace for code, labels, numbers, tables and technical layouts. |
| `caveat/` | Caveat | Handwritten marker for notes, annotations, callouts and personal touches; sparingly. |

## How to copy a family

From this `fonts/` folder (next to the skill), copy the needed family folder as is into the
design's `assets/fonts/`:

```sh
mkdir -p <design>/assets/fonts/instrument-sans
cp fonts/instrument-sans/* <design>/assets/fonts/instrument-sans/
```

Keep `OFL.txt` beside the fonts. Each family carries latin (`*-Latin.woff2`) and latin-ext
(`*-Latin-Ext.woff2`) files; declare both with their unicode ranges. Variable families cover
regular and bold in one file (`font-weight: 400 700`); IBM Plex Mono has separate Regular and
Bold files.

## @font-face example

```css
@font-face { font-family: "Instrument Sans"; font-style: normal; font-weight: 400 700;
  src: url("assets/fonts/instrument-sans/InstrumentSans-Latin.woff2") format("woff2");
  unicode-range: U+0000-00FF, U+0131, U+0152-0153, U+02BB-02BC, U+02C6, U+02DA, U+02DC, U+0304, U+0308, U+0329, U+2000-206F, U+20AC, U+2122, U+2191, U+2193, U+2212, U+2215, U+FEFF, U+FFFD; }
@font-face { font-family: "Instrument Sans"; font-style: normal; font-weight: 400 700;
  src: url("assets/fonts/instrument-sans/InstrumentSans-Latin-Ext.woff2") format("woff2");
  unicode-range: U+0100-02BA, U+02BD-02C5, U+02C7-02CC, U+02CE-02D7, U+02DD-02FF, U+0304, U+0308, U+0329, U+1D00-1DBF, U+1E00-1E9F, U+1EF2-1EFF, U+2020, U+20A0-20AB, U+20AD-20C4, U+2113, U+2C60-2C7F, U+A720-A7FF; }
```

Then use `font-family: "Instrument Sans", sans-serif;` (or the matching generic family) in
`tokens.css` or the page styles. For IBM Plex Mono write one `@font-face` per weight
(`font-weight: 400` and `font-weight: 700`) using its Regular and Bold files.
