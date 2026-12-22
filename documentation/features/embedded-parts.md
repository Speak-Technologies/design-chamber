# Embedded parts: one data part inside a design

Phase 4 PR 7 (`documentation/specs/phase-4-data-technical.md` AD-D18, WP-D7). A design can show one part of a data
page (a headline number, a chart, a table) as a picture that stays in step with the data. The DataCard chat block uses
the same picture route. This page covers designs, then [whiteboards](#on-a-whiteboard).

**Getting the link:** the ⋯ menu on a part, **Copy part link**, puts `dc-part:<slug>#<part>` on the clipboard. Paste it
into a chat: the agent uses the part after `dc-part:` in a design, or in a DataCard reply. Pasted onto a
whiteboard, it becomes a data part there.

## What the agent writes

In a page or a canvas screen:

```html
<img data-dc-part="sales#revenue" width="600" height="320" alt="Revenue this year">
```

- `data-dc-part` is `<data page slug>#<part id>`, the text Copy part link gives without its `dc-part:` prefix. Only
  that exact shape is read: lower-case letters, digits and hyphens, one `#`.
- `width` and `height` are CSS pixels, 40 to 2,000 (a value outside is pulled into that range; a missing one is 600
  by 320).
- At most 20 embeds per document, its iframes included. The 21st and later are left exactly as written, so they show
  their alt text, and the design gets the note "This design shows more than 20 data parts".

## What the user sees

- The part, drawn the way the data page draws it, in light or dark to match the system setting (a `<picture>` with a
  dark source). The agent's other attributes on the `<img>` (its class, its style) still apply.
- When the part can't be shown, a calm picture of the same size with one sentence, never a broken design:
  - "This part isn't there any more." (the page or the part was deleted, the slug is another design, or data.json
    can't be read)
  - "This part link isn't one Design Chamber reads. Copy the part link again." (the attribute is not a part link)
  - "A text part has no picture. Show the page to see it."
  - "This part is too big to show here. Open the data page to see it." (over 512 KB of SVG, or past 8 MB of pictures in
    the whole document; a part shown twice counts twice, since each copy is in the document)
  - "This part took too long to draw. Reload to try again." (all the document's pictures share 15 seconds)
- When the data page changes (the agent edits data.json, a source file changes, rows are saved), every open frame of a
  design that embeds it loads again with the new picture.
- In Play and Present, a click on the picture opens the data page in the rail. In Edit mode the click is the wall's,
  as on any element. A part the agent put inside a link (`<a href>` or `data-dc-goto`) follows the link instead, as
  before. When the page can't open it the user gets one line: "That data page or part is no longer in your Designs
  folder." or, where the rail can't open, where to find Design Chamber. A second click while one is opening, or within
  a second, does nothing.
- A single-file, PNG or PDF export of the design shows the picture as it is at export time. A ZIP holds the
  design's files as written, so its `<img data-dc-part>` stays a link.

## Rules it keeps

- **A picture, never a channel.** The bundler swaps the `<img>` for SVG `data:` URLs drawn by the data page's own
  string backend. No frame, script or connection reaches the design, and the frame's sandbox and CSP are unchanged.
- **Only what is drawn.** The SVG holds the title, axes, labels and values the user sees, and nothing else: no
  tooltip, no summary, no value from a column the part doesn't draw. A design script that reads the picture learns
  only what is on screen.
- **Escaped.** Every text in the SVG is escaped and cleaned of control and direction characters by the string backend;
  the picture is base64 inside an attribute we write, so a title like `</script>` can't end anything.
- **One level.** A picture is a leaf: the bundler never reads it again, and a data page never embeds a design. Two
  designs that name each other in `data-dc-part` don't loop: a change to a design is never passed on.
- **Bounded.** Each data page is read once and each part drawn once per size in a bundle; pictures are remembered
  across screens by the page's revision (64 at most, 16 MB).
- **Never stale.** The render cache key includes each embedded page's revision (a hash of data.json and every source
  file's path, size, times and inode, or saved rows' hash). A cached design is checked against those revisions before
  it is served, so a picture drawn from older numbers is drawn again. A page that changes while a design is being
  drawn is caught the same way on the next load.
- **Only real data pages.** The slug goes through the same check as every data route (pattern, inside the designs
  folder, the folder's type). A design, a folder of a newer build or a missing folder all draw "isn't there any more".

## Opening the data page (`open-part`)

The design frame sends one new message, `open-part { ref }`, for a click on `[data-dc-part]` in Play or Present, at
most one a second. The page accepts it only from that frame's own window with the document's id and nonce (as every
frame message), reads only `ref`, checks its shape again, asks the service for the data page and opens it only when it
exists and has that part, one open at a time. A forged message can at most open a data page that is already in the
user's folder.

The wall passes the message's `ref` alone to the opener, in Play and on the Present stage, never in Edit mode. The
opener leaves an open request with the slug only; `POST /open-request` takes a design as before and any other
item this build opens (a data page, or a whiteboard from its chat card) once the item store's guard has judged it (slug
pattern, inside the designs folder, the folder's type). A missing folder answers 404, an item of a newer build 409, and
nothing is left for the rail. The page has already asked for the data page and the part, so a `ref` never opens a board.

## On a whiteboard

A board item: `{"id": "dp_rev", "type": "data-part", "x": 0, "y": 0, "w": 480, "h": 320, "ref": "sales#revenue"}`. The ref
has the same exact shape as `data-dc-part`. A ref of another shape is kept in the file, gets a warning from Check and is
drawn as gone; it is never turned into a path or a request.

- **On screen** the board asks the picture route for each part the canvas draws, three at a time, at the item's size and
  in the board's light or dark look. The answer is checked again and shown in an `<img>`, which runs
  and loads nothing. At most 60 pictures are kept, those of the page on show; a part past that says "Too many data parts
  to draw here. Open the data page to see this one.", and is drawn once others are deleted. When the service doesn't answer, the picture already there stays.
- **A table with more rows or columns than its box** is cut at the box's edge, the same on the board, in thumbnails and in
  exports. The line under it then says "More on the data page" after the date, when the box is wide enough for both. What
  is past the edge isn't in an exported file. (A design's embed of a table is drawn whole.)
- **The library thumbnail** draws the parts too, and is drawn again when one of those data pages changes.
- **Exports** draw each part as it is when the file is made, a saved version's too (a board never holds the numbers).
  PNG and PDF hold the picture; an SVG file holds it as a flat PNG, which needs Chrome, else the part is a grey box and
  the export says so.
  The Board ZIP holds board.json as it is, plus a still of each part in light at `parts/<data page>/<part>.svg`, because
  the data page isn't in the ZIP. The export says how many parts have no still.
- **Limits for one thumbnail or export:** 60 different pictures, 512 KB each, 8 MB together (a part shown twice counts
  twice) and 15 seconds. A part past one of them is a box with one sentence. Check looks at up to 60 data pages.
- A picture on a board holds only what is drawn, as in a design: no summary and no value from a column that isn't shown.
- Older builds show the item as an unknown one and keep it as it is.

Code: `src/shared/board/data-part.ts` (size, names, sentences), `src/shared/data/part-ref.ts` (the ref),
`src/service/whiteboard/parts.ts` (thumbnail, exports, Check) and `src/ui/whiteboard/media/data-parts.ts` (the open board).

## Where it lives

- `src/service/bundle.ts`: finds the embeds, the cap, the quiet pictures, the time and size limits.
- `src/service/data/part-picture.ts`: the provider (page revision, drawing, the picture memo); registered for the
  designs root by `src/service/routes/data.ts`.
- `src/service/render-cache.ts`: the key and the check on a cache hit.
- `src/service/design-index.ts`: the map from a data page to the designs that embed it, and the relay of its changes.
- `src/guest/bridge/parts.ts`, `src/guest/bridge/bridge.ts`: the click in the frame.
- `src/guest/open-part.ts`: the page's checks before it opens anything, and the line the user sees.
- `src/ui/wall/frame-messages.ts`, `src/ui/wall/design-view.ts`: the wall hands the ref to the opener.
- `src/service/routes/chat.ts` (`POST /open-request`): the open request for a data page.

## Not built yet

- The visual harness's fake service draws no embeds (KI-401).
- `dc check` and `dc look` draw embeds as empty images, and a board's data part as a box with its name (KI-403).
