# Data page (the window)

The window that shows one data page: its headline numbers, charts, tables and text, laid out the way the agent asked,
with the numbers it can trace. It opens from the library like any other item, on the full-screen page, in the rail
and on a phone. What a data page is and the rules it keeps are in [Data pages](../features/data-pages.md). Specs:
`documentation/specs/phase-4-data.md` ("The page", "Where it shows", "States", "Number tracing") and
`documentation/specs/phase-4-data-technical.md` (AD-D2, AD-D14, AD-D16, §8).

**Built, not shipped yet.** The view (`src/ui/data/`) is finished against the visual harness, but the data type is
still hidden (`shipped: false`) and the view is not in the type registry; the main agent adds both in the last commit
of the data slice. The service's data routes are being built at the same time, so the harness answers them from a fake
(`test/ui/visual/fake-data.ts`). See "Wired and fake" below.

## What the user sees

- **The bar.** Back to the list, the page's title, and Continue in chat. Beside them: **As of** (the time of the
  oldest numbers on the page) and **Stale** when some numbers could not be read again and older ones are on show. On
  the rail and the phone the bar is compact: back and chat are icons, and As of and Stale sit under the title.
- **The filters as they are set**, as chips under the bar ("Region: All regions"), so a screenshot says what it
  shows. Changing them comes later.
- **The parts.** Four columns on the full-screen page, two from 700 px, one on the rail and the phone, with headline
  numbers paired on a phone when two fit. Every box comes from the shared layout plan (`planDataView`), the same
  one the check and the pictures use; the window never works out a size of its own. Each card has its title, its own
  As of when its numbers are from another time than the page's (hidden on a narrow card), Stale, "Not all shown"
  when the engine left something out before drawing (the reason on hover and for a screen reader), and a ⋯ menu.
- **Text parts** are the agent's own words, with any number in them shown as a number you can trace and any link
  opened in the browser after a confirm.

## Numbers you can trace

Every drawn number is a button: a headline number, a bar, a point, a slice, a table cell, a number inside text.

- **Pointer:** hovering shows a tooltip with what it is and its value; it follows the pointer and flips when it would
  leave the window. There is no tooltip on a touch screen.
- **Keyboard:** each part is one Tab stop; the arrow keys move between its numbers (Home and End go to the first and
  the last). Enter, Space or a click opens **Where this number comes from**.
- **Where this number comes from** hangs from the number on the full-screen page and is a card at the bottom of the
  rail and the phone. It shows the number as shown and, when it differs, exactly; the dataset and the columns used;
  how many rows were used of how many, and the filters, in one sentence; the formula with a plain explanation; the
  source (its first lines, Show all for the rest) and its age; and **Show rows**. Escape closes it and puts focus back
  on the number.
- **Show rows** opens the rows behind a number (the first 500, and it says so) or behind a whole part (all of them) in
  a sheet beside the page, full height on the rail and the phone. The header row stays at the top; only the rows in
  view are in the page, so 50,000 rows scroll as smoothly as 50.

## The ⋯ menu

Only what the part can do: **Where this number comes from** on a drawn headline number, **Show rows** on a part that
has rows (a chart, a donut, a table, or a part that has too many rows to draw). A part with nothing to offer has no
⋯ button. Copy as picture comes with the pictures work.

## States

| State | What the user sees | The one action |
|---|---|---|
| Loading | Each part's own skeleton in its final box: a grey bar for a number (never 0), bars, a ring, table lines. Nothing moves when the numbers arrive. | none |
| Drawn | The chart, number or table, faded in once (no fade with reduced motion). | none |
| No data yet | "No data yet." | Ask the agent |
| No rows | "No rows match these filters." | Reset filters |
| Too many rows to draw | The plan's sentence. | Show rows |
| Could not be worked out | What went wrong, in a plain sentence. On a short card, one line of it (the rest on hover and for a screen reader). | Try again (just that part) |
| Gone | "This part isn't there any more." | none |
| From a newer build | "This part needs a newer Design Chamber." | none |

The whole page has its own states: loading (the parts' skeletons once the page is read), **could not open** (what
happened, Try again and Back to the list), **no sources yet** and **no parts yet** (the plan's sentence and Ask the
agent), and **gone** when its folder is removed (Back to the list). When a later read of the numbers fails, the old
ones stay on show and a toast says so.

## Live

When the agent writes the page or its rows change, the window reads it again and asks for the numbers again; the old
numbers stay until the new ones arrive. A service restart or a new designs folder does the same.

## Speed

The parts in view (and a quarter of a screen past them) draw first; the rest draw one at a time when the browser is
idle, or sooner when they come near. Each keeps its skeleton in its final box until then, and a screen reader's table
for each chart follows in the same idle time. Measured in the harness at CPU x4: the 12-part sample opens with about
120 to 140 ms of main-thread work before the parts in view are drawn, no task over about 40 ms; all 12 are drawn
after about 200 ms in total. The 50,000-row table scrolls at a 16.7 ms p95 frame interval.

## Accessibility

- The part's card is a labelled group with the plan's label; each drawing is a picture with its summary, and each
  chart and donut also has a table a screen reader reads (up to 50 rows, then a count).
- A polite live region says what changed: "Loading 12 parts.", "12 parts ready.", or which parts couldn't be drawn.
- Every number is a button with its words ("EU, Web: €412,000.00. Revenue by region and channel"); with a finger each
  is at least 44 px, and so is the ⋯ button's target.
- Colour is never the only sign: Stale and Not all shown are words, and the compare line has an arrow.
- Chart colours come from the host's theme (`--dc-series-<n>`, set on the view from the chart palette) and follow a
  theme switch at once without drawing again.

## Data read and written

Reads only. `GET /data/:slug` (the page), `POST /data/:slug/query` (the parts' numbers, all of them or one part on
Try again), `POST /data/:slug/trace` (where a number comes from) and `POST /data/:slug/rows` (Show rows, a page of
100 at a time). It writes nothing. Continue in chat uses the same flow as a design.

## Wired and fake

| Piece | Now |
|---|---|
| The view, its states, the trace card, the rows sheet, the palette, the keyboard | Built (`src/ui/data/`, `src/ui/model/data-*.ts`, `src/ui/styles/data-view.css`) |
| Layout (`planDataView`), the drawing (`layoutPart`), the palette (`chartPalette`) | Shared code, wired |
| The four data routes | Typed in `src/shared/api.ts`; answered by the harness fake until the service's data routes land |
| The type in the library and the registry | Hidden until the main agent ships it; the harness turns it on with `?ship=data` |

## Checked by

`test/ui/data/data-models.test.ts` (the pure rules: result reading, states, menu, trace text, the rows window, mark
hit boxes and tooltips) and the visual scenario `test/ui/visual/scenarios/data-view.mjs` (every state at page 1400,
rail 320 and 480 and phone 390, light and dark; the keyboard and trace flow; tooltips; 50,000 rows; a theme switch
while open; reduced motion; the agent's write and a removed folder; the open's speed).
