# Design best practices

Part of Design Chamber's design rules (rules/DESIGN-RULES.md §4).

## 4. Design best practices

**Hierarchy**: Build it by position, then size, weight, colour. One primary action per view. A squint test must still show what matters most.

**Type**: Modular scale (×1.2 or ×1.25), 6 to 8 sizes, all from `tokens.css`. Body 16px minimum on web, line-height ≈1.5; tighten display (≈1.05 to 1.2). Measure 45 to 75ch. 2 to 3 weights per family. Tabular numerals (`font-variant-numeric: tabular-nums`) for data, prices, timers. `text-wrap: balance` on headings, `pretty` on paragraphs. Need a face? `fonts/` beside the skill (`../fonts/` from `reference/`) has eight open-licensed families with regular and bold, latin and latin-ext; copy a family with its `OFL.txt` into `assets/fonts/`, load it with `@font-face`, and see `fonts/README.md` for uses and CSS.

**Spacing**: 4/8px scale tokens (`--space-1…`), 8 as the base rhythm; 4 only inside dense controls. Align everything to the grid. More space between groups than within them.

**Colour & contrast (WCAG AA)**: 4.5:1 body text, 3:1 large text (≥24px, or ≥19px bold) and UI edges/icons. 70 to 90% neutral; one accent on ~5 to 10% of a screen; semantic colours (success/warn/danger/info) only for meaning. Never encode meaning in colour alone. Define light AND dark via custom properties when the project or preset supports both; use `color-scheme`.

**Layout & grid**: Column grid per breakpoint (4 phone / 8 tablet / 12 desktop), fixed gutters. Content max-width ≈1200px; text max ≈68ch; backgrounds may bleed, text lines never. Prefer CSS Grid/flex with `gap`; avoid fixed pixel heights on content.

**Responsive**: Name breakpoints once (from the project, else sm 640 · md 768 · lg 1024 · xl 1280) and reuse them. Reflow, don't shrink: change columns, stacking and navigation per breakpoint. Design phone-first when phones are a target. Touch targets ≥44px. No horizontal scroll on normal content. Clamp fluid type (`clamp()`). A canvas artboard is a viewport: content taller than it scrolls inside; never grow the screen to fit.

**States**: Every data surface shows Loading (skeleton), Empty (what belongs here + next action), Error (what failed + retry), Populated, Edge (1 item, 500 items, very long string, missing field). Every control shows rest, hover, `:focus-visible`, active, disabled. Forms show untouched, invalid (on blur), submitting, success. Cover these on separate screens/artboards or in clearly labelled state variants.

**Accessibility**: Semantic elements first (`header nav main section article footer button a label`); ARIA only to fill gaps. One `<h1>`, headings in order. Every input has a `<label>`; placeholders are not labels. Icon-only buttons carry `aria-label`. Images have `alt` (empty for decorative). Visible `:focus-visible` ring on everything interactive. Full keyboard path. `prefers-reduced-motion` honoured. Set `lang`.

**Motion**: The user's words win, then the project's own times and curves. In an app motion shows what happened: 120 to 320ms, ease-out, quicker on the way out, no bounce on controls. A website may also move to feel good, and a post to be noticed. A surface fixed to an edge slides in and out by it; one opened from a spot grows from it and shrinks back. Nothing snaps open, shut or away. Animate `transform` and `opacity` (a grid track for size changes). One big entrance beats scattered effects. Always write the `prefers-reduced-motion` version. When something moves, read `reference/motion.md`.

**Real content**: Write copy that says what happens: verbs on buttons, plain nouns on headings. Stress the layout with real extremes (a long name, a missing value, a big number). Never leave a placeholder that looks real.

**Labels and numbers**: No numbered sections, eyebrow labels, dividers or stat cards unless a real order, grouping or figure sits behind them. Open with what is most particular to the subject, not a big number with stat cards.

**Character**: Commit to a direction (tone, one memorable move) and execute it with precision. Restraint and maximalism both work; timid blends do not. Vary light/dark, fonts and layout between designs unless a system says otherwise.
