# Drawing on a canvas

The row at the bottom of a design canvas adds text, shapes, tables, pencil lines, arrows, notes, stickies and sections
over the screens. It is the whiteboard's row, with the whiteboard's tools, on the canvas wall.

Spec: `documentation/specs/rail-parity-and-canvas-tools.md`, Part T.

## Where it is
- On the full-screen page and in the rail of a computer or tablet, in Edit mode. What does not fit in a narrow rail is under **⋯**.
- **Ask the agent** is the button at the end of the row. A canvas has no second Ask button.
- A phone shows the drawings and has no row. It keeps its own Ask button.
- In Play, and with an old version on show, the row holds only Ask and the drawings are hidden. An old version's own drawings are not shown.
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
- **Arrows.** From a screen or note to another screen or note it is the canvas's own arrow and follows both. With an end on a drawing or on bare wall it is a drawing: an end on a drawing follows it, an end on a screen stays where it was put.
- **Asking.** With drawings picked, the ask box shows "Drawing, 2 drawings" and the message names them. Picking a drawing takes the place of a picked screen part.
- **Undo** takes back whatever came last, a drawing or a moved screen. **Redo** (Ctrl or ⌘+Shift+Z, Ctrl+Y) brings back drawings only.
- **Fingers.** With a tool on, one finger draws. Two fingers always pan and zoom.
- A selection box picks screens. It does not pick screens and drawings together.

## What is written
Drawings go to `drawings.json` in the design's folder through the drawings routes, one page per wall. `design.json`, the
screens and `layout.json` are not touched. Notes, stickies, sections and the canvas's own arrows stay in `layout.json`
(`free-canvas.md`).

## When something goes wrong
- A save that fails keeps the drawing on the wall and says so, with **Try again**.
- A `drawings.json` that can't be read leaves the last good drawings on show, read only, and says to ask the agent to fix it.
- When the agent changes the drawings a notice says how many, with **Undo** where that is possible. No screen loads again.
- Drawings from a newer Design Chamber can be looked at, not changed.

## Code
`src/ui/wall/feature-draw.ts` (keys, ask, undo), `drawing-layer.ts` (the drawings and tools), `tool-row.ts` (the row),
`drawing-seam.ts`, `src/ui/model/canvas-tools-model.ts` (tool list, keys, first colours), `src/ui/styles/canvas-tools.css`.
Tests: `test/ui/canvas-tools-model.test.ts`; pictures and real mouse, keys and touch:
`test/ui/visual/scenarios/canvas-tools.mjs`.
