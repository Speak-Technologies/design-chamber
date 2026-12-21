# deck: a five-slide deck as a canvas (example for agents)

A deck is a canvas, not a new kind: `kind: "canvas"`, one viewport `{ "id": "slide", "label": "Slide", "width": 1920, "height": 1080 }`, and one screen per slide in order. Present mode and Slides (PowerPoint) export use that size with no letterboxing.

## Copy from it (structure)
- `design.json`: the single Slide viewport, five screens each listed with `"viewports": ["slide"]`, three `tweaks` (accent hue, slide margin in `px`, heading weight as a choice). The extension adds `created`, `brief` and the other keys it owns; when a design.json already exists, leave those as they are.
- `tokens.css`: the shared look of the whole deck (colour, type scale for a shared screen, spacing, radius) with the tweak knobs in the first `:root` block.
- `assets/deck.css`: only the slide frame: a full-size grid (`height: 100vh`, `overflow: hidden`), a kicker on top, the slide number and deck name in the footer.
- `screens/*.html`: one slide per file, each exactly one slide tall with no scroll, the same head and frame on every slide, one idea per slide, an `h1` as the slide title, `data-screen` on the body, no step numbers in the `design.json` titles.
- Text big enough to read on a shared screen (nothing under 24px, body 36px and up).
- `DESIGN.md`: look, slide size and rules, palette, type with reasons, the slide list, `Status:` line.

## Do not copy
- The words, the topic, the bars, the yellow on teal. Pick a look from the brief.
- The five-slide arc as a template: the slide count and order come from what the user needs to say.

## Check
`dc check deck` reports no findings. It also reports `page-height` as 1080 on every slide: keep every slide at exactly that.
