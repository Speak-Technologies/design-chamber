# Whiteboard (the open board and its chrome)

What a whiteboard looks like once it is open on the rail, on the phone and on the full-screen page: the bar above it,
the tool bar, the formatting row, the page strip, undo, redo and zoom, the notices band, the comment pins, the
first-use hint, the message box under it and the screens for a board that can't be shown. The canvas itself
(drawing, selecting, moving) is the board view. Specs: `documentation/specs/phase-4-whiteboard.md` (what the
user sees) and `documentation/specs/phase-4-whiteboard-technical.md` (AD-9, AD-18 to AD-20).

**Status:** built end to end, shipped (Phase 4 PR 3), and checked in the visual harness (the `whiteboard-editor`
scenario). Not yet seen on a real host: a folder install, the bundled fonts there, a real phone, a real IME and a
screen reader.

Code: `src/ui/whiteboard/editor/` (`board-editor.ts` connects the board file, the view, the tools, the mind map, the
chrome, the screen-reader mirror, the message box and Versions; `editor-model.ts` holds its rules that need no page),
`src/ui/whiteboard/chrome/` (one file per part, plus `*-model.ts`), `src/ui/whiteboard/a11y-tree.ts`,
`src/ui/whiteboard/type-view.ts`, `src/ui/styles/whiteboard.css` and `whiteboard-editor.css`. Tests:
`test/ui/board/editor/editor-model.test.ts`, `test/ui/board/chrome-models.test.ts`, and the `whiteboard-editor` and
`whiteboard-chrome` scenarios.

## Opening a board

A whiteboard opens from its card in the library like a design. Above the board is one bar: **Library** (back), the
board's title, **Comments**, **Versions** and **Continue in chat** (icons on the rail and the phone). The message box
under the board is hidden until you press **Ask the agent** in the tool bar ([the ask box](../features/ask-box.md)). Every change is saved as it is made; the save status sits by Undo and Redo.

| Where | What it can do |
|---|---|
| Full-screen page | Everything: every tool, the page strip, the formatting row, copy and paste, comments, Versions. |
| Rail (320 to 480 px) | Full editing, as on the page, with a compact tool bar (see "The tool bar by width"): a sticky takes 2 taps (Sticky, then the board), undo, comments and Ask the agent all work. Each open view keeps its own unsaved changes, so the rail beside the page never writes over the page's. |
| Phone | The same as the rail, with 44 px controls. Connector, Line and Comment are under **More tools**. Turned on its side (a window under 480 px tall and wider than tall) the board gets the room: see "A short screen" below. |
| View only (a board the type lets you look at but not change) | Select and Hand, zoom, pages, the message box, and **Open full screen**, which says how to get to the page. A drag, a tool key or Delete changes nothing. |

- **Keys:** Ctrl+Z (Cmd+Z on a Mac) undoes, Ctrl+Shift+Z or Ctrl+Y redoes. Ctrl+C, Ctrl+X and Ctrl+V copy, cut and
  paste the selection; a copy carries the board's own format and plain text, so it pastes into another board or as
  text anywhere else, and plain text from another app pastes as a sticky note (a diagram or outline asks first, see
  [Diagrams and outlines](#diagrams-and-outlines); a data page's part link becomes the part, see
  [Data parts](#data-parts); text too long for a note says that not all of it fitted). Ctrl+D duplicates, Ctrl+A selects
  everything on the page, Delete removes the selection. Nothing happens while you type in a sticky or the message box.
- **Ask the agent:** the chip in the message box names what is selected and the page ("2 sticky notes and 1 shape on
  Ideas", "1 emoji on Page 1"; every kind has its own word: pictures, videos, tables, stickers, drawings and so on); with nothing selected it says "What I’m looking at on Ideas" and sends the part of the page on screen. The
  message carries the page and the item ids, never their text. Removing the chip (its ×) sends the message without
  them; Esc shuts the message box, goes back to where you were and keeps the chip.
  The tool bar's **Ask the agent** and the A key open it; the button shuts it again.
- **Versions:** the same drawer as a design, with **Restore** on each version (a board has no View or Compare yet).
  A restore says "Restored vN" with **Undo**, and never shows as an agent change.
- **Comments:** **C** (or Comment in the tool bar) turns the Comment tool on; a hint at the top says "Click an item, or
  two corners of an area. Esc stops." A click on an item, or Enter on the selected one, opens the card at the top of
  the **Comments** drawer, naming the item by its words now ("Sticky note “Pricing tiers”"). **Enter** adds the
  comment, **Shift+Enter** starts a new line, **Esc** closes the card and keeps the words for next time. A failed add
  says why and keeps the words. The tool stays on until Esc or another tool. The comment is pinned to the item by its
  id and page, so the pin follows the item when the user moves it or the agent rewrites the file. The pin hangs on the
  item's top edge, so it never covers the item's words. When the item is
  gone the pin stays where it was, dashed, and its card and row say "The item this was on is gone. The pin stays where
  it was." A pin opens its thread in the drawer: edit (Enter saves), **Resolve**, **Delete**, **Send this**. The
  drawer lists Open, Sent and Resolved by board page, with **Send N comments to chat** at the foot; a row goes to its
  page and item. The bar's **Comments · N** counts the open ones (the rail's icon says "Comments, N open"). The
  screen-reader mirror adds "2 comments, 1 open" to an item's name. A focused pin opens its thread with Enter or Space,
  whatever tool is on. On a phone a pin opens its thread with a tap. Comments and Versions share the drawer: one at a
  time, and Esc in either gives the keyboard back to the board. Comments are kept by the service with the board (its
  `.chamber/artifact-state.json`), so they are there in every view and after a restart.
- **Comment on an area:** right click (a long press on a phone) on the empty board, then **Comment on an area…**, then
  click two opposite corners (the hint says "Click one corner of the area, then the opposite one", then "Now click the
  opposite corner. Esc cancels."). A dashed box follows the pointer between the clicks. With the Comment tool on, a
  click on the empty board starts an area the same way, and a drag marks one in a single move; with several items
  selected, Enter comments on the area around them. The card says "Area with 3 items" and the words of those items;
  the comment carries the ids inside the area, so sending it tells the agent which items it is about. Its pin hangs on
  the area's top right corner and is never dashed (only a page that is gone detaches it). An area with a corner past
  the board's edge is refused ("That area is off the edge of the board. Mark one nearer the items."), as is one too
  big ("That area is too big to comment on. Mark a smaller one."); an area is never moved to fit.
- **Comments and Versions on the rail** (computer or tablet) dock under the board at half height, with the board live above; drag the bar or press **Full height** for more. The minimap starts open from 400 px and as its button below that, 120 px wide when opened.
- **Comments on the rail and the phone:** on a phone (and a drawer dragged to full height) the drawer covers the board. When a new comment's card opened it
  (the Comment tool, or Comment on an area), adding, **Cancel** or Esc closes it too, so the board and the new pin are
  back in one step; opened with **Comments**, it stays open. On a touch screen the empty list says "Pick Comment in
  the toolbar or under More tools, then tap an item, or tap two corners for an area."
- **Leaving:** Library waits up to 4 seconds for the last save. If it has not landed, a toast says the changes are
  kept on this computer and saved when the board opens again.

## What the user sees

The chrome is a layer over the board. It never changes the board's size, so nothing under it jumps.

| Part | Where | What it does |
|---|---|---|
| Page strip | Top left | One tab per page; a click switches. The ⋯ on the open tab: Rename, Move earlier, Move later, Delete page. The + adds a page. Double click renames. A name being typed (here or in the Pages panel) stays while the agent changes the board; if the agent renames or removes that page, the field closes and the agent's board stands. A single page hides the strip until a second one exists. When the tabs do not fit, the strip scrolls sideways: the open tab stays in view, and an edge with more tabs past it fades. |
| Undo, Redo, save status | Top right | Undo and redo are the board's own history. "Saved" is quiet; "Not saved" is a button that tries again. On a rail narrower than 360 px the passing "Saving…" is left out too, so the page strip keeps its room. |
| Notices | Under the page strip on the page; above the tool bar on the rail and the phone | What the agent or the other view changed and what went wrong. See below. |
| Formatting row | Above the tool bar | Appears when something is selected: colour, size, font (text only) and alignment (text only). Only the controls every selected item takes are shown. One selected picture or video also gets **Alt text** and **Replace file**, and a picture **Crop**. Colour and Size show and say their value ("Size: Medium", a size not set being the one the item is drawn at), or "mixed" when the selected items differ. On a touch screen and the phone it also has **Duplicate** and **Delete** (there is no Delete key or Ctrl+D there), each one undo step and named for what is selected ("Delete 2 sticky notes"); **More tools** lists them too, first, above a line and the tools. Steps to delete on touch: tap the item, tap Delete, 2. |
| Tool bar | Bottom centre | Select, Hand, Text, Sticky note, Section, Draw, Eraser, Shape, Connector, Mind map, Table, Stickers, Comment, **Insert** and **Ask the agent**. Each tool has a tooltip with its key. Insert is a menu (Picture or video…, Table, Emoji…, Template…) and shows only on a board that can be edited. |
| Zoom | Bottom right | The percent opens a menu (50%, 100%, 200%, fit page, fit everything, fit selection). The page also has plus and minus. |
| Pins | On the board | Comment pins follow their item. A pin whose item is gone stays where it was, dashed. Pins closer than a pin fold into a count at low zoom. |
| Empty hint | Centre | One line, "Pick a template, add a sticky with S, or ask the agent." (a phone says "Pick a template, add a sticky note, or ask the agent."), then the template strip and **Ask the agent**. After **Blank** the line names the sticky note instead. |
| Export and Present | The bar above the board | Buttons on the full-screen page; under **More board actions** (⋯) on the rail and the phone. The phone has Present only. |
| Loading | Over the board | Holds the board's thumbnail edge to edge (in a dark theme turned dark and faint, its empty board the page's own colour, as the thumbnail is drawn light), says "Loading board…" only after a second, then fades away when the board is drawn. |

### The tool bar by width

| Place | Tools in the bar | The rest |
|---|---|---|
| Page | All thirteen: Select, Hand, Text, Sticky, Section, Draw, Eraser, Shape, Connector, Mind map, Table, Stickers, Comment; then Insert | |
| Rail 440 px and wider | Select, Hand, Sticky, Text, Draw, Shape, Insert | **More tools**: Section, Eraser, Connector (and Line), Mind map, Table, Stickers, Comment |
| Rail and phone, 360 to 439 px | Select, Sticky, Text, Draw, Insert | More tools: Hand, Section, Eraser, Shape, Connector (and Line), Mind map, Table, Stickers, Comment |
| Rail under 360 px | Select, Sticky, Draw, Insert | More tools: everything else, Text and Hand included |
| View only (a board that can’t be edited) | Select and Hand only | |

Draw has a place in the rail's row at every width, and Connector is under **More tools** even at 480 px: with 44 px
touch tools that row is already full, and **Connect to…** in the formatting row makes a connector from a selected item
in three taps (select, Connect to…, tap the other item).

Switching tools is instant: the button is pressed before anything else happens. With the keyboard, a tool that makes
an item (Sticky note, Text, Shape, Section, Mind map) and then Enter or Space makes it in the middle of the view, as a
click there would: S, Enter is a sticky ready for typing. A tool picked from the bar with Enter or Space, or from a
menu, hands the keyboard to the board, so the next Enter makes the item (Tab to the bar, Enter on Sticky note,
Enter: 3 steps). Enter on a selected item, or a double click, opens its words with the caret after them, a
section's title as a sticky's text; only a section just made has its title selected, so typing replaces it. On a touch
screen the tools are 44 px, so the rail's **Ask the agent** button shows just "Ask" to keep the row inside its box; at the
narrowest rail (under 360 px) it is the icon alone, with its name ("Ask the agent") for a screen reader and as its
tooltip, because the label needs about 16 px more than a 320 px row has. **More tools** shows every
row in full when the window has room for it, above or below the button; with less room it scrolls.

### A short screen

A window under 480 px tall that is wider than it is tall (a phone on its side, 844 x 390, 667 x 375, 932 x 430) gives
the board the height instead of the chrome. This needs 560 px of width: a short rail on a computer keeps the usual
floating tools, with the zoom above the tool bar.

- The tool bar is a **docked strip** under the board, not a bar floating over it, with the zoom at its right end. Every
  tool is still there, in the strip or under **More tools** (which takes the room the window has and scrolls).
- The message box opens as one row (the chip, the field, Send and ×) over the foot of the board and above the strip, so
  the tools stay in reach. A tap on **Ask** and one on **Send** sends. It stays until its ×, Escape or **Ask** again.
- The bar above is a little shorter. With the on-screen keyboard up on a phone the strip goes (the board has the room
  above the keyboard, as in portrait).
- The emoji picker takes the window's height less a margin, covering the strip: the search and the group tabs stay in
  view and the grid scrolls, showing at least two whole rows.
- A 44 px control stays 44 px. Nothing else changes: the portrait phone, the rail and the page keep their layouts.

At 844 x 390 the board is about 284 px tall and nothing but the page button and undo and redo sit over it.

### Notices

- **The agent removed the page <page>.** When the page the change was on is gone, the notice names it and has Undo
  and Dismiss only (there is nothing left there to show); the board shows a page that is left.
- **The agent changed N items on <page>.** Show (selects them), Undo, Dismiss. If some were items you were editing:
  "You were editing 2 of them. Showing the agent’s version." ("You were editing it." when it was the only one), a
  list with **Use mine** per item and
  **Use mine for all**. If earlier undo steps had to be dropped it says so.
- **The agent’s last change to the board can’t be read: <reason>, line N. Showing the last good version.** with Ask the
  agent to fix and Restore the last good version. It has no Dismiss and stays until the file is fixed. The board is
  read only meanwhile. When the file is damaged (it does not parse at all), it says so in plain words: "The agent’s
  last change left the board file damaged (line 20), so it can’t be read. Showing the last good version." and "Ask the
  agent to fix it." With no good version to show, the board's screen says "The board file is damaged (line 20), so it
  can’t be opened." Ask the agent to fix still sends the exact problem to the agent.
- **Not saved: <reason>.** Your changes stay on the board; **Try again**.
- **The agent removed the sticky note you were editing.** (or the text, shape, section, connector, mind map or
  topic) "What you typed is kept: “the first words you typed”" with **Put back** and **Discard**, the same two words as
  in a row of the folded notice (a screen reader hears which item each button is for: "Discard what you typed in
  sticky note “Pair on billing”"). Put back returns the item as
  it was, in its old place, with the words you typed, as one undo step. It never writes over what the agent did since:
  if the agent deleted the item's page, the item goes on the page on show ("Its page is gone, so the sticky note is
  back on Risks."); if the agent added an item with the same id again, yours comes back as a copy and the agent's is
  left alone ("The agent has added its own sticky note in its place, so yours is back as a copy."). A topic goes back
  under its old parent at its old place, or on the map's main topic when the parent is gone too. A topic that had
  topics under it comes back alone: the ones under it stay as the agent left them. If the agent removed the topic and
  then the whole map, Put back returns the map with the topic and your words in it.
  - **Two or more waiting fold into one notice**: "The agent removed 3 items you were editing. What you typed in each
    is kept." with **Put all back**, **Discard all** and a list (open on the page, behind Show 3 items on the rail and
    the phone) with a row per item, named with the first words typed ("Sticky note “Pair on billing”"), each with its
    own Put back and Discard. Open on the rail and the phone, the button reads Hide and the list shows about three
    rows (two on a touch screen, where each row is 44 px tall), then scrolls on its own; an edge with more rows past
    it fades. On a touch screen in the rail and on the phone the button is a 44 px arrow (down to show, up to hide,
    named "Show 3 items" or "Hide 3 items"), so the notice's buttons keep to one row. Put all back says "Put 3 items back with what you typed." and, if some can't land, why.
  - After any of these buttons the keyboard is back on the board, so Ctrl+Z and the arrows work at once.
  - **The notice holds your words, so it never leaves on its own.** It has no ×, it is not timed, and no other
    sentence pushes it out (only the newest two passing sentences show; these notices are counted apart). It goes when
    the item is back or when you press Discard, which lets the words go.
  - **When it can't land**, the notice and the button stay and one sentence says why; pressing again replaces that
    sentence, it never stacks. On a full board: "This board is full (it holds up to 3,000 items and topics), so the
    sticky note can’t be put back yet. Delete something, then try again. The notice stays." Otherwise: "The sticky note
    couldn’t be put back. The notice stays so you can try again."
  - **Up to 20 wait at once.** One more and the oldest is put back for you ("Lots of removed items were waiting, so
    the oldest was put back with what you typed."); only if that fails is it let go, with a sentence that says so.
  - **Leaving the board** (Library, or opening another item) puts every waiting item back first, so the words are
    saved with the board, and a toast says so. If one can't go back, the board stays open that once and says "What you
    typed can’t be put back yet, and leaving the board loses it. Make room and put it back, or leave again to go
    without it." Words removed after that hold the next leave once more. The waiting words live only in the open
    view: they are not in the draft, so closing the app or a reload of the view loses them.
- Also: after Undo on an agent's change, "The agent’s changes to N items are undone." with **Redo**, which brings
  the agent's version back. If your own Undo (the tool bar's, or Ctrl or Cmd+Z) takes that step back, the agent's
  change is there again and the notice goes with the step. And a clash with your other Design Chamber view.

At most three notices show on the page, two on the rail and the phone, and one on the rail with a touch screen
(where each notice's 44 px buttons make it tall), so the band keeps to about a third of the board, a fifth on a
touch rail; the rest are counted ("1 earlier notice") and show as the ones in view go. Waiting words, a failed save and a file that can't be read always stay in view, and the
newest of the rest fill the other places, so a new agent notice is never hidden behind waiting words. A notice slides in with a short fade and move (off with reduced
motion). Agent-written names are cut to 40 characters, flattened to one line and shown as text only.

### Phone and view mode

On the phone the chrome follows the rules in [Phone](../features/phone.md): every control is at least 44 px (the
message box too), the formatting row sits above the tool bar and takes its place while the on-screen keyboard is up.
On the phone and a narrow rail, Move to page, Link, Connect to… and Arrange show as their icons alone, so the row stays short.
A board in view mode has no undo, redo, page add, page menu, formatting row or editing tool, and **Open full screen**
is shown instead; its comment threads can be read and sent but not changed.

### Keyboard and screen readers

- The tool bar is one tab stop; arrows, Home and End move inside it.
- The board is an application named "whiteboard". Tab walks the items in reading order (left to right, top to bottom,
  a section followed by its members) through a hidden mirror of at most 200 nodes: each item has a name such as
  "Sticky, yellow: Pricing tiers" or "Connector from Pricing tiers to Plans".
- **A selected item's toolbar** (the formatting row, after a table's Cell colour and Table options) is reached by keys,
  for every kind of item: **F6** or **Alt+F10** moves focus to its first button, and a screen reader hears "Picture
  toolbar, 3 buttons. Escape goes back to the board." In it, the arrows, Home and End move along it, and so do Tab and
  Shift+Tab; Tab past the last button or Shift+Tab before the first, and **Escape**, give focus back to the board with
  the item still selected (so the keyboard is never trapped there). After a colour, a size or a font is picked, focus
  stays on that button. **Shift+F10** or the Menu key opens a table's menu, and the toolbar of anything else. **F2**
  opens a picture's or video's Alt text; **Enter** on a picture opens Crop (on a video it plays, on a text or sticky it
  edits, on a table it goes into the cells). Tab on the board still moves the selection from item to item. Steps from a
  selected item: Alt text, F2, the words, Enter: 3. Crop: Enter, arrows, Enter: 3. Replace file: F6, Right, Enter: 3. A
  text's colour: F6, Enter, arrows to the colour, Enter: 4. A table's colour: F6, Enter, arrows, Enter: 4.
- Every button has a name; the selected tool, colour and align are shown by shape as well as colour.
- High contrast (forced colours) draws the board in the system's colours whatever the theme: items in the board's
  colour with an outline (a mind map's central topic too, not filled), words, lines and connectors in the text
  colour, the selection and focus in the highlight colour. A field being typed in keeps those colours, and a theme switch while typing repaints it at once.

## Tools and typing

What the tools do on the board and how text is typed (WP-W1-E2). Code: `src/ui/whiteboard/tools/` (the tools and
`createBoardTools`, which the editor wires to the board view), `src/ui/whiteboard/text-editor/`, the pure rules in
`src/ui/model/board/tools/` and `src/ui/model/board/text/`, `src/ui/styles/whiteboard-tools.css`. Tests:
`test/ui/board/tools/` and the `whiteboard-tools` scenario.

### Making things

| Tool | Key | A click | A drag |
|---|---|---|---|
| Select | V | Selects | Moves, or draws a selection box |
| Hand | H | | Pans |
| Text | T | Opens a text where you clicked; it is made once it has words | Sets the text’s width |
| Sticky note | S | A 200 by 200 sticky, ready for typing | Draws it (always square) |
| Section | F | A default section with its title selected | Draws it; items wholly inside go into it |
| Draw | P | A dot | Draws a line (pen, marker, crayon, brush or highlighter; see [Drawing](#drawing)) |
| Eraser | E | Erases the line under it | Erases every line it passes over; Alt erases only the part it passes over |
| Shape | R (the last shape), Shift+R rounded, O ellipse, D diamond; the Shapes menu has all of them | The shape at its default size | Draws it; a circle stays round |
| Stickers | | The picked sticker, 120 by 120 | Sizes it (see [Stickers](#stickers)) |
| Connector | Shift+L | A short arrow to the right | From one item to another (straight, right angles or curved: pick under the board) |
| Line | L | A short line | Straight, no arrow heads |
| Mind map | M | A central topic ready for typing (see [Mind maps](#mind-maps)) | |
| Table | Shift+T | A 3 by 3 table, its first cell ready for typing (see [Tables](#tables)) | |
| Comment, Ask the agent | C, A | Handled by the editor around the board | |

- A drag snaps to other items’ edges and centres and to the grid, with guide lines. Shift keeps it square, Alt draws
  from the centre, Ctrl or Cmd turns snapping off. Escape stops a drag, or goes back to Select.
- After making something the tool goes back to Select and the new item is selected. A new item takes the colour,
  size and line style last used for its kind.
- Every new item, delete, duplicate and style change is one undo step.
- A connector end near an item shows the item’s outline and its four side points; the one it will use is filled.
  An end on an item stays attached when either item moves; an end on empty board stays where it was dropped. The
  line shown while dragging takes the same route the saved connector will.
- Deleting a section deletes what it holds, except locked items, which stay and move out of it. Connectors to a
  deleted item stay. Duplicating a section copies what it holds inside the copy.

### Drawing

- **Draw** (P): drag to draw with a pen, marker, crayon, brush or highlighter. The options row above the toolbar has the
  brush, three line widths (thin, medium, thick) and the colour. The pen, marker, crayon and brush use the ink colours;
  the highlighter starts yellow, is see-through, has flat ends and can use the sticky colours too.
- The line shows as you draw and settles into its smooth shape when you let go (instantly if your system asks for less
  motion). One line is one undo step. A tap makes a dot. Escape in the middle of a line drops it; Escape again goes back to Select.
- A pen with pressure draws wider when you press harder. A mouse and a finger draw at one width. With no pen about, one
  finger draws. While a pen is down, or was used in the last half second, a finger only moves the board, so a
  resting palm never draws.
- A line belongs to the section it starts in. A locked section says so and does not take it. A line too big to save
  says so and is not added.
- **Eraser** (E): a ring shows how far it reaches (wider for a finger) and the lines it would take are outlined.
  Drag over several lines and let go: they all go, as one undo step. Hold Alt to cut a line where the eraser passes and
  keep the rest. It only erases drawn lines, never a sticky, shape, connector or picture, and leaves locked lines alone.
  The back end (or side button) of a pen erases while you hold it, whatever tool is on.
- With the keyboard: lines can't be drawn with keys. Shapes and stickers can: pick one with the arrow keys and Enter,
  press Enter on the board to drop it in the middle of the view, then nudge it with the arrow keys.
- A screen reader hears a line as "Pen drawing, 38 points".

### Shapes and stickers

- **Shapes** opens a menu of every shape in four groups (basic, flowchart, ideas, more). Each tile has a name; arrow keys
  move between them, Page Up and Page Down jump a group, Enter or Space picks, Escape closes. Click the board to drop the
  shape or drag to size it. With a shape selected, the **Shape** button in the row above the toolbar swaps it for another
  and keeps its words, colour and connectors (one undo step).
- <a id="stickers"></a>**Stickers** opens a picker of 14 ready-made stickers (thumbs up, heart, star, check, cross, question
  mark, fire, four arrows, Yes, No and Later). Pick one, then click the board for the default size or drag to size it.
  A sticker is one item: it resizes with the usual handles and lands in the section under it.
- **Connectors** have a style: straight, right angles (the default) or curved. Pick it under the board while the Connector
  tool is on, or select a connector and pick it there (one undo step). Connectors meet the outline of a shape, not
  just its box, and stay attached when the shape moves.

Steps, as walked, on the full-screen page: draw a line 2 (Draw, drag; 4 with a new colour: open the colour, pick it) ·
erase 2 (Eraser, drag) · drop a shape from the menu 3 (Shapes, tile, click or drag) · place a sticker 3 (Stickers, tile,
click or drag) · change a connector's style 2 (select it, pick the style). On the rail, Eraser, Shapes and Stickers are
under More tools, so each of those is one step more (erase 3, shape 4, sticker 4).

### Emoji and Connect to…

- **Emoji:** Insert, then **Emoji…** opens a picker with a search box, Recently used, nine groups and a skin tone button.
  Click or tap an emoji and it lands in the middle of the view, selected; it then moves, resizes, locks and groups like any
  item. Type to search ("heart", "flag"); Enter places the first match; nothing found says **No emoji match "x".** and
  suggests a shorter word. Down goes from the search box into the grid, the arrow keys, Home, End and Page Up and Down
  move in it, Enter places and Escape closes and gives the focus back to Insert. On a phone the cells are 44 px and the
  picker opens above the button when there is no room below. Recently used and the skin tone are remembered on this
  computer, not in the board. If the computer has no colour emoji font the picker says so, and emoji show as boxes.
  In forced colours the picker has only been checked in headless Chrome (a real Windows High Contrast check is still to do).
- **Connect to…** is in the row above the toolbar when one item is selected. Press it, then click or tap the item to connect
  to (a centred pill under the page tabs says so; Esc or **Cancel** ends it). The new line goes from the selected item to the one you picked, in the
  style of the last connector, and is one undo step. Items that cannot be picked say why ("An item can’t connect to itself",
  "These two items are already connected that way") and the mode stays on. By keyboard press Tab or the arrow keys to move
  the outline from item to item, Enter to connect; there is nothing to type.

Steps on the full-screen page: place an emoji 3 (Insert, Emoji…, the emoji) · connect two items 3 (select, Connect to…,
click). On the rail Insert is in the toolbar row, so the counts are the same.

### Typing

- Double click an item, or select it and press Enter, to type in it. Ctrl or Cmd+Enter on a sticky makes the next
  sticky to its right.
- The text stays where the board draws it, in the same size, font and colour, and moves and zooms with the board.
  A sticky’s text gets smaller to fit as you type; past the smallest size the sticky grows taller.
- Clicking anywhere else on the board, leaving the field, or Escape saves (one undo step): what you typed is never lost
  to a key pressed to get out. A sticky you have just made and leave with nothing typed goes again, as if it was never
  made (Redo brings it back).
  Ctrl or Cmd+Z inside the field undoes typing.
- The field is its own: a press, a drag, a double click and a right click in it place the caret, select words and open
  the browser's menu, and never move or select the item under it. A press, a double click or a long press on its bar
  or on a comment pin is that control's too, and a right click there opens neither menu. Text past a box that does
  not grow (a shape, a fixed sticky) scrolls in the field with the wheel or a finger; at the end of the text the
  wheel stops there and never pans the board. Ctrl+wheel or a pinch zooms the board wherever it starts, and the wheel
  over the bar or a pin pans the board as it would next to it.
- Library (Back) with the field open puts its words on the board and saves them before the board closes. If the board
  closes another way, its words go out in the board's last save; if the frame itself goes away first (the app quits),
  they are kept and saved the next time the board opens.
- A bar above the item has Bold, Italic, Underline, Strikethrough, Code, Link, and bulleted, numbered and check
  lists, each with its key (Ctrl or Cmd+B, I, U, Shift+X, E, K). Typing "- ", "1. " or "[] " at the start of a line
  starts a list too. Section titles and connector labels are one plain line. Link takes a web address; anything else
  says "Use a web address that starts with https:// or http://."
- While an input method is composing (Japanese, Chinese, Korean), Enter, Escape and Tab belong to it.
- Text is limited to 10,000 characters and titles and labels to 200. A paste past the limit is cut, and a note under
  the item says so. Anything typed or pasted is kept as plain words: markup never becomes part of the page, and
  hidden direction and control characters are removed.
- On a phone the board moves so the whole field sits above the keyboard and the bar on top of it. While a field is
  open with the keyboard up, the message box below the board steps aside, so the board has that room too; it comes
  back when the field closes. A bar wider than the screen starts at its first button and scrolls sideways.
- When typing starts, the board moves so the whole field shows clear of the bars floating over it (the page strip,
  the notices, the tool bar), with room for the formatting bar above it, and it keeps the field in the clear as it
  grows: a new mind map topic past the edge, or a long line, comes into view. On the rail and the phone typing starts
  at 50% zoom or closer, eased (at once under reduced motion), and the selection's formatting row and the zoom step
  back while the field is open, since the field's own bar has the formatting.

## Mind maps

A mind map is one item on the board: a central topic and its branches, laid out by the board (WP-W4-B). Code:
`src/ui/whiteboard/mindmap/` (the controller, the drawing hook and the map's controls), the pure rules in
`src/ui/model/board/mindmap/`, `src/ui/styles/whiteboard-mindmap.css`. Tests: `test/ui/board/mindmap/` and the
`whiteboard-mindmap` scenario.

### Making and growing a map

- The Mind map tool (M) and a click make a central topic with its words selected, ready for typing.
- Click a topic to select it (the central topic selects the whole map too, so a drag on it moves the map). Double
  click a topic, or select it and press F2 or Space, to type in it. Typing a letter starts typing with that letter.
- With a topic selected: Tab adds a child, Enter adds a sibling below (a child on the central topic), Shift+Enter a
  sibling above, Shift+Tab moves the topic out a level, Alt+Up and Alt+Down move it among its siblings, Ctrl or
  Cmd+. collapses or expands its branch, Delete removes it and its branch, and the arrows move along the map as it is
  drawn (left to the parent and right to the first child on the right side, mirrored on the left side, up and down
  in an org chart). Escape leaves the map with the whole map selected; Enter goes back in to the central topic.
- While typing in a topic: Enter saves and adds a sibling, Tab saves and adds a child, Shift+Enter is a new line, and
  Escape saves. While an input method is composing, none of these keys act. A topic just made with Tab or Enter and
  left with nothing typed (Escape or a click away) goes again, as an empty new sticky does, and the topic it came from
  is selected: one undo step, so Redo brings it back. An empty one that Enter or Tab went on from stays, and so does
  the central topic.
- A map holds up to 500 topics and 32 levels. A key that would go past either does nothing and a note under the topic
  says why.
- Every change is one undo step: adding, typing, moving, collapsing, deleting a branch, a paste and each menu choice.

### Rearranging

- Drag a topic onto another to make it that topic's last child; the topic it will join is outlined.
- Drag it over the top or bottom edge of a sibling (left or right in an org chart) to put it before or after; a line
  shows where.
- Drag it onto empty board away from the map to make it a new mind map; a hint near the pointer says so.
- A topic never goes into its own branch, and the central topic stays put (drag it to move the whole map).
- When the layout changes, the topics slide to their new places in 180 ms. With reduced motion they jump.

### The map's look and its ⋯ menu

- Three layouts: to the right, on both sides, and as an org chart. Free layout keeps each topic where it is dropped
  until **Tidy up**.
- Each first-level branch takes a colour from the sticky palette, and its topics and lines follow it. Lines are
  curved or right-angled; topics are rounded, pill shaped, underlined or plain.
- A collapsed topic shows a +N badge with the number of topics hidden under it; a click on the badge, or on the
  small toggle beside a topic, opens or closes its branch.
- The ⋯ button at the map's top right corner has: Collapse all, Expand all, Expand to level 1, 2 or 3, the layouts,
  free layout or Tidy up, the line style, the topic shapes, Copy as outline, Convert to stickies (one sticky per
  topic, grouped by branch) and Ask the agent to expand this map (or the selected branch), which fills the ask bar.

### Outlines

- Paste an indented or bulleted outline with a topic selected to add it under that topic. Problems in the outline
  (too deep, too many topics) are said in a note.
- Ctrl or Cmd+C on a selected topic copies its branch as an outline; Copy as outline in the menu copies the map.

### Phone, keyboard and screen readers

- On a phone a tap selects a topic and a bar under it offers Add child, Add sibling, Collapse or Expand, Delete and
  the ⋯ menu, each a 44 px target. A second tap on the topic types in it.
- While a topic is selected, the screen reader's mirror shows the map as a tree: each topic is a tree item with its
  level, place among its siblings and whether it is expanded, named like "Pricing, level 2, 1 of 4, 3 children". The
  first time a map gets focus in a session, it says "Tab adds a branch, Enter adds a sibling".
- Topic words are only ever drawn as text on the board or set as plain text: markup in a topic never becomes part of
  the page.

## Pictures, video and uploads

What the board does with pictures and videos (WP-W2). Code: `src/ui/whiteboard/media-layer.ts` (upload tiles, the
player, play buttons), `src/ui/whiteboard/media/pictures.ts` (the pictures the board draws),
`src/ui/whiteboard/tools/insert.ts` (the picker, drops and pastes), the pure rules in
`src/ui/model/board/media/insert-plan.ts`, `src/ui/styles/whiteboard-media.css`. Tests: `test/ui/board/media-insert.test.ts`
and the `whiteboard-media` scenario.

### Adding pictures and videos

- **Insert, Picture or video…** opens the file picker (several files at once). The files land in the middle of the
  view. Steps: Insert, Picture or video, pick the file: 3.
- **Drag files onto the board**: the board shows a ring while they are over it, and they land under the pointer.
  Steps: drop: 1.
- **Paste** a screenshot or copied files: they land under the pointer when it is over the board, else in the middle
  of the view. Cells copied from a spreadsheet come with a picture of them on the clipboard: the cells win and make a
  table, and no picture is uploaded. One copied cell is pasted as words (a sticky note).
- **Paste pictures from another board**: copy them on one board, paste on another, and their files are copied into
  this board first. A file named like one this board already has gets a new name, so it never shows the other file.
  A file that could not come (it is gone from the first board) shows as missing, and the board says which: "gone.png
  couldn’t be brought from the other board, so it shows as missing." The paste is one undo step.
- **Replace file** on a phone photo uses the photo as it shows: one taken upright stays upright, never squashed.
- Each file keeps its shape inside 480 by 480 and never grows past its own size. Several files land in rows of up to
  four around the point. A CSV or TSV file becomes a table instead (see [Tables](#tables)), and a `.mmd` or `.md`
  file a diagram or outline (see [Diagrams and outlines](#diagrams-and-outlines)).
- Files added together are **one undo step**, once all of them have finished.
- On a board that can't be edited, nothing is added and a notice says so.

### Upload tiles

While a file uploads, a tile sits where it will land and moves with the board, so panning and zooming carry on.

| Tile | What it says | Buttons |
|---|---|---|
| Waiting | "Waiting for the other uploads" (at most 4 go at once) | Cancel |
| Uploading | "Uploading, 40%" and a bar (a screen reader hears "Upload progress 40 percent") | Cancel |
| Checking | "Checking the file" | Cancel |
| Refused | What is wrong with the file, such as "huge.png is too large. Pictures can be up to 20 MB." (also for an empty file, or a video over 100 MB, refused before any upload) | Remove |
| Failed | The service's sentence, such as "The disk is full. Free some space and try again." | Retry, Remove |

Cancel adds nothing and the tile goes. A tile small on screen shows only its bar and an icon button, with the words
kept for screen readers. Leaving the board stops uploads still going and a toast says so: "2 uploads were stopped
because you left the board. Add the files again to finish them." On a touch screen the buttons are 44 px. On an empty
board the empty hint and its Ask the agent button step aside while tiles show, and come back once they are gone. A
file name is shown without hidden direction marks, so it can't appear spelled backwards.

### Pictures on the board

- A picture is drawn from its file, read only when it comes into view and sharp at every zoom (a small copy far out,
  a bigger one up close, the file itself past that). Pictures out of view are let go when memory runs short.
- A picture whose file is gone shows a calm dashed box with "Missing: assets/name.png". A file the browser can't draw
  says so in its box.
- **Alt text** (the formatting row) edits the words a screen reader hears, up to 200 characters, one undo step. A
  screen reader names a picture "Picture: sunset.png, alt text Sunset over the bay", and says when it has none or its
  file is missing.
- **Replace file** swaps the file and keeps the item's width and middle. A picture takes a picture, a video a video.
- **Crop**: double-click a picture, or Crop in the formatting row. The whole picture shows dimmed with the part that
  shows lit and eight handles: drag a handle to move that edge (Shift on a corner keeps the shape), drag the lit part
  to move it, or use the arrows (Shift: further; Alt with an arrow moves the right or bottom edge). **Apply** or Enter
  keeps it as one undo step, **Cancel** or Escape leaves it, **Reset** shows the whole picture, and a click away keeps
  it. The picture keeps its size on the board; nothing is cut from the file, so a crop can be widened again. A turned
  picture is turned back first; a locked one or a board you can only look at has no crop. On touch the handles are 44
  px targets. Steps: double-click, drag, Apply: 3.
- A 200-picture board pans and zooms smoothly on a slow machine: the `whiteboard-media` scenario holds the frame
  interval p95 at or under 20 ms at CPU x4 (about 17 ms when last measured).

### Animated pictures

- An animated GIF, APNG or WebP plays in place when it is in view: up to 4 at once, nearest the middle first. It
  holds still on its first frame while the board pans or zooms or you press on it, off screen, when something on the
  board is drawn over it, when it is turned, and always when the system asks for reduced motion.

### Video

- A video shows its poster (the first frame) with a play button. Nothing plays by itself.
- A click on the play button, or Enter or Space on a selected video, plays it in place. **Up to 4 videos play at
  once** (2 on a phone); starting a fifth stops the one started first.
- A video starts **muted**. The player has Play or Pause, Turn sound on (Mute once the sound is on), **Loop** (a
  toggle kept in the board file, one undo step; on a board you can only look at, it holds for that play only), a
  position slider, the time played and its length ("0:12 / 1:15") and Stop the video (44 px on a touch screen). It
  sits over the video, clipped to the board, under the tool bar and the bars. In a small player (zoomed out, or in
  the rail) the time is hidden and the slider gives up its width first, so every button stays in view.
- A screen recording made in Chrome doesn't say how long it is until it has played through once. Until then the player
  shows only the time played ("0:12"), and the position slider is greyed out with the title "Length unknown until it
  has played once" (a screen reader hears "0:12 played, length unknown"). Once the length is known, the full time
  shows and the slider works.
- A video pauses when it leaves the view, when the board is hidden and when you leave the board. Escape stops it.
- A video this device can't play says so in the player: "This device can't play this kind of video. Ask the agent
  for an MP4 (H.264) copy."
  A file the service can't read as a video shows the service's sentence there instead.
- A video whose file is gone shows the missing box with no play button; Enter on it says "lost.webm is missing from
  the board's files, so it can't play. Ask the agent to add it again."

## Data parts

One part of a data page (a headline number, a chart, a table) on a board. The board keeps only the link, so the picture
follows the page. Rules, limits and code: [Embedded parts](../features/embedded-parts.md#on-a-whiteboard).

- **Add one:** paste a part link (`dc-part:<data page>#<part>`) on the board, or on a phone use **Insert, Diagram or
  outline…**, paste it there and press **Add data part**. Ctrl or Cmd+Shift+V keeps the link as text. With a mind map
  topic selected a pasted link goes under that topic as words, like any text.
- **What it shows:** the part's title and picture, and under it "As of 19 Dec 2026, 09:40". An item under 180 by 130 has
  no room for that line and shows the picture alone.
- **Open:** the button on the selected item's toolbar, a double click or Enter opens the data page. Nothing opens while
  you present.
- It moves, resizes, copies, duplicates, deletes and undoes like a picture. While it is resized the picture stretches,
  and is drawn again at the new size when you stop.
- When the data page's files or rows change, the picture is read again. The board never refreshes a live source itself.
- A page or part that is gone shows "This part isn’t there any more." and Check names it. The rest of the board is fine.

## Diagrams and outlines

Mermaid flowcharts and mind maps, and Markdown outlines, become real board items. Code:
`src/ui/whiteboard/diagram-paste.ts`, the rules in `src/ui/model/board/diagram-paste.ts`, the reader in
`src/shared/board/import/` (the same one `dc board <board> import` runs) and `src/ui/styles/whiteboard-diagram.css`.
Tests: `test/ui/board/diagram-paste.test.ts` and the `whiteboard-diagram-paste` scenario.

- **Paste** one and a small menu opens at the pointer (in the middle of the view when the pointer is elsewhere):
  **Add as shapes and links** for a flowchart, **Add as a mind map** for a mind map, **Add as a mind map** or **Add as
  stickies in sections** for an outline, and always **Keep as text**. Steps: paste, Enter: 2.
- **The words are never lost.** Esc, a press elsewhere, leaving the board or Present closes the menu and puts the text
  on a sticky note, as any paste would.
- **Long text in stickies.** A heading too long for a section title (200 characters) is cut there and is also the
  section's first sticky, in full. Text over 10,000 characters is cut, and a note says so.
- **What counts.** A flowchart or mind map needs its first line (`flowchart TD`, `graph LR`, `mindmap`) and something
  under it. An outline needs two or more headings or list lines, without much plain writing round them. Anything else
  pastes as it always did. Ctrl or Cmd+Shift+V (a sticky per line) and a paste into a table cell never ask. With a
  mind map topic selected, a pasted outline still goes under that topic.
- **Files.** A dropped or pasted `.mmd` or `.mermaid` file goes straight on. A `.md` file with an outline asks how.
  One file at a time, and the board says so when more came. An empty file says it is empty. New files take away what
  was said about earlier ones.
- **Insert, Diagram or outline…** is a box to type or paste into, with **Open a file…** for a phone, where nothing can
  be dragged. It says what it found and offers the same ways; with nothing typed it shows no buttons. Closing it keeps what you typed until you leave the
  board. Steps: Insert, Diagram or outline, paste, Add: 4.
- **Where it lands:** on the paste point when that part of the board is empty, else under everything already there.
  The view moves to show it. Each one is one undo step.
- **Refusals** use the same limits and sentences as the command. Another kind of Mermaid diagram gets "Design Chamber
  can import Mermaid flowcharts and mind maps only." Lines that only style a diagram are left out, and a note says
  which. Pasted text that can't be drawn goes on as a sticky note with the reason; a file that can't is refused by
  name. A board that can't be edited takes nothing.

## Tables

What tables do (WP-W2). Code: `src/ui/whiteboard/tools/table.ts`, the pure rules in
`src/ui/model/board/table/table-edit.ts`, drawing in `src/shared/board/scene/table.ts`. Tests:
`test/ui/board/table-edit.test.ts`, `test/shared/board/scene-table.test.ts` and the `whiteboard-tables` scenario.

### Making a table

- The **Table** tool (Shift+T, the tool bar, More tools on the rail, or Insert, Table): a click makes a 3 by 3 table
  with its first cell open; Enter makes one in the middle of the view.
- **Paste cells from a spreadsheet** (tab-separated text) on the board: a table in the middle of the view. Steps:
  copy in the spreadsheet, paste on the board: 1 on the board. A first row of words over numbers becomes a header row.
- A CSV or TSV file dropped, pasted or picked becomes a table the same way.
- A table holds up to 200 rows, 30 columns and 5,000 cells, and a cell up to 1,000 characters. A paste past that keeps
  what fits and a notice says what was left out.

### Editing cells

- Double click a cell, or select the table and press Enter, to go into its cells. The picked cell has a ring.
- Arrows move, Shift and the arrows pick a range, Tab and Shift+Tab move along the row (wrapping), Enter and Shift+Enter
  move down and up. Typing a character replaces the cell; F2 or Space edits what is there. Escape drops what was
  typed, then leaves the cells.
- A cell that holds just a number is kept as a number and sits right; everything else is words and sits left. Header
  cells stay words.
- Each cell typed is **one undo step**.
- With an input method (Japanese, Chinese, Korean) the first key on a picked cell starts typing in it, as a letter
  does; it never runs a board shortcut.
- On a touch screen each column edge is a 44 px target; the line it shows stays the header row's height.
- Paste in the cells fills from the picked cell and grows the table when it needs room. Ctrl+C copies the range as
  tab-separated text a spreadsheet takes; a cell starting with =, +, - or @ is copied with a ' in front so no formula
  runs. Delete or Backspace empties the range and keeps the cells' colours. Ctrl+A picks every cell. A paste of
  words into a picked cell goes into that cell (a spreadsheet does the same) and keeps its colour.

### Rows, columns and the look

- **Table options** (the ⋯ at the table's top right, or Shift+F10): Add row above or below, Add column left or
  right, Move row up or down, Move column left or right, the header row and the header column on or off, a column's
  alignment, Cell colour, heat colours on a column or a row, Copy cells, Delete row, Delete column. On a phone the
  menu scrolls.
- **Move a row or column**: drag the handle beside the picked cell's row (at the table's left) or above its column; a
  line shows where it lands. The cells, the column's width and alignment, and heat colours go with it, in one undo
  step. From the keyboard: Alt+Shift+Up and Down move the row, and the menu moves either. Steps: pick a cell, drag
  its handle: 2.
- **Cell colour**: the swatch button beside Table options (it shows the colour now: a dot of it, empty for none,
  half filled for mixed), or **Cell colour…** in that menu. It colours the picked cell or range, or every cell when
  the table is selected without a pick. The box says what it colours and the colour now ("B2 to D4: mixed"), then
  offers **No colour** and the sticky colours, each named in words; the colour now has a check. Arrow keys move
  between them, Enter picks, Escape closes with no change. One undo step however many cells; Redo puts it back. No
  colour takes the colour off. Typing, Delete and a paste keep a cell's colour. A screen reader hears "Green on 9
  cells", and a cell's name says its colour ("Row 2, column 2: 120, green"). On a touch screen the swatches are
  44 px. Steps to colour a cell by mouse: double-click the cell, Cell colour, the colour: 3. By keyboard: Enter on
  the table, arrows to the cell, Shift+F10, arrows to Cell colour, Enter, arrows to the colour, Enter.
- **Heat colours**: once on, the menu names the cells that aren't numbers ("2 cells aren’t numbers", with "B1 and B5
  are left without a colour." under it) and offers the scale: green to red, red to green, or light to dark blue. A
  legend under the selected table shows the line with its lowest and highest number, and is read as "Heat colours on
  column B: lowest 90, highest 200". A cell with its own colour keeps it, and the legend says so ("C2 and C4 keep their
  own colour."). In forced colours the cells and the legend show no colours.
- Keys: Alt+Up and Alt+Down add a row, Alt+Left and Alt+Right add a column, Alt+Backspace deletes the row and
  Alt+Shift+Backspace the column. A table keeps at least one row and one column.
- **Column width**: drag a column's right edge in the header row, or Alt+Shift+Left and Right in 20-unit steps. The
  table grows or shrinks with it.
- On a touch screen a tap opens a cell, and the options button and the column edges are bigger.
- If the agent removes a table while you type in a cell, the cell closes and a notice says "The agent removed the
  table you were editing." with "What you typed is kept: “…”" under it. **Put it back** returns the table with your
  words in that cell; **Discard what I typed** lets the words go.

## Organising a board

How to tidy, find and link things on a board (WP-W5). Code: `src/ui/whiteboard/organise.ts` mounts the parts, each
in its own file (`arrange.ts`, `minimap.ts`, `find-bar.ts`, `link-editor.ts`, `pages-bar.ts`); the rules are in
`src/ui/model/board/` (`align.ts`, `tidy.ts`, `minimap-model.ts`, `find-model.ts`, `link-model.ts`,
`pages-model.ts`). Tests: `test/ui/board/` and the `whiteboard-organise`, `whiteboard-organise-find`,
`-links` and `-pages` scenarios.

### Arrange: align, distribute, tidy up

- Select two or more items and the toolbar above them has **Arrange**. Its menu has Align left, centre, right, top,
  middle and bottom, Distribute horizontally and vertically, and Tidy up. One section selected on its own offers Tidy up
  for what it holds.
- **One choice is one Undo step**, however many items move. A section takes what it holds along; an item selected
  together with its section moves with it, not twice. Connectors are never moved (the ones attached follow their
  items). A rotated item lines up by the box around it. An item that ends up outside its section leaves it, and one that
  lands inside a section joins it, as a drag does.
- Keys (board focused): Alt+A left, Alt+D right, Alt+W top, Alt+S bottom, Alt+H centres across, Alt+V centres down.
- **Distribute** keeps the first and last item where they are and makes every gap between them the same. It needs three.
- **Tidy up** puts the items in a grid in reading order (rows from the top, left to right), 24 units apart, each in a
  cell as big as the biggest item, smaller ones centred in their cell, the top left corner kept. A mind map says it
  tidies itself in its own menu.
- **Locked items:** the button stays in the toolbar, reads "Arrange: unavailable, some items are locked" and, pressed,
  says "Some of these items are locked. Unlock them first." Too few items says how many are needed ("Select 3 or more
  items to space them out evenly.") in the menu, on the disabled row.
- Items slide to their new places in 180 ms; with reduced motion, or more than 160 moving items, or a page of more than
  600, they jump. Said afterwards: "Aligned 4 items to the left." and, when nothing needed to move, "Already lined up.
  Nothing moved."
- The toolbar's new buttons are part of the toolbar's keyboard route (F6 or Alt+F10, arrows, Home, End, Escape).
- Steps, as walked: align 3 notes by hand: drag a box around them, Arrange, Align left: **3** (by key: drag a box,
  Alt+A: **2**). Tidy up 5 scattered notes: drag a box, Arrange, Tidy up: **3**.

### Minimap

- A small map of the whole page in the bottom right, above the zoom buttons: the items as boxes (sections as outlines,
  the selection in the accent colour) and a frame for what the view shows. Click or drag on it and the view moves there.
  With the keyboard on it: arrows move the view a fifth of its size (Shift: half), plus and minus zoom, Home fits the
  page, Escape goes back to the board. The map always shows the view, even when you are panned far from every item. On a
  page with nothing on it there is no map to show.
- **On by default on the full-screen page, off on the rail** (the ⊡ button next to Fit turns it on), **none on the phone**.
  The button is named "Show minimap" or "Hide minimap". **Ctrl/Cmd+Shift+M** does the same. The choice is remembered for
  the page and for the rail separately.
- The items are on one canvas layer drawn again only when the page, the board's contents, the size or the theme change; the
  selected boxes are on a second, small layer, so a change of selection redraws only those and a pan only moves the frame.
  The 3,000-item board stays inside the frame budget (p95 16.8 ms at CPU x4).
- Steps: use the minimap to reach a far corner: on the page it is already there, click the spot: **1** (on the rail, the
  button first: **2**).
- In forced colours the map keeps its border and the frame its outline.

### Find and replace

- **Ctrl/Cmd+F** opens a bar over the top of the board with the cursor in it (a selected word is filled in); **Ctrl/Cmd+H**
  opens it with Replace. It sits under the page strip and undo, so it covers neither. The first match, in reading
  order, is selected and shown at once; **Enter** and **Shift+Enter** (or the arrow buttons) step, wrapping at both ends,
  and the camera moves smoothly to each one (it jumps under reduced motion). The count reads "3 of 12" and a screen
  reader hears "Match 3 of 12 on page Launch plan".
- A match inside a mind-map topic selects the map and that topic, as does a link that names a topic.
- **Match case** and **Whole word** are toggles; "this page" or "all pages" is a pair of buttons. A match on another
  page switches to that page. The count stops at "500+" and says "More matches than shown. Narrow the search."
  With nothing on this page it says "No matches on this page." and offers **Search all pages**; with nothing at all,
  "No matches."
- **Replace** changes the current match and moves on; **Replace all** changes every match on the page(s) in one Undo step.
  Locked items, `@` page chips and text that would grow too long are skipped and counted in plain words.
- **Esc** closes the bar, gives the keys back to the board and leaves the match selected. The search runs a moment after
  the last key, and the highlight is drawn on the board's own canvas, so a 3,000-item board keeps its frame rate (frame
  interval p95 16.8 ms stepping and panning at CPU x4, the same as with the bar closed).
- Steps: find an item and jump to it: Ctrl+F, type the word: **2** (the first match is already selected and in view);
  the next match: **1** more (Enter); close: Esc.

### Links

- Select an item and press **Link** in its toolbar. The box has a field and a list of the board's pages and items; type to
  filter, or paste a web address (http or https only). Picking a row (a click, or Enter) saves the link at once, as one
  Undo step; **Remove link** takes it off. A locked item says "Unlock it to add a link."
- A linked item shows a small **chip** at its top right corner, named for where it goes ("Pricing note", "Roadmap",
  "example.com"). A click on the chip goes there: an item on this page is selected and shown, an item or page on another
  page switches to it (a hidden section is shown first), a web address asks first ("Open this link in your browser?") and then
  opens in the browser. **Alt+Enter** follows the selected item's link and **Alt+Ctrl/Cmd+L** copies a link to it.
- A link whose target was deleted shows "Link target was removed" with **Remove link** and **Copy link**.
- Chips show from 35% zoom up, at most 60 at a time, only for items in view, and they move with the board as one layer
  (60 chips on a 3,000-item board: frame interval p95 16.8 ms panning and zooming at CPU x4).
- Steps: link two items: select the item, Link, click the target: **3**. Open a link: click the chip: **1**.

### Nested board pages

- The Pages button never shrinks: when the page strip is long (50 pages), the strip is the one that gives way, and it scrolls
  inside its own box, so Pages and Undo stay clear of each other at every width (rail 320 and 480, phone, full-screen page).
- A **Pages** button sits beside the page strip (the icon alone under 440 px, the word at 480 px and wider, the page's name
  on the phone, where it replaces the strip). It opens a tree of the board's pages, up to three levels, each row with its
  item count. A click opens the page; the breadcrumb ("Plan / Q1 / January") shows where you are and every part but
  the last jumps. On the rail (any width) and the phone it hangs under the top row; on the full-screen page it sits beside the button.
- In the tree: arrows move, Left and Right fold and unfold, **Alt+Up/Down** reorder, **Alt+Left** takes a page out one
  level, **Alt+Right** puts it inside the page above, **F2** renames, **Shift+F10** or the row's ⋯ opens its menu (Move
  into, Make top level, Add page inside, Delete page). Dragging does the same with a line showing where the page lands
  and the target lit when it goes inside; **Escape** cancels the drag. A move past three levels, or into a page's own
  page, is refused in a sentence and changes nothing. On a touch screen only the grip drags.
- **Move to page** is a button in the toolbar of any selection: it lists the other pages (indented) and moves the
  selected items, a section with what it holds and the connectors between moved things. Locked items stay and are
  counted ("2 items moved. 1 locked item stayed."). One case is not counted yet: a section moved with a locked item inside it (KI-306). One Undo step.
- **Delete page** asks first, naming the page, its item count and the pages inside it ("Delete "Plan" and its 4 items? The
  2 pages inside it move to the top level. You can undo this."), and is one Undo step; the last page can't be deleted.
- Not available: copied-link text for an item on another board, and duplicating a page. There is no screen for either.
- Steps: move an item to another page: select it, Move to page, pick the page: **3**. Delete a page: Pages, the row's
  ⋯, Delete page, Delete: **4**.

## States


| State | What shows |
|---|---|
| Loading | The thumbnail (or the board colour) with "Loading board…" after a second. |
| Empty | The one-line hint. |
| Not written yet | "The agent hasn’t written this board yet." It opens by itself as soon as the agent writes it. **Back to the library**. |
| File can't be read, never read | The reason, **Ask the agent to fix it** (a message naming the problem and the line) and **Back to the library**. With a version that reads: **Restore vN** as well. |
| File can't be read, read before | The last good board, read only, with the notice above. |
| Too large, or a link | The reason, **Ask the agent to fix it** and **Back to the library**. |
| Made by a newer Design Chamber | The board, read only, with a notice that says so. |
| The read failed | "Design Chamber couldn’t read this board." It tries again by itself; **Try again** and **Back to the library**. |
| Save failed | The edit stays on the board; "Not saved" and a notice with **Try again**. |
| A restored version is missing pictures | The restore notice starts with what did not come back, in the service's words (else "1 picture or video in this version is gone from the board's files, so it shows as missing."); those items show the missing box. |
| Success | The board, the chrome and "Saved". |

---
*Last updated: 2026-12-22: templates, export and Present (WP-W6 UI); the emoji picker and Connect to… (PR 6b); pictures, video, uploads and tables (WP-W2 UI); the open board (WP-W1-E glue); the chrome slice (WP-W1-E3); tools and typing (WP-W1-E2).*
