# Technical design: flow rows and the check's wall picture

Status: architect design, 2026-12-03, for `documentation/specs/flow-rows.md` (the requirement spec; its Open
Questions OQ1 to OQ5 are decided there). Branch `feat/flow-rows`. No production code here: shapes, signatures
and pseudocode only.

Decided by the user (final): OQ1 a step with directions pauses the flow into rows until one is kept · OQ2 the
rail shows a flow as **one long line** · OQ3 the user moves a whole flow only · OQ4 12 steps, one line ·
OQ5 Duplicate on a step joins the flow as the next step · this task may edit `rules/DESIGN-RULES.md`.

## 0. Decisions this design makes (the architect's calls)

| # | Decision | Why |
|---|---|---|
| A1 | The mark is a **string**: `"flow": "Checkout"`. Not an object. | The name doubles as the id through a normalised key; a string is the least the agent can get wrong. An object (`{ id, title }`) buys rename stability only, and rename losing the remembered Show at is acceptable (spec edge case). |
| A2 | The parser (`design-json.ts`) does **all** flow validation and leaves `Screen.flow` only on screens that are steps of a valid flow (paused flows included). Every consumer just groups by key. | One place decides; the UI, the service ops and the check can never disagree. Same shape as directions. |
| A3 | Row planning (directions and flows, which viewport each row shows) moves to a new pure shared module, `src/shared/wall-rows.ts`. The UI keeps the world geometry (`layoutWall`, header room); the check draws the same row plan in picture pixels. | The service never imports from `src/guest/**` or `src/ui/**` today (grep: zero imports) and should not start. The rows are the semantic part; geometry is per surface. |
| A4 | The wall picture is composed in **pure Node** (zlib only) by extending `png-stitch.ts`, not by a second Chrome page. | Fully unit-testable without a browser; memory and pixel bounds enforced before allocation (the stitcher's model); no agent text ever goes into an HTML document; independent of the browser's lifecycle (the session is already closed in `renderArtboards`' `finally`, `src/service/check/render.ts:768`); works when the browser died mid-run. Cost: labels use the existing 5×7 glyph font (upper case, ASCII). The picture is for arrangement, the per-artboard PNGs are for detail. |
| A5 | Flow warnings reach the check as one new finding code `design-json-flow` with a closed `params.flow` problem, `screen` (an id) and `params.flowName` (cleaned, ≤ 40). The sentence is built from those, by the same function that builds the design.json warning, so band and check say the same words. | A forged `check.json` still cannot choose a sentence (`src/shared/checks.ts` rule). `design-json-field` stays for every other warning. |
| A6 | Chevrons are drawn in the **labels layer** (screen px, fixed size), not in the world layer, and hide when the on-screen gap is too small. Same code on page and rail. | A world-layer chevron is 1 to 3 px at rail Fit. Labels-layer chrome keeps one size at every zoom like labels and headers. |
| A7 | Header room above grouped rows scales with the wall's width **only when the wall has a flow row**. | A 12-step laptop flow makes Fit zoom far out; the fixed `DIRECTION_HEAD_ROOM` (360) would hide the header at Fit, which the spec forbids on the page. Without flows the layout is byte-for-byte today's. |
| A8 | The drag handle of a flow is its **first step's label**, like a direction row's Current label. The header is not a drag handle (direction headers are not either). | One drag model; the keyboard path is the header ⋯ Move up / Move down. Deviation from the requirement spec, recorded there. |
| A9 | Viewing an old version keeps the **current** design.json layout (frames show the version's files), as direction rows do today (`keepState` comment, `src/ui/model/directions-model.ts:108`; `board-set.ts` lays out from `ctx.detail.design`). Restoring a version restores its marks. | The requirement spec assumed the version's marks are drawn; the code never did that for any row. Recorded there. |
| A10 | Design.json warnings are **not** added to the "send comments" revision message. They reach the agent through the check (CLI, `design_check`, and "Ask the agent to fix", which is built from counted check findings). | The requirement spec says "the same way direction warnings do"; verified: direction warnings reach no revision message today (`src/shared/agent/revision-prompt.ts` has no warnings input). Recorded there. |
| A11 | `"flow": null` reads as no mark, no warning. | A natural way for an agent to say "none". |
| A12 | The design-warnings band hides `flow-paused` (the wall's paused line says it to the user); the check keeps it as a note for the agent. | The paused note is addressed to the agent ("when the user keeps one"). |

## 1. Data changes

### 1.1 design.json (agent-owned, per screen)
```jsonc
"screens": [
  { "id": "cart",     "title": "Cart",     "file": "screens/cart.html",     "flow": "Checkout" },
  { "id": "shipping", "title": "Shipping", "file": "screens/shipping.html", "flow": "Checkout" },
  { "id": "account",  "title": "Account",  "file": "screens/account.html" }
]
```
- No new top-level key; `KNOWN_FIELDS`, `CANONICAL_ORDER`, `AGENT_OWNED_FIELDS` unchanged. The key lives inside
  agent-owned `screens`, so every screen-list write already carries it (raw entries move verbatim,
  `src/shared/screen-ops.ts:1-14`).
- Backward-readable: a file without `flow` normalises exactly as today (test: deep-equal against a fixture).
  An older Design Chamber ignores the key and stacks rows; nothing is lost.

### 1.2 Normalised types (**WP0 file `src/shared/types.ts`**, flagged)
```ts
/** A step's flow: `key` groups steps (flowKeyOf), `name` is the flow's title (its first step's spelling). */
export type FlowMark = { key: string; name: string };
// Screen gains (after `direction?`):
  /** Set only on a step of a valid flow (2..FLOW_STEPS_MAX steps, a shared viewport, not a direction). */
  flow?: FlowMark;

export type FlowProblem = 'invalid' | 'single-step' | 'too-long' | 'on-direction' | 'split' | 'no-shared-size' | 'paused';

// DesignWarning gains:
  /** Structured facts behind the sentence, for the check (flow warnings set it). Ids match SCREEN_ID_PATTERN. */
  data?: { screen?: string; name?: string; count?: number };

// CheckCode gains: | 'design-json-flow' | 'wall-picture-failed'
// CheckParams gains:
  /** `design-json-flow` only: which flow problem (closed). */
  flow?: FlowProblem;
  /** `design-json-flow` only: the flow's name, cleaned, ≤ FLOW_NAME_MAX. */
  flowName?: string;
  /** `wall-picture-failed` only: why (closed). */
  wall?: 'too-large' | 'time' | 'write';
// CheckReport['render'] gains:
    /** `.chamber/check/<runId>/wall.png`, design-relative, when the wall picture was made. */
    wall?: string;
```

### 1.3 Limits (**WP0 file `src/shared/limits.ts`**, flagged)
`FLOW_NAME_MAX = 40` · `FLOW_STEPS_MIN = 2` · `FLOW_STEPS_MAX = 12`. Picture bounds stay local to
`wall-picture.ts` (as `PNG_STITCH_*` stay in `png-stitch.ts`).

### 1.4 View state (host.storage `view:<slug>`, UI)
`Prefs` (`src/ui/wall/design-view.ts:79`) gains `flowViewport: Record<string, string>` (flow key → viewport id),
read with the existing `readDirectionViewports` (same shape; anything else dropped), saved beside
`directionViewport`. Reads use `Object.hasOwn` so a key such as `__proto__` reads as unset. A renamed flow
has a new key and shows its default; stale keys stay (tiny, harmless, as stale `directionViewport` keys do).

### 1.5 check.json and the run folder
`render.wall` names `wall.png` in the run folder `.chamber/check/<runId>/`. `wall.png` cannot collide with an
artboard PNG: every artboard stem contains `@` (`pngStem`, `src/service/check/output.ts:62`). `parseCheckReport`
accepts `render.wall` only when it matches the existing `PNG_PATTERN` (`src/shared/checks.ts:620`); older
readers drop the key (they rebuild the object). Same cleanup and last-writer rules as the other PNGs.

## 2. Parsing and validation (`src/shared/design-json.ts`, **WP0 file**, flagged)

### 2.1 New exports (pure)
- `FLOW_NAME_FORBIDDEN`: `[\u0000-\u001f\u007f-\u009f\u00ad\u034f\u061c\u180e\u200b-\u200f\u2028-\u202e\u2060-\u2064\u2066-\u206f\u3164\ufe00-\ufe0f\ufeff\uffa0\ufff9-\ufffb\u{e0000}-\u{e007f}]` (with the `u` flag)
  (controls, line separators, bidi marks and isolates, zero-width and invisible format characters, and the
  default-ignorable characters: soft hyphen, combining grapheme joiner, Mongolian vowel separator, the deprecated
  format characters U+206A to U+206F, the Hangul fillers, variation selectors and tag characters).
- `parseFlowName(value: unknown): string | null`: a string; trimmed; every whitespace run collapsed to one
  space; 1..`FLOW_NAME_MAX` long; no `FLOW_NAME_FORBIDDEN` character. Answers the display form.
- `flowKeyOf(name: string): string`: `name.normalize('NFC').toLowerCase()` (no locale).
- `sharedViewports(screens: readonly Pick<Screen, 'viewports'>[], viewports: readonly Viewport[]): Viewport[]`:
  the design's viewports, in design order, that every screen shows (`screen.viewports` absent = all).
- `flowGroups(screens: readonly Screen[]): { key: string; name: string; steps: Screen[] }[]`: by key, groups in
  order of first appearance, steps in list order. (Used by the service ops and the UI.)
- `FLOW_WARNING_CODES: Readonly<Record<FlowProblem, string>>`: `invalid → 'invalid-flow'`, `single-step →
  'flow-single-step'`, `too-long → 'flow-too-long'`, `on-direction → 'flow-on-direction'`, `split → 'flow-split'`,
  `no-shared-size → 'flow-no-shared-size'`, `paused → 'flow-paused'`; plus the inverse lookup
  `flowProblemOf(code: string): FlowProblem | null`.
- `flowProblemSentence(problem, facts: { screen?: string; name?: string; count?: number }): string`. Any `"` in
  `name` becomes `'`. Missing facts read as `?`. Exact sentences (plain words, no em dash):

| Problem | Sentence |
|---|---|
| invalid | `Screen "<screen>" has a flow mark Design Chamber can't read, so it shows as a normal screen.` |
| single-step | `Flow "<name>" has only one screen, so it shows as a normal screen. Add the other steps or remove the mark.` |
| too-long | `Flow "<name>" has <count> steps. Design Chamber shows the first 12 as the flow and the rest as normal screens.` |
| on-direction | `Screen "<screen>" is a direction, so its flow mark is ignored. Put the flow mark on the original screen only.` |
| split | `The steps of flow "<name>" are not next to each other in screens. The wall draws them together where the first step is.` |
| no-shared-size | `The steps of flow "<name>" have no device size in common, so they show as normal screens.` |
| paused | `Flow "<name>" shows as separate rows while screen "<screen>" has directions. It comes back when the user keeps one.` |

(`12` comes from `FLOW_STEPS_MAX`.)

### 2.2 Per screen (`parseScreen`, after the `direction` block, `design-json.ts:245-252`)
```
if has(value, 'flow') and value.flow !== null:
  name = parseFlowName(value.flow)
  if name is null: warn('invalid-flow', `${field}.flow`, sentence(invalid, {screen: id}), data {screen: id})
  else screen.flow = { key: flowKeyOf(name), name }
```
`Warnings.add` gains an optional 4th argument `data` (internal class, same file).

### 2.3 List-wide (`validateFlows(rawById, screens, viewports, warnings)`)
Called in `parseScreens` right after `validateDirections` (`design-json.ts:389`), so it sees the cut list
(`SCREENS_MAX`) and only valid direction marks. Linear in the screen count. Field of a group warning:
`screens[<raw index of the step named>].flow`.
```
1 for s in screens with s.flow and s.direction:            warn on-direction {screen: s.id, name}; delete s.flow
2 for g in flowGroups(screens):
  a if g.steps.length == 1:                                 warn single-step {screen, name}; delete; continue
  b if g.steps.length > FLOW_STEPS_MAX:                     warn too-long {screen: first, name, count: n}
                                                            delete flow from steps[12..]; steps = first 12
  c if sharedViewports(steps, viewports) is empty:          warn no-shared-size {screen: first, name}; delete all; continue
  d every kept step's flow.name = steps[0].flow.name        (the title uses the first step's spelling)
  e between the first and last kept step's list positions, a screen that is neither a kept step
    nor a screen carrying a direction mark                   → note split {screen: first, name}
  f the first kept step that is some screen's direction `of` → note paused {screen: that step, name}
```
A paused flow keeps its marks (it comes back on Keep). Groups of the same key after an on-direction drop are
recomputed by step 2, so a direction never counts as a step.

## 3. Rows on the wall

### 3.1 Shared row plan (`src/shared/wall-rows.ts`, **new file**, backend lane)
Moved verbatim from `src/ui/model/directions-model.ts:15-55` (the UI re-exports them, §3.3): `DirectionRowPlan`,
`DirectionPlan`, `rowViewports`, `pickViewport`, `planDirections`. New:
```ts
export type FlowRowPlan = {
  key: string; name: string;
  /** Steps in list order, FLOW_STEPS_MIN..FLOW_STEPS_MAX. */
  steps: Screen[];
  /** The size every step is shown at: the chosen one when still shared, else options[0]. */
  viewport: Viewport;
  /** sharedViewports(steps, design viewports): what Show at offers (never empty). */
  options: Viewport[];
};
export type FlowPlan = {
  rows: Map<string, FlowRowPlan>;          // by the first step's id (the row's id)
  stepOf: Map<string, string>;             // every step id (first included) → the row's id
  paused: Map<string, { name: string }>;   // a step that has directions → its paused flow's name
};
export type WallPlan = { directions: DirectionPlan; flows: FlowPlan };
export type ViewChoices = { direction: (of: string) => string | undefined; flow: (key: string) => string | undefined };
export const NO_CHOICES: ViewChoices;      // both answer undefined (the check, tests)

export const planWall = (screens: readonly Screen[], viewports: readonly Viewport[], chosen: ViewChoices): WallPlan;
export type WallRowPlan =
  | { kind: 'screen'; screen: Screen }
  | { kind: 'directions'; row: DirectionRowPlan }
  | { kind: 'flow'; row: FlowRowPlan };
/** List order: a flow at its first step, a direction row at its original; no row for a member or a later step. */
export const wallRowPlans = (screens: readonly Screen[], plan: WallPlan): WallRowPlan[];
/** A row's id → every screen that moves with it (the row's own id first). Unknown id → [id]. */
export const rowScreenIdsOf = (plan: WallPlan, rowId: string): string[];
```
`planWall`: directions first (`planDirections`); then `flowGroups(screens)`: a group with any step in
`directions.rows` is **paused** (no row, each such step into `paused`); otherwise one `FlowRowPlan` with
`options = sharedViewports(steps, viewports)`, `viewport = pickViewport(options, chosen.flow(key))`. A group
with fewer than 2 steps or empty options is skipped (unreachable after the parser; defensive).

### 3.2 Layout (`src/guest/camera.ts`, backend lane)
`WallRow` gains a third kind, `WallFlowRow = { flow: { steps: readonly WallScreen[] }; viewport: Viewport }`.
In `layoutWall` (`camera.ts:212`) a flow row lays its steps on **one line whatever `directionColumns` says**
(OQ2: page and rail alike): `col = index`, `line = 0`, `left = index × (viewport.width + gap)`, every cell at
`viewport`; the row advances `y` by `labelHeight + viewport.height + gap` and takes one row index. Normal and
direction rows unchanged. Hidden viewports do not apply: like a direction row, a flow row is shown at its
own viewport whatever the viewport toggles hide (verified: `board-set.ts:617-623` passes `visible` only to
the screen grid; a group uses `entry.viewport`).

### 3.3 UI row model (`src/ui/model/directions-model.ts` and a new `src/ui/model/flow-rows-model.ts`, UI lane)
- `directions-model.ts`: replace the moved definitions with re-exports from `src/shared/wall-rows.ts` (every
  importer keeps working). `wallRows(screens, plan: WallPlan): WallRow[]` maps `wallRowPlans` to camera rows.
- `spaceDirectionRows` becomes a wrapper over a new `spaceGroupRows(layout, plan: WallPlan, room)` that also
  reserves header room above flow rows (`heads` keyed by row id: original id or first step id; flow cells are
  always line 0). With no flow row the output equals today's (the existing tests prove it).
- `headRoomFor({ wallWidth, hasLongRows }): number`: `DIRECTION_HEAD_ROOM` (360) when `!hasLongRows`; else
  `max(360, ceil(70 × wallWidth / 1200))`. `wallWidth` = the page's `layoutWall(...).bounds.width` before spacing.
  Applied to every grouped row of that wall, so direction and flow headers behave alike.
  - Changed later: the rail had its own rule (96 px over 272 px, a 780 base), which left screens of blank
    between rows in any wider panel. The page, the rail and the service now use one rule and one width, so the gap
    is the same at the same zoom and saved positions mean the same everywhere. Where a header does not fit,
    `placeHead` drops Show at, then the paused line, then the header. The wall's top row may also use the free
    space above it, since nothing is there to overlap.
- `flow-rows-model.ts` (pure, tested): `flowRowTitle(name, count)` → `"Checkout · 4 steps"`;
  `stepLabel(index, count, screen)` → `{ name: "2", detail: "Shipping", full: "Step 2 of 4, Shipping" }`;
  `pausedLine(name)` → `"Part of Checkout, shown as rows until you keep a direction."`;
  `chevronSpots(cells: {left, right, top, height}[] in screen px, min = 16)` → `{ x, y, shown }[]`, one per gap
  between consecutive steps, centred in the gap and on the frame's middle, `shown` when the gap is at least `min`
  px; `flowCapReason(plan, screenId)` → `FLOW_CAP_MESSAGE` when the screen's flow already has 12 steps, else null.

### 3.4 Drawing (`src/ui/wall/board-set.ts`, UI lane)
- `plan` becomes a `WallPlan` from `planWall(design.screens, design.viewports, { direction: options.directionViewport, flow: options.flowViewport })`.
- `flowOf(board)` → `{ row: FlowRowPlan; index: number } | null`. `rowScreenIds` uses `rowScreenIdsOf`. `rows()`
  and `rowBox()` skip later steps and include the flow header (as they do for direction members and headers).
- `isFirstOfRow`: a flow's first step → true; a later step → false (no drag).
- Labels: a flow board's label is `stepLabel` (name = number, detail = title; `title` attribute and the
  label's `aria-label` = `full`) until Play navigates the frame elsewhere (same `navigated` rule as direction
  boards, `board-set.ts:278-281`). The size is in the header's Show at, not in the label. Every step's label
  carries ⋯ in Edit mode on a canvas, pressing it reports `{ screenId, anchor, part: 'step' }`. Only the
  first step's label is draggable (page only, as today). No Keep button.
- Header: the direction header (`DirectionHead`, `makeHead`, `paintHead`, `placeHead`, `board-set.ts:107-608`)
  generalises to a group header keyed by row id with `kind: 'directions' | 'flow'`. Flow: title
  `flowRowTitle`, Show at with `row.options` (hidden under 2 options), its change calls
  `options.onFlowViewport(key, id)` then `rebuild()` and `camera.fit()` as directions do; ⋯ reports
  `{ screenId: firstStepId, anchor, part: 'flow' }`. It anchors on the row's first board. A paused step's
  direction header gets one more line, `pausedLine(name)`, in a muted span.
- Chevrons: one `span.dc-flow-arrow` (`aria-hidden="true"`, `icon('chevron-right', 12)`,
  `src/ui/components/icons.ts:53`) per gap, in `ctx.labels`, positioned in `placeLabels` from `chevronSpots`;
  made and removed with the flow rows in `rebuild`.
- Label room: a flow board's crowding check counts its header room like a direction board on line 0
  (`board-set.ts:200-205`).
- New method `showComment(comment): boolean`: when no board matches the comment's screen and viewport, and the
  screen is in a direction row (original or member) or a flow row whose `options` hold `comment.viewport`, it
  calls `onDirectionViewport(of, viewport)` or `onFlowViewport(key, viewport)`, rebuilds and answers true.
  `wall.ts` `focusComment` (`src/ui/wall/wall.ts:366-367`) calls it when `forComment` finds nothing, then
  looks the board up again. Verified gap: today a comment made at another size on a direction row is not
  focused at all (`if (!board) return;`); both row kinds get the switch.

Theme tokens: header and title reuse `.dc-direction-*` styles (`--oc-fg`, `--oc-muted`, `--dc-s1..s3`); new
`.dc-flow-arrow` uses `color: var(--oc-muted)`; the paused line `color: var(--oc-muted)`, `font-size: 0.75rem`.
No raw colour, no new size outside the `--dc-s*` scale.

### 3.5 Wiring (UI lane)
- `src/ui/wall/wall-types.ts`: `WallOptions.flowViewport?: (key) => string | undefined`,
  `onFlowViewport?: (key, viewportId) => void`; `ScreenMenuPress.part?: 'flow' | 'step'` (absent = today's menu).
- `src/ui/wall/design-view.ts`: `Prefs.flowViewport`, passed and saved like `directionViewport` (lines 148-191).
- `src/ui/model/screens-model.ts` `screenMenu` input gains `part?: 'whole' | 'flow' | 'step'` and
  `flowCap?: string | null`. `flow`: Move up, Move down (row index among wall rows). `step`: Duplicate (off with
  `flowCap` when set, after the existing reasons), Move to trash, separator, Try 3 directions…. `whole`: today.
- `src/ui/wall/feature-screens.ts`: row ids and moving sets from `planWall` + `wallRowPlans` + `rowScreenIdsOf`
  (replacing the direction-only `directionPlan`, lines 119-139, 222-233); menu by `part`; the "+ Screen" ask's
  `after` is the title of the **last screen of the last wall row** (a flow's last step, a direction row's
  original, else the screen), not the list's last entry.
- `src/ui/model/design-warnings-model.ts` `warningLines`: skips `flow-paused` (A12).
- `src/ui/wall/feature-directions.ts`: no change beyond imports still resolving through the re-export.

## 4. Screen operations

### 4.1 Pure planning (`src/shared/screen-ops.ts`, backend lane)
- `FLOW_CAP_MESSAGE = 'A flow holds up to 12 steps.'` (from `FLOW_STEPS_MAX`).
- `duplicateRaw(raw, id, copyId, title, options: { keepFlow?: boolean } = {})`: as today, and the copy's `flow`
  key is deleted unless `keepFlow`. Inserted right after the original, so in a flow it becomes the next step.
- `collapseFlowSteps(ids: readonly string[], groups: readonly { steps: readonly { id: string }[] }[]): string[]`:
  `ids` without every step but each flow's first. Used so `describeMove` (unchanged) names a moved flow.

### 4.2 Service op (`src/service/edits/ops-screens.ts`, backend lane)
- `readScreenList` also answers `screens: Screen[]`, the normalised list of **this** read (the parse at line 82
  already produces it). Flow facts come from it, never from the older `record.design`.
- `planDuplicate`: `source = list.screens.find(id)`; `keepFlow = source.flow !== undefined`; when `keepFlow` and
  the flow already has `FLOW_STEPS_MAX` steps → `ApiError('invalid', FLOW_CAP_MESSAGE)`, checked after the
  existing 40-screen cap (that sentence wins when both apply, as in the menu). The screens step re-applies
  `duplicateRaw(raw, id, copyId, title, { keepFlow })` under the stamp. A direction is never a step, so a
  duplicated direction never joins a flow; a step 13+ (no mark after parse) copies as a plain screen.
- `planReorder`: `groups = flowGroups(list.screens)`; `move = describeMove(collapseFlowSteps(list.ids, groups),
  collapseFlowSteps(request.order, groups), directionGroups(list.screens))`. When `move.moved` (or `move.above`) is
  a flow's first step, its text is `the <name> flow` (label `Moved the Checkout flow above Account`, ledger
  `moved: 'the Checkout flow'`, rendered by `hand-edits.ts:55` as "- Moved the Checkout flow above Account
  (design.json screens)"). The service still accepts any permutation; it does not police contiguity (agent-owned).
- `planTrash`, `planKeep`: no change. Trash removes the entry; the rest renumber. Keep moves the kept file into the
  original's file and removes the members' entries, so the original's `flow` key stays and the flow returns.
  Undo restores the list (one slot per op, existing pipeline).
- `src/guest/fake-services.ts` (visual harness service, lines 557-583): mirror `keepFlow` and the cap.

### 4.3 UI side of the ops (UI lane)
- Move up / Move down / drag on a flow: `moveRowToGap(order, rowIds, firstStepId, rowScreenIds, gap)` (unchanged
  function): the first step is first in list order, and the other steps follow it in their order, so the result
  is contiguous and the flow-split note clears.
- Trash at two steps leaves one: the row becomes a normal row and the band shows `flow-single-step` (the mark is
  the agent's; the op does not strip it). Undo restores both. Accepted.
- While a flow is paused its steps are ordinary rows with the whole menu; moving one can change step order (see
  Open Questions).

## 5. Pins, Play, ghost, versions, export, thumbnails, check cap

| Area | Change |
|---|---|
| Pins | Board pins work unchanged (boards are ordinary frames). New: choosing a comment made at another size switches that row's Show at (§3.4 `showComment`), for direction and flow rows. |
| Add a pin | Unchanged (Edit mode, any written board). |
| Play | Unchanged; layout does not depend on mode except the ghost. A navigated flow board shows the target's plain label and the reset button (existing). |
| + Screen ghost | Placement unchanged (after the last row, first column). The ask's `after` names the last row's last screen (§3.5). |
| Versions | Layout from the current design.json, frames from the version, menus off (A9). Restore brings back the version's marks. |
| Export | None. The ZIP carries design.json bytes as written. |
| Thumbnails | None. |
| 24-artboard cap | None. The check still renders every screen at every viewport it shows; the wall picture uses what was rendered. |
| Hidden viewports | A flow row ignores the toggles, like a direction row (§3.2). |
| Undo | One slot per op, as today. |

## 6. The check's wall picture (Part 3)

### 6.1 Where
- `src/service/check/png-stitch.ts` (backend): canvas primitives, all bounded and pure:
  `createCanvas(width, height, ground)` (refuses `width × height > WALL_PICTURE_PIXELS_MAX` or a side over
  `WALL_PICTURE_SIDE_MAX` **before** allocating; RGB, 3 bytes a pixel), `fillBox`, `strokeBox` (1 px),
  `drawScaled(canvas, decoded: DecodedPng, box)` (area-average box filter; alpha composited over white),
  `drawText(canvas, x, y, width, text, prefer: 1 | 2) → { cut: boolean }` (the existing `GLYPHS`, upper-cased,
  at scale 2 when it fits else 1, cut to the width; glyphs added for `·`, `&`, `+`, `?`, `!`, `'`, `#`, `%`;
  any other character draws as a space), `drawChevron(canvas, cx, cy, size)`, and
  `encodeCanvasAsync(canvas): Promise<Buffer>` (the `encodePng` filter, compressed with the async `zlib.deflate`
  so the service's event loop is not held). `drawCaption` keeps its behaviour.
- `src/service/check/wall-picture.ts` (**new**, backend):
  ```ts
  export const WALL_PICTURE_FILE = 'wall.png';
  export const WALL_PICTURE_SIDE_MAX = 4096;          // px, either side
  export const WALL_PICTURE_PIXELS_MAX = 8_000_000;   // ≈ 24 MB as RGB
  export const WALL_PICTURE_SCALE_MAX = 0.3;          // a 1280 laptop is 384 px wide at most
  export const WALL_PICTURE_SCALE_MIN = 0.01;
  export const WALL_PICTURE_BUDGET_MS = 10_000;
  export const WALL_PICTURE_SOURCE_BYTES_MAX = 64 * 1024 * 1024;
  export const WALL_PICTURE_LABEL_MIN = 64;           // px: a narrower board makes the "small labels" line

  export type BoardSource = { kind: 'png'; rel: string } | { kind: 'not-checked' } | { kind: 'not-written' };
  export type WallPicturePlan = { width: number; height: number; scale: number; small: boolean; items: PictureItem[] };
  export type PictureItem =
    | { kind: 'head'; box: Box; text: string }
    | { kind: 'label'; box: Box; text: string; fallback: string }   // fallback = the screen id
    | { kind: 'board'; box: Box; source: BoardSource }
    | { kind: 'chevron'; x: number; y: number };
  export const planWallPicture = (input: { rows: readonly WallRowPlan[]; viewports: readonly Viewport[];
    sourceOf: (screen: string, viewport: string) => BoardSource }): WallPicturePlan | { error: 'too-large' };
  export const composeWallPicture = (plan: WallPicturePlan, deps: { readPng: (rel: string) => Promise<Buffer | null>;
    deadlineAt: number; clock: () => number; signal?: AbortSignal }): Promise<Buffer | { error: 'time' }>;
  ```

### 6.2 Layout in picture px (`planWallPicture`, pure)
- Rows from `wallRowPlans(design.screens, planWall(design.screens, design.viewports, NO_CHOICES))`: the page
  layout with default sizes (the check has no view state). Not the rail layout.
- Fixed px: margin 24, row gap 32, column gap 16, flow gap 28 (room for the chevron), label band 22
  (`CAPTION_BAND`), header band 22. Boards are `viewport × scale`, rounded, at least 1 px.
- Screen rows: one column per design viewport (shared x across rows, as `layoutWall`), cells only where the
  screen shows; label `"<TITLE> · <VIEWPORT LABEL>"`. Direction rows: header `"<TITLE> · <n> DIRECTIONS ·
  <VIEWPORT LABEL>"`, cells at the row viewport, labels `CURRENT` and `"<LETTER> · <NAME>"`. Flow rows: header
  `"<NAME> · <n> STEPS · <VIEWPORT LABEL>"`, labels `"<i> · <TITLE>"`, a chevron centred in each gap. Only the
  agent-written name is tested: a name the font cannot draw whole (no ink, or a character it would lose, such as a
  non-Latin or accented title) falls back to the screen id (always drawable); the fixed prefix and suffix stay. Flow
  and direction headers fall back to the first step's or the original's id the same way (KI-44).
- Scale: the largest `s` in [`SCALE_MIN`, `SCALE_MAX`] with width and height ≤ `SIDE_MAX` and width × height ≤
  `PIXELS_MAX` (width and height grow with `s`; binary search, 30 steps). Not even `SCALE_MIN` fits →
  `{ error: 'too-large' }` (only a near-maximal wall: 40 screens of 4320 px rows). `small` = any board narrower
  than `WALL_PICTURE_LABEL_MIN`.
- `sourceOf(screen, viewport)`: an `ok` artboard of the run with a first PNG → `{ kind: 'png', rel: pngs[0] }`
  (slice 1 is exactly the viewport-sized top of the page, so tall screens stay bounded); a listed screen with
  no file (`staticRun.entries` has no entry for it) → `not-written`; anything else (over the cap, left out by
  `--screen`, timed out, failed) → `not-checked`.

### 6.3 Composition (`composeWallPicture`)
```
canvas = createCanvas(plan.width, plan.height, ground 0xf0)        // bounds already proven by the plan
for item in plan.items (heads, labels, chevrons first; boards last):
  board with png:
    if clock() > deadlineAt or signal.aborted → return { error: 'time' }
    bytes = await readPng(rel)          // null when it can't be read
    decoded = decodePng(bytes)          // PngStitchError → draw as not-checked
    drawScaled(canvas, decoded, box); strokeBox(box, 0xc8); drop decoded
    await yield (setImmediate)          // the service keeps answering between boards
  placeholder: fillBox(0xe4), strokeBox, centred text "NOT CHECKED" / "NOT WRITTEN YET"
return encodeCanvasAsync(canvas)
```
`readPng(rel)` (engine): `resolvePlainTarget(designDir, rel.split('/'))` (contained, refuses any link,
`src/service/paths.ts:160`), `lstat` size ≤ `WALL_PICTURE_SOURCE_BYTES_MAX`, `readFile`; any failure → null.
Memory: one decoded artboard at a time (≤ `PNG_STITCH_PIXELS_MAX` by `decodePng`) plus the ≤ 24 MB canvas.

### 6.4 Engine (`src/service/check/engine.ts` `runCheck`)
- Eligible: `kind === 'canvas'`, not `staticOnly`, a browser was found, `plan.length > 0` (a run folder
  exists), the render was not `unavailable`.
- Deadline: when eligible, the render gets `deadlineAt − WALL_PICTURE_BUDGET_MS` (so a full 165 s run still
  leaves the picture its 10 s under the tool's kill); the picture gets `deadlineAt`.
- Order after `space.checkAborted(...)` (line 238) and the skipped notes: plan the picture → compose → write
  `wall.png` through a new `space.savePicture(name, bytes)` (records it like `savePng`, writes with `writePng`,
  i.e. `resolveInside` under `.chamber/check/<runId>/`) → `space.checkAborted(signal.aborted)` again → write
  `check.json` (still last) with `render.wall` → `space.finish([...artboard pngs, wallRel])` (the wall must be
  in the keep list or `finish` deletes it as an orphan, `engine.ts:118-123`).
- Failure never fails the run: `too-large`, `time` or a write error add one note `{ code: 'wall-picture-failed',
  file: null, screen: null, viewport: null, params: { wall } }` and no `render.wall`.
- `RunCheckResult` gains `wall: { path: string; small: boolean } | null` (absolute path). `pngs` stays
  artboard-only (the text report pairs PNGs with artboards by position, `report-text.ts:178-186`).

### 6.5 Output (`src/service/check/report-text.ts`, `src/cli/dc.ts`)
- `TextInput.wall` (from the result). In `formatCheckText`, first in the pictures part (before "Look at your
  work"):
  ```
  Wall: <absolute path to wall.png>
    The whole canvas as the user sees it. Check that options sit side by side and flows read left to right.
    The wall is large, so labels are small in the wall picture.        ← only when small
  ```
- `jsonOutput` adds `wall: { path, small } | null`. `design_check` runs the CLI (`src/plugin/run-cli.ts`), so the
  tool result changes with it. `USAGE`'s `check` line: "save PNGs (on a canvas also wall.png, the whole wall)
  under <design>/.chamber/check/".
- `src/cli/dc.ts:198` passes `wall` into the text input.

### 6.6 Warnings with sentences (`src/service/check/static.ts:327-331`, `src/shared/checks.ts`)
- `static.ts`: for each parsed warning, when `flowProblemOf(warning.code)` is a problem → push
  `{ code: 'design-json-flow', file: 'design.json', screen: data.screen ?? null, viewport: null,
  params: { flow: problem, ...(name ? { flowName: name } : {}), ...(count ? { count } : {}) } }` (the screen id
  matches `SCREEN_ID_PATTERN` by construction); otherwise today's `design-json-field`. The per-code cap of 5
  applies (`capPerCode`).
- `checks.ts`: `RULES['design-json-flow']` = warning, sentence `flowProblemSentence(params.flow, { screen:
  f.screen, name: params.flowName, count: params.count })`, or `design.json: a flow mark was ignored.` without a
  valid `flow`. `severityOf`: `split` and `paused` → `info`. `RULES['wall-picture-failed']` = info,
  `The wall picture couldn't be made: ` + `the wall is too large for one picture.` / `it took too long.` /
  `it couldn't be saved.` `parseParams` (line 662): `flow` through `oneOf` with the closed list; `flowName`
  through `parseFlowName` (rejects bidi and invisible characters too, not only controls); `wall` closed list.
  `parseCheckReport`: `render.wall` kept only when it matches `PNG_PATTERN`.
- The service's `GET /checks` static run picks these up, so the Checks badge and "Ask the agent to fix" carry the
  flow warnings (notes left out of the prompt, as today).

## 7. Agent guidance (exact text)

Budget: the built SKILL.md is 18,073 of 20,000 characters. The skill carries DESIGN-RULES (without §4) and
`checkSection`; the contract row is RULES.md only. The two additions below add about 720 characters to the skill.

**`rules/DESIGN-RULES.md` §5, the "Wall layout" bullet (line 92)**: replace its last sentence, "Order `screens` the
way someone reads the work (a flow in step order).", with:

> Order `screens` the way someone reads the work. Steps of one click-through flow (cart, shipping, payment) go next to each other in step order, each with the same `"flow": "Checkout"` (the flow's name, up to 40 characters, 2 to 12 steps, never on a direction): the wall shows them as one numbered row, left to right, at a size every step has. While a step has directions, the flow shows as separate rows until the user keeps one, so give a step options only when the user asks.

**`checkSection` (`src/shared/agent/rules-doc.ts:423-433`)**: after "Fix every error, open the PNGs to see the
result, and check again." insert:

> On a canvas it also saves wall.png, the whole wall as the user sees it: check that options sit side by side and that each flow reads left to right in the order the brief describes. If not, fix the marks or the order of `screens` and check again.

**Contract row `screens` (`rules-doc.ts:382`)**: after "(… never on the original)." insert (template values from
limits):

> A step of a click-through flow carries `"flow": "Checkout"`: the same name (1 to ${FLOW_NAME_MAX} characters) on ${FLOW_STEPS_MIN} to ${FLOW_STEPS_MAX} screens listed next to each other in step order that share at least one viewport, never on a direction. The wall draws them as one numbered row.

Tests: the existing cap tests (`test/agent/skill-doc.test.ts:126`, `test/build-skill.test.ts:177`) and the em
dash test (`test/copy-no-em-dash.test.ts`) must pass; add one assertion that the built skill contains
`"flow": "Checkout"` and `wall.png`.

## 8. Failure & recovery

| Point | How it fails | What the user or agent sees | Way back |
|---|---|---|---|
| A broken flow mark | Parser drops it | Normal rows; the band sentence; a `design-json-flow` finding with the sentence | Agent fixes the mark; the watcher refreshes |
| Agent rewrites design.json mid-drag / mid-duplicate | Screen-list stamp differs | Existing "The screen list changed while you were working. Nothing was changed." and a refresh | Try again |
| Duplicate at 12 steps | Menu off with the reason; service refuses the same way | "A flow holds up to 12 steps." | Trash a step, or ask the agent |
| Duplicate at 40 screens | Existing cap | Existing sentence | Existing |
| Show at size removed by the agent | `pickViewport` falls back | Row at the first shared size | None needed |
| Comment at a size the row cannot show | `showComment` answers false | Drawer keeps the comment; nothing focuses (today's behaviour) | Ask the agent |
| A source PNG unreadable or a link | `readPng` null / `PngStitchError` | That board drawn "NOT CHECKED" | Check again |
| Wall too large / over time / write error | One note `wall-picture-failed`, run succeeds | "The wall picture couldn't be made: …" | Per-artboard PNGs still there; check with `--screen` |
| Interrupt during composition | `CheckInterrupted` | Exit 2, no report, run folder removed (existing) | Run again |
| No browser | Existing path, no picture | Existing "No Chrome…" | Existing |

## 9. Not building
- Options drawn inside a flow row (OQ1 alternative).
- Moving a single step in, out of or within a flow by hand (D5); wrapping long flows on the page (OQ4).
- A flow-specific "+ Step" board; arrows from real prototype links; a play-through mode.
- Showing the wall picture in the viewer, or a route to serve it (no new route at all).
- Design.json warnings in the "send comments" message (A10).
- Sentences for the other design.json warnings in the check (directions keep `design-json-field`); worth doing
  later with the same `data` field, not needed here.
- Pruning stale `directionViewport` / `flowViewport` keys.
- A Chrome-composed wall picture (A4).

## 10. Security & threat model
- **Surfaces and roles.** No new service route, no change to bearer auth, the guest bridge, the iframe sandbox,
  CSP or the srcdoc/blob feed. Guest iframes (untrusted design HTML) learn nothing new: flow names, Show at
  choices and the picture path never cross `postMessage`. The OpenChamber user gains UI only; the chat agent
  remains the only writer of marks; the service's screen ops still write only through the stamped pipeline.
- **Untrusted input: design.json `flow`.** Validated at the parser (type, length after trim and collapse, no
  control, bidi, zero-width or invisible format character, and no default-ignorable character: soft hyphen,
  combining grapheme joiner, Mongolian vowel separator, the deprecated format characters U+206A to U+206F, the
  Hangul fillers, variation selectors or tag characters); never fatal. Shown in host chrome only as text
  (`h()` text nodes, `title`, `aria-label`), never as HTML. In check sentences it is quoted with `"` replaced by
  `'`; from a stored `check.json` it is re-validated by `parseParams` (`parseFlowName`, the same rule), so a
  forged report cannot add lines, reverse text or pick a sentence. In the wall picture it is drawn as 5×7 glyphs,
  falling back to the screen id when the font cannot draw the name whole (KI-44); there is no text renderer and
  no HTML.
- **View state.** Flow keys index a host.storage object; reads use `Object.hasOwn`; values are checked as strings;
  an unknown viewport id falls back. Worst case is a wrong default size.
- **Resource abuse.** Grouping is linear in ≤ 40 screens. The picture's size is proven by `planWallPicture`
  before `createCanvas` allocates (≤ 4096 a side, ≤ 8 MP, ≈ 24 MB); each source PNG is size-checked before it is
  read and bounded again by `decodePng` (≤ 16,384 a side, ≤ 20 MP, bounded inflate); one source decoded at a
  time; a 10 s budget with its own share of the run deadline; the service yields between boards and compresses
  asynchronously, so `GET` routes keep answering during a service-run check.
- **Paths.** `wall.png` is written only through `writePng` → `resolveInside(designDir, ['.chamber','check',
  runId, 'wall.png'])` inside a run folder created by `createRunDir` (which refuses a linked `.chamber` or
  `.chamber/check`). Sources are read only through `resolvePlainTarget`, which refuses any link even inside the
  design. Rels come from the run's own `ArtboardCheck.pngs`, never from the agent. Windows: rels are split on
  `/` and resolved by the tested containment function; no string prefix checks.
- **Service ops.** Duplicate's flow cap and `keepFlow` are decided on the service from its own fresh parse, not
  from the request; the UI's state is advice only. No new op, no new request field.
- **Secrets.** None involved; the token never reaches a bundle, log, file or guest (unchanged).

## 11. Sandbox & path safety
- Iframes: unchanged (flow boards are the existing artboard frames; no `allow-same-origin`, CSP unchanged).
- Containment function: `resolveInside` / `resolvePlainTarget` in `src/service/paths.ts`, unchanged. Tests needed
  (new, in `test/service/check/wall-picture.test.ts` and `engine.test.ts`): `wall.png` lands in the run folder and
  is named in `check.json`; a source PNG replaced by a symlink (to inside and to outside the design) is drawn
  "NOT CHECKED" and never read; a linked `.chamber/check` still refuses the run (existing test covers it; add
  a wall-eligible variant); `finish` keeps `wall.png`.
- Pixel math (tested): for a 40-screen wall at 8 viewports of 3840×4320, `planWallPicture` answers `too-large`
  or a plan within both bounds, never anything larger; the plan for the spec's checkout example has 1 header,
  4 labels "1 · CART" … "4 · DONE", 3 chevrons.

## 12. Data flow
Agent writes `"flow"` marks → service watcher → `normalizeDesign` validates and warns → `GET /designs/:slug` →
UI `planWall` → `layoutWall` + `spaceGroupRows` → board-set draws rows, headers, numbers, chevrons → user moves,
duplicates or trashes through stamped edit ops → design.json `screens` rewritten → refresh. Agent runs `dc check`
→ static flow findings with sentences + render → `planWallPicture` + `composeWallPicture` from the run's PNGs →
`wall.png` + `check.json` → CLI / `design_check` text points at it → agent fixes marks.

## 13. Edge cases (the walk)
- **Concurrency.** Agent rewrites design.json while the user drags or duplicates: stamp refusal (existing). Two
  checks at once: separate run folders, last writer wins `check.json`, `cleanupRuns` spares young folders
  (existing). The watcher fires mid-write: invalid JSON shows the existing error and no flows; the screen ops
  refuse (`designJson === 'invalid'`).
- **Partial failure.** A duplicate whose screens step fails after the file copy is rolled back by the pipeline
  (existing). The wall picture failing leaves the check whole (one note).
- **Retries.** Every op is stamped and refuses on a changed list, so a double submit changes once. A second
  check run is a fresh run folder.
- **Empty / loading / error.** No screens: existing empty state, no picture plan items beyond margins (eligibility
  requires `plan.length > 0`, so no picture). A flow whose steps are all unwritten: the row of "isn't written yet"
  boards; in the picture, "NOT WRITTEN YET" boxes. design.json unreadable: existing error, no rows.
- **Permissions.** An old version on show: menus off with the version reason, no drag, no Keep (existing gate).
  Play: no menus, no ghost. The rail: no drag (existing).
- **Missing or changed designs folder.** Nothing flow-specific; view prefs are per slug.
- **Theme switch mid-render.** Headers, labels and chevrons use host tokens and repaint live. The wall picture uses
  its own fixed greys (it is a PNG for the agent, not host chrome).
- **Malformed or huge design.json.** Non-string, empty, 41+ characters, control or bidi characters: `invalid-flow`.
  Steps capped at 12, screens at 40. Same names differing in case or spacing join (key), titled by the first.
- **Headless Chrome missing.** No render, no picture, existing note.
- **Service restart.** No state; the next check redraws.
- **Windows.** Paths only through the containment functions; `wall.png` has no case collision with `@` stems.
- **Flow-specific.** 12 steps at 1400 px: one line, Fit zooms out, header room scaled (A7) so the header shows.
  13+: first 12 in the row, rest normal rows, `flow-too-long`. Steps scattered: drawn at the first step,
  `flow-split`; moving the flow gathers them. Phone-only plus laptop-only steps: `flow-no-shared-size`.
  A step with directions: paused rows, paused line on that step's direction header; Keep brings the flow back with
  the kept file in the step; Undo pauses it again. Trash the last-but-one step: normal row plus `flow-single-step`
  in the band; Undo restores. Rename: new key, default size. A direction carrying `flow`: ignored with a warning;
  duplicating it never joins a flow. `--screen cart`: every row in the picture, the rest "NOT CHECKED".

## 14. Work packages

Two builders never edit one file at once. WP0 files are flagged; the main agent applies or approves those edits
and notifies both lanes before anyone builds on them.

### F0. Contracts (WP0) · backend-developer, main agent coordinates · Effort S
**Files:** `src/shared/types.ts`, `src/shared/limits.ts` (WP0).
**Description:** the type and limit additions of §1.2 and §1.3, nothing else.
**Acceptance:** `npm run typecheck` green; no behaviour change; `test/shared/design-json.test.ts` still green.
**Docs:** none (no user-facing change). **Depends on:** none. **Blocks:** all.

### F1. Parsing and warnings · backend-developer (opus: untrusted input) · Effort M
**Files:** `src/shared/design-json.ts` (WP0), `test/shared/design-json.test.ts` (or a new `test/shared/flow-marks.test.ts`).
**Description:** §2: the helpers, `parseScreen` mark, `validateFlows`, warning `data`.
**Acceptance:** one test per row of the requirement spec's "Broken input" table (fallback, code, sentence,
`data`); case and spacing grouping; first step's spelling; `null` is no mark; a direction never counts as a step;
13 steps keep 12; paused keeps marks; a fixture without `flow` deep-equals today's normalised output; a bidi
character and a zero-width space are rejected (change one character, see the test go red).
**Docs:** none yet (F5 and U1 write them). **Depends on:** F0.

### F2. Row plan and layout · backend-developer · Effort M
**Files:** `src/shared/wall-rows.ts` (new), `src/guest/camera.ts`, `test/shared/wall-rows.test.ts` (new),
`test/guest/camera.test.ts`.
**Description:** §3.1 and §3.2.
**Acceptance:** `planWall` matches `planDirections` for direction-only lists (same rows, same viewports); flow
default = first shared viewport in design order; chosen size kept while shared, else default; paused flows produce
no row and fill `paused`; `wallRowPlans` order (flow at the first step, later steps skipped); `layoutWall` puts a
flow on one line with and without `directionColumns`; rows without flows lay out exactly as before.
**Depends on:** F1.

### F3. Screen ops · backend-developer (opus: filesystem writes) · Effort M
**Files:** `src/shared/screen-ops.ts`, `src/service/edits/ops-screens.ts`, `src/guest/fake-services.ts`,
`test/shared/screen-ops.test.ts`, `test/service/core/edits-screens.test.ts`.
**Description:** §4.1, §4.2.
**Acceptance:** duplicate of a step inserts the copy right after it with the `flow` key; a direction's or a
non-step's copy has no `flow`; at 12 steps the service refuses with `FLOW_CAP_MESSAGE` and writes nothing; reorder
of a flow is labelled "Moved the Checkout flow above Account" and ledgered the same; trash and keep unchanged and
Undo restores the flow (integration test through the pipeline); fake service mirrors duplicate.
**Depends on:** F1. **Parallel with:** F4, F5.

### F4. Check: flow findings and the wall picture · backend-developer (opus: writes under the designs root) · Effort L (split as F4a, F4b)
- **F4a findings.** **Files:** `src/shared/checks.ts`, `src/service/check/static.ts`, `test/shared/checks.test.ts`,
  `test/service/check/static.test.ts`. **Acceptance:** each flow warning becomes a `design-json-flow` finding
  whose sentence equals the design.json warning's; split and paused are notes; a forged `check.json` with a bad
  `flow`, a `flowName` carrying a bidi character, or a bad `wall` drops those params; other warnings still map to
  `design-json-field`. **Depends on:** F1.
- **F4b picture.** **Files:** `src/service/check/png-stitch.ts`, `src/service/check/wall-picture.ts` (new),
  `src/service/check/engine.ts`, `src/service/check/report-text.ts`, `src/cli/dc.ts`,
  `test/service/check/png-stitch.test.ts`, `test/service/check/wall-picture.test.ts` (new),
  `test/service/check/engine.test.ts`. **Acceptance:** §6 and §11's tests; `createCanvas` refuses before
  allocating; `drawScaled` averages (a 2×2 checker scaled to 1×1 is grey); the engine with the `render` test seam
  writes `wall.png`, names it in `check.json`, keeps it through `finish`, lists it first in text and JSON output
  with the sentence; `--static`, a page, no browser and an empty plan write none; `too-large`, a write failure and
  an expired budget each give one note and exit codes unchanged; a 40-screen maximal wall plans within bounds or
  answers `too-large`. **Depends on:** F2, F4a.

### F5. Agent guidance · backend-developer · Effort S
**Files:** `rules/DESIGN-RULES.md`, `src/shared/agent/rules-doc.ts`, `test/agent/skill-doc.test.ts`,
`test/agent/rules-doc.test.ts`, and the snapshots `test/agent/__snapshots__/rules.canvas-project-preset.md`,
`rules.check-command.md` and `skill.bundled.md` (regenerate them through the existing snapshot helper,
`test/agent/snapshot.ts`, and read the diff: only the three insertions of §7 may change).
**Description:** §7, word for word.
**Acceptance:** built skill ≤ 20,000 (existing tests) and contains `"flow": "Checkout"` and `wall.png`; RULES.md
contract row carries the flow sentence with the limits; no em dash.
**Docs:** `documentation/features/agent-instructions.md`. **Depends on:** F0. **Parallel with:** F1 to F4.

### U1. Wall UI · ui-ux-developer (opus: a new flow on the wall) · Effort L
**Files:** `src/ui/model/directions-model.ts`, `src/ui/model/flow-rows-model.ts` (new), `src/ui/model/screens-model.ts`,
`src/ui/model/design-warnings-model.ts`, `src/ui/wall/board-set.ts`, `src/ui/wall/wall.ts`, `src/ui/wall/wall-types.ts`,
`src/ui/wall/design-view.ts`, `src/ui/wall/feature-screens.ts`, `src/ui/styles.css`,
`test/ui/directions-model.test.ts`, `test/ui/flow-rows-model.test.ts` (new), `test/ui/screens-model.test.ts`,
`test/ui/design-warnings-model.test.ts`, `test/ui/visual/scenarios/flow-rows.mjs` (new, modelled on `directions.mjs`).
**Description:** §3.3 to §3.5, §4.3, §5.
**Acceptance:** the requirement spec's "Wall, page", "Wall, rail" and "Interactions" criteria as amended there;
`spaceDirectionRows` output unchanged for direction-only walls; `headRoomFor` unit tests; `chevronSpots` hides
under 16 px; menus per part with the cap reason; a comment at another size switches Show at for both row kinds;
visual scenario at page 1400 and rail 320/480, dark and light. Only host tokens.
**Docs:** `documentation/features/screens-and-directions.md`, `documentation/pages/full-screen-page.md` (its
"Directions (P2)" and "Screen controls (P2)" paragraphs), `documentation/pages/rail-panel.md` (its directions and
screen-controls paragraphs). **Depends on:** F2, F3 (messages,
fake service). **Parallel with:** F4, F5.

**Docs owned by backend:** `documentation/features/design-checks.md` (F4: the flow findings and the wall picture).

Sequence: F0 → F1 → { F2, F3, F5 } → { F4a after F1; F4b after F2 and F4a; U1 after F2 and F3 } → main agent runs
the full gates → qa-tester (strongest model for F3 and F4b) → browser-tester for U1.

## 15. Risks
| Risk | Severity | Mitigation |
|---|---|---|
| One long line on the rail makes Fit tiny for laptop flows | Medium | Chevrons and labels hide by room; numbers lead labels; header room scales (A7); the user zooms. Decided by the user (OQ2). |
| The wall picture blocks the service's event loop during a service-run check | Medium | Yield between boards, async deflate, ≤ 24 decodes of bounded size, 10 s budget. |
| Glyph labels lose non-ASCII titles | Low | Fallback to the screen id; per-artboard PNGs carry the detail. |
| Moving the row plan to shared breaks a UI importer | Low | Re-exports keep every import path; typecheck catches the rest. |
| The skill cap | Low | About 720 characters of 1,927 left; the cap test fails the build. |
| Paused steps can be reordered by hand | Low | See Open Questions. |

## 16. Open questions
1. **Moving a step while its flow is paused.** Paused steps are ordinary rows, so Move up/down and drag move one
   step and can change step order by hand (D5 says order is agent-only). Recommendation: accept it in v1 (it
   needs a paused flow and a deliberate move, and the agent sees it in the hand-edit list). The alternative is to
   turn Move and drag off for paused steps with the reason "This screen is a step of Checkout. Ask the agent to
   change the order." Designed to the recommendation; the alternative is a small change in `screenMenu` and
   `isFirstOfRow`.
