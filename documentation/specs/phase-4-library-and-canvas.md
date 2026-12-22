# Feature Specification: Phase 4, library types and the free design canvas (V1, V2, V3)

Status: requirement spec (product-specialist, 2026-12-19), on branch `feat/phase-3`. Phase 3 ships first; Phase 4 is
built in slices after it (owner decision). Roadmap items V1, V2 and V3 of the review page
(`/home/sam/Documents/Designs/design-chamber-review/index.html`, Phase 4 block). V4 Data and V5 Whiteboard have their
own specs; this one only sets what the library needs from them. The technical design comes next (architect). No
schemas, component names or technology choices here: where a sentence sounds like one, it is a product need and the
architect decides how.

Owner decisions this spec builds on (fixed, not re-asked), from `documentation/specs/phase-4-claude-native-notes.md`
and the task brief, 2026-12-19:
- Free-moving design canvas: **the user's positions win**, and **Tidy up** brings the agent's layout back.
- Phase 3 first, then Phase 4 in slices. Local only: sharing and live collaboration are Phase 5.5.
- The architect may recommend an MIT-licensed library if it saves months.
- The owner's standing bar: as close to Claude's native artifacts as possible, then above and beyond.
- Design systems audit answers (`phase-4-design-systems-audit.md` §15): Q1 warnings for a font the system lacks and
  for a hardcoded colour equal to a token, notes for spacing, radius and type-scale misses; Q2 one update sheet, a tick
  per design, all ticked, one Apply, one Undo, overrides kept; Q3 no multi-brand in Phase 4, skipped themes named in a
  notice; Q4 an out-of-date badge in the systems list; Q5 duplicate a system later.

## Sources

Every claim about Claude's product below carries one of these ids. A claim with none of them is marked
**(unverified)**.

| Id | Source | Fetched |
|---|---|---|
| N | The owner's research notes, `documentation/specs/phase-4-claude-native-notes.md` (N§2 Whiteboards, N§3 Design, N§4 Design Systems) | 2026-12-19 |
| S | The owner's screenshot of Claude's library, as described in the task brief: a "Your library" page, tabs Recents, Artifacts, Chats, Scheduled; a Type filter; a grid/list toggle; a "Make something new" row of type tiles (Docs, Slides, Sheets, Design, Data, Whiteboard, Make your own, +); artifact cards with "Opened 14m ago" | 2026-12-19 |
| C1 | Claude Help Center, "Get started with Claude Design", https://support.claude.com/en/articles/14604416-get-started-with-claude-design | 2026-12-19 |
| C2 | Claude Help Center, "Set up your design system in Claude Design" (as quoted in the audit) | 2026-12-19 |
| C3 | Claude Help Center, "What are artifacts and how do I use them?", https://support.claude.com/en/articles/17153992-what-are-artifacts-and-how-do-i-use-them | 2026-12-19 |
| R1 | Review page, Phase 4 block | 2026-12-19 |

## Overview

Design Chamber is becoming an artifact manager (BRIEF north star). Phase 4 gives the library real **types** with a
"Make something new" row, turns the canvas wall into a **free-moving, infinite design canvas** where the user can
arrange, annotate and edit by hand while the agent stays the author, and closes the **design system** gaps that the
audit and Claude's Design Systems type show.

| Item | What | Persona it serves first |
|---|---|---|
| V1 | Library types: type tiles, Type filter, a type mark on every card, how a type joins the library | the OpenChamber user |
| V2 | Free design canvas: move and resize boards, walls (Claude's "pages"), notes and sections, sizes, hand editing panels, destinations, link cards | the OpenChamber user, with the agent kept informed |
| V3 | Design systems: the audit's eight items plus the parts of Claude's Design Systems type ours lacks | both |

## What exists today (verified in code and docs)

- **Library** (`documentation/pages/library.md`, `full-screen-page.md`): tabs **All / Canvases / Pages / Systems** on the
  page, **All / Canvases / Pages** on the rail; a System filter; Sort Updated / Created / Title; Tiles / List on the page,
  Titles on the rail; a projects and folders sidebar; **New ▾** with **Canvas…** ("several screens") and **Page…** ("one
  HTML page") (`src/ui/page/library-view.ts:129-130`, `src/ui/rail/list-view.ts:153-154`); systems are library items on
  the page and a pinned entry on the rail. Remembered per surface in `host.storage`.
- **Kinds.** `design.json` `kind: "page" | "canvas"`, old `"artifact"` reads as page (`src/shared/design-json.ts`).
  Design systems live in `_systems/<id>/` or a repo, not in `design.json`.
- **Wall layout** is computed, never stored: plain screens as rows (one artboard per viewport), direction rows, flow rows
  and row marks, in `screens` order (`src/shared/wall-rows.ts`, `src/guest/camera.ts` `layoutWall`). The rail draws
  directions and rows 2 per line. View state per design (camera, hidden sizes, Show at per group) is in `host.storage`
  under `view:<slug>`, not in the design.
- **Limits** (`src/shared/limits.ts`): 40 screens (`SCREENS_MAX`), 8 viewports, widths 200 to 3840, heights 200 to
  4320, 12 per row or flow, 500 comments. System: 400 files, 100 MB, fonts 5 MB, images 10 MB, documents 20 MB, usage
  notes 500 characters, 50 notes.
- **Hand edits** today: text edits, the four screen actions (reorder, duplicate, trash, keep a direction), Tweaks saved to
  `tokens.css`, each with a version first, a stale-file refusal and Undo; the next message to the linked chat lists them
  (BRIEF 2026-11-11).
- **Play mode** on the wall: links to `*.html` and `[data-dc-goto]` swap an artboard to another screen.
- **Design systems** (`documentation/pages/design-systems.md`): per-token, per-style and per-component usage notes (500
  characters); overview plus up to 50 notes, patterns and brand entries rendered as markdown; Assets with Icons and
  "Fonts and source files"; clicking a board entry selects it in the panel and puts its name in the ask bar; Looks good /
  Needs work per section; a global default system and per-project pins; Draft and Ready.
- **Phase 3 (being built)**: PNG and PDF export with a whole-wall picture laid out like the page, Present on page, rail and
  phone in wall order with pins, PPTX, handoff, references (`documentation/specs/phase-3-ways-out.md`).

### Conflicts to clear

1. **`row-marks.md` R19 says "Free x/y placement is not built"**, and its Out of Scope gives four reasons: collision and
   overlap rules, the rail's Fit, every move, undo and stale-list op, and that the agent cannot see positions it writes.
   The owner's 2026-12-19 decision overrides R19. This spec turns each reason into a requirement (V2 "Rules for
   positions", "Fit and the rail", "What the agent sees"). The architect records the reversal in `docs/SPEC.md`.
2. **Who owns the canvas.** BRIEF 2026-11-11: the screen list belongs to the agent and its later write wins. Positions are
   new, **user-owned** data: the agent's write never moves a board the user placed. This is the one place in Design
   Chamber where the user's state beats the agent's; the agent is told so.
3. **The word "page".** Claude Design's canvas has **Pages** (N§3). In Design Chamber a **page** is already a kind of design
   (a single HTML page). Using "page" for both would break the glossary. Question 2 asks the owner; this spec writes
   **wall** for the recommended name.
4. **The 40-screen cap.** Walls invite bigger canvases (`speakappi-admin-users-canvas` already lists 53 screens, 13
   hidden, per `row-marks.md`). Question 3.
5. **Library tabs.** Four kind tabs plus Data and Whiteboard would be six; the rail has no room. V1 replaces the kind tabs
   with a **Type** filter (D-L2). Remembered `list-tab:*` values must map onto it.
6. **Design system limits** are below Claude's (N§4: 4,080 files, 256 MB per system, 32 MB per file). Question 5.

## Glossary additions (proposed; AGENTS.md is updated by the main agent)

- **type**: what kind of artifact an item is (canvas, page, design system, and later data, whiteboard). Replaces "kind"
  in anything a user reads.
- **wall**: one named space of a canvas holding boards (Claude's "page"; pending question 2).
- **board**: anything placed on a wall: an artboard, a note, a sticky, a section, a link card.
- **arranged**: a board the user has moved or resized by hand; its position is the user's.
- **agent layout**: where the wall puts a board from the agent's marks and `screens` order (today's layout).
- **note** (canvas): a title note above a group of boards. **sticky**: a small coloured note. Distinct from a comment pin.
- **section**: a titled frame that holds boards and moves them together.
- **link card**: another design shown live on the wall.
- **destination**: a link from an element of one artboard to another artboard, for click-through.

---

## V1. Library types and the New menu

### Problem and persona
The library knows two kinds and lists systems beside them. Phase 4 adds Data and Whiteboard, and the North star says
more will follow. The OpenChamber user needs to see at a glance what each item is, start any type in one step, and
filter by type, on the full-screen page and in a 320 px rail. The chat agent needs one rule for how a new type of
folder is recognised, so it never invents its own.

### User stories
- As the OpenChamber user, I want a "Make something new" row of type tiles, so I start a canvas, page, design system,
  dashboard or whiteboard in one click.
- As the OpenChamber user, I want a type mark on every card and row, so a mixed library reads at a glance.
- As the OpenChamber user, I want to filter by type, so I can see only whiteboards.
- As the OpenChamber user, I want to sort by when I last opened something, so what I was just working on is first.
- As the chat agent, I want a single documented way to say what type a folder is, so the library shows my work right.
- As the OpenChamber user with an older or newer Design Chamber, I want an item of a type my version doesn't know to
  show as a card that says so, never vanish and never break the list.

### Types and what each supports (the registration need)
Every artifact is a folder under the Designs root (or a system's home) with a contract file that **declares its type**.
How the type is declared (`design.json` `kind`, a sibling contract) is the architect's choice. The product needs are:

1. **One declaration per folder.** A folder has exactly one type. The old `"artifact"` keeps reading as page.
2. **Unknown type.** A folder whose declared type this build doesn't know shows a card with a neutral mark, its title if
   readable, and "Made with a newer Design Chamber. Update to open it." Its ⋯ has **Reveal in folder** and **Copy path**
   only. It is never moved, rewritten, imported as a loose file or put in trash by Design Chamber.
3. **Unreadable declaration.** Today's unreadable-design card and sentence; the type mark reads "Unknown".
4. **Every type states, for the library and every shared tool, whether it takes part.** The matrix below is the
   requirement; each new type's spec fills its column before it ships.

| Shared capability | Canvas | Page | Design system | Data (V4) | Whiteboard (V5) |
|---|---|---|---|---|---|
| Type tile and New entry | yes | yes | yes | its spec | its spec |
| Thumbnail on the card | yes | yes | colour plate (today) | its spec | its spec |
| Projects and folders | yes | yes | project only (today) | its spec | its spec |
| Linked chat, Continue in chat | yes | yes | yes | its spec | its spec |
| Versions | yes | yes | yes | its spec | its spec |
| Comment pins | yes | yes | board comments | its spec | its spec |
| Checks badge | yes | yes | system checks | its spec | its spec |
| Phase 3 exports, Present, handoff | yes | yes | token export only | its spec | its spec |
| Uses a design system | yes | yes | n/a | its spec | its spec |
| Opens on rail, page, phone | all three | all three | all three | its spec | its spec |

A type that says "no" to a row hides that control; it never shows a control that fails.

5. **Type identity in the UI.** Each type has: a name (singular and plural: "Canvas, Canvases"), a mark (icon from the
   host kit's set or ours, drawn in host tokens, never colour alone), a one-line hint for its tile, and the New action.
6. **The agent's side.** The rules and skill list the types the installed Design Chamber knows, with one line each on
   when to pick it. A type this build doesn't support is never offered to the agent.

### What the user sees: full-screen page
**Header.** Title with the count line ("31 items: 24 designs, 4 systems, 3 whiteboards", following the scope), then
**Design systems**, **Settings**, **New ▾**. New ▾ lists every type with its hint: **Canvas…** ("several screens"),
**Page…** ("one HTML page"), **Design system…** ("colours, type and components"), then Data and Whiteboard once their
slices ship, then **Something else…** ("describe it, the agent picks the type").

**"Make something new" row** (S, page only):
- Sits above the toolbar in All and in each type view, one tile per type in New ▾ order plus **Something else**. A tile
  is a 120 px wide button with the type's mark, its name and its hint as the second line. The row scrolls sideways at
  narrow widths with a visible edge fade; never wraps under 900 px.
- A tile opens that type's New dialog (Canvas and Page open today's New dialog with the type set; Design system opens
  today's New design system sheet; Something else opens the New dialog with a brief and no type, and the request asks the
  agent to choose the type and say why). Step budget: tile, brief, Create = 3 steps (today's New ▾ path is also 3).
- **Hide** (a small text button at the row's end) folds the row to one line "Make something new" with **Show**;
  remembered per surface (`library-make-row:page`). In a folder or project scope the row stays; the New dialog prefills
  that folder or project, as today.
- With a Type filter set, the row keeps every tile; the matching one is marked current.
- Keyboard: the row is one tab stop, arrow keys move between tiles, Enter opens. Each tile's accessible name is "New
  canvas, several screens".

**Toolbar.** Search, **Type** (a select: All types, then each type with its count; replaces the kind tabs, D-L2),
**System**, **Sort** (Updated, **Opened**, Created, Title), Tiles / List. The Type value is remembered
(`list-type:page`); a remembered old tab maps: All to All types, Canvases to Canvas, Pages to Page, Systems to Design
system.

**Cards and rows.** Every card shows its type mark at the top left of the thumbnail on a tone plate (host tokens), with the
type name in the tooltip and in the accessible name ("Checkout, canvas, updated 2 hr. ago"). The second line today reads
the kind; it reads the type name. List view gains a narrow **Type** column with the mark and name. The time line shows
the sort's time: "Updated 2 hr. ago", or "Opened 14 min. ago" when Sort is Opened (S shows "Opened 14m ago").

**Opened.** Design Chamber records when the user last opened each item on this machine (any surface). It is view state,
never written into the design. An item never opened sorts by Updated after the opened ones and reads "Not opened yet".

### What the user sees: rail (320 to 480 px)
- No tile row (no room for it to earn its space). **New ▾** in the header lists the same types and Something else.
- The Filters area's kind choice becomes **Type** with the same list; Sort gains Opened.
- Rows show the type mark before the title (16 px, host tokens) and the type name in the accessible name. At 320 px the
  mark stays and the time line may truncate first.
- The rail keeps listing designs only, with the pinned **Design systems, N** entry (owner decision 2026-11-22). Data and
  Whiteboard rows list in the rail with designs when their specs say they open on the rail.

### What the user sees: phone
As the rail. New ▾ lists the types; a type whose spec says it cannot be made on a phone is listed off with its reason.

### States
| State | What the user sees |
|---|---|
| First run, no Designs folder yet | Today's first-run state; the tile row is the empty state: "Nothing here yet. Start something new, or type /design in any chat." with the tiles under it |
| Loading | Tile row draws at once (static); grid skeletons as today; Type counts show "…" until loaded |
| Type filter with no items | "No whiteboards yet." with that type's tile as the button; Clear filters when other filters also apply |
| Type filter in a folder holding none of that type | "No whiteboards in Q4 launch." with **Show all whiteboards** |
| Unknown-type item | Card as above; Type filter lists it under "Other (1)" |
| Systems list failed | Today's sentence; Type count for systems reads "?" and the systems tile still opens the sheet |
| A type's slice not shipped | No tile, no New entry, no Type option |
| Something else sent while the service is down | Today's New dialog error, brief kept |

### Rules
- Type order everywhere: Canvas, Page, Design system, Data, Whiteboard, then any later type, then Other.
- The tile row never shows a type the build cannot make.
- Counts follow scope, search and System filter (today's rule), across all types.
- The System filter applies to every type that uses a system; a type that doesn't is hidden by any System value except
  All systems, and the no-matches sentence says so ("Whiteboards don't use design systems.").

### What the agent sees and does
- The rules and the skill gain a short "types" list with when to use each (canvas for several screens, page for one
  page, a system via `/design-system`, Data and Whiteboard per their specs). The skill stays under its 20,000-character
  cap (existing test); net growth target under 400 characters.
- **Something else**: the request names the types available and asks the agent to pick one, say which in one line, and
  write that type's contract.
- An agent that writes a type the installed build doesn't know gets the unknown-type card, and the check (where the type
  has one) says "This Design Chamber doesn't know the type "x". Use canvas or page."

### Parity and beyond (V1)
- **Claude (sourced):** a library page called "Your library" with tabs, Artifacts among them (C3, S); start a new artifact
  from a template in the Artifacts tab (C3); templates Docs, Slides, Design, Data, Sheets, Whiteboards, Motion (C3); a
  "Make something new" row of type tiles including "Make your own" and "+", a Type filter, grid/list, cards with "Opened
  14m ago" (S). What "Make your own" and "+" do is **(unverified)**.
- **After V1:** tile row, Type filter, type marks, grid/list, Opened sort and time. Parity for the types Design Chamber
  has. Docs, Slides, Sheets and Motion are not types here (Slides is covered by Phase 3's deck guidance and PPTX).
- **Beyond:** projects and folders as a sidebar, the System filter, search, a type mark readable without colour, an
  unknown-type card that never loses work, the rail and phone library, and Something else that lets the agent choose.
- **Not matched, on purpose:** Recents, Chats and Scheduled tabs (OpenChamber owns chats and schedules; Opened sort covers
  recents).

### Acceptance criteria (V1)
- [ ] The page shows the tile row with Canvas, Page, Design system and Something else (plus Data and Whiteboard once
      shipped); each tile opens its New flow with the type set; tile, brief, Create is 3 steps.
- [ ] Hide folds the row and is remembered per surface; Show brings it back.
- [ ] The Type select replaces the kind tabs on the page and the kind choice on the rail; a remembered old tab value maps
      as listed; counts follow scope, search and System filter.
- [ ] Every card, List row and rail row shows its type mark with the type name in the tooltip and accessible name.
- [ ] Sort Opened orders by last opened on this machine, items never opened last by Updated, with "Opened … ago" /
      "Not opened yet".
- [ ] A folder declaring an unknown type shows the unknown-type card with Reveal and Copy path only; Design Chamber never
      writes, moves, imports or trashes it (test on a scratch root).
- [ ] Something else sends a request that lists the available types and asks the agent to pick one.
- [ ] Rail 320 and 480 px, page 1400 px, phone 390 px, light and dark: tile row, marks and select use host tokens only;
      no horizontal scroll except the tile row's own.
- [ ] The tile row is one tab stop with arrow-key movement and named tiles.
- [ ] The skill size test passes with the types list in it.

---

## V2. The free design canvas

### Problem and persona
The wall is the agent's layout: rows in `screens` order, flows, directions and rows from marks. It is good for reading
the agent's work and poor for the user's own thinking: they can't put the phone screen under the laptop one, gather the
screens they are worried about, write a title over a group, or fix a colour without a chat turn. Claude Design's canvas
lets the user do all of that (N§3, C1). The OpenChamber user wants to arrange and edit by hand; the chat agent must keep
authoring and must always know what the user changed, so neither undoes the other.

### User stories
- As the OpenChamber user, I want to drag any board anywhere on an endless wall and have it stay there, so the wall
  reads the way I think.
- As the OpenChamber user, I want Tidy up to bring back the agent's layout, for some boards or all, so arranging is never
  a one-way door.
- As the OpenChamber user, I want new screens the agent adds to land somewhere sensible without moving what I placed.
- As the OpenChamber user, I want several walls in one canvas, so a big product is split into areas.
- As the OpenChamber user, I want title notes, stickies and sections beside boards, so the wall explains itself.
- As the OpenChamber user, I want fixed, responsive and print sizes, so I design a poster, a page and a letter on one wall.
- As the OpenChamber user, I want to select an element and change its look, see its layers and its CSS, copy one
  element's look onto another, and replace a picture, without waiting for a chat turn.
- As the OpenChamber user, I want to link a button to another artboard and play the flow in place.
- As the OpenChamber user, I want to find and replace words across a wall or the whole canvas.
- As the OpenChamber user, I want another design shown live on my wall as a link card.
- As the chat agent, I want to be told what the user moved, edited and replaced, and to see the wall as the user sees it,
  so my next change respects their work.

### Shape of the canvas (requirements)
**Board types on a wall:** artboards (a screen at a size), notes, stickies, sections, link cards, and (slice C-7) shapes,
arrows, tables and pencil strokes shared with the Whiteboard type.

**Walls** (Claude's pages, N§3; name pending question 2):
- A canvas has one wall named "Main" until the user adds one. A wall strip sits under the toolbar on the page: wall names
  as segmented buttons, **+** to add, each with a ⋯: **Rename**, **Duplicate**, **Move left**, **Move right**, **Delete
  wall…**. Drag reorders on the page. Rail: a **Wall** select in the header's second row; its ⋯ holds the same entries.
- A screen lives on exactly one wall. **Move to wall…** on a board's ⋯ (and on a selection) moves it; flows, rows and
  direction groups move as a whole (a group never spans walls).
- Duplicate wall copies the arranged positions, notes, stickies and sections, and the screens on it as new screens
  (Phase 2 duplicate rules: `<id>-copy`, cap applies); if the cap would be passed it is refused with the cap sentence and
  nothing is copied.
- Delete wall: confirm names what goes ("Admin has 6 screens and 3 notes. The screens go to the trash.") with **Move them
  to Main instead** as the second button. Undo for 30 minutes like screen trash. The last wall cannot be deleted.
- Names: 1 to 40 characters, unique ignoring case, same refused characters as flow names; at most 20 walls per canvas.
- Agent walls: the agent can assign screens to walls and name walls in its contract; the user's rename wins over the
  agent's name for that wall (the agent is told).
- Present, Phase 3 exports and the check act on **the open wall** by default, with "All walls" as a choice where the
  sheet has a What field. Present's sequence: the open wall's screens in agent order; Include other walls (off).
- Deep link: a chat card or mention may open a canvas on a named wall.

**Positions** (the owner's rule):
- Every board starts at its **agent layout** position (today's rows, flows, directions, row marks; the rail's 2-per-line
  grids only on the rail, see "Fit and the rail").
- Dragging a board (page) or moving it with the keyboard (Alt+arrows on a selected board: 1 px, Shift 10 px, the C1
  keyboard model) makes it **arranged**. An arranged board stays where the user put it across reloads, agent turns,
  restarts and on every surface.
- Grouped rows: a flow, row or direction group moves as one unit by its header. A member board can be pulled out on its
  own; it becomes arranged, shows a small tag above its label ("Checkout · step 2", "Home row", "Pricing · B") and the
  group's header stays with the rest. Keep this one, Show at and the group's ⋯ keep working; a pulled-out member is still
  part of its group for Present, exports and the check.
- A plain screen's artboards (one per size) start side by side and can each move on their own.
- **New boards** (a screen the agent adds, a size added, a direction made) with no position go where the agent layout puts
  them **if that spot is free**; otherwise into a "new" lane right of the arranged area, top aligned, never overlapping an
  arranged board. A muted **New** chip shows on such a board until the user moves it, selects it or presses Tidy up.
- **Overlap.** The user may overlap boards on purpose. Agent-placed boards never land on top of user-placed ones.
- **Resize.** Responsive artboards resize by their right and bottom edges (below). Notes, stickies and sections resize by
  their handles. Fixed and print artboards do not resize; their ⋯ offers **Change size…**.
- **Lock** (Shift+Ctrl/⌘+L, N§2 shortcut, and the ⋯): a locked board can't be moved, resized or deleted by hand, shows a
  lock mark on hover, and is skipped by Tidy up. Unlock from its ⋯.
- **Snap and guides:** while dragging, edges and centres snap to nearby boards and an 8 px grid, with a guide line; hold
  Ctrl/⌘ to drag without snapping. **Hold Alt** with a board selected and the pointer on another: distance lines in px
  between them (N§3).
- **Align and distribute** for a selection of two or more boards: left, centre, right, top, middle, bottom; distribute
  horizontally and vertically. A toolbar over the selection on the page; ⋯ on the rail.
- **Multi-select:** Shift+click, a drag box on empty wall, Ctrl/⌘+A selects all boards on the wall.
- **Group boards** (Ctrl/⌘+G, Ctrl/⌘+Shift+G to ungroup; C1): selected boards move together; a group is user layout only
  and never changes marks.
- **Minimap** (beyond Claude, R1): a small overview at the bottom right of the page showing every board as a block and
  the view as a frame; drag the frame to pan; click to jump; **Hide** remembered per surface. Not on the rail below 400 px.
- **Limits** (product bounds; architect sets exact numbers): boards may sit anywhere within a large fixed world (at least
  200,000 px each way); at most 3,000 boards per canvas across walls (the N§2 board limit); pan and zoom stay smooth with
  40 artboards and 500 notes on one wall.

**Tidy up** (the owner's rule):
- With nothing selected, **Tidy up** (wall toolbar, ⋯, right-click on empty wall) puts every unlocked board on the open
  wall back at its agent layout position, clears the New chips, and leaves notes, stickies and sections the user made in
  their places (they have no agent position). Notice: "Back to the agent's layout. 2 locked boards stayed put." with
  **Undo** for 30 minutes (one undo slot, Ctrl/⌘+Z).
- With a selection, **Tidy up** (right-click, selection toolbar) puts only those boards back.
- Tidy up never changes the agent's marks, the screen list or any file other than the positions.
- On a wall with nothing arranged, Tidy up is off: "Everything is already where the agent put it."

**Fit and the rail.**
- **Fit** (Shift+1, Ctrl/⌘+0 per C1) fits every board on the open wall, arranged or not. **Fit selection** (Shift+2).
- The rail shows the same arranged positions as the page, scaled to fit. Until a wall has an arranged board, the rail
  keeps today's compact agent layout (2 per line for directions and rows); once arranged, both surfaces show one layout.
  (Rail drag is not offered: D-C4.)
- Phone: view, pan, zoom, select, comment, Present. No moving, resizing or hand styling (D-C5).

### Notes, stickies and sections (slice C-2)
- **Note** (N§3 "big title notes above groups"): a text board with a heading size and optional body, no background.
  Created by **N**, or **Add note** on the wall's right-click and the toolbar's **+ Add** menu, placed at the pointer or
  the view's centre. Double-click to edit; bold, italic, code, links and lists (N§2 text features). 2,000 characters.
- **Sticky**: a coloured square, the N§2 palette names (yellow, orange, pink, green, blue, purple, gray), drawn from host
  tokens mixed with the colour so text contrast stays at least 4.5:1 in light and dark. 500 characters. **S** key.
- **Section** (N§3 "sections"): a titled frame. Boards dropped inside it belong to it and move with it; dragging a board
  out leaves it. **Shift+S** or from a selection, **Wrap in section**. Sections cannot nest in v1.
- **Arrows** between boards (R1 "notes or arrows beside boards"): from a board's edge handle to another board; they
  follow when either moves; a label; straight or right-angle. Arrows are drawing only; they never become destinations.
- Who writes them: the user, and the agent through its contract (for example title notes above its rows). A note the user
  edited is the user's: the agent's later write to it is ignored and the check notes it.
- Comment pins stay on artboards only; a note is already text. A sticky can be turned into a comment pin on the artboard
  it overlaps (**Make a comment**), which moves its text into a comment and removes the sticky.

### Artboard sizes (slice C-4)
- **Fixed sizes**: today's viewports plus a preset list when adding a size: Phone 390×844, Tablet 834×1194, Laptop
  1280×800, Desktop 1440×900, Social post 1080×1080, Story 1080×1920, Poster A3 portrait, Slide 1920×1080 (Phase 3's
  deck size), and Custom (width and height in today's bounds).
- **Responsive** (N§3 "responsive page artboards, 1280 to 1440 wide, adapting to phone width"): a board marked responsive
  can be dragged wider or narrower between 320 and 1920 px; the screen reflows live; its label reads "Home · 1104 wide";
  snaps at the design's viewport widths with a guide. The width the user drags to is that board's arranged width, not a
  new viewport. **Save as a size…** on its ⋯ adds that width to the design's sizes (writes `design.json`, stamp-checked
  like the screen actions, version first, Undo).
- **Print** (N§3 "Letter/A4 and multi-page PDF flow"): sizes Letter and A4, portrait or landscape, drawn at print size
  with page break lines where content runs past one page. Phase 3's PDF export of a print artboard makes one PDF page per
  print page (not one long page), with the design's print styles applied for that artboard only. Present shows page 1
  with Page Down to the next.
- **Add a size** to a screen: the screen's ⋯ **Add size…** with the preset list. **Change size…** on a fixed artboard.
  Both write the screen's sizes with the same stamp, version and Undo rules; the agent is told.
- **Set as thumbnail** (N§3): a board's ⋯ sets which artboard the library card shows; the thumbnail renders that
  artboard (never a user-supplied picture); Clear goes back to the default.

### Hand editing inside an artboard (slice C-5)
All hand edits write the design's own files (the screen's HTML or CSS, `tokens.css`), exactly like today's text edits:
a version first (shared with quick edits in the same minute, as today), refused when the file changed since the wall
loaded it ("Pricing changed while you were editing. Nothing was saved." with **Reload and try again**, your values kept),
Undo for 30 minutes, one Ctrl/⌘+Z slot, and listed for the agent in the next message (BRIEF 2026-11-11). The agent stays
free to rewrite any file; its later write wins and the user's change is then only in versions.

- **Selecting.** In Edit mode, a click selects an element and still opens the comment box and selection toolbar (BRIEF
  2026-11-11); the toolbar gains **Properties** (opens the panel) next to Edit text, Comment, Ask agent.
- **Properties panel** (N§3): a 320 px side panel (the Comments/Versions slot; Ctrl/⌘+\ per C1). Groups: Text (font
  family, size, weight, line height, letter spacing, alignment, colour), Fill (colour, gradient with up to 4 stops),
  Border (width, style, colour, radius), Effects (shadow, blur, opacity), Transform (rotation, flip horizontal and
  vertical: Shift+H, Shift+V per C1), Layout (flex or grid, direction, gap, alignment, padding), Image (alt text, fit,
  replace), Link (address or a destination artboard). A value is applied live as a preview and written on **Apply**
  (Enter) or when focus leaves the field; Esc reverts.
  - With a linked design system, colour, type and spacing pickers list the system's tokens first by name with swatches
    (N§3 "its colours and text styles appear here"); choosing one writes the token reference, never the raw value. With
    no system, the design's own `tokens.css` variables are listed. A raw value equal to a token's value shows "Same as
    --brand-500. Use the token?" (ties into V3 A1 findings).
  - The colour picker shows contrast against the element's background with **Good** or **Poor** in words (C1).
  - A value that can't be edited (set by a script, a formula, a class used by 30 elements) is shown and dimmed with one
    sentence why. Editing a class's style asks **Only this element** or **All 30 that share it**.
- **Layers panel** (N§3, C1): a tree of the selected artboard's elements in document order, named by tag plus a few words
  of text or its id, with expand/collapse; selecting a row selects on the artboard. Keyboard per C1 (arrows, Return to
  select, Return again to edit text). Delete, cut and paste act on the row the user pressed Return on (fixes C1's known
  limitation, beyond). Hide a layer for review only (view state, not written).
- **Code panel** (N§3): the selected element's CSS (its own style and the rules that apply, read only for rules from other
  files, editable for its own style and the design's own stylesheet rules), plain text with syntax colours from host
  tokens. Saving validates as CSS; invalid input is refused with the line. Remote `url()` stays blocked as on the wall and
  is named.
- **Copy and paste properties** (N§3): Ctrl/⌘+Alt+C, Ctrl/⌘+Alt+V on a selection; pastes visual properties only (not
  text, not layout position, not links), one edit.
- **Move and reorder elements** (C1 "drag, resize, and align elements directly"): an element inside a flex or grid swaps
  places with its neighbour (Alt+arrows, or drag on the page with a drop line); an absolutely placed element moves by
  pixels. Resize by handles writes width and height.
- **Group, lock, flip** elements: Group wraps the selection in a container (Ctrl/⌘+G inside an artboard); lock prevents
  hand edits to that element (view of the user's choice, kept with the design) and the agent is told it is locked; flip
  writes a transform.
- **Pictures and video** (N§3): drop or paste an image or video on an element to **Replace** it, or onto a **picture
  slot** (an element the agent marked as a placeholder) to fill it. Double-click a picture or video to crop (a frame you
  drag; writes the crop as the element's fit and position). Accepted: png, jpg, webp, gif, svg (shown only as a picture),
  mp4, webm. Limits: pictures 10 MB, video 50 MB, at most 200 MB of media per design (architect to confirm the video
  number, question 5 covers systems only; built: 32 MB a video, and 100 MB a design in all until KI-205). Files land in the design's `assets/` with cleaned, never-replacing names.
  Video plays muted in place on the wall, with controls in Play mode.
- **Layout guides** per artboard (C1 Shift+G): columns, gutters and margins the user sets per artboard; view only, kept
  with the design so the agent can read them.

### Prototyping (slice C-6)
- **Destination** (N§3): with an element selected, **Link to…** in the toolbar or properties lists the canvas's artboards
  by wall; picking one writes the link the wall already plays (`data-dc-goto` or an `*.html` link, architect's choice).
  On the wall a thin dashed connector from the element to its target shows in Edit mode when **Show links** is on (off by
  default, remembered); clicking the connector selects the link.
- **Play on canvas** (N§3): today's Play mode is this; it gains **Play from here** on an artboard's ⋯, which plays that
  artboard and follows destinations to other artboards by moving the camera to them (on the page) rather than swapping
  the frame. Present (Phase 3) is the full-stage version.
- **Find and replace** (N§3): Ctrl/⌘+F opens a find bar over the wall: scope **This wall** or **All walls**, match case,
  whole word. Finds visible text in artboards, notes and stickies; Enter steps through results (camera moves, the element
  is outlined). **Replace** and **Replace all** write text only (never markup), one version and one Undo for a Replace all,
  told to the agent as one entry ("Replaced "Sign in" with "Log in" in 6 places on 3 screens").

### Link cards (slice C-7)
- **Add link card…** (the + Add menu): pick a design from the library (search list). The card shows that design live
  (a canvas shows its thumbnail and title with **Open**; a page or a Data dashboard runs live in its own sandboxed frame,
  N§3 "link cards that run another artifact live").
- Click **Open** to open it (rail or page as today). If the target is deleted: "This design isn't there any more."
  with **Remove card**.
- A link card never gives the target's frame anything the target wouldn't have on its own.

### How the free canvas meets what exists
| Existing feature | Requirement |
|---|---|
| Agent marks (rows, flows, directions, order) | Still the agent's layout and the source of Tidy up. Unchanged contract. |
| Screen actions (reorder, duplicate, trash, keep) | Unchanged. Reorder changes agent order (Present, exports) and moves boards only where they are not arranged; the notice says "Order changed. Your arranged boards stayed put." when some were. Duplicate places the copy next to the original if free, else in the new lane. Trash removes the board and its position; Undo restores both. Keep this one puts the kept design at the original's place (arranged or not). |
| "+ Screen" ghost | Sits after the agent layout's last row, or at the bottom of the arranged area when the wall is arranged. |
| Comment pins | Follow their artboard wherever it moves; pins on a pulled-out group member work as before; Show at switches still apply. |
| Present (Phase 3) | Order is the agent order of the open wall, not position. Beyond: **Present in arranged order** (left to right, top to bottom) as a choice in Present's chevron. |
| Exports (Phase 3) | Whole wall picture draws the open wall as the user sees it: arranged positions, notes, stickies, sections, arrows, link cards (a link card is a picture of its target's thumbnail). Every screen PNG and PDF stay in agent order. Print artboards export page by page. |
| Handoff (Phase 3) | Unchanged contents; `HANDOFF.md` names walls as screen groups. Notes and stickies are included as notes beside their nearest screen; arranged positions are not. |
| Versions | Positions, walls, notes, stickies, sections, arrows, link cards, guides and locks are part of a version. Restore brings them back; Compare lists "Layout changed on Main" alongside changed files. Viewing an old version shows its layout. |
| Turn snapshots | A layout-only change by the user is a hand edit and gets the same quick-edit versioning; dragging a board does not make a version per pixel (one version per minute of arranging at most). |
| Checks and wall.png | wall.png draws the open wall's arranged layout (fixing R19's "the agent cannot see positions"). New info finding when the agent's write placed something the user arranged: "You set a position for "pricing", but the user placed it. Yours is ignored." |
| Tweaks | Unchanged; the properties panel's token pickers and Tweaks write the same `tokens.css` and share the stale rules. |
| Edit text | Unchanged; the properties panel is next to it. |
| Thumbnails | Default thumbnail unchanged; Set as thumbnail overrides. |
| Page designs | Get hand editing (properties, layers, code, copy/paste properties, replace, find and replace) in Comment mode. No walls, positions, notes or sizes on a page design. |
| Design systems' Screens wall | Unchanged (not a free canvas). |

### What the agent sees and does
- **The rules** gain a short "canvas" paragraph: walls (assign screens to walls by name), notes the agent may add, that
  the user may arrange boards and **an arranged board's position belongs to the user**, that the agent never writes
  positions for boards the user placed, that a user-edited note is the user's, that a locked element is the user's
  choice and is left alone unless asked, and that it should open wall.png to see the wall as the user arranged it. The
  skill stays under its cap; net growth target under 700 characters.
- **Hand-edit list** in the next message gains plain entries: "Moved 4 boards on Main (layout only).", "Resized Home to
  1104 wide.", "Changed the font size of the "Get started" button on Home from 16 to 18 px.", "Replaced the hero image on
  Home with assets/hero-2.jpg.", "Linked "Continue" on Cart to Shipping.", "Added a note "Needs legal review" on Main.",
  "Added the wall Admin with 6 screens." Layout-only moves are one summarised line, never a list of coordinates.
- `design_read` lists walls, notes and stickies (text), sections, link cards, locks and which boards are arranged.
- The agent may write title notes, stickies, sections and wall names through its contract, and may place boards that
  have no user position. It may not move arranged boards, Tidy up, or unlock.

### States (V2)
| State | Page | Rail | Phone |
|---|---|---|---|
| Canvas with no screens | Empty wall with "+ Screen" and + Add; Tidy up off | Same, no + Add | View only |
| One wall, nothing arranged | Today's wall; Tidy up off with its reason | Today's compact layout | Same |
| Arranged wall | Arranged positions; New chips on new boards | Same positions at Fit | Same, view only |
| Agent writing | Build strip; new boards land per the rule; a board being moved by the user while the agent rewrites its file keeps its position and reloads | Same | Same |
| design.json unreadable | Today's error; layout from the last readable state shown read only with "design.json can't be read right now." | Same | Same |
| Layout data unreadable or from a newer version | Agent layout shown; banner "Your arrangement couldn't be read. The agent's layout is showing." with **Try again**; nothing overwritten until the user arranges again and confirms "Start a new arrangement? The old one stays in Versions." | Same banner, one line | Same |
| Old version on show | Its layout, read only; panels read only | Same | Same |
| Stale write (agent changed a file) | Refusal sentence, values kept, **Reload and try again** | Same | n/a |
| Service down | Moving and editing off with "Design Chamber's service isn't running"; viewing works | Same | Same |
| Chrome missing | Wall works; wall.png and Set as thumbnail off with the browser reason; thumbnails fall back as today | Same | Same |
| Too large | Board 3,001 refused: "A canvas holds up to 3,000 boards."; 21st wall refused; media over the limit refused by name | Same | n/a |
| Partial failure (Replace all, wall duplicate, multi-board Tidy up) | All or nothing per action; "Nothing was changed" on failure | Same | n/a |
| Link card target missing | Placeholder with Remove card | Same | Same |

### Parity and beyond (V2)
- **Claude (sourced):** pan/zoom canvas with artboards in rows and Fit (N§3); pages with add, rename, duplicate, reorder,
  move artboards (N§3); title notes and sticky notes (N§3); fixed, responsive and print artboards, Letter/A4 and multi-page
  PDF (N§3); sections, tables, shapes, pencil (N§3); link cards (N§3); double-click to edit text or crop, drop or paste
  images and video, picture slots, Replace and Paste to replace (N§3); properties panel with the design system's colours
  and text styles (N§3, C1 names the panel and its contrast hint); layers panel and keyboard model (N§3, C1); code panel
  (N§3); tweaks (N§3, ours exists); copy and paste properties (N§3); group, lock, flip, move to another page, Tidy up, Set as
  thumbnail (N§3; group, flip, duplicate shortcuts in C1); Alt for distances, layout guides (N§3, Shift+G in C1); find and
  replace across one page or all (N§3); Play, destinations, Play on canvas (N§3); "drag, resize, and align elements
  directly" (C1); Claude Design has no version history (C1, N§3 "Not there"). Whether Claude's Tidy up restores a prior
  layout or arranges a selection neatly is **(unverified)**.
- **After V2:** every item above, with shapes, tables and pencil in C-7 shared with the Whiteboard.
- **Beyond:**
  - **B-C1 Tidy up is reversible and partial**: the agent's layout always comes back, for a selection or all, with Undo.
  - **B-C2 Versions cover the layout**, which Claude Design lacks (C1).
  - **B-C3 Minimap** and **align and distribute** for boards.
  - **B-C4 The agent sees the arranged wall** (wall.png) and is told every hand change in plain words.
  - **B-C5 Layers delete acts on the row you chose**, not the canvas selection (C1 lists the opposite as a limitation).
  - **B-C6 Adding boards with the keyboard**: N, S and Shift+S add a note, sticky or section at the view's centre (C1
    says adding needs a pointer).
  - **B-C7 Present in arranged order** and **Play from here** following destinations across the wall.
  - **B-C8 Token-first pickers** that warn when a raw value equals a token.
- **Not matched, on purpose:** live cursors, Follow, roles (Phase 5.5); touch editing on phones (D-C5).

### Acceptance criteria (V2)
**Positions and Tidy up**
- [ ] Dragging a board on the page, or Alt+arrows on a selected board, moves it; it stays after a reload, an agent turn
      that rewrites `design.json` and every screen, a service restart, and on the rail.
- [ ] An agent write never moves an arranged board; the check reports the ignored position as an info finding.
- [ ] A new screen lands at its agent position when free, else in the new lane, never overlapping an arranged board,
      with a New chip until moved, selected or tidied.
- [ ] A group moves by its header; a member pulled out keeps its group tag and stays in the group for Present, exports
      and the check.
- [ ] Tidy up with nothing selected restores every unlocked board on the open wall to the agent layout, leaves user notes,
      stickies and sections, says how many locked boards stayed, and Undo restores the arrangement exactly.
- [ ] Tidy up with a selection restores only the selection. Tidy up is off on an unarranged wall with its reason.
- [ ] Lock stops hand moves, resizes, deletes and Tidy up for that board.
- [ ] Snap guides, Alt distances, align and distribute, multi-select and board groups work as listed.
- [ ] The minimap shows every board and the view frame; dragging the frame pans; Hide is remembered.

**Walls**
- [ ] Add, rename, duplicate, reorder and delete walls with the rules and sentences above; the last wall can't be deleted;
      21 walls are refused.
- [ ] Move to wall moves a screen (or a whole group) with its comments and keeps its arranged state on the new wall.
- [ ] Present, the export sheet and the check default to the open wall and offer All walls.

**Notes, sections, arrows**
- [ ] N, S and Shift+S add a note, sticky and section at the view's centre; text edits, caps and the palette work; sticky
      text contrast is at least 4.5:1 in light and dark.
- [ ] Boards dropped in a section move with it; arrows follow both ends.
- [ ] A note the user edited is not changed by a later agent write; the check notes it.

**Sizes**
- [ ] Add size, Change size and Save as a size write the screen's sizes with a version, a stale refusal and Undo.
- [ ] A responsive board reflows live from 320 to 1920 px and snaps at the design's widths.
- [ ] A Letter print artboard with three pages of content exports as a three-page PDF; page breaks show on the wall.
- [ ] Set as thumbnail changes the library card to that artboard's render; Clear restores the default.

**Hand editing**
- [ ] Each properties group edits the selected element, previews live, writes on Apply, and lists the change for the
      agent; Esc reverts.
- [ ] With a linked system, pickers list its tokens first and write token references; a raw value equal to a token offers
      the token.
- [ ] Editing a shared class asks only-this or all, and does what was picked.
- [ ] The layers tree selects, expands and edits per the C1 keyboard model; Delete acts on the pressed row.
- [ ] The code panel refuses invalid CSS with the line and saves valid CSS; remote `url()` is still blocked and named.
- [ ] Copy and paste properties copies the look only.
- [ ] Replace and picture slots accept the listed types within the limits, refuse others by name, keep names unique,
      and play video muted in place.
- [ ] Every hand edit is refused with the stale sentence when the file changed, keeps the typed values, and has Undo.

**Prototyping, find, link cards**
- [ ] Link to… writes a link the wall plays; Show links draws connectors; Play from here follows destinations by moving
      the camera.
- [ ] Find steps through matches on this wall or all walls; Replace all writes text only, is one version and one Undo, and
      is one line in the agent's list.
- [ ] A link card shows its design live in its own sandboxed frame; Open opens it; a deleted target shows the placeholder.

**Surfaces and agent**
- [ ] Rail shows the arranged layout at Fit once a wall is arranged, else today's compact layout; no drag on the rail.
- [ ] Phone: view, pan, zoom, comment, Present; no moving, resizing or hand styling controls.
- [ ] wall.png draws the arranged open wall with notes, sections and arrows.
- [ ] The rules and skill describe walls, notes and the positions rule; the skill size test passes.
- [ ] Rail 320 and 480 px, page 1400 px, phone 390 px, light and dark: every new control uses host tokens only.
- [ ] A canvas with no layout data lays out exactly as today.

---

## V3. Design systems: gaps and polish

The audit (`phase-4-design-systems-audit.md`) stands as written, with the owner's answers applied. This section
reconciles it with N§4 and adds what N§4 lists that Design Chamber lacks. It does not redo the audit's evidence.

### The audit's eight items, with the owner's answers (A1 to A8)
| # | Item (audit §5) | Owner answer applied |
|---|---|---|
| A1 | Check designs against their system | **Warning** for a font family the system lacks and for a hardcoded colour equal to a token's value (naming the token); **note** for spacing, radius and type-scale misses (Q1) |
| A2 | Tell the agent to build components from the system's examples | as the audit |
| A3 | **New design with this system** on a Ready system's page and in the Mark ready toast | as the audit |
| A4 | Reference pictures as a brand-file choice (Logo or Reference) | as the audit |
| A5 | **Review updates (N designs)**: one sheet, every design ticked, a tick per design, one Apply, one Undo, each design keeps its overrides, each versioned first | Q2 |
| A6 | "Code changed since the last sync" hint on an internal from-code system, **and** a folded badge in the systems list | Q4: badge yes |
| A7 | Board polish: KI-43, KI-36, KI-42, KI-35, row menu Continue in chat and Pin to project | as the audit |
| A8 | Doc drift fixes and the "other themes found" scan notice; no multi-brand | Q3 |

Duplicate a system: later (Q5). The audit's acceptance criteria (§6), flows (§7), edge cases (§9) and security (§10)
apply unchanged; A6 adds:
- [ ] A stale internal from-code system shows a **Code changed** badge in the Design systems list (folded after the
      existing badges by the audit's priority rule) and on its library tile; it never re-syncs by itself.

A3 also gets a tile: the V1 Design system tile opens New design system; a Ready system's tile ⋯ gains **New design with
this system** (one step from the library).

### What N§4 lists, checked against Design Chamber
| Claude (N§4) | Design Chamber today | Gap? |
|---|---|---|
| Cover page at the top | Overview plus the specimen board's first section; living page has a header | Small: S5 |
| README sections, up to 24 extra | Overview plus up to 50 notes, patterns and brand entries in markdown | **None** (ahead on count) |
| A usage note on each token | Usage note per token, style and component (500 characters) | None |
| Colour themes "light/dark and so on" | Light and dark only, other themes named in a notice (A8) | Question 4 |
| Type: font files, families, text styles by size, line height, weight | Fonts, type styles, families | None |
| Spacing, radius and shadow scales | Yes, plus motion and layers | None (ahead) |
| Components with live preview, guidelines, groups; real React bundle | Live examples, notes, inventory; no real bundle (Phase 2.5 decision) | Grouping: S4; real bundle: Out of scope |
| Assets: logos, icons, images, video, PDFs in named groups, tile size per group, reorderable | Icons, logos, fonts and source files; no groups, no video, no tile size | **Yes: S1** |
| Fonts as files or Google Fonts by name | Files only (no Google Fonts or CDNs, BRIEF 2026-10-26) | Out of scope by rule |
| Edit tokens on the page, saving regenerates CSS | Yes | None |
| Select a row (token, style, component, asset, group, section) and ask Claude to change "this" | Board click puts the entry's name in the ask bar; panel rows don't; assets can't | **Partial: S3** |
| Files panel for deleting files | Assets lists fonts and source files; no delete | **Yes: S2** |
| Build from code, design files, decks, guidelines; starter system when nothing given | Code, brand files, description, existing system; A4 adds references; decks later | Mostly even (audit) |
| Sync from code, read-only synced page | Repo-backed systems, read-only, reviewed diffs | Even (audit) |
| "Finish setting up" for moved systems | n/a (nothing to move from) | None |
| Comments, download | Board comments, token export | Even |
| Installed into a design canvas: colours and text styles in Properties, components mounted | Copy-on-link; V2's properties pickers list the system's tokens | Closed by V2 C-5 |
| Dashboards apply it in light or dark | V4 Data's spec | Cross-ref |
| A default system (or none) | Global default, per-project pins, Use the project | None (ahead) |
| Limits 4,080 files, 256 MB per system, 32 MB per file | 400 files, 100 MB, 5/10/20 MB | Question 5 |

### S1. Asset groups
- **Problem.** Brand teams keep logos, product shots, illustrations, social templates, a brand video and PDFs. Today a
  system has Icons and one "Fonts and source files" list, and every picture is a logo.
- **Requirement.** Assets holds **named groups** (for example "Logos", "Product shots", "Social", "Guidelines PDFs"):
  - The user can add a group (**New group**, name 1 to 40 characters, unique ignoring case, at most 24 groups), rename,
    delete (its files go to the system's trash with Undo), reorder groups, reorder items in a group (drag on the page;
    Move up and Move down in ⋯ everywhere), and move an item to another group.
  - Each group has a **tile size** (Small, Medium, Large) that the board and the living page use for it.
  - Accepted in a group: pictures (svg, png, jpg, webp, gif), video (mp4, webm), PDF. Within the system limits
    (question 5). A video plays muted on the board with controls on focus; the living page shows its first frame as a
    picture (the living page carries no scripts and no video, BRIEF 2026-11-19). A PDF shows an icon and its page count.
  - Icons stay their own group (today's rules); logos become the default "Logos" group; existing systems show their logos
    there with nothing rewritten until the user changes a group.
  - The agent may create groups and file assets through `system.json`; the user's rename or reorder wins over the agent's
    for that group (it is told).
  - A design's copy carries the groups' files only when a design uses them (today's rule for icons); exports include
    only what the design's pages use.
- **States:** no groups ("No assets yet. Drop logos, pictures, video or PDFs here, or ask the agent."), uploading (per
  file progress), refused file (named with its reason), a group over its file count (the system limit sentence), a
  repo-backed system (read only: "Lives in <repo>; change it there, or ask the agent here.").

### S2. Files panel
- **Problem.** Files pile up in a system (old fonts, replaced logos, sources) with no way to clear them except the file
  manager.
- **Requirement.** A **Files** view on the system page (a section in the panel under Assets; full height on the rail):
  every file in the system's `assets/` and `sources/` with its kind, size, which group or token uses it, and **Used by**
  (designs whose copy carries it). Select one or many, **Move to trash** (the Designs folder's `.trash`, Undo for 30
  minutes). A file a token, group or component still uses asks first: "Mark.svg is the Logos group's first item. Remove
  it anyway?" Totals at the top: "212 files, 48 MB of 100 MB". Repo-backed systems: read only.

### S3. Ask about "this" from any row
- **Requirement.** Every row in the panel (token, type style, component, note, pattern, brand entry, asset, asset group,
  section) has **Ask about this** in its ⋯ and on Alt+Enter: it puts a chip in the system page's ask bar naming the entry
  ("Colour --brand-500"), like a board click does today. Sending goes to the system's chat (internal: the agent edits the
  system; repo-backed: a proposal diff). Selecting several rows puts one chip per row (up to 10).

### S4. Component groups
- Components can sit in named groups ("Actions", "Inputs", "Feedback") in the panel and on the board (N§4). The agent sets
  them in `system.json`; the user can rename and reorder groups and move a component between groups (same rules as S1).
  Ungrouped components show under "Other".

### S5. Cover
- The system page and the living page open with a **cover**: the system's name, a one-line description, its plate
  colours and logo (the first item of the Logos group), and "Updated <date>". Drawn by Design Chamber from system data
  only; no agent markup.

### Themes beyond light and dark
Question 4. Default until answered: the A8 notice only.

### Parity and beyond (V3)
- **Claude (sourced):** as the N§4 table above; C2 for sync, read-only synced systems, default, keyboard (audit §3).
  Whether Claude applies a change to existing designs is **(unverified)** (audit).
- **After V3:** parity on every N§4 row except a real component bundle (Phase 2.5 decision), Google Fonts (BRIEF rule)
  and themes beyond light and dark (question 4).
- **Beyond:** checks against the system with named tokens (A1), batch Review updates with one Undo (A5), a stale-code
  badge (A6), Used by per file (S2), token export (exists), contrast pairs (exists), a repo home with reviewed diffs
  (exists), versions of a system (exists).

### Acceptance criteria (V3, beyond the audit's §6)
- [ ] Asset groups: add, rename, delete with Undo, reorder groups and items, move items, tile size per group, all
      reflected on the board and the living page; video plays on the board and shows a still on the living page.
- [ ] A system made before groups shows its logos in a Logos group without any file rewritten.
- [ ] Files view lists every file with kind, size, use and Used by; Move to trash works with Undo; a used file asks first;
      totals show against the limit; repo-backed is read only.
- [ ] Ask about this puts a named chip in the ask bar for every row kind listed, and several rows give several chips.
- [ ] Component groups show on the panel and board; user renames and moves win over the agent's for that group.
- [ ] The cover draws from system data only, on the system page and the living page.
- [ ] Rail 320 and 480 px, page, phone, light and dark: groups, Files and chips use host tokens only.

---

## Decisions Made

| # | Decision | Rationale | Date |
|---|---|---|---|
| D-L1 | Every artifact folder declares one type; an unknown type shows a read-only card and is never touched. | Generalizes without losing work from a newer version (North star). | 2026-12-19 |
| D-L2 | The kind tabs become a Type select on page and rail; old remembered tabs map onto it. | Six tabs don't fit; S shows a Type filter. | 2026-12-19 |
| D-L3 | Tile row on the page only; rail and phone use New ▾. | 320 px can't hold a tile row usefully. | 2026-12-19 |
| D-L4 | "Make your own" becomes **Something else…**: a brief, the agent picks the type. "+" is not copied. | What they do in Claude is unverified; this is the useful reading. | 2026-12-19 |
| D-L5 | Opened time is view state on this machine, never written into the design. | It is personal and per machine. | 2026-12-19 |
| D-C1 | Positions belong to the design (versioned, same on every surface, readable by the agent), not to one surface's view state. | The owner's "your positions win" must survive reloads, surfaces and agent turns; the agent must see them. | 2026-12-19 |
| D-C2 | The agent may place boards with no user position; never arranged ones. Tidy up is user-only. | Owner decision, made concrete. | 2026-12-19 |
| D-C3 | Hand style edits write the design's files with today's version, stale-refusal, Undo and tell-the-agent rules. | Same rule as text edits (BRIEF 2026-11-11); one model of hand edits. | 2026-12-19 |
| D-C4 | Boards move on the full-screen page only; the rail shows the arranged layout without drag. | Drag is page-only today (screen reorder); the rail is a navigator. | 2026-12-19 |
| D-C5 | Phone is view, comment and Present only. | Touch drag fights pan; Claude's touch editing is a Phase 5.5-era collaboration item in N§3. | 2026-12-19 |
| D-C6 | Present and Every screen exports keep agent order; Whole wall follows the arrangement. | Order is meaning; the wall picture is "as I see it". | 2026-12-19 |
| D-C7 | Shapes, tables and pencil on the design canvas are in Phase 5 (owner, 2026-12-20) and reuse the Whiteboard's tools. | One set of drawing tools, built once. | 2026-12-19 |
| D-S1 | The audit stands with the owner's answers; this spec only adds S1 to S5. | Reconcile, not redo. | 2026-12-19 |
| D-S2 | No Google Fonts in systems. | BRIEF 2026-10-26, designs run offline. | 2026-12-19 |

## User Flow (end to end)
1. The user opens the library, presses the **Canvas** tile, types a brief, Create (3 steps). The agent writes a canvas with
   two walls, Main and Admin, rows and a flow.
2. The user drags the phone artboards under the laptop ones, wraps the onboarding flow in a section titled "Phase 1", adds
   a sticky "legal?" next to Pricing, and locks the hero board. Each move is kept; one version per minute of arranging.
3. The agent adds two screens: one lands at its free agent spot, one in the new lane with a New chip. The user's boards
   stay put. The agent's next message history says "Moved 6 boards on Main (layout only). Added a sticky "legal?"."
4. The user selects the hero heading, opens Properties, picks the system's `--display-lg` text style and `--brand-500`
   colour, Apply. Replaces the hero image by dropping a photo. Links "Get started" to the Signup artboard and plays it.
5. Find "Sign in", Replace all with "Log in" across all walls: one version, one Undo.
6. The user presses **Tidy up** on the Admin wall: back to the agent's layout; Undo puts the arrangement back.
7. Failure branches: the agent rewrote Pricing while the user edited its border (refused, values kept, Reload and try
   again); the service stops (moving off, viewing works); Chrome missing (no wall.png, no Set as thumbnail); layout data
   unreadable (agent layout with the banner).
8. Empty branches: a new canvas with no screens (empty wall, + Screen, + Add); a library with nothing (the tile row is the
   empty state); a Type filter with nothing of that type.
9. Systems: the user opens a Ready system, makes an asset group "Product shots", drops three photos and a video, sets tile
   size Large, removes two old fonts in Files, selects the `--brand-500` row, **Ask about this**, "make it warmer", sends.
   Then **Review updates (5 designs)**, Apply, one Undo available.

## Roles & Access
- **The OpenChamber user:** every move, Tidy up, lock, wall change, note, size change, hand edit, link, find and replace,
  link card, asset group and file removal is theirs. On the rail: everything except moving boards. On a phone: view,
  comment, Present.
- **The chat agent:** writes screens, marks, wall assignments and names, notes and stickies, sections, picture slots,
  component and asset groups, as today through files. Reads arranged positions, locks, guides, notes and the hand-edit
  list; sees wall.png. Cannot move arranged boards, Tidy up, unlock, apply system updates, delete system files through
  Design Chamber, or start any user action.
- **An untrusted design (sandboxed iframe):** gains nothing. It cannot read or set positions, walls, notes, locks, the
  layers tree or properties; it cannot trigger a hand edit, a Replace or a destination. Selection, the layers tree and the
  properties panel are host chrome reading the frame through the existing checked bridge; values the frame reports
  (computed styles, element names, text) are data, shown as text, and capped. A link card's frame is the target design's
  own sandboxed frame with nothing added. A design that lies about its layers can only mislabel its own elements; writes
  always go to the file the service resolves, never a path the frame supplies.
- **First run, no Designs folder:** the tile row is the empty state; nothing canvas-related applies. **Changed Designs
  folder:** positions, walls and notes travel inside each design, so a design read from the new root keeps its
  arrangement; Opened times and the tile row's Hide are per surface view state and start fresh for designs not seen.
  A link card whose target is not under the new root shows its placeholder.

## Edge Cases
- Agent removes a screen the user arranged: board and position go; comments follow Phase 2's "Screen removed" rule. The
  agent restores it later with the same id: its old position comes back if the layout still has it (positions are by
  screen id and size).
- Agent renames a screen id: a new board at its agent spot; the old position is dropped (told in the next check as a note
  "pricing had a position the user set; the screen is gone").
- Agent changes a flow into a row, or adds directions to an arranged screen: the group's header follows the arranged
  first member; new direction boards follow the new-board rule.
- Two surfaces (page and rail) open: a move on the page shows on the rail within a second; the rail never writes
  positions.
- Two Design Chamber windows move the same board at once: the later write wins on positions only (no file is at risk);
  both views refresh.
- Undo of a move after the agent rewrote design.json: allowed (positions are the user's); Undo of a hand style edit after
  the agent rewrote that file: refused with "restore the version" as today.
- A board dragged far away: Fit includes it; the minimap shows it; the world bound stops it with a soft edge.
- 40 artboards plus 3,000 notes: the 3,000 cap counts all boards; the 3,001st is refused.
- A screen at 8 sizes on a wall, each arranged: 8 positions; Tidy up of the screen's board group restores all 8.
- Responsive board dragged narrower than a fixed element: the screen overflows inside its board as a real page would; the
  existing check finding covers wide content.
- Print artboard with content of 60 pages: the PDF stops at the export bounds of Phase 3 with its note.
- Replace with a picture 9.9 MB but 20,000 px wide: accepted by size; the architect sets a pixel bound and refuses beyond
  it by name.
- Find and replace that would change text inside a script or a style: never; visible text nodes only.
- Code panel CSS that tries `@import` or a remote font: refused or blocked and named.
- Locking an element, then the agent rewrites the file: the lock is kept by element identity when the element is still
  there; when it is gone, the lock is dropped and the next message says so.
- Walls: moving a flow member to another wall moves the whole flow; deleting a wall holding a flow's steps trashes the
  steps with the wall or moves them, per the confirm.
- Type filter remembered as Whiteboard after the build that had it is downgraded: falls back to All types.
- Unknown type folder later recognised after an update: shows as its type, nothing changed on disk.
- Asset group with 24 groups and 400 files at the limit: the next add is refused by name with the limit.
- A file in Files used by 40 designs' copies: the designs keep their copies; Move to trash only affects the system.
- Windows, macOS, Linux: asset and media names cleaned by the existing rules (reserved names, trailing dots, NFD from
  Finder, case-only clashes on Windows and macOS).

## Security & Abuse
- **Who must not see or do this.** Guest frames must not reach positions, walls, notes, locks, the layers tree, the
  properties panel, find and replace, asset groups or Files. No new bridge message carries a write; writes happen only
  from host chrome through bearer-checked service routes.
- **Untrusted text in host chrome.** Note, sticky, section, wall, group and asset names and text are agent- or
  user-written: shown as text only, capped, with control, invisible and bidirectional characters refused (flow-name
  rules) so a name cannot spoof another or reverse a label. Markdown in notes renders through the same escaping renderer
  the system board uses; links only http, https, mailto or relative.
- **Writes into agent HTML.** Properties, code panel, Replace, destinations and find and replace write into files the
  agent wrote and the design runs. Each write must be structural (set a property, set an attribute, replace a text node)
  and validated: a CSS value can't close its declaration or rule; an attribute value can't break out of its attribute;
  replacement text is text, never markup; a destination names an existing artboard only. A hand edit can never add a
  script, an event handler attribute, an iframe or a remote reference.
- **Media.** Pictures and video are checked by content, not only extension (brand-file rules); SVG only ever drawn as a
  picture; video played in the sandboxed frame, offline; caps before reading the whole file.
- **Link cards.** Only designs inside the Designs root; the target renders in its own sandboxed frame with its own CSP;
  no URL link cards, so a card can't load the internet or a local address.
- **Paths.** Positions, walls and notes are written inside the design folder through the one tested containment function;
  media lands in `assets/` with cleaned names that can't climb out; Files' Move to trash goes to the root's `.trash`; no
  link is followed.
- **Prompt injection.** Notes, stickies and asset names reach the agent in the hand-edit list and `design_read`; they are
  framed as the user's or the design's words, quoted, and capped. A note written by the agent and echoed back is marked as
  the agent's.
- **Resource abuse.** Caps checked before allocation: 3,000 boards, 20 walls, 24 asset groups, media sizes, the world
  bound, a versions rate for arranging (one per minute). A design.json with a 50 MB layout section is refused with the
  existing size rule.
- **Token and logs.** No new route sends the bearer token anywhere new; positions and notes are never logged.
- **Sensitive data.** Stickies and notes may hold private thoughts; they stay in the design folder and are excluded from
  Phase 3's Whole wall picture only if the user unticks **Include notes** (on by default; the sheet says so). Handoff
  carries notes as notes; the sheet lists them in "Before you hand off".

## Sandbox, Path & File Safety
- No change to the design iframe sandbox or CSP. Selection, layers and properties read the frame through the existing
  checked bridge; the architect threat-models every new read for size and rate.
- New writes, all under the Designs root and contained: the design's layout data (positions, walls, notes, stickies,
  sections, arrows, link cards, guides, locks, thumbnail choice), screen files and stylesheets (hand edits), `design.json`
  sizes and wall assignments (user actions, stamp-checked), `assets/` media, the system's asset groups and component
  groups, system files to `.trash`. All atomic (temp then rename), version first, Undo.
- View state only (never in the design): Opened times, tile row hidden, Type filter, minimap hidden, Show links.

## Data Requirements
- **Per design (versioned, agent-readable):** arranged positions and sizes per board, walls (name, order, which screens),
  notes, stickies, sections, arrows, link cards (target slug), layout guides, element and board locks, thumbnail choice.
  Notes may hold personal text; never logged.
- **Per design (agent-owned, existing):** screens, marks, viewports; plus wall assignment and picture-slot marks the
  agent may write.
- **Per system:** asset groups (name, order, tile size, items), component groups, cover data from existing fields.
- **Per surface (view state):** Opened times, tile row hidden, Type filter, sort, minimap, Show links.
- **Shown, not stored:** type counts, Used by per file, distances, snap guides.

## Docs to update (§4 contract)
- `docs/SPEC.md`: types and the registration rule, the free canvas, positions ownership (reversing `row-marks.md` R19),
  walls, new routes and limits (architect).
- `docs/BRIEF.md`: the owner's answers to this round (main agent, on the owner's word).
- `AGENTS.md` glossary: type, wall (or the chosen word), board, arranged, agent layout, note, sticky, section, link
  card, destination (main agent).
- `documentation/pages/library.md`, `full-screen-page.md`, `rail.md`, `rail-panel.md`, `viewer.md`,
  `design-systems.md`.
- `documentation/features/screens-and-directions.md` (positions and Tidy up with rows, flows, directions),
  `edit-on-canvas.md` (properties, layers, code, replace, find), `design-systems.md`, `design-system-brand-files.md`
  (asset groups, video), `rendering-versions-export-thumbnails.md` (layout in versions, Set as thumbnail),
  `phone.md`, `agent-instructions.md`, `design-checks.md` (A1, ignored-position note), `projects-and-folders.md` (types).
- New `documentation/features/library-types.md`, `free-canvas.md`, `canvas-walls.md`, `hand-styling.md`.
- `documentation/specs/row-marks.md`: amend R19 and its Out of Scope line with a pointer here.
- `rules/DESIGN-RULES.md`: the types list and the canvas paragraph; the rules author's lane, edited only with that
  permission.

## Slicing and order
Each slice is releasable on its own. Sizes: S under a day, M a few days, L a week or more.

| Slice | Contents | Depends on | Size |
|---|---|---|---|
| L-1 | V1: type declaration rule, unknown-type card, Type select, type marks, tile row, New ▾ types, Something else, Opened sort | Phase 3 shipped | M |
| S-A | V3 audit items A2, A3, A4, A8 (quick wins) | none | S |
| S-B | V3 A1 checks and A6 stale hint plus list badge | none | M |
| S-C | V3 A5 Review updates | none | M |
| S-D | V3 A7 board polish | none | M |
| S-E | V3 S1 asset groups (with video), S5 cover | question 5 | M |
| S-F | V3 S2 Files, S3 Ask about this, S4 component groups | S-E for asset rows | M |
| C-1 | V2 core: positions, arranged, new-board rule, move and multi-select, lock, snap, distances, align, board groups, Tidy up, Fit, minimap, versions of layout, wall.png, agent rules, rail and phone display | Phase 3 (wall picture, Present order) | L |
| C-2 | Notes, stickies, sections, arrows | C-1 | M |
| C-3 | Walls | C-1; question 2 (name), question 3 (cap) | M |
| C-4 | Sizes: presets, responsive, print with paged PDF, Add size, Save as a size, Set as thumbnail | C-1; Phase 3 PDF | M |
| C-5a | Hand styling: properties panel with system pickers, copy and paste properties, flip, element move and resize | C-1 | L |
| C-5b | Layers panel, code panel, element group and lock, Replace, picture slots, video, crop, layout guides | C-5a | L |
| C-6 | Destinations, Show links, Play from here, find and replace | C-1 (C-3 for All walls) | M |
| C-7 | Link cards; shapes, tables and pencil shared with the Whiteboard | C-1; V5 tools | M |

Order: L-1 and S-A first, in parallel with C-1. Then S-B, S-C, S-D alongside C-2 and C-3. Then C-4, C-5a, S-E. Then
C-5b, C-6, S-F. C-7 last, after the Whiteboard's tools exist. Shared files (the wall, the library view, the manifest,
shared types) are sequenced by the main agent.

## Out of Scope
- Live cursors, Follow, shared editing, sharing links, roles (Phase 5.5).
- Docs, Slides, Sheets and Motion as types (Slides covered by Phase 3's deck guidance).
- Recents, Chats and Scheduled library tabs.
- Moving boards on the rail; any editing on a phone.
- Nested sections; sections across walls; a group spanning walls.
- A real component bundle in systems (Phase 2.5 decision); Google Fonts by name (BRIEF rule).
- Multi-brand systems; duplicating a system (owner, later).
- URL link cards or link cards to files outside the Designs root.
- Video export of a canvas; Figma import or export; SVG file export (matches N§3 "Not there").
- The agent moving arranged boards or running Tidy up.
- Several design systems on one design.

## Questions for the owner
1. **How much hand styling in Phase 4?** The full properties panel, layers, code panel and element moves are two L slices
   (C-5a, C-5b) that write into the agent's HTML. Recommendation: **ship both**, as specified, after C-1 to C-4, because
   it is the core of "edit by hand" in Claude Design (N§3, C1); every edit is versioned, refused when stale, undoable and
   told to the agent.
2. **What do we call Claude's "pages" inside a canvas?** "Page" already means a single-page design here.
   Recommendation: **walls** ("This canvas has 3 walls: Main, Onboarding, Admin"), since "wall" is already the canvas's
   surface and Phase 3's "Whole wall" export reads right. Alternative: "spaces".
3. **Screen cap with walls.** Today a canvas holds 40 screens. Recommendation: **40 per wall and 120 per canvas**, so big
   products fit (one of your canvases lists 53) while each wall stays fast; the architect confirms performance before
   the number is final.
4. **Design system themes beyond light and dark.** You said no multi-brand in Phase 4. Claude's systems carry colour themes
   "light/dark and so on" (N§4). Do you want extra modes of one brand (for example high contrast or dim) shown and edited
   on the system page in Phase 4? Recommendation: **no**, keep the A8 notice that names skipped themes, and revisit when
   Data (which needs light and dark only) has shipped.
5. **System limits.** Ours are 400 files, 100 MB per system, 5 MB fonts, 10 MB pictures, 20 MB documents. Claude's are
   4,080 files, 256 MB per system, 32 MB per file (N§4). Asset groups add video. Recommendation: **1,000 files, 256 MB
   per system, 32 MB per file for video and PDF**, fonts and pictures unchanged; a design's copy still carries only what
   it uses.

## Open Questions
- Architect to verify: how the host and the bridge can give a layers tree and computed styles cheaply for a 40-artboard
  wall; the exact world bound, the board cap's performance at 3,000, and the media pixel bound; whether a minimap fits the
  rail at 400 px; how a responsive board's arranged width is stored apart from viewports; how print pages are cut for PDF.
- Whether the agent writes positions for boards it adds (allowed by D-C2) or only marks; the rules author words it.
- The library mark icons: host kit set or our own (ui-ux-developer, in host tokens).
- Claude's Tidy up behaviour and what "Make your own" and "+" do: unverified; Design Chamber's behaviour is set above
  regardless.
- The video size limit for designs (50 MB proposed) is a default, confirmed with question 5's answer.

## Handoff
Recommended next: the main agent relays the five questions; the architect designs L-1, C-1 and the S-A to S-D audit
slices on the recommended defaults (none of them depends on the answers), threat-models C-5 (hand edits into agent HTML)
and the positions write, and records the reversal of `row-marks.md` R19 in `docs/SPEC.md`. Complexity: **L** overall
(sixteen slices; C-1, C-5a and C-5b are L).

Spec Complete → main agent (5 questions for the user)
