# Embedded parts: one data part inside a design

Phase 4 PR 7 (`documentation/specs/phase-4-data-technical.md` AD-D18, WP-D7). A design can show one part of a data
page (a headline number, a chart, a table) as a picture that stays in step with the data. The DataCard chat block and
the whiteboard's data item use the same picture route; this page covers designs.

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
  - "This part is too big to show here. Open the data page to see it." (over 512 KB of SVG, or 8 MB for the whole
    document)
  - "This part took too long to draw. Reload to try again." (all the document's pictures share 15 seconds)
- When the data page changes (the agent edits data.json, a source file changes, rows are saved), every open frame of a
  design that embeds it loads again with the new picture.
- In Play and Present, a click on the picture opens the data page in the rail. In Edit mode the click is the wall's,
  as on any element.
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

## Where it lives

- `src/service/bundle.ts`: finds the embeds, the cap, the quiet pictures, the time and size limits.
- `src/service/data/part-picture.ts`: the provider (page revision, drawing, the picture memo); registered for the
  designs root by `src/service/routes/data.ts`.
- `src/service/render-cache.ts`: the key and the check on a cache hit.
- `src/service/design-index.ts`: the map from a data page to the designs that embed it, and the relay of its changes.
- `src/guest/bridge/parts.ts`, `src/guest/bridge/bridge.ts`: the click in the frame.
- `src/guest/open-part.ts`: the page's checks before it opens anything.

## Not built yet

- The wall does not call the page-side opener yet, and `POST /open-request` takes designs only, so a click on an
  embed does nothing on screen until both are wired (KI-400).
- The visual harness's fake service draws no embeds (KI-401).
