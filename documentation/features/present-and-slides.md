# Present

Present shows a design one screen at a time, filling the viewer, so you can walk someone through it or read it
the way it will be seen. It works on the full-screen page, in the rail and on the phone. Nothing is written to the
design: Present only reads, plus the comments you add or edit from it.

## Starting it
- **Full-screen page:** **Present** in the toolbar, with a chevron beside it: **Present at <size>** for each of the
  design's sizes, and **Include directions** on a canvas that has some. **P** on the wall starts it too.
- **Rail:** a Present icon in the tools row. Under 360 px, and on a phone, it moves into **More actions**, right
  after Continue in chat.
- **Work Status and chat design cards:** a **Present** button opens the design in the rail with Present running.
- Off with a reason ("Nothing to present yet.") until at least one screen is written at the chosen size.

## What it shows
- **A canvas:** its screens in order, at one size, one per stage. Directions are left out unless Include directions
  is on; then each sits after its screen, named with its letter ("Pricing (B)"). Screens not made at the size are
  skipped and the bar says so ("(2 screens aren't made at Phone)").
- **A page design:** one stage you scroll as usual. No counter, no Previous or Next.
- The screen fits the stage both ways, centred, aspect kept, on a dark neutral ground made from the host's colours,
  and refits when the viewer is resized. No labels, no wall chrome.
- The first size on the page, the narrowest in the rail and on a phone. A size you pick is remembered per design and
  per surface (`present:<surface>:<slug>` in `host.storage`), with the Pins and Include directions choices.

## The bar
- Previous, the counter ("3 / 8"), Next, the screen's name, then **Pins · n**, **Comment**, the size (page only), **⋯**
  and **Exit**.
- On the full-screen page it floats over the bottom of the stage and fades out after a short idle; a move, a key or
  focus brings it back, and it stays reachable by Tab while faded. In the rail and on a phone it sits under the stage
  on one line, the name on a muted line above, and never hides. Under 320 px Pins folds into ⋯. On a phone every
  control is 44 px.
- Muted notes beside the name: "2 comments at Phone" (a button that switches the stage to that size), "(linked)" when
  a link in the design opened another screen, **Version 12** when an old version is on show (read only), and
  "Payment was removed." when the agent removes the screen on stage (the next one takes its place).
- While the linked agent is working, a muted line over the bar says what it is doing, as the build strip does.

## Keys
| Key | Does |
|---|---|
| Right, Down, Page Down, Space | Next screen |
| Left, Up, Page Up, Shift+Space | Previous screen |
| Home / End | First / last |
| A number, then Enter | That screen |
| H | Show or hide pins (announced, remembered) |
| Esc | Cancel Comment, else close the open card, else exit |

A page design keeps only Esc and H; the other keys scroll the page. Swipe left or right in the margin moves on a
touch screen. Each move is announced: "Screen 3 of 8, Shipping, 2 comments".

## Comments
- Pins show at the size on stage; clicking one opens the same card as on the wall (edit, resolve, Send this).
- **Comment** arms one click: "Click what the comment is about. Esc cancels." The click lands on the element, never
  on the design's own handlers, and opens the composer. Off while an old version is on show.
- Words typed in a card are kept as a draft, the same as on the wall.

## Leaving
**Exit** or Esc returns to the wall exactly as it was: camera, mode and selection. The wall stays underneath, inert,
while Present is up.

## Related
[Full-screen page](../pages/full-screen-page.md) · [Rail panel](../pages/rail-panel.md) · [Phone](phone.md) ·
`documentation/specs/phase-3-technical.md` AD-10 · `documentation/specs/phase-3-ways-out.md` §15

---
*Last updated: 2026-12-19: first version (Phase 3 WP-C2).*
