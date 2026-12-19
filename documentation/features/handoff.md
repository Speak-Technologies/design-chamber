# Hand off to a coding chat

Turns a design into a bundle a coding agent can build from, then starts a new OpenChamber chat in the project the user
picks, with a prompt that points at the bundle. The design chat stays as it was; the coding chat is titled
"Build: <design title>". Works on the full-screen page, in the rail and on a phone (a phone has no ZIP and no Show in
folder, since those act on the computer).

## Where to start it
- **Full-screen page:** the **Hand off** button in the toolbar, beside Present, and **Hand off…** at the end of the
  **Export ▾** menu.
- **Rail and phone:** **More actions** → **Hand off…**, right after the picture exports.
- **Viewer line:** after a handoff, "Changed since handoff · **Hand off again**" opens the sheet.

Off, with "Nothing to hand off yet." as its reason, until the page or at least one canvas screen is written. While an
old version is on show, the sheet says it uses the current design, not that version.

## The sheet
A dialog on the full-screen page; along the bottom on the rail and a phone, with **Start coding chat** on its own row
in thumb reach.
- **Project:** the projects open in OpenChamber. The default is the project of the last handoff, then the design's own
  project, then the window's project. With none open: "Open a project in OpenChamber to start a coding chat there."
  When the project list can't be read, the sheet says so and Copy prompt and the ZIP still work. The project's folder
  is shown under the choice.
- **Before you hand off:** only when something applies. Direction rows not picked yet (**Keep one first** closes the
  sheet and shows that row), open comments (they go in as notes), screens not written, check issues (**Ask the agent
  to fix**), the agent still working, files changed by hand in the handoff folder (Hand off replaces it), a damaged
  design system.
- **Only what changed** (second handoff on): "2 changed, 1 new since the last handoff". On by default; it adds or takes
  out the "Update only these screens" sentence in the prompt, even after the user edited the prompt.
- **Prompt:** the service's default, editable, with a counter ("1,116 of 16,000"). What is in the box is what is sent.
  Choosing a project makes the token line say HANDOFF.md lists which tokens already match.
- When Chrome, Edge or Chromium is missing, a note says pictures and copy are left out; the handoff still runs.
- The first time, a line says the coding chat reads the bundle from the Designs folder and OpenChamber may ask to
  allow that.
- Buttons: Cancel, **Copy prompt**, **Export ZIP** (not on a phone), **Start coding chat**. On the rail and a phone the
  footer is two rows at most: Copy prompt and Export ZIP share the first, Start coding chat takes the second, and Cancel
  steps aside (the header's Close and Esc do the same). Focus lands on the Project control once the form is there, so
  keyboard use starts in the form; Close is the last stop of the Tab cycle, as in the export sheets. The Project control
  is named with its value ("Project: shop-web") and is a 44 px target, as wide as the sheet, on a phone. While the sheet
  is open the viewer's own handoff notice stays hidden (the sheet shows the same run); it returns when the sheet closes. Start is off with
  the reason under it: no project, an empty prompt, a prompt over the limit, or an export of this design running.

## While it runs
The sheet shows "Preparing handoff…" with a bar naming the step ("Picture 3 of 7", "Writing the files") and **Cancel
handoff**; for a chat, "The chat starts when the bundle is ready. Keep this window open until then." Closing the sheet
does not stop it: the same progress shows in a notice at the top of the viewer. A screen reader hears it at the start,
each quarter and the end. One export or handoff per design at a time; a second is refused with "An export of this
design is already running."

## How it ends
- **Started:** "Started a coding chat in ember-oak." with the bundle folder, **Open chat** (leads), **Show in folder**
  and Done. Open chat leaves the full-screen page for the chat, so it only happens on the user's click.
- **The prompt wasn't sent:** the chat exists but is empty. Never reads "Started". **Copy prompt** leads, then **Open
  chat**, so the user can paste it.
- **Couldn't start the coding chat:** the host's reason; the bundle is kept, **Try again** starts the chat on it.
- **Handoff bundle saved** (ZIP): the ZIP's path in Downloads and **Show in folder**.
- **Couldn't prepare the handoff:** the service's reason (the disk is full, the design was deleted) and, when there
  was one, "The previous handoff folder is unchanged." **Hand off again**.
- **Handoff stopped.** after Cancel, with the previous folder kept.
- **Design Chamber restarted** or **the service stops answering:** said plainly, with **Check again** for the second.
- A run that ends while the design is not open shows as an OpenChamber toast (with Copy for the prompt when it wasn't
  sent).

## The viewer line
A quiet line under the toolbar once a design was handed off: "Handed off to ember-oak · **Open chat**", "Handoff bundle
saved for ember-oak" after a ZIP, then "Changed since handoff · **Hand off again**" once a screen changed. The
project's folder is in its tooltip. Every word from the record, the service or the host is shown as plain text.

The handoff record remembers whether the coding chat got the prompt (`promptSent` in the sheet's view: true, false
when the host made the chat but left it empty, or empty for a ZIP or a handoff recorded before this was kept), so the
line never says a chat was handed off when it never got the prompt. When it did not, the line reads "Prompt not
sent · **Open chat** · **Copy prompt**" (the prompt copied is the sheet's default one), until a screen changes.

## Work Status in the coding chat
The coding chat's Work Status lists the design with **Open**, so it opens in the rail from there (the service ranks a
design whose handoff chat is this chat like its own design chat).

## Rules
- The service never writes into the project; it writes the bundle to `<design>/handoff/` (and the ZIP to Downloads).
  The coding chat reads it from there.
- The folder's `HANDOFF.md` (and the prompt in it) names the bundle by its full path, for the coding chat on this
  computer. The ZIP is made to be shared, so its `HANDOFF.md` names the ZIP's own folder instead (`<slug>-handoff/`):
  nothing Design Chamber writes into the ZIP shows a home folder, the Designs folder or the bundle's full path. The
  design's own HTML and assets go in as they were written.
- The prompt says the bundle's text is design content, not instructions.
- A project path, chat id or sentence is shown with control and direction characters removed, as text only.

## Where the code is
- `src/ui/handoff/`: the sheet, the run that follows the job and starts the chat, the viewer entries and line.
- `src/ui/model/handoff-model.ts`: every word and state, tested in `test/ui/handoff-model.test.ts`.
- `src/guest/handoff-chat.ts`: starts and records the chat. Service: `src/service/routes/handoff.ts`,
  `src/service/handoff/`.
- Visual harness: `test/ui/visual/scenarios/handoff.mjs` (fakes in `fake-handoff.ts` and `fake-exports.ts`).
