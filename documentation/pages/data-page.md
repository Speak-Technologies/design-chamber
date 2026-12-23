# Data page (the window)

The window that shows one data page: its headline numbers, charts, tables and text, laid out the way the agent asked,
with the numbers it can trace. It opens from the library like any other item, on the full-screen page, in the rail
and on a phone. What a data page is and the rules it keeps are in [Data pages](../features/data-pages.md). Specs:
`documentation/specs/phase-4-data.md` ("The page", "Where it shows", "States", "Number tracing") and
`documentation/specs/phase-4-data-technical.md` (AD-D2, AD-D14, AD-D16, §8).

**Shipped in Phase 4 PR 4.** The view (`src/ui/data/`) is registered in the type registry (`src/ui/types/registry.ts`)
and the service answers its routes (`src/service/routes/data.ts`, `src/service/data/`). A build from before that
release shows a data folder as a card from a newer Design Chamber and refuses its routes with 409. The visual harness
answers the same routes from its fake (`test/ui/visual/fake-data.ts`). Not yet seen on a real host: a folder install,
a real phone's file picker and a screen reader. Live sources (web and agent) are Phase 5, not Phase 4 (owner, 2026-12-21), and switched on since its T20. Filters, saved rows, hand edits, comments and XLSX import are built. See "Wired and fake" below.

## What the user sees

- **The bar.** Back to the list, the page's title, and Continue in chat. Beside them: **As of** (the time of the
  oldest numbers on the page) and **Stale** when some numbers could not be read again and older ones are on show. On
  the rail and the phone the bar is compact: back and chat are icons, and As of and Stale sit under the title.
- **The Checks badge**, as on a page or canvas: what the last `dc check` found ("1 issue", "No issues"; on the rail just
  the count, its words in its name). It opens the findings in the check's words, with **Ask the agent to fix** and
  **Check again**; the rendering line counts the check's pictures ("Rendered 4 pictures 20 min ago").
- **The filter bar** (WP-D2), under the bar: one chip per filter the page declares ("Region: All", "Period: Any date").
  Press a chip to change it. On the rail and the phone they fold into one **Filters** button, with a chip for each one
  in use. The bar stays in Story; a step with filters of its own says them and keeps them on top. See "Filters" below.
- **What the service says about data.json**, in a banner under the bar:
  - data.json can't be drawn (not valid JSON yet, too big, too deep, a link, can't be read): the service's own sentence,
    with **Ask the agent to fix it** and **Show in folder** (not on a phone). When the page was drawn before, that page
    stays under the banner, dimmed and inert, and the banner says so; opened like that, the page shows only the sentence
    and those two buttons. It never shows the no-data screen or Add file… for a broken file.
  - data.json was read but some of it was left out (a newer Design Chamber wrote it, a part or dataset with an id
    that is already taken, a layout row it couldn't place): one quiet line ("Some of data.json was left out · 2 notes",
    or "Read only here" for a newer build's file) that opens to up to three plain sentences, then "And N more.". One
    cause gives one note: a layout place for a part that was itself left out is dropped without a second note. The
    line can be dismissed for the session (the same notes stay away; new ones come back), except "Read only here",
    which stays while the page is read only.
- **Read only** (a newer Design Chamber wrote data.json): nothing on the page writes. No Add file… (an empty page says
  "No data yet. A newer Design Chamber wrote this page, so files can't be added here." with Continue in chat and Show
  in folder), no drop, and the Sources panel offers Continue in chat in Add file…'s place and only Show in folder on
  each source, with the reason in its head. A broken data.json locks Sources the same way while it can't be read
  ("data.json can't be read right now, so sources can't be changed until it's fixed."): the service would refuse a
  change then too.
- **The parts.** Four columns on the full-screen page, two from 700 px, one on the rail and the phone, with headline
  numbers paired on a phone when two fit. Every box comes from the shared layout plan (`planDataView`), the same
  one the check and the pictures use; the window never works out a size of its own. Each card has its title, its own
  As of when its numbers are newer than the page's (hidden on a narrow card), Stale, "Not all shown"
  when the engine left something out before drawing (the reason on hover and for a screen reader), and a ⋯ menu. On a
  card 200 px wide or less (a phone's row of two numbers) Stale is a "!" so the title keeps its room; the word is still
  there for a screen reader and on hover. A headline number too short for its compare line on one line steps its value
  down (to 24 px at least) so the compare takes two whole lines instead of ending in "…".
- **Text parts** are the agent's own words, with any number in them shown as a number you can trace and any link
  opened in the browser after a confirm. They have no card, so they pad 4 px above and below, not a card's 12: a
  heading sits one grid gap (and those 8 px) above the text under it. A text part's name for a screen reader is its
  text with the numbers worked out, never the agent's `{{formula}}`.

## Story, Present and Read aloud

A Dashboard | Story switch is in the bar (row two on the rail and the phone, the toolbar on the page). Story shows the
agent's story one step per screen with a counter ("3 of 6") and Previous and Next under it; a page with no story says
"No story yet. Ask the agent to write one." with Ask the agent. Present (the page's button, the ⋯ menu on the rail and
the phone) shows the steps one at a time on the design Present's stage. Read aloud (the page's button, the ⋯ menu on
the rail and the phone) reads the page or the step on show with a bar for Pause and Stop; it is hidden where the device
has no voice, and ⋯ says "Read aloud isn’t available on this device." The rules and edge cases are in
[features/data-story-and-read-aloud.md](../features/data-story-and-read-aloud.md).

## Numbers you can trace

Every drawn number is a button: a headline number, a bar, a point, a slice, a table cell, a number inside text.

- **Pointer:** hovering shows a tooltip with what it is and its value; it follows the pointer and flips when it would
  leave the window. There is no tooltip on a touch screen.
- **Keyboard:** each part is one Tab stop; the arrow keys move between its numbers (Home and End go to the first and
  the last). On a number with nothing to filter by, Enter, Space or a click opens **Where this number comes from**. On a
  bar, slice or table cell a filter is aimed at, they filter (see "Filters"), and Shift+Enter, Shift+click, the menu key
  or a right click open its menu: **Filter to X**, **Where this number comes from**, **Show rows**.
- **Where this number comes from** hangs from the number on the full-screen page and is a card at the bottom of the
  rail and the phone. Its first line says which group it was opened on: the bar or slice's own label ("March, EU"),
  or for Other the groups it holds ("Other: 5 groups: Plan 2, Plan 12, ..."), wrapping, up to 300 characters; the
  dialog's name says it too. Then the number as shown and, when it differs, exactly; the dataset and the columns used;
  how many rows were used of how many, and the filters, in one sentence; the formula with a plain explanation; the
  source (its first lines, Show all for the rest) and its age; and **Show rows**. Escape closes it and puts focus back
  on the number.
- **Show rows** is titled by the part's name: its title, or a text part's first words, else "Text".
- **Show rows** opens the rows behind a number (the first 500, and it says so) or behind a whole part (all of them) in
  a sheet beside the page, full height on the rail and the phone. The columns the part reads come first (the traced
  column, then its axis, series, slice or table columns, then the columns its measures and formulas name), so the
  one behind the number is in view without scrolling sideways. The header row stays at the top; only the rows in
  view are in the page, so 50,000 rows scroll as smoothly as 50.

## The ⋯ menu

First the hand edits (dashboard only): **Rename** (**Edit text** on a text part), **Show as**, **Hide part**, **Move
up**, **Move down**, **Comment**, **Download data (CSV)** and **Ask the agent** (see
[features/saved-rows.md](../features/saved-rows.md), "Hand edits and pins on the page"). Then only what the part can do:
**Where this number comes from** on a drawn headline number, **Show rows** on a part that
has rows (a chart, a donut, a table, or a part that has too many rows to draw), and **Copy part link** on a number, chart
or table in any state but loading or gone. Text parts have no picture, so no link; their ⋯ sits in the corner and
shows on hover or focus. A part with nothing to offer has no ⋯ button. Copy as picture comes with the pictures work.
Story has the same menu without the hand edits; Present hides it. The page's own ⋯ lists **Show "..."** for each hidden
part and, on the rail and phone, **Comments**. **Duplicate…** asks for a name and, when a source is approved, whether to
**Keep approvals** (off to start with), then opens the copy. After **Cancel** while the copy is being made, the page stays
where it is and only says the copy was made.

**Copy part link** copies `dc-part:<page folder>#<part id>` and says "Part link copied. Paste it into a chat to show this
part in a design." If the clipboard can't be reached, the notification holds the link to copy by hand. A page whose
folder name a link can't hold says why instead. On a touch screen each ⋯ is 44 px.

## Export

The full-screen page has an **Export** button in the bar (an icon on a page narrower than 1,320 px); the rail has the
same rows at the end of ⋯, and a phone has one switched-off **Export** row that says why. The menu ends with "This file
contains your data." While a file is being made, a notice under the bar shows progress with **Cancel export**; then it
shows where the file is with **Show in folder**, or what went wrong with **Export again**. The rows and rules are in
[features/data-pages.md](../features/data-pages.md), "The Export menu".

## Filters

A page declares its filters in data.json (Region, Plan, Period, Customer). Each is a chip under the bar on the full-screen page.

- **A chip says what it is set to** ("Plan: Pro", "Period: 2026-11-01 to 2026-11-30") and has a spoken name that adds
  the count ("Plan filter, 2 of 4 selected"). A filter with nothing picked says "All", "Any date" or "Any text".
- **Pressing a chip opens its editor**, a small popover on the page and a bottom sheet with 44 px rows on the rail and
  the phone. There the bar is one **Filters** button that says how many are on ("Filters (2)"), a chip for each filter in
  use, and Reset. The button opens a sheet with a field for every filter ("Region", "All"). A field folds its editor open
  in place, one at a time; **Show results** closes the sheet. A phone's chips show the value alone ("EU"). The editors:
  - **one value:** a list of radio rows; a pick applies and closes.
  - **several values:** a list of check rows with **Clear** and **Done**, and "1 of 4 selected"; each tick applies.
  - **a date range:** two dates and the quick ranges the page allows (Last 7, 30 or 90 days, This
    month, quarter or year). A start after the end, a date outside the allowed range or a date that isn't a date is said next to the
    box and nothing is sent until it is fixed.
  - **text contains:** one box. Letters, numbers, spaces and . , - _ @ ' & only, up to the page's length. A character
    that isn't allowed is said before anything is sent. Enter applies.
- **A pick applies at once and asks again.** The numbers keep their old drawing while the answer comes (a light dim
  after a quarter of a second, so a fast answer shows none), then change in place. Nothing blinks or moves. If the
  service can't be reached, the old drawing stays, the chip keeps the choice and a message says the numbers on show are
  from before.
- **Click to filter.** Clicking a bar, a slice, a table cell or a legend entry filters the page by what it shows; clicking
  it again undoes it. If the page declares a filter aimed at that column, the click sets that filter (it shows on its
  chip). If not, the click is a temporary filter shown as a dashed chip with its own clear; it is not remembered. A
  headline number, a line point, a bucketed date axis, the Other slice and a number cell have nothing to filter by, so
  they still open **Where this number comes from**. On a touch screen a tap opens the menu first.
- **Reset filters** shows as a chip whenever the user has narrowed the page beyond what the agent set. One click puts
  everything back. A chip's own **x** clears just that one.
- **The words for a screen reader.** The live region says "Filtered by Region: EU, Plan: Pro." after the parts are ready.
- **What a press does is said first.** The tooltip on a bar, slice or cell, and its spoken name, end with "Filter to EU",
  or "Clear the EU filter" when it is on.
- **A quick range is called by its name** ("Last 90 days") on the day it is picked. Its dates stay as they were, so the
  next day the chip shows the dates.
- **Remembered.** The filters are kept for this page, for this user, and come back when the page is opened again.
- **When something is gone.** A filter the page no longer declares, or a value the data no longer has, is a chip that says
  **No longer available** with a clear button, never an error screen. A value the service refuses shows the service's
  sentence on its chip ("That value isn't allowed here.") and the page is shown as if the filter were off.
- **No rows.** Each part says "No rows match these filters." with **Reset filters**.

- **A filter that asks the source** changes nothing by itself. Its chip says "(not applied)" and **Apply and refresh**
  appears with "Nothing changes until you press it." (and, for a query through the agent, that it uses a model turn). The
  old numbers stay until the new rows arrive; after a refresh that fails, the pick stays "(not applied)" to try again.
  Otherwise the chip says what the rows on the page were loaded with, from the page's signed record, so the rail and the
  full page agree. When that isn't recorded, the chip's note says it isn't known.
- **Story, Present and Read aloud** use the same filtered numbers. Exports still hold the whole page, and Present doesn't
  show which filters are on.

Steps: filter by clicking a bar is 1 click (2 on a touch screen: the tap and "Filter to X"); filter from a chip is 2
(the chip, the value), or 4 on the rail and the phone (Filters, the field, the value, Show results); Reset is 1. Undo is the same bar again, or Reset.

## Formulas

A part that draws from a named formula has **Formula** in its **...** menu. It shows each formula's name, its words, and
the formula as written (it wraps; it never scrolls sideways). A formula that can't be worked out says why in the
engine's words, including "These formulas use each other too many times: written out, this one holds more than 2,000
parts". The trace card also shows the formula as written. It is a popover on the page and a bottom card on the rail and
the phone; Escape closes it and focus goes back to the **...** button.

A headline number that can't be worked out shows "n/a" with the reason under it in a sentence, never 0. The whole reason
is on hover when the card is too small for it.

## States

| State | What the user sees | The one action |
|---|---|---|
| Loading | Each part's own skeleton in its final box: a grey bar for a number (never 0), bars, a ring, table lines. Nothing moves when the numbers arrive. | none |
| Drawn | The chart, number or table, faded in once (no fade with reduced motion). | none |
| No data yet | "No data yet." | Ask the agent. **Review**, which opens Sources, when its source was never loaded or waits for your approval |
| No rows | "No rows match these filters." | Reset filters |
| Too many rows to draw | The plan's sentence. | Show rows |
| Could not be worked out | What went wrong, in a plain sentence. On a short card, one line of it (the rest on hover and for a screen reader). | Try again (just that part) |
| Gone | "This part isn't there any more." | none |
| From a newer build | "This part needs a newer Design Chamber." | none |

The whole page has its own states: loading (the parts' skeletons once the page is read), **could not open** (what
happened, Try again and Back to the list), **data.json can't be drawn** (above: the service's sentence, Ask the agent to
fix it, the last good page dimmed when there was one), **no sources yet** (the plan's sentence and Add file…), **no
parts yet** (the plan's sentence, then the first source's first 8 rows in a small card, plain number columns
written as the file had them: the file's own cell text when the service sends it (10.00, 2026-12-20), else one count
of decimals per column and no grouping, so a column of 10.00 and 47.50 reads that way, not 10 and 47.5; with **Ask the agent to build
the page**; no charts are made for the user), and **gone** when its folder is removed (Back to the list). When a later read of the numbers fails, the old
ones stay on show and a toast says so.

## Live

When the agent writes the page or its rows change, the window reads it again and asks for the numbers again; the old
numbers stay until the new ones arrive. A service restart or a new designs folder does the same. A part whose numbers
came back the same is not drawn again. One that is drawn again keeps the keyboard where it was: the number that had
the focus (or the Tab stop) has it again in the new drawing, found by what it is, not where it was. An open **Where
this number comes from** moves to its number's new place and reads its working again, quietly: the old working dims
until the new one is in, focus stays where it was, and when the working changed a screen reader hears "The number
changed. The working is updated." If it can't be read again, the card closes rather than show old working ("The
number you were looking at changed, but where it comes from couldn't be read again, so its card closed."). If that
number is gone, the card closes, a screen reader hears "The number you were looking at changed, so its card closed."
and focus stays in the page.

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
- A number's name says its title once ("Revenue: €3,777,922.01"), and a chart's screen-reader table counts the rows it
  leaves out in the reader's locale ("5,950 more rows are not read out.").
- With forced colours (Windows High Contrast) cards, chips, the notice and the first-rows card keep a real edge, focus
  rings use the system's Highlight, and every word in a drawing (numbers, axes, legends, notes) takes the system's
  text colour; series keep their own colours so lines and bars stay apart.
- A table wider than its card scrolls sideways in the card: the right edge fades while more columns are past it, and
  once scrolled the first column stays in view so every row keeps its name. It scrolls exactly as far as the drawn
  table: the screen reader's copy of the table sits in a 1 px clipped box, so it never widens the scroll area.
- Chart colours come from the host's theme (`--dc-series-<n>`, set on the view from the chart palette) and follow a
  theme switch at once without drawing again.

## Data read and written

Reads `GET /data/:slug` (the page), `POST /data/:slug/query` (the parts' numbers, all of them or one part on Try
again), `POST /data/:slug/trace` (where a number comes from), `POST /data/:slug/rows` (Show rows, a page of 100 at a
time) and `GET /designs/:slug/checks` (the Checks badge). It changes the page only when the person asks, and only
through the service: a source added, replaced, removed or put back (see "Data read and written (adding)" below),
Check again (`POST /designs/:slug/checks/run`), a hand edit to a part (`POST /data/:slug/edits`, against the data.json
it read) and comments (`/designs/:slug/comments`, which `GET /data/:slug` sends with the page).
Continue in chat and Ask the agent use the same flow as a design.

## Wired and fake

| Piece | Now |
|---|---|
| The view, its states, the trace card, the rows sheet, the palette, the keyboard | Built (`src/ui/data/`, `src/ui/model/data-*.ts`, `src/ui/styles/data-view.css`) |
| Layout (`planDataView`), the drawing (`layoutPart`), the palette (`chartPalette`) | Shared code, wired |
| The page, query, trace and rows routes | In the service (`src/service/routes/data.ts`, `src/service/data/`), tested with the type switched on (`test/service/data/`, `test/service/routes/`); the visual harness answers them from its fake |
| The Checks badge | The shared badge (`src/ui/components/checks-badge.ts`) on the service's checks routes, which check a data page through `src/service/artifacts/checks.ts` |
| The type in the library and the registry | The view is registered (`src/ui/types/registry.ts`) and the type ships (`shipped: true` in `src/shared/artifact-types.ts`) |

## Checked by

`test/ui/data/data-models.test.ts` (the pure rules: result reading, states, menu, trace text, the rows window, mark
hit boxes and tooltips) and the visual scenario `test/ui/visual/scenarios/data-view.mjs` (every state at page 1400,
rail 320 and 480 and phone 390, light and dark; the keyboard and trace flow; tooltips; 50,000 rows; a theme switch
while open; reduced motion; the agent’s write and a removed folder; focus and an open trace kept through the agent’s
write, by a real keyboard walk; a broken data.json over the last good page and opened broken, the service’s warnings as a notice, filter chips you can press and the rows sheet’s used columns first; the open’s speed).

## Adding data and the Sources panel

Built in WP-D1e E2. The service's routes for it are in the same slice; the visual harness answers them from its fake
(see "Wired and fake (adding)" below).

**The bar.** On the full-screen page the bar has **Sources**, **Continue in chat** and **⋯** (Show in folder, Copy
path), with **Export** beside Sources. On the rail and the phone it is one row: back, title, chat, Sources (a layers icon) and **⋯**, which adds
Continue in chat; below 360 px the Sources button leaves the bar and is in **⋯** instead. When a source needs a look
(it failed, couldn't be read, its rows were held back, it was never loaded or it waits for your approval) the Sources
button carries a dot and its name says so. On a phone, Show in folder and Copy path are left out.

**The Sources panel** ([page](img/page-1400-dark-data-sources-01-panel.png),
[rail 320](img/rail-320-light-data-sources-01-panel.png),
[phone](img/phone-390-dark-data-sources-02-removed.png)) is a sheet from the right on the page and covers
the rail and the phone. Its head says how many sources there are, which files it takes ("CSV, TSV, JSON or XLSX, up to 50
MB.") and has **Add file…**. One card per source, those that need a
look first, then by name: its name and a status chip in words (Fresh, Stale, Couldn't read, Changed outside and so
on), its kind and file, rows × columns, size and age, what is wrong in a plain sentence, bad values and how many parts
use it. A file source offers **Replace file…** (a new file through the same upload, with its progress and Stop on the
card; one replace at a time: while a file goes up, every other card's Replace file… and Remove source and the head's
Add file… are off, and say "Wait for the file going up to finish") and **Show in folder** (not on a phone); every source offers **Remove source**, apart at the end in the
destructive tone. Remove never asks first: the source goes, the file goes to the trash, and a notice says "Removed
Targets. Its file went to the trash." with **Undo** for 30 seconds (the clock stops while it is hovered or focused);
Undo (by click or keyboard) puts it back and moves focus to its card, and focus stays there when the page reads itself
again a moment later; after Remove, focus goes to the card that took its place (or Add file… when none is left), never
to a button that is gone. A calculated source has no columns of its own until the page works it out, so its card says
its rows ("5 rows") or "Worked out from another source", never "0 columns". The preview's status line counts in plain
words ("1 column.", "1 thing to check."). A failed action says so on its own card and leaves the others alone.
Escape closes the panel and focus goes back to Sources. No sources: "No sources yet. Add a CSV, TSV or JSON file and
the agent can build charts from it." with Add file… as the one action.

**Live sources** (web addresses and queries through the agent) are on. The panel's button is
**Add source…**, and a web address or a query through the agent gets a card of its own:

- **What a card says:** its name and status chip; its kind and how old its rows are ("Web address · Refreshed 2 days ago");
  where it comes from, with its rows and size; and a sentence for the status, with one button. The rest is in **⋯**: Show
  the address or query, Remove approval, Remove source.

| Status | What it says | Button |
|---|---|---|
| Fresh | "Up to date. Goes stale after 1 hour." | Refresh |
| Stale | "Older than 1 hour, so the numbers may be out of date." | Refresh |
| Refreshing | What it is doing, and "The numbers from 09:14 stay until it's done." | Stop |
| Couldn't refresh | The reason, and "Showing data from 09:14." | Try again |
| Not approved for refresh | "Approve the address and Design Chamber can refresh it." | Review… |
| Approve again | "This page's project changed since you approved this query. Approve it again to refresh." | Review… |
| Query changed, or Address changed | "The address changed since you approved it. Review it to refresh." | Review… |
| Rows held back | "New rows came from a different query. Review them." | Review rows… (Refresh is in **⋯**) |
| Declined | "You declined this address, so it isn't refreshed." | Review again… |
| Not read yet | "No data yet. Refresh to load it." | Refresh |
| Changed outside | "This data changed outside Design Chamber. Refresh to load it again." | Refresh |
| Couldn't read | "The loaded rows can't be read. Refresh to load them again." | Refresh |

- **Refresh all** starts every source that may run and lists the ones it left out with the reason.
- **Stop** ends everything started together, so after Refresh all it says how many ("Stop all 3"). It ignores a press in the first 0.6 seconds, so a double click on Refresh doesn't stop it.
- **Offline**, a web address says "You're offline. Showing data from 09:14." and its Refresh waits for the connection. A
  query through the agent can still be asked, because it may not need the internet.
- **The settings line** under the head says what is set ("Stale after 1 hour · Refresh on open is off") and opens to change
  it: when data goes stale (15 minutes to 1 week, or never) for the page or for one source, and **Refresh web addresses
  when I open this page**, which is off to start with and never runs a query through the agent.
- **Nothing else starts a refresh.** Opening the panel, scrolling, filtering and a theme change ask for nothing.
- **Once,** a page's first live source says "Rows from this source are saved in this data page's folder on this computer."
  until **Got it** is pressed.
- **While it runs,** a card says where the run is. When the agent waits for a permission it says "The agent is waiting for
  your OK in chat." with **Open chat** and Stop. A run that takes long adds **Keep waiting**. A refused run offers
  **Open chat** beside Try again. If Design Chamber restarts during a run, the card and a notification say "Design Chamber
  restarted while refreshing. Refresh again." A card that has its own reason (held rows, a changed or declined query)
  keeps it.
- **Before the first agent refresh** on a page, the card says "Refreshing asks your agent in a chat, so it uses a model
  turn." A query its project certifies says "Certified in <project folder>".
- **Held rows.** **Review rows…** opens both queries, line by line: the one on the page (lines marked −) and the one the
  rows came from (lines marked +), with **Use these rows** and **Discard**. When using them also approves the query on the
  page, its end has to be on screen first. If the rows or the query changed meanwhile, only **Review again** and Discard
  are left. If the source's approval changes while the sheet is open, it is drawn again and has to be read again.
- **On the page,** the chip beside As of says **Refreshing** while a source refreshes and the old numbers stay, else
  **Stale**.

The approval sheet and adding an address are described in [Live data sources](../features/data-sources-and-refresh.md).

**Adding a file to an open page.** Add file… (in the panel, or in the empty page's "No data yet" screen, which now
offers it as its one action) opens the file picker; or drag a file anywhere over the page: the page outlines itself
and says "Drop to add this file as a source" ([drag](img/page-1400-light-data-drop-01-over.png)). Either
opens the **import preview** in a dialog (a bottom sheet on the rail and the phone): how the file reads, then **Add**.
Once it is in, the page reads again and a notice under the bar says "Added renewals.csv. Ask the agent to use it."
with **Ask the agent**, which sends that to the page's chat ([added](img/rail-480-dark-data-drop-03-added.png)).

**The import preview** ([page](img/page-1400-dark-data-new-03-preview.png),
[rail 320](img/rail-320-light-data-new-03-preview.png)). The shared readers run on the file's first rows
in the panel (up to 256 KB, cut on a whole row at 200 rows), so every change redraws at once: **Delimiter** (comma,
semicolon, tab, pipe; not shown for JSON), **First row is the column names**, **Encoding**, **Decimal mark** and
**Dates** (when the file has dates whose order is unclear). Each column has its type under its name (Text, Number,
Money, Percent, Date, Date and time, Yes or no) and a pick is kept through other changes. The first 20 rows show in a
table that scrolls in its own box, with a caption ("First 20 of 200 rows read for the preview.") and a list of things
to check. When the reader can't tell whether the first row is names, it asks: "Header looks uncertain. Is the first
row the column names?" with **Yes, column names** and **No, it is data**. A file the readers refuse shows their
sentence instead of the table, and Add is off with the reason on hover. While it reads, the table's own shape is
drawn in grey.

**Workbooks.** An XLSX file goes up to the service first and is previewed by `POST /data/:slug/sources/preview`:
**Which sheet?** lists the workbook's sheets, visible ones first, hidden ones marked ("Hidden"), each with its data
rows and columns, and the picked one is marked "Picked". A sheet not read yet shows the size the file claims for it,
which can be far off, so it says "About 12,400 rows · about 6 columns"; a sheet that has been read keeps its real
counts. A workbook with one sheet asks nothing. Changing sheets keeps
the file and resets the column types and the header answer. The table, column types and caption are a CSV's; the one
reading choice is **First row is the column names**, with the same question when the sheet doesn't show it. A header
or type change reads the sheet again, so the counts of unreadable values follow. A sheet that can't be read (an empty
cover sheet) says why under the list, Add stays off and another sheet can be picked. **Replace file…** with a workbook
that no longer has the source's sheet asks **Which sheet?** on the source's row, with **Use this sheet** and
**Cancel**; nothing changes until then. The picked sheet's name is stored on the source when it is added. New data page makes its page before the
workbook preview and removes it again when the sheet closes before Start.
If the window reloads first, the next start removes that page once it has been left for about a minute and still
has no source.

**The upload.** Add (or Start) sends the file in chunks with a progress bar, a percent and **Stop**. Stop ends it at
the next chunk, deletes what was sent and says "Stopped. Nothing was added." Once the file is in, Stop goes: there is
nothing left for it to stop. If the add fails, the line says what happened and that the file is still there, the
button becomes **Try again**, and the file, the choices and the question are all kept.

**Closing a sheet stops it.** Cancel, Escape or the close button on New data page, Add file or the Sources panel
stops what it started. Closed while the file goes up: nothing is made or added, and the file sent is deleted. Once
the file is in, New data page is making the page: closed from then on (while the page is being made, or while its
file is added), the page is finished with its file, but it doesn't open and no chat starts (that would be a turn of
the agent the person walked away from); a quiet line says "Made Sales. Open it from the list to ask the agent." If
that add is refused, the line says "Made Sales, but sales.csv wasn't added. Open it from the list and add the file
there." If the page couldn't be made, the file sent is deleted. Closed after an add failed, with Try again showing:
the file sent for it is deleted. A sheet opened again at once is its own: the old one's steps never touch it.

### States (adding)

| Where | Loading | Empty | Error | Done |
|---|---|---|---|---|
| Import preview | The table's shape in grey; Add off ("Wait for the preview first") | n/a | The reader's sentence; Add off | The table; Add on |
| Upload | Progress, percent, Stop (gone once the file is in) | n/a | "Couldn't add sales.csv. … The file is still here, so you can try again." and Try again | The dialog closes; the notice offers the agent |
| Sources panel | "Reading the sources…" | One sentence and Add file… | On the card: "Couldn't remove this source. …" | The card changes; Remove leaves an Undo notice |

### Data read and written (adding)

`POST /uploads` with `purpose: 'data-file'`, `PUT /uploads/:id/:index` per chunk and `DELETE /uploads/:id` on Stop
or when a sheet closes on a file it won't use;
`POST /data/:slug/sources` (add, with the read options and column types the preview settled), `POST
/data/:slug/sources/:dataset/replace`, `POST /data/:slug/sources/:dataset/remove` and `POST /data/:slug/sources/undo`;
`POST /reveal` with the page's folder (the designs folder and the page's slug) for Show in folder. The add carries the page's definition hash so a page that changed meanwhile
is refused rather than overwritten.

### Wired and fake (adding)

| Piece | Now |
|---|---|
| The import preview, upload, New data page sheet, Sources panel, drop on the page, the data ⋯ menu | Built (`src/ui/data/{import-preview,data-upload,data-new,sources-panel}.ts`, `src/ui/model/data-{import,sources}-model.ts`, `src/ui/styles/data.css`) |
| The readers in the preview | Shared code (`src/shared/data/read/`), wired: the file is parsed once for each way of reading it (`parseSourceFile`) and only typed again when a column type changes (`typeSourceTable`) |
| Uploads with `purpose: 'data-file'`, the source routes, `POST /artifacts` for `type: 'data'` | In the service (`src/service/staged-uploads.ts`, `src/service/data/sources.ts`, `src/service/routes/data.ts`, `src/service/routes/artifacts.ts`); the visual harness answers them from its fake (`test/ui/visual/fake-data.ts`) |
| The type in the library | Registered in `src/ui/types/registry.ts` and shipped |

**Right after Start** the new page opens as a data page, even when the library's list hasn't caught up yet: the New
flow remembers the type it made, and a page the list doesn't hold yet waits for the list (up to 4 seconds) instead of
being opened as a canvas. With no parts yet, it shows its file's first 8 rows and **Ask the agent to build the page**.

Checked by `test/ui/data/data-import-model.test.ts`, `test/ui/data/data-sources-model.test.ts`, `test/ui/item-type-model.test.ts`
(a stale list never opens a new data page as a canvas), `test/ui/data/data-page-problems.test.ts`, `test/ui/data/data-text-label.test.ts`,
`test/ui/data/data-rows-columns.test.ts`,
`test/ui/data/data-import-hostile.test.ts` (hostile names, bidi marks, a 1 MB cell, formula-looking cells, 5,000
columns, no markup written), the data menu tests in `test/ui/viewer-menu-model.test.ts`, and the visual scenario
`test/ui/visual/scenarios/data-import.mjs` (the New flow at page 1400 and rail 320 and 480 in both themes, refusals
and hostile files, the XLSX sheet picker at page 1400, rail 320 and 480 and phone 390 with one sheet and a refused
workbook, Stop and a refused add, closing each sheet part way at page 1400 and rail 320 (Escape twice
during the upload, Cancel while the page is made and New again at once, the close button during the add, Try again
then close, Add file and one replace at a time), the Sources panel on page, rail and phone with Remove and Undo, a
drop on an open page, reduced motion, and the preview's speed: a delimiter change on a 5 MB file redraws in about 10 ms at
CPU x4, against a budget of 200 ms).
