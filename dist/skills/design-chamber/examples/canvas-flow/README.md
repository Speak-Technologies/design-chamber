# canvas-flow: a small app as a canvas with a flow and directions (example for agents)

A canvas: `kind: "canvas"`, six files in `screens/`, each one responsive file shown at Laptop 1280x800 and Phone 390x844.

## Copy from it (structure)
- `design.json`:
  - the three-step `flow` ("Order a box") listed next to each other, in step order, with no step numbers in the titles (the wall adds them);
  - one screen with two directions: `home` stays unmarked, `home-a` and `home-b` carry `direction: { of: "home", letter, name }`; the user keeps one on the wall;
  - `screens[].file` is exactly `screens/<id>.html`; `viewports`, `designSystem` and three `tweaks` (number, number with unit, choice) tied to `tokens.css`.
  - The extension adds `created`, `brief` and the other keys it owns; when a design.json already exists, leave those as they are.
- `tokens.css`: the first `:root` block holds the tweak knobs and every token; one dark block swaps colours only.
- `assets/app.css`: the shared components, linked after `tokens.css`; each screen's own layout in `assets/<id>.css` (also the way to keep a direction's look apart).
- `screens/*.html`: the same head on every screen (charset, viewport, title, `tokens.css`, `app.css`, screen css), `data-screen` on the body, plain `<a href="delivery.html">` links between sibling screens so Play mode clicks through, one primary button per screen.
- The responsive pattern: one file per screen, one named breakpoint (40rem), a bottom tab bar and an end-of-form action bar on the phone, tables that become labelled rows.
- `DESIGN.md`: look, palette, type with reasons, spacing, layout, components, states shown, `Status:` line.

## Do not copy
- The words, the product, the prices, the green or the look. Pick your own direction from the brief.
- The three-step shape as a template: use a flow only when the screens really are one click-through journey.

## Check
`dc check canvas-flow` reports no findings. Keep it that way when you adapt the structure.
