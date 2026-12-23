# Watch the agent build

Status: spec, 22 December 2026. Not built. Size L, risk surface (the guard in part 5 writes the user's files).
Asked for by the owner in `docs/BRIEF.md` (Phase 5: "watching the agent build a design live as it writes the files") and
shown to the owner as three mockups: a board, a canvas and a data page.

Built on `dev` **after** `feat/canvas-tools`, `feat/rail-full` and `feat/whiteboard-extras` are merged. Line numbers are left
out because those branches move them; names were checked on `origin/dev` (1aba6611) and on the three branches. New files are
marked "new".

---

# 1. What can honestly be shown

Nothing streams from the agent to us. We have three real signals:

| Signal | Where it comes from | What it tells us | How exact |
|---|---|---|---|
| **The tool call** | The host's session record, `tool: { name, target }`, read today by `watchBuildActivity` (`src/guest/build-activity.ts`) | The agent is writing `screens/checkout.html` **right now** | Live, but only which file. Nothing inside it. Absent for a shell command and on older hosts |
| **A save** | The service's file watcher, about 0.3 s after the write | A file changed | Exact, but after the fact |
| **What the save changed** | We compare the file with what we had: `diffBoards` for a board, the screen list for a canvas, part ids for a data page | These 8 notes and 2 arrows are new | Exact. **Not** the order the agent thought of them |

So the feature is two things, and the words on screen must keep them apart:

1. **Now**: the pointer goes to the screen whose file the agent is writing. This is live. On a board or a data page everything is in
   one file, so there is no live place to point at; the bar says "The agent is writing" and the pointer waits.
2. **Each save, played back**: when a save lands, what is new in it appears step by step, a few seconds behind the file. The
   order is ours (part 3), the content is the agent's.

A save with 40 notes becomes a 12 second playback. An agent that saves once gives one playback; one that saves in passes gives
several. That is why the agent's rules ask for passes (task B4).

**Changed from the mockups**, because the data can't support it:

| Mockup | Built as | Why |
|---|---|---|
| "Pass 2 of 3" | "Pass 2" | Nobody knows how many saves are left |
| "3 of 8" for the whole build | "3 of 8" for this save | The same |
| A screen lands, then its form fills in | A screen lands. It is updated again if the agent saves it again | One file, one save |
| Dashed boxes on a data page from the start | Dashed boxes once a save holds the layout | Before that we don't know the parts |

The words "live" and "real time" are not used for the playback anywhere in the interface or docs.

---

# 2. What the user sees

## The bar

Today's build strip grows controls. There is one bar, never two. It sits where the strip sits (over the wall, top centre)
and is new on whiteboards and data pages, which have no strip today.

| State | Text | Controls |
|---|---|---|
| Agent working, nothing to play | Today's strip words ("Writing checkout.html", "The agent is working", elapsed time) | Stop watching (in ⋯) |
| Playing a save | "Pass 2: Adding a note", "5 of 10", thin progress line | Pause, 1× / 2×, Skip to end, Stop watching |
| Paused | "Paused. 12 changes waiting" | Play, 1× / 2×, Skip to end, Stop watching |
| Agent asks, needs an OK, failed, offline | Today's words and buttons win over the playback's. Playback goes on behind | Open chat, Dismiss as today |
| Turn over, playback done | "Finished. 24 items added" (8 seconds; stays while hovered or focused) | Watch again |
| Off | Today's strip | "Watch" |
| Just turned off | "Watching is off. New work just appears." (6 seconds) | Turn watching on |

- "Pass 2" only shows from the second save of a turn. A turn with one save just says "Adding a note".
- **Stop watching** turns it off for every item, until turned on again from the bar or **Settings, Watch the agent build**.
- **Skip to end** shows everything saved so far. A later save plays again.
- **Pause** pauses the picture, never the agent. The tooltip says so: "The agent keeps working."
- **Watch again** plays this turn's additions once more, from memory. Not available after the item is closed.

## The pointer and the glow

- A pointer labelled **Agent** moves to each step's place. The new item appears there with a ring that fades.
- A screen being written (the tool call) holds the pointer beside its label until the save lands.
- One pointer, even when the agent uses helper agents (part 4, "helpers").
- The place is off screen: no camera move. A small button at that edge says "Agent is over here" and takes you there.
- **The camera is the user's.** It moves by itself in one case: the item was empty when the turn began. Then each save fits the page
  once, before its first step. The first pan, zoom, selection or edit by the user ends that for the turn.

## Per type

| | Board | Canvas | Data page |
|---|---|---|---|
| One step is | A section, note, shape, picture, arrow or mind map | One screen at one size | One part (number, chart, table) |
| Order in a save | Sections first, then what is in them (top to bottom, left to right), loose items, arrows last | First size of every new screen in list order, then the other sizes | Layout order |
| Before its step | Not drawn | The board's frame with today's placeholder | A dashed box in its place, with no title |
| Appears by | Fade ring | Fade in once the frame is ready | Numbers fade, charts wipe in, table rows follow one another (first 10) |
| Changed, not new | New look at once; pointer and ring visit it | Reloads as today; pointer and ring visit it | New look at once; pointer and ring visit it |
| Removed | Gone at once. The bar says "Removed 3 items" | As today | As today |
| Bar words | "Adding a section / note / arrow / picture / mind map" | "Adding the Checkout screen", "Adding Checkout, Phone" | "Adding the Revenue number", "Drawing Revenue by region", "Adding a table" |

A single web page (`kind: page`) has nothing to step through: it keeps today's strip, with no pointer. So do design systems.
Drawings and notes the agent adds to a canvas are one step, "Adding notes to the canvas", without a hold.

## Your own edits

- You can work anywhere, during playback too. Nothing you made is ever held back or hidden.
- **What you edit while the agent works stays.** If the agent then saves an older copy over it, Design Chamber puts yours back and
  the bar says "Kept 2 of your changes", with a list: each line has **Use the agent's**.
- If the agent rewrote or removed the part so yours no longer has a place, the line says so: "Your change to the headline on
  Home couldn't be kept: that part was rewritten.", with **Open Versions**.
- When the turn is over, normal rules come back (part 5).

## Defaults

On, 1×, on every surface and device. The choice is kept on this computer for all items, shared by the rail and the page.

---

# 3. Order and timing

All of this is pure code in `src/shared/watch/` (new), with no clock and no DOM, so it can be tested.

## Steps

```
WatchStep = {
  id: string                     // "s<save>-<n>"
  kind: 'add' | 'change' | 'remove' | 'note'
  hold: string[]                 // what stays hidden until this step (item ids, board keys, part ids); [] = nothing
  at: string[]                   // what the pointer visits (ids; the view turns them into a box); [] = pointer waits
  words: { key: WatchWord, name: string | null, count: number }
}
```

- `boardSteps(before, after, diff, pageId)`, `canvasSteps(before, after, files)` and `dataSteps(before, after)` return `WatchStep[]`.
- Only the board page on show plays. Another page's additions are shown at once, and counted in the notice as today.
- An arrow's step comes after both of its ends. An item in a held group or section never comes before it.
- A new mind map is one step. Topics added to an existing map are one step per parent topic.

## Pace

| Name | Value | Meaning |
|---|---|---|
| `STEP_MS` | 1,200 | One step at 1×: 45% travel, 25% arrive, the rest still |
| `STEP_MIN_MS` | 250 | Never faster at 1× (125 at 2×) |
| `SAVE_MS_MAX` | 12,000 | The longest one save plays at 1× |
| `SAVE_STEPS_MAX` | 48 | More than this and neighbours in the same section share a step |
| `BEHIND_MS_MAX` | 20,000 | The furthest the picture may be behind the file at 1× |
| `TURN_TAIL_MS_MAX` | 8,000 | What may be left to play once the turn is over |

- Step time = `clamp(SAVE_MS_MAX / steps, STEP_MIN_MS, STEP_MS)`.
- A save arriving during playback joins the queue. Over `BEHIND_MS_MAX`, the queue is regrouped to fit. Nothing is dropped: it shows
  in bigger steps.
- 2× halves everything. Paused time counts towards nothing; the waiting queue is regrouped to 96 steps.
- **A step waits for its content** (a frame `ready`, a part's numbers) for at most 3 seconds, then shows whatever is there.

## The player

`createWatchPlayer({ timers, onChange, onStep, onRelease })` in `src/guest/watch/player.ts` (new). Methods: `add(steps)`, `pause`, `play`,
`speed`, `skip`, `release(ids)`, `replay`, `turn('started' | 'ended')`, `state()`, `dispose`.

**The one rule every task keeps: the data is always complete; only the drawing waits.** The doc, the store, undo, saving, export, Find,
Layers, comments, checks and the accessible outline see everything the moment it is saved. The player owns only a set of held ids.
Any bug or thrown error in it must end in `release everything`, never in missing content.

## When nothing is held

Everything shows at once, without playback, when: watching is off; the frame or window is hidden (and nothing plays on return);
the first load of an item; a restored version; the user's own edit, from this view or another (`origin: 'user'`); an old version, compare or
Present is on show; the feed was reset; the linked chat is known to be idle (someone else's program wrote the file).

---

# 4. How each part plugs in

**Data flow:** agent saves → watcher (0.25 s) → guard puts the user's changes back if needed → `files` event → view reads and compares →
steps → player → held ids and pointer.

## Activity for every type

- `watchBuildActivity` takes `detail: DesignDetailResponse` today. It changes to a small source: `() => { sessionId, projectDirectory,
  pending, created, screensWritten, screensTotal, isCanvas } | null`. The wall passes what it does now; boards and data pages pass their library summary.
- **Helpers.** `pickTool(sessions, linkedId)` (new, pure): the linked chat's own `edit` or `write`; else, when it is waiting on a helper, the
  newest running child (`parentId`) whose tool is `edit` or `write`; else null. Depth 1.
- The target goes through `readSessionTool` and `toolPath`, unchanged. It is matched to a screen's file and is never opened.

## Board

- `openBoardDoc` gains `onForeign?({ before, after, diff })`, called for a change that is not the user's, **before** listeners run, so
  the hold is in place before the first paint. No flash.
- `BoardView` gains `setHeld(ids)`. Scenes, placement and arrow routes are built for the whole page as now, so nothing shifts later.
  Held ids are left out of painting, hit testing, marquee and Select all. Changing the set redraws only the boxes of the ids that changed.
- This is not the `hidden` key of `src/shared/board/visible.ts`. Held is never written, exported or sent.
- Reaching for a held item shows it at once: from Find, Layers, a link, the outline, or an edit that touches it or what holds it.
- The "agent changed N items" notice waits until playback ends, then shows with its Undo. It says "added" for new items. While the agent works it sits above the toolbar on the page too, so it covers neither the top of the board nor the bar and the Kept button under it. A clash is never delayed.
- Only what can be seen is played or counted: a canvas size that is not on the wall (a flow or row shows one) has no step, and a save that only drops the places Design Chamber had written, with everything drawn where it was, is no change.

## Canvas

- `BoardSet` gains `setHeld(keys)`: the frame loads at its normal turn under the live budget, behind the placeholder. Release fades it in.
- A held board counts in the live budget like any other. Playback never loads a frame the budget would not load.
- A paused ("Not loaded") board is released as it is.
- `feature-build-strip.ts` keeps the watcher and `buildActivityFor`; the strip is replaced by the bar. The ring (`markRecent`) stays as the glow.

## Data page

- `planDataView` stays complete and in place. A held part's card is swapped for a dashed box of the same rectangle.
- Steps come from comparing the last good definition with the new one by part id. A `data.json` that can't be read keeps today's behaviour, and nothing plays.
- Story view: nothing is held; the bar still shows. Going back to Dashboard releases everything.

## Bar and pointer

- `mountWatchBar(host, options)`, `mountWatchPointer(host, { boxOf })` (new). `boxOf(ids)` returns a screen rectangle or null; each view supplies it.
- Pointer and ring are DOM elements moved with `transform` and `opacity` only. They read positions from the view's own frame callback (`onFrame`,
  `follow`), never from a loop of their own. `aria-hidden`, `pointer-events: none`.
- Host tokens only: pointer and ring `--oc-primary` with `--oc-primary-fg` text; bar surfaces as `.dc-build` today. Forced colours: `Highlight`.
- **Rail:** short words, Pause, and a ⋯ menu with speed, Skip to end, Stop watching. At 320 px the count gives way first, then the words.
  With a docked drawer the bar stays with the wall above it.
- **Phone:** the rail's bar with 44 px targets. No other difference.

## Reduced motion

Steps keep their pace. The pointer jumps, items appear with no fade, wipe or growth, the ring is drawn still for 1.6 s, and the camera does not slide.

## Screen readers and keys

- The live region says one sentence per save ("The agent added 2 sections and 8 notes.") and one at the end. Never one per step.
- The bar is a labelled group before the wall in Tab order, as the strip is. No new single-key shortcut.
- A control that disappears while focused (Skip at the end) hands focus to the next control, or to the wall.

---

# 5. The guard: your edits stay

## The rule

Today, on a clash, the agent's later write wins for text, colour and deletions, with **Use mine** (owner, Phase 4). An agent that rewrites a
file from memory can also drop a note the user just added. The mockups promise more. So:

> **While a turn runs**, what the user changed during that turn wins over the agent's saves, every time, and each case is listed with
> "Use the agent's". **When the turn ends**, that protection ends and the Phase 4 rules apply again.

Only this turn's edits, because the agent can't have known about them. After it, the user's next message may well ask for that very thing
to change, and Design Chamber must not fight it. Without a linked chat, the "turn" is: until 2 minutes after the agent's last save.

## How

`src/service/guard/` (new). One guard, one adapter per kind of file.

```
GuardAdapter<Edit> = {
  files: (rel) => boolean                      // which files it protects
  fold: (held: Edit[], next: Edit) => Edit[]   // later edits to the same thing join the first
  apply: (theirs: string, held: Edit[]) => { text: string | null, kept: KeptDraft[], lost: KeptDraft[] }   // pure; null = nothing to do
}
```

1. **Note.** After a user's save succeeds while a turn runs, the board store and the edit pipeline call `guard.note(slug, edit)`.
2. **Hold.** Kept in `<item>/.chamber/held.json`, so a service stopped for being idle still knows. At most 500 edits and 1 MB per item;
   past that the oldest go, `dropped` turns true, and the list says "Some earlier changes are no longer protected."
3. **Check.** In `flushSlug` (`src/service/watch.ts`), after `dropEchoes` and before the event goes out, `await guard.settle(slug, files)`, at most
   1.5 s. With nothing held it returns at once. A held file that is only half written is looked at again within that time. This is what keeps the agent's older copy from flashing on screen. Slower than
   that: the event goes out, and the put-back sends its own `files` event (`origin: 'user'`) when it lands, so no view stays on the old copy.
4. **Put back.** On the item's versions chain: read, `apply`, compare the hash, write to a temp file, rename. The write is recorded as our own
   (`recordOwnWrite`), so it never comes back as the agent's. The first put-back of a turn takes a version first, through `versions.userEdit`.
   Before it writes, Versions also gets the file as the user last saved it, once per content (`keepLastSave`): the way back if a merge is ever wrong.
   The same when it can't write: a change has no place in the agent's file, or the file does not open. What is held for a file that still doesn't open at **Finish** is lost.
   That content is in memory, so after a restart it is there again from the user's next save on.
5. **Tell.** A `kept` change event; the views read the list.
6. **Finish.** On `turn-finished` or `turn-failed`: a last check, then the turn version, then `held.json` is emptied. The list stays until dismissed or
   the next turn starts. A stopped turn sends no event: held edits end at the next `turn-started` or after 30 minutes.

**Board adapter** (`board.json`, and a canvas's `drawings.json`): what is held is what the user wants of each thing, not their operations: the last value of
each key they set, where they put it, the cells they wrote, what they removed. `fold` reads that off the board after each save, with the earlier wants
met on it first, so a save on top of an agent's save nobody looked at settles with the user's last values. `apply` makes each want true in the agent's file, whichever copy it was
saved from, and touches nothing else: what the agent moved out of a page or topic before the user removed it, or put there since, stays. Then each want is checked
against the result, and one that isn't met is lost. With the wants goes one board, cut to the things in them (`Kit`), for what the agent's file lacks.
"Use the agent's" is `invertDiff(theirs, result)`.
The open board's own unsaved edits need the same answer, so `openBoardDoc` gains `keepMine?: () => boolean`: true during a turn, and a merge then applies `useMineOps` at once.

**Text adapter** (`screens/*.html`, `index.html`, stylesheets, `tokens.css`): each hand edit is one or more values, each held with every text it has had. Its place
in the agent's copy is found by structure (`src/shared/watch/place-splice.ts`), never by the characters around it: in repeated cards and rules those are the
same everywhere. A value belongs to a block: the smallest part of the page around it, or its CSS rule.

- **A rule is its selector.** The one rule with that selector in its scope (its media block) is the user's rule, whatever changed in it or beside it, and the
  value is found by its property.
- **The block stands there once, the same but for what the user holds.** With an id of its own, or as the only one of its tag in the body, it needs no more.
  One of several cards also needs two texts or attributes that no other has and the user didn't type, or one of those with everything in the same parent unchanged. In a
  long list or table one is also enough when the eight rows before it and the eight after it (or the end of the list) are the ones it stood between, whole, and at
  least eight of them differ.
- **The agent changed the block, but its home is there:** the nearest part around the value with a name of its own (a tag with a class or an id, or the only one of
  its tag, such as `nav`). More than half of its other texts and attributes still stand, and a part next to it is the same; with exactly half, both are. In it the
  smallest element with the value fits one place, and is the same one of its kind from either end, or beside one it was beside.
- **Or three of the block's texts** still name one block, and the value's own part stands in it once.
- **In a page, all of these also need the row to be the user's.** A value in one of several like parts (a card, a table row, a list item, a `dt` with its `dd`) goes
  back only when that part still has its own name: its first text, and a text or attribute that stands once in the file, starts with a word and not a number, and was
  not typed by the user. None of its own texts may stand in another part, and one of the two
  parts beside it is still there (or it is still the first or the last). Where the user's own value already stands somewhere in the agent's copy, it is not written a second time. A cell is known by its row. In a flat list the names right before and after the value must both be as the agent wrote them, and it is
  still as far from the start or the end of the list. A part whose class none of the others beside it shares is known by that class, but never a row, a list item, a pair or an
  `article`. Prices move from row to row, so a price alone never tells a row. A row whose name the user changed has nothing that tells it, unless another text of its
  own does: its values are listed.
- A name (a selector, a tag with its class) that stood twice in any copy seen while something is held names nothing for the rest of the turn. Those names are kept
  in `held.json` with the edits (`twins`).
- One place, and a text the value has had stands there: ours goes back. Our words are there already: nothing to do.
- No place, two places, or anything else in that place: **lost**. Never guess. A value that could have stood in two places once is not put back later in the turn.
- Our words are in the file but not in a place we know: nothing is written, and the user's last save goes to Versions.
- Every value of one edit must place, or the whole edit is lost.

**Data adapter**: the same over `data.json` by part id and key, and over `saved/<dataset>.json` (the rows the user types) by row id and column.
A row the user added goes back where it is missing, one they deleted goes out while it is as they saw it, and of a changed row only the cells they changed go back.

**When both wrote the same place, the agent's stays.** The guard puts a user's value back only over a text the user has already written over. Anything else there is
the agent's own new work: it is not touched, the user's value is listed as lost, and Versions has their file with it.

**Not protected, on purpose:** the screen list (`design.json`: the agent's later write wins, owner, Phase 2), deleted screens, and source files. `layout.json` is
ours alone, so the agent never touches positions.

**Never a fight.** At most 20 put-backs per item per turn. Then the guard stops for that turn, `stopped` turns true, and the list says
"The agent keeps saving over your changes, so Design Chamber stopped putting them back for now. Your earlier versions are in Versions."

**The two flags** are about the turn, not one edit, so they are on the answer and not on an entry. Both can be true, also with no entries: the bar
then says "Some of your changes aren't protected". They are saved in `held.json`, and each sends one `kept` event when it turns true. They stay after the
turn ends, until **Dismiss all** or the next turn. Dismissing `stopped` clears the message only: the guard stays off until the turn ends.

## Shapes

```
KeptEntry = {
  id: string                                   // EDIT_ID_PATTERN
  at: IsoDate
  state: 'kept' | 'lost'
  what: { kind: 'item' | 'text' | 'style' | 'token' | 'part', where: string, words: string, removed?: true }   // our sentences' slots; cleaned, 80 characters at most; removed: "You removed …"
  canUseAgents: boolean
}
KeptResponse = {
  entries: KeptEntry[]                         // at most 100
  more: number                                 // how many were left out
  stopped: boolean                             // 20 put-backs reached: nothing more is put back this turn
  dropped: boolean                             // over 500 edits or 1 MB: the oldest are no longer protected
}
ChangeKind += 'kept'
```

| Route | Body and answer | Checks, in order |
|---|---|---|
| `GET /designs/:slug/kept` | `KeptResponse` | token → slug pattern → folder with `resolveInside` → a type this build knows, else 409 |
| `POST /designs/:slug/kept` | `{ id, action: 'use-agents' | 'dismiss' }` or `{ action: 'dismiss-all' }` → the new list | The same, then strict body keys. An unknown id: 404. The place has changed since: 409 "That part has changed since." |

"Use the agent's" is a user's edit: version first, `origin: 'user'`, in the hand-edit ledger, and no longer held.

---

# 6. Limits and speed

| Case | Target | How |
|---|---|---|
| A 3,000 item board, one save | 48 steps, 12 s; p95 frame under 16.7 ms on the page; one release under 8 ms | Scenes built once; a release only redraws its boxes |
| 12 live screens (rail 12 on a computer, 4 on a phone, as `rail-full` sets) | No extra frame, no extra reload | Hold is a cover over the board, not a frame change |
| 80 data parts | 48 steps; no second query | Swap of a card for a box |
| Pointer and ring | No layout, at most 12 rings at once | `transform` and `opacity` only |
| Memory | Steps hold ids and names only, at most 400 kept for Watch again | Oldest save dropped first |
| Guard with nothing held | Under 1 ms per flush | A map lookup |
| Guard on a 5 MB board | Under 400 ms | One parse, one rebase, one write |
| Panel bundle | At most 40 KB more | `PANEL_BUNDLE_MAX_BYTES` is raised only by the main agent, with the measured number |

---

# 7. Threats

| Threat | Answer |
|---|---|
| Agent text in the bar, the list or the pointer (titles, screen names) | `stripDisplayControls`, cut to 40 or 80 characters, `textContent` only. The pointer's label is always our word "Agent" |
| A tool target used as a path | Only compared with the item's own file names. Never opened, never sent to the service |
| An agent writes `held.json` itself to make us write something | Every field is validated on read. Files come from a fixed list of names inside that item, text only, capped. It could already write those same files, so it gains nothing |
| `held.json`, a screen or `board.json` is a link | `resolvePlainTarget`: refused for read and write, logged once |
| `Board.json` on Windows or macOS, backslashes | Names through `resolveInside` and `path-compare.ts`; writes use the name we know |
| The guard and the agent write at the same moment | Hash compared right before the rename. Changed: try again at the next flush, at most 3 times. A half-written file is left alone until it reads |
| An endless fight | Our write is our own echo; 20 put-backs per turn |
| A design's own script | No new iframe, no change to `sandbox`, CSP or feed, no new bridge message. The cover and pointer are ours, outside the frame |
| Token | Two new routes, checked in `http.ts` like the rest. Nothing new in a log but the slug and counts |
| Prompt injection | Kept entries are never sent to the agent by this feature. The hand-edit ledger already tells it, quoted and capped |

No new outbound request, no new permission, no new manifest key.

---

# 8. Edge cases

- **Save half written.** The board waits 1.5 s as today; nothing plays until a good read.
- **Agent rewrites the whole file but little changed.** Only real differences become steps. Reordered items with no other change: no step.
- **Ids all changed** (over 80% of a page's items gone and as many new): one step, "Redrew the page". No playback.
- **User types in an item the agent changes.** Never held. The guard and today's "being typed in" rules keep the words.
- **User deletes a section with held items.** They are released first, then deleted; Undo brings all back.
- **User undoes the agent's change while paused.** The notice waits, so release first through Skip.
- **Turn ends while paused.** Stays paused: "Paused. The agent has finished. 12 changes waiting".
- **Two windows open** (rail and page). Each plays by itself. A setting changed in one is read by the other the next time it opens an item. Edits in one count as the user's in both.
- **Theme switch, resize, drawer opening mid-step.** Boxes are asked for again on the view's next frame.
- **Service restarts.** The feed resets: everything shows. Held edits come back from `held.json`.
- **Item deleted, root changed.** Player disposed; `held.json` goes with the folder.
- **Host without `tool`, or no project.** Playback works from files alone; no live pointer.
- **Newer item type.** 409 from both routes; the view is the inert card, with no bar.
- **Older Design Chamber opens the folder.** `.chamber/held.json` is ignored; nothing else is new on disk.
- **No Chrome.** Not used here.
- **Copy to another computer mid-turn.** `held.json` is older than 30 minutes or no turn runs: emptied, never applied.

---

# 9. Not building

- A stream from the agent, or any "progress" tool for it to call. It would cost tokens on every step and still not say where inside a file.
- A guess at the number of passes.
- Playing the inside of a screen block by block: it would be theatre over one finished file.
- Showing the old look of a changed item until the pointer arrives.
- A pointer per helper agent, a pointer in the library list or in Work Status, sounds.
- Playing back older turns. Versions and compare do that job.
- Protection for edits made between turns. The ledger and the agent's rules cover those, as today.

---

# 10. Tasks

All M. Every task: `npm run typecheck` · `npm run build` · `npm test` · `npm run guest-check`. qa-tester on all; browser-tester on C1 to C4 and D1. One code review at the end.
A file belongs to one task at a time.

| Wave | Tasks at once |
|---|---|
| **A** | A1 |
| **B** | B1, B2, B3, B4 |
| **C** | C1, C2, C3, C4, C5 |
| **D** | D1 |

### A1 Contract (Size M, High)
**Agent:** backend-developer, on the main agent's go (WP0 files) · **Blocks:** all
**Files:** `src/shared/{types,api,limits}.ts`, `src/shared/watch/types.ts` (new), `test/shared/api.test.ts`, `docs/SPEC.md` §7 (two routes)
**Does:** `KeptEntry`, `KeptResponse`, `ChangeKind` `kept`, `WatchStep`, the pace names, the two routes answering "Not built yet", guard caps.
**Acceptance:**
- [ ] Types match part 3 and part 5; route count test updated; old events still parse.
- [ ] Every existing `switch` on `ChangeKind` handles `kept` (typecheck proves it).

### B1 Steps, player, activity (M, High)
**Agent:** backend-developer (Opus high) · **Depends:** A1 · **Blocks:** C1, C2, C3
**Files:** `src/shared/watch/{board-steps,canvas-steps,data-steps,pace}.ts` (new), `src/guest/watch/{player,prefs}.ts` (new), `src/guest/build-activity.ts`, `src/guest/whiteboard/doc.ts` (`onForeign`, `keepMine`), their tests
**Acceptance:**
- [ ] Order rules of part 2 and 3 hold, arrows after ends, for 1, 40 and 3,000 new items; every new id is in exactly one step.
- [ ] Any mix of saves, pauses and speeds ends with nothing held, within the limits of part 3 (a random-sequence test with a fake clock).
- [ ] A listener that throws releases everything.
- [ ] `onForeign` runs before doc listeners, and never for this user's own change, a second view's or a restore.
- [ ] With `keepMine` true, a text clash on an unsaved edit keeps the user's; false gives today's result, byte for byte.
- [ ] `pickTool`: linked first, then a running child; ignores other chats. The wall's strip behaves as before.

### B2 Bar, pointer, settings (M, High)
**Agent:** ui-ux-developer (Opus high) · **Depends:** A1 · **Blocks:** C1, C2, C3, C4
**Files:** `src/ui/model/watch-bar-model.ts` (new), `src/ui/components/{watch-bar,watch-pointer}.ts` (new), `src/ui/components/{build-strip,settings-view}.ts`, `src/ui/styles/watch.css` (new), `test/ui/watch-bar-model.test.ts` (new), `test/ui/visual/scenarios/watch-bar.mjs` (new)
**Acceptance:**
- [ ] Every row of the state table in part 2, at 320, 480 and 1,400 px and on a phone, light and dark.
- [ ] Question, permission, failed and offline words win over playback words.
- [ ] Reduced motion and forced colours as in part 4. Focus is never lost when a control goes.
- [ ] The live region speaks once per save.
- [ ] Settings switch and the bar agree; the choice survives a reload.

### B3 Guard core and boards (M, High, risk surface)
**Agent:** backend-developer (Opus high; QA on Fable medium) · **Depends:** A1 · **Blocks:** C4, C5
**Files:** `src/service/guard/{guard,held-file,board-adapter}.ts` (new), `src/service/routes/kept.ts` (new), `src/service/{watch,compose,context,turn-events}.ts`, `src/service/whiteboard/board-store.ts`, `src/service/drawings/store.ts`, tests
**Acceptance (failing test first for each):**
- [ ] An agent save made from the copy before the user's edit keeps the user's text, new note, move and deletion, and keeps all the agent's new items.
- [ ] No `files` event goes out between the agent's save and a put-back within 1.5 s; a slower one sends its own event.
- [ ] After `turn-finished` the agent's write wins again. The turn version holds the user's edits.
- [ ] A crash between note and write, a service restart, a link, a bad `held.json`, a full disk: no loss, no half file, no throw out of the watcher.
- [ ] The guard never writes when hashes differ, never writes outside the item, and stops at 20.
- [ ] `stopped` and `dropped` turn true at their caps, survive a restart, send one event each, and clear on `dismiss-all` or the next turn. Dismissing `stopped` does not restart the guard.
- [ ] A design with nothing held takes the same path and time as before.

### B4 The agent's rules (M, Med)
**Agent:** the rules author (one writer; not the roster) · **Depends:** none
**Files:** `rules/reference/{whiteboard,canvas,data}.md`, and the type lines in `src/shared/agent/` only if the budget tests allow
**Says:** when making something new, save in 2 to 4 passes, each one whole and valid. Board: sections and titles, then what is in them, then arrows; a flow's arrows in the same pass as its boxes. (Today it
says "in one write".) Canvas: the full screen list first, then one screen file at a time in list order. Data: headline numbers with the full layout, then charts, then tables. Add with an edit, don't rewrite the file.
Small changes: one save. Never wait, split or slow down for show.
**Acceptance:**
- [ ] Size tests on skill and guide text pass. A trial build of each type passes `dc check` after every pass.

### C1 Boards (M, High)
**Agent:** ui-ux-developer (Opus high) · **Depends:** B1, B2
**Files:** `src/ui/whiteboard/watch.ts` (new), `src/ui/whiteboard/render/{board-surface,board-view-types,tile-layer}.ts`, `src/ui/whiteboard/editor/board-editor.ts`, `src/ui/whiteboard/chrome/notices-band.ts`, `test/ui/visual/scenarios/watch-board.mjs` (new)
**Acceptance:**
- [ ] 10 items in one save appear one by one with the pointer, and no item flashes first.
- [ ] Held items can't be hit, picked by marquee or by Select all; Find, Layers, a link or an edit shows them.
- [ ] Item places and arrow routes are the same before and after playback, pixel for pixel, as with watching off.
- [ ] Export, `dc look` and save during playback give the complete board.
- [ ] 3,000 items meet part 6.

### C2 Canvases (M, High)
**Agent:** ui-ux-developer (Opus high) · **Depends:** B1, B2
**Files:** `src/ui/wall/feature-watch.ts` (new), `src/ui/wall/{feature-build-strip,board-set,wall,design-view}.ts`, `test/ui/visual/scenarios/{watch-canvas,build-strip}.mjs`
**Acceptance:**
- [ ] The pointer is on Checkout while the host says `write screens/checkout.html`, before any save.
- [ ] A screen fades in once ready; a slow one after 3 s with today's message.
- [ ] Frame loads and reloads counted with watching on equal those with it off, with 12 live screens.
- [ ] Present, compare and Play hold nothing. A page design has today's strip.

### C3 Data pages (M, Med)
**Agent:** ui-ux-developer (Sonnet high) · **Depends:** B1, B2
**Files:** `src/ui/data/{data-view,part-card}.ts`, `src/ui/data/watch.ts` (new), `src/ui/styles/data-view.css`, `test/ui/visual/scenarios/watch-data.mjs` (new)
**Acceptance:**
- [ ] Dashed boxes stand exactly where the parts land, in one, two and four columns.
- [ ] One query per save, as today. A part whose numbers fail shows its error at its step.
- [ ] Story view, Present, export and read aloud are complete during playback.
**Note:** if the data work of Phase 5 is still open on `data-view.ts`, this task starts after it.

### C4 "Kept yours" list (M, Med)
**Agent:** ui-ux-developer (Sonnet high) · **Depends:** B2, B3
**Files:** `src/ui/components/kept-list.ts` (new), `src/ui/model/kept-model.ts` (new), `src/guest/fakes/kept.ts` (new), `test/ui/visual/scenarios/kept.mjs` (new). It hangs on a slot B2 leaves in the bar, so no view file changes.
**Acceptance:**
- [ ] Kept, lost, stopped, no longer protected (each with and without entries), more than fits, 409 and offline each read plainly; Use the agent's has no Undo (the list says so before it is pressed); the user's words are kept in Versions.
- [ ] The list stays after the turn until dismissed. Keyboard and phone work.

### C5 Guard for screens and styles (M, High, risk surface)
**Agent:** backend-developer (Opus high; QA on Fable medium) · **Depends:** B3
**Files:** `src/service/guard/text-adapter.ts` (new), `src/shared/watch/place-splice.ts` (new), `src/service/edits/pipeline.ts`, tests; `src/service/guard/data-adapter.ts` (new) only if data hand edits are on `dev`
**Acceptance:**
- [ ] Text, style, link, picture and token edits survive a full rewrite of the file from the old copy.
- [ ] Rewritten, doubled or moved surroundings give **lost**, never a wrong place. 1,000 random rewrites: everything outside the splice is byte for byte the agent's.
- [ ] CRLF, a BOM, entities and Unicode are kept. Undo of a hand edit during a turn is held too, as the user's last word.

### D1 The whole thing, proven (M, High)
**Agent:** ui-ux-developer (Sonnet high), then browser-tester · **Depends:** all
**Files:** `test/helpers/scripted-agent.mjs` (new), `test/ui/visual/scenarios/watch-perf.mjs` (new), `documentation/features/watch.md` (new), `documentation/features/{work-status,motion,whiteboard,data-pages,free-canvas}.md`, `documentation/README.md`
**Does:** a script that writes a board, a canvas and a data page into a **scratch root** in passes, with an old-copy rewrite in the middle. Used by the tests and by hand.
**Acceptance:**
- [ ] Part 6 measured and written down. Rail at 320 and 480, page, phone width, dark and light, reduced motion.
- [ ] A user edit made mid-build is there at the end for a board and a canvas.
- [ ] One polish pass from browser-tester's list. A real agent turn is tried only on the owner's word (it costs money).

**`docs/BRIEF.md`:** the main agent adds the owner's answer to choice 1 when given; it changes a Phase 4 decision for the length of a turn.

---

# Choices

Designed with the first answer. Say so if you want another.

1. **Your edits win while the agent works, the agent's after that.** Phase 4 said the agent's later text wins. The other answer: keep that, and only list clashes.
2. **On by default.** The other: off, with a "Watch" button on the bar.
3. **The view stays put** when the agent works elsewhere, with a button to go there; it follows only on an empty item. The other: always follow.
4. **The agent is asked to save new work in passes.** It costs a little time and a few more tokens per new item. The other: one playback at the end.
5. **"Pass 2", not "Pass 2 of 3".** The true total isn't known.

# Open questions

None that block building.
