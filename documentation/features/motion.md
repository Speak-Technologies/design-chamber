# Motion in the interface

**What it does:** nothing in Design Chamber's own controls pops into place or snaps away. Menus, popovers, comment
cards and dialogs grow from the button or pin that opened them and shrink back into it. Panels on the right edge slide in
from it. Notices and foldable parts open and close by their height. Designs, their frames, the canvas and whiteboard
drawing are not touched.

## What the user sees

| What | Opening | Closing |
| --- | --- | --- |
| Menus, popovers, dropdowns, floating comment cards | Grow from the control | Shrink back into it |
| Dialogs | Grow from the control | Shrink back into it |
| Panels on the right edge (Settings on the full page, the Versions, Comments and other drawers beside a design) | Slide in from the right | Slide out to the right |
| Full-screen drawers on the rail | Grow from the control | Shrink back into it |
| Bottom sheets and small dialogs on the phone and narrow rail | Slide up | Slide down |
| The library sidebar | Slides in from the left | Slides out to the left |
| Notices and banners (design systems, data, find and replace), whiteboard notices | Open downwards from nothing (whiteboard ones slide in) | Close up, and what is below moves up smoothly |
| Notices above a design's wall | The wall eases down to make room | Gone at once, then the wall eases up (KI-543) |
| Foldable parts: check groups, "Using an agent outside OpenChamber?", a one-line notice, "+2 more", the Filters area, data notes | Open by their height | Close by their height |

- Opening takes about 170 to 200 ms and closing 110 to 130 ms.
- While a menu or box is open, its button has a soft ring in the accent colour.
- Switching from one drawer to another beside a design (Versions to Comments) swaps the content in place.
- A loading spinner in a list or panel waits a fifth of a second before it shows, so a quick load does not flash.
- A busy button keeps its width: the spinner takes the icon's place, or sits over the words.
- On a touch screen, a bottom sheet can also be closed by dragging its heading down. A short drag springs back. The
  Close button and Escape work as before.
- A small dialog can be dragged away, or closed by a tap or click on the dimmed area around it, only until something
  in it is typed or changed or a file is added to it, so a stray flick or tap cannot throw away what was written or
  added. Close, Cancel and Escape still close it. Side sheets still close from the dimmed area and bottom sheets with a drag, edited or not.
- On a touch screen, the tap that closes a menu, dropdown, popover, dialog or side sheet does nothing else: what was
  under the finger is not pressed, inside a design too. With a mouse, a click beside a menu still clicks what it
  landed on, as before.
- With reduced motion turned on in the system, nothing moves.
- Some things close at once on purpose: a comment card when the canvas is about to move, a menu when the window is
  resized, and docked comment cards.
- **The watch bar** drops and fades in from above when it first shows (`--dc-motion-in-panel`). Its controls keep
  their places while the words change, and the thin progress line slides over 240 ms. When the bar hides, it goes at
  once. On a data page, while the bar shows, the page makes room under it: at the top the parts slide down over 220 ms;
  scrolled down, the scroll position moves with the room so what is on screen stays where it is.
- **The agent's pointer** travels to its next place along its step's travel time, easing out, and jumps with reduced
  motion. The ring on a new item fades in and out over 2 seconds; with reduced motion it stands still for 1.6 seconds.
  **Agent is over here** fades in over panel motion. On a data page a new part's card fades over 220 ms, a chart wipes
  in over 480 ms, and a table's first 10 rows follow one another 60 ms apart. On a canvas a screen's frame fades in
  over 400 ms when it is ready. All of these are off with reduced motion.

## Rules

- Closing never makes anyone wait. The real menu or sheet is removed straight away, so focus, keys and outside clicks
  behave as they always have. What shrinks is an inert copy that cannot be clicked and has no names or roles.
- Only `transform` and `opacity` move, so nothing around them shifts. Notices and foldable parts are the exception:
  they change height on purpose, so what is below moves with them.
- A repaint of a notice that is already there does not replay its opening.
- Something that is closing cannot be clicked, focused or read out.
- A very large sheet (over 1,500 elements) closes without the shrink.
- A dialog or sheet opened from a menu drops the menu's shrinking copy at once, so it is never drawn over the dialog.
- Times and curves are set once, in `src/ui/styles/motion.css`.

The harness scenarios `test/ui/visual/scenarios/motion.mjs` and `motion-calm.mjs` picture each kind part way through.
After a click, a key press or a wait, the harness lets any motion finish before the next check.
