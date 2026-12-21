# Feature Specification: Flow rows and the wall overview check

Status: requirement spec (product-specialist, 2026-12-03), questions decided by the user the same day. The
technical design is `documentation/specs/flow-rows-technical.md`; where the two differ, the technical design's
"Decisions this design makes" table (§0) records why, and the affected lines below are amended.

**Amended for Phase 4 (2026-12-20, `documentation/specs/phase-4-build-plan.md` T0-1):** a flow holds up to 20
steps, not 12 (`FLOW_STEPS_MAX` 20). The rule lines below are updated; the decision record (OQ4, D10) keeps the
original 12. A build from before Phase 4 still shows the first 12 (`documentation/known-issues.md` KI-66).

## Overview
A canvas today stacks every screen in its own row, so a click-through flow (cart, shipping, payment,
done) reads top to bottom instead of left to right. This feature lets the agent mark screens as one
**flow**, which the wall draws as a single row of numbered steps, and gives the agent a picture of the
whole wall after a check so it can see whether the layout matches the brief (options side by side, a flow
reading left to right) before it reports back.

Options of one screen (A, B, C side by side) are already served by directions (Phase 2 §6.1, PR #48's
rule change). This spec covers flows, how flows and directions live together, and the wall picture.

## What exists today (verified in code)
- `layoutWall` (`src/guest/camera.ts:212`): rows are screens or direction groups in `screens` order,
  columns are viewports. Only one screen at several viewports sits side by side, plus direction rows.
- Directions: per-screen mark `"direction": { "of", "letter", "name" }`, parsed and degraded with a
  warning in `src/shared/design-json.ts:245-325` (`invalid-direction`, `direction-orphan`,
  `direction-chain`, `direction-letter-taken`). Drawn as one row at one viewport with **Show at**
  (remembered per design in `view:<slug>` `directionViewport`), a 2x2 grid on the rail
  (`directionColumns`), header room reserved (`spaceDirectionRows`). Drag and Move up/down move the
  group as one row. Keep this one moves the kept file into the original's file, so the original's
  entry, id, position and every key on it stay (`src/service/edits/ops-screens.ts:202-245`).
- Duplicate copies a screen right after the original and drops its direction mark; reorder, trash and
  keep carry every other key on an entry (`documentation/features/screens-and-directions.md`).
- Play mode: `a[href]` to `*.html` or `[data-dc-goto]` swaps that artboard's document to the target
  screen (`docs/SPEC.md` §9 bridge behaviour).
- Checks: `dc check` / `design_check` renders up to 24 artboards (`CHECK_ARTBOARDS_MAX`), one PNG per
  artboard (plus slices) under `<design>/.chamber/check/<runId>/`. **No picture of the whole canvas wall
  exists today.** System checks already make an overview picture from strips (`png-stitch.ts`,
  `board-pictures.ts`, `components-overview@wide.png`), so the pieces to compose a picture exist.
- design.json warnings reach the check only as a generic `design-json-field` finding with the field name
  (`src/service/check/static.ts:327-329`), not the sentence.
- Agent guidance: `rules/DESIGN-RULES.md:92` already tells the agent "Order `screens` the way someone
  reads the work (a flow in step order)" and that plain siblings stack. The `screens` row of the
  design.json contract is `src/shared/agent/rules-doc.ts:382`. The built skill is 18,073 of 20,000
  characters (`dist/skills/design-chamber/SKILL.md`), so about 1,900 are left.

## User Stories
- As the OpenChamber user, I want a click-through flow shown as one row of numbered screens, left to
  right, so I can read it the way a person would use it.
- As the OpenChamber user, I want options of a screen and steps of a flow to look different on the wall,
  so I can tell "pick one of these" from "these happen one after another".
- As the OpenChamber user, I want to pick the device size a flow is shown at, so a phone flow and a
  laptop flow are each readable.
- As the OpenChamber user, I want pins, Play mode, reorder, duplicate, trash, versions and export to keep
  working on a flow, so the flow is not a second-class part of the canvas.
- As the chat agent, I want one small mark in design.json that says "this screen is a step of flow X",
  so I can lay out a flow without learning a new file.
- As the chat agent, I want the check to give me one picture of the whole wall, so I can confirm the
  arrangement matches the brief and fix the marks before I report back.
- As the chat agent, I want a clear warning when a flow mark is broken, so I know why the wall stacked
  my screens.

## Decisions Made
| # | Decision | Rationale | Date |
|---|---|---|---|
| D1 | A flow is marked per screen (proposal: `"flow": "Checkout"`, the flow's name), not as a separate top-level list of ids. | Matches the direction mark; no dangling ids when the user trashes, duplicates or reorders, because those already carry every key on an entry; one screen can only be in one flow by construction. | 2026-12-03 |
| D2 | Step order = the order of the flow's screens in `screens`. The flow row sits where its first step is. | `screens` is already the single order the agent writes and the user's reorder rewrites; no second order to keep in sync. | 2026-12-03 |
| D3 | A flow row is drawn at one viewport with **Show at**, like a direction row. | A flow is read across, one size at a time; showing every viewport would put the same step several times in one row and break the left-to-right reading. Reuses a pattern users already know. | 2026-12-03 |
| D4 | Broken marks degrade to normal rows with a warning, never an error. | Same rule as directions; a design always renders. | 2026-12-03 |
| D5 | Flow membership and step order are agent-only in v1. The user moves a whole flow (drag, Move up/down) but not a step in or out of it. | Smallest complete v1; the ask bar already lets the user ask the agent for any change. | 2026-12-03 |
| D6 | The check adds a wall picture built from the artboards it already rendered; no extra renders. | Keeps the 24-artboard cap and the 90 s budget meaningful. | 2026-12-03 |

| D7 | A step with directions pauses the flow into separate rows until the user keeps one (OQ1). | The user's decision; the simpler v1. | 2026-12-03 |
| D8 | The rail shows a flow as **one long line**, numbered, with chevrons where there is room (OQ2). | The user's decision. Chevrons and labels give way when the zoom leaves no room for them. | 2026-12-03 |
| D9 | The user moves a whole flow only; membership and step order are agent-only (OQ3, same as D5). | The user's decision. | 2026-12-03 |
| D10 | Up to 12 steps per flow, one line on the page (OQ4). | The user's decision. | 2026-12-03 |
| D11 | Duplicate on a step: the copy joins the flow as the next step (OQ5). | The user's decision. | 2026-12-03 |
| D12 | The mark is a string, `"flow": "Checkout"`; `"flow": null` reads as no mark. | Architect (technical design A1, A11). | 2026-12-03 |
| D13 | A flow is dragged by its first step's label, like a direction row's Current label; the header is not a drag handle. | Architect (A8): one drag model; the header ⋯ has Move up and Move down. | 2026-12-03 |
| D14 | Viewing an old version keeps the current wall layout (the version's files in the frames), as direction rows already do; restoring a version restores its marks. | Architect (A9): verified in code; the wall never drew a version's own design.json. | 2026-12-03 |
| D15 | Flow warnings reach the agent through the check (CLI, `design_check`, "Ask the agent to fix"), not through the "send comments" message. | Architect (A10): verified that direction warnings are in no revision message today. | 2026-12-03 |

All five questions are decided (D7 to D11).

## The agent-facing contract

### The mark (final: a string, D12)
```jsonc
"screens": [
  { "id": "cart",     "title": "Cart",     "file": "screens/cart.html",     "flow": "Checkout" },
  { "id": "shipping", "title": "Shipping", "file": "screens/shipping.html", "flow": "Checkout" },
  { "id": "payment",  "title": "Payment",  "file": "screens/payment.html",  "flow": "Checkout" },
  { "id": "done",     "title": "Done",     "file": "screens/done.html",     "flow": "Checkout" },
  { "id": "account",  "title": "Account",  "file": "screens/account.html" }
]
```
- `flow` is the flow's name, shown as the row's title. 1 to 40 characters after trimming, no control
  characters. Screens belong to the same flow when their names match after trimming, collapsing inner
  spaces and ignoring case; the row title uses the spelling of the first step.
- A flow has 2 to 20 steps (12 before Phase 4). Flows per canvas are bounded only by the 40-screen cap.
- The agent lists a flow's steps next to each other in `screens`, in step order.
- A direction never carries `flow`; the original of a direction group may (see "Flows and directions").

### Broken input (each degrades, with a warning the agent and the check can read)
| Case | What the wall does | Warning (code: sentence; final wording in the technical design §2.1, which names screens by id) |
|---|---|---|
| `flow` is not a string, empty, over 40 characters or has a control character | Screen is a normal row | `invalid-flow`: Screen "x" has a flow mark Design Chamber can't read, so it shows as a normal screen. |
| Only one screen carries a given flow name | Normal row | `flow-single-step`: Flow "Checkout" has only one screen, so it shows as a normal screen. Add the other steps or remove the mark. |
| More than 20 steps | First 20 form the flow; the rest are normal rows in their places | `flow-too-long`: Flow "Checkout" has 23 steps. Design Chamber shows the first 20 as the flow and the rest as normal screens. |
| A screen carries both `direction` and `flow` | The flow mark is ignored; the direction mark works as today | `flow-on-direction`: Screen "x" is a direction, so its flow mark is ignored. Put the flow mark on the original screen only. |
| Steps not next to each other in `screens` | Still one flow row, at the first step's place, steps in list order | `flow-split` (note): The steps of flow "Checkout" are not next to each other in screens. The wall draws them together where the first step is. |
| The steps share no viewport (each screen's `viewports` subset) | Every step is a normal row | `flow-no-shared-size`: The steps of flow "Checkout" have no device size in common, so they show as normal screens. |
| A step has directions (OQ1, v1 rule) | The flow shows as normal rows until the user keeps one; the step shows as its direction row | `flow-paused` (note): Flow "Checkout" shows as separate rows while "Payment" has directions. It comes back when the user keeps one. |
| A step's file is missing | The flow still draws; that step shows the existing "isn't written yet" board | none (the existing missing-file finding applies) |
| A duplicate id in `screens` | Existing rule: the later entry is hidden; its mark has no effect | existing warning |
| Unknown ids, "a screen in two flows" | Cannot happen with a per-screen name mark | none |

Every warning above must reach the agent with its sentence in the check output (today design.json
warnings reach the check only as a field name; that is not enough for this feature), and so in "Ask the agent
to fix", which is built from the check's findings. Not in the "send comments" message: direction warnings are
not there either (D15). The design-warnings band does not show `flow-paused`; the wall's paused line says it.

### Agent guidance (this task edits `rules/DESIGN-RULES.md`; exact wording in the technical design §7)
- `rules/DESIGN-RULES.md` wall layout paragraph gains one or two sentences: screens that are steps of
  one click-through flow get the same `flow` name and go in step order next to each other; the wall
  draws them as one row left to right. Options stay directions. A step with options shows the flow as
  separate rows until the user keeps one, so make options for a step before or after the flow, not
  inside it, unless the user asks.
- The design.json contract's `screens` row (`rules-doc.ts:382`) adds the `flow` key, the 2 to 12 step
  limit, the 40-character name, "never on a direction".
- "Check your work" adds: open the wall picture, confirm options sit side by side and each flow reads
  left to right in the order the brief describes; if not, fix the marks or the order in `screens` and
  check again.
- The built skill must stay under 20,000 characters; the additions fit in the ~1,900 left (target under
  700). A test fails the build if it goes over (existing cap test).

## What the user sees on the wall

### Full-screen page
- **Header** above the flow row, using the room direction rows already reserve: "Checkout · 4 steps",
  then **Show at** (the select of sizes every step shares; hidden when there is only one), then the row
  ⋯ menu.
- **Boards** on one line, left to right, all at the chosen size. Each label: "1 · Cart", "2 · Shipping".
  The size is in the header's Show at, not repeated per label. A long title truncates with the full text
  in the tooltip and the accessible name ("Step 2 of 4, Shipping").
- **Step arrows**: a small chevron centred in the gap between boards, in a muted host token colour,
  decorative (hidden from screen readers; the numbers carry the order). Drawn only between boards on the
  same line.
- **Default size**: the first size, in design.json viewport order, that every step shows at. The user's
  choice is remembered per design and per flow, like `directionViewport`, and falls back to the default
  when that size is gone.
- A flow row looks different from a direction row: numbers and arrows versus "Current, A, B" letters and
  Keep buttons. No Keep button on a flow.

### Rail (320 to 480 px)
- Same header; Show at gives up first when zoomed out, exactly like a direction header.
- Boards on **one long line**, left to right, numbered, as on the page (D8). Chevrons sit in the gaps when the
  zoom leaves room for them (at least 16 px of gap on screen) and hide otherwise; the numbers carry the order.
- After Fit, every step of the flow is on screen at once. A long flow makes Fit zoom far out for the whole wall,
  so labels may show only the step number (they start with it) and the header may hide until the user zooms in,
  as direction headers already do. A 6-step phone flow at 320 px keeps its numbered labels at Fit.

### Menus and controls on a flow row
- **Row ⋯** (header): Move up, Move down (the whole flow moves as one row), Move to trash is not here.
- **Each step's label ⋯**: Duplicate, Move to trash, a divider, Try 3 directions… (same reasons and
  limits as today; Try 3 directions on a step leads to the paused flow of OQ1).
- **Duplicate a step**: the copy lands right after the original and keeps the flow mark, so it becomes
  the next step ("Duplicated Shipping"). If that would make 13 steps, Duplicate is off with the reason
  "A flow holds up to 20 steps." (OQ5; 12 before Phase 4).
- **Trash a step**: the step leaves the flow; the rest renumber. If one step is left, the row becomes a
  normal row. Undo restores the step and the flow.
- **Drag** (full-screen page): pressing the first step's label drags the whole flow (D13); the drop line
  shows between rows as today; steps keep their order and land next to each other. Dragging a single
  step out of a flow is not offered in v1 (D5).

## Interactions that must keep working
| Interaction | Requirement |
|---|---|
| Comment pins | Pins show on the flow boards at the shown size. A comment made at another size stays in the Comments drawer; choosing it switches that flow's Show at to its size and shows the pin. Verified: direction rows do not do this today, so both row kinds get it. |
| Add a pin | Works on any written step at the shown size, in Edit mode. |
| Play mode | Links and `data-dc-goto` work as today: the clicked board swaps to the target screen. The flow layout does not change while playing. |
| + Screen ghost | Still after the last row. If the last row is a flow, the ask names the flow's last step as the screen the new one follows. Adding a step to a flow is a request to the agent through the ask box. |
| Move up / Move down / drag | Move the whole flow as one row; a normal row above or below jumps the whole flow. Refused-when-stale rules unchanged. |
| Keep this one | Unchanged for direction rows. Keeping a direction of a flow step puts the kept design into the step's file, so the step stays in the flow at the same number, and the flow row comes back. |
| Versions | Viewing or comparing a version keeps the current layout, flows included, with the version's files in the frames and menus hidden, as direction rows do today (D14). Restoring a version restores its marks. |
| Export | The ZIP and the exported design.json carry the marks unchanged; no new export behaviour. |
| Thumbnails | Unchanged (the design's list thumbnail). |
| Check cap (24 artboards) | Unchanged per artboard. The wall picture covers the whole wall; screens past the cap or not rendered appear as labelled placeholder boxes. |
| Hidden sizes (viewport toggles) | A flow row ignores the toggles and stays at its Show at size, as a direction row does today (verified). |
| Undo (Ctrl/⌘+Z) | Each flow-related hand action (move, duplicate, trash) is one slot, as today. |

## Flows and directions together (decided, OQ1 / D7)
- Options of one screen: directions, unchanged.
- A flow: flow marks.
- A flow step that has directions: the flow is **paused**: its steps show as normal rows in step order,
  and that step shows as its direction row, until the user keeps one. Then the flow row comes back,
  with the kept design in that step. The wall shows a muted line in the paused step's first row header,
  "Part of Checkout, shown as rows until you keep a direction." so the user is not surprised.
- Not in v1: options drawn under a step inside the flow row (see Out of Scope and OQ1).

## Part 3: the wall picture in the check

### What the agent gets
- Every `dc check <slug>` / `design_check` render run on a canvas writes one more PNG, the **wall
  picture** (`wall.png`), listed first in the CLI text output and the tool result, with one
  line saying what it is: "Wall: the whole canvas as the user sees it. Check that options sit side by
  side and flows read left to right."
- The picture shows the wall as the full-screen page lays it out: normal rows at every size, direction
  rows at their default size, flow rows at their default size, with the row headers, board labels, step
  numbers and direction letters drawn in. Not the rail layout. Not the user's own Show at choice (the
  check has no view state; it uses defaults).
- Each board is the artboard PNG the check already rendered, scaled down. Nothing is rendered twice.
- A board the check did not render (over the 24 cap, `--screen` left it out, timed out, not written yet)
  is a plain box of the right size labelled with its title and "Not checked" or "Not written yet".
- Size: the longest side is bounded so the picture stays readable and small (architect sets the numbers;
  reference: the system overview targets about 3 MP and caps memory). Labels must stay legible at the
  bound for a wall of 40 screens; when they cannot, the picture still lays out every row and the text
  output says "The wall is large, so labels are small in the wall picture."
- `--static` writes no wall picture. A page design (not a canvas) writes none.
- If the picture cannot be made (a PNG the composer refuses, a size bound), the run still succeeds with
  the per-artboard PNGs and one note finding: "The wall picture couldn't be made: <reason>."

### The service side
- The picture lives in the same run folder as the other PNGs, follows the same cleanup and last-writer
  rules, and is listed in `check.json` so the viewer could show it later (the viewer does not show it in
  v1).

## User Flow
1. The user asks for a checkout flow. The agent writes design.json with four screens marked
   `"flow": "Checkout"` in step order, then the HTML.
2. The wall shows "Checkout · 4 steps" with boards 1 to 4 left to right at Laptop, on one line on the page
   and on the rail. Steps not written yet show the "isn't written yet" board in their place.
3. The agent runs the check, opens the wall picture, sees the flow as one row, and reports back.
   - Branch: the picture shows four stacked rows. The agent reads the `flow-*` finding (for example
     `flow-no-shared-size`), fixes the marks, checks again.
4. The user picks Phone in Show at; every step switches to Phone; the choice is remembered.
5. The user drags the flow below "Account"; all four steps move together; Undo puts them back.
6. The user asks for options on Payment. The agent writes directions of `payment`. The flow pauses into
   rows; Payment shows as its direction row with the muted "Part of Checkout" line. The user keeps B; the
   flow row returns with B as step 3.
7. The user trashes Shipping; the flow renumbers to 3 steps. Undo restores it.
8. Empty and edge branches: a canvas with no screens shows the existing empty state; a flow whose every
   step is unwritten still draws its row of placeholder boards; design.json unreadable shows the
   existing error and no flows.

## Roles & Access
- **The OpenChamber user**: sees flow rows, picks Show at, moves a whole flow, duplicates or trashes a
  step, comments, plays. Cannot change membership or step order by hand in v1; asks the agent instead.
- **The chat agent**: the only writer of flow marks. Reads warnings in the check and in revision
  messages. Gets the wall picture from the check. Must re-read design.json before writing it (existing
  rule), since the user's moves rewrite `screens`.
- **An untrusted design** (sandboxed iframe): gains nothing. It cannot read or set flow marks, the Show
  at choice, or the wall picture. Play-mode navigation keeps its current checks.
- **First run / no designs folder / changed designs folder**: nothing flow-specific. The remembered Show
  at choice is per design in view state, so a changed root shows defaults for designs it has not seen.

## Edge Cases
- One-step flow: a normal row plus `flow-single-step`.
- Empty flow (a name used by no screen): impossible with per-screen marks.
- A flow of 12 steps at 1440 px wide on the page: one long line; Fit zooms out; header stays on screen.
- A flow of 21+ steps: first 20 in the row, the rest normal rows, `flow-too-long`.
- Two flows with names that differ only in case or spacing: one flow (D1 grouping rule), titled with the
  first step's spelling.
- Steps scattered through `screens`: drawn together at the first step; the next user reorder writes them
  contiguously; `flow-split` note.
- A step limited to Phone and another to Laptop: no shared size, normal rows, warning.
- The remembered Show at size is removed by the agent: falls back to the default.
- The agent rewrites design.json mid-drag or mid-duplicate: the existing stale-list refusal and refresh.
- The agent renames a flow: the remembered Show at for the old name is dropped; the new flow uses the
  default.
- Duplicate at 40 screens or at 20 steps: off with the reason.
- Trash the last-but-one step: the flow becomes a normal row; Undo restores the flow.
- Keep a direction on a paused flow, then Undo: the flow pauses again with the direction row back.
- Viewing an old version that has no flow marks: plain rows, as before the feature.
- A newer design.json opened by an older Design Chamber: unknown key ignored, rows stack; nothing lost
  (the owner of a key keeps it, existing rule).
- Check with `--screen cart`: the wall picture still shows every row, other steps as "Not checked".
- Check where Chrome is missing: no render, no wall picture, the existing "no browser" path.
- Very tall screens: boards are the artboard size, not the page height, so the picture stays bounded.

## Security & Abuse
- **Who must not see or do this**: guest iframes must not learn flow names, Show at choices or the wall
  picture path; nothing about this feature crosses the guest bridge.
- **Untrusted text**: the flow name is agent-written. It is shown as text only in host chrome (never as
  HTML), capped at 40 characters, control characters rejected, and drawn into the wall picture as glyphs.
  Bidirectional control characters are rejected too, so a name cannot reverse the label around it.
- **Resource abuse**: a hostile design.json with 40 screens at the largest allowed viewports must not
  make the wall picture exhaust memory or disk: the picture has a pixel cap enforced before any buffer is
  allocated (the existing stitcher's bounds are the model). Grouping is linear in the screen count.
- **Paths**: the wall picture is written only inside the run folder under `<design>/.chamber/check/`,
  through the existing contained output path, never following links. No new route, no new file outside
  `.chamber/`.
- **Token**: no new route is needed; if the architect adds one (for example to serve the picture to the
  viewer later), it checks the bearer token and contains its path like every route.
- **Sensitive data**: none new. The picture contains the design's own pixels, which already sit in the
  same folder as PNGs.

## Sandbox, Path & File Safety
- No change to the iframe sandbox, CSP or the srcdoc feed. Flow rows reuse existing artboard frames.
- Filesystem writes: the screen-list writes (reorder, duplicate, trash) keep their existing stamp,
  atomic write and containment; duplicate now also copies the flow mark. The check writes one more PNG
  in its existing run folder.

## Data Requirements
- design.json: one optional per-screen flow name (agent-owned). Carried by every existing screen-list
  write; added to the copy on Duplicate.
- View state per design: the chosen size per flow (by normalised flow name), like
  `directionViewport`. Not sensitive.
- `check.json`: a reference to the wall picture and any `flow-*` findings with their sentences.
- Warnings: the new `flow-*` codes with plain sentences, surfaced to the agent.

## Acceptance Criteria
**Contract and parsing**
- [ ] Four screens with the same `flow` name in `screens` order are one flow with steps 1 to 4 in that order.
- [ ] Names that differ only in case or spacing form one flow titled with the first step's spelling.
- [ ] Each broken case in the "Broken input" table produces its fallback and its warning code and sentence; a test per row.
- [ ] A screen with both `direction` and `flow` keeps its direction behaviour and warns `flow-on-direction`.
- [ ] An older design.json with no `flow` keys lays out byte-for-byte as before.

**Wall, page**
- [ ] A flow draws as one line at one size with the header "<Name> · N steps", labels "1 · Title", chevrons between boards.
- [ ] Show at lists only sizes every step shares, defaults to the first in viewport order, is remembered per design and flow, and falls back when the size is gone; hidden when only one size exists.
- [ ] A step not written yet shows the "isn't written yet" board in its numbered place.
- [ ] Header and labels never overlap the row above at any zoom the wall allows (same rule as direction rows).

**Wall, rail (320 and 480 px)**
- [ ] Steps on one line, numbered; chevrons show only where the gap on screen is at least 16 px; after Fit every step of the flow is on screen, and a 6-step phone flow at 320 px shows its step numbers.
- [ ] Header gives up Show at before it overlaps, then hides, as direction headers do.

**Interactions**
- [ ] Drag (first step's label, page) or Move up/down (header ⋯) moves all steps together and keeps their order; the notice reads "Moved the Checkout flow above …"; Undo restores.
- [ ] Duplicate on a step puts a copy right after it, in the same flow; off at 20 steps or 40 screens with the reason.
- [ ] Trash on a step renumbers the rest; at one step left the row is a normal row; Undo restores the flow.
- [ ] Pins show on flow boards; picking a comment made at another size switches that flow's (or direction row's) Show at.
- [ ] Play mode links work inside a flow row as they do on normal rows.
- [ ] A step with directions pauses the flow into rows with the muted line; Keep brings the flow back with the kept design in that step; Undo pauses it again.
- [ ] Viewing a version keeps the current layout with the version's files, menus hidden (D14); restoring it restores its marks.
- [ ] Export ZIP's design.json carries the marks unchanged.
- [ ] Light and dark, page and rail: only host theme tokens, no raw colours.

**Check and wall picture**
- [ ] A canvas render check writes the wall picture, lists it first in CLI and tool output with its one-line explanation, and references it in `check.json`.
- [ ] The picture matches the page layout's rows, headers, numbers and letters, with defaults for Show at.
- [ ] Boards not rendered show as labelled placeholder boxes; `--screen` keeps every row.
- [ ] A 40-screen canvas at the largest viewports stays within the pixel cap and the run's time budget.
- [ ] `--static` and page designs write no wall picture; a failure to make it is one note, not a failed run.
- [ ] Every `flow-*` warning reaches the check output with its sentence.

**Guidance**
- [ ] RULES.md contract, DESIGN-RULES wall paragraph and the skill describe the mark, limits and the "look at the wall picture" step; the built skill stays under 20,000 characters (test).
- [ ] No em dash in any new string (existing test).

## Out of Scope
- Options drawn under a step inside a flow row (OQ1 alternative).
- Moving a single step into, out of, or within a flow by hand (D5).
- Arrows drawn from the actual prototype links between screens.
- A "play through the flow" mode that pans to the next board on click.
- Showing the wall picture in the viewer.
- Several flows on one row, branching flows, or flows that share a step.
- A per-flow "+ Step" board.

## Questions for the user
All answered on 2026-12-03; see Decisions D7 to D11.

## Open Questions
Decided (2026-12-03, the user):
- **OQ1 Decided:** a step with directions pauses the flow into separate rows until the user keeps one (D7).
- **OQ2 Decided:** the rail shows a flow as one long line, not two per line (D8).
- **OQ3 Decided:** the user moves a whole flow only; membership and order are agent-only (D9).
- **OQ4 Decided:** 12 steps, one line (D10).
- **OQ5 Decided:** Duplicate on a step joins the flow as the next step (D11).
- **Rules ownership Decided:** this task may edit `rules/DESIGN-RULES.md`, within the skill's 20,000-character cap.
- **Architect items Decided** in the technical design: the mark is a string (D12); comment-at-another-size is new
  for both row kinds; hidden sizes are ignored by grouped rows; the picture is `wall.png` in the run folder,
  ≤ 4096 px a side and ≤ 8 MP; flow warnings reach the check as a `design-json-flow` finding with the sentence.

Still open: one item, in the technical design §16 (moving a step by hand while its flow is paused; recommended:
allow it in v1).

## Handoff
Questions answered; technical design written (`documentation/specs/flow-rows-technical.md`, work packages in
its §14). Complexity: **L** (split: contracts; parsing; row plan and layout; screen ops; check findings and
wall picture; guidance; wall UI).
