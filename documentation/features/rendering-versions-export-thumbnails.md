# Rendering, versions, export and thumbnails (the service side)

What the local Node service does behind the panel and page. All of it is invisible until the
UI (WP4/WP5) surfaces it; this page describes the behaviour a user will eventually see.

## Rendering a design inside OpenChamber
Agent-written HTML cannot load its own files inside OpenChamber's sandboxed frames, so the
service **bundles** each document into one self-contained HTML string first:
- stylesheets become `<style>` blocks, following `@import` chains (max 8 deep, loops skipped);
- images, fonts, media, favicons, `srcset` candidates, `poster` and inline `style` URLs become
  `data:` URLs;
- `<script src>` files are inlined (a `</script>` inside them is escaped so it cannot break out);
- `<iframe src>` documents are bundled recursively into `data:` documents.

Anything that cannot be bundled is reported, never hidden: **missing** (file not there),
**blocked** (points outside the design folder, `<object data>`, `file:`/drive/UNC paths),
**external** (remote URLs — OpenChamber's content policy blocks them). Documents over 60 MB are
refused. Bundles are cached (256 MB LRU) and keyed by content, so a change to any input file
produces a new render; answers larger than one host message are split into ≤ 6 MB chunks that
the guest reassembles byte-exact. Each render carries a marker at the start of `<head>`; the
page swaps it for its small helper script (hover/click picking, pins, scroll, links) before
loading the document into a sandboxed frame. Exports never contain the marker. Viewing an old **version** renders the snapshot's files.

## Versions
The service snapshots the design folder (everything except `.versions/`, `.chamber/`, the
thumbnail, the macOS Finder files `.DS_Store` and `._*`, and the top-level `references/` and
`handoff/` folders; `design.json` without comments) as content-addressed objects. `references/`
holds the design's input material and `handoff/` the bundle Design Chamber writes, so neither is
design content: adding or changing them makes no new version, a restore never deletes or writes
them (an older version that listed files there restores without them), the ZIP export leaves
them out, they never redraw a thumbnail or plan a check, and the folder watcher does not count them as the agent writing. A change in
`references/` refreshes only the references list; `handoff/` is ignored. On Windows and macOS the
folder names match in any letter case. A folder with either name deeper down (`assets/references/`)
is ordinary design content. The rule lives in one place, `src/shared/design-files.ts`.
A canvas's `layout.json` (the user's arrangement, Phase 4) is design content like any other file: a
version keeps it and a restore brings it back. Viewing an old version shows how it was arranged
(`GET /designs/:slug/versions/:vid/layout`). See [Free canvas](free-canvas.md).

Snapshots are taken:
- automatically 8 s after the files go quiet, immediately when an agent turn completes (the
  selected chat's, or a linked chat's that is not selected — seen in the project's sessions list
  while any Design Chamber frame is open),
  on "Snapshot now" (manual), and around every restore;
- snapshots of an unchanged folder are skipped (dedupe by tree hash); when an agent turn ends
  after the quiet-period auto snapshot already caught its files (within 30 minutes), that auto
  version is relabelled "After agent turn" instead of being skipped;
- the newest 100 versions are kept; unreferenced objects are garbage-collected;
- **restore** first saves the current state as a *restore-point* version, writes the old files
  back, deletes files that did not exist then, and records a *restored* version. Comments and
  the linked chat session are never touched by a restore. The version being restored is never
  pruned by its own restore point, even when the history is full. When the current files are
  too large for a snapshot (over 1 000 files or 100 MB) no restore point can be kept, so the
  restore is refused with a sentence saying so and nothing is changed. On Windows and macOS, where
  file names ignore letter case, a file whose name changed only in case since the version
  (`logo.png` now, `Logo.png` then) is the same file: the restore writes the old bytes and keeps it.
- the answer to a restore also names `before`: the version that holds the state from just before
  the restore (the restore point, or the newest version when the files already matched it).
  **Restore with Undo:** the UI restores at once and offers **Undo** for 10 seconds, which is one
  more restore of `before`. If `before` has the same tree as the restored files the notice says
  "vN matches the current design" and offers no Undo. A service that sends no `before` still
  restores; the UI then shows no Undo.
- the version list on disk (`.versions/index.json`) is treated as untrusted: an entry naming a
  path outside the design folder (or an object that is not a content hash) is dropped on its own,
  so a restore can never write anywhere else and the other versions stay in the list.

### When the version list is damaged
A torn write, a stray edit by an agent or a sync tool, or a Windows file lock can leave
`index.json` unreadable. The service never lets that cost the history:
- **One backup.** Every write of `index.json` is followed by a byte copy, `index.bak.json`. An
  unreadable or missing `index.json` is rebuilt from it (the newest version may be missing).
- **Damaged files are set aside, not overwritten.** Before the next save replaces `index.json`,
  the damaged bytes move to `index.damaged-<time>-<id>-<kind>.json` in the same `.versions`
  folder. `kind` is `entries` (some entries were dropped), `recovered` (rebuilt from the backup)
  or `reset` (no usable backup, so the list starts again; new version numbers never reuse old ones).
  Every reset also leaves a small note naming every stored file, so cleanup keeps them even when the
  damaged text names none (an emptied or `{}` file).
- **Nothing is deleted on a guess.** Cleanup keeps every stored file that the live list, the
  backup or any damaged copy still names (found by a plain text scan, so a half-written file
  still counts). If any of those cannot be read, that cleanup run is skipped.
- **Kept for 30 days.** At most the newest 5 damaged files are kept, each for 30 days. After
  that they are deleted, the notice goes away, and files only they named can be cleaned up.
- **Read errors are errors.** A locked or unreadable `index.json` (not just a missing one) fails
  the request with "could not read this design's version history right now"; nothing is written
  and the next try works once the lock clears.
- **A newer Design Chamber.** An index whose `version` is above 1 is left untouched. Saving and
  restoring are refused with a sentence saying to update the extension, and the list shows a notice.
- **`.versions` stays inside the design.** If `.versions` is a link (pointing out of the design
  folder, or to a folder inside it such as `assets/`, or looping) or not a folder, saving, listing and
  restoring are refused with "This folder's .versions is not a normal folder, so Design Chamber can't
  keep versions there. Ask the agent to remove it." The same goes for a link one level down: `objects`,
  a bucket inside it, a stored file, or `index.json`, or its backup (a linked backup is refused only when it has to be read; otherwise the next save replaces the link with a plain file). No object is written, read or
  deleted through such a link, so another design's history is never touched. The clean-up of unused
  stored files walks only real folders and skips a linked one. A restore never reads `state.json`
  through a linked `.chamber`.
- The list route reports a `history` state (`repaired`, `recovered`, `reset`, `unsupported`) while
  a notice applies; the Versions drawer turns it into a banner. Listing only reads: the set-aside
  happens on the next save or restore.
- **Restore keeps live comments.** The current comments come from the store's resolved state
  (state.json, or rebuilt from the live `design.json` when state.json is missing, as on an
  agent-made design). If the version's `design.json` does not parse, there is no state.json and
  comments exist, restore is refused ("Nothing was changed") before anything is written.

### Design system history (Phase 2.5)
A design system (`_systems/<id>/`) keeps its history the same way, with the same code: the same
tracked set (everything but `.versions/` and `.chamber/`), the same caps (1 000 files, 100 MB, the
newest 100 versions), cleanup, damaged-list handling and restore. The differences:
- Sentences say "design system" instead of "design" ("could not read this design system's version
  history right now").
- Auto snapshots follow the system's own change events (`system` events with `files` or `added`),
  never a design's. Version events go out as `system` events with `systemChange: "versions"`.
- A system has no `design.json`, so a restore writes every file back exactly as stored; there are no
  comments to keep. The restore never touches `.chamber/` (state, edits ledger, checks).
- Snapshots and restores wait for the system's lock, so they never overlap a revision bump. Once a
  restore lands, the revision is bumped when the files moved away from the last revision, and the
  changed sections read Not reviewed again.
- Extra reasons: `resync` ("Before re-sync") and `repo-read` ("Before reading" the project repo) for systems;
  `system-change` and `system-update` for a design whose copy of a system is set or updated.
- Routes: `GET /systems/:id/versions`, `GET /systems/:id/versions/:vid/diff`,
  `POST /systems/:id/versions/:vid/restore`, answered like the design ones. A system kept in a
  project repo will refuse Restore (only View and Compare); that refusal is not built yet.

## Export
Because a guest frame cannot download files, the service writes them itself:
- **ZIP** — the whole design folder (without `design.json`, the macOS Finder files, `references/` or `handoff/`) under `<slug>/`;
- **single-file HTML** — the bundled document with every asset inlined (no bridge marker),
  for a page or one chosen canvas screen.
The ZIP is written to disk file by file as it goes, so a large design does not freeze the
service (other requests, live updates and thumbnails keep running), and memory use is about
the largest single file. Photos, video, fonts and other already-compressed files are stored
as they are; everything else is compressed. A single file over **512 MB** is refused with a
message naming it (move it out of the design folder and export again). Two exports started at
the same moment get different names (`x.zip`, `x (2).zip`).
Files land in `~/Downloads` (or a configured downloads folder, falling back to
`<designs root>/.exports` when it cannot be created), named `<slug>.zip` /
`<slug>[-<screen>].html` with ` (2)`, ` (3)`… on collisions. **Show in folder** then opens the
OS file manager — but only for paths the service itself issued this run, or a design folder;
every other path is refused.

## Still pictures and motion
Exports (PNG, PDF, slides, board and data pictures), checks, `design_look`, thumbnails and web page captures are
still pictures, so entrance animations are taken to their end first. Otherwise a headline that fades in is
pictured half faded, or not at all.

- Finite CSS animations, transitions and Web Animations are finished, also inside open shadow roots.
- Endless ones are cancelled, so the element shows its own resting style (a spinner unturned, a marquee at its
  start). If that style would hide something that was showing (a CSS slideshow whose slides rest at opacity 0,
  scaled to nothing, clipped away or moved off their box), it is held at the frame it was on instead.
- Paused ones are left alone, since holding one frame is on purpose (a gauge drawn with a negative delay), and so
  are ones driven by scrolling.
- It happens again before each picture, so what scrolling starts is finished too. A page that keeps starting new
  animations gets three passes and is then pictured as it is.
- A page that goes somewhere else or reloads stays where it is while it is pictured, so a splash screen that moves
  on when its entrance ends is pictured as the splash. A check still reports where it wanted to go as a blocked
  request. A web page capture follows redirects until the page has loaded, and from then on it stays too.
- A thumbnail waits 1.5 s after the page has loaded, so it shows what a script brings in on a short timer.
- Motion a script draws itself, frame by frame, isn't touched.
- `design_look` with `frames`, the motion check's frames, Present and Play are unchanged.

The step runs apart from the page's own script (`src/service/check/still.ts`), so a page that redefines the
animation functions can't change or hold it.

## Thumbnails
Headless Chrome/Edge screenshots: 320 px wide, the design's
first viewport, network blocked and in the light colour scheme (like the wall's artboards, whatever the OS
setting) so the thumbnail matches the in-app render. The PNG is
cached at `<design>/.thumb.png` with its render key in `.chamber/thumb.json`, regenerated
2 s after content changes, killed after 20 s, one at a time. A design is pictured by driving the browser, so
its motion can be ended; a browser that can't be driven falls back to the one-shot `--screenshot` command, which
takes the page as its animations start. A picture already on disk is redrawn when the design next changes. Without any installed browser the
state is `unavailable` and the UI falls back to live mini-frames.
A canvas whose `layout.json` names a board with **Set as thumbnail** (Phase 4) is pictured from that
screen at that viewport instead; the choice is part of the thumbnail's key, so changing it redraws the
card. A choice that names a gone screen or size, or a screen not written yet, falls back to the default
above. See [Free canvas](free-canvas.md).

Nothing is written or read through a link here either. If a design's `.chamber` is a link or not a folder, no
browser starts and the answer is "Design Chamber could not create a work folder for the thumbnail."; a
`.thumb.png` or `thumb.json` that is a link is never shown, and the next picture replaces the link itself, not
the file it points at. A picture that can't be saved (`.thumb.png` is a folder, the disk is full) answers
"Design Chamber could not save the thumbnail.", said once and tried again on a refresh or a change.

## Whiteboards (Phase 4, shipped in PR 3)
A whiteboard is a folder with `artifact.json` and `board.json`. It has no HTML of its own, so the
service treats it differently from a page or canvas. In a build from before whiteboards shipped, every route below
answers "made with a newer Design Chamber" and reads or writes nothing.

**Opening a board.** The editor asks for `board.json` and gets its text with a fingerprint
(sha256) of the bytes. A board over 1 MB comes in a chunk instead of inline. The file is the
agent's, so it is read with care: the size is checked before anything is parsed (5 MB at most),
a `board.json` that is a link or a folder is never opened, and a file that does not parse (the
agent may be halfway through writing it) is not an error. The answer just says the board is
broken and lists what is wrong, and on request names the newest version whose board still reads.

**Saving.** The editor never sends a file. It sends the changes (add this sticky, move that one)
with the fingerprint of the board they were made on. The service then:
1. checks the board on disk still has that fingerprint, and answers "the board changed" if not, so
   the editor can fetch it, put the user's changes on top and try again;
2. applies the changes and reads the result back by the same rules as any board file. A result
   that breaks a rule is refused and nothing is saved;
3. takes a "Before your edits" version first (one per minute of editing, like a design);
4. writes the file only if it still has the fingerprint from step 1. If the agent saved in
   between, its write is kept and the user's changes go round again;
5. tells every open view that the board changed, who changed it and the new fingerprint, so the
   view that saved does not reload its own work.

A half-written or linked `board.json` is never written over. Keys and item types a newer build
added are kept exactly as they were. A save sent twice (a retry) is saved once.

**Versions.** A board is versioned like any item: `artifact.json` and `board.json` are
snapshotted, restore brings them back, and the service's own files in `.chamber/` are never part
of a version.

Pictures and videos of 256 KB or more in `assets/` are kept without copying them where the disk
allows. The first that works wins:
1. a copy-on-write clone (APFS, Btrfs, ReFS), which takes no extra space;
2. a hard link to the file, which is then made read-only, so nothing can change the kept version in
   place (an agent replacing the file writes a new one, which is fine);
3. a plain copy, up to 100 MB per version;
4. past that, only the file's fingerprint is kept ("by reference").

Every kept file is checked against its fingerprint; one that changed while it was kept is kept
again. These files count against the board's own 250 MB, not the 100 MB a version may hold, so a
150 MB board still gets its versions. A file that already has another hard link (one that also
lives outside the Designs folder, say) is never linked and made read-only, since that would change
the other file too; it is copied instead. Past 275 MB of these files (the board's 250 MB and a tenth)
no version is kept at all, `board.json` included, because a version without its pictures would bring
back a board with holes in it; a restore that needs a restore point then refuses and says so: "This
board's pictures and videos come to more than 275 MB, too much to keep a restore point...".

Restore on Windows makes read-only files writable before it replaces or removes them (macOS and
Linux replace them as they are, so nothing's mode changes there), leaves a file alone when its bytes
already match, and brings the rest back the same way. A file kept by reference that has been changed
or deleted since can't come back; the restore still brings everything else back and says so: "2
pictures in this version were changed or deleted since, so they couldn't be brought back." Cleaning
up old versions drops a linked copy, never the file in the board.

**Thumbnail and pictures.** A board's picture is drawn by Design Chamber itself: an SVG of the
first board page with the fonts inlined, inside a small page of our own, shown under the same
strict content policy as every trusted document. Text from the board is escaped on the way in, and
the finished document is checked once more before it is handed out: any tag, event handler or
link that our own drawing code never produces fails the picture.

The library's thumbnail queue uses this picture. The same offline browser takes it at the size the
drawing names: board page 1, at most 320 px wide, cut at 400 px tall, with a content policy in the
page that allows no script. The PNG and its key are kept only in the board's `.chamber/` folder
(`thumb.png`, `thumb.json`), never beside the board's own files. The key is a fingerprint of the
drawing, so a save that changes nothing visible does not take the picture again. The first time a
board is asked for in a run, the picture on disk is shown while the board is drawn again to check it
is still current. A board that can't be drawn (the agent halfway through writing it) keeps its last
picture, or answers "Design Chamber couldn't draw this item's picture." if it never had one.
Without a browser it is "unavailable", like a design. A build that does not ship whiteboards
answers "made with a newer Design Chamber" here too and draws nothing.

Nothing is written or read through a link. If the board's `.chamber` is a link (to a folder outside
the designs folder, or to another item) or is not a folder, no browser starts and the answer is
"Design Chamber could not create a work folder for the thumbnail."; a `thumb.png` or `thumb.json`
that is a link is never shown, and the next picture replaces the link itself, not the file it points
at. If the picture can't be saved (the disk is full, `thumb.png` is a folder) the answer is "Design
Chamber could not save the thumbnail.", said once: it is tried again on a refresh or when the board
changes, not on every ask. A browser that does not stop when told to is killed two seconds later, so
one stuck capture never holds up the others and no browser is left running after the service ends.

**The card.** The library card shows the number of board pages and items. A board over 1 MB is
not read again for every card: the service keeps the counts in `.chamber/board-facts.json` and
uses them only while the file's size and time still match.
