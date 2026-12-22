# Page

A page is one `index.html` shown full screen, like a browser tab. The user scrolls it, changes its words by hand, comments on elements, and exports it.

## When to use it

- A landing page, a homepage, one email, a poster, an invite, a one-page report.
- One scrolling document that must hold up at a laptop size and a phone size.
- Something the user will export as one HTML file or hand to a developer.

Not for: several screens or steps (a canvas, one screen each), options to compare (a canvas, one row), a look a team reuses (a design system).

## Files

```
<slug>/
  design.json     written first
  index.html      the whole page
  tokens.css      the look, linked from index.html
  DESIGN.md       look, palette, type, Status line
  assets/         images, fonts/
```

A minimal design.json:

```json
{
  "version": 1,
  "kind": "page",
  "title": "Slipware landing page",
  "created": "2026-12-19T09:00:00Z",
  "updated": "2026-12-19T09:00:00Z",
  "viewports": [
    { "id": "laptop", "label": "Laptop", "width": 1280, "height": 800 },
    { "id": "phone", "label": "Phone", "width": 390, "height": 844 }
  ]
}
```

Design Chamber writes `.chamber/`, `.versions/`, `.thumb.png`, `handoff/` and `.trash/`. Never write there. `references/` is the user's.

## Write order

1. Read the project's design rules and any `references/`.
2. Settle the viewports (`reference/questions.md`).
3. Write design.json, then tokens.css and DESIGN.md.
4. Write index.html, then assets.
5. Run the check, open the pictures, fix, check again.

## Layout

- Build the page from sections, each with one job: hero, proof, features, pricing, questions, footer. Pick the order from the content, not from a template.
- One responsive file. Use breakpoints inside it; never make a copy per device.
- The user sees the page at each size in the list and also at Full width, which fills their window. Make it hold from 320 up to about 1,600 px wide.
- A very tall page of board-like sections is a canvas with one screen per board.
- Print and email use their own viewport: A4 794×1123, A3 1123×1587, Letter 816×1056, Email 600×900. A fixed-size page is one screen tall, with no scroll, and text kept 38px in from the edge. A document of several pages is a canvas with one screen per page.
- The PDF of a page is a picture of it: its text can't be selected. Say so for a CV or a contract.
- When something moves, read `reference/motion.md`. The page is pictured about 0.4 s after it loads, so it must look right by then.

## What the user owns

The user can change text, tweak values and the comments on the page by hand, and the next message lists those hand edits. Re-read index.html and tokens.css right before you change them, and keep their words unless they ask you to change them. Never write the file from memory.

## Worked example

`examples/page-landing`: one index.html at Laptop and Phone, with light and dark colours, three tweaks and one stylesheet. Copy its structure, not its words or look.

For a poster (R13): viewport A4 794×1123, one headline, one date and place band, a print PDF as the way out.

## Common mistakes

- Wrong: a separate file per device (`index-phone.html`). Do: one file with breakpoints.
- Wrong: three equal feature cards and a centred hero by reflex. Do: choose the layout from the content.
- Wrong: an empty grey box where a photo goes. Do: a labelled placeholder, or a real asset in `assets/`.
- Wrong: a CDN link or a web font. Do: bundle it in `assets/`.
- Wrong: made-up stats and logos shown as real. Do: leave them out, or mark them as sample.
- Wrong: typing a hex value in the page. Do: use a token from tokens.css.
- Wrong: a long page that should be several screens. Do: a canvas.

## See it

The check pictures each size from the top of the page, up to four screens tall. To see further down, or the page at another width or in dark colours, use look: `dc look <slug> page --from 3200`, `dc look <slug> page --width 1600`, `dc look <slug> page --scheme dark`. One small control up close: `--element ".pay-btn"`. Motion: `--frames 0,300,600`. `reference/see.md` has the rest.

## Before you say done

- [ ] design.json first, viewports settled and listed.
- [ ] Only tokens used; no off-scale values.
- [ ] One responsive file; it holds at 320 and at Full width.
- [ ] Real copy; nothing fake shown as real.
- [ ] The check shows no errors.
- [ ] Contrast, focus ring, labels and alt text done.
- [ ] You looked at the pictures, and your reply says in one line what you made and how it is laid out.
