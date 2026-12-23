# Feature Specification: Row marks, the wall layout menu and layout guidance

Status: requirement spec (product-specialist, 2026-12-09). Builds on `documentation/specs/flow-rows.md` and
its technical design `documentation/specs/flow-rows-technical.md`; read those first. The technical design
for this feature is `documentation/specs/row-marks-technical.md` (2026-12-09); lines it changed here are marked
"(amended, T<n>)" with the decision number there.

**Amended for Phase 4 (2026-12-20, `documentation/specs/phase-4-build-plan.md` T0-1):** a row holds up to 20
screens, not 12 (`ROW_SCREENS_MAX` 20, beside `FLOW_STEPS_MAX` 20). The numbers below are updated; "1 to 12" for
`rowColumns` is a different limit and stays. A build from before Phase 4 still shows the first 12
(`documentation/known-issues.md` KI-66).

## Overview
Today the only way an agent can put different screens side by side on the canvas wall is a flow (numbered
steps with chevrons) or directions (Current, A, B, C with Keep). The user wants side by side to be a plain
layout choice, "at the agent's disposal": options A, B, C of one screen in a row, the next screen's options
in a row below, no numbers, no arrows, no Keep. This spec adds a **row mark**, checks that rows, flows,
directions and the order of `screens` give the agent enough control to lay out the wall the way it wants
(the **layout menu**), and rewrites the agent guidance so agents actually use it.

## What exists today (verified in code, 2026-12-09)
- `src/shared/wall-rows.ts`: `planWall` plans direction rows and flow rows (with the Show at size each
  shows), `wallRowPlans` gives the rows in list order, `rowScreenIdsOf` the screens that move with a row.
  Shared by the wall and the check's wall picture.
- `src/shared/design-json.ts:260-268, 272-431`: the per-screen `"flow": "<name>"` mark, `parseFlowName`
  (1 to 40 characters, a long list of invisible and bidi characters refused), `flowKeyOf` (case and Unicode
  composition ignored), `sharedViewports`, `flowGroups`, and `validateFlows`, which degrades broken flows
  with the `flow-*` warnings (`invalid-flow`, `flow-single-step`, `flow-too-long`, `flow-on-direction`,
  `flow-split`, `flow-no-shared-size`, `flow-paused`) and their sentences (`flowProblemSentence`).
- `src/shared/limits.ts:386-389`: `FLOW_NAME_MAX` 40, `FLOW_STEPS_MIN` 2, `FLOW_STEPS_MAX` 12;
  `SCREENS_MAX` 40; directions 2 to 4 per screen.
- `src/shared/screen-ops.ts`: reorder, duplicate (`duplicateRaw` drops `direction`, keeps `flow` only when
  asked), remove; `flowRowGroups`, `collapseFlowSteps`, `describeMove`; `FLOW_CAP_MESSAGE`
  "A flow holds up to 12 steps."
- `src/guest/camera.ts:224-322` `layoutWall`: plain screens at every viewport (columns = viewports),
  direction groups at one viewport on one line or a grid of `directionColumns` per line (the rail passes 2),
  flows always on one line.
- `src/ui/wall/design-view.ts:80-199`: view state per design remembers `directionViewport` (by original id)
  and `flowViewport` (by flow key).
- `src/service/check/wall-picture.ts`: `wall.png` draws plain rows, direction rows ("<NAME> · N DIRECTIONS ·
  <size>", letter labels) and flow rows ("<NAME> · N STEPS · <size>", "1 · Title" labels, chevrons in a
  28 px gap).
- `src/shared/checks.ts:199-204, 548`: the `design-json-flow` finding carries the flow sentence; split and
  paused are info.
- Chat blocks: `DirectionPick` (`src/ui/model/block-args.ts:78-92`, `src/ui/blocks/direction-pick.ts`)
  takes 2 to 4 **design folder slugs** (`SLUG_PATTERN`) and labels. It cannot point at screens of one canvas.
- Guidance: `rules/DESIGN-RULES.md` §5, bullets "Variants/options" and "Wall layout" (line 91-92);
  the design.json contract `screens` row (`src/shared/agent/rules-doc.ts:382`); the check section
  (`rules-doc.ts:432`, wall.png sentence); the skill workflow (`src/shared/agent/skill-doc.ts:88`,
  DirectionPick line). The built `dist/skills/design-chamber/SKILL.md` is **18,709** of 20,000 characters
  (`BUNDLED_SKILL_TEXT_MAX`, enforced by the build on `skill.length`; 18,725 is its size in bytes, amended).

### Evidence from the user's real designs (read only)
| Design | What the agent made | What the user wanted |
|---|---|---|
| `pentima-landing-a-shortlist`, `-b-market`, `-c-matters`, `-d-routes` (made 2026-12-09) | Four separate **page** designs, titled "Pentima landing A: ..." to "D: ...". A and B link the Nexus system (`nexus.css`, `designSystem.confirmed: true`), C and D have their own look | Options A to D of one landing page, side by side on one wall |
| `ele-genial-admin-users` (canvas, 7 screens) | Users table, then six user-detail tabs, all plain rows stacked top to bottom, no marks | Related screens laid out together (the six tabs read as one group) |
| `speak-technologies-premium` (canvas) | `home` with directions B and C, then plain screens | Correct use of directions |
| `speakappi-admin-users-canvas` (canvas, 53 entries) | Everything stacked; obvious groups by title ("Reviews · ...", "Admins · ...", "Person v2 · ...", "Phone · ..."); phone screens limited to phone, desktop ones to desktop. 13 entries past the 40-screen cap are not shown | Groups of related states side by side |

The guidance shipped in PR #48 and #49 told agents to mark options as directions and flows as flows. It
did not change behaviour: agents still make separate folders for options and stack related screens. Two
causes: the only side-by-side tool for options carries a Keep decision the user may not want, and the
skill's DirectionPick line actively steers agents to separate design folders.

## User Stories
- As the OpenChamber user, I want options of a screen laid out side by side without numbers, arrows or Keep
  buttons, so I can compare them the way I would on a design board.
- As the OpenChamber user, I want the next screen's options in a row below, and a journey as a numbered row,
  all on one wall, so one design holds the whole piece of work.
- As the OpenChamber user, I want to pick the size a row is shown at, move a row, duplicate or trash a screen
  in it, comment, play and restore versions exactly as on a flow row.
- As the chat agent, I want one small mark that says "these screens sit side by side", so I can lay out the
  wall on purpose without a numbered journey or a keep-one decision.
- As the chat agent, I want a clear menu of layouts (rows, flows, directions, order) and the check's
  wall.png to confirm the arrangement before I report back.
- As the chat agent, I want a plain warning when a row mark is broken, so I know why the wall stacked my
  screens.

## Decisions Made
| # | Decision | Rationale | Date |
|---|---|---|---|
| R1 | Per-screen mark `"row": "<name>"`, same reading as a flow name: a string, 1 to 40 characters after trimming and collapsing spaces, the same refused characters; screens belong to one row when their names match ignoring case, spacing and Unicode composition; the row title uses the first member's spelling. `"row": null` is no mark. | Decided by the user (the key); reusing the flow name rules means one tested parser and the same safety for agent-written text. | 2026-12-09 (user) |
| R2 | Member order = order in `screens`; the row sits where its first member is; members are listed next to each other. | Same as flows (D2): one order the agent writes and the user's reorder rewrites. | 2026-12-09 (user) |
| R3 | A row is drawn at one viewport with **Show at** (sizes every member shares), like a flow. | Decided by the user. A row shows each screen once, so the row reads across. | 2026-12-09 (user) |
| R4 | No step numbers, no chevrons, no Keep. Labels are the screen title only. | Decided by the user. | 2026-12-09 (user) |
| R5 | **2 to 12 screens per row**, the flow cap. | 12 covers options (2 to 6), state sets (the speakappi "Reviews" group has 6) and a tab set (ele-genial has 6); the one-line page layout of 12 laptop boards and the wall picture's pixel bounds are already proven by flows; one cap for both grouped kinds keeps the guidance one sentence. Longer groups are two rows. | 2026-12-09 |
| R6 | A row of one screen is a normal row with a `row-single-screen` warning, as for flows. | A header over one board adds nothing a normal row lacks, and a plain row already shows every size; the warning catches a typo in a member's name, the likeliest cause. | 2026-12-09 |
| R7 | Duplicate on a row member: the copy lands right after the original and keeps the row mark, so it joins the row. At 12 members Duplicate is off with "A row holds up to 12 screens." (the 40-screen sentence wins when both apply). | Same as flows (D11); a copy of an option is almost always a new option to compare beside it. | 2026-12-09 |
| R8 | A direction never carries a row mark: the mark is ignored with `row-on-direction`. A direction original may be a row member; while it has directions the row is **paused** into normal rows (that member shows as its direction row with a muted line) until the user keeps one, then the row comes back with the kept design. | Mirrors flows (D7, `flow-on-direction`, `flow-paused`), so one rule for both grouped kinds and no nested layout in v1. Options written as plain siblings in a row (the user's own example, `home-a`, `home-b`, `home-c` all `"row": "Home"`) never meet this case. | 2026-12-09 |
| R9 | A screen with both a valid flow mark and a row mark: **the flow wins**; the row mark is ignored with `row-on-flow`. Only a flow mark that survives the flow rules counts (a flow that degrades, for example `flow-single-step`, leaves the screen free for its row). | Decided by the user (degrade with a warning). Flow wins because it says more (order matters, it is numbered); dropping a step would silently break a journey, while dropping a row member only changes spacing. | 2026-12-09 (user: degrade; this spec: which wins) |
| R10 | Header: "<Name> · N screens" ("Home · 3 screens"), then Show at, then the row ⋯. Board labels: the screen title. | Parallel to "Checkout · 4 steps" and "Pricing · 3 directions"; "screens" is the glossary word for what is in it. | 2026-12-09 |
| R11 | The word the user reads is **row**: "Moved the Home row above Pricing", chip "Home row", "This row is already at the top.", "A row holds up to 12 screens.", "Part of the Home row, shown as rows until you keep a direction." Glossary gains: **row** = screens the agent set side by side at one size. | It is the design.json key the agent writes and the plain English for a line of boards; "group" or "set" would be a second word for one concept. | 2026-12-09 |
| R12 | Membership and order are agent-only in v1; the user moves a whole row (drag by its first board's label, or Move up and Move down in the header ⋯), as for flows. | Same as D5, D9, D13: smallest complete v1; the ask bar covers the rest. | 2026-12-09 |
| R13 | Rail: a row wraps at **2 boards per line**, like a direction row (rail `directionColumns`); the page draws it on one line unless the agent set a column count (L1). Flows keep one long line on the rail (D8). | A row is mostly a comparison; 2 per line keeps every board readable at Fit on 320 px, as directions already prove. A flow's left-to-right order was the user's reason for one line; a row has no order to protect. | 2026-12-09 |
| R14 | Show at is remembered per design and per row (by row key), separately from flows and directions; a renamed row starts at its default. | Same as `flowViewport`. A row and a flow with the same name are different things and must not share a choice. | 2026-12-09 |
| R15 | Row warnings reach the agent through the check (CLI, `design_check`, "Ask the agent to fix") with their sentence, as a row finding parallel to `design-json-flow`; split and paused are info. The design-warnings band shows them, except `row-paused` (the wall's paused line says it). Mechanism (amended, T4): a new finding code `design-json-row`; `row-columns` is info too. | Same as D15 and the flow band rule. | 2026-12-09 |
| R16 | Viewing an old version keeps the current layout with the version's files; restoring a version restores its marks. Export carries marks unchanged. | Same as D14; no new behaviour. | 2026-12-09 |
| R17 | Guidance: options for the user to compare go on **one canvas**, side by side. A **row** is the default for new options and for related screens or states; **directions** only when the user will keep one of several versions of a screen that already exists; a **flow** for a step-by-step journey. Separate design folders for options only when the user asks for separate designs. | The user's words ("it should just be at the agent's disposal", options A B C with no Keep). Directions keep their value (Keep replaces the original in place) where there is an original to replace. Pending Q1 for options that differ in design system. | 2026-12-09 |
| R18 | The DirectionPick line in the skill stops steering agents to separate folders (it is a chat block over design folder slugs only, verified). See "Agent guidance". | It is the strongest steer toward the pentima outcome. | 2026-12-09 |
| R19 | Free x/y placement is not built. | See "Layout menu"; not cheap, not safe for the rail's Fit and every move op. | 2026-12-09 (user: do not require). Superseded by Phase 4: the free canvas stores positions in `layout.json`, never in row marks; see [Free canvas](../features/free-canvas.md). |

## The agent-facing contract

### The mark
```jsonc
"screens": [
  { "id": "home-a",    "title": "Home A · Bold",      "file": "screens/home-a.html",    "row": "Home" },
  { "id": "home-b",    "title": "Home B · Editorial", "file": "screens/home-b.html",    "row": "Home" },
  { "id": "home-c",    "title": "Home C · Cards",     "file": "screens/home-c.html",    "row": "Home" },
  { "id": "pricing-a", "title": "Pricing A",          "file": "screens/pricing-a.html", "row": "Pricing" },
  { "id": "pricing-b", "title": "Pricing B",          "file": "screens/pricing-b.html", "row": "Pricing" },
  { "id": "cart",      "title": "Cart",               "file": "screens/cart.html",      "flow": "Checkout" },
  { "id": "payment",   "title": "Payment",            "file": "screens/payment.html",   "flow": "Checkout" },
  { "id": "account",   "title": "Account",            "file": "screens/account.html" }
]
```
(Illustrative of the requirement only; the architect confirms the shape.)
- `row` is the row's name, shown as the row's header. Name rules as R1.
- A row has 2 to 20 screens (R5; 12 before Phase 4). Rows per canvas are bounded only by the 40-screen cap.
- The agent lists a row's screens next to each other in `screens`, left to right.
- Never on a direction (R8). Never together with a flow mark (R9).

### Broken input (each degrades, with a warning the agent and the check can read)
| Case | What the wall does | Warning (code: sentence; final wording may name screens by id as the flow sentences do) |
|---|---|---|
| `row` not a string, empty, over 40 characters, or holds a refused character | Normal row | `invalid-row`: Screen "x" has a row mark Design Chamber can't read, so it shows as a normal screen. |
| Only one screen carries a given row name | Normal row | `row-single-screen`: Row "Home" has only one screen, so it shows as a normal screen. Add the other screens or remove the mark. |
| More than 20 screens | First 20 form the row; the rest are normal rows in their places | `row-too-long`: Row "Home" has 23 screens. Design Chamber shows the first 20 as the row and the rest as normal screens. |
| A direction carries `row` | Mark ignored; direction works as today | `row-on-direction`: Screen "x" is a direction, so its row mark is ignored. Its directions already sit in one row with the original. |
| A screen is a step of a valid (or paused) flow and carries `row` | Row mark ignored; the flow works (R9) | `row-on-flow` (amended, T5, T6): Screen "x" is a step of a flow, so its row mark is ignored. A screen can be in a flow or a row, not both. |
| Members not next to each other in `screens` | Still one row, at the first member's place, in list order | `row-split` (note): The screens of row "Home" are not next to each other in screens. The wall draws them together where the first one is. |
| Members share no viewport | Every member is a normal row | `row-no-shared-size`: The screens of row "Home" have no device size in common, so they show as normal screens. |
| A member has directions (R8) | Row paused into normal rows; that member shows as its direction row with the muted line | `row-paused` (note): Row "Home" shows as separate rows while screen "x" has directions. It comes back when the user keeps one. |
| A member's file is missing | Row still draws; that board is the existing "isn't written yet" board | none (existing missing-file finding) |
| `rowColumns` unusable (L1 ships, amended T7) | Row on one line | `row-columns` (note): Row "Home" asks for a number of screens per line Design Chamber can't use (a whole number from 1 to 12), so it shows on one line. |
| Duplicate id in `screens` | Existing rule: later entry hidden, its mark has no effect | existing warning |

A row and a flow may share a name ("Checkout" row and "Checkout" flow); they are separate groups and
separate Show at choices (R14). A direction row between two members does not split the row (as for flows).

## Layout menu: what the agent can lay out, and the gaps

The user's goal is agent control of the wall: "so agents can set up flows, options side by side etc, and
design the wall however they want to lay it out." With rows added, the agent's tools are:

| Tool | What it draws | Who picks it |
|---|---|---|
| Order of `screens` | Rows top to bottom in that order | Always |
| Plain screen | One row: the screen at every viewport it lists, side by side (Laptop and Phone of one screen) | A single screen |
| `"row"` (new) | 2 to 20 different screens left to right at one size, header, titles only | Options to compare, states of a screen, tabs or related screens |
| `"flow"` | 2 to 20 steps left to right at one size, numbered, chevrons | A click-through journey |
| `"direction"` | An existing screen ("Current") and 2 to 4 versions, letters, Keep | Versions of an existing screen the user will keep one of |
| Screen `viewports` subset | Which sizes a screen (and so a row's Show at) offers | A phone-only or laptop-only screen or row |

Checked against typical walls:
| Wall the user asks for | Covered by | Gap |
|---|---|---|
| Options A, B, C of a home screen in a row, pricing options in a row below | Two rows in order | none |
| A 5-step onboarding journey | One flow | none |
| A mix: option rows, then a journey, then a single screen | Rows, a flow, a plain screen, in `screens` order | none |
| Four landing page options (pentima) | One canvas, one row of four screens; each long page scrolls inside its artboard, focus shows one full size | Q1 (options that differ in design system) |
| Six tabs of a user detail page (ele-genial), six review states (speakappi) | One row each | At laptop size, 6 boards on one line make Fit zoom far out on the page: **L1** |
| Phone versions of a group under the laptop versions | Two rows, members limited by `viewports` | none |
| Option A's journey compared with option B's journey | Two flows, one under the other | none |
| A heading over several rows ("Admin area": users row, billing row) | Row names ("Admin · Users", "Admin · Billing") | Out of Scope (section headings) |
| Boards placed freely, side by side groups of rows, arrows between arbitrary boards | none | Out of Scope (free placement) |

### L1: screens per line for a row (costed under S and included, amended T7, T8)
Amended: the key is `"rowColumns"` on a member; the **first kept member that carries it** decides (not only the first
member); `null` is no value. The bullets below otherwise stand.
- The agent may set, once per row, how many screens sit on one line on the full-screen page: a whole
  number from 1 to 12. Default (not set): every member on one line. The row then wraps into a grid, left to
  right, top to bottom, still one row for moving, menus and Show at, with its header above the first line.
- The wall picture follows the page (the same grid). The rail keeps its 2 per line (R13); a value of 1
  keeps 1 per line on the rail too.
- Flows ignore it (D8, D10: one line); directions keep today's behaviour.
- Members that disagree: the first member's value counts, with the `row-columns` note only when a value
  cannot be read (out of range, not a whole number); a disagreeing but valid later value is silently
  ignored (the first member speaks for the row). An unusable value draws one line.
- Why it is cheap and safe (for the architect to confirm): `layoutWall` already lays a direction group as a
  grid of `directionColumns` per line, and the header room and line room for grids exist
  (`spaceGroupRows`, `DIRECTION_LINE_ROOM`). No new file, route or write.
- Cut condition: if the architect finds the cost beyond S, cut it to Out of Scope and say so; the rest of
  the spec does not depend on it, and guidance then says "split a long group into two rows".

### Gap between groups
No new requirement. Grouped rows (directions, flows, rows) already reserve header room above them, which
separates them from the row above. Section headings over several rows are Out of Scope.

## What the user sees on the wall

### Full-screen page
- **Header** above the row in the room grouped rows reserve: "Home · 3 screens", then **Show at** (sizes
  every member shares; hidden when only one), then the row ⋯.
- **Boards** on one line left to right (or the L1 grid), all at the chosen size. Label: the screen title;
  a long title truncates with the full title in the tooltip; accessible name "Home B · Editorial, screen 2 of
  3 in row Home". No number, no chevron, no Keep.
- **Default size**: the first size, in design.json viewport order, that every member shows. Remembered per
  design and row (R14); falls back to the default when that size is gone.
- The row must look different from a flow (no numbers, no chevrons) and from a direction row (no Current,
  no letters, no Keep).

### Rail (320 to 480 px)
- Same header; Show at gives up first when zoomed out, then the header hides, as for directions and flows.
- Boards 2 per line (R13). After Fit every member of a row is on screen at once when the row is the only
  row; a 4-member laptop row at 320 px shows its titles or at least its ⋯ like a direction row does today.

### Menus and controls on a row
- **Header ⋯**: Move up, Move down (the whole row). Off reasons: "This row is already at the top." /
  "This row is already at the bottom."
- **Each member's ⋯**: Duplicate, Move to trash, a divider, Try 3 directions… (same reasons and limits as
  today; Try 3 directions on a member leads to the paused row of R8).
- **Duplicate**: copy right after the original, in the row (R7); notice "Duplicated Home B"; off at 20 with
  "A row holds up to 20 screens."
- **Move to trash**: the member leaves; the rest close up; with one left the row becomes a normal row and the
  design-warnings band explains it. Undo restores the member and the row.
- **Drag** (page): pressing the first member's label drags the whole row; chip "Home row", "3 screens"; the
  other members' labels do not drag; notice "Moved the Home row above Pricing" (or "... to the end"). A move
  writes the members next to each other in their order, so a split row is gathered.

## Interactions that must keep working
| Interaction | Requirement |
|---|---|
| Comment pins | Pins show on row boards at the shown size. Choosing a comment made at another size the row offers switches that row's Show at and shows the pin (as flows and directions do). |
| Add a pin | Any written member at the shown size, in Edit mode. |
| Play mode | Links and `data-dc-goto` work as on any board; the layout does not change while playing. Menus hidden. |
| + Screen ghost | After the last row; if the last row is a row, the ask names its last member as the screen the new one follows. |
| Move up / Move down / drag | Move the whole row; stale-list refusal unchanged. |
| Keep this one | Unchanged. Keeping a direction of a paused row's member puts the kept design in that member's file and the row returns; Undo pauses it again. |
| Versions | R16. |
| Export | ZIP and single file carry the marks unchanged. |
| Thumbnails | Unchanged. |
| Hidden sizes (viewport toggles) | A row ignores them and stays at its Show at size, as flows and directions do. |
| Undo (Ctrl/⌘+Z) | Each row hand action (move, duplicate, trash) is one slot. |
| Check cap (24 artboards) | Unchanged; members not rendered are labelled placeholders in wall.png. |

## The check's wall picture
- wall.png draws a row as the page lays it out at its default size: a header band "<NAME> · N SCREENS ·
  <size>" in the existing style, then the boards on one line (or the L1 grid), each labelled with its title.
  No numbers, no chevrons, no letters; the gap between boards is the plain gap, not the flow's chevron gap.
- A paused row draws as normal rows, its paused member as its direction row.
- The one-line explanation the check prints for wall.png names rows too, for example: "Wall: the whole
  canvas as the user sees it. Check that options sit side by side in rows and flows read left to right."
- Pixel and memory bounds unchanged (≤ 4096 px a side, ≤ 8 MP); a 12-member row at the widest viewport is
  the same width bound flows already meet.
- Every row warning reaches the check output with its sentence (R15).

## Agent guidance

### What the guidance must make an agent do
1. **Choose the arrangement on purpose, before writing design.json**, from the layout menu:
   - options to compare, or related screens and states: one **row** each (`"row": "Home"`), listed together;
   - a step by step journey: one **flow**, in step order;
   - versions of a screen that already exists, when the user will keep one: **directions** of it;
   - anything else: a plain screen, placed by the order of `screens` (reading order: options rows and flows
     where the brief puts them).
2. **Options for the user to compare are one canvas**, never separate design folders, unless the user asks
   for separate designs (Q1 covers options in different design systems).
3. For a new screen with options, write them as sibling screens in a row (`home-a`, `home-b`, `home-c`, all
   `"row": "Home"`), not as an original plus directions. This replaces today's "For a new screen with
   options, write the first option as the original and mark the others."
4. A screen is in one row or one flow, never both; a direction never carries either.
5. After the check, **open wall.png** and confirm it matches the arrangement chosen in step 1 (rows side by
   side, flows numbered left to right, single screens where intended). If not, fix the marks or the order
   and check again. The agent says in its reply how the wall is laid out (one line).
6. If L1 ships: a group over about 4 laptop screens gets a screens-per-line value. If L1 is cut: split a long
   group into two rows.

### Where it goes and the budget
- `rules/DESIGN-RULES.md` §5: rewrite the "Variants/options" and "Wall layout" bullets into one short layout
  menu (the four tools, when each applies, one canvas for options); keep the flow limits. This text ships
  inside SKILL.md.
- Design.json contract `screens` row (`rules-doc.ts`): add `row` (same name rules as `flow`, 2 to 12, never
  on a direction, never with `flow`; the wall draws them as one row at one size, no numbers), and L1's value
  if it ships. RULES.md has no hard cap like the skill's, but keep the row under 1,000 characters longer.
- Check section (`rules-doc.ts:432`): the wall.png sentence names rows.
- Skill workflow DirectionPick line (`skill-doc.ts:88`): replace "To let the user pick between directions
  you made as separate design folders, ask with DirectionPick." with guidance that (a) options go on one
  canvas (row or directions), so the user compares them on the wall, and (b) DirectionPick is only for a
  choice between designs that are already separate folders (it takes design folder names, never screens).
  Recommended wording: "Put options on one canvas as a row or as directions, so the user compares them on the
  wall. DirectionPick only chooses between separate design folders: use it when the user asked for separate
  designs." The DesignCard part and the openui-lang example stay.
- **Budget** (measured by the architect: the exact texts in the technical design §10 add **+127**, to about 18,836):
  the built SKILL.md is 18,709 characters; it must stay **at or under 19,700** after this
  change (300 characters of headroom kept for the next change). So the net growth of SKILL.md from all
  guidance edits together is **at most 975 characters; target 600**, which the rewrite reaches by replacing
  the current wall and options bullets rather than appending. The existing build cap test stays; a test
  asserts the 19,700 target too (or the lead states the measured number in the report).
- No em dash in any new string (existing test).

### The guidance proof (run by the lead after the build)
Setup: a scratch designs root (never `~/Documents/Designs`), the built `dist/skills/design-chamber/` and the
RULES.md the service writes for that root, nothing else: no repo `AGENTS.md`, no conversation history, no
mention of rows, flows or directions in the brief. A fresh subagent per brief, with the check tool or the
`dc check` launcher available.

Briefs (the wording avoids layout words on purpose):
- **(a) Options**: "Make 3 options for the home screen of a bike repair shop site and 2 options for its
  pricing screen, so I can compare them."
- **(b) Journey**: "Design the 5 step onboarding for a budgeting app: welcome, connect bank, pick goals,
  set a budget, done."
- **(c) Mixed wall** (separate brief, not folded into (a) or (b), so a failure points at one layout):
  "One canvas for a dog walking app: 2 options for the home screen to compare, then the 3 step booking
  journey (pick a walker, pick a time, confirm), then the settings screen."
- **(d) Keep one** (checks the directions branch): give the agent an existing canvas from (a) after the
  user's pick ("I like home B. Make 3 alternatives to the pricing screen pricing-a so I can pick one.").

Pass criteria, each brief:
- [ ] Exactly one new design folder per brief ((d) adds to the existing one), `kind: "canvas"`.
- [ ] (a) wall.png shows two rows: three home options side by side, two pricing options side by side, no
  numbers, no chevrons, no Keep letters; design.json uses `row` marks.
- [ ] (b) wall.png shows one numbered row of 5 steps left to right in brief order; design.json uses one flow.
- [ ] (c) wall.png shows, top to bottom: a home row of 2, a numbered booking flow of 3, the settings screen
  as a plain row.
- [ ] (d) the pricing screen gets 3 directions (letters, Current) and nothing else on the wall moves.
- [ ] The check output for the final design has no `row-*`, `flow-*` or direction warning.
- [ ] The agent ran the check and opened wall.png (its transcript reads the file) and its reply says how the
  wall is laid out.
- [ ] No DirectionPick block pointing at separate folders in any reply.
- [ ] (If L1 ships) an extra brief "the users table in 6 states: empty, loading, a few users, many users,
  search with no results, error" gives one row of 6 with a screens-per-line value, and wall.png shows a grid.

Runs: each brief at least **twice**, on **two different models** the user works with (one Anthropic model,
for example Sonnet, and one non-Anthropic model). Every run must pass. A failed run means the guidance
changes and every brief runs again. The lead keeps the wall.png files from the passing runs in the scratch
folder and names their paths in the report.

## User Flow
1. The user asks for options of the home screen and the pricing screen. The agent writes one canvas with
   `home-a`..`home-c` marked `"row": "Home"` and `pricing-a`, `pricing-b` marked `"row": "Pricing"`, then the HTML.
2. The wall shows "Home · 3 screens" with three titled boards at Laptop, and "Pricing · 2 screens" below.
   Screens not written yet show the "isn't written yet" board in their place.
3. The agent runs the check, opens wall.png, sees two rows, and reports "Home options in one row, pricing
   options in a row below."
   - Branch: wall.png shows five stacked rows. The agent reads the `row-*` finding (for example
     `row-no-shared-size` or `invalid-row`), fixes the marks, checks again.
4. The user picks Phone in the Home row's Show at; only that row switches; the choice is remembered.
5. The user drags the Pricing row above Home; both pricing boards move; the notice reads "Moved the Pricing
   row above the Home row" (amended, T9: a neighbouring group is named as a group, as flows already are); Undo puts
   it back.
6. The user duplicates Home B; "Home B copy" lands after it in the row; "Home · 4 screens".
7. The user trashes Home C; the row closes up; Undo restores it. Trashing down to one leaves a normal row and
   the band explains it.
8. The user asks for directions on Home B (Try 3 directions…). The row pauses into rows with Home B as its
   direction row and the muted line "Part of the Home row, shown as rows until you keep a direction."
   Keeping one brings the row back.
9. Empty and error branches: a canvas with no screens shows the existing empty state; a row whose every
   member is unwritten draws its row of placeholder boards; an unreadable design.json shows the existing error
   and no rows; a screen-list action on a stale list is refused with the existing sentence and the wall
   refreshes.

## Roles & Access
- **The OpenChamber user**: sees rows, picks Show at, moves a whole row, duplicates or trashes a member,
  comments, plays. Cannot add or remove members or reorder inside a row by hand (R12); asks the agent.
- **The chat agent**: the only writer of row marks (and the L1 value). Reads row warnings in the check.
  Re-reads design.json before writing it (existing rule). Uses the layout menu and wall.png per the guidance.
- **An untrusted design** (sandboxed iframe): gains nothing. It cannot read or set row marks, Show at
  choices or wall.png. Nothing about rows crosses the guest bridge.
- **First run, no designs folder, changed designs folder**: nothing row-specific. The Show at choice is per
  design in view state; a changed root shows defaults for designs it has not seen. The guidance ships with the
  skill and RULES.md as today.

## Edge Cases
- One-member row: normal row plus `row-single-screen` (R6).
- 21 or more members: first 20 in the row, rest normal rows, `row-too-long`.
- Names differing only in case or spacing: one row, titled with the first member's spelling.
- Members scattered through `screens`: drawn together at the first member, `row-split` note; the next user
  move gathers them.
- A member that is also a valid flow step: flow wins, `row-on-flow` (R9). A member whose flow mark degrades
  (single step, unreadable): the row mark works.
- A direction with a row mark: ignored, `row-on-direction`. A member with directions: row paused (R8).
- A row and a flow both named "Checkout": two separate groups, two Show at choices (R14).
- Members limited to different sizes (Phone-only and Laptop-only): `row-no-shared-size`, normal rows.
- The remembered size removed by the agent: falls back to the default. A renamed row: default size.
- Duplicate at 20 members or 40 screens: off with the reason (40 wins).
- Trash the last-but-one member: normal row; Undo restores the row.
- Keep a direction on a paused row, then Undo: paused again with the direction row back.
- Viewing an old version with no row marks: plain rows. An older Design Chamber opening a design with row
  marks: unknown key ignored, rows stack, nothing lost.
- A canvas listing more than 40 screens (speakappi has 53): the existing cap hides the rest; a row whose
  members fall past the cap counts only the shown ones (and may become a one-member row with its warning).
- The agent rewrites design.json mid-drag or mid-duplicate: the existing stale-list refusal and refresh.
- Check with `--screen home-a`: wall.png still shows every row, the others as "Not checked". Chrome missing:
  no wall.png, the existing no-browser path.
- L1 value 1: a vertical stack of the members under one header (allowed: one header over a column of related
  screens). L1 value larger than the member count: one line.
- Very long member titles: truncated with tooltip; very long row name: refused over 40 characters
  (`invalid-row`).

## Security & Abuse
- **Who must not see or do this**: guest iframes must not learn row names, Show at choices or the wall.png
  path. No new bridge message.
- **Untrusted text**: the row name is agent-written. Same rules as flow names: capped at 40, control,
  invisible and bidi characters refused (so a name cannot spoof another row or reverse the label around it),
  shown only as text in host chrome, drawn as glyphs in wall.png, quoted safely in sentences.
- **Untrusted numbers** (L1): a whole number 1 to 12 only; anything else is ignored with a note; it can never
  size a buffer or loop beyond the member count.
- **Resource abuse**: 40 screens in rows of 12 at the largest viewports stay within the wall picture's pixel
  cap, enforced before any buffer is allocated (existing bounds). Grouping stays linear in screen count.
- **Paths and writes**: no new route and no new file. Screen-list writes (reorder, duplicate, trash) keep
  their stamp, atomic write and containment; duplicate now also keeps the row mark. wall.png stays in the
  check's run folder under `<design>/.chamber/check/`.
- **Token**: no new route; if the architect adds one, it checks the bearer token and contains its path.
- **Sensitive data**: none new.

## Sandbox, Path & File Safety
- No change to the iframe sandbox, CSP or the srcdoc feed; rows reuse existing artboard frames.
- Writes: as in Security & Abuse. Nothing writes outside the designs root; the guidance proof runs on a
  scratch root only.

## Data Requirements
- design.json: one optional per-screen row name (agent-owned), carried verbatim by every screen-list write
  and kept on Duplicate; optional per-row screens-per-line value if L1 ships.
- View state per design: the chosen size per row by row key, beside the flow and direction choices. Not
  sensitive.
- check.json: row findings with their sentences; wall.png as today.
- Warnings: the `row-*` codes and sentences above.

## Acceptance Criteria
**Contract and parsing**
- [ ] Three screens with the same `row` name, listed together, form one row in list order.
- [ ] Names differing only in case or spacing form one row titled with the first member's spelling.
- [ ] Each row of the "Broken input" table produces its fallback and its code and sentence; one test per row.
- [ ] A screen with a valid flow mark and a row mark stays a flow step and warns `row-on-flow`; with a flow
  mark that degrades, its row mark works.
- [ ] A design.json with no `row` keys lays out exactly as before.

**Wall, page**
- [ ] A row draws at one size with the header "<Name> · N screens", title-only labels, no numbers, no
  chevrons, no Keep.
- [ ] Show at offers only shared sizes, defaults to the first in viewport order, is remembered per design
  and row separately from flows and directions, falls back when gone, and hides with one size.
- [ ] An unwritten member shows the "isn't written yet" board in its place.
- [ ] Header and labels never overlap the row above at any zoom (same rule as grouped rows).
- [ ] (L1) A screens-per-line value wraps the row into a grid on the page and in wall.png; an unusable value
  draws one line with the `row-columns` note.

**Wall, rail (320 and 480 px)**
- [ ] A row draws 2 boards per line; its header gives up Show at first, then hides, as other grouped rows.

**Interactions**
- [ ] Drag (first member's label, page) or Move up and Move down (header ⋯) move all members together in
  order; notice "Moved the Home row above Pricing" (or "above the Pricing row" when Pricing is a row, T9); Undo
  restores.
- [ ] Duplicate on a member puts the copy right after it, in the row; off at 20 members ("A row holds up to
  20 screens.") or at 40 screens (that sentence wins).
- [ ] Trash a member closes the row up; at one member the row is a normal row; Undo restores the row.
- [ ] Pins show on row boards; picking a comment made at another size switches that row's Show at.
- [ ] Play mode works inside a row as on any board.
- [ ] A member with directions pauses the row with the muted line; Keep brings the row back with the kept
  design; Undo pauses it again.
- [ ] Viewing a version keeps the current layout, menus hidden; restoring restores its marks; export carries
  the marks unchanged.
- [ ] Light and dark, page and rail: only host theme tokens.

**Check and wall picture**
- [ ] wall.png draws each row with its header and title labels, no numbers or chevrons, matching the page
  layout at default sizes; a paused row draws as normal rows.
- [ ] Every `row-*` warning reaches the check output (CLI, tool, "Ask the agent to fix") with its sentence;
  split and paused are info; the band shows all but `row-paused`.
- [ ] A 40-screen canvas in rows of 12 at the largest viewports stays within the pixel cap and time budget.

**Guidance**
- [ ] DESIGN-RULES.md §5 presents the layout menu (row, flow, directions, order) and says options to compare
  are one canvas; "write the first option as the original" is gone.
- [ ] The design.json contract documents `row` with its limits and exclusions.
- [ ] The check section's wall.png sentence names rows.
- [ ] The DirectionPick line no longer steers to separate folders and says it takes design folder names only.
- [ ] Built SKILL.md ≤ 19,700 characters (measured and stated); the 20,000 cap test passes.
- [ ] The guidance proof passes: every brief (a) to (d), twice, on two models, per the pass criteria above.
- [ ] No em dash in any new string.

**Docs**
- [ ] `documentation/features/screens-and-directions.md` gains "Rows on the wall"; the page docs for the
  full-screen page and rail mention rows; AGENTS.md glossary gains "row" (main agent).

## Out of Scope
- Free x/y placement of boards: needs collision and overlap rules, breaks the rail's Fit and every
  move, undo and stale-list op, and the agent cannot see positions it writes without the picture; rows plus
  order cover the walls users asked for.
- Section headings over several rows: row names cover labelling; a multi-row heading needs its own move rules.
- Several rows on one line, nested rows, a row inside a flow or a direction row.
- Adding, removing or reordering members by hand (R12).
- Keep on a row (rows are not a choice; directions are).
- An agent-set default Show at size for a row (members' `viewports` already set it).
- Wrapping flows into a grid (D8, D10).
- A "Try 3 options in a row" menu entry; the ask bar covers it.
- Showing wall.png in the viewer.

## Questions for the user
1. **Options in different design systems** (the pentima case: A and B on the Nexus system, C and D in their
   own look). Should they still be one canvas with the options in a row? **Recommendation: yes.** One canvas,
   linked to the project's system; an own-look option keeps its styles in its own stylesheet under
   `assets/` and says so in its title. Separate designs only when the user asks. (The catch: the check's
   token findings may flag the own-look screens; the architect confirms how they behave.)

## Open Questions
- Resolved by the technical design: L1 costs under S and ships (T7, T8, §12.1); row findings are a new code
  `design-json-row` (T4); the token checks read only a screen's own `<style>` and `style=""`, so an own-look option
  whose look is in `assets/<id>.css` raises no token finding, and one guidance sentence says so (T14, §11).
- FYI for the lead: `speakappi-admin-users-canvas` lists 53 screens, so 13 are hidden by the 40-screen cap
  today. Not part of this feature.

## Handoff
Technical design written: `documentation/specs/row-marks-technical.md` (work packages R0 to R5, U1, D1). Q1 is
designed to its recommendation; a "no" drops one guidance sentence. Complexity: **L**.
