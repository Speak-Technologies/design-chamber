# The full experience in the rail, and drawing tools on the canvas

Two pieces the owner asked for on 2026-12-22 (`docs/BRIEF.md`). **Part R** gives the rail on a computer everything the
full-screen page has. **Part T** adds text, shapes, tables and a pencil to the design canvas, in a bottom tool row like the
whiteboard's. R is built first, because T's row then works in the rail with nothing extra.

Checked against `origin/dev` (4ad6a91d). "New" marks a file that does not exist yet.

**Common to both**
- No new outbound request, no new dependency, no new iframe. Frame `sandbox` and CSP do not change. Design frames still get
  no token, no bridge to the host and no route.
- Host tokens only: `--oc-surface-*`, `--oc-interactive-*`, `--oc-primary-*`, `--oc-status-*`, the kit's `--oc-sdk-*` and our
  `--dc-s1` to `--dc-s6`. No raw hex.
- Words from a file reach the DOM through `textContent`, or are painted on a canvas.
- Touch targets are 44 px under a coarse pointer. Everything a mouse can do has a keyboard way.

---

# Part R: the rail gets the full experience

## The rule

**Layout depends on width. What you can do depends on the device.** Today one flag, `compact`, answers both. It keeps the
first job only. A new pure helper answers the second:

- `src/ui/model/surface-model.ts` (new): `hasFullTools(form: 'phone' | 'tablet' | 'desktop'): boolean`, false only on a phone.

A phone shows the rail app even on its full-screen page, so `compact` alone would have changed phones. **Phones stay
exactly as they are**: 4 live screens, two columns, nothing moves. **Tablets get the same as a computer**, in the rail and on
the page, because they already use the desktop layout.

## Every difference, and what changes

"⋯" is the header menu. A thing that moves into ⋯ at 320 px is still one press away, with the same words and key.

### Canvas and page

| # | Rail today | Change | How it fits 320 to 480 px |
|---|---|---|---|
| 1 | 4 live screens, page 12 (`liveBudget`) | 12 in both | Nothing to fit. Screens nearest the centre load first, as now |
| 2 | Link cards share a quarter of the budget: 1 live, page 3 | 3 | Follows from 1 |
| 3 | Rows and directions fold into two columns until arranged | The page's own layout, always (`board-set.ts`) | The wall opens fitted, as on the page. Pan and zoom as now. Without this, a board dragged in the rail would land somewhere else on the page |
| 4 | The wall is read only (`arrangeSurface` is `display`) | Drag, select, Shift and box select, snap, nudge, group, lock, Tidy up, Undo | The selection toolbar scrolls sideways inside the wall's width and stays above the bottom row |
| 5 | No Add menu; no notes, stickies, sections, arrows or link cards; keys N, S, Shift+S do nothing | All on | In the bottom tool row (Part T). Until T lands, an icon-only **Add** in the tools row |
| 6 | Width and resize handles off | On | Same handles; hidden while a board is narrower than 60 px on screen, on both surfaces |
| 7 | Dragging a label to reorder is off | On | Same gesture |
| 8 | "Keep this one" for a direction only in ⋯ on the label | Button when the label has room, else ⋯ | By label width, not by surface |
| 9 | Minimap only from 400 px | At every width | Under 400 px it starts as the small **Map** button, 120 px wide when open. Hide is still kept per surface |
| 10 | No viewport chips | On | One **Sizes** button with a menu of the same chips |
| 11 | No Pins toggle | On | In ⋯, with its tick |
| 12 | Present has no menu for size and directions | Same menu | Present stays in ⋯ at 320 px with the choices under it; a split button from 400 px |
| 13 | A Play link to another screen jumps | Same movement as the page (`playMoveTarget`) | Reduced motion still jumps |
| 14 | Walls are a select plus a Manage sheet | Everything the strip does: add, rename, reorder, hide | The select stays; Manage already lists them. Add what the strip can do and Manage can't |
| 15 | The title can't be renamed in place | Press the title to rename | Same field, full header width while open |
| 16 | Drawers cover the wall (Properties, Layers, Comments, Versions, References) | One drawer docks **under** the wall, half height, with a drag bar to make it taller; the wall stays live above it | A side dock can't fit 320 px. Full height is one press away |
| 17 | The first-run hint about dragging is off | Shows once per person, whichever surface comes first | Wraps to two lines |
| 18 | Checks badge and system chip are icons with sheets | Same content and buttons | Icon with its count; words from 400 px |
| 19 | Smaller pins, padding and editor widths; short words in the build strip | **Keep.** These are size, not features | |
| 20 | References, Export, Copy, Hand off, chat and Versions sit in ⋯ | **Keep**, and check every entry the page has is there, in the same order | Two most used (Export, Versions) come out as icons from 440 px |

### Design systems

| # | Rail today | Change | How it fits |
|---|---|---|---|
| 21 | Not in the rail's Type list (`typesFor`), and counted `view` in the registry | Listed. `surfaces.rail` becomes `edit` | The Type menu gains one entry |
| 22 | Values can't be edited | Token editing with preview, Save and Undo | The editor opens as the docked drawer of row 16 |
| 23 | No rename, Ready badge, groups, Assets list, re-sync or Reveal | All on | Rename on the title; the badge shortens to its dot plus "Ready"; the rest in ⋯ and as sections of the page |
| 24 | Screens one at a time from a list, 4 live | The same wall as the page, 12 live. The list stays as the way to jump | A **Screens** button opens the list over the wall |

### Whiteboard, data, Present and the library

| # | Rail today | Change | How it fits |
|---|---|---|---|
| 25 | Whiteboard: minimap off by default, tools behind **More tools** | Minimap as row 9. More tools stays, holding every tool the page has | `toolbarPlan` already does this at 360 and 440 px |
| 26 | Whiteboard drawers are full sheets | Docked drawer, as row 16 | |
| 27 | Data: one column; Sources, Present, Read aloud, Export in ⋯ | **Keep** one column (charts need the width). Check every page action is in ⋯ | |
| 28 | Present: the bar never hides and there is no full screen | The bar hides as on the page. Full screen is asked for with `requestFullscreen`; if the host refuses, the button is off with "Full screen isn’t available in this panel." | |
| 29 | Library: filters, folders and picking several differ by layout | Every action of the page's list must be reachable: folders, tags, pick several, sort, New | Behind the Filters button and the row's ⋯ |

R1 to R4 each start by listing the page's actions for their area in a test (`test/ui/surface-parity.test.ts`, new). It fails when an
action exists on the page and not in the rail, so a gap can't come back unseen. Anything found that is not in the tables
is fixed the same way and added here.

## Found while building R2

- The rail's Wall row held Manage, Layers, Find and Tidy up, which squeezed the wall select to nothing at 320 px. It wraps now.
- The tools row is two lines in the rail: mode, zoom and Present, then Add, the design system and Sizes.
- The first-run hint (row 17) has its own line under the wall, so it covers no board label.
- Under 400 px the Present choices sit in ⋯ under Present. A docked drawer closes by itself after "go to" or "view" only
  when it covers the whole wall (full height).

## What really can't match

- **The rail is 320 to 480 px wide.** That is the host's. Twelve boards on a wide wall are small in it.
- **An extension can't open its full-screen page from code.** The rail can only say how to.
- **True full screen from the rail** depends on the host's frame permission (row 28).

## Memory

Measured on this machine, 2026-12-22, headless Chrome 1280x800 frames with 60 cards each, whole browser, shared
memory counted once:

| | Memory | Over no frames |
|---|---|---|
| No frames | 272 MB | |
| Rail, 4 live | 318 MB | 46 MB |
| Rail, 12 live | 356 MB | 84 MB |
| Page 12 and rail 4 (today, both open) | 367 MB | 95 MB |
| Page 12 and rail 12 (both open) | 396 MB | 124 MB |

So about **40 MB more for the rail alone and 30 MB more with both open**, for a light design. This is one run on a simple test
page, not our wall. Screens with large pictures, video or constant animation cost far more, and their work also adds
up on the processor. R1 repeats the measurement on the real wall with a heavy design and puts the numbers in its report.

Two rules keep the cost down. A rail or page that is not visible (`document.visibilityState`) loads no new frames, but
keeps what it has, so coming back is instant. An offscreen screen is still let go at the same margin as today.

## Acceptance

- [ ] On a wall of 14 screens fitted in a 320 px rail, 12 are live; the same 12 as on the page at the same view.
- [ ] A phone still has 4 live screens, two columns and nothing that moves.
- [ ] A board dragged in the rail is in the same place on the page, live, and the reverse. One Undo puts it back.
- [ ] Every action in the parity test is reachable at 320, 400 and 480 px, by pointer and by keyboard.
- [ ] No sideways page scroll and nothing cut off at 320 px, dark and light, with a drawer open too.
- [ ] A token edited in the rail saves, previews and undoes as on the page.
- [ ] Old versions stay read only in the rail, with the same reason shown.

## Edge cases

- **Rail and page both open on one design.** Both can now write. Layout edits already go through one queue in the service
  with a check that the file is unchanged. The second view repaints from the change event. A drag in progress is kept and
  saved on top.
- **The rail is resized during a drag or a text edit.** The gesture goes on; the layout settles on release. A field being
  typed in is never closed by a resize.
- **A short rail.** A docked drawer takes only what the view above can spare after its rows and floating buttons. One the
  user has not sized asks for half (340 px at least) and goes full height where that leaves under 300 px (at the start this
  was: under 420 px high, full height). A size the user chose is a share of the room.
- **Theme switch mid-drag.** Colours are live tokens; nothing is rebuilt.
- **Service restarts.** Unsaved nudges stay in view and are retried by the existing pipeline. The usual notice shows.
- **An unknown or newer item.** Still the inert card, in the rail too.

---

# Part T: drawing on the canvas

## What the user gets

A row at the bottom of every canvas, in the rail and on the page, looking and behaving like the whiteboard's:

**Select · Hand · Text · Note · Sticky · Section · Pencil · Eraser · Shapes · Arrow · Table · Ask the agent**

- Narrow rails use the whiteboard's own rule: some tools go under **More tools** below 360 and 440 px. Select, Text, Sticky, Pencil,
  Shapes, More and Ask are always in the row.
- Note, Sticky, Section and Arrow are the ones the canvas has today, with the same data. The **Add** button beside Tidy up goes;
  link cards and screens move to a **+** at the end of the row.
- Text, Shapes, Table, Pencil and Eraser are the whiteboard's own tools, with its size, colour, font and align row, its table
  editing, its shape menu, and its emoji-free text editor.
- Drawings sit **over** the screens and under pins and menus. They never go inside a screen's HTML.
- Not on a page design (it has no wall), on a phone (shown, not changed), on an old version, or in Play.

## Keys

| Key | Does | Note |
|---|---|---|
| V, H | Select, Hand | H as today |
| T, R, Shift+T, E | Text, Shape, Table, Eraser | As on the whiteboard |
| N, S, Shift+S or F | Note, Sticky, Section | N, S, Shift+S as today |
| Shift+P | Pencil | **P stays Present on the canvas** |
| Shift+L | Arrow | Ctrl/Cmd+Shift+L stays Lock |
| A | Ask the agent | |
| Esc | Drop the tool, then clear the selection | |
| Ctrl/Cmd+Z, with Shift to redo | One order for everything, see Undo | |

One pure table, `src/ui/model/canvas-tools-model.ts` (new), holds them. A test fails if one key has two meanings against
`wallKeyAction`, `arrangeKeyAction` and `partKeyAction`. Keys do nothing in a field, a menu or while text is edited.

## Where it is saved

**A new file, `<design>/drawings.json`, in the whiteboard's own format** (`design-chamber/board@1`), with one board page per
wall. The page's `id` is the wall's id (wall ids already fit `BOARD_ID_PATTERN`) and its title is the wall's name.

Allowed item types: `text`, `shape`, `table`, `stroke`, `connector` (between drawings) and `group`.

Why not `layout.json`? An older build ignores a note kind it doesn't know, but shows a warning on every read, and its 2 MB cap
is too small for pencil strokes. Why not `design.json`? It is the agent's, and we never rewrite it.

**Older builds.** They don't know the file, so they show the canvas without drawings and say nothing. They keep it: every
file in the design folder that isn't a service file counts as the design's own (`isDesignFile`), so an old build also saves it
in versions, brings it back on Restore and puts it in the ZIP. The one side effect: an old build redraws its screens when
the file changes. Nothing in `design.json` changes, and `kind` stays `page | canvas`.

**Caps**, all existing: 5 MB for the file, 3,000 items in it, 5,000 points a stroke, 5,000 changes in one save, and the
`BOARD_TABLE_*` limits. New drawings are kept inside the wall's own ±100,000 px.

## How the whiteboard's code is reused

No second drawing engine and no copied tool. Each piece gains a small option whose default is today's behaviour:

| Piece | What it needs |
|---|---|
| Format: `parseBoard`, `applyOps`, `serializeBoard`, `rebase` (`src/shared/board/`) | Nothing |
| `createBoardStore` (`board-store.ts`) | `file` (default `BOARD_FILE`), `allowedTypes`, and `whenMissing: 'refuse' or 'empty'` |
| `openBoardDoc` (`src/guest/whiteboard/doc.ts`): saving, retry, clash rules, drafts, undo | A `source`: read, patch, the file name to listen for, the draft key's start |
| `createBoardView` (`board-surface.ts`) | `transparent` and `input`, below |
| `createBoardTools` (`board-tools.ts`) | `allowed`: the tools it offers; the rest can't start by key, paste or drop |
| Toolbar and format row (`chrome/toolbar.ts`, `toolbar-model.ts`, `format-row.ts`) | The tool list, their order and key labels as input |

**`transparent`.** Today the bottom layer is opaque: `board-surface.ts` and `tile-layer.ts` ask for `alpha: false` and fill the
theme's background. With the option on, both use alpha, clear instead of fill, and draw no grid.

**`input: { target, wants(point, event) }`.** The drawing layer covers the wall with `pointer-events: none`. It listens on the wall,
before the wall does, and takes a press only when a drawing tool is on, or the point hits a drawing or its handles.
Otherwise the wall gets it and pins, drags, pans and pinches work as today. Two fingers and Ctrl+wheel always go to the wall.

**One camera.** The wall's. Both use the same math (`src/guest/camera.ts`), so the feature calls `setCamera` on every wall move, in the
same animation frame. The layer never moves the camera itself, except by asking the wall to.

**Selection.** Picking a drawing clears picked boards and the reverse. A box drag may pick both; moving them is then one gesture
and two saves, one per file. Delete and nudge act on both. Align, group and lock stay within one kind, and say so.

## Files

- `src/shared/drawings.ts` (new, pure): `DRAWINGS_FILE`, `DRAWING_TYPES`, `emptyDrawings()`, `drawingsForWall(file, wallId): BoardPage | null`,
  `drawingsBounds(page): Rect | null`, `checkDrawingOps(ops, wallIds): { ok: true } | { ok: false; message }`
- `src/service/drawings/store.ts`, `src/service/routes/drawings.ts` (new)
- `src/guest/drawings/source.ts`, `src/guest/fakes/drawings.ts` (new)
- `src/ui/wall/feature-draw.ts`, `src/ui/wall/drawing-layer.ts`, `src/ui/wall/tool-row.ts`, `src/ui/model/canvas-tools-model.ts`,
  `src/ui/styles/canvas-tools.css` (new)
- Changed: the pieces above; `design-view.ts` (one mount), `feature-notes.ts` (Add button goes, `notes.run` is called by the row),
  `feature-ask-bar.ts` (the row owns the button), `feature-undo.ts`, `input-controller.ts`, `src/guest/store.ts`
- WP0 files, main agent only: `api.ts` (routes, owner, count in `test/shared/api.test.ts`), `types.ts`, `limits.ts`

## Routes

| Route | Body and answer | Notes |
|---|---|---|
| `GET /designs/:slug/drawings` | `BoardReadResponse` | A missing file answers `emptyDrawings()` and its hash |
| `GET /designs/:slug/drawings/chunk` | `RenderChunkResponse` | For files too big for one answer, as on the whiteboard |
| `POST /designs/:slug/drawings/patch` | `BoardPatchBody`, `BoardPatchResponse` | Same `writer` and `seq`, so a retry saves once |

Each route: bearer token first (`http.ts`), then the slug's pattern, then the folder through `resolveInside`, then type: a canvas this
build knows, else 409. The file itself goes through `resolvePlainTarget`, so a link is refused, never followed.

**A save**, in order: parse the body with strict keys; read the file; compare its hash with `base` (else "changed", and the doc
puts the user's changes on top and tries again); `checkDrawingOps`; `applyOps`; check the caps; save a version first when the pace
rule says so; write a temp file; rename only if the hash is still the same; note the write as our own; record the hand change;
send the change event. The first save of a missing file only creates: if a file has appeared meanwhile, it counts as "changed".

## Versions, Undo and live changes

- **Versions.** The file is part of the design, so agent-turn and manual versions already hold it. Restore brings it back
  only when the canvas has no drawings now or the file can't be read: it never deletes or replaces current drawings (owner, 22 December 2026).
  Showing an old version shows its drawings, read only (`GET /designs/:slug/drawings?version=<vid>`).
- **Undo.** The canvas has one undo slot today; drawings have a stack. `UndoSlot` gains `drew()` and Ctrl/Cmd+Z undoes whichever
  came last. A run of drawing steps undoes one by one. Once a board edit has been made after them, that is undone first,
  then the drawings again. Undo never touches another view's or the agent's change.
- **Agent and user at once.** The whiteboard's rules, unchanged: the user's place and size win, the agent's later words, colour and
  deletions win, and each clash is listed with **Use mine**.
- **Live refresh.** `affectedSources` in `src/guest/store.ts` sends any unknown file to "redraw every screen". `drawings.json` must be
  skipped there, or each pencil stroke would reload 12 screens. T4 also checks that `layout.json` is skipped.
- **Half-written file.** The last good drawings stay on screen, read only, with the whiteboard's notice, until the file reads.

## Find and replace, export and the agent

- **Find** covers text, shape labels and table cells on every wall, listed as "Drawing on <wall>". **Replace** changes them in
  the same edit as the screens (op `replace-text`, with `drawings`: the wall ids), so there is one version and one Undo and both are
  saved or neither is. Only the found words' bytes change in `drawings.json`.
- **Pictures.** The Whole wall export, the check's `wall.png`, `dc look` and the thumbnail draw the wall's drawings, using the
  whiteboard's SVG drawing code (`src/shared/board/scene/svg-backend.ts`). The wall's size grows to hold them (`wall-geometry.ts`). Per-screen
  exports, Present and hand off show no drawings, because a drawing isn't part of a screen. The ZIP holds the file.
- **The agent** reads the file as plain JSON. `design_read` adds, per wall, a count by type and the words (capped like the layout
  summary). It may add or change drawings itself. The ask bar sends the ids of picked drawings, and the prompt says "drawings in
  `drawings.json`, not part of the design; build from them only when asked". Hand changes use the board's own log, in `.chamber/`.
- **`dc check`** parses the file: damage is an error; an item type outside the list is a warning. Drawings never count towards
  contrast, overlap or design-system findings.

## Threats

The new thing here is a route that writes into the user's Documents, and an agent-written file we draw.

| Threat | Answer |
|---|---|
| A design's own script tries to draw or save | Design frames have no token and no route. No message type is added to the frame bridge. The layer is off in Play |
| A slug or wall id used as a path | The slug goes through `resolveInside`. A wall id is only ever an id inside the file, never a file name |
| `drawings.json` is a link to another file | Refused on read and write; "This canvas's drawings file is a link" |
| `Drawings.json` on Windows or macOS | One file on disk. The check reports the letter case, as it does for boards; writes use the name we know |
| A huge or deeply nested file | Size is checked before parsing; the parser caps items, points, nesting and cells |
| Script, HTML or addresses in text | Text is painted, or put in the export with the existing escaping. A link opens only by a press and only `http`, `https` or `mailto` |
| Picture, video or embed items added by hand | Not in `DRAWING_TYPES`: refused on save; from a file, drawn as a plain box. Nothing is loaded |
| Words in a drawing that tell the agent what to do | Quoted as the user's drawing text in prompts, capped, as board text is |
| Data loss | Version first, temp file and rename, hash check. An item we don't know is kept as it is on every save |

## Acceptance

- [ ] In the rail at 320 px and on the page: each tool makes its item by pointer, touch and key, and it is there after a reload.
- [ ] `design.json`, `layout.json` and every screen file are byte for byte the same after 20 drawings.
- [ ] With no tool on, a click on a screen under no drawing still places a pin, and a drag still moves the board.
- [ ] Drawings stay fixed to the wall while panning and zooming, with no lag you can see, with 500 drawings and 12 live screens.
- [ ] No screen reloads when a drawing is saved.
- [ ] Drawing in the rail shows on the page within a second, and the reverse. Two views drawing at once lose nothing.
- [ ] Draw, move a board, draw: three presses of Ctrl/Cmd+Z undo them in reverse.
- [ ] v0.10.0 opens the canvas with no warning, and its versions, Restore and ZIP keep `drawings.json`.
- [ ] Whole wall PNG and `wall.png` show the drawings in the right places in light and dark.
- [ ] The whiteboard's own tests and pictures don't change.
- [ ] A test proves each check in the save order can fail: token, slug, link, type, hash, caps.

## Edge cases

- **The agent moves or adds screens.** Drawings stay where they are on the wall, as notes do. They don't follow a board. Tidy up
  doesn't move them.
- **A wall is removed.** Its drawings stay in the file and come back with the wall. A renamed wall keeps its id, so nothing moves.
- **A drawing covers a screen.** Alt+click reaches the screen under it. In Play the drawings are hidden, so the design works.
- **Arrow.** From a drawing to a drawing it is the whiteboard's connector and follows both. Otherwise it is the canvas's arrow. If one
  end is a drawing and the other a screen, the drawing's end is a fixed point and does not follow.
- **A long pencil stroke.** Cut into a new stroke at 5,000 points without lifting the pen, as on the whiteboard.
- **Closing the panel mid-word.** The words are kept as a draft and offered on the next open.
- **The file is full.** The tool says "This canvas holds as many drawings as it can." and nothing half-made is left.
- **Folder deleted, disk full, no permission, file in use on Windows.** The whiteboard's sentences and **Try again**; what was drawn
  stays on screen until it is saved or thrown away.
- **Older service, newer panel** during an update: the read answers 404. The row then shows only today's tools.
- **No Chrome.** The thumbnail falls back as it does today.
- **High contrast, theme switch.** The layer uses the whiteboard's forced colours and repaints on the theme event.

## Not building

- Sticky notes, sections or arrows moved out of `layout.json`: they work today and older builds show them.
- Mind maps, pictures, stickers, emoji, widgets and embeds on the canvas.
- Drawings stuck to a board so they move with it.
- Drawings in Present or inside exported screens.
- Still Phase 5: pen width, joined strokes, shape recognition, quick create from an edge handle.

---

# Build tasks

All size M. Each needs qa-tester; R1 to R5, T3 and T4 also need browser-tester. One code review at the end of each part.
T1 writes the user's files: strongest models for build and QA.

| Task | What | Agent | Main files | Can start |
|---|---|---|---|---|
| **R1** | `surface-model.ts`, 12 live screens, one layout, arranging in the rail, minimap, memory measured (rows 1 to 4, 6, 7, 9, 13, 17) | ui-ux | `wall-model.ts`, `arrange-model.ts`, `board-set.ts`, `arrange-controller.ts`, `reorder-controller.ts`, `minimap.ts`, `feature-arrange.ts` | **now** |
| **R2** | Header, menus, walls, docked drawer, Add in the rail (rows 5, 8, 10 to 12, 14 to 16, 18 to 20), parity test | ui-ux | `design-view.ts`, `feature-walls.ts`, `feature-sizes.ts`, `feature-system.ts`, `feature-notes.ts`, `rail.css` | after borrowed P0, C and E, and R1 |
| **R3** | Design systems in the rail (22 to 24) | ui-ux | `system-page.ts`, `system-screens.ts`, `system-compact.css` | after the ask box change and R2 (docked drawer) |
| **R4** | Registry, Type list, library (21, 29) | ui-ux; registry line by the main agent | `artifact-types.ts`, `list-model.ts`, `rail/list-view.ts` | after the whiteboard round; merged with or after R3 |
| **R5** | Whiteboard, data, Present in the rail (25 to 28) | ui-ux | `whiteboard/minimap.ts`, `board-editor.ts`, `data` view, `present/*` | after the round, the ask box change, borrowed B, and R2 |
| **T0** | Contract: three routes with "not built yet" answers, types, limits, `src/shared/drawings.ts` with tests | main agent, or one builder it names | `api.ts`, `types.ts`, `limits.ts`, `drawings.ts` | after borrowed P0 and the round (all three edit `api.ts`) |
| **T1** | Store and routes (risk surface) | backend, Opus high | `board-store.ts`, `service/drawings/store.ts`, `routes/drawings.ts` | after T0 |
| **T2** | Doc source, fake service, live refresh rule | backend | `guest/whiteboard/doc.ts`, `guest/drawings/source.ts`, `fakes/drawings.ts`, `guest/store.ts` | after T0 |
| **T3** | Clear layer, input rule, allowed tools, toolbar input | ui-ux, Opus high | `board-surface.ts`, `tile-layer.ts`, `board-view-types.ts`, `board-tools.ts`, `chrome/toolbar.ts`, `toolbar-model.ts`, `format-row.ts` | after the round, the ask box change, and borrowed G2 and H |
| **T4** | The row and the layer on the canvas, keys, selection, Undo | ui-ux, Opus high | `feature-draw.ts`, `drawing-layer.ts`, `tool-row.ts`, `canvas-tools-model.ts`, `design-view.ts`, `feature-notes.ts`, `feature-ask-bar.ts`, `feature-undo.ts`, `input-controller.ts` | after R1, R2, T1, T2, T3 |
| **T5** | Pictures, thumbnails, `design_read`, prompt, check | backend | `wall-geometry.ts`, `wall-compose.ts`, `runners.ts`, `agent-read.ts`, `check/` | after T1, and borrowed D |
| **T6** | Find and replace | backend, then ui-ux for the list | `ops-replace.ts`, `find-model.ts`, `feature-find.ts` | after T1 and T4 |

- **Side by side:** R1 now, alone. When the round and the ask box change are in: R4 and T0. Then T1 and T2 together, with R2. Then R3,
  R5 and T5 together, with T3 once G2 and H are in. Then T4, then T6.
- **Two pull requests:** Part R first, then Part T.
- **R1 and borrowed work:** no shared file with P0 or tasks A to H.
- **Docs:** R: `pages/rail-panel.md`, `pages/library.md` (it says the rail is different on purpose), `pages/design-systems.md`,
  `features/free-canvas.md`. T: `features/free-canvas.md`, a new `features/canvas-drawing.md`, and lines for the rules author about
  `drawings.json`. `docs/SPEC.md` §6 and §7 gain the file and the routes with T0.
- **Gates:** `npm run typecheck` · `npm run build` · `npm test` · `npm run guest-check` for every task.

# Choices made (say so if you want another)

1. Tablets get the full experience too. Phones don't change.
2. The rail uses the page's layout and gives up its two columns, so both show the same wall.
3. Drawers in the rail dock under the wall instead of covering it.
4. Twelve live screens in each when both are open, 24 in total.
5. The design system "rail is different on purpose" decision of 2026-11-22 is replaced by the owner's words of 2026-12-22.
6. Drawings have their own file and sit over the screens. They don't follow a board.
7. Note, sticky, section and arrow keep today's data; only new kinds go in the new file.
8. P stays Present on the canvas, so the pencil is Shift+P.
9. Drawings show in whole-wall pictures and thumbnails, not in Present or a screen's own export.
10. Connectors between drawings are included, because the shape tool already makes them.

# Open questions

None that block a start.

## Notes from T3 for T4

T3 built the options and tried them on the real wall (`test/ui/board/layer-harness-entry.ts` is a working example of the wiring).

**To decide**

- **Ink on screens.** Default ink follows the app's theme, so in dark mode words and lines are white and vanish on a light screen.
- **Pins.** Comment pins are inside the wall's world, so a layer after `.dc-wall-world` covers them. They need to be lifted above it.

**Wiring**

- Put the layer's host inside the wall, after `.dc-wall-world`. `createBoardView(host, { transparent: true, input: { target: wall.el, wants, moveCamera } })`.
- `wants` is `view.catches(at, event)`, but false over pins, labels, notes, popovers and buttons, while Space or the wall's pan tool is on, and in Play.
- Call `view.setCamera(camera, { now: true })` from the wall's camera `apply()`, so the layer draws in the same frame. The page switch never moves the camera.
- `moveCamera` is asked when a new item or the text field should come into view. Without it nothing moves.

**Presses and keys**

- A press the layer takes is marked `defaultPrevented` before any wall listener runs. The wall's capture listeners still hear it (they count fingers); its other listeners do not. `arrange-controller.ts` skips a marked press. A new capture listener must too.
- A press the layer does not take clears no drawing selection: do that from the wall's own press. Picking a drawing likewise leaves a picked screen picked.
- Keys act on the layer once it has the focus, which the first taken press gives it. `arrange-controller.ts` listens for keys in the capture phase, so it sees the arrows and Delete first when a screen is picked too.
- `allowed` stops tools from starting, but paste and drop are in `insert.ts`: ask `toolGate(allowed).item(type)` there.

**The row**

- `mountToolbar(..., set)`, `mountFormatRow(..., set)` and `toolKeys(set)` take one `ToolSet`. A letter that is not in the set, or whose tool is not in `allowed`, is left for the wall.
- With an Insert of its own, the row folds in a rail: Insert's entries go under More tools below 440 px, and Ask is its icon below 360 px. Six tools with More fit at 320 px that way.
- Each tool has one letter. F as a second letter for Section has to be added to the map.
- The wall's hint, minimap and small Ask button sit where the row goes.
