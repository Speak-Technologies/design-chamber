# Whiteboard (the board's chrome)

What sits around a whiteboard on the rail, on the phone and on the full-screen page: the tool bar, the formatting
row, the page strip, undo, redo and zoom, the notices band, the comment pins and the first-use hint. The canvas
itself (drawing, selecting, moving) is the board view. Specs: `documentation/specs/phase-4-whiteboard.md` (what the
user sees) and `documentation/specs/phase-4-whiteboard-technical.md` (AD-9, AD-18 to AD-20).

**Status:** the chrome is built and checked in the visual harness. It is hidden while whiteboards are not shipped
(`shipped: false` in `src/shared/artifact-types.ts`), and the editor that connects it to the board file and the other
tools is a later slice. Until then a whiteboard that is opened says "Whiteboards can’t be opened in this build yet."
with a way back to the list.

Code: `src/ui/whiteboard/chrome/` (one file per part, plus `*-model.ts` for the rules that need no page),
`src/ui/whiteboard/a11y-tree.ts`, `src/ui/whiteboard/type-view.ts`, `src/ui/styles/whiteboard.css`. Tests:
`test/ui/board/chrome-models.test.ts` and the `whiteboard-chrome` scenario.

## What the user sees

The chrome is a layer over the board. It never changes the board's size, so nothing under it jumps.

| Part | Where | What it does |
|---|---|---|
| Page strip | Top left | One tab per page; a click switches. The ⋯ on the open tab: Rename, Move earlier, Move later, Delete page. The + adds a page. Double click renames. A single page hides the strip until a second one exists. |
| Undo, Redo, save status | Top right | Undo and redo are the board's own history. "Saved" is quiet; "Not saved" is a button that tries again. |
| Notices | Under the page strip on the page; above the tool bar on the rail and the phone | What the agent or the other view changed and what went wrong. See below. |
| Formatting row | Above the tool bar | Appears when something is selected: colour, size, font (text only) and alignment (text only). Only the controls every selected item takes are shown. |
| Tool bar | Bottom centre | Select, Hand, Text, Sticky note, Section, Shape, Connector, Comment and **Ask the agent**. Each tool has a tooltip with its key. |
| Zoom | Bottom right | The percent opens a menu (50%, 100%, 200%, fit page, fit everything, fit selection). The page also has plus and minus. |
| Pins | On the board | Comment pins follow their item. A pin whose item is gone stays where it was, dashed. Pins closer than a pin fold into a count at low zoom. |
| Empty hint | Centre | One line: "Press S for a sticky note, or ask the agent to fill the board." (a phone says "Tap Sticky note, then tap the board. Or ask the agent to fill it."). No templates are offered. |
| Loading | Over the board | Holds the board's thumbnail, says "Loading board…" only after a second, then fades away when the board is drawn. |

### The tool bar by width

| Place | Tools in the bar | The rest |
|---|---|---|
| Page | All eight | |
| Rail 440 px and wider | Select, Hand, Sticky, Text, Shape, Connector | **More tools**: Section, Comment |
| Rail 360 to 439 px | Select, Hand, Sticky, Text | More tools |
| Rail under 360 px | Select, Sticky | More tools |
| View (phone read only, or a board that can’t be edited) | Select and Hand only | |

Switching tools is instant: the button is pressed before anything else happens.

### Notices

- **The agent changed N items on <page>.** Show (selects them), Undo, Dismiss. If some were items you were editing:
  "The agent changed 2 items you were editing. Showing the agent’s version.", a list with **Use mine** per item and
  **Use mine for all**. If earlier undo steps had to be dropped it says so.
- **The agent’s last change to the board can’t be read: <reason>, line N. Showing the last good version.** with Ask the
  agent to fix and Restore the last good version. It has no Dismiss and stays until the file is fixed. The board is
  read only meanwhile.
- **Not saved: <reason>.** Your changes stay on the board; **Try again**.
- The agent removed the item you were editing (**Put it back**), the agent’s change was undone (**Undo**), and a clash
  with your other Design Chamber view.

At most three notices show; the rest are counted. A notice slides in with a short fade and move (off with reduced
motion). Agent-written names are cut to 40 characters, flattened to one line and shown as text only.

### Phone and the rail’s view mode

On the phone the chrome follows the rules in [Phone](../features/phone.md): every control is at least 44 px, the
formatting row sits above the tool bar and takes its place while the on-screen keyboard is up. In view mode there is
no undo, redo, page add, page menu, formatting row or editing tool, and **Open full screen** is shown instead.

### Keyboard and screen readers

- The tool bar is one tab stop; arrows, Home and End move inside it.
- The board is an application named "whiteboard". Tab walks the items in reading order (left to right, top to bottom,
  a section followed by its members) through a hidden mirror of at most 200 nodes: each item has a name such as
  "Sticky, yellow: Pricing tiers" or "Connector from Pricing tiers to Plans".
- Every button has a name; the selected tool, colour and align are shown by shape as well as colour.

## States

| State | What shows |
|---|---|
| Loading | The thumbnail (or the board colour) with "Loading board…" after a second. |
| Empty | The one-line hint. |
| Error | A notice that says what happened and offers the way out; a broken file is read only. |
| Success | The board, the chrome and "Saved". |

---
*Last updated: 2026-12-20: the chrome slice (WP-W1-E3).*
