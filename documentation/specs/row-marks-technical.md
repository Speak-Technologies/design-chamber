# Technical design: row marks, the wall layout menu and layout guidance

Status: architect design, 2026-12-09, for `documentation/specs/row-marks.md` (the requirement spec). Branch
`feat/row-marks`. No production code here: shapes, signatures and pseudocode only. The model followed is
`documentation/specs/flow-rows-technical.md` and the shipped flow-row code; read that first, this design names only what
changes.

User's goal (widened mid-task): "so agents can set up flows, options side by side etc, and design the wall however they
want to lay it out". The row mark stays as specified; this design also costs L1 (included), checks the layout menu for
gaps (§12) and costs free x/y placement (not built, §12.2).

## 0. Decisions this design makes (the architect's calls)

| # | Decision | Why |
|---|---|---|
| T1 | In code the new group is a **row group** (`Screen.row`, `RowMark`, `RowGroupPlan`, `WallPlan.rowGroups`, wall row kind `'row'`). The user-facing word stays **row** (R11). | "Row" alone already means a wall row everywhere in the code (`WallRowPlan`, `rowScreenIdsOf`, `rowIdOf`). "Row group" keeps the two apart without a second user word. |
| T2 | The mark is a string read by the **same parser and key** as flows: `parseFlowName`, `flowKeyOf`, `FLOW_NAME_FORBIDDEN`, max `FLOW_NAME_MAX` (40). No rename of those functions. | R1 asks for the flow reading; one tested parser for both kinds of agent-written name. A rename is churn with no behaviour. |
| T3 | **Shared validation core, parallel wrappers.** The group checks that flows and rows share (fewer than 2, over the cap, no shared size, split, paused) move from `validateFlows` into one internal helper `settleMarkGroup`; `validateFlows` calls it (behaviour unchanged, `test/shared/flow-marks.test.ts` passes untouched) and a new `validateRows` calls it too. The per-kind parts stay per kind: problems, codes, sentences, the pre-filters (on-direction, on-flow), and the L1 value. | The shared part is risk-surface logic on untrusted input: one copy, one set of tests. The per-kind parts differ in words and rules, so a generic over them would be harder to read than two small wrappers. |
| T4 | Row warnings reach the check as **one new finding code `design-json-row`** with closed `params.row` (a `RowProblem`), `params.rowName` (through `parseFlowName`) and `screen`. Not a generalised `design-json-flow`. | An older reader would print a row problem with a flow sentence if the flow code were reused. A new code is dropped cleanly by older readers (`parseFindingData` refuses unknown codes). Same forged-report guarantees as A5. |
| T5 | `row-on-flow` names the screen only: `Screen "x" is a step of a flow, so its row mark is ignored. A screen can be in a flow or a row, not both.` | One name slot per sentence (the check carries one `rowName`); the screen id is what the agent needs to find the entry. Amends the requirement table. |
| T6 | A flow mark "counts" for R9 when it survives `validateFlows` (valid **or paused**). A paused flow's step with a row mark keeps the flow and gets `row-on-flow`. | A paused flow comes back on Keep; its steps must not change group meanwhile. Matches R9's "survives the flow rules". |
| T7 | **L1 ships.** Per-screen key `"rowColumns": <1..12>`; the **first kept member that carries the key** decides (requirement said "the first member's value"; this is more forgiving when the agent puts it on a later member and identical when it is on the first). A readable value is used; an unreadable one gives the `row-columns` note and one line. Later values are ignored silently. `null` is no value. Cost in §12.1. | S on top of rows, no new file, route or write; the grid code exists for direction rows. |
| T8 | Layout per line: page `rowColumns ?? every member`; rail `min(rowColumns ?? every member, 2)`. One expression in `layoutWall`: `min(entry.columns ?? Infinity, directionColumns-derived columns)`. | R13 and L1 in one rule; the rail already passes 2. |
| T9 | Move notices name a neighbouring group as a group: "Moved the Pricing row above the Home row", "Moved the Home row above the Checkout flow". | That is what the shipped flow notices do (`ops-screens.ts:166-170`); one rule for both kinds. Amends the requirement's example wording. |
| T10 | The design-warnings band hides `row-paused` (R15); split, paused and columns are **info** in the check; every other row problem is a warning. | Same as A12 and the flow severities. |
| T11 | Header room scales with the wall's width when the wall has **a flow or a row group** (`headRoomFor` input `hasFlows` renamed `hasLongRows`). | A 12-member laptop row on the page is as wide as a 12-step flow (A7). Without either, the layout is byte-for-byte today's. |
| T12 | Duplicate keeps `row` (and `rowColumns`) only when the source is a member of a valid row group, decided from the service's own parse (`keepRow`), like `keepFlow`. Otherwise the copy loses both keys. | R7; a copy of a one-screen "row" or of a flow step with an ignored row mark must not create or join a group by accident. |
| T13 | Guidance: replace the two §5 bullets and the DirectionPick sentence instead of appending; the check sentence names rows and asks for a one-line layout statement. Net SKILL.md growth measured **+127 characters** (18,709 → about 18,836). | The requirement's budget is net ≤ 975, target 600; measured, not estimated (§10.6). |
| T14 | Options in another design system (Q1, lead's working answer yes): one canvas; the own-look option keeps its look in `assets/<id>.css`, linked after tokens.css. **No code change**: the token checks read only a screen's own `<style>` and `style=""` (`inlineCssOf`, `src/service/check/static.ts:63-68`), so a linked stylesheet is never flagged. One guidance sentence (§10.1). | Verified in code (§11). |

**Requirement spec amendments** (made in `documentation/specs/row-marks.md` with this design): the `row-on-flow` sentence
(T5), the L1 key name and rule (T7), the move notice example (T9), R15's mechanism (T4), the measured skill size (§10.6),
the resolved Open Questions, and the handoff.

## 1. Data changes

### 1.1 design.json (agent-owned, per screen)
```jsonc
"screens": [
  { "id": "home-a",  "title": "Home A · Bold",      "file": "screens/home-a.html",  "row": "Home", "rowColumns": 3 },
  { "id": "home-b",  "title": "Home B · Editorial", "file": "screens/home-b.html",  "row": "Home" },
  { "id": "cart",    "title": "Cart",               "file": "screens/cart.html",    "flow": "Checkout" },
  { "id": "payment", "title": "Payment",            "file": "screens/payment.html", "flow": "Checkout" }
]
```
- `row`: string or `null`. `rowColumns`: whole number 1..12 or `null`, read only on members of a valid row group.
- No new top-level key; `KNOWN_FIELDS`, `CANONICAL_ORDER`, `AGENT_OWNED_FIELDS` unchanged. Both keys live inside
  agent-owned `screens`, so every screen-list write carries them verbatim (`src/shared/screen-ops.ts:1-14`).
- Backward-readable: a file without `row` normalises exactly as today (test: deep-equal against a fixture). An older
  Design Chamber ignores both keys and stacks the screens; nothing is lost.
- Snapshots in `.versions/`, export, thumbnails: unchanged (they carry design.json bytes).

### 1.2 Normalised types (**WP0 file `src/shared/types.ts`**, flagged)
```ts
// Screen gains (after `flow?`):
  /** Set only on a member of a valid row group (2..ROW_SCREENS_MAX members, a shared viewport, not a direction, not a flow step). */
  row?: RowMark;

/** A member's row group: `key` groups members (flowKeyOf), `name` is the first member's spelling, `columns` the L1 value when readable. */
export type RowMark = { key: string; name: string; columns?: number };

/** Why a row mark did not make (or paused) a row group; closed, the check's sentence is chosen from it. */
export type RowProblem = 'invalid' | 'single-screen' | 'too-long' | 'on-direction' | 'on-flow' | 'split' | 'no-shared-size' | 'paused' | 'columns';

// CheckCode gains: | 'design-json-row'
// CheckParams gains:
  /** `design-json-row` only: which row problem (closed). */
  row?: RowProblem;
  /** `design-json-row` only: the row's name, cleaned, ≤ FLOW_NAME_MAX. */
  rowName?: string;
```
`DesignWarning.data` (`{ screen?, name?, count? }`) is reused as is. Verified: `CheckParams` has no `row` key today.

### 1.3 Limits (**WP0 file `src/shared/limits.ts`**, flagged)
`ROW_SCREENS_MIN = 2` · `ROW_SCREENS_MAX = 12` · `ROW_COLUMNS_MAX = 12` (each with a comment pointing here; equal to the
flow numbers by decision R5, separate so one can change without the other). The name length is `FLOW_NAME_MAX` (T2).

### 1.4 View state (host.storage `view:<slug>`, UI)
`Prefs` (`src/ui/wall/design-view.ts:80`) gains `rowViewport: Record<string, string>` (row key → viewport id), read with
`readDirectionViewports`, read back through `savedChoice` (own keys only, line 102), saved beside `flowViewport` (line 155).
Separate from `flowViewport`, so a "Checkout" row and a "Checkout" flow never share a choice (R14).

### 1.5 check.json
New code `design-json-row` (§8). No new file; `wall.png` as today.

## 2. Parsing and validation (`src/shared/design-json.ts`, **WP0 file**, flagged)

### 2.1 New exports (pure)
- `rowMarkGroups(screens: readonly Screen[]): { key: string; name: string; members: Screen[] }[]`: by `row.key`, groups in
  order of first appearance, members in list order (the twin of `flowGroups`, line 306).
- `ROW_WARNING_CODES: Readonly<Record<RowProblem, string>>`: `invalid → 'invalid-row'`, `single-screen →
  'row-single-screen'`, `too-long → 'row-too-long'`, `on-direction → 'row-on-direction'`, `on-flow → 'row-on-flow'`,
  `split → 'row-split'`, `no-shared-size → 'row-no-shared-size'`, `paused → 'row-paused'`, `columns → 'row-columns'`;
  and `rowProblemOf(code: string): RowProblem | null` (as `flowProblemOf`, line 335).
- `rowProblemSentence(problem: RowProblem, facts: WarningData): string`, same quoting rules as `flowProblemSentence`
  (`"` in the name becomes `'`, a missing fact reads `?`). Exact sentences (`12` from `ROW_SCREENS_MAX`, `1 to 12` from
  `ROW_COLUMNS_MAX`):

| Problem | Sentence |
|---|---|
| invalid | `Screen "<screen>" has a row mark Design Chamber can't read, so it shows as a normal screen.` |
| single-screen | `Row "<name>" has only one screen, so it shows as a normal screen. Add the other screens or remove the mark.` |
| too-long | `Row "<name>" has <count> screens. Design Chamber shows the first 12 as the row and the rest as normal screens.` |
| on-direction | `Screen "<screen>" is a direction, so its row mark is ignored. Its directions already sit in one row with the original.` |
| on-flow | `Screen "<screen>" is a step of a flow, so its row mark is ignored. A screen can be in a flow or a row, not both.` |
| split | `The screens of row "<name>" are not next to each other in screens. The wall draws them together where the first one is.` |
| no-shared-size | `The screens of row "<name>" have no device size in common, so they show as normal screens.` |
| paused | `Row "<name>" shows as separate rows while screen "<screen>" has directions. It comes back when the user keeps one.` |
| columns | `Row "<name>" asks for a number of screens per line Design Chamber can't use (a whole number from 1 to 12), so it shows on one line.` |

### 2.2 Per screen (`parseScreen`, right after the flow block, `design-json.ts:260-268`)
```
if has(value, 'row') and value.row !== null:
  name = parseFlowName(value.row)
  if name is null: warn(ROW_WARNING_CODES.invalid, `${field}.row`, rowProblemSentence('invalid', {screen: id}), {screen: id})
  else screen.row = { key: flowKeyOf(name), name }
```
`rowColumns` is not read here (it matters only for a kept member, §2.4, which reads the raw entry).

### 2.3 The shared core (internal, extracted from `validateFlows` lines 396-430)
```
settleMarkGroup(input: {
  members: Screen[]            // one group, list order
  max: number                  // FLOW_STEPS_MAX or ROW_SCREENS_MAX
  screens: readonly Screen[]   // the cut list
  viewports: readonly Viewport[]
  position: Map<id, index>; directionRoots: Set<id>
  drop: (screen) => void       // delete this kind's mark
  warn: (problem: 'single' | 'too-long' | 'no-shared-size' | 'split' | 'paused', at: Screen, facts: WarningData) => void
}): Screen[] | null            // the kept members, or null when the group is dropped
  a members.length < 2           → warn single {screen: first, name}; drop all; null
  b members.length > max         → warn too-long {screen: first, name, count}; drop members[max..]; keep first max
  c sharedViewports(kept) empty  → warn no-shared-size {screen: first, name}; drop all kept; null
  d split: between the first and last kept positions, a screen that is neither kept nor carries a direction mark → warn split
  e paused: the first kept member in directionRoots → warn paused {screen: it, name}
  return kept
```
`validateFlows` keeps its step 1 (on-direction) and, per `flowGroups` group, calls `settleMarkGroup` with `max =
FLOW_STEPS_MAX`, `drop = delete flow`, `warn` mapping `single → 'single-step'`; on a kept list it sets each step's
`flow = { key, name }` (today's step 2d). Order of warnings is today's, so `flow-marks.test.ts` passes unchanged.

### 2.4 List-wide rows (`validateRows(rawById, screens, viewports, warnings)`)
Called in `parseScreens` right after `validateFlows` (`design-json.ts:567`), so it sees the cut list, valid direction
marks and surviving flow marks. Field of a group warning: `screens[<raw index>].row`; of the columns note
`screens[<raw index>].rowColumns`.
```
1 for s with s.row and s.direction:  warn on-direction {screen: s.id, name: s.row.name}; delete s.row
2 for s with s.row and s.flow:       warn on-flow {screen: s.id, name: s.row.name};      delete s.row   (T6)
3 for g in rowMarkGroups(screens):
    kept = settleMarkGroup({ members: g.members, max: ROW_SCREENS_MAX, drop: delete row, warn: map single → 'single-screen', ... })
    if kept is null: continue
    carrier = first s in kept whose raw entry has 'rowColumns' and rowColumns !== null
    columns = carrier and isIntIn(raw.rowColumns, 1, ROW_COLUMNS_MAX) ? raw.rowColumns : undefined
    if carrier and columns is undefined: warn columns {screen: carrier.id, name: g.name}
    for s in kept: s.row = { key: g.key, name: g.name, ...(columns ? { columns } : {}) }
```
Linear in the screen count. A paused row keeps its marks (it comes back on Keep). A direction never counts as a member
(step 1 first). The `on-flow` filter runs on the validated flow marks, so a degraded flow mark leaves the row mark working
(R9).

## 3. Rows on the wall

### 3.1 Shared row plan (`src/shared/wall-rows.ts`, backend lane)
```ts
export type RowGroupPlan = {
  key: string; name: string;
  /** Members in list order, ROW_SCREENS_MIN..ROW_SCREENS_MAX. */
  members: Screen[];
  /** The chosen size while still shared, else options[0]. */
  viewport: Viewport;
  /** sharedViewports(members, design viewports): what Show at offers (never empty). */
  options: Viewport[];
  /** L1: members per line on the page; absent = one line. */
  columns?: number;
};
export type RowGroupsPlan = {
  rows: Map<string, RowGroupPlan>;            // by the first member's id (the wall row's id)
  memberOf: Map<string, string>;              // every member id (first included) → the row's id
  paused: Map<string, { name: string }>;      // a member that has directions → its paused row's name
};
export type WallPlan = { directions: DirectionPlan; flows: FlowPlan; rowGroups: RowGroupsPlan };
export type ViewChoices = { direction: ...; flow: ...; row: (key: string) => string | undefined };
// NO_CHOICES gains row: () => undefined.
export type WallRowPlan = ... | { kind: 'row'; row: RowGroupPlan };
```
- `planWall`: after flows, `rowMarkGroups(screens)`: a group with any member in `directions.rows` is paused (no row, each
  such member into `paused`); otherwise one plan with `options = sharedViewports(members, viewports)`, `viewport =
  pickViewport(options, chosen.row(key))`, `columns = members[0].row.columns`. Groups under `ROW_SCREENS_MIN` or with
  empty options are skipped (unreachable after the parser; defensive, as for flows).
- `wallRowPlans`, per screen in list order: skip a direction member; a flow's first step → flow; skip a later step; **a
  row group's first member → `{ kind: 'row' }`; skip a later member**; else direction row or plain screen. A paused row's
  members fall through to ordinary rows (a member with directions becomes its direction row).
- `rowScreenIdsOf`: a row group's id answers its members in order.

### 3.2 Layout (`src/guest/camera.ts`, backend lane)
- New `WallRowGroupRow = { rowGroup: { members: readonly WallScreen[]; columns?: number }; viewport: Viewport }`, added to
  the `WallRow` union. A member's own viewport subset is ignored (shown at the row's size, like directions and flows).
- `layoutWall`: extract the direction branch's cell placement (lines 245-266) into a local `placeGrid(cells, viewport,
  perLine)` with no behaviour change; direction rows call it with `perLine = columns` (today's); a row group calls it with
  `perLine = min(entry.rowGroup.columns ?? Infinity, columns)` (T8). Flow rows unchanged (one line). One row index each.
- Doc comments of `LayoutOptions.directionColumns` and `WallArtboard.line` name row groups too. No rename.

### 3.3 UI row model (UI lane)
- `src/ui/model/directions-model.ts`: `wallRows` maps `kind: 'row'` to `{ rowGroup: { members, columns }, viewport }`;
  `directionsOnly` adds an empty `rowGroups`; `rowIdOf` answers the first member for `'row'`.
- `spaceGroupRows`: a cell is grouped when its screen is also in `rowGroups.memberOf`; its row id resolves through
  `rowGroups.memberOf`; heads are made for `rowGroups.rows`; the early return checks `rowGroups.rows.size` too; the
  paused room applies when `directions.rows.has(rowId) && (flows.paused.has(rowId) || rowGroups.paused.has(rowId))`.
  Multi-line row groups (rail, L1) reuse the line room exactly like the rail's direction grid. With no row group the
  output equals today's (existing tests pin it).
- `headRoomFor({ wallWidth, hasLongRows })` (T11; one rule for the page, the rail and the service, flow rows technical §3.3).
- `src/ui/model/row-marks-model.ts` (**new**, pure, tested):
  `rowGroupTitle(name, count)` → `"Home · 3 screens"` (`"1 screen"` for one, unreachable but correct);
  `rowMemberLabel(index, count, rowName, screen)` → `{ name: screen.title, detail: '', full: "Home B · Editorial, screen 2 of 3 in row Home" }`;
  `rowMenuLabel(name)` → `"Actions for the Home row"`; `memberMenuLabel(label)` → `` `Actions for ${label.full}` ``;
  `rowPausedLine(name)` → `"Part of the Home row, shown as rows until you keep a direction."`;
  `rowCapReason(screens, screenId)` → `ROW_CAP_MESSAGE` when the screen's row group (by marks, paused included) already
  has `ROW_SCREENS_MAX` members, else null (twin of `flowCapReason`).
- `src/ui/model/flow-rows-model.ts`: `ShowAtSwitch` gains `{ kind: 'row'; key; viewport }`; `showAtForComment` checks
  `rowGroups` after flows.
- `src/ui/model/design-warnings-model.ts`: `NOT_IN_BAND` adds `ROW_WARNING_CODES.paused`.
- `src/ui/model/screens-model.ts`: `FIRST_ROW_REASON = 'This row is already at the top.'`, `LAST_ROW_REASON = 'This row is
  already at the bottom.'`; `screenMenu` input `part` gains `'row'` (header: Move up, Move down with the row reasons) and
  `'member'` (as `'step'`); input `flowCap` renamed `groupCap` (the flow or row cap sentence, whichever applies).

### 3.4 Drawing (`src/ui/wall/board-set.ts`, UI lane)
- `emptyPlan` adds `rowGroups`; `planWall(..., { direction, flow, row: (key) => options.rowViewport?.(key) })`.
- `rowGroupOf(board)` → `{ row: RowGroupPlan; index } | null` (twin of `flowOf`, line 181). `isFirstOfRow`: a member is
  first only when `memberOf.get(id) === id`. `rows()` and `rowBox()` skip later members and include the header.
- Labels: a member's label is `rowMemberLabel` until Play navigates the frame elsewhere (same `navigated` rule). Visible
  text is the title only: when `detail` is empty, `paintLabel` draws neither the separator nor the dims span. The
  `dc-sr-only` span carries `full`; the visible spans are `aria-hidden`, `title` = `full` (the flow pattern, lines 363-374).
  `data-row-member="true"` on the label (cleared like `data-flow`). Every member's label carries ⋯ in Edit mode on a
  canvas (part `'member'`); only the first member's label is draggable, page only. No Keep, no number, no chevron.
- Header: `GroupHead.kind` gains `'row'`; `paintRowHead`: title `rowGroupTitle`, Show at with `row.options` (hidden under
  2), its change calls `options.onRowViewport(key, id)`, then `rebuild()` and `camera.fit()`; ⋯ reports `{ screenId:
  firstMemberId, anchor, part: 'row' }`, named `rowMenuLabel`. `syncHeads` keeps and drops heads for `rowGroups.rows` too;
  `rowViewportOf` looks there too. A paused member's direction header shows `rowPausedLine(name)` when
  `rowGroups.paused` has it (else the flow line, else nothing).
- `flowRowOf` becomes `groupRowOf(rowId): { kind: 'flow' | 'row'; name: string; count: number } | null`.
- `showComment`: a `'row'` switch calls `options.onRowViewport`.
- Label room: a member board's crowding check uses its header room on line 0 and the line room on later lines, as a
  direction board (lines 256-263) already does.

Theme tokens: header and title reuse `.dc-direction-*` (`--oc-fg`, `--oc-muted`, `--dc-s1..s3`); the paused line reuses
`.dc-row-paused`. New rules only for `.dc-label[data-row-member='true'] .dc-label-name` (takes the room, ellipsis, `color:
var(--oc-fg)`). No raw colour, no size outside the `--dc-s*` scale.

### 3.5 Wiring (UI lane)
- `src/ui/wall/wall-types.ts`: `WallOptions.rowViewport?: (key) => string | undefined`, `onRowViewport?: (key,
  viewportId) => void`; `ScreenMenuPress.part?: 'flow' | 'step' | 'row' | 'member'`.
- `src/ui/wall/design-view.ts`: `Prefs.rowViewport`, read, passed and saved like `flowViewport` (§1.4).
- `src/ui/wall/feature-screens.ts`: `moveFailTitle` names a row group "Couldn’t move the Home row"; `shift` takes the
  grouped path when `rowGroups.rows.size > 0` too; the "+ Screen" ask's `after` is a row group's last member when the last
  wall row is one; the menu passes `groupCap: flowCapReason(...) ?? rowCapReason(...)`.
- `src/ui/wall/reorder-controller.ts` (lines 98-102): the chip from `groupRowOf`: `<strong>Home row</strong><span>3
  screens</span>` or the flow's text as today.
- `src/ui/wall/wall.ts`: no change (`focusComment` already calls `showComment`).

## 4. Screen operations

### 4.1 Pure planning (`src/shared/screen-ops.ts`, backend lane)
- `ROW_CAP_MESSAGE = 'A row holds up to 12 screens.'` (from `ROW_SCREENS_MAX`).
- `duplicateRaw(raw, id, copyId, title, options: { keepFlow?: boolean; keepRow?: boolean } = {})`: as today, and
  `row` and `rowColumns` are deleted from the copy unless `keepRow` (T12).
- `rowGroupRows(screens)`: the row groups the wall draws (every group but a paused one), twin of `flowRowGroups`.
- `collapseFlowSteps` is reused for rows by passing `rowGroupRows(...).map((group) => ({ steps: group.members }))`
  beside the flows (no new collapse function).

### 4.2 Service op (`src/service/edits/ops-screens.ts`, backend lane)
- `planDuplicate`: `source = list.screens.find(id)`; `keepRow = source.row !== undefined`; when `keepRow` and the
  group (by `rowMarkGroups(list.screens)`, paused included) already has `ROW_SCREENS_MAX` members →
  `ApiError('invalid', ROW_CAP_MESSAGE)`, checked after the 40-screen cap. The screens step re-applies `duplicateRaw(...,
  { keepFlow, keepRow })` under the stamp. A screen is never both (parser), so at most one cap applies.
- `planReorder`: `groups = [...flowRowGroups(list.screens), ...rowGroupRows(list.screens).map(asSteps)]` into
  `collapseFlowSteps` for both lists; the name map gains row groups: `the <name> row` (T9). Label "Moved the Home row
  above the Checkout flow", ledger `moved: 'the Home row'`, rendered by `hand-edits.ts` as today. The service still
  accepts any permutation (agent-owned order).
- `planTrash`, `planKeep`: no change. Keep moves the kept file into the original's file and removes the direction
  entries, so the original's `row` key stays and the row returns. Undo restores the list (one slot per op).
- `src/guest/fake-services.ts` (lines 543-600): mirror `keepRow`, the row cap and the row names in the reorder label.

### 4.3 UI side (UI lane)
- Move up / Move down / drag: `moveRowToGap` unchanged; the first member leads, the rest follow in order, so the result is
  contiguous and `row-split` clears.
- Trash down to one member: a normal row, `row-single-screen` in the band; Undo restores. Accepted (as flows).
- Paused row members are ordinary rows with the whole menu (same accepted behaviour as flows, flow-rows OQ1).

## 5. Pins, Play, ghost, versions, export, thumbnails, check cap

| Area | Change |
|---|---|
| Pins | None for drawing (boards are ordinary frames). `showComment` switches a row group's Show at (§3.4). |
| Add a pin | None. |
| Play | None; a navigated member board shows the target's plain label and the reset button (existing). |
| + Screen ghost | Placement unchanged (`layoutWall` counts the row group's lines); the ask names the last member (§3.5). |
| Versions | Layout from the current design.json, frames from the version, menus off (A9). Restore brings back its marks. |
| Export, thumbnails | None. |
| 24-artboard cap | None; members not rendered are "NOT CHECKED" in wall.png. |
| Hidden viewports | A row group ignores the toggles (its own viewport), like flows. |
| Undo | One slot per op, as today. |

## 6. Failure & recovery

| Point | How it fails | What the user or agent sees | Way back |
|---|---|---|---|
| A broken row mark or `rowColumns` | Parser drops or ignores it | Normal rows (or one line); the band sentence; a `design-json-row` finding with the sentence | Agent fixes the mark; the watcher refreshes |
| design.json rewritten mid-drag or mid-duplicate | Stamp differs | "The screen list changed while you were working. Nothing was changed." and a refresh | Try again |
| Duplicate at 12 members | Menu off with the reason; the service refuses the same way | "A row holds up to 12 screens." | Trash a member or ask the agent |
| Duplicate at 40 screens | Existing cap, checked first | Existing sentence | Existing |
| Show at size removed | `pickViewport` falls back | Row at the first shared size | None needed |
| Comment at a size the row cannot show | `showAtForComment` null | The comment stays in the drawer, nothing focuses (today's behaviour) | Ask the agent |
| Wall picture too large, slow, unwritable | Existing `wall-picture-failed` note | Existing sentence | Existing |
| Invalid design.json while the watcher fires | Existing error | No rows; screen ops refuse | Agent fixes it |

## 7. The check's wall picture (`src/service/check/wall-picture.ts`, backend lane)
`computeRows` gains a `'row'` branch:
- `perLine = min(row.columns ?? count, count)`; `lines = ceil(count / perLine)`; cell `i` at `col = i % perLine`, `line =
  floor(i / perLine)`.
- Header band: prefix `''`, name `row.name`, suffix `` ` · ${count} SCREENS · ${viewport.label}` ``, fallback the first
  member's id (KI-44 rule).
- Each line: a label band (prefix `''`, name `member.title`, suffix `''`, fallback `member.id`) over the board; `x =
  MARGIN + col × (cellWidth + COL_GAP)`; line top `y + BAND + line × (BAND + cellHeight + LINE_GAP)` with `LINE_GAP = 16`.
  No chevron, no number, no letter.
- Content width `perLine × cellWidth + (perLine − 1) × COL_GAP`; the row advances `y` by `BAND + lines × (BAND +
  cellHeight) + (lines − 1) × LINE_GAP + ROW_GAP`.
- Bounds: unchanged; the plan's scale search proves the picture fits `WALL_PICTURE_SIDE_MAX` and `PIXELS_MAX` before any
  allocation. A 12-member row on one line is narrower than a 12-step flow (16 px gaps instead of 28); a grid is smaller.
- `engine.ts`: no change (it plans rows through `wallRowPlans` and `planWall(..., NO_CHOICES)`, line 297).
- `report-text.ts:179`: the sentence becomes `The whole canvas as the user sees it. Check that options sit side by side in
  rows and flows read left to right.`

## 8. Check findings (`src/shared/checks.ts`, `src/service/check/static.ts`, backend lane)
- `static.ts` (lines 327-348): after the flow branch, `rowProblemOf(warning.code)` → push `{ code: 'design-json-row',
  file: 'design.json', screen: data.screen ?? null, viewport: null, params: { row: problem, ...(name ? { rowName: name }
  : {}), ...(count ? { count } : {}) } }`; everything else stays `design-json-field`. `capPerCode` applies.
- `checks.ts`: `RULES['design-json-row']` = warning, sentence `rowProblemSentence(params.row, { screen, name: rowName,
  count })`, or `design.json: a row mark was ignored.` without a valid `row`. `severityOf`: `split`, `paused`, `columns` →
  info. `parseParams`: `row` through `oneOf` with the closed `ROW_PROBLEMS` list, `rowName` through `parseFlowName`.
- The service's static run feeds the Checks badge and "Ask the agent to fix" (notes left out of the prompt, as today).

## 9. Security & threat model
- **Surfaces and roles.** No new service route, no change to bearer auth, the guest bridge, the iframe sandbox
  (`allow-scripts` without `allow-same-origin`, unchanged), the CSP or the srcdoc/blob feed. Guest iframes (untrusted
  design HTML) learn nothing new: row names, `rowColumns`, Show at choices and the picture path never cross `postMessage`.
  The OpenChamber user gains UI only; the chat agent is the only writer of marks; screen ops still write only through the
  stamped pipeline.
- **Untrusted input: `row`.** Validated once at the parser by `parseFlowName` (type, length after trim and collapse, no
  control, bidi, zero-width, invisible or default-ignorable character, `FLOW_NAME_FORBIDDEN`); never fatal. Shown in host
  chrome only as text (`h()` text nodes, `title`, `aria-label`). In sentences quoted with `"` replaced by `'`; from a
  stored `check.json` re-validated by `parseParams` through the same parser, so a forged report cannot add lines, reverse
  text or pick a sentence. In the wall picture drawn as 5×7 glyphs with the id fallback.
- **Untrusted input: `rowColumns`.** Accepted only as an integer 1..`ROW_COLUMNS_MAX` (`isIntIn`); it only divides a
  member list already capped at 12, so it can never size a buffer or a loop beyond the member count. `perLine` is clamped
  again by the member count in the picture.
- **View state.** Row keys index a host.storage object; reads use `Object.hasOwn` (`savedChoice`); values checked as
  strings; an unknown id falls back. Worst case a wrong default size.
- **Service ops.** `keepRow` and the row cap are decided from the service's own fresh parse, never from the request; the
  UI's state is advice. No new op, no new request field.
- **Resource abuse.** Grouping is linear in ≤ 40 screens. Picture bounds unchanged and enforced before allocation.
- **Paths.** No new path. `wall.png` and its sources as today (`resolveInside`, `resolvePlainTarget`).
- **Secrets.** None involved; the token never reaches a bundle, log, file or guest (unchanged).

## 10. Agent guidance (exact text)

Measured: the built `dist/skills/design-chamber/SKILL.md` is **18,709 characters** (`skill.length`, what the build
checks; the requirement's 18,725 is the byte size). The skill carries DESIGN-RULES (without §4) and `checkSection`; the
contract row is RULES.md only.

### 10.1 `rules/DESIGN-RULES.md` §5, replace the "Variants/options" bullet (line 91) with:
> - Options for the user to compare go on one canvas, side by side, never in separate design folders unless the user asks for separate designs. Each option is a complete sibling screen (`home-a`, `home-b`). An option in another look keeps that look in its own stylesheet, `assets/<id>.css`, linked after tokens.css.

(The last sentence depends on Q1; if the user answers no, drop it, minus 109 characters.)

### 10.2 Replace the "Wall layout" bullet (line 92) with:
> - Wall layout: choose it before you write design.json. Each screen is its own row, top to bottom in `screens` order, at every viewport. To set screens side by side, list them next to each other with the same mark: options to compare, states or related screens get `"row": "Home"` (one row, titles only); the steps of a click-through journey get `"flow": "Checkout"` (one numbered row in step order). A row or flow has 2 to 12 screens that share a viewport and a name up to 40 characters, and shows at one size; a screen is in one row or one flow, never both. A long row can wrap into lines: `"rowColumns": 3` on its first screen. Directions (the design.json contract shows the mark) are only for versions of a screen that already exists when the user will keep one; while a member of a row or flow has directions, it shows as separate rows until the user keeps one. Example: `home-a`, `home-b`, `home-c` in `"row": "Home"`, then `pricing-a`, `pricing-b` in `"row": "Pricing"`, then the `"flow": "Checkout"` steps, then `account` alone.

### 10.3 Skill workflow (`src/shared/agent/skill-doc.ts:88`), the whole line becomes:
> - When a design is ready, show it with a DesignCard block. Options go on one canvas (see Wall layout), so the user compares them on the wall. DirectionPick only chooses between separate design folders: use it when the user asked for separate designs. Write each in a fenced openui-lang code block whose first line is root = Stack([...]): root = Stack([DesignCard("<slug>")]) or root = Stack([DirectionPick("Which direction?", "Bold|Calm", "pricing-a|pricing-b")]).

### 10.4 `checkSection` (`src/shared/agent/rules-doc.ts:432`), replace from "On a canvas it also saves wall.png" up to "and check again." with:
> On a canvas it also saves wall.png, the whole wall as the user sees it: check that it shows the layout you chose (options side by side in rows, each flow numbered left to right, single screens where you meant them). If not, fix the marks or the order of `screens` and check again. Say in your reply, in one line, how the wall is laid out.

### 10.5 Contract row `screens` (`rules-doc.ts:382`, RULES.md only), after "The wall draws them as one numbered row." insert (template values from limits):
> Screens to see side by side without numbers (options, states, related screens) carry `"row": "Home"` with the same name rules, ${ROW_SCREENS_MIN} to ${ROW_SCREENS_MAX} screens next to each other that share a viewport, never on a direction and never with `flow`; the wall draws them as one row at one size, titles only. `"rowColumns": 3` (1 to ${ROW_COLUMNS_MAX}) on the row's first screen wraps it into lines of that many on the full-screen page.

(398 characters, under the requirement's 1,000.)

### 10.6 Budget (measured with the texts above against the built skill)
| Piece | Old | New | Change |
|---|---|---|---|
| Options bullet | 345 | 313 | −32 |
| Wall layout bullet | 951 | 1,035 | +84 |
| DirectionPick line | 482 | 464 | −18 |
| wall.png sentence | 245 | 338 | +93 |
| **SKILL.md** | **18,709** | **about 18,836** | **+127** (cap 19,700, target net ≤ 600) |

No em dash in any of them (checked). The builder re-measures after the build and states the number.

### 10.7 Tests
`test/agent/skill-doc.test.ts`: replace the two DirectionPick assertions (lines 90-91) with the new sentence
("DirectionPick only chooses between separate design folders"); add: the built skill contains `"row": "Home"`,
`"rowColumns"`, `Options go on one canvas` and is ≤ **19,700** characters (the requirement's headroom rule); the 20,000 cap
tests stay. `test/agent/rules-doc.test.ts`: the contract row carries `"row": "Home"` with the limits. Regenerate the
snapshots `test/agent/__snapshots__/skill.bundled.md`, `rules.canvas-project-preset.md`, `rules.check-command.md`
through `test/agent/snapshot.ts` and read the diff: only §10.1 to §10.5 may change.

## 11. Options in different design systems (Q1, verified)
- `tokenFindings` (`static.ts:80-100`) compares only the CSS a document carries itself: `<style>` blocks and `style=""`
  values (`inlineCssOf`, lines 63-68). Linked stylesheets are never read for token findings.
- So an own-look option whose look is in `assets/home-c.css` (linked after `../tokens.css`) gets **no** `token-redefined`
  and **no** `token-hardcoded` finding, even when the design links a system. The same look written inline would get
  `token-redefined` (warning, naming the system, when it redefines the system's token names) and `token-hardcoded` (info,
  at 3 or more colour literals, `CHECK_TOKEN_LITERALS_MIN`).
- No other check asks a screen to link tokens.css or the system (verified in `checks.ts`), and the system-copy drift
  check reads `system/` only.
- Handled by guidance only (§10.1 last sentence). No code. Not building: a per-screen "own look" flag to silence token
  findings (the stylesheet rule already avoids them and keeps the screen honest about its look).

## 12. Layout menu: sufficiency, L1 and free placement

### 12.1 L1 cost (included)
| Piece | Cost |
|---|---|
| Parse | §2.4 step 3, about 8 lines, one problem, one sentence, one limit |
| Plan | one optional field copied from the first member |
| Layout | one `min(...)` expression and the extracted `placeGrid` (no new geometry: the rail's direction grid) |
| Spacing, drag, rows(), labels | none: line room, `cell.line` and the multi-line drag boxes already exist for the rail grid |
| Picture | the grid math in §7, about 10 lines |
| Guidance | one sentence (in the +127 above) |
| Tests | about 6 cases |
Safe: an integer 1..12 over a list capped at 12; pins, drag, versions, undo and stale-list refusal are untouched. Total
under S on top of rows, so it ships.

### 12.2 Sufficiency
| Wall | Tools | Verdict |
|---|---|---|
| Options of one screen in a row, the next screen's options in a row below | two row groups in order | covered |
| A journey | one flow | covered |
| A mix (option rows, a journey, a single screen) | rows, a flow, a plain screen in `screens` order | covered |
| Six tabs or states at laptop size | one row group, `rowColumns: 3` | covered (L1) |
| Option A's journey against option B's | two flows stacked; both start at x = 0 at one size, so steps line up in columns | covered |
| Phone and laptop of each option side by side | plain screens (each shows every viewport), one per option | covered without a header; a row group shows one size by design (R3) |
| A heading over several rows, groups beside groups, arrows between any boards | none | out of scope |

Remaining cheap safe gap: **none needed** for the walls in the requirement and the user's real designs. The two real
limits (one size per grouped row; no heading across rows) are deliberate, already in Out of Scope.

### 12.3 Free x/y placement (not built; for the lead to raise as a decision later)
Cost: per-screen coordinates in design.json, a second layout mode in `layoutWall` with overlap rules, and the rail's Fit
and 2-per-line grid could not honour the positions (a second, scaled layout to explain). Drag today rewrites the list
order (`reorderRaw`, `describeMove`, stamped undo); free drag needs a new stamped edit op that writes coordinates, a new
ledger kind and hand-edit sentence, and the fake service twin. List order would stop being the reading order, so Move up
and Move down, the screen-reader order, the "+ Screen" ghost and the header room (`spaceGroupRows` assumes stacked rows)
all need new rules. Pins are unaffected (board-relative) and versions would show current positions with old files, as
marks do. The wall picture could reuse its bounding-box scale search, but agents write positions blind until they open
it, and the check would need an overlap finding. Estimate L: three work packages, a new edit op, a new layout mode and
guidance. A cheaper middle step, if users ask for groups beside groups, is a mark that places one group to the right of
another (M).

## 13. Data flow
Agent writes `"row"` (and `"rowColumns"`) → service watcher → `normalizeDesign` (`validateRows` after `validateFlows`)
warns → `GET /designs/:slug` → UI `planWall` → `layoutWall` + `spaceGroupRows` → board-set draws headers and titled
boards → user moves, duplicates or trashes through stamped edit ops → design.json `screens` rewritten → refresh. Agent
runs `dc check` → `design-json-row` findings + render → `planWallPicture` draws row groups → `wall.png` → agent fixes
marks and states the layout in one line.

## 14. Edge cases (the walk)
- **Concurrency.** design.json rewritten during a drag or duplicate: stamp refusal and refresh (existing). Two checks:
  separate run folders (existing). The watcher fires on a half-written file: invalid JSON shows the existing error, no
  rows; screen ops refuse (`designJson === 'invalid'`).
- **Partial failure.** A duplicate whose list step fails after the file copy is rolled back by the pipeline (existing).
- **Retries.** Every op is stamped; a double submit changes once.
- **Empty / loading / error.** No screens: existing empty state. A row group whose members are all unwritten: titled
  "isn't written yet" boards; "NOT WRITTEN YET" in the picture. Unreadable design.json: existing error, no rows.
- **Permissions.** Old version: menus off with the version reason, no drag (existing gate). Play: no menus, no ghost.
  Rail: no drag (existing).
- **Missing or changed designs folder.** Nothing row-specific; view prefs are per slug; a new root shows defaults.
- **Theme switch mid-render.** Headers and labels use host tokens and repaint live; the picture uses its fixed greys.
- **Malformed or huge design.json.** Non-string, empty, 41+ characters, forbidden characters: `invalid-row`. Members
  capped at 12, screens at 40. `rowColumns` of `0`, `13`, `2.5`, `"3"`, `-1`: `row-columns` note, one line. Names differing
  in case or spacing join; the first spelling titles the row.
- **Headless Chrome missing.** No render, no picture, existing note; the row findings still appear (static).
- **Service restart.** No state; the next request re-parses.
- **Windows.** No new path or file.
- **Row-specific.** 12 laptop members on the page: one line, header room scaled (T11). 13+: first 12, rest normal rows,
  `row-too-long`. Scattered members: drawn at the first, `row-split`; a move gathers them. A flow step's row mark:
  ignored, `row-on-flow` (paused flows included, T6); a degraded flow mark leaves the row working. A direction's row mark:
  ignored, `row-on-direction`; duplicating it never joins a row (T12). A member with directions: paused, muted line, Keep
  brings the row back with the kept file, Undo pauses it again. A "Checkout" row and a "Checkout" flow: two groups, two
  Show at keys. The 40-screen cap cuts members: only shown ones count (may become `row-single-screen`). `rowColumns: 1`:
  a column of members under one header. `rowColumns` larger than the member count: one line, no note. `--screen home-a`:
  every row in the picture, the rest "NOT CHECKED". Trash the first member: the row's id moves to the next member, the
  Show at choice survives (it is keyed by name), the header is remade.

## 15. Not building
- Free x/y placement (§12.3); groups beside groups; headings over several rows.
- Keep on a row group; a "Try 3 options in a row" menu entry; adding, removing or reordering members by hand (R12).
- Wrapping flows (D8, D10); an agent-set default Show at size.
- A per-screen flag to silence token findings (§11).
- Renaming `parseFlowName`, `flowKeyOf`, `collapseFlowSteps` or `directionColumns` to neutral names (churn only).
- Pruning stale `rowViewport` keys.

## 16. Test plan
| Area | File | Cases |
|---|---|---|
| Parse | `test/shared/row-marks.test.ts` (new) | One test per row of the requirement's Broken input table (fallback, code, sentence, `data`); case and spacing grouping and the first spelling; `null` is no mark; a direction never counts; 13 keep 12; paused keeps marks; on-flow with a valid flow, with a paused flow, and with a degraded flow (row works); `rowColumns` valid, on a later member, unreadable values (note names the carrier), larger than the count, `null`; a fixture without `row` deep-equals today's output; a bidi character and a zero-width space are refused (change one character, watch it go red) |
| Parse (no regression) | `test/shared/flow-marks.test.ts` | unchanged and green after the `settleMarkGroup` extraction |
| Plan | `test/shared/wall-rows.test.ts` | default = first shared size; chosen kept while shared; paused → no row, `paused` filled; `wallRowPlans` order with a row group, a flow and a direction row mixed; `rowScreenIdsOf` |
| Layout | `test/guest/camera.test.ts` | one line on the page; `columns` 3 makes lines; rail (`directionColumns: 2`) makes 2 per line and `columns: 1` makes 1; direction rows lay out exactly as before |
| Ops | `test/shared/screen-ops.test.ts`, `test/service/core/edits-screens.test.ts` | copy of a member keeps `row` and lands next; a non-member's copy loses `row` and `rowColumns`; the cap refuses with `ROW_CAP_MESSAGE` and writes nothing; 40-screen sentence wins; reorder label "Moved the Home row above the Checkout flow" and the ledger; trash and Undo restore the group (through the pipeline) |
| Check | `test/shared/checks.test.ts`, `test/service/check/static.test.ts` | each row warning → `design-json-row` with the band's sentence; split, paused, columns are info; a forged `row` or a `rowName` with a bidi character is dropped; other warnings still `design-json-field` |
| Picture | `test/service/check/wall-picture.test.ts` | a row of 3: 1 head "HOME · 3 SCREENS · LAPTOP", 3 title labels, no chevron; `columns: 2` with 3 members: two lines, height as §7; a 40-screen wall of rows of 12 at the largest viewports plans within bounds or answers `too-large` |
| Guidance | §10.7 | as listed |
| UI models | `test/ui/row-marks-model.test.ts` (new), `test/ui/flow-rows-model.test.ts`, `test/ui/directions-model.test.ts`, `test/ui/screens-model.test.ts`, `test/ui/design-warnings-model.test.ts` | titles, labels, menu names, paused line, cap reason; `showAtForComment` for a row; `spaceGroupRows` with a row group and with a 2-line rail row, unchanged without one; `headRoomFor` with `hasLongRows`; menus for `row` and `member` with the row reasons; the band hides `row-paused` |
| Visual | `test/ui/visual/scenarios/row-marks.mjs` (new, modelled on `flow-rows.mjs`) | page 1400, rail 320 and 480, dark and light: two option rows and a flow; header, Show at and back; member and header menus with reasons; a comment at Phone switches the row; drag the row (page) and Undo; duplicate joins; trash to one (band sentence); paused row and Keep; a 12-member row with `rowColumns: 4` on the page and 2 per line on the rail |

## 17. Work packages

Two builders never edit one file at once. WP0 files are flagged; the main agent applies or approves those edits and tells
both lanes before anyone builds on them.

### R0. Contracts (WP0) · backend-developer, main agent coordinates · Effort S
**Files:** `src/shared/types.ts`, `src/shared/limits.ts`.
**Description:** §1.2, §1.3 only.
**Acceptance:** `npm run typecheck` green; no behaviour change.
**Docs:** none. **Depends on:** none. **Blocks:** all.

### R1. Parsing and warnings · backend-developer (opus: untrusted input) · Effort M
**Files:** `src/shared/design-json.ts` (WP0), `test/shared/row-marks.test.ts` (new).
**Description:** §2, including the `settleMarkGroup` extraction and L1's value.
**Acceptance:** §16 Parse rows; `test/shared/flow-marks.test.ts` and `test/shared/design-json.test.ts` green and
unchanged. **Depends on:** R0.

### R2. Row plan and layout · backend-developer · Effort S
**Files:** `src/shared/wall-rows.ts`, `src/guest/camera.ts`, `test/shared/wall-rows.test.ts`, `test/guest/camera.test.ts`.
**Description:** §3.1, §3.2. **Acceptance:** §16 Plan and Layout. **Depends on:** R1.

### R3. Screen ops · backend-developer (opus: filesystem writes) · Effort M
**Files:** `src/shared/screen-ops.ts`, `src/service/edits/ops-screens.ts`, `src/guest/fake-services.ts`,
`test/shared/screen-ops.test.ts`, `test/service/core/edits-screens.test.ts`.
**Description:** §4.1, §4.2. **Acceptance:** §16 Ops; fake service mirrors duplicate and the reorder label.
**Depends on:** R1. **Parallel with:** R2, R5.

### R4. Check findings and the wall picture · backend-developer · Effort M
**Files:** `src/shared/checks.ts`, `src/service/check/static.ts`, `src/service/check/wall-picture.ts`,
`src/service/check/report-text.ts`, `test/shared/checks.test.ts`, `test/service/check/static.test.ts`,
`test/service/check/wall-picture.test.ts`.
**Description:** §7, §8. **Acceptance:** §16 Check and Picture; exit codes unchanged.
**Docs:** `documentation/features/design-checks.md` (row findings, rows in wall.png). **Depends on:** R1 (findings), R2 (picture).

### R5. Agent guidance · backend-developer · Effort S
**Files:** `rules/DESIGN-RULES.md`, `src/shared/agent/rules-doc.ts`, `src/shared/agent/skill-doc.ts`,
`test/agent/skill-doc.test.ts`, `test/agent/rules-doc.test.ts`, the three snapshots in `test/agent/__snapshots__/`.
**Description:** §10 word for word (drop §10.1's last sentence only if the user answers Q1 no).
**Acceptance:** §10.7; built skill measured and stated (expected about 18,836, must be ≤ 19,700).
**Docs:** `documentation/features/agent-instructions.md`. **Depends on:** R0. **Parallel with:** R1 to R4.

### U1. Wall UI · ui-ux-developer (opus: board-set and the drag path) · Effort L
**Files:** `src/ui/model/directions-model.ts`, `src/ui/model/flow-rows-model.ts`, `src/ui/model/row-marks-model.ts`
(new), `src/ui/model/screens-model.ts`, `src/ui/model/design-warnings-model.ts`, `src/ui/wall/board-set.ts`,
`src/ui/wall/wall-types.ts`, `src/ui/wall/design-view.ts`, `src/ui/wall/feature-screens.ts`,
`src/ui/wall/reorder-controller.ts`, `src/ui/styles.css`, `test/ui/directions-model.test.ts`,
`test/ui/flow-rows-model.test.ts`, `test/ui/row-marks-model.test.ts` (new), `test/ui/screens-model.test.ts`,
`test/ui/design-warnings-model.test.ts`, `test/ui/visual/scenarios/row-marks.mjs` (new).
**Description:** §3.3 to §3.5, §4.3, §5.
**Acceptance:** the requirement's "Wall, page", "Wall, rail" and "Interactions" criteria; §16 UI models and Visual; only
host tokens; light and dark.
**Docs:** `documentation/features/screens-and-directions.md` ("Rows on the wall"), `documentation/pages/full-screen-page.md`,
`documentation/pages/rail-panel.md`. **Depends on:** R2, R3. **Parallel with:** R4, R5.

### D1. Docs the main agent owns · main agent · Effort S
`AGENTS.md` glossary: **row** = screens the agent set side by side at one size. `docs/SPEC.md` after the "Flow rows"
paragraph (line 551), on the main agent's request to the architect: "**Row marks** (agent-owned,
`documentation/specs/row-marks-technical.md` §1, §2): `screens[].row` is a name read like a flow's (`parseFlowName`,
`flowKeyOf`); `null` is no mark. `validateRows` (after `validateFlows`) keeps it only on 2..12 members with a shared
viewport that are neither a direction nor a surviving flow step, and warns `invalid-row`, `row-on-direction`,
`row-on-flow`, `row-single-screen`, `row-too-long`, `row-no-shared-size`, `row-columns` and the notes `row-split`,
`row-paused`. Optional `screens[].rowColumns` (1..12, the first kept member that carries it) wraps the row on the page;
the rail shows 2 per line. The normalised `Screen` gains `row?: { key, name, columns? }`; `planWall` plans row groups
beside directions and flows." Depends on: R1.

**Sequence:** R0 → R1 → { R2, R3, R5 } → { R4 after R1 and R2; U1 after R2 and R3 } → main agent runs the full gates →
qa-tester (strongest model for R1 and R3) → browser-tester for U1 → the guidance proof (requirement spec) by the lead.
File ownership has no overlap: R1 alone edits `design-json.ts`, R4 alone `checks.ts`, R3 alone `fake-services.ts`, U1
alone every `src/ui/**` file.

## 18. Risks
| Risk | Severity | Mitigation |
|---|---|---|
| The `settleMarkGroup` extraction changes flow behaviour | Medium | `flow-marks.test.ts` must pass unchanged; qa-tester diffs warning order |
| Agents still split options into folders | Medium | The DirectionPick line no longer steers to folders; the options bullet says one canvas; the guidance proof on two models |
| A 12-member laptop row makes Fit tiny on the page | Low | Header room scales (T11); `rowColumns` in the guidance |
| A long rail row (12 members, 6 lines) is tall | Low | Same shape as the rail's direction grid; Fit and zoom work |
| Paused members can be moved one by one | Low | Accepted as for flows (flow-rows OQ1); the hand-edit list tells the agent |
| Skill cap | Low | +127 characters measured; ≤ 19,700 asserted by a test |

## 19. Open questions
1. **Q1 (from the requirement, for the user):** options in different design systems on one canvas in a row.
   Recommendation: yes; the own-look option keeps its look in `assets/<id>.css` linked after tokens.css. Verified: the
   check then raises no token finding (§11). Designed to the recommendation; a "no" drops one sentence (§10.1).
