# page-landing: one-page product landing (example for agents)

A page: `kind: "page"`, one `index.html` at the design's root, shown full screen. Laptop 1280x800 and Phone 390x844, one responsive file.

## Copy from it (structure)
- `design.json`: the keys an agent writes for a page (`title`, `updated`, `viewports`, `designSystem`, `tweaks`). The extension adds `created`, `brief`, `sessionId` and the rest; when a design.json already exists, leave those as they are.
- `tokens.css`: the first `:root` block holds the tweak knobs (plain values) and every token a screen uses; one `@media (prefers-color-scheme: dark)` block swaps only colours. Three tweaks: a number with no unit, a number with `px`, a choice of named values.
- `index.html`: link `tokens.css` first, then one `<style>` block that uses only `var()`; semantic landmarks, one `h1`, stable `id`s on sections, `data-screen` on the main data blocks, inline SVG for the drawing, `assets/mark.svg` as the favicon and logo, one small script for the form with its own labelled error and sent states.
- The responsive pattern: one file, named breakpoints (64rem and 40rem), a table that becomes labelled rows on a phone.
- `DESIGN.md`: look, palette, type with the reason for each choice, spacing, components, `Status:` line.

## Do not copy
- The words, the studio, the prices, the drawing or the clay and glaze look. Pick your own direction from the brief.
- The layout as a template. Choose the layout from your own content.

## Check
`dc check page-landing` reports no findings. Keep it that way when you adapt the structure.
