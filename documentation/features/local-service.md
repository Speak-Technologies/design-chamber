# The local service (designs folder, settings, live updates)

**What it does:** Design Chamber runs a small local program next to OpenChamber. The rail panel
and the full-screen page never touch files themselves; they ask this service, which reads and
writes the designs folder, notices when the chat agent changes a file, and answers renders,
versions, exports, thumbnails and agent instructions (see the other feature pages).

## How it runs
- OpenChamber starts it when OpenChamber starts (or when the extension is approved) and keeps it
  running for as long as OpenChamber is open, so it can keep the sidebar marks on design chats
  current. If it stops or crashes, OpenChamber brings it back within about 15 seconds, and waits
  longer between tries if it keeps crashing. When no Design Chamber view has been open for a while
  it goes into quiet mode (below). This needs OpenChamber 2.8.0 or later.
- OpenChamber talks to it only from this machine
  (`127.0.0.1`), with a secret token generated for that run. A request without the token is
  refused. The token is never written to a log, a design file or the panel's code.
- One process holds everything: the settings, the designs list, the change feed, uploads and the
  outbox, rendering, versions and thumbnails, and the agent-instruction routes. If it cannot start
  (no port or token from OpenChamber, an unreadable settings file location) it exits with a log
  line saying why.

## Quiet mode
A view that is on screen asks the service for changes at least every 15 seconds (a hidden one
stops asking). After **10 minutes** without any such request, counted from the service's start if
no view ever opens, the service goes quiet:
- the folder check that backs up the live watcher runs every **60 seconds** instead of every 3,
  and looks at every design each time;
- the rendered documents it was holding for the views are dropped: designs, design system
  specimen boards and living pages. A view that opens later gets them built again.

The live watcher stays on, so a change still shows at once and the sidebar marks stay current. A
change the watcher missed is found within a minute (edits deep in `assets/` can take up to ten),
and so is every change on a folder it cannot watch.
The next request from a view returns the check to every 3 seconds and looks at every design once.

## What staying on costs
Measured on 2026-11-27 on the built service: Linux, Node 26.13, a copy of a real designs folder
(14 designs, 107 MB, two linked chats), a stand-in for OpenChamber receiving the marks, one run.

| Measure | No view ever opened | After rendering all 164 documents (54.7 MB) |
|---|---|---|
| Resident memory, first 30 seconds | 127 MB | 306 MB just after rendering |
| Resident memory before quiet mode | 111 to 114 MB | 214 MB |
| Resident memory in quiet mode | 111 MB | 214 MB |
| CPU over a minute, active | 0.05 s | 0.05 s |
| CPU over a minute, quiet | 0.01 s | 0.01 s |
| Open file descriptors | 23 | 23 to 25 |

So the price is mostly memory, about 110 MB all the time. CPU is close to nothing.

Dropping the rendered documents does not shrink resident memory straight away: it stayed at
214 MB for the 160 seconds of quiet that were measured. The memory is released for reuse, but
Node had no reason to collect it while idle. With a collection forced in a separate run, the
heap in use fell from 119 MB to 21 MB and resident memory from 302 MB to 207 MB.

## Sidebar marks
While it runs, the service also keeps a mark on the sidebar row of every chat that has a design.
See [Sidebar marks](sidebar-marks.md).

## The designs folder and settings
- Designs live in `<Documents>/Designs` unless the user picks another folder in Settings.
  `<Documents>` is `~/Documents` on Windows and macOS; on Linux it is the desktop's Documents
  folder from `~/.config/user-dirs.dirs` (so a German install uses `~/Dokumente/Designs`),
  else `~/Documents`. Exports go to the matching Downloads folder the same way. The choice is
  saved in the service's own settings file: `%APPDATA%\Design Chamber\settings.json` (Windows),
  `~/Library/Application Support/Design Chamber/settings.json` (macOS),
  `${XDG_CONFIG_HOME:-~/.config}/design-chamber/settings.json` (Linux).
- On macOS, OpenChamber may need permission for Documents or Downloads (System Settings →
  Privacy & Security → Files and Folders). Until it has it, the list and exports say exactly
  that switch instead of looking empty or failing with a system error.
- Changing the folder **never moves anything**: the old folder joins a "previous folders" list
  with how many designs are still there, so the user can switch back.
- A folder that is relative, a whole drive, the user's home folder (or a folder above it),
  `Documents` itself, or inside the extension itself is refused with a sentence saying why.
- A design is a **page** (one `index.html`, shown full screen) or a **canvas** (several screens
  side by side). Designs saved before pages got their name say `"kind": "artifact"` in their
  files; they open as pages with no warning. The service does not rewrite them for the new name
  alone: the next time it writes that design for a real reason (a comment, a rename, a chat link)
  it writes `"page"`. Old versions that say `"artifact"` restore the same way.
- Only folders that are designs count: a folder with `design.json`, `.chamber/state.json`,
  `index.html` or a `screens/` folder. Any other folder under the designs folder is the user's
  own — never listed, counted, snapshotted or written into.
- Settings also report which browser thumbnails will use: the browser path the user set (when
  that file exists), otherwise an installed Chrome, Edge, Chromium or Brave the service found
  (on Linux also Snap and Flatpak installs), otherwise none — in which case lists show live
  mini-previews instead of thumbnails.

## Design folder names
Each design gets a folder named from its title: lowercase, accents folded, words joined with
dashes, at most 48 characters, `design` when nothing usable is left, and `-2`, `-3`… when the name
is taken. Names Windows reserves for devices (`con`, `nul`, `aux`, `prn`, `com1`–`com9`,
`lpt1`–`lpt9`) get `-design` added, because Windows cannot create such folders.

## Staying inside the designs folder
Every path the service touches — from a request, from `design.json`, from an agent-written page's
references, from the version list on disk — goes through one tested containment check: no
stepping up with `..`, no other drive or network share, no absolute paths, and no shortcut
(symlink or junction) that leads outside. Anything else is refused. Paths compare without
regard to letter case on Windows and macOS (their disks ignore case by default) and exactly on
Linux.

## Live updates
The timings here are for when a view is open; see Quiet mode for the rest.

The service watches the designs folder (with a 3-second check as a backstop, because OneDrive and
network folders can miss notifications) and publishes a change feed the panel and page
long-poll: a design added or removed, its `design.json` changed, its files changed, a new
thumbnail, new versions, comments, a finished design check (`.chamber/check.json`, the one `.chamber/` file that is reported), or the folder switched. Its own bookkeeping files (`.chamber/`,
`.versions/`, the thumbnail) never show up as changes — also on OneDrive/network folders, where
only the 3-second check sees changes. On Linux, if the system's file-watch limit is reached
(or watching is unsupported), the service notes it once in its log and relies on the 3-second
check alone; nothing is shown to the user. While the live watcher is working, the 3-second check
only looks at a tenth of the designs each time (a full pass takes about 30 seconds), so the
backstop stays cheap with many designs; a change the watcher reports shows up within about a
second as before, and one it silently dropped shows up within about 30 seconds. When the
live watcher is off (it cannot work on this folder, for example at the system's file-watch
limit, or it has just failed), the check still looks at every design each time for edits to
`design.json`, `index.html`, screens and top-level files (within 3 seconds), but walks the
nested folders such as `assets/` for only a tenth of the designs each time, so edits to nested
files show up within about 30 seconds. That keeps the check cheap with hundreds of designs and
files. A check never starts while the previous one is still running, which matters on slow
network shares.
The check notices edits to files inside nested folders (`assets/img/a.png`,
files added in a subfolder) and to top-level files such as `styles.css`, by modification time
and size; it looks at up to 256 nested entries per design, in sorted order, and skips hidden
folders and shortcuts (symlinks). When the agent rewrites `design.json` while the service is
merging comments into it, the service re-merges from the agent's new file instead of writing
over it. If a notification goes missing (Windows and OneDrive can drop or merge them), the
next notification from that design folder reports every change since the last one, so a
`design.json` change is never skipped. On Windows, saving the service's own files waits a
moment and tries again (up to five times, under half a second) when another program has the
file open briefly, such as the panel reading it or an antivirus scan, so a design never gets
stuck on guessed values. When a design folder appears and is
written to within a moment, the feed reports it once as *added* — the panel treats that as "load
everything for this design".

## When the agent writes HTML before design.json
The agent owns `design.json`; the service keeps its own copy of the service fields (kind, brief,
linked chat, project folder, preset, created, comments) in `.chamber/state.json`, and that copy
normally wins. An agent that writes `index.html` (or screen files) first used to lose its brief,
project folder and kind: the service saw the folder, filled in defaults, then wrote those
defaults over the agent's `design.json` when it arrived. Now:
- **Folder seen before design.json.** When there is no `state.json` and `design.json` is missing
  or only half written, the service guesses from the files (`index.html` means a page, anything
  else a canvas) and marks that guess as provisional. The list shows the design with the usual
  "no design.json yet" warning. Nothing is written into the agent's files.
- **design.json lands.** As soon as it parses, the agent's values replace the guess: kind (an
  unknown kind keeps the guess), created, brief, linked chat, project folder and preset. Values
  the service cannot use, such as a linked chat id that is not text, become the normal fallback.
  The service then only adds what the agent left out (`version`, `comments`, `entry` for a page);
  it never changes a value the agent wrote correctly. It does not matter how long the agent
  takes between the two files.
- **Comments before design.json.** They are kept in `state.json` only, and no `design.json` is
  made up for them. When the agent's file lands they are merged into it; if the agent's file
  also has comments, the ones with new ids are added and the service's copy wins on a shared id.
- **Renaming or linking a chat before design.json.** The user has claimed the folder: the
  service writes a minimal `design.json` (as for any folder without one) and the provisional
  phase ends. The defaults then stay, and a `design.json` the agent writes afterwards is merged
  the normal way, with the service's fields winning.
- **The agent writes design.json first** (what the instructions ask). The service takes its
  values straight away, including its kind, even when `index.html` does not exist yet.
- **Changing the kind.** While a design has no page or screen file yet and nobody has commented
  on it, the agent may switch it between page and canvas in `design.json` and the service
  follows. After the first file or the first comment the kind is fixed and the service puts it
  back if the agent changes it.
- An agent that never writes `design.json` leaves a design that still works: it is listed, opens,
  and keeps its comments in `state.json`.
- **A `.chamber` that is a link or not a folder.** The agent can replace a design's `.chamber` (or its
  `state.json`) with a link, to a folder outside the designs folder or to another design's `.chamber`.
  Nothing is read or written through it: the design reads as having no `state.json` (its values come
  from `design.json`), and a comment, a rename or a chat link answers "This design's .chamber is not a
  normal folder, so Design Chamber can't save its changes. Ask the agent to remove it." The watcher's
  merge writes nothing for it. A missing `.chamber` is still made on the first write. Check and look
  runs, handoff and system-copy recovery also never remove or move anything through such a link. A link
  that loops or points nowhere answers the same sentence, never a server error. A design system's
  `.chamber` works the same way ("This design system's .chamber is not a normal folder, ..."), and its
  example pictures fail instead of starting a browser profile in it.
- **What is still possible.** The service checks each folder with lstat and then uses it. An agent
  that swaps a real folder for a link in the moment between the two can still get one write or removal
  through. Closing that needs no-follow file calls Node does not offer on every platform.

## Items of other types (Phase 4)
The service looks at what a folder is before it reads anything else in it. A folder with `design.json`,
`index.html`, a `screens/` folder or `.chamber/state.json` is a page or canvas, read exactly as before (a stray
`artifact.json` beside them is ignored with a warning). A folder with only `artifact.json` is an item of another
type, such as a whiteboard or a data page. Every page and canvas route answers 409 for such a folder before it reads
or writes anything, and the list never shows it as a design. The full rules, the unknown card and what the routes
answer are in [Item types](library-types.md).

## Loose HTML files in the designs folder
Only folders are designs, so an HTML file an agent saved straight into the designs folder
(`Designs/pricing.html`) never shows up as one. The service lists those files with the designs:
plain `.html` and `.htm` files only (any letter case), never hidden files, folders, shortcuts
(symlinks) or other files such as the `AGENTS.md` guide. The list holds the 20 newest names and
a count of all of them; with hundreds of files, only the first 200 by name are checked for their
date and size. The live feed reports a *loose* change when a file is added or removed.

Importing one makes a new page from it: the file is copied byte for byte into a new page folder
as `index.html`, titled from its `<title>` (or from the file name: `pricing-v2.html` becomes
"Pricing v2"), and then the original is moved into `.trash/` as `<name>-<date and time>.html`
(keeping its own `.html` or `.htm` ending), with `-2`, `-3`… if that name is taken. Nothing is deleted. The service only imports a file that
is still in the designs folder, as a real file and not a shortcut, when the click arrives;
anything else answers "That file is no longer in your designs folder." A second click while one
import runs answers "That file is being imported already.", and files over 20 MB are refused with
a sentence asking the user to move it by hand. If the copy fails, the half-made page goes to
`.trash/` and the original stays where it was. If only the move to `.trash/` fails, the page is
still made and the original stays in the folder (the user ends up with two copies, never none).
Sibling files the HTML refers to (images, CSS) are not copied; the page's missing-files status
shows them. The copy is Design Chamber's own write, so the build strip never shows it as the agent
writing; an agent's later change to the page still shows. The page's `.chamber/state.json` notes the
file it came from (`importedFrom`: its old path, a sha256 of its bytes and the time).

## Edge cases
- If the service restarts, the panel's next poll sees a new run id and reloads everything.
- A message too large for one request (an assistant message for "Open as page") is uploaded
  in pieces and joined by the service; unfinished uploads expire after 10 minutes. A brand file
  for a design system is uploaded the same way as base64 and decoded piece by piece (at most two
  at once, 21 MB each; see [Design system brand files](design-system-brand-files.md)).
- The outbox (a revision waiting for the right chat to be selected) holds one message and
  is delivered exactly once, by the rail or the Work Status frame of that chat. After 10 minutes it goes
  into the chat's message box to check instead of being sent.
- "Open as page" leaves one open request (`DELETE /open-request` takes it, once; 2 minutes)
  so the rail opens the new page.
- A Designs folder that cannot be created or written is refused with a sentence chosen by the
  error code (missing drive, no permission, part of the path is a file, read-only or full drive,
  in use, path too long) — never the raw system message.
- Folder names come from the title, at most 48 characters, cut at a word boundary.
- A designs folder the service is not allowed to read shows an error with that sentence (and on
  macOS the privacy switch to turn on), not an empty list.
- Platform details (which runtime runs the service, browser discovery, Snap/Flatpak, file
  managers for "Show in folder"): `docs/testing/PLATFORMS.md`.

## Design checks
Two routes: `GET /designs/:slug/checks` and `POST /designs/:slug/checks/run` (and `purpose: "checks"` on the prompt route). See [Design checks](design-checks.md). The service runs the static checks itself on every change and renders only on request, one design at a time. An item of another type with checks of its own goes through the same two routes (see [Item types](library-types.md)).

## Data pages (Phase 4)
The service reads and changes data pages through `/data/:slug/...` (routes in [Data pages](data-pages.md#the-service-side-wp-d1d)).
What it keeps to on disk:

- **Staged data files.** A file added to a data page is sent with `POST /uploads` and `purpose: "data-file"`. It goes
  to `<designs folder>/.chamber/uploads/<id>.part` on disk, never into memory, at most 50 MB, one at a time. The file
  is made fresh for each upload (never one that is already there), readable by you only, and checked to be the same
  file on every chunk, so a link, a missing target or a pipe put in its place is never written, read or removed. A
  chunk sent twice is written once. Cancel, ten minutes after the upload started, or the next start of the service removes the
  `.part` file; nothing else in that folder is touched, and a `.chamber` or `uploads` folder that is a link is refused.
- **Judged by content.** Before a file is added the service looks at its bytes, not its name: an old Excel
  workbook, a zip that holds no workbook (XLSX is read), a picture, a PDF, a program, markup, or text with NUL or control bytes is refused with a sentence.
  The saved name gets the extension the content calls for.
- **The data key.** Settings that only Design Chamber may change (`.chamber/data/live.json`) carry a check value made
  with a 32-byte key kept in `data-key` beside `settings.json` (so `DC_SETTINGS_PATH` moves it too). The key is made
  the first time a setting is saved, readable by you only, and never shown, logged or sent. A `live.json` the agent
  edited, or one from another computer, reads as the defaults.
- **The approval counter.** `data-approvals.json`, beside the key and readable by you only, holds one number per data page.
  It is raised before an approval is taken back, so an older `live.json` put back approves nothing
  ([Live data sources](data-sources-and-refresh.md)). It is written whole, and a link in its place is never followed.
- **No network.** Only files, saved rows and sources worked out from them are read in this build; a web or agent source
  says it is read in a later version.
- **Web addresses of data pages.** Besides Capture, the one place the service asks the internet for something: an address the
  user approved, when they click, or when they open a page they set to refresh. Private addresses are refused as in Capture,
  and there is no timer ([Live data sources](data-sources-and-refresh.md#refreshing-a-web-address)). Off in this version.
- **The refresh chat of data pages.** The one time the service starts a chat or writes to one: a click on Refresh for a source
  the user's agent reads. It asks OpenChamber to start, send, look at the status and stop, never for the agent's answers, and
  listens to the turn events OpenChamber already sends it
  ([Live data sources](data-sources-and-refresh.md#refreshing-through-the-agent-the-refresh-chat)). OpenChamber asks the user
  to approve this permission after the update. Off in this version.
- **The chat prompt.** `POST /designs/:slug/prompt` answers a data page with its own messages (`continue`, `ask`,
  `checks`): the page by title and folder name and the `dc read` outline, never a row or a value (see
  [Data pages](data-pages.md#rules-it-keeps)). The link to its chat is kept in the page's service state, set with
  `PATCH /designs/:slug`.
- **Rows behind a number.** `POST /data/:slug/rows` with a `ref` answers `total` as every row behind the number and
  pages through the first 500.

## Where it lives
`src/service/compose.ts` (wiring), `src/service/main.ts` (process entry), `src/service/paths.ts`
(containment and folder names), `settings.ts` / `root.ts`, `store.ts`, `watch.ts` / `changes.ts`,
`pace.ts` (quiet mode), `session-marks.ts` (sidebar marks),
`uploads.ts` and `staged-uploads.ts` (data files on disk), `outbox.ts`, `loose.ts` (loose HTML files), `artifacts/` (items of other types), `data/` (data pages), and the routes in `src/service/routes/`. Tests: `test/service/**`
(`test/service/integration/` runs the built service end to end).
