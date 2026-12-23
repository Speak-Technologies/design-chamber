# Design fonts shelf

**Goal.** Give the chat agent eight open-licensed font families it can copy into a design's
`assets/fonts/` and load with `@font-face`, offline. Today designs get no fonts from Design Chamber
(the four board faces serve the whiteboard renderer only). The shelf ships beside the bundled
`design-chamber` skill, with no new service route and no new service writes.

**Shelf (8 families, SIL OFL 1.1, regular + bold, latin + latin-ext, WOFF2, under 2 MB total):**

| Folder | Family | Role |
|---|---|---|
| `instrument-sans` | Instrument Sans | neutral UI sans |
| `work-sans` | Work Sans | humanist body sans |
| `bricolage-grotesque` | Bricolage Grotesque | characterful display grotesque |
| `big-shoulders` | Big Shoulders | condensed headline |
| `lora` | Lora | readable serif for body and editorial copy |
| `fraunces` | Fraunces | high-contrast display serif |
| `ibm-plex-mono` | IBM Plex Mono | code, labels, tables |
| `caveat` | Caveat | handwritten notes and annotations |

The seven variable families ship Google Fonts' latin and latin-ext WOFF2 subsets as served (one file
per subset, `font-weight: 400 700`); IBM Plex Mono ships static Regular and Bold subsets. Each
family folder holds its `OFL.txt` taken from the official Google Fonts repository. Files are fetched
into an empty scratch folder, checked as WOFF2 before entering the repo, and recorded with URLs and
SHA-256 in `THIRD-PARTY.md`.

**Source and build.** Shelf source: `src/shared/agent/fonts/shelf/<family>/`; metadata and the 2 MB
cap: `src/shared/agent/font-shelf.ts`. A new `scripts/font-shelf.mjs` validates every file (name
pattern, real folder, `wOF2` magic and header length, licence present, total budget) and copies the
tree to `dist/skills/design-chamber/fonts/`, beside `SKILL.md`; `scripts/build.mjs` calls it after
the skill build. No route, no service write, no `design.json` change.

**Agent guidance.** `fonts/README.md` ships beside the shelf: one line per family (what it is for),
how to copy a family with its `OFL.txt` into `assets/fonts/`, and the `@font-face` pattern. A short
pointer in `rules/**` waits until the other builder's `rules/**` change has merged (size caps
applied there).

**Rendering.** The existing bundler already inlines `.woff2` references as `data:font/woff2` URLs,
and every draw path reads the bundled document: viewer and canvas frames (blob or srcdoc),
`dc check`, `dc look`, thumbnails (raw file on disk), single-file HTML export and Present. No
sandbox or CSP change is expected. A test with a design using a shelf face proves the font loads in
each: srcdoc sandboxed frame under the guest policy, check and look pictures, thumbnail capture,
single-file export opened in a browser, and present mode.

**Tests.** Every family has regular and bold coverage, latin and latin-ext, a valid WOFF2 file, and
its licence; the build ships the shelf beside the skill; total size stays under 2 MB; the rendering
proof above. Plus `THIRD-PARTY.md` carries the entries. No new route, so route-count tests stay
untouched.

**Non-goals.** No whiteboard font changes, no Google Fonts/CDN at runtime, no service route, no
automatic font copying into designs (the agent copies what it chooses), no `design.json` field.
