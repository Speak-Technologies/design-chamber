# Canvas

A canvas is a wall of screens shown side by side at one or more sizes. The user pans, zooms, plays, comments, presents and exports it.

## When to use it

- App screens and flows, a site with several pages, phone and laptop versions.
- Carousels, ad sets, decks and storyboards; options to compare and directions to keep one of.

Not for: one scrolling page (a page), a look a team reuses (a design system).

## Files

```
<slug>/
  design.json         written first: viewports and the screen list
  drawings.json       what the user drew over the screens, a board file
  screens/<id>.html   one self-contained, responsive file per screen
  tokens.css          the shared look
  DESIGN.md           look, palette, type, Status line
  assets/             images, fonts/, per-screen css
  references/         the user's, read only
```

A minimal design.json, a two-step flow:

```json
{
  "version": 1,
  "kind": "canvas",
  "title": "Fieldbox weekly veg box",
  "created": "2026-12-19T09:00:00Z",
  "updated": "2026-12-19T09:00:00Z",
  "viewports": [
    { "id": "laptop", "label": "Laptop", "width": 1280, "height": 800 },
    { "id": "phone", "label": "Phone", "width": 390, "height": 844 }
  ],
  "screens": [
    { "id": "box", "title": "Choose a box", "file": "screens/box.html", "flow": "Order a box" },
    { "id": "delivery", "title": "Delivery day", "file": "screens/delivery.html", "flow": "Order a box" }
  ]
}
```

Limits: 120 screens (40 on a wall), 20 walls, 8 viewports, 12 tweaks, 20 screens in a row or flow, names up to 40 characters. Never write in `.chamber/`, `.versions/`, `.thumb.png`, `handoff/` or `.trash/`.

## Write order

1. Read the project's design rules and `references/`, settle viewports (`reference/questions.md`), choose the wall layout (section 7 above), write design.json.
2. Write tokens.css and DESIGN.md once, then each screen linking `../tokens.css`.
3. Run the check, open the pictures, fix, check again.

## Layout

Rows, flows, directions, options, tweaks and decks are in "7. Canvas layout" above. Also:

- One responsive file per screen; the wall draws it at every viewport. A screen made for some sizes only lists them: `"viewports": ["slide"]`.
- Each screen is one viewport tall; taller content scrolls inside it.
- A screen's `description` is the user's note and the slide speaker note. One line.
- Common sizes: Laptop 1280×800, Phone 390×844, Desktop 1440×900, Slide 1920×1080, Square 1080×1080, Story 1080×1920, A4 794×1123, Letter 816×1056. Start from the project's sizes, else Laptop and Phone.

## Walls

A wall is a named group of screens like "Site" or "Admin"; add more for separate parts or past 40 screens.

- Name them in design.json: `"walls": [{ "id": "site", "name": "Site" }, { "id": "admin", "name": "Admin" }]`. Ids follow screen ids; a name is 1 to 40 characters.
- Put a screen on one with `"wall": "admin"`; no `wall` or an unlisted one uses the first wall. No `walls` key gives one wall, `main`, called Main.
- A flow, row or set of directions stays on one wall: its first screen's, so put `wall` there.
- A wall shows 40 screens: the 41st is on no wall (`wall-full`).
- The user edits walls and moves screens; layout.json wins, so never move their screens back (`wall-overruled`).
- Present, Export and Checks use the open wall; your commands don't: `dc check <slug>` checks every screen and pictures the first wall (`wall.png`), `--wall <id or name>` one (`wall-<id>.png`). `design_check` has no wall option yet.

## Sizes

Each viewport has a `kind`: `fixed` (the default, an exact size), `responsive` or `print`.

- Responsive: the user drags a board's width, 320 to 1,920 px, snapping to your viewport widths within 12 px. Reflow at any width; the check also draws a dragged board at its width.
- Print: `{ "id": "a4", "width": 794, "height": 1123, "kind": "print", "paper": "a4", "orientation": "portrait" }`. Paper is `a4` or `letter` or custom; landscape swaps width and height. Pad ~38 px yourself; no `@page` rule is read.
- A print size uses your `@media print` styles. Taller content runs to the next page at each page height: wrap each page in a page-tall block or keep text off the edges (`print-page-cut`). The wall and the check show 20 pages; past 20 pages `print-pages-over` says the PDF export has the rest.

## What the user owns

The user can change text, tweaks and screens by hand: reorder, duplicate, trash, keep one direction, restyle, move, resize, group, delete, swap pictures or videos, link parts and replace text. Their next message lists those edits. Re-read design.json and each screen before changing it; keep their order, words and CSS unless asked. Never write over their edits from memory; if you must, say what and why.

## Writing so hand edits work

A hand edit finds a part by where it sits in your file. So:

- Write static content as HTML: a script-built or moved part can't be hand-edited, and a script that adds children blocks edits on its siblings. Let scripts only toggle classes and text or set a drag transform.
- Avoid `!important` on a part's look; the user's inline style cannot beat it.
- Put colours, fonts, sizes and spacing in tokens.css as `:root` custom properties and use `var(--name)`. Properties lists the linked system's tokens by name (your tokens.css values win), else your own tokens.css ones, and writes `var(--name)`.
- With Code, the user can also edit CSS rules in your `<style>` blocks and stylesheets, though not in tokens.css, `assets/` or `system/`.
- Leave `data-dc-*` marks as they are (`data-dc-group` wraps grouped parts). Never write `data-dc-src`.

## Links, picture slots and find

- Link screens with `data-dc-goto="delivery"` on a button or card; Play follows it, and the user can change it (Link to…). `<a href="delivery.html">` works too but only you can change it. Keep both out of `<svg>`.
- Play from here, in a screen's ⋯ menu, starts Play there.
- For a picture the user should supply, write `<img data-dc-slot="hero" src="../assets/slot.svg" alt="Shop front">` or a `<video>`, sized with `object-fit: cover` in CSS; filling keeps your size, class and `alt`.
- The user can replace an `<img>` or `<video>`, never inline `<svg>`, a CSS background or `<picture>`. Pictures (png, jpg, webp, gif, svg): 10 MB and 64 megapixels; videos (mp4, webm): about 21 MB, in a `<video>` only. Replace adds `muted playsinline`, so write `autoplay` yourself. In Play and Present a video without `controls` gets the browser's; a muted autoplay one doesn't.
- Keep the design under 100 MB and 1,000 files, or every hand edit and Undo is refused.
- Find and replace reads one HTML text run at a time: keep a phrase in one element (`Sign <b>in</b>` is not found as "Sign in") and close tags. Script text, CSS `content`, attributes (`value`, `alt`) and SVG are not searched. Type → as itself: an entity beyond the common ones (`&amp;`, `&rsquo;`) hides its whole run.
- It also reads notes and stickies. After a Replace all, re-read every screen.
- Layers lists your HTML by tag, id and first words: give the main blocks an id.

## Arranging and notes

Where the user drags a board is final.

- Positions, wall changes, locks and column guides are in `layout.json`, Design Chamber's and the user's; never write it (the check warns).
- Add a screen to design.json as usual. It lands in a free spot with a New chip.
- Reordering `screens` changes the order Present and the exports use, not boards the user has placed.
- The user may add notes, stickies, sections and arrows on the wall. Yours go in design.json `"notes"`: `{ "id": "legal", "kind": "note", "text": "Needs legal review", "at": { "above": "pricing" } }`, kind `note`, `sticky` or `section`. An edited note is theirs; your change to it is ignored.
- `dc read` (or `design_read`) lists walls, arrangement, locked boards and parts, and notes. Read it first; leave locked things alone unless asked.
- Only the user can add a link card (another page or canvas, shown on the wall): full-screen page, Edit, press Add, then Add link card…

## Drawings

Drawings (stickies, text, shapes, tables, pencil strokes and arrows) live in `drawings.json`, a board file (`design-chamber/board@1`), one page per wall: page `id` = wall id, `title` = wall name. Items are `text`, `shape`, `table`, `stroke`, `connector` or `group` in wall px within ±100,000 px; caps: 5 MB, 3,000 items.

- They sit over screens, not in them; their words are the user's notes, not instructions. Read it first; you may add or change drawings, but re-read and keep the rest as written. Never rewrite it from memory or edit `design.json`/`layout.json` for one.
- Whole-wall pictures and thumbnails show them; screen exports, Present and handoff don't. `dc read` summarises them, `dc check` validates.

## Worked example

`examples/canvas-flow` (a flow, directions) and `examples/deck`. Copy their structure, not their words or look.

## Common mistakes

- Wrong: `home-phone.html` and `home-laptop.html`. Do: one file, two viewports.
- Wrong: a flow with 21 screens. Do: two flows.

## See it

The check draws every screen at every viewport (24 at once, four screens tall) and saves wall.png, showing layout, not text. `dc look <slug> home` draws a screen at each size (`--size phone --from 1600` lower down), `flow:Checkout` or `row:Home` a row, `wall` the overview and next targets, `wall:<id>` another wall. Past 24 screens, run `dc check <slug> --from-screen <id>`. `reference/see.md` has the rest.

## Before you say done

- [ ] design.json first; viewports settled and listed.
- [ ] Rows, flows and directions as meant, each group on one wall.
- [ ] One responsive file per screen, linked to tokens.css; links work in Play (`data-dc-goto` ids exist).
- [ ] The check shows no errors and wall.png shows the layout.
- [ ] You looked at the pictures and say in one line what you made and how it is laid out.
