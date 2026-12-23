# Data pages: the window side

Data pages ship from Phase 4 PR 4 (`documentation/specs/phase-4-build-plan.md`): the library lists and makes them
(New data page from a file, or `/data <brief>` in a chat, one step), and `dc check`, `dc look` and `dc read` cover them.
Sources are files the user adds, rows the agent saves, and calculated tables; web addresses and queries run through
the agent (live data) are Phase 5: built and switched on
([data-sources-and-refresh.md](data-sources-and-refresh.md)). Filters, saved-row editing, hand edits, comments and XLSX
import (Phase 5, owner, 2026-12-21) are built. The exports (PNG, PDF, a single
file, CSV, ZIP) and the Export menu that starts them are built ("Ways out" below). Story, Present and Read aloud are
built: see [data-story-and-read-aloud.md](data-story-and-read-aloud.md). Duplicate
is in the page's ⋯ menu. A build from before that release shows a data folder as a card from a newer Design Chamber,
and every route there refuses it without reading or writing anything. This page covers the window, described first (what it does with the page's numbers and the rules it keeps), then adding data,
the engine ("How the numbers are worked out") and the service's routes ("The service side"). The screen itself,
state by state, is in [pages/data-page.md](../pages/data-page.md).

## What it does

- **Shows a data page** the agent wrote: headline numbers, line, area, bar, scatter and combo charts, donuts, tables
  and text, at the boxes the shared layout plan gives them, on the full-screen page, the rail and the phone.
- **Lets the user check a number**: every drawn number opens "Where this number comes from" (first which bar or slice
  it is, or the groups in Other, then the dataset, the rows and filters, the formula, the source) and the rows behind
  it.
- **Says what the last check found**: the Checks badge in the bar, the same one a design's viewer has, from the
  service's checks routes for the data page (`dc check` writes them). The findings are worked out again after rows
  arrive from any source, and a rendering checked before new rows counts as out of date. While a refresh runs, Checks
  offers no Ask the agent to fix.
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
- **A re-read keeps the keyboard.** A part whose answer is the same is not drawn again. One drawn again gives the
  focus and the Tab stop back to the same mark, found by its ref; an open trace moves to its mark's new button, or
  closes and says so when the mark is gone. Moved, it reads its working again (an answer to an older request is
  dropped) and says "The number changed. The working is updated." when it did; one that can't be read again closes.
  Nothing is ever placed against a button that is no longer there.
- **Nothing moves on load.** A part's skeleton fills its final box; a part out of view keeps its skeleton until it is
  drawn. The one exception is a table, whose box grows with its rows once they arrive (the plan sizes a table by the
  rows it has).
- **Host look only.** Colours, type and spacing come from the host theme and the spacing scale; chart colours come from
  the chart palette, built from the host theme and switched live with it.
- **Reduced motion** turns off the fade-in and the skeleton's pulse.

## Watching the agent build

Watching plays each of the agent's saves to the page back part by part. The full rules and wording are in
[Watching the agent build](watch.md).

- **Order.** Parts appear in layout order, the same plan the page is drawn from. A part that is new gets a dashed box
  at its exact place, with no title, and cannot be reached until its step. Then the card arrives: numbers fade, charts
  wipe in, table rows follow one another (first 10). A changed part shows its new look at once and the pointer visits
  it. A part whose numbers fail shows its error at its step.
- **Never held.** A part already on screen, one the user is in (focus, an open comment, a trace), or one holding the
  user's own change is never held. Typing in a part the agent changes is never held. Reaching for a held part shows
  it at once. The page is never scrolled for the user; only **Agent is over here** goes anywhere.
- **Always complete.** The plan stays complete and in place: export, Present, read aloud, the Story view, checks and
  `dc look` use the whole page. One query per save, as today. Story view holds nothing and the bar still shows;
  changing view shows everything.
- **Bar and pointer.** The page makes room for the bar, so the first numbers stay clear of it; scrolled down, what is
  on screen stays where it is. On a data page there is no place for the pointer while the agent writes, because the
  page is one file. The bar shows the strip's words.
- **Your edits.** While a turn runs, hand edits in `data.json` (title, text, summary, hidden, how a part is shown,
  page appearance, part order) are kept against the agent's saves, one value at a time and only over an earlier value
  the user saw. Where the agent wrote something newer, the agent's value stays and the user's is listed as lost, with
  the user's last save in Versions. Datasets, formulas and filters are never touched. The kept list and Use the
  agent's are in [watch.md](watch.md#your-edits-stay-while-the-turn-runs). A lost line on a data page says that the
  earlier versions are in Versions.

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
- **A number with no value**: drawn and read out as "n/a"; in text, its reason is on hover. A headline number whose
  compare is missing says why under it in small muted words, when the engine gave a reason and the card has room.
- **data.json can't be drawn** (not valid JSON yet, too big, too deep, a link, can't be read): the window shows the
  service's sentence with Ask the agent to fix it and Show in folder (computer only), over the last good page dimmed
  and inert when there was one. It never offers Add file… for it: adding a file wouldn't mend a broken data.json.
  The rules are pure (`pageProblemsOf` in `src/ui/model/data-view-model.ts`).
- **data.json read with warnings** (a newer schema, an id used twice, a layout row it couldn't place): a quiet notice
  under the bar, at most three sentences, a newer build's first and titled "Read only here", then "And N more.".
  "There's no data.json yet" is not repeated there: the empty screen already says it.
- **A new page the library's list doesn't hold yet**: it opens as the type it was made as; an open request for a slug
  nobody knows waits for the list (up to 4 seconds) before it falls back to a design, so a data page is never opened as
  a canvas (`typeOfSlugIn`, `src/ui/model/item-type-model.ts`).

## How charts fit a small card

- **Every bar keeps its category label**, inside its own slot, cut to it while each keeps 6 characters. Past that a
  plain bar chart turns into horizontal bars, one row of at least 18 px per category with its label on the left (cut
  with "…" to fit), and the card grows to hold up to 40 rows. Past 40 rows, every Nth label is kept and "Every 2nd
  label shown" sits under the chart. A combo chart keeps its upright bars (its line reads left to right), so when its
  names don't fit it keeps every Nth label with the same sentence, N being the smallest step at which each kept label,
  cut to the room of N bars, still keeps 6 characters (25 customers: every 8th at the 320 px rail, every 3rd on the
  page). A label that has to be cut is cut by the part that tells it apart: the words every name shares at the start
  or end go first, with "…" in their place ("Cust… 3…" for "Customer 3 with a longer name", "Zeta…" for "Zeta
  Inc."), and only then is it cut at the end. Every kept label stands for one name only (never "Cust… 2…" when
  "Customer 20" is there too); when that can't be done at a width, fewer labels are kept, and the sentence says so.
  The same cut (`fitLabelSet`, `src/shared/data/scene/text-width.ts`) serves combo and bar labels, bar rows and the
  chart and donut legends, in the window and in the check document. A bar's full name is always in its tooltip, its
  focus text and its screen-reader name. The window and the check document draw from the same decision
  (`chartShape`, `src/shared/data/scene/charts.ts`).
- **A day, week or longer period is not cut.** Where full dates don't fit under the bars, days and weeks that all fall
  in one year drop the year ("Sep 28"); dates that still don't fit turn the bars or thin the axis. Tooltips keep the
  full date. Bars by exact time can still be cut on a small card (KI-480).
- **Corners and exponents**: the first x label starts at the plot's edge, clear of the lowest y label, and a y label
  with a power of ten sits further from the plot so its superscript is clear of the grid line.
- **Areas** that overlap keep a light fill (lighter for several series than for one) with each top edge drawn over every
  fill in its series colour, so the shapes stay readable on a light background.
- **Legends** wrap to up to 4 lines, so a chart at the rail names its series instead of "+2 more".
- **Axis ends**: the first and last tick labels move inward instead of being cut to "…"; a middle label that would
  touch them is dropped. Ticks never repeat ("1K, 1K"): the axis takes more decimals (1.02K) or plain numbers (1,020),
  whichever is narrower.
- **Very large and very small numbers** (from 10¹⁵, under 10⁻⁶) are written as powers of ten (5.98×10¹⁸), never as
  "5.98E18".
- **Series colours** are at least 0.1 apart in OKLab; on a light background the Okabe-Ito yellow goes last and series
  still too close are darkened a step. The OpenChamber light theme uses the built-in colour set, as dark does, so its
  first series is no longer the theme's primary colour.
- **Donuts** show at most 8 slices: past 8, the 7 largest and one muted "Other (5 groups)" whose name lists its
  members; no colour repeats. The legend names every entry (up to 9), Other always last, and only the name is ever
  cut: the share stays whole ("Channel 2… 15.2%"): beside the ring where there
  is room, else in columns under it, and the card grows for it (to 328 px at the rail) while the ring stays at least
  120 px across (`donutShape`, shared by the plan and the drawing). Only a fixed-size picture too small for them all
  says "+N more", and Other stays named there too. The centre total shrinks to fit, then goes compact ("€570K"), never "…"; the full figure is in its
  name and tooltip.
- **Number cards** shrink a long figure, then write it compact ("₹284.5M"), never cut with "…"; the whole figure is in
  the card's name. A compare that can't be worked out says why ("last month was 0", "no value last month").
- **Tables** spread spare width over their columns (text columns get twice the share) and end at the card's edge. A
  table card is as tall as its rows (up to 12, at least 3), not a fixed height.

## Where it lives

`src/ui/data/` (the view, a part's card, its menu, the trace card, the rows table, the SVG drawing, the idle helper,
the type's registry entry), `src/ui/model/data-*.ts` (the pure rules, tested in `test/ui/data/data-models.test.ts`),
`src/ui/styles/data-view.css`, and in the harness `test/ui/visual/fake-data.ts` with the scenario
`test/ui/visual/scenarios/data-view.mjs`.

## How the numbers are worked out

The numbers come from Design Chamber's own service (`src/service/data/engine.ts`, which runs the pure query layer in
`src/shared/data/query/` and the formula language in `src/shared/data/formula/`). The guest only gets results.

- **Formulas are read, never run.** A formula's text is turned into a tree by a hand-written parser and worked out by
  walking that tree over the dataset's columns. There is no `eval`, no `Function` and no pattern made from text, and
  the functions come from a fixed list. A name like `constructor` or `process` is only ever looked up as a column,
  dataset or formula name, so it gets a plain error such as "There's no column called "process" (character 1)."
- **Limits.** A formula holds at most 500 characters, 200 parts and 32 levels of brackets; each is checked before the
  next piece is built. A formula that uses itself says "This formula depends on itself: a → b → a".
- **n/a, not 0.** Dividing by zero, an empty group, a missing value and two currencies in one sum give "n/a" with a
  reason the trace shows. Missing values are left out of sums, averages, counts and comparisons; `is blank` finds them,
  and `not` turns a failed test round, so `not region = "EU"` keeps the rows with no region while `region != "EU"`
  does not.
- **Each part on its own.** A part that can't be worked out says why on its own card ("This number can't be worked
  out: ...", "No rows match these filters.", "Couldn't load Orders: ..."); the rest of the page still draws.
- **Caps.** A chart draws at most 12 series (the biggest, with a note) and 5,000 points; a donut 12 slices and Other (drawn as 8, above);
  a table 100 rows a page. A whole answer stays under 2 MB: the biggest parts say they hold too much first.
- **Time.** Reading files is done a piece at a time with a pause between pieces, and working out a page pauses every
  12 ms, so the service never stops answering, even for a million rows. Working out a page may take 2 seconds after
  its files are read; past that, the parts not yet done say "This page has too much to work out. Ask the agent to
  group the data first."
- **Remembered.** Files read are kept in memory by their content (up to 256 MB), and each part's result by its
  definition, the formulas, the filters and the content of the rows, so asking again costs nothing until one of those
  changes.
- **Tracing.** Where a number comes from is worked out again with a record of the rows it read: the rows used out of
  the rows after filters, the first 500 of those rows, the columns, the filters and the formula as written. A running
  total traces every group up to its point, and a share every group. A donut's Other slice names the groups it stands
  for, so its trace adds up exactly those, says "Other: 5 groups: North, East, South, West and Central" (the first 8
  named, then "and N more"), and Show rows lists all their rows; if one of those groups has gone from the page, the
  trace says the number isn't on the page any more. Show rows on a number counts every row behind it
  (`total`) and pages through the first 500, so a bar worth 857 rows says "Showing the first 500 of 857 rows."; asking
  past row 500 is refused with "A number shows its first 500 rows."
- **Exact sums.** Sums and averages add with a compensated sum, so 100,000 amounts in cents come out at the true total,
  and the value beside "Exactly" in a trace has at most 15 significant digits: 0.1 + 0.2 reads 0.3, never
  0.30000000000000004. A whole number up to 9,007,199,254,740,991 is shown with all its digits.
- **Formulas that use each other.** A formula may use another by name, and a formula used many times is worked out
  once. Written out in full, one measure may hold 2,000 parts; past that it says "These formulas use each other too
  many times: written out, this one holds more than 2,000 parts", before anything is worked out.
- **Dates and times with no time zone.** A date and time written without an offset (`2026-03-01 23:30:00`) is a wall
  time: it falls on the day it says and is written as it is, on every computer. One written with an offset or a `Z`
  is an instant, and falls on the day it is in the computer's time zone.
- **Long IDs stay text.** A value of digits alone past 9,007,199,254,740,991 (an order or account number) is never
  read as a number, which would round it: like a code with a leading zero, it keeps the column as text, exactly as
  the file wrote it. Numbers with a fraction, grouping or an exponent are read as before. A JSON number that long is
  still rounded (known issue KI-123).
- **Dates that could go either way.** When no slash date in a file has a day over 12 (`01/02/2024` everywhere), the
  order follows the locale the window last reported: day first for en-GB, de-DE or fr-FR, month first for en-US (and
  for ja, zh, ko and sv, which write the year first but the month before the day). One date over 12 decides for the
  whole file, and a source's own `read.dateOrder` in data.json wins over both. A locale with no date data (`xx-YY`)
  keeps month first. The import preview uses the same rule (`localeDateOrderOf`) and sends the order it used when the
  file is added, so a source added from the window keeps it.
- **A bare number among percents.** When a column is read as a percent because its values say `%`, a value with no
  `%` (a `5` among `12%`) is a bad value: blank and counted, never 500%. A percent column the agent named, and a
  number in a JSON file, is taken as the fraction (0.05 is 5%).
- **How a file is read is part of what is remembered.** Changing the decimal mark, the date order or a column's type
  reads the file again.
- **Small numbers.** A value under 0.01 keeps two digits that mean something ("0.0042", "$0.0042") instead of "0",
  and zero is never written "-0".
- **Series with the same name.** Two series whose names read the same get a number ("EU", "EU (2)"), so each traces
  to its own rows.

## Adding data (WP-D1e E2)

What it does: a data page starts from a file, and an open page takes more files. The Data tile and New ▾ → Data open
**New data page**; a file dropped on an open page, or Add file… in its Sources panel or empty screen, opens the import
preview. The page's Sources panel lists, replaces and removes its sources. The screens are in
[Data page](../pages/data-page.md#adding-data-and-the-sources-panel).

### Rules it keeps

- **One file at a time.** A drop or pick of several asks for one. CSV, TSV, JSON and XLSX (`.txt` reads as CSV). Old,
  macro and binary workbooks (`.xls`, `.xlsm`, `.xlsb`) and other kinds are refused with a sentence that says to save
  the data as CSV. Files over 50 MB (JSON over 20 MB) and empty files are refused before anything is sent. Choosing
  another file while one is going up stops the first and sends the second once the first is freed.
- **The preview is a guide; the service decides.** The panel runs the shared readers on the file's head (header plus
  200 records, cut on a whole row, at most 256 KB; a JSON file is read whole). The service reads the whole file again
  when it is added and its answer is the one that counts.
- **What the preview settles is what is sent.** Add sends the read options the preview used (delimiter, header,
  encoding, decimal mark, date order) and every column's type, picked or read.
- **The upload is staged.** `POST /uploads` with `purpose: 'data-file'`, then 44,997-byte chunks read off the disk one
  at a time (a 50 MB file is never held whole). Stop takes effect at the next chunk and deletes the staged upload; a
  failure deletes it too. Nothing is added until the source route takes the upload.
- **Start never makes two pages.** New data page sends the file first, then makes the page, then adds the file, then
  asks the agent in a new linked chat. A later step that fails keeps the earlier ones: Try again goes on from there,
  and a refused add sends the file again (a refused upload can't be reused). Another file chosen after a refused add
  goes to the page already made.
- **Remove is undone, not confirmed.** The file goes to the trash and Undo brings it back for 30 seconds
  (`DATA_UNDO_MS`).
- **Closing a sheet stops it.** New data page, Add file and the Sources panel check after every step that they are
  still open. Closed during the upload (or with Try again showing): nothing is made or added and the staged file is
  deleted. Once the file is in, the page is being made: closed from then on, the page is finished with its file, but
  it doesn't open and no chat starts; a quiet line says "Made <title>. Open it from the list to ask the agent.", or
  "Made <title>, but <file> wasn't added. Open it from the list and add the file there." when the add is refused. A
  make that fails frees the file. Stop goes once the file is in, as it could stop nothing. A view that goes closes
  its own sheets.
- **One replace at a time.** The Sources panel has one upload line: while a file goes up for one source, every other
  card's Replace file… and Remove source and Add file… are off and say why.
- **The preview parses once.** A file is parsed once for each way of reading it (delimiter, header, encoding, decimal
  mark, date order) and kept while the sheet is open; a column type change only types the rows again.
- **Words from a file or the definition are text.** File names, source titles, reasons and summaries lose control and
  bidi marks before they are shown or put in a sentence (`shownName`, `sourceTitleOf`); cells keep their characters
  but each is isolated so a right-to-left mark stays in its cell; everything goes in as text, never markup.
- **Computer only.** Show in folder, Copy path and (later) Download data are left off a phone.

### Edge cases

- **Header looks uncertain**: the preview asks, with two answers; the switch stays the way back.
- **A file that isn't what its name says** (a CSV that is binary, JSON that doesn't parse): the reader's sentence
  replaces the table, and Add stays off.
- **The page changed while the dialog was open**: the add carries the page's definition hash, so the service refuses
  it rather than writing over the agent; the dialog keeps the file for Try again.
- **Paste**: rows pasted into the New data page sheet (outside the question box) become a file named for what they
  look like (Pasted rows.csv, Pasted rows.tsv or Pasted rows.json).
- **A hostile file**: markup in names and cells shows as written and never runs; 5,000 columns show the first 40 with
  "+4,960 more" in the header row; a 1 MB cell is cut to the cell limit by the reader.

## The service side (WP-D1d)

What it does: the service answers the data page and changes its sources. Read the page (`GET /data/:slug`), work out
its parts (`query`), say where a number comes from (`trace`), page through rows (`rows`), draw one part as a picture
(`parts/:part/picture`), preview a file, add, replace and remove a file with Undo, and save the page's settings.
A dataset's rows from a CSV, TSV or text file also carry `text`: each cell as the file wrote it ("10.00", "20/12/2026"),
cut at 200 characters, for the file's first 20 rows, so the page's first rows show the file as written. A JSON file's
rows and the rows behind a traced number don't carry it.
Hand edits, saved rows and their Undo (routes 20 to 22): `features/saved-rows.md`. Approvals, refresh runs and held rows
(routes 11 to 18): `features/data-sources-and-refresh.md`. Duplicate (route 23) is in the page's ⋯ menu. XLSX import is built, with its sheet picker.

### Rules it keeps

- **A data page only.** Every route checks the token, then that the folder is a data page this build ships; a page,
  canvas, whiteboard or unknown item is refused before anything is read, and nothing is written.
- **The agent's file stays the agent's.** Adding or removing a source rewrites data.json only when it is still the
  one the window read (`baseSha`); otherwise "The agent changed this page. Add the file again." Keys and entries the
  service doesn't know are kept as written. A newer data.json is shown but never written. A version is taken first.
- **A write tidies the agent's data.json.** Adding, replacing or removing a source writes data.json out again in a
  standard layout: two-space indents, no byte order mark, and each value as JSON reads it. So a whole number past
  9,007,199,254,740,991 loses its last digits, a number too big to hold (such as `1e400`) becomes `null`, and a key
  written twice keeps only its last value. The version taken first still holds the agent's file as it was
  (known issue KI-122).
- **Safe names in `sources/`.** The file's name is cleaned (no folders, no `..`, no Windows device names, no trailing
  dot or space, no hidden marks) and never replaces a file already there: a name that matches one by case or by
  accented form gets `-2`. A `sources/` folder that is a link is refused.
- **XLSX, values only.** The preview judges an upload by its content, lists the workbook's sheets (visible ones first,
  hidden ones marked) and reads the sheet asked for, or the first visible one when none is named. The reader takes
  saved values, never runs formulas and never reads macros or outside links. Adding stores the sheet's name in the
  source's `sheet`; replacing an XLSX source with a workbook that lacks that sheet asks **Which sheet?** first, and the
  old file and data.json stay as they were until one is picked. The service refuses such a replace sent with no sheet
  with "The sheet this data came from isn't in the file any more. Pick a sheet." A zip that is not a workbook is refused by its content,
  whatever its name. `.xls`, `.xlsm` and `.xlsb` are refused by name with "Save it as CSV first, then add it." A page
  with an XLSX source stays one a build without the workbook reader opens, showing that source as unreadable.
- **Removed files go to the trash.** Remove and Replace move the old file to `<designs folder>/.trash/`; Undo within
  30 seconds puts it back, once. Every refusal that can be known first (data.json would pass 2 MB, the page changed)
  is given before any file moves, and a write that fails later (the agent wrote data.json at that moment) puts every
  file back where it was: a failed Replace keeps the old file in place, a failed Undo leaves the file in the trash
  and can be tried again within its time.
- **One engine, read once.** One engine serves every page; a file is read again only when its size, its times (last
  written, last changed) or its identity change, and a page's cached tables are dropped when its files change, so a
  file rewritten in place with its old time still reads anew.
- **Live updates.** Adding, replacing or removing a source sends a `files` event; saving settings sends a `data` event
  that says only `settings`.
- **`dc read` and `@` mentions.** Both give each dataset's id, title, kind, columns and file (and whether the file is
  there), for saved rows the row count and how many saved values no longer fit their column, the number of parts and
  the page's problems, in quotes as data, then the last check's counts and its first errors and warnings (code, part
  id and sentence). `dc read` also lists the user's hand edits waiting for the next message. Never a row or a value.
- **The chat.** A page an agent made links to its chat by itself ([Which chat a design belongs to](design-checks.md#which-chat-a-design-belongs-to)). Continue in chat opens the page's linked chat, or starts a new one and links it (also when the linked
  chat is gone). Its first message names the page by title and folder name, gives the same outline as `dc read` and
  asks the agent where the page stands without changing anything. Ask the agent (and the first ask after Start) sends
  the user's words whole with that outline; the Checks badge's ask sends the outline with the last check's findings,
  or says "There is nothing to fix." The outline is cut at a whole line when it is long ("run dc read for the rest").
  Titles, names and problems are printed as one line in quotes with no invisible marks; the folder's full path is
  only on the attached chip. Send comments sends each open comment with its part, point and the value it shows now
  (`features/saved-rows.md`). Every message that asks for work starts with the user's hand edits since the last one.
  The page-only asks (offline, restyle, a design system update) answer a plain sentence. In a build that doesn't ship
  data pages, the chat answers as before.
- **`dc check` and `dc look` (WP-D1g, PB-4b).** The check pictures the dashboard at 1,400 and 400 px and each story
  step, in the user's theme and the window's locale (the one the window last reported; en-US with a note when there
  is none), with no window open, and lists what is wrong with data.json and the layout; `dc look`
  shows the dashboard, the story, one step or one part at 1,400, 400 or 390 px. Both write only under `.chamber/`.
  The whole story: `features/design-checks.md`, "A data page".

### Filters, click to filter and formulas (WP-D2)

The window side of what a page's `filters` declare (`documentation/pages/data-page.md`, "Filters" and "Formulas").

- **What is sent.** The query body carries `filters` (only the ones the user set; the service applies the agent's
  defaults itself, and "All" on a filter that has a default goes as an empty value) and `clicks` (temporary column and
  value pairs, at most 10). The trace and rows requests carry the same filters; chart clicks are not counted there, and
  the card says "Chart clicks aren't counted here" when one is on.
- **What comes back.** `filterOptions` (the values a filter can take, how many more there are), `rejected` (the service's
  sentence for each refused filter) and `formulas` (each formula's value or its reason).
- **Where it is kept.** The filters go in the page's view state in host storage (`data-view:<surface>:<slug>`), beside
  the Dashboard or Story choice, up to 64 KiB. `data-view.ts` is the one reader and writer of that key, so neither
  overwrites the other. Clicks are never stored.
- **Why a number says n/a.** The reason is the one in `formulas` when the number shows a named formula. For any other
  number the window asks for its trace (at most 12 a page) and takes the reason from there.
- **A bar, slice or cell filters only when a text column is behind it.** Numbers, dates in buckets and the Other slice
  keep the trace. A filter aimed at that column takes the value (a single choice replaces it, a multiple choice toggles
  it); otherwise it is a click.
- **Safe by construction.** Every label, value and sentence comes from the agent or the service and is set as text. A
  search is checked in the window against the same character set and length the service uses (a test holds them equal),
  but the service is still the judge.

Tests: `test/ui/data/data-filters-model.test.ts` (the pure rules) and the visual scenario
`test/ui/visual/scenarios/data-filters.mjs`.

### Edge cases

- **A file that is a link, a folder or a pipe** in `sources/` is never read; the dataset says why.
- **A data.json that can't be read** is shown with its problem; changes are refused until the agent fixes it.
- **An upload refused before it is added** (a stale page, a workbook) is removed, so the next try can start at once.

### Ways out (WP-D8)

The service writes a data page out five ways, each through the export job engine except the ZIP, and every one says
"This file contains your data." The kinds and their bodies are in
[Pictures, PDF and slides export](picture-export.md), "Data pages".

- **CSV.** One dataset's whole table, every row, before any filter (the page's filters, their defaults and the
  story's are not applied, and a calculated dataset is worked out from every row of its source). `{ part }` exports the
  dataset that part reads; a text part has none and says "That part has no rows behind it to export." UTF-8 with a
  byte order mark, lines ending CRLF, RFC 4180 quoting (a comma, a quote or a line break, a lone CR included). Numbers,
  money and percentages are written raw (`1234.5`, `-250`, `0.25`), dates as `2024-02-29`, dates and times as ISO
  instants in UTC, yes/no as `yes` and `no`, an empty cell for a missing value. A NUL is dropped; every other
  character is kept. **The formula guard:** a text cell, the header row included, that starts with `=`, `+`, `-`, `@`,
  a tab or a carriage return (or the full-width `＝＋－＠`) gets a leading `'`, so a spreadsheet shows it as text. A
  typed number is never prefixed, so `-250` stays a number. Over 500 MB it stops and saves nothing. A dataset or part
  that is no longer on the page says so in a plain sentence.
- **The single-file snapshot** (static). The dashboard, then every story step, drawn at 1,280 px as one HTML file in
  the page's colours, under the line "Snapshot from <date>. Numbers don't update." It has no script, no link and no
  address of any kind (the charts are inline SVG, the styles inline, a CSP that allows nothing to load), so it opens
  anywhere and can't reach the network. Over 30 MB, later story steps are left out and the file says how many.
  Filters can't be changed in it; an interactive snapshot is KI-420.
- **PNG and PDF.** Drawn in the offline browser from the same script-free HTML as `dc check`, with the title, the
  "as of" line and the design system's chart colours. The story is one picture (in a ZIP) or one PDF page per step.
  Each step differs from the next by its own parts, text and filters.
- **Filters in exports.** When the page is filtered, choosing the snapshot, a picture or a PDF asks "With the filters I
  see" or "The whole page". The whole page has every filter off, the page's defaults included. The file's header lists
  the filters used, and a story step's own filters apply either way. A value the data doesn't take reads "No longer
  available". Bars clicked to filter can't go into an export, and the menu says so. A CSV and the ZIP always hold
  everything.
- **CSV takes no filters** (owner, 2026-12-23). **Download data (CSV)** in a part's menu gives every row of the dataset
  behind the part. A CSV of one part with the filters on screen was not built: nothing in the app asks for one, and a
  request that sends filters for a part's CSV is refused.
- **ZIP** (`POST /designs/:slug/export`, `format: "zip"`, dispatched by the item's type). The page's own files under
  `<slug>/`: `artifact.json`, `data.json`, `sources/`, `saved/`, `assets/`, and from `system/` only the copy's
  stylesheets, fonts, logos and icons. Never `.chamber/` (the service's state: `live.json`, held rows, the check's
  pictures), `incoming/`, `.versions/`, `references/`, `handoff/`, a link or a Mac metadata file; on a disk that folds
  case, a differently cased `.Chamber` is still left out. A file that goes while the ZIP is made is left out too. A file
  or folder that is there but can't be read (permissions, another program's lock) fails the export with a sentence that
  names it ("sources/orders.csv can't be read, so the ZIP wasn't saved. ..."), and nothing is saved. AD-D19's `rows/`
  (live rows) has nothing to copy until live sources ship (Phase 5); the ZIP adds it then. The answer has no notes field, so the menu shows "This file contains your data."
  itself.
- **The palette.** `GET /data/:slug` carries `systemTokensCss`, the text of the page's `system/tokens.css` (a plain
  file of at most 256 KB of UTF-8 with no NUL, never through a link, never a path), for the window's chart palette;
  the exports read the same file. The window works the colours out again when the page is read again with a different
  copy and on a theme switch; neither asks for a number again. Without a copy the charts use the host theme's colours
  (KI-410, KI-423).

#### The Export menu

- **Where it is.** The full-screen page has an **Export** button in the bar (icon only on a page narrower than
  1,240 px, so the bar stays on one line). The rail has the same rows at the end of ⋯. A phone has one row,
  **Export**, switched off with "Exports save a file on the computer that runs OpenChamber."
- **Rows.** Download CSV (one row per dataset, named when there is more than one), Snapshot (one HTML file), Picture
  and PDF of the dashboard, the story's pictures and PDF when the page has a story, and Export ZIP. Picture and PDF
  rows are off, with their reason, when no browser is set. While an export of the page runs, every row is off and the
  menu says so. A long dataset name wraps in its row.
- **A page that can't be drawn.** While `data.json` can't be read (half written, too big, a link), every row but
  Export ZIP is off and the menu's top line says so. The service refuses those exports too, so an empty file is never
  saved. A page with no `data.json` yet is the same, and the top line reads "The agent hasn't laid out this page yet."
  When the file itself can't be opened, the ZIP is refused as well, with the file's name.
- **A page with nothing laid out.** A new page, or one with sources and no visible part (a filter doesn't count), has
  nothing to draw: the snapshot, picture and PDF rows are off, the story's too, and the top line reads "Nothing is laid
  out on this page yet, so there is no snapshot, picture or PDF to save." The service refuses them with the same
  sentence, when the export is asked for and again when it runs. Download CSV stays on for each source, and so does
  Export ZIP.
- **The sentence.** The menu's last line is "This file contains your data.", kept in view while the rows scroll.
- **What happens next.** Every kind but the ZIP is a job with the same notice a design's pictures have: progress and
  Cancel, then the saved file with Show in folder, or what went wrong with Export again. A cancelled export leaves no
  file. The ZIP is written at once and gets an "Export saved" notice that repeats the sentence.
- **Steps.** Every way out is two: open Export (or ⋯), pick the row.

### In chat: the DataCard block

The agent can show one part of a data page in its reply with `DataCard("<slug>", "<part id>")`: the part's picture
(drawn by the same route that draws embeds, `GET /data/:slug/parts/:part/picture`), "As of <date, time>" in the data
page's own wording, and **Open**, which opens the data page in the rail. It follows the page live (one read for a
burst of changes, no timer), says plainly when the numbers are stale, the source failed or the service is down, and
a part or page that is gone shows one sentence and no buttons. Details: [Chat blocks](chat-blocks.md#datacard).

### Where it lives

`src/service/routes/data.ts`, `src/service/data/` (`service.ts`, `page.ts`, `sources.ts`, `live.ts`, `key.ts`,
`files.ts`, `part-picture.ts`, `check.ts`, `check-adapter.ts`, `adapter.ts`, `data-read.ts`, and the ways out in
`export-kinds.ts`, `export-view.ts`, `export-zip.ts`, `system-copy.ts`, `saved.ts`, `edits.ts`), `src/shared/data/csv-write.ts`, `src/service/staged-uploads.ts`,
`src/shared/data/sniff.ts`, `src/shared/data/source-names.ts`, `src/shared/data/part-picture-svg.ts`, and the guest
fake in `src/guest/fakes/data.ts`. Tests: `test/service/data/`, `test/guest/fake-data.test.ts` and
`test/guest/fake-data-parity.test.ts`.
