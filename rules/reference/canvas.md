# Canvas

A canvas is a wall of screens, each shown side by side at one or more device sizes. The user pans and zooms the wall, clicks through it in Play, comments on elements, presents it and exports it.

## When to use it

- App screens and flows, a site with several pages, a design with phone and laptop versions.
- Carousels, ad sets in several sizes, decks, storyboards.
- Options to compare side by side, and directions on a screen the user will keep one of.
- Wireframes, then the finished screens.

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

Limits: 120 screens, 8 viewports, 12 tweaks, 20 screens in a row or flow, names up to 40 characters. Design Chamber writes `.chamber/`, `.versions/`, `.thumb.png`, `handoff/` and `.trash/`; never write there.

## Write order

1. Read the project's design rules and any `references/`.
2. Settle the viewports (`reference/questions.md`).
3. Choose the wall layout in the section above, then write design.json.
4. Write tokens.css and DESIGN.md once, before the second screen.
5. Write each screen, linking `../tokens.css`.
6. Run the check, open the pictures, fix, check again.

## Layout

Rows, flows, directions, options, tweaks and decks are in the section above ("7. Canvas layout"). Also:

- One responsive file per screen; the wall draws it at every viewport. A screen made for some sizes only lists them: `"viewports": ["slide"]`.
- Each screen is one viewport tall. Taller content scrolls inside the screen; never grow the screen to fit.
- A `description` on a screen is the user's note and the speaker note when exported as slides. Write one line per screen.
- Link screens with `<a href="delivery.html">` or `data-dc-goto="delivery"`; the user clicks through in Play.
- Common sizes: Laptop 1280×800, Phone 390×844, Tablet 768×1024, Desktop 1440×900, Slide 1920×1080, Instagram 4:5 1080×1350, Square 1080×1080, Story 1080×1920, Link 1200×628, Email 600×900, A4 794×1123.

## What the user owns

The user can change text, tweak values and the screen list by hand: reorder, duplicate or trash a screen, and keep one direction (the others go to the trash). Their comments are pinned to elements. The next message lists those hand edits. Re-read design.json and each screen right before you change it, and keep their order and words unless they ask otherwise. Never write from memory over their edits.

## Arranging and notes

The user can drag boards around the wall, and where they put a board is final.

- Positions live in `layout.json`. It belongs to Design Chamber and the user. Never write or edit it; the check warns if you do, and your change may be lost.
- To add a screen, add it to design.json as usual. A new board lands in a free spot and wears a New chip until the user moves it. Do not pick a position for it.
- Reordering `screens` changes the agent order, which Present and the exports use. It does not move boards the user has already placed.
- The user may add notes, stickies, sections and arrows on the wall. You may add notes in design.json under `"notes"`: `{ "id": "legal", "kind": "note", "text": "Needs legal review", "at": { "above": "pricing" } }`. The kind is `note`, `sticky` or `section`. A note the user has edited is theirs; the check ignores your change to it.
- `dc read` (or `design_read`) lists the arrangement, the locks, your notes as the user edited them, and the user's own notes quoted as their words. Read it before you touch a canvas. Leave a locked board or element alone unless the user asks.
- Tidy up is the user's button. Do not try to tidy the wall yourself.

## Worked example

`examples/canvas-flow`: a three-step flow, one screen with two directions, a shared stylesheet. `examples/deck`: five slides on the Slide viewport. Copy their structure, not their words or look.

A carousel (R6): one viewport 1080×1350, `slide-1` to `slide-7`, each with `"flow": "Carousel"`. A set of options (R4): `home-a`, `home-b`, `home-c` in `"row": "Home"`.

## Common mistakes

- Wrong: `home-phone.html` and `home-laptop.html`. Do: one file, two viewports.
- Wrong: step numbers in titles of a flow. Do: leave them out; the wall numbers them.
- Wrong: a flow with 21 screens. Do: split it into two flows.
- Wrong: options in separate design folders. Do: sibling screens in one row.
- Wrong: variants stacked in one file behind toggles. Do: one file per screen.
- Wrong: a deck screen taller than a slide. Do: a second slide.
- Wrong: a screen that scrolls the whole wall. Do: scroll inside the screen.
- Wrong: rewriting design.json from memory. Do: re-read it, change only your keys.

## See it

The check draws every screen at every viewport (up to 24 at a time, four screens tall each) and saves wall.png, the whole wall. Open wall.png first: it shows the layout, not readable text. To read a screen, use look: `dc look <slug> home` draws it at each size; `dc look <slug> home --size phone --from 1600` the lower part; `dc look <slug> flow:Checkout` or `row:Home` a row as on the wall; `dc look <slug> wall` the overview and the rows to look at next. A large canvas: `dc check <slug> --from-screen <id>` draws the next 24. `reference/see.md` has the rest.

## Before you say done

- [ ] design.json written first; viewports settled and listed.
- [ ] The wall layout is what you meant: rows, flows and directions.
- [ ] One responsive file per screen, linked to tokens.css.
- [ ] Links work in Play; `data-dc-goto` ids exist.
- [ ] The check shows no errors, and wall.png shows your layout.
- [ ] You looked at the pictures, and your reply says in one line what you made and how it is laid out.
