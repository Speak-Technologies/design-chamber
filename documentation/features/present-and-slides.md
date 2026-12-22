# Present

Present shows a design one screen at a time, filling the viewer, so you can walk someone through it or read it
the way it will be seen. It works on the full-screen page, in the rail and on the phone. Nothing is written to the
design: Present only reads, plus the comments you add or edit from it.

## Starting it
- **Full-screen page:** **Present** in the toolbar, with a chevron beside it: **Present at <size>** for each of the
  design's sizes, and **Include directions** on a canvas that has some. **P** on the wall starts it too.
- **Rail:** **Present** in **More actions** at every width, right after Continue in chat; from 360 px wide the tools
  row has a Present icon as well. A phone has the menu entry only.
- **Work Status and chat design cards:** a **Present** button opens the design in the rail with Present running.
- Off with a reason ("Nothing to present yet.") until at least one screen is written at the chosen size.

## What it shows
- **A canvas:** its screens in order, at one size, one per stage. Directions are left out unless Include directions
  is on; then each sits after its screen, named with its letter ("Pricing (B)"). Screens not made at the size are
  skipped and the bar says so ("(2 screens aren't made at Phone)").
- **A canvas with walls** (Phase 4): the open wall's screens only, in its order. Include other walls adds each other
  wall's screens after them, in the walls' order. A flow or row is always on one wall, so it is never cut in two.
  See `canvas-walls.md`.
- **A page design:** one stage you scroll as usual. No counter, no Previous or Next.
- The screen fits the stage both ways, centred, aspect kept, on a dark neutral ground made from the host's colours,
  and refits when the viewer is resized. No labels, no wall chrome. Present fades in and out (120 ms; none with reduced
  motion), and the stage's keyboard focus shows as a hairline, not a coloured ring.
- **Moving never blanks the stage.** The screen on show stays until the next one is ready, then fades out over it
  (120 ms; none with reduced motion). The next and previous screens wait loaded out of sight (two at most, one on a
  phone, within the wall's live-frame limit), so most moves are instant. A jump to a far screen keeps the old one up
  while the new one loads, for 2 seconds at most; after that the new screen's own loading state shows. A screen that
  has not shown after 10 seconds shows "This screen took too long to show." with **Try again**. Held arrow keys go
  straight to the latest screen, nothing queues. The move is announced when it happens, not when the picture lands;
  the counter and the name in the bar follow the picture, so they never read ahead of what is on stage.
- **A design that remembers its state stays right.** When the design saved page data (a tick, a chosen plan) after a
  waiting screen was loaded, that screen is loaded again as it comes on stage, so it shows the data as it is now; the
  old screen stays up meanwhile. A screen waiting out of sight cannot save anything until it is on stage. See
  `saved-page-data.md`, "In Present".
- **Entering is smooth.** Until the first screen is ready the stage is only its own ground (never the screen's white
  paper), the "Loading <screen>…" line shows only after 300 ms of waiting (a quick screen never flashes it), and the
  screen then fades in over 120 ms the way later ones do (none with reduced motion).
- The first size on the page, the narrowest in the rail and on a phone. A size you pick is remembered per design and
  per surface (`present:<surface>:<slug>` in `host.storage`), with the Pins and Include directions choices.

## The bar
- Previous, the counter ("3 / 8"), Next, the screen's name, then **Pins · n**, **Comment**, the size (page only), **⋯**
  and **Exit**.
- On the full-screen page it floats over the bottom of the stage and fades out after a short idle; a move, a key or
  focus brings it back, and it stays reachable by Tab while faded. In the rail of a computer or tablet the bar keeps to one line, the name on a muted line above, sits under the screen and fades the same way; on a phone it never hides. Full screen is in ⋯ on the rail; where the host does not allow it, it is off and says "Open the full-screen page to present full screen." Under 320 px Pins folds into ⋯. On a phone every
  control is 44 px, and the bar's own colour runs down under the home indicator.
- Beside the name: **Show 2 comments at Phone** (a button with a comment icon that switches the stage to that size),
  and muted notes: "(linked)" when
  a link in the design opened another screen, **Version 12** when an old version is on show (read only), and
  "Payment was removed." when the agent removes the screen on stage (the next one takes its place).
- While the linked agent is working, a muted line over the bar says what it is doing, as the build strip does.

## Keys
| Key | Does |
|---|---|
| Right, Down, Page Down, Space | Next screen |
| Left, Up, Page Up, Shift+Space | Previous screen |
| Home / End | First / last |
| A number, then Enter | That screen. A number that is not a screen says "There is no screen 9." on the bar for a moment and is read out |
| H | Show or hide pins (announced, remembered) |
| L (held) | Laser pointer. Hold L or press Laser; Esc stops it |
| Esc | Cancel Comment, else close the open card, else exit |

A page design keeps only Esc, H and L; the other keys scroll the page. On a canvas, Enter on a link or button inside the design
(reached with Tab) follows the link or presses the button, unless a number was just typed: then it jumps to that
screen. Space on a button still moves to the next screen. Swipe left or right on the screen or in the margin moves on a
touch screen (a swipe on the design's own sideways scroller, such as a carousel, scrolls it instead). A sideways swipe
never takes the browser back a page, so Present stays open. Each move is announced: "Screen 3 of 8, Shipping, 2 comments".

## Comments
- Pins show at the size on stage; clicking one opens the same card as on the wall (edit, resolve, Send this). On a phone
  or a touch screen every pin has a 44 px tap area (a transparent ring around it); the pin itself looks the same.
- **Comment** arms one click: "Click what the comment is about. Esc cancels." (on a touch screen: "Tap what the
  comment is about. Tap outside the screen to cancel."). The click lands on the element, never
  on the design's own handlers, and opens the composer. Off while an old version is on show.
- Words typed in a card are kept as a draft, the same as on the wall.

## Leaving
**Exit** or Esc returns to the wall exactly as it was: camera, mode and selection. The wall stays underneath, inert,
while Present is up.

## Slides (PPTX)
An export job (`POST /export-jobs` with `kind: "pptx"`) that turns a canvas into a slide deck, `<slug>.pptx`, saved
where the other exports go and never over an existing file. Options: the size, Include directions, Speaker notes.
- **Which slides:** exactly what Present shows at that size, in the same order (the service uses the same sequence
  function as the stage). Screens not written yet and screens not made at the size are left out and named in the
  saved notice ("Not written yet, so not in the deck: Draft.").
- **Each slide** is one picture of the screen's visible area at 2x, filling the slide. The slide is the size's shape:
  16:9 for 1280 × 720 or 1920 × 1080, tall for a phone. A shape more extreme than a slide can be gets white bars and
  a note says so.
- **Titles and alt text:** the screen title is the slide's title, hidden under the picture, so the outline, the slide
  sorter and screen readers name every slide. The picture's alt text is "<design title>, <screen title>".
- **Speaker notes** (on by default): the screen title, a blank line, then the screen's description from design.json.
  Off means the deck has no notes at all.
- **Links between slides:** a link or `data-dc-goto` in a screen that leads to another screen in the deck becomes a
  clickable area over the picture that jumps to that slide in slideshow mode. Links to anything else are left out.
- **A screen that can't be rendered** keeps its place as a slide with its title and "Couldn't render Payment at
  Laptop", and is listed in the notice. If nothing renders, nothing is saved.
- **Refused before any work:** a page design ("Slides are made from the screens of a canvas. Export a PDF of this
  page instead."), no browser, nothing written at the size, more than 160 slides, or over 500 MB.
- The deck's properties hold only the design title and the dates, with "Design Chamber" as the application. Text in
  the slides isn't editable: the saved notice says "Slides are pictures of each screen. Text isn't editable in
  PowerPoint."
- Checked automatically by opening it in LibreOffice Impress where it is installed
  (`test/service/export/pptx-libreoffice.test.ts`); PowerPoint and Keynote are checked by hand in the browser round.

## Whiteboards (WP-W6)
A board page is presented one section at a time (`src/ui/whiteboard/present.ts`). The camera moves to each section and
everything outside it is covered.

- **Starting it:** **Present** in the bar on the full-screen page, **More board actions** (⋯) → **Present** on the rail
  and the phone, or Ctrl or Cmd+Enter on the board with nothing selected. It starts at the selected section when there is
  one. It works on a board that can only be looked at.
- **Moving:** the arrow keys, Page Up and Page Down, Space, Home, End, a number then Enter, the bar's two arrows, or a
  swipe left or right. A move glides, and cuts under reduced motion.
- **The bar** is the one designs use: the counter, the section's name, **Pins** when there are open comments (also H),
  ⋯ with Full screen, and Exit. On the full-screen page it hides when idle.
- **Widgets keep working** on the section on show: click or tap a checklist row to tick it, and press a timer's Start,
  Pause or Reset. A counter keeps counting. With the keyboard, Tab goes to each row and button and Space or Enter presses
  it; the arrows, Page Up and Down, Home, End and Esc still belong to Present. A swipe that starts on a widget turns the
  section and presses nothing.
- **A phone or tablet held upright** can draw those controls under 44 px high. Then they are also listed under the slide at full size:
  a card per timer (Start, Pause, Resume, Reset and the time) and per checklist (a row per item, and "1 of 3"). The
  slide moves up to make room, the list scrolls if it is long, and a section with no timer or checklist has none. The
  board itself is not changed. Held sideways, or with a mouse, there is no list (KI-539).
- **A tick is saved** as usual, and after leaving, Undo takes back one tick at a time.
- **A locked widget or a board that can't be changed** stays as it is and the bar says why. A timer still runs.
- **Nothing else on the board can be changed** while presenting: nothing is selected or moved, and a paste or a dropped
  file is ignored too.
- **Leaving:** Esc or Exit. The view and the selection are as they were.
- **If the board changes** (the agent writes), the steps follow. A removed section says so on the bar.
- **Not built:** a link to another board page moving Present there.

The steps are the page's own `present` list, then the top-level sections it does not
name, in reading order. A page with no sections is one step, the whole page. A section inside another is a step only when
the list names it. Ids that are gone or aren't sections are skipped. The board PDF uses the same steps.

## Related
[Full-screen page](../pages/full-screen-page.md) · [Rail panel](../pages/rail-panel.md) · [Phone](phone.md) ·
`documentation/specs/phase-3-technical.md` AD-6, AD-10, AD-11 · `documentation/specs/phase-3-ways-out.md` §15

---
*Last updated: 2026-12-22: widgets work while presenting; Present on a whiteboard (WP-W6); Slides (PPTX) section (Phase 3 WP-D); first version (Phase 3 WP-C2).*
