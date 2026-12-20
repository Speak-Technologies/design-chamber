# Fieldbox app canvas: DESIGN.md

Status: confirmed, source: this sample's own choices (there is no project to follow).

## Look
A plain, quick app for a weekly vegetable box. Cool blue-grey neutrals, one deep leaf green for the single action on each screen, mono for dates and quantities. Rows and rules instead of cards, so the screen reads like a list you can run down with a thumb. Dark mode keeps the hue and lightens the green; it is a separate set of values, not an inversion.

## Palette
- Neutrals: `--bg`, `--surface`, `--sunken`, `--line`, `--text`, `--text-muted`, all from one cool hue (`--neutral-h`).
- Accent: `--accent` (buttons, the selected row, the current step), `--accent-ink` (text on it), `--accent-soft` (selected row fill). The hue is the `--accent-h` tweak.
- Meaning: `--warn` for a skipped week or a full day, always with words and a shape.
- Contrast (measured, default hue): body text above 15:1; muted text, button text and the warn colour above 5.5:1 in light; everything above 5.8:1 in dark.

## Type
- Headings: Bahnschrift, DIN Alternate, Franklin Gothic Medium, then Noto Sans. A slightly industrial grotesque, close to a farm label or a crate stencil.
- Text: Segoe UI, SF Pro Text, Helvetica Neue, Noto Sans. Plain and quiet; the UI does the talking.
- Mono: dates, prices, quantities and tiny labels, with tabular numerals so columns line up.
- Scale: ratio 1.2 from 1rem (`--step--1` to `--step-4`, the last fluid). Line-height 1.5, headings 1.15.

## Spacing and shape
4px base on an 8px rhythm (`--space-1` to `--space-8`), radius `--radius-s` and `--radius-m` (tweakable), one hairline `--line-w`, minimum tap height `--tap` (2.75rem), `--row-pad` is the tweakable height of a choice row.

## Layout
- Order flow (3 screens): a flow bar (back, three steps, "Step N of 3"), the question on the left, what you are getting on the right, one primary action at the end of the form. On a phone the right column drops under the form and the action bar sticks to the bottom, within thumb reach.
- Home (3 versions, one screen on the wall plus two directions): `home` shows progress, the next weeks and the box contents; `home-a` "Calm" keeps one sentence and one action; `home-b` "Dense" puts six weeks in one table. Their layouts live in `assets/home.css`, `assets/home-a.css`, `assets/home-b.css`; the shared parts are in `assets/app.css`.
- Phone: the three places become a bottom tab bar; tables become labelled rows.

## Components (all in `assets/app.css`)
App bar and tabs, flow bar and steps, choice rows (a real radio, name, detail, price, a disabled state with its reason), field, summary lines, contents list, status marks (`.mark--done`, `--now`, `--later`, `--skipped`), buttons (primary, quiet, text).

## States shown
Selected and unselected rows, a disabled option with its reason in words, done / current / later steps, planned / skipped / on the way / delivered statuses. Loading, error and empty states for a real product are not drawn here; draw them as extra screens in a row (`"row": "Home states"`).

## Source of truth
`tokens.css` holds every value; the stylesheets and screens use only `var()`.
