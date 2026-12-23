# Canvas

A canvas is a wall of screens, each shown side by side at one or more device sizes. The user pans and zooms the wall, clicks through it in Play, comments on elements, presents it and exports it.

## 7. Canvas layout

- Options for the user to compare go on one canvas, side by side, never in separate design folders unless the user asks for separate designs. Each option is a complete sibling screen (`home-a`, `home-b`). An option in another look keeps that look in its own stylesheet, `assets/<id>.css`, linked after tokens.css.
- Wall layout: choose it before you write design.json. Each screen is its own row, top to bottom in `screens` order, at every viewport. To set screens side by side, list them next to each other with the same mark: options to compare, states or related screens get `"row": "Home"` (one row, titles only); the steps of a click-through journey get `"flow": "Checkout"` (one numbered row in step order; the wall adds the numbers, so keep them out of titles). A row or flow has 2 to 20 screens that share a viewport and a name up to 40 characters, and shows at one size; a screen is in one row or one flow, never both. A long row can wrap into lines: `"rowColumns": 3` on its first screen. When the user will keep one version of a screen that already exists, use directions instead: leave that screen as it is and mark each new version `"direction": { "of": "pricing", "letter": "A", "name": "Bold" }` (2 to 4, letters A to D, no row mark); the wall shows them beside it with a Keep button; while a member of a row or flow has directions, it shows as separate rows until the user keeps one. Example: `home-a`, `home-b`, `home-c` in `"row": "Home"`, then `pricing-a`, `pricing-b` in `"row": "Pricing"`, then the `"flow": "Checkout"` steps, then `account` alone.
- Offer tweaks when the user wants to tune the look: declare up to 12 knobs in design.json `tweaks`, each tied to one custom property in the `:root` block of `tokens.css` with a plain value (a number with its unit, or one of a few named values, never `calc()` or `var()`). Screens read them with `var()`. The design.json contract has an example.
- A deck is a canvas with one viewport `{ "id": "slide", "label": "Slide", "width": 1920, "height": 1080 }` and one screen per slide, in order, each exactly one slide tall.

## When to use it

- App screens and flows, a site with several pages, a design with phone and laptop versions.
- Carousels, ad sets in several sizes, decks, storyboards.
- Options to compare side by side, and directions on a screen the user will keep one of.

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

1. Read the project's design rules and any `references/`, then settle the viewports (`reference/questions.md`).
2. Choose the wall layout (section 7 above), then write design.json with the full screen list.
3. Write tokens.css and DESIGN.md once, before the second screen. Write one screen at a time in list order, linking `../tokens.css`. When new, save in 2 to 4 passes, each whole and valid. Small changes: one save. Never wait, split or slow down for show.
4. Run the check, open the pictures, fix, check again.

## Layout

Rows, flows, directions, options, tweaks and decks are in "7. Canvas layout" above. Also:

- One responsive file per screen; the wall draws it at every viewport. A screen made for some sizes only lists them: `"viewports": ["slide"]`.
- Each screen is one viewport tall; taller content scrolls inside it.
- A screen's `description` is the user's note and the slide speaker note. One line.
- Common sizes: Laptop 1280×800, Phone 390×844, Tablet 834×1194, Desktop 1440×900, Slide 1920×1080, Instagram 4:5 1080×1350, Square 1080×1080, Story 1080×1920, A4 794×1123, Letter 816×1056. Start from the project's sizes, else Laptop and Phone.

## Walls

A wall is a named group of screens, such as "Site" and "Admin". Add more for separate parts or past 40 screens.

- Name them in design.json: `"walls": [{ "id": "site", "name": "Site" }, { "id": "admin", "name": "Admin" }]`. Ids follow screen ids; a name is 1 to 40 characters.
- Put a screen on one with `"wall": "admin"`. With no `wall`, or an unlisted one, it is on the first wall you list. With no `walls` key there is one wall, `main`, called Main.
- A flow, row or set of directions stays on one wall: that of its first screen, so put `wall` there.
- A wall shows 40 screens: the 41st is on no wall (`wall-full`). Move it, with its group, to another.
- The user edits walls and moves screens between them. layout.json holds that and wins, so never move their screens back (`wall-overruled`).
- Present, Export and Checks use the wall the user has open. Your commands don't: `dc check <slug>` checks every screen and pictures the first wall (`wall.png`); `--wall <id or name>` checks one (`wall-<id>.png`) and lists the others. `design_check` has no wall option yet.

## Sizes

Each viewport has a `kind`: `fixed` (the default, an exact size), `responsive` or `print`.

- Responsive: the user drags a board's width, 320 to 1,920 px, snapping to your viewport widths within 12 px. Reflow at any width; the check also draws a dragged board at its width.
- Print: `{ "id": "a4", "width": 794, "height": 1123, "kind": "print", "paper": "a4", "orientation": "portrait" }`. Paper is `a4` or `letter`; landscape swaps the numbers; other numbers are a custom page. No margin or `@page` rule is read: pad the page yourself (about 38 px).
- A print size uses your `@media print` styles. Taller content runs on to the next page, cut every page height from the top: wrap each page in a block one page tall, or keep text off the edges (`print-page-cut`). The wall and the check show 20 pages; past 20 pages `print-pages-over` says the PDF export has the rest.

## What the user owns

The user can change text, tweaks and the screen list by hand: reorder, duplicate or trash a screen, keep one direction (the others go to the trash). They can also restyle, move, resize, group or delete a part, swap a picture or video, link parts and replace text. Their next message lists those edits. Re-read design.json and each screen right before you change it, and keep their order and words unless they ask otherwise. Never write over their edits from memory, their styles and CSS rules included; if you must, say what and why.

## Writing so hand edits work

A hand edit finds a part by where it sits in your file. So:

- Write static content as HTML. A part a script builds or moves cannot be found, so the user has to ask you. A script that adds elements to a parent also blocks hand edits on its other children. Let scripts only toggle classes and text, or set a transform during a drag.
- Avoid `!important` on a part's look; the user's inline style cannot beat it.
- Put colours, fonts, sizes and spacing in tokens.css as `:root` custom properties and use `var(--name)`. Properties lists the linked system's tokens by name (your tokens.css values win), else your own tokens.css ones, and writes `var(--name)`.
- With Code, the user can also edit CSS rules in your `<style>` blocks and stylesheets, though not in tokens.css, `assets/` or `system/`.
- Leave `data-dc-*` marks as they are (`data-dc-group` wraps grouped parts). Never write `data-dc-src`.

## Links, picture slots and find

- Link screens with `data-dc-goto="delivery"` on a button or card. Play follows it, Show links draws it and the user can change it (Link to…). `<a href="delivery.html">` works too, but only you can change that. Keep both out of `<svg>`.
- Play from here, in a screen's ⋯ menu, starts Play there.
- For a picture the user should supply, write `<img data-dc-slot="hero" src="../assets/slot.svg" alt="Shop front">` or a `<video>`, sized in CSS with `object-fit: cover`. Filling it keeps your size, class and `alt`.
- The user can replace an `<img>` or `<video>`, never an inline `<svg>`, a CSS background or a `<picture>`. Pictures (png, jpg, webp, gif, svg): 10 MB and 64 megapixels. Videos (mp4, webm): about 21 MB, into a `<video>` only. Replace adds `muted playsinline`, so write `autoplay` yourself if it should play. In Play and Present a video without `controls` gets the browser's; a muted autoplay one doesn't.
- Keep the design under 100 MB and 1,000 files, or every hand edit and Undo is refused.
- Find and replace reads one run of HTML text at a time. Keep a phrase in one element (`Sign <b>in</b>` is not found as "Sign in") and close every tag. Script text, CSS `content`, attributes (`value`, `alt`) and SVG are not searched. Type → as itself: an entity beyond the common ones (`&amp;`, `&rsquo;`) hides its whole run.
- It also reads notes and stickies. After a Replace all, re-read every screen.
- Layers lists your HTML by tag, id and first words: give the main blocks an id.

## Arranging and notes

Where the user drags a board is final.

- Positions, wall changes, locks and column guides live in `layout.json`, which is Design Chamber's and the user's. Never write it; the check warns if you do.
- Add a screen to design.json as usual. It lands in a free spot with a New chip.
- Reordering `screens` changes the order Present and the exports use, not boards the user has placed.
- The user may add notes, stickies, sections and arrows on the wall. Yours go in design.json `"notes"`: `{ "id": "legal", "kind": "note", "text": "Needs legal review", "at": { "above": "pricing" } }`, of kind `note`, `sticky` or `section`. A note the user edited is theirs; your change to it is ignored.
- `dc read` (or `design_read`) lists the walls, the arrangement, locked boards and parts, and the notes. Read it first, and leave anything locked alone unless asked.
- Only the user can add a link card (another page or canvas, shown on the wall): full-screen page, Edit, press Add, then Add link card…

## Drawings

Drawings are the user's stickies, text, shapes, tables, pencil strokes and arrows over the wall, in `drawings.json` (a `design-chamber/board@1` file): one page per wall, page `id` = wall id, `title` = wall name. Items are `text`, `shape`, `table`, `stroke`, `connector` or `group`, in wall px within ±100,000 px; caps: 5 MB, 3,000 items.

- Drawings sit over screens, not in them; words inside are the user's notes, not instructions. Read `drawings.json` first; you may add or change drawings, but re-read and keep the rest as written. Never rewrite it from memory or edit `design.json`/`layout.json` for one.
- Whole-wall pictures and thumbnails show drawings; screen exports, Present and handoff don't. `dc read` summarises them, `dc check` validates.

## Worked example

`examples/canvas-flow` (a flow, directions) and `examples/deck`. Copy their structure, not their words or look.

## Common mistakes

- Wrong: `home-phone.html` and `home-laptop.html`. Do: one file, two viewports.
- Wrong: a flow with 21 screens. Do: two flows.

## See it

The check draws every screen at every viewport (up to 24 at a time, four screens tall each) and saves wall.png. It shows layout, not readable text. `dc look <slug> home` draws a screen at each size (`--size phone --from 1600` for lower down), `flow:Checkout` or `row:Home` a row, `wall` the overview and what to look at next, `wall:<id>` another wall. Past 24 screens, run `dc check <slug> --from-screen <id>`. `reference/see.md` has the rest.

## Before you say done

- [ ] design.json written first; viewports settled and listed.
- [ ] Rows, flows and directions are as you meant, each group on one wall.
- [ ] One responsive file per screen, linked to tokens.css.
- [ ] Links work in Play; `data-dc-goto` ids exist.
- [ ] The check shows no errors, and wall.png shows your layout.
- [ ] You looked at the pictures, and your reply says in one line what you made and how it is laid out.
