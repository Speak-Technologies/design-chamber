# Canvas

A canvas is a wall of screens, each shown side by side at one or more device sizes. The user pans and zooms the wall, clicks through it in Play, comments on elements, presents it and exports it.

## When to use it

- App screens and flows, a site with several pages, a design with phone and laptop versions.
- Carousels, ad sets in several sizes, decks, storyboards.
- Options to compare side by side, and directions on a screen the user will keep one of.

Not for: one scrolling page (a page), a look a team reuses (a design system).

## Files

```
<slug>/
  design.json         written first: viewports and the screen list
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

1. Read the project's design rules and any `references/`, then settle the viewports (`reference/questions.md`).
2. Choose the wall layout (section 7 above), then write design.json.
3. Write tokens.css and DESIGN.md once, before the second screen, then each screen linking `../tokens.css`.
4. Run the check, open the pictures, fix, check again.

## Layout

Rows, flows, directions, options, tweaks and decks are in the section above ("7. Canvas layout"). Also:

- One responsive file per screen; the wall draws it at every viewport. A screen made for some sizes only lists them: `"viewports": ["slide"]`.
- Each screen is one viewport tall; taller content scrolls inside it.
- A screen's `description` is the user's note and the slide speaker note. Write one line.
- Link screens with `<a href="delivery.html">` or `data-dc-goto="delivery"`; the user clicks through in Play.
- Common sizes: Laptop 1280×800, Phone 390×844, Tablet 768×1024, Desktop 1440×900, Slide 1920×1080, Instagram 4:5 1080×1350, Square 1080×1080, Story 1080×1920, A4 794×1123, Letter 816×1056. Start from the project's sizes, else Laptop and Phone.

## Walls

A wall is a named group of screens on one canvas, such as "Site" and "Admin". Most canvases need one; add more for separate parts or past 40 screens.

- Name them in design.json: `"walls": [{ "id": "site", "name": "Site" }, { "id": "admin", "name": "Admin" }]`. Ids follow screen ids; a name is 1 to 40 characters.
- Put a screen on one with `"wall": "admin"`. A screen with no `wall`, or one naming an unlisted wall, is on the first wall you list. With no `walls` key there is one wall, `main`, called Main.
- Never split a flow, a row or a set of directions across walls. The group goes to the wall of its first screen, so put `wall` there.
- A wall shows 40 screens: the 41st is on no wall and the check warns `wall-full`. Move it, with its group, to another wall.
- The user adds, renames, reorders, copies and deletes walls and moves screens between them. That lives in layout.json and wins: their name beats yours, and a screen they moved stays put (the check notes `wall-overruled`). Do not set its `wall` back.
- The app's Present, Export and Checks use the wall the user has open and say which. Your commands do not know it: `dc check <slug>` checks every screen and pictures the first wall (`wall.png`); `--wall <id>` (its name works too) checks one wall (`wall-<id>.png`) and lists the others. An unknown wall is refused. `design_check` has no wall option yet. `dc look` takes `wall` (the first) and `wall:<id>`.

## Sizes

Each viewport has a `kind`: `fixed` (the default, an exact size), `responsive` or `print`.

- Responsive: the user drags a board's width, 320 to 1,920 px, snapping to your viewport widths within 12 px. Make the screen reflow at any width; the check draws a dragged board again at its width.
- Print: `{ "id": "a4", "width": 794, "height": 1123, "kind": "print", "paper": "a4", "orientation": "portrait" }`. Paper is `a4` or `letter`; landscape swaps the numbers; other numbers are a custom page. The page is the viewport's width and height. No margin or `@page` rule is read: pad the page yourself (about 38 px).
- A print size is drawn with your `@media print` styles on, for that size only. Taller content runs on to the next page, cut every page height from the top: wrap each page in a block one page tall, or keep text off the edges. The wall and the check show 20 pages, one picture each. Text on a page edge is `print-page-cut`; past 20 pages `print-pages-over` says the PDF export has the rest.

## What the user owns

The user can change text, tweak values and the screen list by hand: reorder, duplicate or trash a screen, keep one direction (the others go to the trash). They can also change a part's own look (colour, type, spacing, size) and move, resize, group, ungroup or delete a part. The next message lists those hand edits, one line each. Re-read design.json and each screen right before you change it, and keep their order and words unless they ask otherwise. Never write over their edits from memory.

## Writing so hand edits work

A hand style changes only the part's own `style` attribute, found by where the part sits in your file. So:

- Write static content as HTML. A part a script builds or moves cannot be found in the file, so the user must ask you instead. A script that adds elements to a parent also blocks hand edits on that parent's other children. Let scripts only toggle classes and text.
- Avoid `!important` on a part's look; the user's inline style cannot beat it.
- Put colours, fonts, sizes and spacing in tokens.css as `:root` custom properties and use `var(--name)`. The Properties panel lists the linked system's tokens by name (your tokens.css values win), else your own tokens.css ones, and writes `var(--name)`.
- Never rewrite a part the user styled without saying so. Read the file first and keep their `style`; if you must replace it, say what and why.
- Leave `data-dc-*` marks as they are. `data-dc-group` is a wrapper `<div>` Design Chamber made when the user grouped parts: keep it. Never write `data-dc-src` yourself.
- A shared CSS rule or a file under `system/` cannot be changed by hand yet. The user asks you.

## Arranging and notes

The user can drag boards around the wall, and where they put a board is final.

- Positions, wall changes and the rest of the arrangement live in `layout.json`, which belongs to Design Chamber and the user. Never write it; the check warns if you do.
- To add a screen, add it to design.json as usual. It lands in a free spot with a New chip. Do not pick a position.
- Reordering `screens` changes the order Present and the exports use, not boards the user has placed.
- The user may add notes, stickies, sections and arrows on the wall. You may add notes in design.json under `"notes"`: `{ "id": "legal", "kind": "note", "text": "Needs legal review", "at": { "above": "pricing" } }`. The kind is `note`, `sticky` or `section`. A note the user edited is theirs; your change to it is ignored.
- `dc read` (or `design_read`) lists the walls with their screen counts, the arrangement, the locked boards, your notes as the user edited them, and the user's own notes quoted as their words. Read it before you touch a canvas. Leave a locked board alone unless the user asks.
- Tidy up is the user's button, not yours.

## Worked example

`examples/canvas-flow`: a three-step flow, one screen with two directions, a shared stylesheet. `examples/deck`: five slides. Copy their structure, not their words or look.

## Common mistakes

- Wrong: `home-phone.html` and `home-laptop.html`. Do: one file, two viewports.
- Wrong: a flow with 21 screens. Do: split it into two flows.
- Wrong: variants stacked in one file behind toggles. Do: one file per screen.
- Wrong: a deck screen taller than a slide. Do: a second slide.
- Wrong: rewriting design.json from memory. Do: re-read it, change only your keys.
- Wrong: the steps of a flow naming different walls. Do: put `wall` on the first step.
- Wrong: screen content built by a script. Do: write it in the HTML.

## See it

The check draws every screen at every viewport (up to 24 at a time, four screens tall each) and saves wall.png, the whole wall. Open it first: it shows layout, not readable text. To read a screen, use look: `dc look <slug> home` draws it at each size; `dc look <slug> home --size phone --from 1600` the lower part; `dc look <slug> flow:Checkout` or `row:Home` a row as on the wall; `dc look <slug> wall` the overview and the rows to look at next, `wall:<id>` another wall. A large canvas: `dc check <slug> --from-screen <id>` draws the next 24. `reference/see.md` has the rest.

## Before you say done

- [ ] design.json written first; viewports settled and listed.
- [ ] The wall layout is what you meant: rows, flows and directions, each group on one wall.
- [ ] One responsive file per screen, linked to tokens.css.
- [ ] Links work in Play; `data-dc-goto` ids exist.
- [ ] The check shows no errors, and wall.png shows your layout.
- [ ] You looked at the pictures, and your reply says in one line what you made and how it is laid out.
