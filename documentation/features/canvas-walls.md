# Canvas walls

A canvas can have more than one wall: "Site" and "Admin", say, each a page of the canvas with its own screens,
arrangement and notes. The agent can set walls in `design.json`; the user can add, rename, reorder, copy and delete
walls and move screens between them. The user's choices are kept in `layout.json` and win over the agent's.
Present, export and the check act on the open wall by default, and offer All walls.

Spec: `documentation/specs/phase-4-library-and-canvas-technical.md` AD-C4 (walls), D.2 (layout.json), D.3 (the
walls in layout.json), §F (op `wall`).

## Where walls come from
- **The agent** writes `walls: [{ id, name }]` in `design.json` and `wall: "<id>"` on a screen. No `walls` key means
  one wall, `main`, called "Main". A screen naming a wall nobody lists goes to the first wall (a check note).
- **The user** adds walls (`walls.added`), renames any wall (`walls.names`, wins over the agent's name), orders them
  (`walls.order`), deletes agent walls (`walls.removed`) and moves screens (`screenWall`, wins over the agent's
  `wall`). All of it is in `layout.json`, never in `design.json`, so the agent's file is never rewritten for a wall.
- `resolveWalls(design, layout)` (`src/shared/walls.ts`, pure) answers the walls in order, each screen's wall and
  the problems the check reports. Everything else reads walls through it.

## The rules
- **Groups never span walls.** A flow, a row group or a direction row is on the wall of its first member. A step
  with no wall of its own follows its lead, and Move to wall moves the whole group.
- **Caps.** At most 20 walls (`WALLS_MAX`): the 21st is refused, "A canvas holds up to 20 walls.". At most 40 screens
  show on one wall (`SCREENS_PER_WALL_MAX`): screens past 40 are on no wall's view, and the check warns (`wall-full`,
  below). At most 120 screens on a canvas (`SCREENS_MAX`).
- **Names** are 1 to 40 characters on one line, with the flow-name rules (no invisible or direction-changing
  characters), and unique on the canvas ignoring case: "There's already a wall called "Admin". Choose another name.".
- **Ids** follow the screen id pattern: lower-case letters, digits and single hyphens. A new wall's id is made from
  its name (`Admin v2` becomes `admin-v2`; a name with no letters or digits becomes `wall`), with `-2`, `-3` added
  until it is free. An id any writer ever used on the canvas (an agent wall, a removed wall, a wall a screen names) is
  never reused, so a new wall never picks up someone else's screens.
- **The last wall** can't be deleted: "A canvas keeps at least one wall, so this one can't be deleted.".

## What each action does (op `wall`)
Every action goes through the edit pipeline like any other hand edit: a version first, one Undo, one line in the
agent's ledger ("You added the wall Admin.", "You moved 2 screens to Site.", and so on). A refused action changes
nothing: no file, no version, no ledger line.

The request is `POST /designs/:slug/edits` with `{ op: "wall", screens: <screen list stamp>, base: <layout.json
hash or null>, action }`. The shape is checked strictly (unknown keys, a bad id or name: 400 before anything is
read).

- **Add** `{ kind: "add", name }`: a new empty wall at the end. On a canvas that still has only the unnamed Main, Main
  is written down first so it stays.
- **Rename** `{ kind: "rename", wall, name }`: the new name wins over the agent's. The same name again changes nothing.
- **Reorder** `{ kind: "reorder", order }`: exactly the walls there are, each once; anything else is "The walls
  changed while you were working. Nothing was changed.". The same order changes nothing. A reorder adds no ledger
  line (the order of walls tells the agent nothing), but it can be undone.
- **Move screens** `{ kind: "move", screens, to }`: the screens, with every group they belong to, go to the wall.
  Their arranged positions keep their place on the new wall. Moving more than the wall has room for is refused
  whole: ""Main" holds up to 40 screens, so these 2 screens can't move there.". Screens already there are left
  alone.
- **Duplicate** `{ kind: "duplicate", wall, name }`: a new wall right after the source, holding a copy of every
  screen on it (`<id>-copy`, `<id>-copy-2`… the Phase 2 copy rules), each copy's file written new (never over an
  existing file), the arranged positions, notes, arrows and board groups of that wall copied onto it. The copies'
  flows and rows get their own names ("Signup copy"), so a group never spans the two walls; a direction mark points
  at the copy of its original. The caps are checked before anything is planned, so a duplicate is all or nothing:
  past 120 screens on the canvas, past 40 on the wall, or past 20 walls, nothing is copied.
- **Delete** `{ kind: "delete", wall, screens: "move" | "trash" }`: the wall goes. With `move` its screens, notes and
  positions go to the first other wall, which holds up to 40 screens like any move: when they don't fit, nothing
  changes and the user is told "Main holds up to 40 screens, so these 3 screens can't move there." With `trash` its screen files move to the design folder's trash
  (`.trash/<slug>.<screen>-<time>.html`) and leave `design.json`; nothing is ever deleted outright, and Undo moves
  them back. The wall's notes go with it (Undo and Versions keep them).

**Safe with a second window.** Duplicate and delete act on exactly the wall the user saw: both the screen list stamp
and the `layout.json` hash must still match, else the stale sentence and nothing changes. Add, rename, reorder and
move change one key each, so another window's unrelated change does not refuse them. A retry of an action that
already landed changes nothing.

**Safe files.** Every screen file the op reads or writes is resolved inside the design (`resolvePlainTarget`); a
screen file or `layout.json` that is a link is never read through or written through ("This file is a link, so
Design Chamber can't edit it here. Ask the agent instead."). An unreadable `layout.json` is never written over: "Your
arrangement couldn't be read, so the walls can't be changed. Start a new arrangement first; the old one stays in
Versions.". A design.json from an older build still reads: the kind stays `canvas`, and the copies are plain listed
screens.

## Present, export, check and look
- **Present** shows the open wall's screens in wall order; Include other walls adds the other walls after it, in the
  walls' order (`presentSequence` `walls` input).
- **Export** takes `what: { scope: "wall", wall }` for the open wall. All walls goes wall by wall in the walls'
  order, every screen kept. A wall that is gone is refused: "That wall isn't on this canvas any more. Choose another
  wall or All walls.".
- **Check** takes `{ wall }` on `POST /designs/:slug/checks/run`, and `--wall <id>` in `dc check`: only that wall's
  screens, its picture saved as `wall-<id>.png`. See `design-checks.md`.
- **Look** takes `wall:<id>` as a target. See `design-checks.md`.

## Check findings
- `wall-full` (warning): a wall holds more than 40 screens. "Main shows up to 40 screens, so 3 screens from "s41" on
  aren't on it. Put them on another wall." Reported with or without `layout.json`.
- `wall-overruled` (note): the agent put a screen on one wall, the user moved it to another.

## Where it lives
`src/shared/walls.ts` (resolve, `screensOfWall`, `wallMembers`, names and ids), `src/service/edits/ops-walls.ts` (the
op), `src/shared/layout-json.ts` (the patch paths), `src/service/check/layout-findings.ts` (`wall-full`). Tests:
`test/service/core/edits-walls.test.ts`, `test/service/check/check-wall.test.ts`, `test/shared/walls.test.ts`.

## The walls on screen (WP-C3 UI)
Where it lives: `src/ui/model/walls-model.ts` (pure: the walls as the strip shows them, the open wall, what each action
asks for and why one is off, the per-wall camera storage), `src/ui/wall/walls-state.ts` (which wall is open and the camera
of each, kept in host storage `walls:<slug>`, view state and never a design file), `src/ui/wall/wall-strip.ts` (the
strip and the rail's select), `src/ui/wall/feature-walls.ts` (turns what the user does into the one `wall` edit through
`store.applyEdit`, with the shared undo slot and the notices). Tests: `test/ui/walls-model.test.ts`, the visual scenario
`canvas-walls.mjs` (harness fake: `test/ui/visual/fake-walls.ts`).

- **One wall at a time on the wall.** The board set is fed only the open wall's screens (`scopeDetail`), the arrangement
  and the notes are the open wall's (`WallOptions.openWall`), and a switch refits or restores that wall's camera.
- **Who may change walls.** The page and the rail. A phone only switches (AD-C5). An old version on show, a canvas with no
  design.json and an unreadable layout.json turn every change off with the reason beside it; the service checks again.
- **Words.** The caps and refusals use the service's sentences (20 walls, a wall keeps at least one, 40 screens a wall,
  120 a canvas, a taken name, a stale list). A name that is invalid or taken is caught where it is typed and stays in the field.
- **At a cap it says so where you look.** At 20 walls Add wall is off and "A canvas holds up to 20 walls." also shows
  under the tabs, so a finger (no tooltip) sees it. The "+ Screen" board stays where it was but is off, and says why on
  itself: "This wall has 40 screens, the most it holds. Add a wall or move screens." or, at 120 on the canvas, "This canvas
  has 120 screens, the most it holds. Move some to the trash to add more." (`ghostFull` in `screens-model.ts`). It is
  repainted when screens are added on another wall too, which places no board anew. Zooming out stops at
  5 % (`CAMERA_SCALE_MIN`). Fit, and the framing when a canvas opens, go below that (down to 1 %) so a very large wall, or a
  narrow rail, still shows all of it. When a zoom out reaches 5 %, or Fit cannot show everything even at 1 %, a quiet line over the top of the wall says "This is as far out as the wall goes"
  for about two seconds (a polite status for screen readers; no easing under reduced motion). Panning or zooming on at the
  floor doesn't show it again; the next Fit does (`floorHintFor` in `wall-model.ts`, `floor-hint.ts`).
- **Move to wall from a board.** A board's ⋯ menu has **Move to wall…** (before Move to trash) once the canvas has two
  walls; it opens the same walls menu as the selection toolbar's Move to wall, off with the same reason, and ends in the
  same notice with Undo. With one wall it is not in the menu. A flow step's or row member's menu does not have it (the
  group moves together, from its first screen).
- **The open wall removed by the agent.** When a change from the agent takes away the wall on show, the first wall opens
  and a quiet notice says so: "The Admin wall was removed. Showing Main." The user's own delete, and an Undo, say
  nothing more than their own notice.
- **Checks name the wall.** With several walls the Checks panel title is "Checks · Admin wall" and the result line
  "Checked the Admin wall: rendered 6 artboards just now." (busy: "Checking the rendering of the Admin wall…"). A name
  that already ends in "wall" is not doubled. With one wall nothing changes.
- **Screen readers.** The strip is a `tablist`; each tab says it controls the stage, and the stage is a `tabpanel`
  named by the open tab (`aria-labelledby`, its `aria-label` the fallback while that tab is a name field).
- **Undo.** A change is one edit and one Undo, shown in the notices region. A delete that sent screens to the trash keeps
  Undo for 30 seconds (`ttlMs` on `createEditNotice().saved`); the others for the usual 10.
- **Other surfaces.** Present reads the open wall (and Include other walls), the Export sheet sends
  `what: { scope: 'wall', wall }` for This wall and `scope: 'all'` for All walls, the Checks panel sends `{ wall }`.
- **Not wall-aware yet.** The Whole wall picture (PNG, `kind: 'wall'`) has no wall field in `ExportJobBody`, so it still
  draws the arrangement as before; the backend would need to take a wall for it to follow the open wall.
