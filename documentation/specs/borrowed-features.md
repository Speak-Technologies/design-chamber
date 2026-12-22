# Borrowed features: six short specs and their build tasks

Six features the owner picked on 2026-12-22, built as one PR after the whiteboard round (`fix/whiteboard-polish`).
Items 1 to 3 are written against that branch, items 4 to 6 against `origin/dev` (4ad6a91d). Paths were checked there;
"new" marks a file that does not exist yet.

**Common to all six**
- No new route, no new outbound request, no new iframe, no new dependency. The frame sandbox and CSP do not change.
- Colours are host tokens only (`--oc-*`); each spec names its own. New styles go in a new `src/ui/styles/<name>.css`.
- Text from a design or a board (names, selectors, sentences) reaches the DOM through `textContent` only.
- Everything a mouse can do has a keyboard way; touch targets are 44 px under a coarse pointer.
- **Credits.** Excalidraw's section in `THIRD-PARTY.md` comes with the whiteboard round and gets a row per ported rule.
  OpenPencil needs its own section (MIT, Copyright (c) 2026 Danila Poyarkov and OpenPencil contributors) if its code is
  closely followed. canvix's `moveLayer` moves an item within a flat list; ours differs, so nothing is ported from it.

---

## 1. Whiteboard stacking order (and KI-76)

**Today.** The `z` op works in `src/shared/board/ops.ts`, but nothing in the UI sends it. Array order is draw order, and a
section paints a fill, so an item sent under its own section would vanish. Order therefore changes **among siblings**
(items with the same `in`).

**Files**
- `src/ui/model/board/order.ts` (new, pure) · `src/ui/whiteboard/order.ts` (new, an `OrganisePart`)
- `src/ui/whiteboard/organise.ts` (one line in `parts`) · `src/shared/board/rebase.ts` (KI-76)
- Tests: `test/ui/board/order.test.ts` (new), `test/shared/board/rebase.test.ts`; scenario `whiteboard-order.mjs` (new)

**Shapes**
- `type OrderMove = 'front' | 'forward' | 'backward' | 'back'`
- `orderKey(input): OrderMove | null`
- `orderPlan(page, ids, move, boxes): { ok: true; ops: BoardOp[]; moved: number } | { ok: false; message: string }`. `boxes` are the
  drawn bounds. Every op is a plain `z`; each index is worked out against the page after the ops before it.

**Rules**
- A section or group moves with everything it holds. Several picked items keep their order among themselves.
- Back means just above the parent section, never under it.
- Forward and backward step past the next sibling that **overlaps** the selection, so each press shows a change.
- Locked items don't move; others may pass them.
- Keys: `]` front, `[` back, Ctrl/Cmd+`]` forward, Ctrl/Cmd+`[` backward. Read `event.key` first, then `event.code`
  (`BracketRight`, `BracketLeft`), so a layout that types `]` with AltGr works.
- An **Order** button (menu, four entries with their keys) joins the selection toolbar through `controls`, as Arrange does.

**KI-76.** While replaying the user's ops, keep the order of the page each `z` or `move-to-page` left behind. Drop the op as
`reflected` when the item is on that page in the file and the file's order, limited to items both hold, equals the user's
order after that op or a later one. Delete the KI-76 entry once it is fixed.

**Acceptance**
- [ ] All four moves work from menu and keys; each is one Undo step and is announced.
- [ ] An item in a section sent to back stays visible above the section's fill.
- [ ] A section brought to front brings its contents, in the same order.
- [ ] Two `z` ops, two `move-to-page` ops, and an add then `z`, rebased onto a file that already has them, change nothing and
      keep no op. The same ops rebased onto the untouched base all apply.

**Edge cases.** Nothing overlaps: "Nothing is in front of this." (or behind), no op. All locked: the entry is off with its reason.
Read only: no button, keys do nothing. Typing: brackets are text. A plan over `BOARD_PATCH_OPS_MAX` (5,000) can't happen at
3,000 items, but the plan leaves out any item already in place.

**Older builds.** No file change: they already read `z` and array order.

---

## 2. Whiteboard layers list

**Files**
- `src/ui/model/board/layers.ts` (new, pure) · `src/ui/whiteboard/layers.ts` (new, an `OrganisePart`) · `organise.ts` (one line)
- `src/ui/styles/whiteboard-layers.css` (new)
- Hiding: `src/shared/board/visible.ts` (new, pure), used by `src/shared/board/scene/build.ts`,
  `src/ui/whiteboard/render/board-scene.ts` and `board-surface.ts`, `src/ui/whiteboard/a11y-model.ts`
- `src/shared/board/schema.ts`, `parse.ts`, `serialize.ts` (the two keys below)
- Tests: `test/ui/board/layers.test.ts`, `test/shared/board/visible.test.ts` (new); scenario `whiteboard-layers.mjs` (new)

**Data (additive, on any item)**
- `hidden?: boolean`. Sections already have it in the schema, but **this build does not draw it yet**; this task does.
- `layerName?: string`, at most `BOARD_TITLE_MAX`. A section and a widget use their own `title` instead. (`name` is taken: it is a
  sticker's picture.)

**Shapes**
- `layerRows(page, collapsed): LayerRow[]`, front first, children under their section or group:
  `{ id, depth, label, type, locked, hidden, hiddenBy: BoardId | null, holds: number }`
- `hiddenIds(page): ReadonlySet<BoardId>`: loop-safe, worked out once per page object.

**Rules**
- A **Layers** button opens a side panel on the page and a sheet on the rail and phone. Rows in view only are drawn, as in
  `src/ui/wall/layers-panel.ts`, so 3,000 rows stay smooth.
- Click selects and brings the item into view; Shift+click adds. Selecting on the board marks and reveals its row.
- Each row has Lock and Hide. F2 or double-click renames: Enter saves, Esc cancels, empty goes back to the automatic label.
- Drag a row to reorder within its parent; Alt+Up and Alt+Down do the same. Both send `z` ops through feature 1's planner.
- Hiding a group hides its members. Hiding a **section** hides its contents and keeps its title strip with the count, as the
  whiteboard spec says. A connector is hidden while an item it is attached to is hidden.
- Hidden items are not drawn, hit, selected by Ctrl/Cmd+A, read out, presented or exported. They stay in the list, dimmed.

**Acceptance**
- [ ] The list's order always matches what is drawn, front first, also after an agent write.
- [ ] Lock, hide, rename and reorder are one Undo step each and survive a reload.
- [ ] A locked item can be unlocked, hidden and shown from the list, but not renamed or moved.
- [ ] A hidden item is absent from the board, PNG, PDF, SVG, Present and `dc look`.
- [ ] The panel works at 320 and 480 px and on the page, by keyboard alone.

**Edge cases.** The agent deletes an item being renamed: the field closes and says so. A Find match or link inside a hidden item: the
existing "Show section" path widens to any hidden item. `in` loops: rows stop at the first repeat. A non-boolean `hidden`: the parser's usual
warning, and the item shows. The page is empty: "Nothing on this page yet."

**Older builds.** Both keys are open keys there: kept on save, not acted on. An older build **shows** hidden items; nothing is lost.
Tokens: `--oc-muted`, `--oc-border`, `--oc-primary`, `--oc-muted-surface`.

---

## 3. Add a connected shape, and move between shapes by key

**Files**
- `src/ui/model/board/flow.ts` (new, pure) · `src/ui/whiteboard/tools/flow-keys.ts` (new)
- `src/ui/whiteboard/tools/board-tools.ts` (one call in `onKey`)
- Tests: `test/ui/board/flow.test.ts` (new); scenario `whiteboard-flow-keys.mjs` (new)

**Shapes**
- `type Direction = 'up' | 'right' | 'down' | 'left'`
- `flowKey(input): { kind: 'add' | 'go'; direction: Direction } | null`
- `freeSpot(from: Box, size, direction, others: readonly Box[]): Box`: one gap (100 units) away, then the free place nearest the centre line.
- `nextInDirection(from, items, connectors, direction): BoardId | null`

`freeSpot` follows Excalidraw's `placeCluster` and `findNearestFreeSlot` for a single shape, and `nextInDirection` follows its
navigator score, `forward + (1.5 × sideways)² / forward` (`packages/element/src/flowchart.ts`): add rows to `THIRD-PARTY.md`.

**Rules**
- **Ctrl/Cmd+arrow** adds a shape on that side with an arrow to it, selects the new one and brings it into view. Enter then types in it.
- **Alt+arrow** selects the next shape that way: connected ones first, then any other shape or sticky on the page.
- The new item is the same kind, size and colours as the old one, without its text, link, lock or name. From a picture, table, text
  or card it is a rounded shape at the usual size.
- The connector goes from the middle of one side to the middle of the facing side, in the user's current connector style
  (`connectorOps`). The new item joins a section only if it fits inside it (`containerFor`).
- Only with exactly one item selected that offers connect dots (`NO_DOTS` in `connect-handles.ts` lists the ones that don't). While a mind
  map is selected these keys stay the map's, which already uses Alt+Up and Alt+Down.

**Acceptance**
- [ ] One press adds one shape and one connector, in one Undo step.
- [ ] The new shape never overlaps another item; pressing the key again from the same source finds the next free place.
- [ ] Alt+arrow goes there and back on a 3 by 3 grid and on a branching chart, and announces the item it lands on.
- [ ] Plain arrows still nudge, and Ctrl/Cmd with other keys is unchanged.

**Edge cases.** A held key adds one shape, not a stream (`repeat` is ignored for add, allowed for go). The board is at 3,000 items: the
existing cap sentence, nothing half added. A locked source can be connected from, as its own data doesn't change. A turned source uses
its outer box. The spot would pass `BOARD_COORD_MAX`: refused with a sentence. macOS may take Ctrl+arrow, so there the key is Cmd.

**Older builds.** Ordinary items and connectors; nothing new in the file.

---

## 4. Hold Alt to see gaps inside a screen

**Today.** Alt already shows gaps between **boards** (`src/ui/wall/arrange-controller.ts`, `distanceLines` in
`src/ui/model/snap-model.ts`). This adds the same for elements inside a screen.

**Files**
- `src/ui/model/measure-model.ts` (new, pure) · `src/ui/wall/feature-measure.ts` (new) · `src/ui/styles/canvas-measure.css` (new)
- `src/guest/bridge/bridge.ts` (`describe` fills `container`) · `src/shared/bridge-protocol.ts` (P0) · `src/ui/wall/design-view.ts` (P0)
- Tests: `test/ui/measure-model.test.ts`, the bridge protocol tests; scenario `canvas-measure.mjs` (new)

**Shapes**
- `HitElement.container?: Rect | null`: the parent element's box in document px. The page checks it like `rect` and drops a bad one.
- `measure(from: Rect, to: Rect): DistanceLine[]`: `distanceLines` when the boxes are apart, up to four inset lines when one is inside
  the other. The inset rule is OpenPencil's `computeMeasurementSegments` (`overlays/measurement.ts`): credit it.

**Rules**
- Edit mode, one element selected, Alt held, mouse or pen:
  - over another element: the gaps to it, and an outline round it;
  - over an element that holds the selection: the inset on each side;
  - over the selection itself: the insets to its own container.
- Numbers are whole CSS px of the screen, not of the zoomed wall. Lines and labels keep one size on screen (`--dc-inv`).
- With an element selected this wins; with only boards selected the board gaps show as today.
- Lines go when Alt is let go, the window loses focus, the camera moves, the frame scrolls, the selection changes, or an arrow key is
  pressed (Alt+arrows already move the part).

**Acceptance**
- [ ] Gaps and insets match the real CSS distances to within 1 px at 25%, 100% and 200% zoom, and in a scrolled frame.
- [ ] Zero distances draw no line. Overlapping boxes with neither inside the other draw only the outline.
- [ ] Letting go of Alt outside the window leaves nothing on screen.
- [ ] Board gaps still work as before.

**Edge cases.** The other element is on another board: nothing (different documents). The frame doesn't answer within `PROBE_WAIT_MS`: nothing
shows. A late answer for an old pointer place is dropped. `<body>` has no useful container: `null`, no insets. Turned elements use their outer box.

**Security.** The frame's numbers are advice, used only to draw: finite, inside `BRIDGE_COORD_MAX`, never part of a write.
**Older builds.** Nothing is saved. Tokens: `--oc-primary`, `--oc-primary-fg`.

---

## 5. Check findings on the wall, and "Use this token"

### 5a. Markers

**Files**
- `src/ui/model/check-markers-model.ts` (new, pure) · `src/ui/wall/feature-check-markers.ts` (new) · `src/ui/styles/canvas-checks.css` (new)
- `src/ui/components/checks-badge.ts` (`onChecks?: (response: ChecksResponse | null) => void`, and the switch) · `src/ui/wall/feature-checks.ts`
- `src/ui/wall/select-part.ts` (new): the "find a part by selector and select it" steps moved out of `src/ui/wall/feature-layers.ts`
- Tests: `test/ui/check-markers-model.test.ts` (new); scenario `canvas-check-markers.mjs` (new)

**Shapes**
- `markersOf(response, boards): Marker[]`, `Marker = { board, rect: Rect | null, severity, findings: CheckFinding[] }`
- `placeMarkers(markers, camera, area, obstacles): Placed[]`, `Placed = { x, y, count, severity, edge: boolean, direction, findings }`.
  Merging and edge pins follow OpenPencil's `canvas/issues/layout.ts`: credit it.

**Rules**
- Errors and warnings only, the ones the badge counts. Rendering findings show only while they are fresh (`rendersCounted`).
- A finding with a selector sits at that element's top right corner, one without at its board's. No `viewport`: the screen's first board.
  Findings about the whole design stay in the badge only.
- Markers closer than 24 px merge into one with a count, in the worst severity's colour. A marker off screen is pinned to the edge in
  its direction, clear of the toolbar and minimap.
- Clicking one selects its element and opens a small card with the sentences, **Use --token** when offered, and **Ask the agent**. Clicking an
  edge pin first moves the camera to the nearest finding of its severity. Clicking a merged marker lists its findings.
- A note has no marker, so where it offers a token its row in the Checks list carries **Use --token**, with the same edit, Undo and dark mode line as the card.
- **Show on the wall** in the Checks panel turns markers off, remembered per surface; on by default. Hidden in Play, in Present, on an
  old version, and while a board is dragged.

**Acceptance**
- [ ] Every counted finding with a screen on the open wall is reachable from a marker, at any zoom.
- [ ] Markers are buttons in Tab order, in board order, named with severity, count and first sentence. Severity is never colour alone.
- [ ] Panning a 120-screen wall stays smooth: elements are located once per check and per frame load, never per camera move.

**Edge cases.** The selector no longer matches, or the frame isn't loaded: the marker sits on the board's corner. The agent is writing: the last answer stays
until the refetch settles (600 ms, as the badge does). Checks failed to load: no markers. The board has moved to another wall: not shown here.

### 5b. "Use this token" (risk surface: writes the user's files)

**Files**
- `src/shared/token-use.ts` (new, pure) · `src/service/edits/ops-use-token.ts` (new)
- `src/service/edits/pipeline.ts` (parse, module map, stale sentence, `stepAllowed`) · `src/shared/api.ts` (P0)
- `src/service/check/system-fit.ts` and `static.ts` (when to offer it) · `src/shared/types.ts` (P0)
- Tests: `test/shared/token-use.test.ts`, `test/service/edits/ops-use-token.test.ts` (new), `test/service/check/system-fit.test.ts`

**Shapes**
- `EditRequest` gains `{ op: 'use-token'; screen: string | null; base: string; colour: string; token: string }`, sent to the existing
  `POST /designs/:slug/edits`.
- `planTokenUse(source, colour, token, locks): { splices; count; locked } | TokenUseRefusal`
- `CheckParams.fix?: string`: the one token that is safe to use. Set only by the live file check. The `check.json` parser must keep dropping
  it, so a forged report can't offer a fix.

**When it is offered.** On `system-colour-token`; and on `token-hardcoded` for the most used colour that matches one of the design's own
tokens. All of these must hold, and the service checks them again before it writes:
1. The token's **light** value, after the design's own `tokens.css` overrides, equals the colour. Today's finding also matches a dark-only
   value; replacing that would change how the screen looks.
2. The screen really loads the file that defines the token (it is among the bundle's inputs), and doesn't redefine it itself.
3. Exactly one token qualifies, or the first of two with the same value; the card names it.

**What it changes.** Every place in that one screen file where the colour is written in a declaration's value, inside its own `<style>` blocks
and `style` attributes. Never: selectors (`#abc` can be an id), comments, strings, `url()`, custom property definitions, `var()` fallbacks,
at-rule preludes and descriptors, nested rules the reader won't write, an attribute holding `&`, scripts, other files, or locked parts.

**Write path.** The normal pipeline: parse and bound the request, find the design (containment through `resolvePlainTarget`), compare `base`
with the file's hash, plan, save the "Before your edits" version, write by temp file and rename with compare-and-swap, keep one `splices` Undo
step. `stepAllowed` permits only the artboard's own listed file. The ledger uses the existing `style` kind ("4 places in Home", colour, before, after),
so the agent is told.

**Acceptance**
- [ ] One click replaces every eligible place; the notice says "Used --brand-500 in 4 places in Home." with Undo, which restores the exact bytes.
- [ ] Bytes outside the replaced places are identical, CRLF and BOM included.
- [ ] The screen looks the same in light before and after (picture comparison in the scenario).
- [ ] Each "never" above has its own test, and one test is shown to fail when its rule is removed.
- [ ] A dark-only match, a token the screen doesn't load, and a token it redefines are neither offered nor accepted.

**Edge cases.** The agent wrote meanwhile: "This file changed" (the existing stale sentence), nothing saved, the checks refetch. Pressed twice: the second is stale.
Some places locked: the rest change and the notice counts the locked ones. Nothing eligible: refused with a sentence. More than `FIND_MATCHES_MAX` places
or an Undo too large: refused, as Replace all does. In dark the place now follows the token's dark value; the card says so when there is one.

**Threats.** A design can hold any text, so scans are linear, `colour` must match `COLOUR_PARAM` and `token` the token name pattern, and only `var(<token>)` is
ever inserted. The frame can't start this: the request comes from our card, and nothing in it came from a frame.

**Older builds.** They read the result as ordinary CSS and the ledger and Undo entries as kinds they know. Tokens: `--oc-error`, `--oc-warning`, `--oc-border`.

---

## 6. Laser pointer while presenting

**Specified already:** "hold L while presenting to show a fading trail at the pointer (local only)" (`phase-4-whiteboard.md`, Present). This does it for
designs, whiteboards and data pages alike.

**Files**
- `src/ui/model/laser-model.ts` (new, pure) · `src/ui/present/laser.ts` (new) · `src/ui/styles/present-laser.css` (new)
- `src/ui/model/present-keys.ts` (`{ type: 'laser' }`) · `src/ui/present/present-bar.ts` (the button)
- `src/ui/present/present-view.ts` · `src/ui/whiteboard/present.ts` · `src/ui/data/data-present.ts` (mount it, pass keys)
- `src/shared/bridge-protocol.ts` (P0: `l` and `L` in `BRIDGE_KEYS` and `BRIDGE_PRESENT_SCROLL_KEYS`, not in `BRIDGE_WALL_KEYS`)
- Tests: `test/ui/laser-model.test.ts` (new), `present-keys.test.ts`, the bridge key tests; scenario `present-laser.mjs` (new)

**Shapes**
- `createLaser(stage, { onChange }): { hold(): void; release(): void; toggle(): void; active(): boolean; clear(): void; dispose(): void }`
- `trailOf(points: { x; y; t }[], now): { x; y; width }[]`: the last 1,000 ms, thinner with age.

**Rules**
- Hold L: a dot follows the pointer with a trail that fades in one second. Let go: the trail fades out.
- A **Laser** button in the Present bar turns it on and off for touch and for people who can't hold a key. Esc turns it off before it
  does anything else.
- While on, a transparent layer covers the stage (as `present-comment.ts` does), so the design gets no pointer events and swipes don't change
  screens. Next and Previous keys still work and clear the trail.
- L pressed inside the design's frame reaches the page through the bridge's `key` message. That message has no key-up, so the page takes the focus on L
  and hears the key-up itself, then gives focus back to the frame.
- Our own small canvas drawing. Excalidraw's `laser-pointer` package is not needed; if its code is followed closely after all, note that its
  licence line is separate (Copyright (c) 2023 Excalidraw).

**Acceptance**
- [ ] Works on a canvas, a page design, a whiteboard and a data page, with focus in the frame and outside it.
- [ ] Nothing is saved, sent, exported or left on screen after Present ends.
- [ ] Reduced motion: the dot only, no trail.
- [ ] The dot is visible on black, on white and on its own colour (a light ring round it).
- [ ] No animation frames run while the laser is off or still.

**Edge cases.** The window loses focus with L held: off. Typing in a comment or in the design's own field: L is a letter. Comment is armed: turning the laser
on disarms it. L held at the same time as the button is on: letting go leaves it on. Full screen or a resize mid-trail: the canvas resizes and clears. A design that uses L itself doesn't get
it in Present, as with H today.

**Security.** One more key name crosses the bridge, checked by the same closed list. A hostile design can post it and turn the laser on; Esc or the button ends it.
**Older builds.** Nothing is saved. Tokens: `--oc-error` for the dot, `--oc-bg` for its ring.

---

## Not building
- A preview of several connected shapes while a key is held (Excalidraw has it): one press, one shape is enough.
- Marquee or multi-row drag in the layers list; colour tags; search (Find already does that).
- Token fixes for fonts, spacing and radius, "Fix all screens", and fixes in shared stylesheets.
- Markers on whiteboards, data pages and design system boards.
- A laser other people can see (Phase 5.5, sharing).

## Build tasks

All are size M. A task touches only the files listed; a file named in two tasks is sequenced below.

| Task | What | Agent | Main files | Can start |
|---|---|---|---|---|
| **P0** | Shared pieces: `HitElement.container` and its check, the `l` keys, op `use-token` with a "not built yet" module, `CheckParams.fix`, empty mounts for `feature-measure` and `feature-check-markers` in `design-view.ts` | main agent, or one builder it names | `bridge-protocol.ts`, `api.ts`, `types.ts`, `pipeline.ts` (stub lines), `design-view.ts` | **now** |
| **A** | KI-76 | backend | `rebase.ts` and its test | **now** |
| **B** | Laser pointer | ui-ux | `present/*`, `whiteboard/present.ts`, `data-present.ts`, `present-keys.ts` | **now**, after P0 |
| **C** | Gaps inside a screen | ui-ux | `feature-measure.ts`, `measure-model.ts`, `guest/bridge/bridge.ts` | **now**, after P0 |
| **D** | "Use this token", service side | backend, stronger model | `token-use.ts`, `ops-use-token.ts`, `pipeline.ts`, `system-fit.ts`, `static.ts` | **now**, after P0 |
| **E** | Markers and the fix button | ui-ux | `feature-check-markers.ts`, `checks-badge.ts`, `feature-checks.ts`, `select-part.ts`, `feature-layers.ts` | **now**, after P0; the button is tested for real after D |
| **F** | Stacking order | ui-ux | `model/board/order.ts`, `whiteboard/order.ts`, `organise.ts` | **now** (none of its files changed in the round) |
| **G1** | Hidden items and layer names in the file, the drawing, exports and checks | backend | `visible.ts`, `schema.ts`, `parse.ts`, `serialize.ts`, `scene/build.ts` | **after the whiteboard round** |
| **G2** | Layers list | ui-ux | `whiteboard/layers.ts`, `model/board/layers.ts`, `render/board-scene.ts`, `board-surface.ts`, `a11y-model.ts`, `organise.ts` | after F and G1 |
| **H** | Connected shapes by key | ui-ux | `model/board/flow.ts`, `tools/flow-keys.ts`, `board-tools.ts` | **after the whiteboard round** |

- **Side by side, five agents at most:** A and F at once, with P0; then B, C, D and E. After the round: G1 and H, then G2.
- Checked against `fix/whiteboard-polish` (e9d9ddd2): A, B, C, D, E and F touch no file the round changed. P0 shares only
  `src/shared/api.ts` with it, in another part of the file. `scene/build.ts`, `board-surface.ts`, `board-scene.ts`, `board-tools.ts` and
  `connect-handles.ts` did change, so G1, G2 and H wait. F is checked in the browser again once the round is in.
- `fix/ask-box-on-demand` edits `feature-ask-bar.ts`, `src/ui/styles.css` and the whiteboard toolbar: no task here touches those.
- **Shared text files** (`THIRD-PARTY.md`, `documentation/known-issues.md`, `documentation/features/*`): each task sends its lines to
  the main agent, who adds them. That avoids clashes with the round's own edits.
- **Checks:** every task gets qa-tester; B, C, E, F, G2 and H also get browser-tester. D is a risk surface: qa-tester on the strongest model.
- **Docs:** `whiteboard.md` (F, G2, H), `edit-on-canvas.md` (C), `design-checks.md` (D, E), `present-and-slides.md` (B: remove "Not built: a laser
  pointer"), and a line about `hidden` and `layerName` for the rules author, so the agent knows the keys.

## Choices made (say so if you want another)
1. Order changes stay inside a section or group. Forward and backward jump past the next **overlapping** item.
2. Hiding a section hides its contents and keeps its title. Other hidden items disappear everywhere, exports included.
3. Ctrl/Cmd+arrow adds a connected shape; Alt+arrow moves between shapes.
4. A new connected shape avoids every item on the page, not only its own chart, and is not opened for typing.
5. Alt with an element selected measures inside the screen; with boards selected it measures boards, as today.
6. Markers show errors and warnings, not notes, and are on by default.
7. "Use this token" changes one colour in one screen, only where the light look stays the same.
8. The laser also gets a button in the Present bar, for touch.

## Open questions
None that block a start.
