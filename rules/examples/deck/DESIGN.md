# Calmer design reviews (deck): DESIGN.md

Status: confirmed, source: this sample's own choices (there is no project to follow).

## Look
A deck for a small team, read on a shared screen. Deep ink-teal background, near-white text, one butter-yellow accent used for the thing to look at on each slide (a kicker, a number, the one bar that matters). One idea per slide, big type, no decoration that is not data. It is dark on purpose, so this deck has no light variant.

## Slide size and rules
- One viewport, `{ "id": "slide", "label": "Slide", "width": 1920, "height": 1080 }`, and one screen per slide, in order. Each screen is exactly one slide tall: the frame is `100vh`, content never scrolls.
- Text sizes are for the back of a room: nothing under 1.5rem (24px, the footer), body 2.25rem and up, headings 4rem to 9.5rem.
- The shared look lives in `tokens.css`; `assets/deck.css` holds only the slide frame (kicker, footer, grid rows).

## Palette
- Neutrals: `--bg`, `--panel`, `--line`, `--text`, `--text-muted`, from one teal-grey hue (`--neutral-h`).
- Accent: `--accent` (hue is the `--accent-h` tweak), `--accent-ink` for text on it. `--skip` is a coral used only for "hold until round four", which also says so in words.
- Contrast (measured): text 15.7:1, muted text 9.1:1, accent on the background 11.5:1, ink on accent 11.7:1, coral 7.8:1.

## Type
One humanist sans family (Gill Sans, Gill Sans MT, Trebuchet MS, then Noto Sans) for headings and text, so a deck on any machine stays consistent; a mono for kickers, numbers and tags. Weights: the heading weight is a tweak (500, 700, 800). Scale: `--text-s` 1.5rem, `--text-m` 2.25rem, `--text-l` 3rem, then headings `--head-s` 4rem to `--head-xl` 9.5rem (ratio about 1.333). Headings use `text-wrap: balance`.

## Spacing and shape
`--space-1` (8px) to `--space-7` (96px) on an 8px rhythm; the slide margin is the `--slide-pad` tweak; one radius `--radius-m`, one line weight `--line-w`.

## Slides
1. `title`: the title at the largest size, one line under it, four rising bars (a drawing of "four rounds", with the numbers inside).
2. `problem`: one statement, and four sample notes staggered to show they arrive mixed.
3. `rounds`: the method as four columns, round one marked with the accent line.
4. `say`: two lists side by side, "Say" and "Hold until round four".
5. `next`: the call to start, three numbered steps, one question.

## Source of truth
`tokens.css`. Slides use only `var()`.
