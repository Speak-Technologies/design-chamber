# Data pages: the window side

Data pages are being built in Phase 4 and are **not shipped yet**: the type is switched off, so a data folder shows
as a card from a newer Design Chamber. This page describes the window that is built behind that switch: what it does
with the page's numbers and the rules it keeps. The screen itself, state by state, is in
[pages/data-page.md](../pages/data-page.md). The engine, the readers and the routes are other parts of the same slice
(`documentation/specs/phase-4-build-plan.md`, PR 4) and get their own notes as they land.

## What it does

- **Shows a data page** the agent wrote: headline numbers, line, area, bar, scatter and combo charts, donuts, tables
  and text, at the boxes the shared layout plan gives them, on the full-screen page, the rail and the phone.
- **Lets the user check a number**: every drawn number opens "Where this number comes from" (the dataset, the rows
  and filters, the formula, the source) and the rows behind it.
- **Stays honest about what it shows**: the time the numbers are from, Stale when older numbers are on show, Not all
  shown when the engine left something out, and a plain sentence with one way forward for every state that is not a
  drawing.
- **Keeps up with the agent**: a write to the page, a change to its rows or a service restart reads it again.

## Rules it keeps

- **One layout.** The window draws `planDataView`'s plan and nothing else: no size, column or order of its own. A new
  width is a new plan. The check, the pictures and the window therefore agree about what fits.
- **One drawing.** Each part's numbers go through the shared scene (`layoutPart`), drawn here as SVG with a button on
  every number. The scene's own picture backend (`sceneToSvg`) is the same scene as a string, for pictures and the
  check.
- **The service's answers are untrusted.** Every field of a part's result is checked before it is drawn
  (`src/ui/model/data-result-model.ts`): a value that is not a finite number shows as missing ("n/a"), never as 0; a
  result of another kind than its part says it can't be drawn; a link in text opens only for http, https and mailto,
  and only after a confirm; text is drawn as words, never as markup.
- **Numbers keep their trace.** A number's trace reference is kept beside its button in memory, never written into the
  page, and sent as it is when the user asks where it comes from.
- **Nothing moves on load.** A part's skeleton fills its final box; a part out of view keeps its skeleton until it is
  drawn. The one exception is a table, whose box grows with its rows once they arrive (the plan sizes a table by the
  rows it has).
- **Host look only.** Colours, type and spacing come from the host theme and the spacing scale; chart colours come from
  the chart palette, built from the host theme and switched live with it.
- **Reduced motion** turns off the fade-in and the skeleton's pulse.

## The result shapes the window reads

Settled by the engine (`src/shared/data/result.ts`); listed here because the window reads exactly these and nothing
else:

| Part | `data` |
|---|---|
| Headline number | `kind: 'number'`, `value`, `format`, optional `compare`, `target`, `sparkline` |
| Line, area, bar, scatter, combo | `kind: 'chart'`, `chart`, `x`, `series`, `y`, optional `y2`, `stacked`, `horizontal`, and `notes` (plain sentences for what was left out) |
| Donut | `kind: 'donut'`, `slices`, optional `other`, `format` |
| Table | `kind: 'table'`, `columns`, `rows` (`id` and `cells`), `total`, `dataset`, `editable` |
| Text | `kind: 'text'`, `style`, `nodes` (words, links, breaks and values with their trace) |

The part's title and summary always come from the plan, not from the result. A chart's kind comes from the part, so
showing the same rows another way never needs new numbers.

## Edge cases

- **The page can't be read**: it says so with Try again and Back to the list. Once it has been read, a later failure
  keeps what is on show.
- **The numbers can't be worked out**: on the first try, every part says so with Try again; later, the old numbers stay
  and a toast says they are from before. Try again on one part asks for that part only.
- **The page's folder goes** while it is open: the window says the page isn't there any more and offers the way back.
- **A part kind from a newer build**: its card says it needs a newer Design Chamber; the rest of the page draws.
- **More parts than the plan shows**: a line under the grid says how many are not shown and why.
- **50,000 rows**: Show rows asks for 100 at a time as they come into view and keeps only the rows in view in the page.
- **A number with no value**: drawn and read out as "n/a"; in text, its reason is on hover.

## Where it lives

`src/ui/data/` (the view, a part's card, its menu, the trace card, the rows table, the SVG drawing, the idle helper,
the type's registry entry), `src/ui/model/data-*.ts` (the pure rules, tested in `test/ui/data/data-models.test.ts`),
`src/ui/styles/data-view.css`, and in the harness `test/ui/visual/fake-data.ts` with the scenario
`test/ui/visual/scenarios/data-view.mjs`.
