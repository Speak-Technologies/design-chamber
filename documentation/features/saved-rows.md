# Saved rows, hand edits and comments on a data page

Not shipped yet: data pages are off in this build (see `features/data-pages.md`). This is the service side of WP-D3
(`documentation/specs/phase-4-data-technical.md` AD-D3, AD-D13, AD-D17) and the saved-rows table the page draws on it
(phase-5-data-plan.md T11), with hand edits and comment pins on the parts (T13).

## What it does

- **Saved rows.** A dataset that data.json gives as `{ "kind": "saved" }` holds rows the user types into the page.
  They live in `saved/<dataset>.json` beside the page, never in one of the agent's source files, and never change
  one. The user can add a row, change one value, or delete rows, and Undo a delete for 30 seconds.
- **Hand edits.** The user can change a part's words (title, subtitle, a text part's body), show a chart another way
  (line, area, bar, scatter or donut), hide or show a part, move it up or down, and set the page's appearance. Each
  change rewrites data.json and keeps everything in it the service doesn't know.
- **The agent hears about them.** The next message to the chat that asks for work (Ask the agent, Fix what the check
  found, Send comments) starts with the user's hand edits since the last message: the words a part had and has now,
  our own phrase for a layout change ("Hid part rows"), and saved-row counts ("2 rows added, 1 changed"). Never a
  saved value. Once the message is sent, the list starts again.
- **Comments on parts.** A comment points at a part, or at one point of it (a bar, a slice, a month and series, a
  table row), by data, not by place on screen, so a bar chart shown as a line keeps its comment on "March, EU". Send
  comments tells the agent each comment's part (id and title), the point, and the value it shows now, all quoted as
  data, then the user's words in full.
- **Versions.** A version holds data.json, `sources/` and `saved/` together. Restoring one brings all three back as
  they were; the restore's own "before" version undoes it. `incoming/` is never in a version.
- **`dc read`** shows each saved dataset's row count, how many saved values no longer fit their column (data.json
  changed a column's type or allowed values after the user typed them) and the columns they are in, and the hand
  edits waiting for the next message. Counts and column names only.

## On the page

- **The table.** A table part that marks a saved dataset `editable` draws as an editable card in place of the read-only
  table: the title, a "You can edit this" chip, Add row and each column's cells. Add row saves a blank row and focuses
  its first cell. On a phone it opens **Edit row** for that row at once. When the filters on the page would hide it, it stays on show until they change and a line says so. With
  no rows (none yet, all deleted, or none that match) the table, Add row and Undo are still there. At 5,000 rows Add row is off and says "This table is full: 5,000 rows is the limit." (a newer build's
  page says "Read only" and does not edit).
- **A cell by its type.** Click or press Enter on a cell to edit it: text in a box, a number in a number field (money
  with its currency mark, percent with `%`), a date in a date picker, a date and time in a date and time picker, a yes/no
  column as a box, and a column with allowed values as a list. Enter or leaving the field saves; Escape cancels. A value
  the column refuses keeps the editor open and says the service's sentence. Arrows, Home and End move between cells,
  Tab moves through the grid, and Delete is the last column (on the phone, a row opens in a sheet instead).
- **An open field is the user's.** A save landing or the agent's write redraws the cells around it; the field keeps its
  text, caret and focus. It saves on Enter, Tab or when the user leaves it, never because the page drew itself again.
  The rows don't move either: the table stays where it was scrolled, and "Saving…" shows in the chip beside Add row.
- **Leaving saves.** Library or Back with a field open saves it first, and changes still on their way are sent after the
  page is gone (tried again for about 20 seconds when the service is down). If one can't be saved, a message says why:
  "Your last change to “Quarter targets” wasn't saved." Escape still cancels.
- **Only what changed is sent.** A cell opened and left as it was saves nothing; the phone's sheet sends only the fields
  the user changed, also after a conflict. Numbers open with every digit they have. An edited date and time is written
  back in the zone and with the seconds the cell had.
- **What a field can't read isn't saved.** "50-0" in a number field, or half a date, keeps the field open and says why.
- **More than 100 rows.** The table shows 100 at a time: "Rows 1 to 100 of 150", with Previous and Next.
- **Delete with Undo.** Deleting a row removes it and offers Undo for 30 seconds; Undo puts it back where it was. After
  that the service's "That can no longer be undone." is shown.
- **Agent edits while a field is open (409).** Only a change to that row made after the user opened the field is a
  conflict; once the agent's rows are on screen an edit goes out on them. In a conflict the user's typed value stays in the cell, the agent's version is shown
  beside it, and the status line says the agent changed these rows; Save again sends the typed value against the fresh
  file, or Use the agent's version drops the draft.
- **Service down.** The typed value stays in the cell and a line says the service is not running. It is sent when the
  service answers again (or Try again runs at once).
- **What follows.** Every saved change asks the page for its numbers again, so charts and formulas that read the saved
  rows follow at once.
- **The phone's sheet.** On the phone tapping a row opens a full-screen sheet with a field per column; Save sends the
  changed values together, Delete removes the row and offers the same 30-second Undo. Validation shows under each
  field, and a conflict shows each field's agent version.

## Hand edits and pins on the page (dashboard only)

- **Words in place.** Double-click a part's title, or a text part's words (a double-tap on a phone), or pick Rename
  (Edit text) in its ⋯ menu. Enter saves a title, Ctrl or Cmd+Enter saves text, leaving the field saves too, Escape
  cancels. If the agent wrote the page meanwhile, the typed words stay and a line asks to save again.
- **The part's menu.** Rename, Show as (only the chart kinds that fit the numbers), Hide part, Move up, Move down,
  Comment, Download data (CSV) and Ask the agent. A hidden part is offered back by the page's ⋯ menu ("Show ...") and
  by Undo right after hiding. A page from a newer build, or with a broken data.json, offers no edits.
- **Pins.** A comment on a part, or on one number (right click, the menu key, or a tap's menu), is a numbered pin. It
  follows its point by data, so it stays on "US, Web" when the bars become a line. When the point is no longer there
  the pin stands on the part and says "moved". A pin opens its thread (edit, Resolve, Send this, Delete).
- **The list.** Comments (a button on the full page, a ⋯ row on the rail and phone) lists each one with its part, point
  and the value shown now, and Send sends the open ones to the chat. The words being typed are kept while the agent
  writes the page.

## Rules it keeps

- **The agent's writes are never lost.** Every change is a compare-and-swap: the window sends the sha of the file it
  read (`baseSha`, empty when there is no saved file yet). If the agent wrote the file since, nothing is written and
  the answer is "The agent changed these rows while you were editing. Your change wasn't saved; try again." (or, for
  data.json, "The agent changed this page while you were working. Try again."). The write itself is a temp file then
  a rename that only goes ahead while the file still holds those bytes, so a crash never leaves half a file and an
  agent's write in between is never overwritten.
- **A version first.** Every change that writes takes a "Before your edits" version first, so the rows and the page
  as they were can be restored. A change that changes nothing writes nothing and takes no version.
- **Every value fits its column.** A value is held to its column's type the way the page reads it, and to the
  column's allowed values: "\"lots\" doesn't fit the column \"goal\", which holds numbers. Nothing was saved." A blank
  value is always allowed and saved as empty. Text is cleaned of hidden marks. A value is saved as the user typed it
  (trimmed), so it reads back the same.
- **All or nothing.** A request holds at most 50 saved-row changes or 20 hand edits; if one is refused, none is made.
- **Limits.** A saved table holds at most 5,000 rows ("This table is full: 5,000 rows is the limit.") and its file at
  most 1 MB. A value is at most 10,000 characters.
- **What the user can't reach stays.** Rows the page leaves out (a bad id, a value that can't be read) and keys the
  service doesn't know stay in the file exactly where they were.
- **A newer build's files are never written.** A data.json or saved file from a newer Design Chamber can be read, but
  every change answers "Update Design Chamber to change this data page." A file that can't be read is never written
  over.
- **No links.** A `saved/` folder or saved file that is a link is never read through or written through: "The saved
  rows file or its folder is a link, so Design Chamber won't change it. Ask the agent to make it a plain file."
- **Undo is once and short.** A delete answers an undo id good for 30 seconds, used once. Undo puts the rows back where
  they were; a row the agent wrote again with the same id meanwhile stays, and the old one doesn't come back. After
  that: "That can no longer be undone."
- **What the agent is told is data.** Part titles, point names, values and pin labels are quoted on one line with no
  hidden marks; layout changes use our own fixed phrases and name parts by id only. The user's comment words are sent
  whole.

## Edge cases

- **The agent rewrites while the user types**: the user's change is refused with the sentence above and the window
  reads the rows again (`ops: []`).
- **Two windows on one table**: one change wins, the other is told; never both.
- **A column's type or allowed values change after rows were saved**: the rows stay as typed, and `dc read` tells the
  agent how many values no longer fit and in which columns, so it asks before changing them.
- **A comment on a part that is gone**: Send comments says the part isn't on the page any more and still sends the
  words.

## Where it lives

`src/service/data/saved.ts` (routes 21 and 22), `src/service/data/edits.ts` (route 20 and the hand-edit list in
`.chamber/edits.json`), `src/shared/data/saved-ops.ts` and `src/shared/data/edit-ops.ts` (the checks, shared with the
guest fake), `src/shared/data/anchor.ts` (the comment anchor), `src/service/data/data-chat.ts` and
`src/shared/agent/data-prompts.ts` (Send comments), `src/service/data/data-read.ts` (`dc read`), and the guest fake in
`src/guest/fakes/data.ts`. The page's table is `src/ui/data/saved-table.ts`, `src/ui/model/data-saved-model.ts` and
`src/ui/styles/data-saved.css`, mounted by `src/ui/data/data-view.ts`. Pins and part edits are
`src/ui/data/pin-layer.ts`, `src/ui/data/part-menu.ts`, `src/ui/model/data-parts-model.ts` and
`src/ui/styles/data-pins.css`; `GET /data/:slug` sends the page's comments with it. Tests:
`test/ui/data/data-parts-model.test.ts`, `test/ui/visual/scenarios/data-edit.mjs`, `test/service/data/saved.test.ts`,
`versions.test.ts`, `chat-prompt.test.ts`, `data-read.test.ts`, `test/shared/data/saved-ops.test.ts`,
`edit-ops.test.ts`, `anchor.test.ts`, `test/ui/data/data-saved-model.test.ts`, the visual scenarios
`test/ui/visual/scenarios/data-saved.mjs` and `data-saved-edits.mjs`, and `test/guest/fake-data-parity.test.ts`.
