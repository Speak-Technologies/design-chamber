# Pictures, PDF and slides export

Saves a design as PNG pictures (one per screen and size, in a ZIP when there are several), one picture of the whole
wall, one PDF, or a slide deck (PPTX). The local service draws each screen in headless Chrome, Edge or Chromium and writes the file to the
computer's Downloads folder. Works on the full-screen page and in the rail; the phone has no export, because the file
would land on the computer, not the phone.

## Where to start it
- **Full-screen page, a canvas:** the **Export** button in the toolbar: Export ZIP, Export screen as HTML…, then
  **Pictures (PNG)…**, **PDF…** and **Slides (PPTX)…**. Export left the ⋯ menu for this button.
- **Full-screen page, a page design:** **Export ▾**: Export ZIP, Export single-file HTML, then **Picture (PNG)** and
  **PDF**. With one size these save in one click; with several sizes the sheet opens ("…").
- **Rail:** **More actions** → **Export pictures…**, **Export PDF…** and **Export slides…**, right after the HTML export.
- **A board's ⋯ (Edit mode, a row's first board):** **Export picture** and **Export PDF** save that screen at that size
  in one click (full length, 2x, no comments). Not on a flow's or row group's header menu, nor while an old version is
  on show.
- **Versions:** each row's ⋯ has **Export pictures…** and **Export PDF…** for that saved version. The sheet's title says
  which ("Export pictures of v12"). In the rail the Versions sheet closes once the export starts, so the progress shows.

A page design has no slides entry (slides are made from the screens of a canvas). Off, with the reason in the menu, when no browser is set in Settings ("Needs Chrome, Edge or Chromium. Choose one in
Settings, Browser for thumbnails.") or the canvas has no screens yet. While an old version is on show the toolbar
entries say "uses the current design". Export ZIP still works without a browser.

## The sheet
A dialog on the full-screen page; a sheet along the bottom in the rail, so the main button is in reach at 320 px. It opens already drawn (the last choices are laid over it only if they differ and nothing was touched), never on a
"loading" line. The size line under the fields stays, dimmed, while the next one is worked out. Every sheet and dialog
eases in over 160 ms (opacity and an 8 px rise; the bottom sheets slide up; none with reduced motion). "This screen" with
nothing selected says to select one on the wall or use a screen's ⋯ menu.
- **What** (canvas only): **Whole wall** (pictures only: one picture laid out like the wall, with the Show at sizes the
  wall is showing), **Every screen**, **This screen** (off until a screen is selected; preselected when one is).
- **Walls** (Phase 4, a canvas with walls): the export takes the open wall's screens (`what: { scope: "wall", wall }`).
  All walls takes every screen, wall by wall in the walls' order. A wall that was deleted meanwhile is refused:
  "That wall isn't on this canvas any more. Choose another wall or All walls.". See `canvas-walls.md`.
- **Sizes:** one tick per size the design has. At least one must stay ticked, said next to it, and Export is off until
  then. Hidden for Whole wall, and for a page design with one size.
- **Length:** Full length or Visible area. **Scale** (pictures): 1x or 2x. Hidden for Whole wall, which picks its own
  scale so it fits.
- **Include comments** (PDF only, off by default): numbers each pin on its page, then lists the comments after each
  screen. Pins never go into pictures.
- A summary line from the service's plan: "6 pictures in one ZIP, about 8.4 MB", "1 PDF, 6 pages, about 8.4 MB", or
  "1 picture of the whole wall, about 3 MB, at 32% so it fits". Screens not written yet are named as left out.
  The size is an estimate from the picture sizes, before anything renders: 0.2 bytes a pixel at 1x, half that at 2x
  (the same for PDF pages and slides), with full length taken from the last check, or three screen heights when no
  check has measured it. On real designs it reads about 1 to 5 times the real file, rarely a little under.
- **Print sizes** (Phase 4, Letter or A4): a PDF has one page per printed page, each the paper size, drawn with the
  design's print styles (only for that size). Full length takes up to 40 pages of one screen; past that the result
  says "Flyer has 52 pages. The PDF has the first 40; the last 12 are left out." Visible area is the first page.
  The summary line counts the printed pages. A PDF holds up to 4,000 pages: "This PDF would have more than 4,000
  pages. Export fewer screens or one wall at a time." The export is refused before anything is drawn when the
  plan already counts more, and a job that finds more pages while drawing stops at the page that passes the cap.
- Choices are remembered per design (`export:<slug>` in host storage), except This screen and Include comments (every PDF export starts with it off). New sizes start ticked.

## Slides (PPTX)

A canvas as a deck: one slide per screen, in the order Present uses (same rules: screens not written, or not made at the
chosen size, are left out and named). Each slide is one picture of the screen at 2x, visible area only; the slide takes
the shape of the size, so nothing is letterboxed (a phone size makes tall slides, and the summary says so).

- **Entry:** Export menu → **Slides (PPTX)…** on the page; **More actions** → **Export slides…** on the rail. Hidden on a
  phone (the file would land on the computer). Three clicks: Export, Slides (PPTX)…, Export slides.
- **Sheet:** **Size** (one of the design's sizes: the one used last time, else the size the user last chose in Present,
  else the first), **Include directions** (off: also each screen's alternate directions after it), **Speaker notes** (on:
  each slide's notes hold the screen title and its description). The sheet says "Slides are pictures of each screen.
  Text isn't editable in PowerPoint." before the export, and the saved notice repeats it.
- **Summary:** "8 slides at Laptop (1280 × 800)". Screens left out are named ("Not made at Laptop, so left out: Cart.").
  A refusal (no screens, none made at the size, over 160 slides, too large) is the service's sentence and Export is off.
- Pins and references never go into a deck. Choices are remembered per design with the others.

## While it runs
The sheet closes and a notice at the top of the viewer says what is being made ("Exporting pictures…"), with a progress
bar that says how far ("Picture 3 of 12"; "Screen 3 of 12" for the whole wall, "Page" for a PDF, "Slide" for slides) and
**Cancel export**. Pressing Cancel twice is safe: the second press does nothing. A screen reader
hears the count at the start, each quarter and the end, not every step. One export per design at a time.

## How it ends
- **Saved:** "Export saved", the full path, **Show in folder** and Dismiss. It fades after 15 seconds unless the pointer
  or focus is on it. A name already in Downloads is never replaced: the new file gets " (2)", " (3)".
- **Saved with gaps:** "Saved, 2 pictures couldn't be made" with a **Which ones** list (screen, size, reason) and any
  notes (a picture capped in height, files from the internet left out, the wall's scale). It stays until dismissed.
- **Nothing saved:** "Nothing was saved" with the service's sentence and **Run check** (opens the Checks badge).
- **Did not finish:** the plain reason (the design was deleted while exporting, the disk is full) and **Export again**.
- **Cancelled:** "Export cancelled." for a few seconds.
- **Design Chamber restarted:** "The export stopped because Design Chamber restarted. Export again."
- **The service stops answering:** the notice says the progress can't be shown and the export may still finish, with
  **Check again**.
- A job that ends while no viewer of the design is open shows as an OpenChamber toast with the path to copy. Opening
  the design while a job runs shows its notice again.

## Refused before it starts
- **Too large** (estimated over 500 MB): the summary says so and Export is off. An export whose real files pass
  500 MB while it runs stops there, whatever the estimate said.
- **Busy:** the button reads "Exporting…" and the summary says an export of this design is already running.
- **Queue full:** said in the sheet; the choices stay.
- **No browser:** the menus are off with the reason; the sheet's plan says it too.

## Data
Reads `POST /designs/:slug/export-plan` (summary and refusals, again on every change of choice), starts
`POST /export-jobs`, polls `GET /export-jobs/:jobId`, cancels with `DELETE /export-jobs/:jobId`, and lists
`GET /export-jobs` to show a running job again. Show in folder calls `POST /reveal`. The whole-wall body carries the
wall's Show at choices (`showAt`). The rules (names, limits, what a picture holds) are the service's; see
[Rendering, versions, export, thumbnails](rendering-versions-export-thumbnails.md).
