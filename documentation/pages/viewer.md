# Viewer

## The build strip: what the agent is doing

A pill at the top of the wall while the linked agent works, on the full-screen page and in the rail. Its phases (working, writing, question, done and so on) are listed under [Full-screen page](full-screen-page.md). While the agent is working or writing, it also says what the current call is, if OpenChamber reports it (2.8 or newer).

| The agent | Rail | Full-screen page |
|---|---|---|
| edits or writes a screen | Editing pricing.html | Editing screens/pricing.html |
| reads a file, in the design or elsewhere in the project | Reading theme.css | Reading src/styles/theme.css |
| searches files | Looking through components | Looking through src/components |
| runs a shell command (the command is never shown) | Running a command | Running a command |
| looks something up on the web | Looking something up online | Looking something up online |
| plans | Planning | Planning the next steps |
| hands work to a helper agent | Helper agent working | A helper agent is working |
| runs the design check | Checking | Checking the design |
| lists or reads your designs | Reading designs | Reading your designs |
| does anything else, or OpenChamber doesn't say | Agent is working | The agent is working |

- With no file named, it says **Editing a file**, **Writing a file**, **Reading a file** or **Searching the files**.
- A file that belongs to the open design shows its place in the design (`screens/pricing.html`). Anything else shows as OpenChamber gives it: a path from the chat's folder, or just the name for a file outside it. Long paths are cut with "…"; the tooltip has the whole path. Characters that would reorder or break the line are removed from every file name first.
- The line after the words stays as before ("2 of 4 screens written", "Last saved home.html 1 min. ago").
- The words change at most once a second, so they stay readable while the agent opens many files. A new phase (a question, done, an error) shows at once.
- Screen readers hear edits and writes by name. Reads, searches and commands are not announced; they hear the phase ("The agent is working") and can read the words on screen.
- A chat with no project has no calls to show; the strip works from saved files alone.
- A design system's page shows the same strip, with the same words, while the agent works on the system.

Code: `src/ui/model/tool-model.ts` (words), `src/ui/model/build-strip-model.ts` (phases and the once-a-second rule), `src/ui/components/build-strip.ts`. Screens: `test/ui/visual/scenarios/build-strip.mjs`.

## A design's system

Where a design shows which design system it uses, and how to change it or take an update. Same behaviour on the full-screen page and in the rail; only the layout differs.

### What's on it
- **The chip.** Full-screen: at the left end of the header status area, before Checks. Rail: in the second header row, between the Edit/Play controls and the zoom (the title row has no room at 320 px). It reads **Acme**, **Acme (deleted)**, **Acme (draft)**, **Follows the project** (no system linked, the design follows its project's own design files; its title says which project), **No design system** or **Ask me in chat**. It is quiet by default, blue when an update is waiting and amber when the design's copy is damaged. Its accessible name adds the revision, "an update is available", the override count and any copy problem.
- **The popover** (full-screen) or **full-height sheet** (rail), opened from the chip. It says "Using Acme, copied at revision 7.", and "Revision 9 is available." when one is. It lists the design's overrides, each with **Reset to system**. A damaged copy is named ("This design's copy of Acme is missing 2 files."). Buttons: **Review update** (filled only when an update is waiting), **Change…**, **Open system** (only for a Ready system).
- **Change…** lists the other Ready systems and **No design system**. For a design that follows its project, the popover says "This design follows shop’s own design files, so it looks like the rest of the project. Pick a system to use one instead.", and when the project has gained a Ready system of its own since the design was made it is listed as "Shop UI, this project’s". Nothing links by itself. Picking one shows a line such as "12 tokens will change, 4 are new, this design's own 6 stay as overrides." and the button becomes **Use Shop**. There is no confirm step: the design is saved as a version first, then a notice says "Now using Shop." with **Undo** and **Ask the agent to restyle**.
- **The update banner**, under the header: "Acme was updated since this design copied it." with **Review update** and **Not now**. **Not now** hides it for that revision only (remembered per design, key `system-update:<slug>`); a newer revision brings it back. It is hidden while an old version is on show.
- **The update sheet.** Opens with the version ("Acme, revision 7 to 9"), then what changes: tokens changed, new, removed, components, and the overrides that stay. One filled button, **Update this design**. Afterwards: "Updated to Acme revision 9." with **Undo** and **Ask the agent to apply the changes**.
- **The agent switch notice.** If the agent changes the system of the open design: "The agent switched this design to Shop." with **Undo**.

### States & edge cases
- A stale answer (the design changed while the sheet was open) says "This design changed since you opened this. Reload and try again." with a **Reload and try again.** link.
- Undo restores the version taken before the change and reloads the design.
- Nothing shows until the service has answered, so the header never flashes a wrong name.
- Text from a system (names, token names) is always set as text.

### Code
`src/ui/components/system-chip.ts`, `src/ui/wall/feature-system.ts`, pure rules in `src/ui/model/design-system-model.ts` (`test/ui/design-system-model.test.ts`). Screens: `test/ui/visual/scenarios/design-system-chip.mjs`.

## Notices and the wall
A notice or banner appearing above the wall (or going, or changing its words) never moves the boards: they stay exactly where they were on every frame, at the same zoom. That holds for the fitted view and for one you panned or zoomed, before the notice came or while it is up, and with a pin's thread open. Only the wall's top edge moves, sliding to its new place over 160 ms to reveal or cover the notice (at once with reduced motion), and the view follows the edge on the same frame. A pan or zoom made while the edge slides lands exactly where the gesture puts it, and a drag held still through the slide moves nothing. With the side dock open (Versions, comments), its top edge slides level with the wall's. A view you moved keeps its zoom and your position; it is never fitted again by a notice, only by Fit or a first open. Dragging the rail wider or narrower fits an untouched view again and leaves a moved one alone.

## Properties (hand styling)
Click a part of a design and choose **Properties** in the selection toolbar (or Ctrl/⌘+\\ for the last part clicked) to change how it looks by hand: text, fill and border, spacing, layout, size and position, effects, and a picture's fit. On the page it opens in the side dock beside the wall; on the rail it is a sheet, a bottom sheet with the wall above it when there is room. A phone views only and has no Properties.

Values preview on the part as you type and nothing is saved until **Apply**, Enter, leaving the panel, or clicking another part: then one edit, one version, one Undo. Esc puts every value back. A value that would be refused says why under its field and Apply stays off. **Arrange** moves the part up or down, groups, ungroups or deletes it. A part a script made, or one that can't be styled, says so with **Ask the agent**. A file that changed meanwhile keeps your values with **Reload and try again**. The text colour says its contrast in words, over the fills behind it; where a picture, an effect or another layer changes how the text looks it says it can't be measured (the table in [Hand styling](../features/hand-styling.md#what-the-contrast-line-measures)). Colour, type, spacing, radius and shadow fields list tokens (the linked system's, else the design's own tokens.css, "From this design"); choosing one writes `var(--name)`. **Copy look** and **Paste look** (Ctrl/⌘+Alt+C and V) carry the visual properties to another part in one edit. On a selected part, Shift+H and Shift+V flip it, Alt+arrows move it (a swap inside flex or grid, pixels when placed absolutely) and Alt+Shift+arrows resize it; resize handles sit on the part while the panel shows it and follow its box after every write. A part that is turned, flipped or scaled (or sits in one that is) has no handles (Alt+Shift+arrows still resize it). On the rail the view moves the part above the panel's sheet when it opens, and while the sheet is open a click on a part opens no comment card (close the panel to comment; typed text is kept). Not yet: see [Hand styling](../features/hand-styling.md#not-yet).

**Layers and Code.** The **Layers** button (on a phone, Layers in the ⋯ menu; or Code in the selection toolbar) opens a drawer with two tabs: Layers, the screen's elements from the file with filter, select, hide, lock, group and delete; and Code, the selected part's own style and rules as text with Revert and Save. When the file changes under a draft and the panel can't prove the draft is still on its rule, Save goes off with "This file changed"; **Reload and try again** gives the typed text back in a **Your text** box to copy, never into another rule. **Replace picture** and **Crop** join the selection toolbar for a picture or video. All four are described in [Hand styling](../features/hand-styling.md); screens are in `canvas-layers.mjs`, `canvas-code.mjs` and `canvas-media.mjs`.

Flow: change a colour (3 steps: click the part, Properties, type and Enter). Copy a look (4: click, Ctrl+Alt+C, click another part, Ctrl+Alt+V). Rules and sentences: [Hand styling](../features/hand-styling.md). Screens: `test/ui/visual/scenarios/hand-styling.mjs`.

## Arranging boards
On a canvas, in Edit mode on the full-screen page or in the rail of a computer or tablet, boards move freely and stay where you put them, even when the
agent rewrites the design. Drag a board (or a grouped row by its header), Shift+click or Shift+drag to select several,
use the arrow keys to nudge, and the floating toolbar above the selection to align, group, lock or tidy them up.
**Tidy up** in the header (also on a right-click on empty wall) puts every unlocked board back where the agent put it.
Each change is saved as one hand edit with **Undo**; a drag or a nudge says nothing, the rest get a short notice.
The minimap at the bottom right shows the whole wall and where you are; drag its frame to pan, or hide it.
The first time a wall can be arranged, a one-line tip floats at the bottom ("Drag a board to move it. Tidy up puts them
back.") with a × to put it away; it shows once per person, and in the rail it has its own line under the wall. A board you have selected shows the open hand, a
board in the air the closed hand and sits above the others while it travels. A saved arrangement's failure notice goes
as soon as a later change saves.

The rail of a computer or tablet arranges as the page does, with the same layout. A phone shows the arrangement but
doesn't move boards: a drag there moves the wall. In the rail the minimap starts as the **Map** button under 400 px; a
phone has it from 400 px only.

Flow, from opening a canvas: drag a board (1 step, saved on drop). To line two up: Shift+click each (2), **Align**
(3), pick the edge (4). To undo any of it: **Undo** on the notice or Ctrl/⌘+Z (1).

**Notes on the wall.** The same wall also carries notes, stickies, sections and arrows. **Add** in the header (an icon in the rail), the
right-click menu or the keys N, S and Shift+S makes one, written in place; double-click edits, a section carries the
boards inside it, an arrow joins two boards or notes. The agent's own notes show with an **Agent** mark and can be edited
like any other. A phone shows them and changes none. Fit takes them in.

Everything else (snapping, keys, New chips, what happens when a save fails, the notes in full): [Free canvas](../features/free-canvas.md).
Screens: `test/ui/visual/scenarios/free-canvas-arrange.mjs`, `free-canvas-first-run.mjs`, `free-canvas-surfaces.mjs`, `free-canvas-notes.mjs`.

## Sizes
Every board's header says its size ("Laptop · 1280×800"). In Edit mode on a canvas that size is a button: press it and a
small menu opens for that board, or use the screen's ⋯ and pick **Sizes…** (the ⋯ is on a screen's first board; every
other size is reached from its own header). On the full-screen page the selection toolbar has the same menu under
**Size** when one board is selected. The rail and a phone show the same menu and the pickers in a full sheet. Under a
finger the size and the ⋯ are 44 px tall targets at any zoom (they reach above the header line, which stays where it was),
side by side and never one under the other: the ⋯ keeps 44 px across and the size takes what is left, so on a header too
narrow for both the ⋯ is the one to press (its menu has Sizes…). The ⋯ beside a row or flow title reaches only as far
as the free space under the board above, so it is shorter than 44 px where that space is tight.

- **Add size…** opens a picker: Screens (Phone, Tablet, Laptop, Desktop), Other sizes, Print (Letter and A4, portrait or
  landscape), Responsive, or a custom width and height with a name. A size the screen already has is greyed out and
  says so. **Add size** stays off until a size is picked and its tooltip says "Choose a size first." A design holds up
  to 8 sizes.
- **Change size…** gives this board another size of the same kind, or a custom width and height. What it can't become
  is greyed out with the reason.
- **Save as a size…** (responsive boards): names the width the board has now and keeps it as a size of this screen.
- **Rename size…** and **Remove size**. A name another size has is refused under the field with the service's
  sentence, and what you typed stays. Remove has no question: a notice names the screens that fall back to another
  size and keeps **Undo** for 30 seconds. The last size can't be removed and the entry says why.
- **Set as thumbnail** makes this board the library card's picture (**Use the default thumbnail** takes it back).
- A **responsive** board has a handle on its right edge (not on a phone, and not on a board drawn narrower than 60 px). Drag it, or focus it and use the arrow
  keys (12 px, Shift and an arrow 120 px, Home and End for the ends). The width stays between 320 and 1,920, snaps to a
  size the design already has within 12 px and says what it matched ("1,280 wide, same as Laptop"). One pause after
  the last key, or letting go of the pointer, saves it as one change.
- A **print** board has a strip under it with the number of pages and the page numbers, at most 20 with "and N more
  pages" after them, and a button that makes the board tall enough to show every page (and back to one page).
- All of it works on the current design only. On an old version every entry is off and says "Back to the current design to change sizes." Every change goes through the same Undo as other edits (Ctrl or ⌘+Z).

## Walls
A canvas can hold several walls, each with its own screens. On the full-screen page a strip of tabs sits over the wall:
one tab per wall with its screen count, **Add wall** at the end, and ⋯ for the open wall's actions. A canvas with one
wall shows the strip too, with a single tab, so the first extra wall is one click away. On the rail the same walls are
a **Wall** select under the header with a **Manage** button that opens a list (44 px rows, a ⋯ on each) holding the
same actions, and **Add wall** at its foot. With one wall the rail keeps **Manage** (it is how the second wall is added)
and drops the select, which has nothing to choose between. A phone has the select and nothing else: it switches walls,
changes none, and shows nothing at all while there is one wall.

- **Switch** with a click, Left and Right (Home and End), or the rail's select. The wall changes in a blink and each wall
  keeps the zoom and position you left it at, until you close the design.
- **Add wall**: type the name in the strip (it starts as "Wall 2", the next free one). Enter adds it and opens it, Escape
  puts everything back. A name that is taken, empty or too long stays typed with the reason under the strip. A new wall is
  empty and says so: "Admin has no screens yet." with **Ask for a screen**, which fills the ask bar.
- **Rename**: double-click the tab, F2, or ⋯, Rename. Enter saves, Escape cancels, and a name the service refuses stays in
  the field.
- **Reorder**: drag a tab, or Alt+Left and Alt+Right, or ⋯, Move left and Move right.
- **Duplicate** (⋯): a dialog names the copy ("Site copy") and shows "Copying 3 screens…" until it is done. It is all
  or nothing; at 20 walls or past the screen caps it says which limit stops it and nothing is copied.
- **Delete** (⋯): a small sheet asks what happens to the screens: **Move them to the first other wall**, or **Move to
  trash**. When that wall has no room (40 screens) the first choice is off and says so, and trash is already picked.
  An empty wall just goes. One Undo on the notice brings it all back (the trash choice keeps Undo for 30
  seconds).
- **Move to wall**: select screens (Shift+click) and use **Move to wall** in the selection toolbar, then pick the wall,
  or use **Move to wall…** in one screen's ⋯ menu. A wall with no room (40 screens) says so in the menu.

Present, Export and Check use the open wall. Present's ▾ menu has **Include other walls**; on the rail the Manage list
has "Present every wall, not just this one". The Export sheet offers **This wall** and **All walls**. The Checks panel's
**Check rendering** runs for the open wall and names it in its title and result ("Checked the Admin wall: …"). A wall past
40 screens shows its first 40 and a line says how many aren't shown. At a cap the "+ Screen" board stays, off, and says
which limit stops it. If the agent removes the wall on show, the first wall opens with a notice saying so.

Every change is one hand edit with one Undo (the notice, or Ctrl/⌘+Z), like the rest of the wall. An old version on show
turns the changes off with a reason. Flow: add a wall (3 steps: Add wall, type the name, Enter); move a screen to it
(3: select, Move to wall, pick the wall).

Screens: `test/ui/visual/scenarios/canvas-walls.mjs`. Rules and sentences: [Canvas walls](../features/canvas-walls.md).
