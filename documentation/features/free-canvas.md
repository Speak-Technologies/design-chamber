# Free canvas: arranging boards (the service side)

Phase 4 lets the user arrange a canvas by hand: drag boards anywhere on a wall, resize them, add notes, lock
what should stay put and pick the board the library card shows. The agent still decides what is on the canvas
(`design.json`); the user decides where it sits. This page is what the local service does with the arrangement.
The wall, the rail and their menus are described with the viewer pages as they ship.

Spec: `documentation/specs/phase-4-library-and-canvas-technical.md` AD-C1 to AD-C6, D.2 and §K.

## Where the arrangement lives
In `layout.json` in the design folder, next to `design.json`. Only Design Chamber writes it, and it always writes
the same tidy form, so any other change to it is easy to spot. It is part of the design: versions keep it, a
restore brings it back, the ZIP export carries it. A canvas without `layout.json` looks exactly as it did before
Phase 4, board for board.

What it holds: board positions (`a:<screen>@<viewport>` for one board, `r:<row>` for a grouped row moved as one),
the user's walls and wall names, which wall each moved screen is on, the user's own notes, stickies, sections,
arrows and link cards, the user's edits to the agent's notes, locks, layout guides and the thumbnail choice. Never
anything about what a screen contains.

## Who wins
- **The user's arrangement wins over the agent's layout.** A board the user placed stays where they put it, even
  when the agent rewrites `design.json`. A screen the user moved to another wall stays there.
- **A new or unplaced board never lands on top of an arranged one.** If its usual spot would overlap a board the
  user placed, it goes to a new lane to the right of everything arranged, in the agent's order. Every surface (the
  wall, the rail, the check picture, the export) uses the same rule, so they always agree.
- **A note the user edited is theirs.** The agent's text for it is no longer shown.

## Saving a change
Every move, resize, Tidy up, note, lock or guide is one hand edit through the same pipeline as every other hand
edit (see [Edit on the canvas](edit-on-canvas.md)):
- the change is a small patch, applied to the file as it is now, so two quick changes never undo each other and
  parts of `layout.json` this build does not know are kept;
- a version is taken before the first change, then at most one per minute while the user keeps arranging;
- the hand-edit ledger says "Moved N boards on Main (layout only)", merged into one line for a minute of
  arranging; locks, guides and the thumbnail choice add no line;
- **Undo** puts back exactly the parts that change touched, and only while they still hold what it wrote. An agent
  rewriting `design.json` in between never blocks it.

Refusals, each with its own sentence and nothing written:
- `layout.json` can't be read (broken by hand, too large, a link): "Your arrangement couldn't be read, so nothing
  was saved. Start a new arrangement? The old one stays in Versions." Only after the user says yes does Design
  Chamber replace it, and only if the file is still the one that was read. The old one is never written over
  without that answer.
- Removing a note that changed in the meantime: "The arrangement changed while you were working. Nothing was
  changed."
- Past 3,000 boards: "A canvas holds up to 3,000 boards." Positions of screens that no longer exist are dropped
  first, oldest first, before this is refused.
- A page design: "Only a canvas has boards to arrange."

## What uses the arrangement
- **Design detail** (`GET /designs/:slug`) carries the parsed layout for a canvas; a version's layout comes from
  `GET /designs/:slug/versions/:vid/layout` so viewing an old version shows how it was arranged.
- **The check picture** (`wall.png`) draws an arranged wall, or one with notes, as placed: boards at their
  positions, notes as text (a note the picture font can't draw shows its kind, NOTE). A wall nobody arranged is
  pictured as before.
- **Whole wall export** pictures an arranged wall as placed, from the `layout.json` of the version being exported.
  Every screen PNG and the PDF stay in the agent's order.
- **Present** can run in arranged order (left to right, top to bottom); screens the arrangement doesn't name follow
  in the wall's order.
- **Set as thumbnail**: the library card shows that board. If the screen or size is gone, or the screen isn't
  written yet, the card falls back to the default thumbnail.

## What the agent is told
- `design_read` (and `dc read`) lists the walls with their screen counts, how many boards the user placed, the
  boards and elements the user locked, the agent's notes the user edited, and the user's own notes. Note text is
  quoted as the user's words, cut to 80 characters on one line, never given as instructions.
- `design_check` reports, all on `layout.json`:
  - warning, when the file is not exactly what Design Chamber wrote: "layout.json is written by Design Chamber for
    the user; your change may be lost.";
  - info, when the agent put a screen on one wall and the user moved it to another;
  - info, when the user edited or deleted one of the agent's notes;
  - info, when a stored position names a screen `design.json` no longer lists.

## Edge cases
- An unreadable `layout.json`: the wall shows the agent's layout with "Your arrangement couldn't be read. The
  agent's layout is showing." and the check warns.
- Positions are clamped to 100,000 px each way from the centre.
- A board key, wall id or note id that isn't a valid id is ignored with a warning; the rest of the file still
  counts.
