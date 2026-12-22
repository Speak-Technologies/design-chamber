# Motion in the interface

**What it does:** menus, popovers, comment cards, sheets and drawers grow from the button or pin that opened them and
shrink back into it when they close, so it is clear where each one came from. It only covers Design Chamber's own
controls. Designs, their frames, the canvas and whiteboard drawing are not touched.

## What the user sees

| What | Opening | Closing |
| --- | --- | --- |
| Menus, popovers, dropdowns, floating comment cards | Grow from the control | Shrink back into it |
| Dialogs, side sheets, the Versions and Comments drawer | Grow from the control | Shrink back into it |
| Bottom sheets and small dialogs on the phone and narrow rail | Slide up | Slide down |

- Opening takes about 170 to 200 ms and closing 110 to 130 ms.
- While a menu or box is open, its button has a soft ring in the accent colour.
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

## Rules

- Closing never makes anyone wait. The real menu or sheet is removed straight away, so focus, keys and outside clicks
  behave as they always have. What shrinks is an inert copy that cannot be clicked and has no names or roles.
- Only `transform` and `opacity` move, so nothing around them shifts.
- A very large sheet (over 1,500 elements) closes without the shrink.
- A dialog or sheet opened from a menu drops the menu's shrinking copy at once, so it is never drawn over the dialog.
- Times and curves are set once, in `src/ui/styles/motion.css`.

The harness scenario `test/ui/visual/scenarios/motion.mjs` pictures each kind part way through. After a click, a key
press or a wait, the harness lets any motion finish before the next check.
