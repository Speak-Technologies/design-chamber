# Data pages: Story, Present and Read aloud

Built in Phase 4 WP-D6 (`documentation/specs/phase-4-build-plan.md`, AD-D15 and AD-D16 in
`documentation/specs/phase-4-data-technical.md`). Three ways to take a data page in without reading every part at
once, and the chart colours that follow the theme. The screen itself, state by state, is in
[pages/data-page.md](../pages/data-page.md).

## What it does

- **Story view.** A Dashboard | Story switch sits in the bar (the same switch a design has for Edit | Play). Story shows
  the agent's story: one step per screen height, each a title, a few lines and one or two parts, drawn by the same part
  cards as the dashboard. Scroll, the arrow keys, Page Down, Home and End, or Previous and Next move between steps; the
  counter says "3 of 6". The step on show is at full strength and the others sit back a little over 240 ms. Under
  reduced motion the steps just stack: no snapping, easing or smooth scrolling.
- **Present.** Present puts the story on a stage of its own, one step at a time, with the design Present's shell,
  keys (arrows, Page keys, Home and End, a number and Enter, Esc to leave), bar and 120 ms fade. A page with no story
  presents its layout rows, one row a slide. It starts on the step the Story view was on and returns there. On the
  full-screen page it is the Present button in the bar; on the rail and the phone it is in the ⋯ menu.
- **Read aloud.** The browser's own speech feature says the page: its title, each headline number with its label, each
  chart's summary and the text parts, in page order. In the Story view it reads the step on show, then carries on to the
  next one, moving the page with it. The part being read has a ring (the step's words get a soft tint). A small bar over
  the page says "Reading: Revenue" and has Pause or Resume and Stop. On the page it is the Read aloud button in the bar;
  on the rail and the phone it is in the ⋯ menu.
- **Chart colours from the design system.** The palette is worked out in light and dark (`chartPalette`,
  `systemTokensOfCss`): from the design system's tokens when the page has one, else the host's theme. A theme switch
  repaints the charts without drawing again. See "What is not here yet".

## Rules it keeps

- **Nothing speaks without a press.** The script is asked for only when Read aloud is pressed (a story step's words are
  asked for when the step is shown, because the numbers inside them are worked out by the service).
- **Speech is feature-detected.** `speechSynthesis` and `SpeechSynthesisUtterance` must exist and a voice must show
  up within a second (after `voiceschanged`, when the browser says so). Where it doesn't, the bar has no button and the
  ⋯ menu lists "Read aloud" off with "Read aloud isn’t available on this device." Nothing guesses from the browser's name.
- **Stop always works.** From loading, speaking or paused. Esc stops, leaving the page stops, switching view stops,
  starting Present stops, and a piece that ends after Stop does nothing. Esc is heard on the whole page while a reading
  is on (and not otherwise), after a menu, sheet or card that took the same Esc, so one press closes one thing. A voice that errors says "The voice stopped.
  Try Read aloud again."; a script that can't be fetched says "Couldn’t get the page ready to read aloud."
- **Keyboard focus follows the bar.** Pause hands focus to Resume and Resume to Pause, and when a reading ends with
  focus in the bar, focus goes back to the button that started it (Read aloud on the page, ⋯ on the rail and phone).
  The voice is looked for after the page's first draw, so the Read aloud button shows a moment later and only when it works.
- **Long text is cut into pieces** (200 characters, 400 pieces) so a browser's voice that gives up on long text still
  reads it all.
- **The story is bounded.** The step on show is held inside the steps (nothing moves past the first or the last).
  Step text with `{{numbers}}` shows a skeleton line while the service answers, and "n/a" for a number it could not
  work out.
- **Step filters.** A step's own `filters` apply on that step only, on top of the ones the user set (the step wins for
  a filter both name). The step says them as chips under its title, and its words, numbers and read aloud follow them.
  A filter that asks the source is left out. On such a step a press on a bar traces the number instead of filtering,
  since the step holds its filters as the agent set them. Present has no filter bar, so each slide lists every filter
  it is drawn under. `dc check` and `dc look` draw each step under them too.
- **A step value the data doesn't take** (a region written "Europe" where the data says "EU") is never shown as on: the
  step warns in the filter bar's words ("Region: No longer available"), its numbers are the page's default for that
  filter (everything, with no default), an export's header says the same, and `dc check` reports it. When the rows fell back to the filter's default the
  warning names it ("Region: No longer available, showing EU"). `dc check` says nothing about a step value when the
  source to find it in has no rows yet, since that is reported on its own.
- **A filter's own default the data doesn't take** is handled the same way: its chip and an export's header say "No
  longer available" rather than naming it, the numbers are everything, and `dc check` reports it when the source has rows.
- **Present is for looking.** Pressing a number or a part's ⋯ in Present opens nothing under the stage; Esc leaves.
- **The choice of view is kept** per page and surface (host storage). A page with no story still opens its Story tab and
  says "No story yet. Ask the agent to write one." with an Ask the agent button.

## Edge cases

- Present before the numbers are in: the button is off ("Present is ready when the numbers have loaded.") and a rail
  opened straight to Present starts when they arrive. A page with nothing to show says "Nothing to present yet."
- The agent writes the page while Present is up: the slide follows, held inside the new sequence; if nothing is left,
  Present ends with that sentence.
- The agent removes the story while the Story view is up: the empty screen appears.
- A page that can't be drawn (a broken data.json) or has no layout: the Story view is not offered in place of the
  screen that says why; Present and Read aloud are off.

## What is not here yet

- **A design system's palette on a data page.** No service route gives a data page its design system's copy, and the
  service doesn't link a data page to a system, so the page passes no system yet and uses the host theme (known issue).
- **Forcing light or dark** from `data.json` `appearance`, and a Light, Dark, Follow control (Phase 5).
