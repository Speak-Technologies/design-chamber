# Design fonts

Designs draw with whatever fonts their HTML names, and until now Design Chamber gave the agent
no font files of its own. The design font shelf fills that gap: eight open-licensed families
(SIL Open Font License 1.1) ship beside the bundled `design-chamber` skill, in the install tree
at `dist/skills/design-chamber/fonts/`, so the agent can copy one into a design's
`assets/fonts/` and load it with `@font-face`. Everything works offline; no Google Fonts or CDN
is used at run time.

## What ships

| Folder | Family | Use for |
|---|---|---|
| `instrument-sans/` | Instrument Sans | Neutral UI sans for product screens, forms and dashboards |
| `work-sans/` | Work Sans | Humanist sans for readable body copy |
| `bricolage-grotesque/` | Bricolage Grotesque | Characterful display grotesque for headlines |
| `big-shoulders/` | Big Shoulders | Condensed display sans for posters and tight headlines |
| `lora/` | Lora | Calligraphic serif for body text and editorial pages |
| `fraunces/` | Fraunces | High-contrast display serif for covers and luxury tones |
| `ibm-plex-mono/` | IBM Plex Mono | Monospace for code, labels, numbers and tables |
| `caveat/` | Caveat | Handwritten marker for notes and annotations |

Each family folder has its `OFL.txt`, latin and latin-ext WOFF2 files, and regular and bold
coverage. Seven families are variable (one file per subset covers weights 400 to 700); IBM Plex
Mono ships static Regular and Bold files. The whole shelf is 18 WOFF2 files, 541,480 bytes, plus
35,161 bytes of licences, under the 2 MB cap.

## How the agent uses it

The folder's generated `README.md` is the short guide: one line per family on what it is for,
how to copy a family folder with its `OFL.txt` into `<design>/assets/fonts/<folder>/`, and the
`@font-face` pattern with latin and latin-ext `unicode-range` values. The source shelf lives in
`src/shared/agent/fonts/shelf/`; `scripts/font-shelf.mjs` validates every file and copies the
shelf and guide into `dist/skills/design-chamber/fonts/` during the build. No service route
reads or writes the shelf, and `design.json` is unchanged.

## How the font reaches every surface

A design references the copied file with a relative URL (`assets/fonts/caveat/Caveat-Latin.woff2`).
The existing service bundler already inlines `.woff2` references as `data:font/woff2` URLs, so
the same bundled document draws the font in the viewer and canvas frames (blob and sandboxed
srcdoc), `dc check` and `dc look` pictures, thumbnails, single-file HTML export, and Present.
Thumbnails open the design file directly, so the relative font file loads from disk; the
sandbox and CSP rules were not changed.

Licences and exact source URLs with SHA-256 checksums are recorded in
[THIRD-PARTY.md](../../THIRD-PARTY.md). The plan is in
[documentation/specs/design-fonts.md](../specs/design-fonts.md).
