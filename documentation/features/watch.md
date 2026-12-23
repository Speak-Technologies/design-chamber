# Watching the agent build

Status: Phase 5 (`documentation/specs/phase-5-watch.md`). Watching plays the agent's saves back step by step on a
whiteboard, a canvas wall and a data page. A single page design (`kind: "page"`) and a design system keep today's
build strip with no pointer and no playback.

## What it shows

Nothing is streamed from the agent. Three things are real:

| Signal | Where it comes from | What it tells us | How exact |
|---|---|---|---|
| The tool call | The linked chat's session record, or that of its running helper chat | The agent is writing `screens/checkout.html` right now | Only which file. Nothing inside it. Absent for a shell command and on older hosts |
| A save | The service's file watcher, about a quarter of a second after the write | A file changed | Exact, after the fact |
| What the save changed | The new file compared with the last one the view read | What is new in this save | Exact. The order is ours, the content is the agent's |

- **Right now** the pointer goes to the screen whose file the tool call names. A board or a data page is one file, so
  there is no place to point at yet: the bar shows the strip's words and the pointer waits.
- **On each save** what is new appears step by step. The file is already complete on disk, and the view's data is
  complete the moment the save lands. Only the drawing waits. A save with many changes plays longer.
- The words "live" and "real time" are not used for the playback.

## The bar

There is one bar, never two. On a whiteboard, a canvas wall and a data page it takes the build strip's place: the
same pill, at the top centre over the wall, with the playback controls added. A page design and a design system keep
the strip.

The full bar sits on the full-screen page. The **short bar** takes over in the rail, on a phone and on a page
narrower than 760 px: it keeps the words, Pause or Play, and puts speed, Skip to end and Stop watching under the
⋯ button. At 320 px the count wraps out of sight before the words are cut.

| State | Words | Controls |
|---|---|---|
| Agent working, nothing to play | Today's strip words (`Writing checkout.html`, `The agent is working`, elapsed time) | Stop watching (in ⋯) |
| Playing a save | `Pass 2: Adding a note`, `5 of 10`, a thin progress line | Pause, 1× or 2×, Skip to end, Stop watching |
| Paused | `Paused. 12 changes waiting`, adding `The agent has finished.` once the turn is over (short bar: `Paused. 12 waiting`) | Play, 1× or 2×, Skip to end, Stop watching |
| Agent asks, needs an OK, failed or offline | Today's strip words and buttons win (`Open chat`, `Dismiss`) | Playback goes on behind them |
| Turn over and playback done | `Finished. 24 items added` (or `Finished`), for 8 seconds, staying while hovered or focused | Watch again |
| Off | Today's strip | Watch (while the agent is working or writing) |
| Just turned off | `Watching is off. New work just appears.` for 6 seconds | Turn watching on |

- `Pass 2` shows only from the second save of a turn. A turn with one save says `Adding a note`, or `Adding the
  Checkout screen`, and so on.
- **Stop watching** turns watching off for every item until it is turned on again from the bar or from **Settings → While
  the agent works → Watch the agent build**. The Settings description is "A pointer marked Agent goes to each new thing
  as it appears. When this is off, new work just appears."
- Watching is **on by default at 1×**, on every surface and device. The choice is kept on this computer in the host's
  storage (key `watch`), shared by the rail and the page, and each view reads it when it opens an item.
- **Pause** pauses the picture, never the agent. Its tooltip says "The agent keeps working."
- **Skip to end** shows everything saved so far. A later save plays again. Turning watching off during playback also
  shows everything waiting at once.
- **Watch again** plays this turn's additions once more from memory. It is not there after the item is closed, when
  something is still playing, or when the turn added nothing to hold. It leaves what the user changed, picked, is
  typing in, or has open in place. At most 400 steps are kept for it.
- The bar's status region for screen readers says one sentence per save, such as "The agent added 2 sections and 8 notes.", and one when
  the turn's playback ends. It never speaks on every step.

## The pointer and the ring

- A pointer labelled **Agent** moves to each step's place. The label is our word, not the agent's text. The new item
  appears there with a ring that fades. At most 12 rings stand at once.
- On a canvas, while the tool call names a screen file on the open wall, the pointer waits beside that screen's name
  until a save lands. On a board or a data page the pointer has no place to wait at yet; the bar keeps the strip's words.
- There is one pointer, even when the agent uses helper chats. `pickTool` picks the linked chat's own `edit` or
  `write` call first, then the newest running child chat's. Other chats are ignored. The target is only compared with
  the item's own file names. It is never opened and never treated as a path.
- When the place is off screen, the camera does not move. A small button at that edge says **Agent is over here** and
  takes the camera there when pressed. It is the only part of the pointer that can be focused or read out.
- The pointer and rings are drawn over the wall, outside every design frame. They are `aria-hidden` and take no
  clicks.
- **The camera is the user's.** It moves by itself in one case only: the item was empty when the turn began. Then each
  save fits the page once, before its first step. The first press, wheel turn, key or edit by the user ends that for
  the rest of the turn.

## What each save plays

| | Board | Canvas | Data page |
|---|---|---|---|
| One step is | A section, note, shape, picture, arrow, mind map or other item | One screen at one size on the wall | One part: a number, chart, table, heading, text or other part |
| Order in a save | Sections first, then what is in them (top to bottom, left to right), loose items, arrows last | The first size of every new screen in list order, then the other sizes; drawings and new notes at the end | Layout order |
| Before its step | Not drawn | The board's frame with today's placeholder | A dashed box in its place, with no title, inert |
| Appears by | A fade ring | Fades in once its frame is ready | Numbers fade, charts wipe in, table rows follow one another (first 10) |
| Changed, not new | New look at once; the pointer and ring visit it | Reloads as today; the pointer and ring visit it | New look at once; the pointer and ring visit it |
| Removed | Gone at once. The bar says `Removed 3 items` | As today | As today |
| Bar words | `Adding a section`, `Adding a note`, `Adding an arrow`, `Adding a picture`, `Adding a mind map` | `Adding the Checkout screen`, `Adding Checkout, Phone`, `Adding notes to the canvas` | `Adding the Revenue number`, `Drawing Revenue by region`, `Adding the Revenue table`, `Adding a heading`, `Adding text` |

- A set of steps from one save is numbered `s<save>-<n>`. An arrow's step comes after both of its ends. Nothing comes
  before the section or group that holds it. A new mind map is one step; topics added to an existing map are one step
  per parent topic. A new group has no step of its own until it holds a new thing, unless it was made of items already
  there.
- Only the board page on show plays. Additions to another page appear at once and count in the notice as today.
- Only what you can see change is played or counted. A board saved from an older copy, without the places Design
  Chamber had written, has no step for an item that is drawn where it was, at the size it was. A canvas size that is
  not on the wall (a flow or row shows one) has no step.
- The board's notice says "added" for new items. On the page it sits above the toolbar while the agent works, so it
  covers neither the top of the board nor the bar and the Kept button under it.
- On a canvas, only screens on the open wall play. A screen listed with no file written yet has no step. Drawings and
  notes the agent adds to the canvas are not played one by one: they are all there as soon as the save lands, and the
  playback ends with one step, "Adding notes to the canvas". Drawings you made yourself are never held. The canvas's
  notice about the agent's drawings also sits above the toolbar, on the page as in the rail, so it covers nothing of the
  bar or the Kept button.
- On a data page the plan decides the order, so every held part already has its box. A `data.json` that can't be read
  keeps today's behaviour, and nothing plays. A part already on screen, one the user is in (focus, an open comment, a
  trace), or one holding the user's own change is never held.
- A step waits for its content (a frame that is ready, a part's numbers) for at most 3 seconds, then shows what is
  there. A paused, missing or failed frame is shown as it is.
- A board page where over 80% of the items are gone and as many are new is one note, `Redrew the page`, with no
  playback.
- Reaching for a held item through Find, Layers, a link, the outline, a search or an edit shows it at once. On a board
  a held item is left out of drawing, hit tests, marquee selection and Select all. On a canvas a held board is still
  counted in the frame budget; playback never loads a frame the budget would not. Typing in an item the agent changes
  is never held.

### Pace at 1×

- One step takes between 250 ms and 1.2 s: 45% travel, 25% arrival, then still. 2× halves every time.
- One save plays for at most 12 seconds. Over 48 steps in a save, neighbours in the same section share a step.
- A save that arrives during playback joins the queue. The queue is regrouped when it would put the picture more than
  20 seconds behind the file, so nothing is dropped. Paused time counts towards nothing, and a paused queue is
  regrouped to 96 steps.
- Once the turn is over, at most 8 seconds of playback are left to play.

## Your own edits

- The user can work anywhere during playback. Nothing they made is held back or hidden. Their own change shows at
  once, in the view that made it and in any other view of the same item.
- The view's data is always complete: export, `dc look` and checks, Present, Story, save, Find, Layers, comments and
  the accessible outline all see everything the moment it is saved.
- On a data page, Story view holds nothing and the bar still shows. Present and the Story view use the whole page.
  Changing view shows everything at once. On a canvas, Present, Play, compare and an old version hold nothing. On a
  board, Present shows everything.

## Your edits stay while the turn runs

While a turn runs, a hand edit the user makes wins over the agent's saves. After the turn ends, the normal rules come
back: the agent's later write wins, with **Use mine** as in Phase 4. Only this turn's edits are held, because the
agent cannot have known about them.

Two plain limits. Only edits made while the agent is working are protected. And an edit to a card or a row is often not
put back: it is listed in Kept, with a copy in Versions.

- **Boards and a canvas's `drawings.json`.** What is held is what the user wants of each thing: the last value of
  each key they set, where they put it, the cells they wrote, what they removed. The agent's new items stay. A save
  made from an older copy still gets the user's values wherever they have a place. A change that no longer has a
  place is listed as lost.
- **Screens (`screens/*.html`, `index.html`), stylesheets and `tokens.css`.** One value at a time: a piece of text, an
  attribute, a style declaration or a token. It goes back only where its place is certain from the page's
  structure (its own card, part or rule, never the characters around it), and only over one of the user's earlier values. In a list of like cards or rows it goes back only
  while the row still has its own name, one the user didn't change; if not, it is listed as lost, with its copy in Versions. Everything else in the file is the agent's. When the agent
  wrote something newer in that place, the agent's value stays and the user's is listed as lost. Undo of a hand edit
  during the turn is held too, as the user's last word.
- **A data page's `data.json`.** Hand edits by part id and key: title, text, summary, hidden, how the part is shown,
  the page's appearance, and the order of the parts. Each goes back only over one of the user's earlier values.
  Datasets, formulas, filters and everything else in the file are never touched.
- **Rows typed into a data page** (`saved/<dataset>.json`), by row and column: a row the user added or deleted, and the
  cells they changed.
- **Not protected on purpose:** the screen list and sizes in `design.json` (the agent's later write wins, as in Phase
  2), deleted screens, source files, and `layout.json` (the agent never writes it). Edits made between turns are not
  protected either.

When an agent save would overwrite a held change, the guard puts the user's change back before the save reaches the
view: the watcher waits up to 1.5 seconds for it. A slower put-back sends its own `files` event as the user's when it
lands, so no view stays on the old copy. The guard's write is recorded as our own, so it never comes back as the
agent's.

- Held changes are kept in `<item>/.chamber/held.json`, so a service restart keeps them. Up to 500 edits and 1 MB per item
  are held. Past that the oldest go, `dropped` turns true, and the list says "Some earlier changes are no longer
  protected."
- The first put-back of a turn takes a version first. Before the guard writes over a file, Versions also gets the file
  as the user last saved it, once per content. The same when a change has no place in the agent's file any more (a cell
  of a table the agent reshaped), or the file does not open: Versions has the user's words, also when the user saved
  again on top of the agent's save. With no linked chat, a turn is taken to run until 2 minutes after the
  agent's last save.
- At the end of a turn, the guard makes a last check, the turn version is taken, and `held.json` is emptied. If the
  turn stopped without an event, its held edits end at the next turn start or after 30 minutes.
- At most 20 put-backs per item per turn. After that the guard stops for that turn, `stopped` turns true, and the
  list says "The agent keeps saving over your changes, so Design Chamber stopped putting them back for now. Your
  earlier versions are in Versions." Dismissing that message does not restart the guard; the turn's end does.
- A put-back that fails is tried again a few times, then it and what it held are listed as lost.
- On a Mac, the system also reports files written shortly before Design Chamber began watching. Those are not taken for
  saves of the agent's.
- A protected file caught half written is looked at again until it is whole, within the same 1.5 seconds, so no view is
  told of it before the user's change is back.
- A board file that does not open (half written, gone, or of a newer build) is left as it is. During the turn nothing is
  said, as the agent may be half way. If it still doesn't open at the turn's end, the held changes are listed as lost.

### The kept list

When there is anything to say, a small button hangs under the bar. It reads `Kept 2 of your changes`, `Kept 2 of your
changes, couldn't keep 1`, `Couldn't keep 1 of your changes`, `N of your changes to check` past 100 entries, or `Some
of your changes aren't protected` when only the stopped or dropped message applies. Its tone is a warning when
something is lost or no longer protected.

Opening it shows **Your changes**: a side sheet on a page, a bottom sheet in the rail and on a phone. The list stays
after the turn ends, until the user dismisses it or the next turn starts. It holds:

- The stopped message, the dropped message, and this note with any line that can use the agent's version: "Use the
  agent's replaces your change. Undo won't bring it back, but earlier copies are in Versions."
- One line per thing. Kept: `Kept your change to "Buy milk" on Main.` Lost: `Your change to "Buy milk" on Main
  couldn't be kept: that part was rewritten or removed.` Something you removed reads `You removed "Buy milk" on Main,
  so it stays removed.` A line whose swap is not available here says "The agent's
  version can't be swapped in from here."
- **Use the agent's** on a kept line, **Open Versions** on a lost line where the view has Versions (the board and the
  canvas do; on a data page the line says "Your earlier versions are in Versions."), **Dismiss**, and **Dismiss all**
  in the foot.
- Past 100 entries the rest are counted: "N more changes aren't shown here."

**Use the agent's** replaces the user's change with the agent's version as one user edit. A version holding the
user's words is taken first. It has no Undo, and the list says so before it is pressed. After the press the drawer
says "Now using the agent's. Undo won't bring yours back; look in Versions." If it was the last line the drawer stays
open with that sentence, then the button under the bar goes when the drawer closes. The line leaves the held changes
and the list. An error shows on the line ("That part has changed since." for a conflict that moved the words, or the
service's sentence). A second press of the same button is ignored, and focus lands on the line, not on one of its
buttons. If the list can't be read, it says "This list may be out of date." with the reason and **Try again**,
keeping what was last read. A missing line is 404; an item of a newer type answers 409 from both routes.

Known gaps in the board guard are logged in [known-issues.md](../known-issues.md): KI-591 (a note in a hidden inner
section, dragged before the outer new section appears, is saved in the outer section), KI-596 and KI-597 (a lost change
is not in Versions after a service restart, or once the guard has stopped for the turn) and KI-598 (no line for a broken
board with no linked chat).

## When nothing is held

Everything shows at once, with no playback, when: watching is off; the frame or window is hidden (and nothing plays
on return); the first load of an item; a restored version; the user's own edit from this or another view; an old
version, compare or Present is on show; the feed was reset; the linked chat is known to be idle. A save made more
than 5 seconds after the linked chat went idle is not the agent at work and just appears. Returning from another tab
shows at once what was saved while away.

## Edge cases

- **Two windows open** (rail and page). Each plays by itself. A setting changed in one is read by the other the next
  time it opens an item. Edits in one count as the user's in both.
- **A save half written.** A board waits 1.5 seconds as today, and nothing plays until a good read.
- **Reordered items with no other change.** No step.
- **All ids changed.** Over 80% of a page's items gone and as many new: one step, `Redrew the page`, no playback.
- **User deletes a section with held items.** They are released first, then deleted. Undo brings all back.
- **User undoes the agent's change while paused.** The notice waits, so the change is released first through Skip.
- **Turn ends while paused.** It stays paused and says `Paused. The agent has finished. 12 changes waiting`.
- **Theme switch, resize, drawer opening mid-step.** Pointer and ring boxes are asked for again on the view's next
  frame.
- **Service restarts.** The feed resets and everything shows. Held edits come back from `held.json`.
- **Item deleted, root changed.** The player is disposed; `held.json` goes with the folder.
- **Host without the session tool, or no project.** Playback works from files alone. There is no pointer waiting by
  a screen.
- **A newer item type.** Both kept routes answer 409; the view is the inert card, with no bar.
- **An older Design Chamber opens the folder.** It ignores `.chamber/held.json`. Nothing else is new on disk.
- **Copy to another computer mid-turn.** A `held.json` older than 30 minutes, or with no turn running, is emptied,
  never applied.
- **Reduced motion.** Steps keep their pace. The pointer jumps, items appear with no fade, wipe or growth, the ring is
  drawn still for 1.6 seconds, and the camera does not slide.
- **Forced colours.** The pointer, label and edge button use `Highlight` and `HighlightText`; the ring is an outline
  in `Highlight`; the progress line and dot use `Highlight`.

## Limits and safety

- A 3,000 item board in one save plays in at most 48 steps and 12 seconds. 80 data parts play in at most 48 steps.
- The guard with nothing held costs a map lookup per flush. A 5 MB board takes under 400 ms for a merge and one write.
  The guard never writes when the hash changed, never writes outside the item, and stops at 20 put-backs.
- No new iframe, sandbox, CSP or bridge message. The bar and pointer are our DOM outside the design frame. The service
  routes `GET /designs/:slug/kept` and `POST /designs/:slug/kept` check the token, the slug and containment like the
  rest. Kept text is never sent to the agent by this feature; the hand-edit ledger already tells the agent about the
  user's edits, quoted and capped.
- `held.json` is validated on read: files come from a fixed list of names inside the item, text only, capped. A link,
  a file over its size or a file that can't be parsed is left alone.

## Where the code is

- Pure rules: `src/shared/watch/` (`types.ts`, `board-steps.ts`, `canvas-steps.ts`, `data-steps.ts`, `pace.ts`).
- Player and choice: `src/guest/watch/player.ts`, `src/guest/watch/prefs.ts`; activity in
  `src/guest/build-activity.ts`.
- Bar, pointer and kept list: `src/ui/model/watch-bar-model.ts`, `src/ui/model/watch-pointer-model.ts`,
  `src/ui/model/kept-model.ts`, `src/ui/components/watch-bar.ts`, `src/ui/components/watch-pointer.ts`,
  `src/ui/components/kept-list.ts`; styles in `src/ui/styles/watch.css`, `watch-canvas.css` and `kept.css`.
- Views: `src/ui/whiteboard/watch.ts` and `src/ui/wall/feature-watch.ts`, `src/ui/data/watch.ts`.
- Service: `src/service/guard/` (`guard.ts`, `held-file.ts`, `board-adapter.ts`, `text-adapter.ts`, `data-adapter.ts`,
  `owned.ts`), `src/service/routes/kept.ts`, `src/service/turn-events.ts`, `src/service/watch.ts`.
- Tests: `test/shared/watch/`, `test/guest/watch/player.test.ts`, `test/ui/watch-bar-model.test.ts`,
  `test/ui/kept-model.test.ts`, `test/guest/whiteboard/watch.test.ts`, `test/service/guard/`,
  `test/service/kept-routes.test.ts`, and screens `test/ui/visual/scenarios/watch-bar.mjs`, `watch-board.mjs`,
  `watch-canvas.mjs`, `watch-data.mjs` and `kept.mjs`.

## Not built

- No stream from the agent, no progress tool for it to call, and no guess at the number of passes.
- No playback inside one screen block by block.
- No old look kept for a changed item until its step arrives.
- No pointer per helper chat, no pointer in the library list or Work Status, and no sound.
- No replay of older turns. Versions and compare do that.
- No protection for edits made between turns beyond the Phase 4 rules.
