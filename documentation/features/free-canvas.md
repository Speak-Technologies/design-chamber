# Free canvas: arranging boards

Phase 4 lets the user arrange a canvas by hand: drag boards anywhere on a wall, resize them, add notes, lock
what should stay put and pick the board the library card shows. The agent still decides what is on the canvas
(`design.json`); the user decides where it sits. This page covers what the user does on the wall (first) and what
the local service does with the arrangement (after). Notes, stickies, sections and arrows on the wall have their own
section below.

Spec: `documentation/specs/phase-4-library-and-canvas-technical.md` AD-C1 to AD-C6, D.2 and §K.

## On the wall
Arranging happens in Edit mode on a canvas, on the full-screen page and in the rail of a computer or tablet. A phone shows
the arrangement exactly as placed and never moves anything (see the end of this section). Present, Play and an old version
on show move nothing either.

**Moving boards**
- Drag a board by its picture or its label. It follows the pointer with no lag, across other boards' frames (they
  take no pointer input in Edit mode), and eases into place over 120 ms when dropped. The drop is saved as one
  change; the board stays selected.
- If the rail is made wider or narrower while a board is held, the board stays under the pointer. A wall that was
  fitted fits again when you let go.
- A click that doesn't drag is still a comment, as before, and clears the selection.
- A grouped row moves by its header.
- Boards snap to an 8 px grid and to other boards' edges and centres (6 screen pixels from them); a guide line
  fades in while they line up. Hold Ctrl (⌘ on a Mac) to place freely. With boards selected, hold Alt and point at
  another board to see the gaps between them.
- Arrow keys nudge the selection 1 px, Shift+arrow 10 px. A burst of nudges is saved as one change.

**Selecting**
- Shift+click adds or removes a board. Shift+drag on empty wall draws a selection box. Ctrl+A (⌘+A) selects every
  board on the wall. Escape clears the selection, and so does a click on empty wall.
- Tab reaches every board's label; a label with keyboard focus selects its board.
- A finger moves only a board that is already selected, so a swipe on a touch screen still moves the wall.

**The selection toolbar** floats just above the selection (below it when there's no room, beside it when the selection fills the view), never over it, and
steps out of the way while boards move. On a narrow rail it scrolls sideways (a mouse wheel over it works too), and the
edge with more past it fades and gets an arrow button. It says how many boards are picked and offers:
- **Align**: left, centre or right edges, top, middle or bottom edges, and Spread out across or down (three or more);
- **Group** / **Ungroup** (Ctrl+G or ⌘+G): grouped boards move together and their labels carry the group's tag;
- **Lock** / **Unlock** (Ctrl+Shift+L or ⌘+Shift+L): a locked board shows a lock on its label and can't be dragged,
  nudged, aligned or tidied. Trying says "This board is locked. Unlock it to move it.";
- **Tidy up**: those boards go back to where the agent put them.
Each action is one change with a notice such as "Lined up 2 boards", "Grouped 3 boards" or "Locked 1 board",
with **Undo**. An action that can't apply is off and says why ("Select two or more boards to line them up.").

**Tidy up the whole wall** from **Tidy up** in the header, or right-click on empty wall (the menu also has **Select
all boards**). Every unlocked board eases home over 200 ms (at once with reduced motion) and the notice says "Back
to the agent's layout." with **Undo**, adding "2 locked boards stayed put." when some did. With nothing to tidy it is
off and says "Everything is already where the agent put it."

**New boards.** A screen the agent adds whose usual spot is taken lands in the new lane to the right of the
arranged boards, with a **New** chip on its label. The chip goes once you select or move the board, and stays gone
(remembered per design in OpenChamber's storage, key `new-seen:<slug>`, up to 500 boards). The chip marks only what the
agent added since you last arranged: whenever you move something, every board on the wall at that moment counts as
seen. So a board that was already there and gets pushed to the new lane because you dropped another board on its spot
carries no chip; it is yours, not new. (A wall arranged before this was added has no such record yet, so it keeps the
old behaviour until your next move.)

**The cursor.** Over a board in Edit mode the cursor is the comment crosshair, because a click that does not drag
still places a pin. A board that is selected shows the open hand (it is the one you are about to move), and every board
being moved shows the closed hand. A grouped row's header always shows the open hand. While a board is held it is drawn
above the boards it passes over (and so is the whole selection), and goes back to its place in the stack when dropped.

**First-run hint.** The first time a wall can be arranged, a small line floats near the bottom of the page (in the rail it
has its own line under the wall, so it covers nothing): "Drag a board
to move it. Tidy up puts them back." with a **×** to dismiss it. It waits about a second for the wall to be calm, shows
once per person (`arrange-hint` in OpenChamber's storage, written when it first shows), goes by itself after 14 seconds,
and goes the moment you pick up or select a board, open a comment or edit a note. It never shows on a phone or in Play
mode, takes no clicks outside its ×, and never moves the boards.

**A long note.** Text that runs past the end of a note or sticky is cut at the card's edge with a fade and an
ellipsis (…) at the bottom right. Hover the card to read all of it in the tooltip, or open it to edit.

**The minimap** sits at the bottom right of the wall: a block for every board, note and drawing, and a frame for what is on
screen. Press anywhere on it to centre the wall there, or drag the frame to pan. **Hide** (the ×) leaves a small
**Map** button; the choice is kept per surface (`minimap:page`, `minimap:panel`). It is there at every width; on a wall
narrower than 400 px it starts as the **Map** button. A phone has it from 400 px only. An empty wall has none; it shows
**+ Screen** as before.

**When saving goes wrong**
- A save that fails puts the boards back where they were and says "Couldn't save the arrangement" with the reason.
  The notice goes by itself as soon as a later move or note saves, so an old failure never sits on a wall that works.
- An arrangement another window changed: the wall shows it as it is now and says "The arrangement changed in another
  window. The wall shows it as it is now."
- An unreadable `layout.json`: a banner says "Your arrangement couldn't be read. The agent's layout is showing." and,
  under it, "Start a new one to move boards again. The old one stays in Versions." with **Start a new arrangement**. Only
  that button replaces the file; until then the wall shows the agent's layout and nothing is written.
- Past 3,000 boards, the service's sentence: "A canvas holds up to 3,000 boards."

**The rail** of a computer or tablet arranges as the page does, with the page's own layout: drag, selection, the toolbar,
Tidy up and Undo, dragging a screen's label to reorder the list, and up to 12 live screens. Width and resize handles
come off a board drawn narrower than 60 px on screen, in the rail and on the page. **A phone** shows the arrangement as placed (direction rows and rows wrap at two per line until anything is arranged). A drag there moves
the wall, never a board: no selection, no toolbar, no Tidy up, nothing saved.

**Keys at a glance** (Edit mode on the page; none of them clash with Present's): arrows and Shift+arrows nudge,
Ctrl/⌘+A selects all, Ctrl/⌘+G groups or ungroups, Ctrl/⌘+Shift+L locks or unlocks, Escape clears the selection,
Ctrl/⌘+Z undoes the last change. With a coarse pointer the toolbar buttons and the minimap's controls are 44 px.

Code: `src/ui/wall/arrange-controller.ts` (input, snapping, actions), `feature-arrange.ts` (saving, notices, the
banner, New chips, the right-click menu), `arrange-toolbar.ts`, `arrange-hint.ts` (the first-run hint), `minimap.ts`, `board-set.ts` (placing the boards),
pure rules in `src/ui/model/arrange-model.ts` and `snap-model.ts` (`test/ui/arrange-model.test.ts`,
`test/ui/snap-model.test.ts`), styles in `src/ui/styles/free-canvas.css`. Screens:
`test/ui/visual/scenarios/free-canvas-arrange.mjs` (page), `free-canvas-first-run.mjs` (the hint, a held board's stacking,
New chips), `free-canvas-surfaces.mjs` (rail, phone, empty wall),
`free-canvas-perf.mjs` (80 boards and 500 notes; frame times printed).

## Watching the agent build

A canvas wall plays each of the agent's saves back screen by screen, with the same bar, pointer and kept list as a
board and a data page. The full rules and wording are in [Watching the agent build](watch.md).

- **Which screens.** Only screens on the open wall play. A screen the agent lists with no file written yet has no step.
  A new screen takes the first step at its first size, in the list order, then one step for each other size:
  `Adding the Checkout screen`, then `Adding Checkout, Phone`. A changed screen is `Updating the Checkout screen`.
  Drawings and notes the agent adds to the canvas are one step at the end, `Adding notes to the canvas`, with nothing
  held.
- **How a screen arrives.** A held screen keeps its frame's place with today's placeholder and fades in once its frame
  is ready. A paused, missing or failed frame is shown as it is. The frame loads at its normal turn under the live
  screen budget; playback never loads a frame the budget would not. A held board counts in that budget like any other.
- **While the agent writes.** When the linked chat (or its running helper) has an `edit` or `write` call naming a
  screen's file on the open wall, the pointer waits beside that screen's name until a save lands.
- **What holds nothing.** Present, Play, compare and an old version show everything. A page design keeps today's
  build strip, with no pointer and no playback. A canvas keeps working as usual during playback: arranging, editing,
  exporting, checks and versions see every screen.
- **Your edits.** A board the user reaches for or works on is not taken from them: its step plays and it stays on the
  wall. A change made in the arrangement is the user's and appears at once. On the canvas's `drawings.json`, and on a
  whiteboard's `board.json`, the guard keeps what the user changed during a turn against the agent's saves; the kept
  list hangs under the bar, and Use the agent's has no Undo. The user's last save is kept in Versions. The rules are
  in [watch.md](watch.md#your-edits-stay-while-the-turn-runs).

## Notes, stickies, sections and arrows
These are drawn on the wall as part of it (they are never design frames and never run anything; link cards, below,
are the exception). In Edit mode on a
canvas, on the full-screen page and in the rail of a computer or tablet, they can be added and changed. A phone shows them
exactly as placed and changes nothing: no bottom row, no keys, no editor (the same rule as arranging boards).

**Adding.** The row at the bottom of the wall has Note, Sticky note, Section and Arrow (and **Link card** under **+**); press one, then click the wall.
The row's other tools are in [Drawing on a canvas](canvas-drawing.md). The same entries are on a right-click on empty wall (the new one lands at the pointer). The keys do it too, with the wall focused: **N** a note,
**S** a sticky, **Shift+S** a section. A new note opens in place with the cursor in it, in the middle of the view; a new
note never lands exactly on top of another one, and the wall moves a little when a new note or sticky would open partly
off screen. The text size of a new note follows the zoom so it can be read.

**Writing.** Double-click a note (or select it and press Enter) to edit its text where it stands. Ctrl or ⌘+Enter, or
clicking away, saves it. **Escape** while a new note, sticky or section is written keeps its words too, as on the whiteboard; while
an old one is edited it cancels the change. A note left empty is removed. Nothing is sent until the note
has text, and a note that fails to save opens again with what was typed. The text is plain with a little formatting
(`**bold**`, `*italic*`, `` `code` ``, `- ` and `1. ` lists, `[a link](https://...)`). It is shown as text, never as
HTML. A link opens only after "Open this link in your browser?".

**The four kinds**
- **Note**: a text card in the floating-surface colours; the text size (Title, Heading, Subheading, Body) is set from its
  toolbar.
- **Sticky**: a square, coloured card (yellow, orange, pink, green, blue, purple, gray). The colour is the page
  background mixed with a hue from the theme, so it follows light and dark; its text always keeps at least 4.5:1 contrast
  (checked in the harness for every colour in both themes). The text grows with the size of the sticky.
- **Section**: a dashed region behind the boards with a title. Only its title and its handles take presses, so dragging
  across it still pans the wall. Boards (and notes) whose centre is inside it are its members, worked out when something
  is dropped; **moving a section moves its members in the same saved change** (a section with a locked member does not
  move). Resizing a section takes in whatever is inside it afterwards. Select boards first and press Shift+S to wrap them.
  Sections do not nest.
- **Arrow**: a line with a head between two boards or notes, straight or with right angles, with an optional label.
  Start one with **Arrow** on a selected note's toolbar, or from the right-click menu (with one board or note selected it starts from that one, otherwise click both ends), then click the other end (or use the
  arrow keys to move through the boards and notes and Enter). Esc cancels. With **Arrow** in the bottom row, drag from one to the other. An arrow goes when either end goes.

**Changing.** A press on a note selects it and shows its toolbar (Edit, Size or Colour, Arrow, Lock, Remove). Drag to
move, drag a corner handle to resize (snapping and the 8 px grid as for boards; Ctrl or ⌘ turns snapping off). The arrow
keys move a selected note 1 px (Shift 10 px) and Alt+arrows resize it, so nothing needs a drag. **Lock** (Ctrl or
⌘+Shift+L) and Delete work as for boards. Every change is one saved change with the same notice and **Undo** as a board
move, and the same put-back with a sentence when the save fails.

**The agent's notes.** A note the agent wrote in `design.json` shows the same way and carries a small **Agent** mark (it
is left off when the wall is zoomed out so it doesn't cover the note). The user can edit its text, move it, resize it or
remove it; the change is stored in `layout.json` under `noteEdits` and the agent's file is never touched. From then on
the agent's own later text or place for that note is ignored, and `design_check` says the user edited it.

**Find and replace in drawings** (`drawings.json`, what the user draws over the screens) covers drawn text, shape labels,
table cells and connector labels, on this wall or on all walls ("This screen" leaves them out). They are listed as "Drawing on
<wall>".

- Stepping to one opens its wall, picks the drawing and pans to it without changing the zoom. After Replace, the pick moves
  on with the list.
- Words still being saved are saved before the search, and the list is found again when the drawings change.
- A phone lists and steps through them; nothing there can be replaced. An old version lists no drawings, since none show.
- Screens, notes and drawings are replaced in one edit: all of it is saved or none of it, with one version and one Undo.
- Only the found words change in the file. Everything else in it stays as it was written, the agent's own keys included.
- A locked drawing, or one in a locked group, is found and left as it is. Words in a mention are not searched.
- If the drawings changed since the search, nothing is replaced and Find asks to search again. Undo needs the files as the
  Replace left them, so something drawn after it has to be undone first.
- Refused with a sentence: words longer than their place holds, a drawn text left with no words, a file from a newer version.

**Find and replace** (WP-C6) also searches the text of notes and stickies on the chosen walls (never a section title or
a note the user deleted). Replace all writes the user's notes in place and the agent's notes as the user's edit
(`noteEdits`), in the same version and Undo as the screens it changes; a note it would leave empty or make too long
refuses the whole Replace. A note the agent placed with no wall counts on every wall, as it shows there. Rules:
`documentation/features/edit-on-canvas.md`, "Links between screens and Find and replace".

**Fit and the minimap** take the notes and the drawings into account, so one placed far away is not lost. A wall with
neither fits exactly as before.

**In the saved picture of the wall** (Export, Whole wall) a sticky has its colour, and a note's text has the size it has on
the wall, smaller with the picture but never under 13 px. Notes, stickies and link cards lie over the screens and sections under
them, as on the wall.

**After Reorder.** Reordering screens on a wall where some boards are arranged moves only the boards that are not
arranged; the notice says "Order changed. Your arranged boards stayed put."

Flow, from an open canvas: add a note: N (1), type (2), Ctrl or ⌘+Enter (3). Draw an arrow: select the note (1),
**Arrow** (2), click the board (3). Undo any of it: **Undo** on the notice or Ctrl or ⌘+Z (1).

Screens: `test/ui/visual/scenarios/free-canvas-notes.mjs`; the 500-note timing is `free-canvas-perf.mjs`.

## Link cards
A card on a canvas that shows another design from the same designs folder. It can only point at a page or a canvas
there. There are no web address cards.

**Adding** (full-screen page, Edit mode): **Add** (or a right-click on empty wall), **Add link card…**, then pick a
design (the search matches titles and folder names). The card lands in the middle of the view, or at the pointer, and
is selected. A canvas holds up to 50 cards.

**What it shows.** A title bar with the design's name, Page or Canvas, and **Open**. A page runs inside the card in the
same frame boards use (`sandbox="allow-scripts"`, never `allow-same-origin`, with the frame's CSP), laid out at the
page's first size (a 1280 wide laptop if it lists none) and scaled to fit. A link inside it goes nowhere and nothing
it saves is kept: the only things heard from it are Ctrl+wheel and the canvas keys (zoom, Fit, Esc), in Play or an old
version, so the canvas zooms over a card as it does over a board. It runs only while the card is at least 160 px wide on screen and
in view, and only a few at a time (a quarter of the board budget, at least one); otherwise the card shows the design's
picture. A canvas always shows its picture, so a card never draws a wall inside a wall: two designs that link to each
other stop after one level. In Edit mode a press selects the card; in Play mode the page inside can be used.

**Opening.** **Open** on the title bar or the toolbar, a double-click, or Enter on the card. A phone shows cards and
opens them, and changes nothing. Back from the design goes to the designs list.

**Changing.** A card is changed like a note: drag to move, drag a corner to resize, the arrow keys, Lock, Delete or
**Remove card**, arrows to and from it, sections, **Undo**.

**When there's nothing to show** the card says why: "Loading…", "Waiting for the agent." (nothing written yet), "This
design isn’t there any more." (with **Remove card** where the wall can be changed), "A card can only show a page or a
canvas.", "This design didn’t load." or "Couldn’t load your designs." (both with **Try again**).

**By hand.** A card is an entry under `notes` in the design's `layout.json`:

```json
{
  "schema": "design-chamber/layout@1",
  "notes": [
    { "id": "link-1", "kind": "link", "wall": "main", "x": 0, "y": -700, "w": 640, "h": 480, "target": "pricing-page" }
  ]
}
```

`target` is the other design's folder name. `wall` is the wall's id (`main` for the first wall), and `x`, `y`, `w`, `h`
are canvas pixels. A card whose `target` isn't a folder name is ignored with a warning. `design.json` notes can't be
link cards. `layout.json` is Design Chamber's own file, so `design_check` warns when it isn't in the form Design
Chamber writes.

**In pictures.** The whole wall export draws each card with the design's name and its thumbnail as it stands (the
design is never rendered or run for it): the name alone when there's no thumbnail yet, and the card's own sentence when
the design is gone or isn't a page or canvas. A card on a data page or a whiteboard is headed with that item's title,
as on the wall. The check picture draws a box that names the target's folder.

Screens: `test/ui/visual/scenarios/link-cards.mjs`; rules: `test/ui/link-card-model.test.ts`.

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

## Sizes (the service side, WP-C4)
Each size change is one hand edit (op `size`): one version first, one Undo, one line in the agent's ledger. It writes
`design.json` (the sizes and which screens show them) in one write that is refused if the screen list or the sizes
changed since the wall drew them ("The design's sizes changed while you were working. Nothing was changed.").
- **Add size**: a size from the presets (Phone, Tablet, Laptop, Desktop, Social post, Story, Poster A3, Slide, Letter,
  A4) or a custom one goes on this screen only. An identical size the design already has is reused. A design that
  never listed its sizes gets Laptop and Phone written out first. Up to 8 sizes; names are 1 to 40 characters.
- **Change size**: when only this screen (with its flow, row or directions) uses the size it changes in place, so its
  comments and arranged positions stay; otherwise the screen moves to a new size named like "Laptop 1440×900" and
  the other screens keep theirs.
- **Save as a size**: a responsive board's width becomes a fixed size of that screen, at the responsive size's height.
- **Responsive** widths are 320 to 1,920 px and snap to the design's widths within 12 px. **Print** sizes are Letter
  or A4, portrait or landscape, and show up to 20 pages on the board with "and N more pages".
- **Undo** puts the sizes back exactly, and is refused once the agent changed them since.
- **Rename size**: only the name changes (1 to 40 characters on one line). A name another size has, in any case, is
  refused: "Another size already has that name. Choose another name."
- **Remove size**: the size leaves the design. A screen that showed it with others keeps the others. A screen that
  showed only it keeps its file and falls back to a size its flow, row or directions still show, else the design's
  first size, and the notice says so ("Home now shows Laptop."). A screen that showed every size shows the rest. The
  last size can't be removed: "A design keeps at least one size, so this one can't be removed." Undo puts the size
  and every screen's sizes back. Comments and arranged positions on the removed size stay in the files and come back
  with Undo.
- Set as thumbnail is the layout edit above; a thumbnail on a removed size falls back to the default.

### Sizes (what the user sees, WP-C4)
- A board's size in its header opens the **sizes menu** (the screen's ⋯ has **Sizes…** too, for its first board; the
  selection toolbar has **Size** for one selected board). Entries: Add size…, Change size…, Save as a size… (responsive
  only), Rename size…, Remove size, Set as thumbnail. A refusal is said where the user is looking: under the field of
  the dialog (which keeps what was typed) or in a notice. The service's sentences are shown as written.
- The rail and a phone use a full sheet for the pickers; the page uses a dialog. A phone has no width
  handle: they can still add, change, rename and remove sizes.
- **Width handle** on a responsive board: a slider (`role="slider"`, 320 to 1,920) with a live "1,148 wide" readout,
  the same 12 px snap as the service. The width leaves as a `layout` edit (reason `resize`) so it is one Undo step
  with the rest of the arrangement. Its grip straddles the board's edge, and a press anywhere on it (over the board too) drags the width,
  never the board. While a mouse or pen button is held on the wall, no hover outline or tag shows over the boards.
- **Print page strip**: the frame reports its document height; the strip counts pages from it (20 shown, then "and N
  more pages") and **Show all pages** sets the board's height to all of them through the same `layout` edit.
- The dialogs and the strip never touch the design's files from the page: every change is a `size` or `layout` edit
  through the service client.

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
