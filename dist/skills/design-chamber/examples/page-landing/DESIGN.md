# Slipware landing page: DESIGN.md

Status: confirmed, source: this sample's own choices (there is no project to follow).

## Look
Warm and editorial, like a studio's printed class timetable. One terracotta accent on a cream page, a second colour (a glaze green) used only in the drawing and the "Cooling" state. Rules and white space group things; there are no cards. Dark mode keeps the same hue on a deep brown, with a lighter accent, not an inverted copy.

## Palette
Every colour comes from one hue, `--accent-h`, so the tweak knob moves the whole page.
- Neutrals: `--bg`, `--surface`, `--sunken`, `--line`, `--text`, `--text-muted`, all tinted toward the accent hue.
- Accent: `--accent` for buttons, links on hover and the "Firing" state; `--accent-ink` is the text on it; `--accent-soft` is a pale fill for the drawing.
- Meaning: `--glaze` (cooling), `--ok` (ready), `--danger` (form errors). A state is always shown with a word and a shape as well.
- Contrast (measured, at the default hue): body text above 15:1 on `--bg`, muted text above 6:1, the accent button text above 6.5:1, every state colour above 5.5:1, in both schemes. Re-check after moving the hue knob far from 18.

## Type
- Display: Iowan Old Style, then Palatino, Charter, Georgia. A bookish serif that makes a craft product feel made by people. Every OS has one of these.
- Body: Avenir Next, Segoe UI, Helvetica Neue, Noto Sans. A humanist sans that stays friendly at 16px.
- Mono: only for times, temperatures and small labels, where aligned digits matter.
- Scale: ratio 1.25 from 1rem (`--step--1` to `--step-5`, the top two fluid with `clamp()`). Body line-height 1.55, headings 1.1, text measure 62ch.

## Spacing and shape
- Space: a 4px base on an 8px rhythm, `--space-1` to `--space-9`.
- Radius: `--radius-s` (tags, focus ring), `--radius-m` (buttons, inputs, tweakable), `--radius-l` (the drawing).
- One shadow, `--shadow-1`, kept in the tokens for floating things; the page itself uses none.

## Layout
Left-aligned. A narrow label column and a wide content column repeat down the page, so the eye reads sections by their headings at the left. The hero is text left, drawing right, bottom-aligned. At 640px and below everything stacks, the kiln table turns into labelled rows and the nav becomes a second row under the logo.

## Components
- Button: one primary (`.btn`) and one quiet (`.btn--quiet`), same height, radius and padding.
- Tag: a small outlined label for "sample".
- Table: the kiln queue and the plans, with real `th` headers; on a phone each row is a small group.
- Form field: label above, hint below, error below the hint, `aria-invalid` on the input.

## Source of truth
`tokens.css` holds every value. The page only uses `var()`. Change a value there, never in `index.html`.
