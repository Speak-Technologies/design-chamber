# Edit on the canvas: the rules every hand edit follows

**What it does:** Lets the user change a design by hand inside Design Chamber (fix a word, save tweak values, reorder, duplicate or trash a screen, keep one of several directions) without asking the agent. Every hand edit goes through one pipeline in the local service, so the same rules hold for all of them.

Why it exists: a typo should not need a chat round trip, but the agent writes the same files, and the design's own scripts must never be able to write to disk. The rules below keep the user's edit, the agent's work and the user's machine safe at the same time.

Status: the pipeline, Undo, the hand-edit record and the four routes are built (T2b). The edits themselves are added one by one: text is built (T3, see "Editing text" below); screens and directions are built (T4, see [Screens and directions](screens-and-directions.md)); tweaks are built (T5, see [Tweaks](tweaks.md)); an element's own style and moving, grouping, ungrouping and deleting elements are built in the service (Phase 4 WP-C5a, see [Hand styling](hand-styling.md)). Until each lands, its request answers "This part of Design Chamber (edits) is not built yet." and nothing is written. The editor on the wall (U1) is not built yet, so text edits are reachable only through the service route for now.

## The rules (E1 to E12)
1. **Only the user starts a write.** A hand edit starts from a click or key press on Design Chamber's own controls. Nothing a design's page sends can start, change or aim a write: the design frame only says what was clicked.
2. **The source decides.** What is written comes from the design's file as it is on disk, never from what the page shows. If Design Chamber cannot find the clicked text in the file exactly, it refuses before writing anything.
3. **A version first.** Before the first byte changes, the design's files are saved as a version called "Before your edits". Quick edits in a row (within a minute, with nobody else writing in between) share one such version; Undo steps through the edits inside it. If the version cannot be saved, nothing is written and the user is told why.
4. **Refused when the file changed.** If the agent, another window or any program changed the file since the user's view of it, nothing is written: "This file changed while you were editing. Nothing was saved." The typed text stays. The check happens again at the very moment of the write, so an agent write that lands in between is never overwritten.
5. **Smallest change.** Only the edited part of a file changes. Line endings, comments, indentation and everything else stay byte for byte.
6. **Text stays text.** What the user types is written as text; it can never become markup or a script.
7. **Contained.** Only these files can be written: a page's `index.html`, a canvas's `screens/<id>.html`, `tokens.css` and the screen list in `design.json`. Text, style and element edits write only the file of the screen they were made on. Never `system/`, `assets/`, `DESIGN.md`, `.chamber/`, `.versions/` or anything outside the design. A file that is a link (even one pointing inside the design) is refused: "This file is a link, so Design Chamber can't edit it here. Ask the agent instead."
8. **Shows at once.** The service announces the change itself, marked as the user's, so every view refreshes within two seconds.
9. **Undo.** Each edit can be undone for 30 minutes (the last 10 per design). Undo puts back exactly the bytes from before. If the file changed again since, Undo refuses: "This file changed after your edit, so it can't be undone here. Restore the version 'Before your edits' from Versions." Undo records are kept on disk, so they survive a restart of the service. An edit can be undone once; a second try says "This edit can't be undone any more."
10. **Not the agent.** The build strip never shows a hand edit as the agent "Writing" a file, and it is not counted in "Done. Updated N files".
11. **Allowed while the agent works**, with a hint that the agent may write over the edit.
12. **Not while viewing an old version.** Edit controls are off with "You're viewing an old version."

## Edits that touch several files
Duplicating, trashing a screen and keeping a direction move or create files and change the screen list. Every check runs before the first change. If a later step fails, the steps already done are undone in reverse and the user reads "Something went wrong, so nothing was changed." (or the failing step's own sentence when the file or list had changed). If even that fails, the user is told which version holds everything as it was. Files are never overwritten by a move: a trashed screen goes to `<Designs>/.trash/<design>.<screen>-<time>.html`, and a name already taken moves on to `-2`, `-3` and so on.

## Editing text
The user changes the words of one element (a heading, a button, a paragraph) on a page or on one screen of a canvas. The service decides from the file, never from the page on screen:

1. **The right file.** A page edits its `index.html`; a canvas edits `screens/<id>.html` for a screen in its list. A request that names a screen on a page, no screen on a canvas, or a screen that is not in the list is refused as an edit Design Chamber couldn't read.
2. **The file as the user saw it.** The service reads the file again. If it is a link (the file itself, or the `screens` folder, even when it points inside the design), larger than 2,000,000 characters, or not plain UTF-8, the edit is refused with that file's sentence. If its bytes are not the ones the page read, the edit is refused as "This file changed while you were editing. Nothing was saved." A screen file deleted in the meantime counts as changed too.
3. **The right element, or none.** The element is found in the file by its tag, its id and its text. It must contain only text (no tags or comments inside), have its own closing tag, and be the only match, or one of several matches that the page counted the same way, so the clicked one can be picked by position. Text made by the page's script, formatting inside, text that appears more than once without a sure match, implied closing tags (`<li>One<li>Two`), an entity Design Chamber does not know, or text inside an SVG, a template or the head: all refused with "Design Chamber couldn't find this text in the file exactly. Nothing was saved." The words the editor started from must still be exactly the element's words in the file.
4. **Only the changed words.** The service works out the shortest run of characters that changed and replaces just that run in the file. Indentation, line breaks inside the element, CRLF line endings, a byte-order mark, comments, attribute quoting and entities the user did not touch (an `&amp;` stays `&amp;`) are left exactly as they were.
5. **Typed text is text.** `&`, `<` and `>` are written as `&amp;`, `&lt;` and `&gt;`, so typing `</p><script>` puts those characters on the page and never a tag. After the change the service reads the file again and checks the element still holds exactly the new words and nothing else moved; if not, nothing is written.
6. **What cannot be typed.** Line breaks and control characters are refused with "That text has characters that can't be saved." The editor shows text the way the page reads it, with runs of spaces, tabs and line breaks folded into one space and none at the ends, so the page sends the text folded the same way. A tab, a double space or a space at either end that reaches the service is refused rather than rewritten.
7. **Empty is fine.** Deleting all the words leaves the element in place, empty; Undo brings the words back.

The notice reads "Text updated in <screen title>" on a canvas, or "Text updated in <page title>" on a page. Undo puts the replaced run back, as long as the file is still exactly as the edit left it, and checks the result matches the file from before the edit byte for byte. The hand-edit record notes the file, the screen title (none on a page) and the old and new words, 80 characters of each at most.

## Editing text: what the user sees (full screen and rail)
Same behaviour on the full-screen page and in the rail; only sizes differ.

1. **Pick.** In Edit mode on a canvas, or Comment mode on a page, a click on an element opens the comment box as always and floats a small toolbar above the element: **Edit text**, **Comment**, **Ask agent**. The comment box and the toolbar are placed together, so the toolbar never covers the box or its buttons: the box goes under the element and the toolbar over it, or, where that doesn't fit (near an edge, a short or narrow viewer), the two stack with the toolbar on top. Where there is no room for both, the toolbar is left out and the box stays whole. Neither leaves the viewer. Under 300 px of viewer width the buttons keep only their icons (the labels stay as tooltips and screen reader names). Panning, zooming or scrolling the frame closes it with the comment box.
2. **Checking.** Edit text shows a spinner for a moment while the design and the file answer. If the element can't be edited the button stays focusable but dimmed, and one sentence under the toolbar says why: made by the page's script, formatting inside, the text appears more than once, the file is a link, too large, not plain UTF-8, can't be found exactly, or the screen isn't written yet. Comment and Ask agent keep working. **Ask agent** puts the element in the ask bar as its chip and moves the keyboard there.
3. **Edit.** **Edit text**, or a double-click on the text, opens a small card over the element with the element's words from the file (entities decoded, spaces folded) selected. Enter or **Save** saves; Shift+Enter does nothing (one line); Esc discards; pasted line breaks become spaces. A double-click opens the editor straight away when the element allows it, and closes the comment box the first click opened only if it is empty (a typed draft stays). While the linked agent is working the card says so in its first line, and editing is still allowed.
4. **Click away.** A click outside the card with no change closes it, and the click goes on to the wall. With a change the card stays, says "Press Enter to save or Esc to discard." and puts the cursor back in the text. A phone has no Esc: there the card has a **Cancel** button beside **Save**, shows no shortcut line, and says "Tap Save to keep this change, or Cancel to discard it."
5. **Saving.** The text is read-only and **Save** shows a spinner. Words that match the file after folding spaces are a no-op: the card just closes and nothing is written (no version, no hand-edit line). Success: the card closes and a notice "Text updated in <title>" with **Undo** shows for 10 seconds; the artboards reload from the file. Ctrl or ⌘+Z undoes the last edit made in this view once; after that it does nothing until a new edit (it never reaches further back, and it leaves a text field's own undo alone). Undo ends as "Undone" or, if the file moved on, the service's sentence in a notice that stays until dismissed.
6. **Refused.** The typed words stay in the card with the sentence under them. A changed file says "This file changed while you were editing. Nothing was saved." with **Reload and try again**: it reads the file again, keeps what the user typed, and if the element's words in the file changed says what the file now says; if the element is gone it says why and offers **Ask agent**, which moves the typed words into the ask bar. A file the service won't edit (too large, a link, not UTF-8) offers **Ask agent** too. A service that can't be reached says "Couldn't save your change. <reason> Your text is still here."
7. **Counter.** From 4,500 characters a small count shows by the key hint; past 5,000 it reads "5,000 characters at most", **Save** is off and the text is never cut. A screen reader hears it at 4,500 and 5,000 only.
8. **Old versions.** While a saved version is on show the design is in Play, so a click goes into the design and no toolbar appears; the ask bar says "Go back to the current design to ask the agent." An editor already open with unsaved words stays with **Save** off and "You're viewing an old version." Undo is off too, because it would change the current design while the user looks at an old one: Ctrl or ⌘+Z does nothing, shows "You're viewing an old version." for a few seconds and keeps the edit undoable; the **Undo** button on a notice that is still showing goes dim with the same sentence (also when the notice appears only after the old version was opened, for example a save that was still in flight). Going back to the current design brings both back.
9. **Links in Edit mode.** A link a design script or a click follows inside the frame does not move the artboard in Edit mode, so the element the user picks, and the file an edit writes, are always the screen they see. Links move the artboard only in Play mode (and on an old version, which is always Play); a pick made afterwards reads the screen the artboard now shows.

**Gaps.** Select a part, then hold Alt to see gaps.

Keyboard: Tab or Shift+Tab from the comment box reaches the toolbar (named "Actions for <tag> '<first 40 characters>'"), arrows move along it, Enter presses, Esc closes it and returns focus to the wall.

Pure rules (what's editable and why not, what Enter sends, the sentences, placement, the Ctrl+Z slot): `src/ui/model/edit-text-model.ts`, `src/ui/model/card-place-model.ts` and `src/ui/model/wall-input.ts`. DOM: `src/ui/wall/{selection-toolbar,text-editor,feature-edit-text,pick-layer}.ts`, `src/ui/components/edit-notice.ts`. No message from a design frame ever starts a write: the frame only answers "what is this element?" and the write starts from Save.

## Links between screens and Find and replace (WP-C6, service side)
The page half is described in the next section, "Find and replace, links, Play from here and layout guides: what the
user sees"; the contract it builds on is `documentation/specs/phase-4-c6-ui-contract.md`.

**Link to... and Remove link** (canvas only). The user picks a part on a screen and a screen of the same canvas. The
service finds the part again in the screen's file (as every element edit does), checks the screen is still on the
canvas and the part is not locked (the part itself, or a part around it), then writes `data-dc-goto="<screen id>"` on
that part's start tag and nothing else; Remove link takes the attribute off. The wall already follows that attribute
in Play mode. A link the agent wrote as `<a href="other.html">` is shown but only the agent changes it ("Ask the
agent"). One version, one Undo, one line for the agent ("Linked "Order now" on Home to Checkout").

**Find and replace.** The page searches the files of the scope it chose (this screen, this wall or all walls) and the
notes and stickies on it, and shows every place. The rules, the same on the page and the service:

1. **Visible text only.** Never inside a script, a style, a textarea, the title or anything in the head, an
   attribute, a comment, a template or an SVG. A match stays inside one run of text: "Sign <b>in</b>" is not found
   as "Sign in".
2. **Read as the page reads.** `&amp;` is found as "&"; any run of spaces, tabs or line breaks counts as one space.
3. **Plain text, not patterns.** Match case off uses a simple lower case with no language rules (`ß` never matches
   `ss`); accented letters typed either way find each other. Whole word checks the characters on both sides.
4. **Locked parts are left alone.** A place in a locked part is shown but not replaced, and the notice says how many
   were left.
5. **All or nothing.** Replace all sends, for every file, the bytes it searched and the number of places it showed.
   The service searches again; if any file changed or the count differs, nothing is written: "A file changed since
   you searched. Search again; nothing was replaced." Then it writes the files in order, each only if it is still as
   read, and undoes the ones already written if a later one fails.
6. **Typed text is text.** The replacement is written with `&`, `<` and `>` escaped, and the file is read again to
   check every run of text now says exactly what it should and no tag moved. A replacement that would join a stray
   `&` or `<` already in the text into markup is refused.
7. **Notes.** The user's own notes get the new text; the agent's notes get it as the user's edit of that note, so
   `design.json` is never written. A note left empty or too long refuses the whole Replace.
8. **Bounds.** 5,000 characters for the find and replace text, 10,000 places and 121 files. The Undo record holds
   only each place’s old text, under a 128 KB budget (half of the hand-edit record’s cap): about 1,000 places of
   short text. A Replace all over the budget is refused up front with its sentence, and nothing is written. Past any
   bound the Replace is refused with a sentence and a way forward ("Replace in fewer screens at a time, or replace
   one place at a time."), never cut short.

One version, one Undo that puts every file back byte for byte, one line for the agent ("Replaced "Sign in" with "Log
in" in 6 places on 3 screens").

**Replace one place.** The same request with `at`, naming one place in one screen by its position in the page's list.
The same rules hold: the file must be the bytes the page searched, only that place changes, and it is written as text
and read again. A place in a locked part is refused with "This part is locked. Unlock it to change it.", and a place
that isn't there any more with "That place isn't there any more. Search again; nothing was replaced." One version and
one Undo each.

## Find and replace, links, Play from here and layout guides: what the user sees
Everything here is on a canvas, on the full-screen page and in the rail of a computer or tablet; a phone gets the
reading parts and says where the rest is. Text from a design only ever reaches the screen as plain text.

**Find and replace.** A Find button (the Layers button's neighbour; in the ⋯ menu on a phone) or Ctrl+F / Cmd+F opens a
card over the top of the wall. Type what to find: the places are listed by screen with the match in context, and Next and
Previous (also Enter and Shift+Enter) step through them, moving the wall to the place. This screen, This wall and (with
several walls) All walls set how far to look; a page design has no scope. Replace with sits under Find; Replace puts the
new text in the chosen place and Replace all (N) in every place, one Undo for each. Replace all has no confirm dialog:
the button says how many, and Undo puts every file back. Every refusal shows the service's own sentence; a stale one
offers Search again and keeps what was typed. A phone looks through the places and cannot replace. Searching reads each
screen's source once, until its file changes (a wall of 120 screens is read six at a time), and a list of thousands of
places draws only the rows in view. Screens the agent has not written yet are skipped in a search. After Replace one
the step moves on past the text it just wrote. Replace is off, with no line of its own, while the list is read again (a
line that came and went would move the results), and pressing Enter in the Replace field follows the same rules as the
button: it does nothing while Replace is off (a search running, an old version on show, a phone, a locked part). What a
Replace did ("Replaced "bag" with "bags" in 1 place", Undo, thirty seconds) shows in a strip over the foot of the wall, not in
the notices region above it: that region takes room, and the first notice used to push the card down and the Replace
button out from under the pointer. The strip is out of the layout and is a polite live region, so the card never moves
or changes size and a second and third press at the same spot each replace one place. On a window under 480 px high and
wider than tall (a phone on its side) the card is a sheet in two columns: the title, Close and the Find field stay at the
top of the controls, the results scroll beside them, every field and button is a 44 px target, and the message box gives
way until Find is closed (one tap), then opens with the next tap. Steps: find and replace everywhere is 4 (open, type, type, Replace all).
Known gap: Ctrl+F is not caught while a design frame has the keyboard (KI-233); the button always works.

**Link to...** Pick a part (1), press Link to... on its toolbar (2), choose a screen (3). The list is this canvas's
screens (a closed list, the screen the part is on marked "this screen"), with the part's current link in words under it
and Remove link when it has one. One `goto` edit, one Undo. A part the user locked, and a link the agent wrote as an
`<a href>`, show their reason under the list and cannot be changed here. A phone and an old version say so.

**Show links** (the ⋯ menu, Show links / Hide links) draws a line from each linked part to the board of its screen, in
the wall's own space so it pans and zooms with the boards, with a dot at the part and an arrowhead at the screen. A link
the agent wrote as `href` is drawn dotted. Lines never take a click and sit under the toolbar and cards; a screen reader
gets the same links as a list (the first 60, then a count). At most 400 lines are drawn, and the wall says so. "No
links on this wall yet", "Reading the links..." and a failed read are each said in a quiet line at the top of the wall.
Three SVG paths hold all the lines, so a wall of 120 screens pans as fast with them as without (`canvas-links` prints
both numbers).

**Play from here.** A screen's ⋯ menu has Play from here (2 steps: ⋯, Play from here): the page goes to Play and the
wall moves to that screen. In Play on a computer or tablet, a link to another screen of the open wall moves the camera
to that screen instead of swapping the frame. It is off for a screen with no file and on an old version.

**Layout guides.** A board's ⋯ menu has Show layout guides (2 steps: ⋯, Show layout guides), which saves a starting
guide for that board's width (a phone 4 columns, a tablet 8, a laptop 12) in `layout.json` under `guides` and draws it
over that board only, as tinted columns with a hatched margin on each side; Layout guides... opens a card to change
Columns, Gutter and Margin with steppers and a live preview, Reset (the starting numbers for that width), Cancel
(also Escape) and Apply; Hide layout guides takes them off. Typed numbers are checked as they are typed: letters, empty
and infinity are refused with what to type, a decimal is rounded, a negative or huge number is clamped to the range
(Columns 1 to 24, Gutter and Margin 0 to 1,000) and the sentence says so, and columns that cannot fit the board are
refused. Nothing is saved from a refused number and the preview keeps the last good one. Apply is one `layout` edit
with reason `guides`, one Undo; a refusal shows the service's sentence and keeps what was typed. The guides are a view:
nothing in the design changes, and the agent can read them. They show on a phone and on an old version too; they are
changed on the full-screen page or in the rail of a computer or tablet, where a board's menu has the guide entries.

## What the agent is told
Each hand edit adds one short structured entry to the design's hand-edit record (`.chamber/edits.json`). The next message the user sends about the design starts with a summary of those entries, so the agent re-reads the files before changing them; after it is sent, the entries are cleared. An undone edit that was not sent yet is simply removed; one that was already sent adds "Undid: …". The record holds only short quotes (80 characters at most) and fixed fields, never free text, so nothing written into the design folder can slip extra instructions into the user's message.

## Comments on a whiteboard
Pins on a page or canvas hang on an element; on a whiteboard they hang on an item (its page and id). Both go through
the same comment routes and the same Send. A board's comments are kept in `.chamber/artifact-state.json`; the rules are
in "Asking and commenting" in `documentation/features/whiteboard.md`.

## Failures the user can see
Every refusal is one plain sentence: the design left the Designs folder, the file changed, the file is too large, not plain UTF-8, a link, another program is holding it ("Close it and try again"), the disk refused (the usual folder error sentences), or the version could not be saved first. Nothing is half-written: every file is replaced in one step.

## Limits and safety
- The routes are behind the service's bearer token, check the design name and its folder, and take no file paths: targets are named by screen id or fixed file names.
- Logs carry the event, the design, the kind of edit and the outcome; never typed text, file contents or tweak values.
- `.chamber/edits.json` is never versioned, exported or sent as a file. One that is damaged, too large or a link reads as empty; a link is never written through.

## Where it lives
- `src/service/edits/pipeline.ts`: the pipeline, request checks, the writable set, Undo, rollback.
- `src/service/edits/file.ts`: `.chamber/edits.json` (ledger, undo records, the per-design update queue).
- `src/service/edits/op-module.ts`: the interface each edit implements; `ops-text.ts`, `ops-screens.ts`, `ops-tokens.ts`, `ops-style.ts`, `ops-element.ts`, `ops-goto.ts`, `ops-replace.ts` the edits.
- `src/shared/find-text.ts`, `src/shared/find-notes.ts`, `src/shared/goto-edit.ts`: the find, replace and link rules the page, the service and the harness fake share (`src/guest/fakes/find.ts`).
- `src/service/edits/trash.ts`: trash names for screen files.
- `src/service/routes/edits.ts`: `POST /designs/:slug/edits`, `POST /designs/:slug/edits/:id/undo`, `GET /designs/:slug/tokens`, `POST /designs/:slug/hand-edits/clear`.
- Spec: `documentation/specs/phase-2-technical.md` §2; requirements `documentation/specs/phase-2-edit-on-canvas.md` §2.
