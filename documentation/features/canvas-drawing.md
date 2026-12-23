# Drawing on a canvas

The row at the bottom of a design canvas adds text, shapes, tables, pencil lines, arrows, notes, stickies and sections
over the screens. It is the whiteboard's row, with the whiteboard's tools, on the canvas wall.

Spec: `documentation/specs/rail-parity-and-canvas-tools.md`, Part T.

## Where it is
- On the full-screen page and in the rail of a computer or tablet, in Edit mode. What does not fit in a narrow rail is under **⋯**.
- **Ask the agent** is the button at the end of the row. A canvas has no second Ask button.
- A phone shows the drawings and has no row. It keeps its own Ask button.
- In Play, and with an old version on show, the row holds only Ask. Play hides the drawings; an old version shows its own (below).
- With an older service that has no drawings routes, the row keeps Select, Hand, Note, Sticky, Section, Arrow, + and Ask.

## Tools and keys
| Tool | Key | What it does |
|---|---|---|
| Select | V | Picks and moves screens and drawings. Escape comes back to it. |
| Hand | H | A drag pans, also when it starts on a screen or a drawing. H again goes back to Select. |
| Text | T | Click and type. |
| Note, Sticky note, Section | N, S, Shift+S or F | The key puts one in the middle of the view. The button waits for a click on the wall. |
| Pencil, Eraser | Shift+P, E | P alone is still Present. |
| Shapes | R | Drag to size it, or click for the usual size. |
| Arrow | Shift+L | Drag from one thing to another. |
| Table | Shift+T | Click to place it. |

A tool's options (colour, size, line) open in the formatting row above. The first colour for text, shapes, pencil lines and
arrows is the whiteboard's red; every other colour is there to pick. A sticky keeps its own colours.

## Rules
- **Over the screens.** Drawings lie over the screens and under the comment pins and the screen labels, which keep their presses.
- **An empty outline lets presses through.** A shape with no fill is picked by its line. A press inside it goes to the screen under it, until the shape is picked.
- **Readable far out.** No line is drawn thinner than 1.5 px on screen, and words stay words at every zoom.
- **Fit and the map** show the drawings too, also one far beside the screens.
- **Typing** in a shape, words or a table whose text would be smaller than 12 px on the full page eases the wall closer, just enough to read it and with room for the handles (at once with reduced motion). In the rail it always comes to 50% or more.
- **After a colour or a style is picked** with the mouse or a finger the wall has the keyboard again, so Delete and Ctrl or ⌘+Z work at once. Picked with the keys, focus stays on the button.
- **Arrows.** From a screen or note to another screen or note it is the canvas's own arrow and follows both. With an end on a drawing or on bare wall it is a drawing: an end on a drawing follows it, an end on a screen stays where it was put.
- **Asking.** With drawings picked, the ask box shows "Drawing, 2 drawings" and the message names them. Picking a drawing takes the place of a picked screen part.
- **Undo** takes back whatever came last, a drawing or a moved screen. **Redo** (Ctrl or ⌘+Shift+Z, Ctrl+Y) brings back drawings only. A step made on another wall opens that wall first, so the change is seen. While the drawings are out of sight neither touches them; in Play a sentence says to switch to Edit.
  "Last" is when it was made: when Replace, the agent or another view changes a drawing, your own steps on it can't be undone any more, and an older step never goes before a newer edit because of that. When nothing else is left to undo, a sentence says why.
- **Undo of a Replace** takes its "Replaced" notice away too, whether you press Undo on it or Ctrl+Z.
- **Replace** (Find and replace) never runs over drawings that aren't saved. When a save has failed nothing is replaced, a sentence says so, and Find looks again once the save went through.
- **Copies.** A copy or a paste of a drawn arrow is a drawing, whatever its ends lie on.
- **A tool on** clears the outline that shows which part a comment would go to, and Alt measures nothing. A press on a pin or a check marker draws there. Escape puts the tool away, and pins and markers take their presses again.
- **A picked pencil line** has a box round it, so it can be told from the line far out.
- **A drawing or a part, never both.** Picking a drawing lets the picked part of a screen go, also one picked in Layers, and picking a part lets the drawing go. The part keys (Alt+arrows, Shift+H and Shift+V) do nothing to a part while a drawing is picked or a tool is on.
- **Ctrl or ⌘+arrow** with a shape picked adds a connected shape on that side, as on a whiteboard. The first letter typed then is its text, not a tool. `]` and `[` (front and back) are the whiteboard's only.
- **A hidden drawing** (`"hidden": true` in the file) is not on the wall, can't be picked or rubbed out, and Find leaves it out.
- **While something is typed or a table is picked,** it and its bar and handles lie over the pins and the check markers.
- **A new table in the rail** is brought up close, about as wide as the wall, so its cells and handles can be used.
- **Fingers.** With a tool on, one finger draws. Two fingers always pan and zoom.
- **A selection box** (Shift and a drag from bare wall) round drawings picks them, on top of the ones picked before; they then move or go as one step, with one Undo. A box that holds a whole screen, or no whole drawing, picks screens as before. It never picks both: the spec allows it (one gesture, two saves), but it is not built.
- **Words over a screen** with nothing of their own behind them (plain text, the label of an empty outline) have a thin edge in the opposite tone, so they read on light and dark screens in either theme, on the wall and in its pictures.

## What is written
Drawings go to `drawings.json` in the design's folder through the drawings routes, one page per wall. `design.json`, the
screens and `layout.json` are not touched. Notes, stickies, sections and the canvas's own arrows stay in `layout.json`
(`free-canvas.md`).

## Old versions
- A version holds `drawings.json` with the rest of the design. Showing one shows the drawings it had, read only: they can't be picked, and the drawings now are not touched. A version from before the first drawing shows none. **Compare** shows two designs at once, so it shows no drawings.
- **Restore never takes the current drawings away.** It leaves `drawings.json` as it is, also when the version has other drawings or none. The version's drawings come back only when the canvas has none, or when the file can't be read. This replaces the spec's "Restore brings it back".

## When something goes wrong
- A save that fails keeps the drawing on the wall and says so, with **Try again**.
- A `drawings.json` that can't be read leaves the last good drawings on show, read only, and says to ask the agent to fix it.
- **Your next message** to the agent (comments, an ask, a fix) lists what you changed in the drawings by hand since the last one, beside your other hand edits. Only what was sent is ticked off: what you draw meanwhile goes with the message after. **Continue in chat** carries no list.
- **In the rail** the tools, their options, the Map button, Find, the message box and an open drawer never cover each other. Find ends above the tools and scrolls; when it steps to a drawing it gets shorter, so the drawing shows under it. The Map button is away while Find or the options are up. While words are typed, a low panel (a tablet with its keyboard up) puts the tools and the Wall row away and moves the wall so the words and their bar stay in sight. In a low panel the options are one line that scrolls sideways, and on a touch screen under 360 px Shapes is under More tools.
- When the agent changes the drawings a notice says how many, with **Undo** where that is possible. No screen loads again.
- Drawings from a newer Design Chamber can be looked at, not changed.
- When the agent removes the text or the table you are typing in, a notice keeps what you typed, with **Put back**. Leaving the canvas puts it back by itself. If there is no room for it the canvas stays open once and says so.

## Code
`src/ui/wall/feature-draw.ts` (keys, ask, undo), `drawing-layer.ts` (the drawings and tools), `tool-row.ts` (the row),
`drawing-seam.ts`, `src/ui/model/canvas-tools-model.ts` (tool list, keys, first colours), `src/ui/styles/canvas-tools.css`.
Tests: `test/ui/canvas-tools-model.test.ts`; pictures and real mouse, keys and touch:
`test/ui/visual/scenarios/canvas-tools.mjs`.
