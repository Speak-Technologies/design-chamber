# Design Chamber — Known Issues

Minor issues found in review and accepted for now. Each has a fix prompt: paste it to the
owning agent to fix it. **When an entry is fixed, delete it** in the same commit — this file
lists what is open, git history holds what was closed. Anything serious does not belong here;
it blocks the merge instead. Anything nobody can hit does not belong here either: an entry is
added only if it passes the bug test in `.agents/rules/review-standard.md` (who it reaches,
seen or unseen, can it actually happen).

KI-2…KI-5 were fixed in the smoke fix round (2026-10-27); see `documentation/smoke/REPORT.md`.
KI-6 and KI-7 were fixed on 2026-11-01 (kind inferred on take-over; no em dashes in app copy).


<!-- entry format:
### KI-1 — short title
🟣 Minor · found YYYY-MM-DD · `path/file.ext:line` · owner: agent-name
**What:** the issue, one or two sentences
**Who:** end user / admin / operator · **Seen:** visible in UI / silent — what it affects
**Happens:** the real action that triggers it · common / edge case / rare · **Effect:** what the person experiences
**Why not fixed now:** reason
**Fix prompt:**
> self-contained prompt for the owning agent: what to change, the test to add, the gates to run
-->

### KI-9 — ZIP export silently leaves out a file it could not read
🟣 Minor · found 2026-11-08 · `src/service/export.ts:96` · owner: backend-developer
**What:** the ZIP source reads each file with `readFile(file).catch(() => null)`, and `null` means "vanished, skip it". Every read error is treated that way, not only a missing file, so a file that exists but cannot be read is dropped and the export still reports success. Older than phase 0b (master had the same catch).
**Who:** end user exporting a ZIP · **Seen:** silent until they open the archive and a file is missing
**Happens:** a file in the design is locked by another program on Windows (EBUSY) or has no read permission (EACCES) when Export ZIP is clicked · rare · **Effect:** the toast says the export worked; the ZIP lacks that asset, and the page breaks for whoever receives it
**Why not fixed now:** not introduced by 0b, and rare; logged so it is not lost
**Fix prompt:**
> In `src/service/export.ts` `writeZipExport`, the `read` of each ZIP source should answer `null` only when the file is gone (`ENOENT`, also from the `stat` above it); any other read error should fail the export with a plain sentence naming the file, for example "Design Chamber could not read assets/x.png. Close any program that has it open and export again." (map it to an `ApiError`, and make sure the tmp file is still removed, which `deliver` already does). Add a test in `test/service/render/export.test.ts`: on POSIX (skip on win32 and when running as root), `chmod 000` one asset, export ZIP, expect a rejection naming the file and an empty downloads folder; restore the mode in `t.after`. Mutation-check it by putting the blanket `.catch(() => null)` back. Run `npm run check`.

### KI-11 — Checks: a focused group disclosure loses focus when a group above it goes away
🟣 Minor · found 2026-11-08 · `src/ui/components/checks-badge.ts:40` · owner: ui-ux-developer
**What:** `syncChildren` puts each wanted node in place with `insertBefore` before it removes stale children. When a group above a collapsed one disappears (for example "Needs fixing" empties after the agent fixes the errors), the Notes or "From before your latest changes" `<details>` is moved, and moving a focused node blurs it. Proven in Chrome: with groups `[errors, warnings, notes]` and focus on the Notes summary, syncing to `[warnings, notes]` left `document.activeElement` on `BODY`.
**Who:** keyboard and screen-reader users of the Checks popover or sheet · **Seen:** visible (focus ring gone, screen reader loses its place)
**Happens:** the findings are open with focus on a collapsed group, and a refresh removes a group above it · rare · **Effect:** focus drops out of the dialog; the next Tab brings it back to the first control
**Why not fixed now:** the common refresh paths (a check running, files changing with the same groups) keep focus; this only happens when a whole group above the focused one disappears.
**Fix prompt:**
> In `src/ui/components/checks-badge.ts`, change `syncChildren` to first remove every child of `parent` that is not in `wanted`, then insert the wanted nodes that are out of place. That way a node that keeps its relative order is never moved. Add a visual assertion to `test/ui/visual/scenarios/checks.mjs`: focus the Notes summary on a design whose errors group then empties (add a fake-checks hook that clears the static errors and emits `checks`), and check that focus is still on that summary. Run `npm run check` and `node test/ui/visual/shoot.mjs checks --out /tmp/x`.

### KI-12 — Turn events: a design linked in the last moment of a turn gets no turn version from the event
🟣 Minor · found 2026-11-10 · `src/service/turn-events.ts:111` · owner: backend-developer
**What:** with a loaded index, the worker trusts `index.bySession(id)`. The index refreshes `WATCH_DEBOUNCE_MS` + `DESIGN_INDEX_REFRESH_MS` (about 0.6 s, plus the list) after a `design.json` change, so a design whose `sessionId` was written moments before `turn-finished` arrives is not yet in it, and the event takes no snapshot. Reproduced on the composed service: a `turn-finished` posted right after `store.create({ sessionId })` gave 0 turn versions; the same event after the index caught up (305 ms) gave 1.
**Who:** end user restoring from the Versions drawer · **Seen:** visible there: the turn that created or linked the design has no "After agent turn" version (a quiet-period "Auto-saved" one follows)
**Happens:** the agent creates or links a design as its very last action and the turn ends within about a second, with no Design Chamber window open · rare · **Effect:** one turn version missing; the auto version still holds the files, so nothing is lost
**Why not fixed now:** rare, covered by the quiet-period auto version, and only for the turn that first links the design.
**Fix prompt:**
> In `src/service/design-index.ts`, add `settled(timeoutMs): Promise<void>` that resolves once no refresh is scheduled or in flight (or the timeout passes). In `src/service/turn-events.ts` `handle`, for `turn-finished`/`turn-failed` with a loaded index, `await index.settled(...)` (bounded by a new `limits.ts` constant, about 1 500 ms, through the main agent since `limits.ts` is a WP0 file) before `bySession`. Keep the "no disk read for an unknown session" rule: `settled` only waits for a refresh already triggered by a change. Add a test in `test/service/integration/turn-events-composed.test.ts`: remove the index wait before the post and expect one turn version. Mutation-check by skipping the `settled` call. Run `npm run check`.

### KI-13 — Rail reconciliation can link a new design to an old chat that carried a deleted design's chip
🟣 Minor · found 2026-11-10 · `src/guest/flows.ts:87` (`planReconciliation`) · owner: backend-developer
**What:** reconciliation matches a chat to a design by the chip id `design:<slug>` alone. A chip stays on its chat for good and a deleted design's slug is free again, so an old chat still carrying `design:tea` counts as the chat of a new, unrelated `tea`. The service-side linker (`src/service/session-links.ts`) checks the design's created-time marker since `c8f3c26`; the rail path does not. Present since the initial commit (`d3f31fe`).
**Who:** end user working in a project · **Seen:** visible: Continue in chat, Send comments and the ask bar go to the old chat
**Happens:** the user deletes a design, makes a new one with the same title from another chat in the same project, and the rail or page gets a sessions snapshot before the new chat's first message lands (or while the old chat is newer by `updatedAt`) · edge case · **Effect:** the new design is linked to the old chat and stays there, because a link to a chat that still exists is never repaired
**Why not fixed now:** not introduced by the session-links change, and the trigger is an edge case; logged so the rail path gets the same check as the service
**Fix prompt:**
> In `src/shared/agent/chip.ts` `buildChip`, add the design's marker to the chip data: `data: { slug, kind, created: chipMarkerOf(input.created) }` (the host passes `data` back in `GuestSessionsSnapshot` `sessions[].items[].data`). In `src/guest/flows.ts` `planReconciliation`, pass each design's `created` in `DesignLink`, read `item.data.created` (a string from untrusted data: check its type) and count a chat for a design only when the marker equals `chipMarkerOf(design.created)`; an item with no marker counts for nothing, as in `session-links.ts`. Keep the "never move a link to a chat that still exists" rule. Add a test in `test/guest/` with two sessions in one snapshot: an old chat carrying `design:tea` with the old design's marker, a new one with the new marker, and the new `tea` stub; expect the link to the new chat only. Run `npm run check`.

### KI-17 — Checks: text parked where no scrolling reaches still gets a contrast warning
🟣 Minor · found 2026-11-11 · `src/guest/probe/probe.ts:185` (`clippingOf`), `:284` (`visuallyHidden`) · owner: backend-developer
**What:** a box scrolls only towards its bottom and right edges (its end edges in right-to-left or `column-reverse` layouts), but `clippingOf` marks an `auto`/`scroll` axis as scrolling whenever there is content past its far edge, so text sticking out of the start edge (above or to the left) counts as reachable. The page has the same gap: the root never cuts, so the off-screen idiom `position:absolute; left:-9999px` is never hidden. Proven in Chrome: a skip link with `top:-60px` inside a scrolling list, and a body-level link at `left:-9999px`, both get `hidden: false` and a contrast finding. The probe before 9d250e5 gave the same result, so this is not a regression of the C1 rounds.
**Who:** end user reading the Checks badge (and the agent it asks to fix things) · **Seen:** visible: a contrast warning for text nobody can see
**Happens:** a design hides a skip link or label by moving it off screen with a negative offset instead of the 1×1 `sr-only` pattern, and gives it a low-contrast colour · edge case · **Effect:** a false contrast warning; "Ask the agent to fix" sends it to the chat
**Why not fixed now:** older than C1, and it needs low-contrast text in the off-screen idiom; the usual `sr-only` pattern is already hidden.
**Fix prompt:**
> In `src/guest/probe/probe.ts`, treat overflow past a box's scroll-start edge as unreachable: in `paintedText`, before spreading `reach` over a scroll box, cut lines that lie wholly before the box's start edge on the scrolling axis (top and left in a left-to-right, top-to-bottom box; use the computed `direction` and `flex-direction: *-reverse` to find the start edge). Do the same for the document: text whose lines all sit at negative document coordinates (`x + w <= 0` or `y + h <= 0`) is hidden. Keep "scrolling never hides text" for content past the end edge. Add real-Chrome cases to `test/service/check/overlap-scroll-qa3.e2e.test.ts`: the skip link above a scrolling list and the `left:-9999px` link get no contrast finding, while a `column-reverse` chat's older messages still do. Mutation-check by removing the start-edge cut. Run `npm run check`.

### KI-18 — Build strip: a quick second hand edit or Undo can show the user's own writes as the agent's
🟣 Minor · found 2026-11-11 · `src/service/edits/pipeline.ts:341` (`casWrite` records before the rename), `src/service/watch.ts:336-337` (`dropEchoes` forgets on a miss) · owner: backend-developer
**What:** `casWrite` records the new bytes in the self-write registry before `replaceFileIfHashUnchanged` renames them in. If the watcher's flush for the previous hand edit runs `isEcho` inside that record→rename gap, the file still holds the previous edit's bytes, so `isEcho` answers false and the watcher calls `forget`. The previous edit's event is then emitted without `origin`, and when the new rename lands its event is not an echo either (the entry is gone). Reproduced against `createSelfWrites` directly: both `isEcho` calls answer false. The gap is widened by the busy-retry pauses when Windows holds the file just after a rename.
**Who:** end user · **Seen:** visible: the build strip shows "Writing index.html" and counts the file in "Done. Updated N files" for their own edit, against E10
**Happens:** a hand edit and then, within the 250 ms debounce plus the flush, a second write to the same file: most likely Enter then Ctrl/⌘+Z right away, or a rail and a page edit at once · rare · **Effect:** a brief, wrong "the agent is writing" signal; nothing is written wrongly
**Why not fixed now:** cosmetic and timing-bound; the backend QA flagged the gap and the UI side is otherwise correct
**Fix prompt:**
> In `src/service/self-writes.ts`, keep the previous entry for a `(slug, rel)` while a newer write is pending: let `record` hold a small list (the last settled bytes plus the pending ones) and have `isEcho` answer true when the file matches any of them; `casWrite` (`src/service/edits/pipeline.ts:340`) marks the pending entry settled after `replaced` and drops it on `changed`/`conflict` instead of calling `forget` on the whole key. The watcher's `forget` on a miss must not drop a pending entry. Add a test in `test/service/core/self-writes.test.ts`: record A, file A, record B (pending), `isEcho` true (A), then file B, `isEcho` true; and one in `test/service/core/watch-echo.test.ts` with a flush between record and rename. Mutation-check by restoring the old `forget`. Run `npm run check`.

### KI-19 — Edit text: SVG text and other inert text gets the "made by the page's script" reason
🟣 Minor · found 2026-11-11 · `src/shared/source-edit.ts:496` (inert and foreign elements skipped), `src/ui/model/edit-text-model.ts:15` (no `inert` reason) · owner: backend-developer
**What:** the technical design (§3.3, §3.6) gives text in SVG `<text>`, `<template>`, `<title>` and similar its own `inert` reason, "Ask the agent to change it.". The locator skips foreign and inert elements, so nothing matches and the toolbar says `not-in-source`: "This text is made by the page's script. Ask the agent to change it."
**Who:** end user · **Seen:** visible: a wrong reason under **Edit text**
**Happens:** double-click a label inside an inline SVG (a chart axis, a logo wordmark) in Edit mode · edge case · **Effect:** the sentence blames a script that does not exist; the way forward (ask the agent) is still right
**Why not fixed now:** the way forward is the same; copy-level
**Fix prompt:**
> In `src/shared/source-edit.ts` `locateTextTarget`, remember when a candidate with the right tag and text was skipped only because it is `foreign` or `inert`, and answer `{ reason: 'inert' }` when no other match exists. Add `'inert'` to `EditReason` and `REASON_TEXT` in `src/ui/model/edit-text-model.ts` with the §3.3 sentence "Ask the agent to change it." and to `ASK_AGENT_REASONS`. Tests: `test/shared/source-edit.test.ts` (SVG `<text>Q3</text>` and `<template><p>x</p></template>` answer `inert`, a script-made text still `not-in-source`) and `test/ui/edit-text-model.test.ts` (the sentence). Run `npm run check`.


### KI-20 — Restore: the letter-case rule follows the OS, not the drive the designs folder is on
🟣 Minor · found 2026-11-13 · `src/service/versions.ts:767` (`foldsCase()` from `process.platform`) · owner: backend-developer
**What:** `relsToRemoveOnRestore` folds case when the OS is Windows or macOS, not when the designs folder's drive ignores case. On Linux with the designs folder on an exFAT, NTFS or FAT drive (case-insensitive), a restore writes `assets/Logo.png` over the current `assets/logo.png` (the same file there) and then deletes `assets/logo.png`, which removes the file it just restored. The opposite case (a case-sensitive APFS volume on macOS) leaves an extra re-cased file behind instead of removing it.
**Who:** end user on Linux whose designs folder is on a USB or shared Windows drive · **Seen:** visible: an image or stylesheet is missing from the design after a restore
**Happens:** the agent re-saved an asset under a name that differs only in letter case since the version, then the user restores that version · rare · **Effect:** a broken image in the restored design; restoring the same version again puts it back (nothing is lost from the version store)
**Why not fixed now:** older than this diff (before 859c051 the delete never folded case on any OS) and needs an unusual drive setup
**Fix prompt:**
> In `src/service/versions.ts` restore, decide `caseFolds` from the design folder itself rather than `foldsCase()`: probe once per restore (for example `stat` the design folder path with its last segment's letter case swapped and compare `ino`/`dev` with the real folder, falling back to `foldsCase()` when the name has no letters or the probe errors). Pass that to `relsToRemoveOnRestore`. Make the probe a small named function in `src/service/paths.ts` with an injectable `stat` so it is unit-testable on Linux (fake a case-insensitive answer). Add a versions test using the fake that proves the re-cased file survives a restore on a "case-insensitive" Linux folder; mutation-check by forcing the probe to `false`. Run `npm run check`.

### KI-29 — Downgrading to 0.4.0 drops manual project members on its next write
🟣 Minor · found 2026-11-22 · `src/service/folders.ts` (registry schema `design-chamber/folders@1`, additive `projects[]`) · owner: deliberate, no fix planned
**What:** 0.4.0 reads `folders.json` without the `projects[]` key and writes the file back without it, so manual project members filed in 0.5.0 are lost on the older version's next registry write. Folders and their members are untouched.
**Who:** a user who downgrades the extension after filing designs under projects · **Seen:** the designs leave the project groups (they stay in All designs and in any folders)
**Happens:** downgrade, then any folder create/rename/delete/membership change on 0.4.0 · **Effect:** manual project filing is gone; derived project grouping still works
**Why not fixed now:** intended additive-schema behaviour (P26 R-3); the older version cannot know about a key it never had. Documented in `docs/SPEC.md` §6.9 and the technical spec §8.
**Fix prompt:** none. Re-file the designs under their projects after upgrading again; the picker lists projects and folders for exactly this.

### KI-38: Older builds skip pattern and brand entries with the new kinds
🟣 Minor · found 2026-11-27 · `src/shared/system-json.ts` (`ENTRY_KINDS`) · owner: deliberate, no fix planned
**What:** the builder depth work (the release after 0.7.0) adds pattern kinds (`navigation`, `overlay`, `forms`, `data-display`, `feedback`, `states`, `page`, `responsive`, `motion`, `accessibility`) and brand kinds (`colour`, `social`, `email`). 0.7.0 and older read an entry with one of them as a problem ("Its kind must be one of …") and leave it off the board, the panel and the living page. They also ignore `depth`, `pairs`, `outOfScope`, component `sizes` and pattern or brand `example` (kept in the file, not used), and a copy made on an older build leaves out pattern and brand example files.
**Who:** a user who downgrades the extension, or opens the same Designs folder from an older install, after an agent built a system with the new kinds · **Seen:** visible: "N entries couldn't be read" and fewer patterns on the board
**Happens:** downgrade or mixed versions only · rare · **Effect:** those entries are hidden until the user upgrades again; the files are untouched, and the sections whose fingerprints include the new facts may read as not reviewed on the older build
**Why not fixed now:** an older build can't know kinds it never had; the change is additive and nothing is rewritten. Documented in `docs/SPEC.md` §6.7.
**Fix prompt:** none. Upgrade again; every entry reads as before.

### KI-40: Going back to 0.7.0 forgets "Use my default" on a project
🟣 Minor · found 2026-11-27 · `src/service/settings.ts:71` (`normalizeSystemPins`) · owner: backend-developer
**What:** this version stores a project set to **Use my default** as a `follow-default` pin. Design Chamber 0.7.0 does not know that choice and drops the pin when it reads the settings file, and its next settings save writes the file without it. (Same pattern as P26 R-3 for manual project members.)
**Who:** end user who downgrades · **Seen:** silent until they look at Settings or notice new designs using the project's files
**Happens:** set a project to Use my default, then install 0.7.0 or older and change any setting · rare (downgrades only) · **Effect:** under 0.7.0 the project uses the default anyway (that was 0.7.0's behaviour with no pin), so nothing looks wrong there; after upgrading again the project is back on Use the project and the user has to pick Use my default again
**Why not fixed now:** an older build can't be taught a new value; keeping the pin would need the old parser to keep unknown entries, which it never did
**Fix prompt:**
> Nothing to fix in this version. If a future release changes the pin format again, have `normalizeSystemPins` in `src/service/settings.ts` keep unknown well-formed pins (an absolute `directory` and a string `choice`) as they are, ignore them in `effectiveSystemChoice`, and write them back on save, so a newer build's choice survives a downgrade. Add a test in `test/service/core/settings-systems.test.ts` that a pin with an unknown `choice` survives a read and a `PUT /settings` round trip. Run `npm run check`.

### KI-41: A repo's own system line reaches a package the user set to No design system or Use my default
🟣 Minor · found 2026-11-27 · `src/service/instructions.ts:141` (`desiredPinTexts`) · owner: backend-developer
**What:** the per-project note line for a project's own Ready system ("Designs for this project use the design system "Shop UI"…") is keyed by the folder the system belongs to (the repo), and the host sends it to every session under that folder. A pin stops the line only when the pin is on exactly that folder (`samePath`), so a pin on a package inside the repo leaves the repo-wide line in place.
**Who:** end user with a monorepo whose system is registered at the repo root and who opens a package as its own project · **Seen:** silent, in what the agent reads
**Happens:** pin `/work/shop/packages/app` to No design system or Use my default while Shop UI belongs to `/work/shop`, then ask for a design in that package's chat · edge case · **Effect:** the chip and RULES.md correctly link nothing (or the default), but the note beside every chat in that package still says designs use Shop UI, so the agent gets two answers and may ask or pick the wrong one
**Why not fixed now:** the design's own RULES.md, which the agent reads first, is right; the note is one line
**Fix prompt:**
> In `desiredPinTexts` (`src/service/instructions.ts`), for every pin under a project-owned system's folder (`isInsideOrEqual(directory, pin.directory)`) whose choice is `none` or `follow-default`, or names another system, give that pin's folder its own line (`""` for none, the default's or the pinned system's `buildPinInstruction` otherwise), so the narrower folder overrides the repo-wide line in its sessions. Check in `GUEST_SERVICES.md` that a deeper directory's instructions win or are both shown; if both are shown, add a line such as "This package uses no design system." instead of `""`. Add a test in `test/service/core/pin-instructions.test.ts`: a system owned by `/work/shop`, a `none` pin on `/work/shop/packages/app`, and assert the package folder gets a text that does not name the system. Run `npm run check`.

### KI-44: On a zoomed-out rail, later lines of a wrapped row lose their labels
🟣 Minor · found 2026-12-09 · `src/ui/wall/board-set.ts` (label crowding rule) · owner: ui-ux-developer
**What:** at Fit on the rail (about 5 to 7% zoom), a row of 4 or more screens wraps to 2 per line and the existing crowding rule hides the labels and ⋯ of every line after the first. Direction grids do the same; a row's title-only labels make it more noticeable.
**Who:** the OpenChamber user on the rail · **Seen:** visible
**Happens:** open a canvas with a row of 4 or more screens on the rail and press Fit · common for long rows, rare otherwise · **Effect:** the boards on line 2 and later have no name or menu until the user zooms in
**Why not fixed now:** inherited from direction grids; zooming in shows them, and the page is unaffected.
**Fix prompt:**
> In the wall label layout (`src/ui/wall/board-set.ts`, the rule that hides crowded labels), keep at least the ⋯ (or a one-letter title) for each board of a wrapped row or direction grid when the gap above it has room, as the spec's "titles or at least its ⋯" asks. Add a step to `test/ui/visual/scenarios/row-marks.mjs` that asserts every member of the 12-screen row has a visible label or ⋯ at Fit on rail 320. Run `npm run check` and `node test/ui/visual/shoot.mjs row-marks --out <scratch>`.

### KI-45: Lines inside a wrapped row sit tight against each other
🟣 Minor · found 2026-12-09 · `src/guest/camera.ts` (`placeGrid` line gap) · owner: backend-developer
**What:** when a row wraps (rowColumns on the page, 2 per line on the rail), the labels of line 2 touch the bottom of the boards in line 1, because the gap between lines is smaller than the room a label needs at Fit.
**Who:** the OpenChamber user · **Seen:** visible, cosmetic
**Happens:** any wrapped row viewed zoomed out · common for wrapped rows · **Effect:** readable but cramped; labels look attached to the wrong board
**Why not fixed now:** cosmetic; nothing overlaps or is hidden.
**Fix prompt:**
> In `src/guest/camera.ts`, give the line gap inside a wrapped row group (and direction grid) the same label room the header gap reserves, in world units scaled like `spaceGroupRows` does. Update `test/guest/camera.test.ts` for the new y positions and keep `wall-picture.ts` in step if it mirrors the gap. Run `npm run check` and the row-marks visual scenario.

### KI-59: A web picture in a design is missing from its picture, PDF and slides export, with no note
🟣 Minor · found 2026-12-19 · `src/service/check/render.ts:26` (render CSP `img-src data: blob:`) · owner: backend-developer
**What:** the offline render that picture, PDF and slides exports use blocks every remote image by its security policy before any request is made (on purpose: exports work offline and never call out). An `<img src="https://…">` in a design therefore comes out as an empty box, and neither the export sheet nor the finished notice says anything.
**Who:** the OpenChamber user exporting a design whose agent linked a picture from the web · **Seen:** visible in the exported file, but nothing tells them why
**Happens:** the agent writes a remote image URL instead of saving the picture in `assets/` (the guide tells it not to, but it happens) · edge case · **Effect:** the exported PNG/PDF/PPTX has a blank where the picture was; the user may send it on without noticing
**Why not fixed now:** the block is correct; only the missing note is the bug, and the check already flags remote resources on the wall ("N remote")
**Fix prompt:**
> In the export render (`src/service/export/runners.ts`, where each artboard's `InspectResult` is read), count images whose `src` is not `data:`, `blob:` or the document origin (the render's probe can report `img.currentSrc` and `naturalWidth === 0`), and add a skipped/notes line to the job result: "2 pictures from the web aren't in the export. Save them in the design's assets folder." Show it in the export sheet's plan (when the last check saw remote resources) and in the finished notice. Add a test in `test/service/export/` with a design holding `<img src="https://example.invalid/a.png">` that asserts the note. Run `npm run check`.

### KI-60: In Present, a save the old screen finishes after the swap leaves the new screen showing older data
🟣 Minor · found 2026-12-19 · `src/ui/model/present-data-model.ts:66` (`changed`) and `src/ui/wall/board-set.ts` (`dataChanged`) · owner: ui-ux-developer
**What:** the screen that just left the stage may still save (by design: "it can still finish a save it had started"). That save makes the screen now on stage stale (`fresh()` turns false), but nothing reloads a screen while it is on stage, so it keeps drawing the old data until the user moves away and back. Reproduced on the model: Cart on stage, Checkout preloaded, Next (Checkout `show`), Cart's save accepted, Checkout `fresh` = false.
**Who:** the OpenChamber user presenting a design that saves on a timer (a debounced autosave, a save after an animation) · **Seen:** visible: the new screen shows the state from before the last change
**Happens:** pressing Next within the design's save delay after changing something · rare (a save from a click lands before any human key press; only delayed saves hit it) · **Effect:** Checkout shows the old cart until the user goes back and forth; nothing is lost
**Why not fixed now:** rare, and the same race existed before screens were preloaded; the fix needs a reload of the screen on stage, which must not blank it
**Fix prompt:**
> In `src/ui/wall/board-set.ts` `dataChanged`, when the writer is an off-stage board (the leaving or fading one) and the board on show is no longer `stageData.fresh`, reload the board on show the way a promoted stale spare is reloaded: keep the leaving screen up (or a still copy) until it is ready so the stage never blanks. Add a case to `test/ui/present-data-model.test.ts` for "a save from the screen that left makes the one on show stale" and a step to `test/ui/visual/scenarios/present-data.mjs` (a design that saves 300 ms after a tick, Next at once, the next screen shows the new value). Run `npm run check` and the present-data scenario.

### KI-62: A screen moved or copied into view can end up tucked under the notice that announces it
🟣 Minor · found 2026-12-20 · `src/ui/wall/wall.ts:442` (`revealScreen`) · owner: ui-ux-developer
**What:** a screen action (Move up/down, Duplicate) pans the moved row into view with a margin above it, and its notice ("Moved Checkout up") appears above the wall at the same moment. Since 9a7263c the camera follows the wall's edge for a moved view too, so the part of the edge's slide still to come after the pan pushes the row that much closer to the edge. Reproduced at page 1400, zoomed in so the row is taller than the wall, Move up: the row's ⋯ was 35.6 px below the wall's top before 9a7263c (both runs) and 15.1, 26.0 and 20.9 px below it at 9a7263c. When the refresh lands before the ease starts, the whole 50 px is lost and the label sits behind the notice (78 px notice and 12 px margin on the rail).
**Who:** the OpenChamber user · **Seen:** visible
**Happens:** a screen action from the ⋯ menu with the wall zoomed in or panned so the row has to be brought into view, the notice not already up · uncommon · **Effect:** the moved row's label and the top of its board are partly or fully under the notice; a pan shows them
**Why not fixed now:** cosmetic with a one-gesture workaround; the boards holding still under a notice (the point of the change) works
**Fix prompt:**
> In `src/ui/wall/wall.ts` `revealScreen`, aim at where the wall's top edge will settle, not where it is mid-slide: measure the surface live (`ctx.surfaceRect()`, not the `ctx.surfaceSize` the resize observer last wrote) and add the part of the notice ease still to come (the wall surface's computed `top`, negative while it slides down, see `currentOffset` in `src/ui/wall/shift-ease.ts`) to the top margin passed to `revealPan`. Add a step to `test/ui/visual/scenarios/screens.mjs` (page 1400): zoom in about Checkout's label until its row is taller than the wall, Move up, settle, and check the row's ⋯ is at least the reveal margin (32 px) below the wall's top. Run `npm run check` and `node test/ui/visual/shoot.mjs '^screens$' --out <scratch>`.

### KI-63: The export sheet's size line runs 4 to 20 times high for flat designs
🟣 Minor · found 2026-12-20 · `src/service/export/plan.ts` (`pngBytesPerPixel`) · owner: backend-developer
**What:** the size line uses 0.2 bytes a pixel at 1x (halved per doubling of scale), measured on eight real designs (1 to 5 times the real file). On plain flat designs the real file is far smaller: a flat four-screen canvas shows "about 6.5 MB" and exports at 0.56 MB.
**Who:** the OpenChamber user · **Seen:** visible, on the sheet only · **Happens:** exporting a flat or text-only design · common for simple designs · **Effect:** a size line that reads too high; it errs on the safe side, and the 500 MB stop counts real bytes, so no export is wrongly refused unless a very large canvas is also flat
**Why not fixed now:** conservative on purpose; the number is only a plan
**Fix prompt:**
> After a design's last check, store the real byte count of its last export per size (or the checked page's screenshot size) and use it for the plan line when it exists. Keep the 0.2 rate as the fallback. Test in `test/service/export/plan.test.ts`. Run `npm run check`.

### KI-64: A soft shadow strip sits under the References footer on the phone
🟣 Minor · found 2026-12-20 · `src/ui/styles.css` (References sheet footer) · owner: ui-ux-developer
**What:** at phone width a faint shadow strip, about 190 px wide, shows under the footer on the right, in light and dark.
**Who:** the OpenChamber user on a phone · **Seen:** visible · **Happens:** opening References on the phone · common there · **Effect:** cosmetic only
**Fix prompt:**
> Find the element that paints the strip in the References sheet at phone 390 (`node test/ui/visual/shoot.mjs '^references$' --out <scratch>` and look at the phone shots), remove or clip its shadow, and add a pixel check to the references scenario.

### KI-65: An older Design Chamber does not list Data or Whiteboard items
🟣 Minor · found 2026-12-20 · `src/shared/artifact-types.ts` (`classifyFolder`, `artifact.json`) · owner: deliberate, no fix planned
**What:** An older Design Chamber does not list Data or Whiteboard items at all; they are untouched and come back after updating. A build from before Phase 4 only reads folders with a design marker (`design.json`, `index.html`, `screens/` or `.chamber/state.json`), and a new type's folder has none of them, so it is never read, reconciled or rewritten there.
**Who:** a user who downgrades the extension, or opens the same Designs folder from an older install · **Seen:** visible: the items are missing from the library
**Happens:** downgrade or mixed versions only · rare · **Effect:** the items are hidden until the user updates again; nothing is lost
**Why not fixed now:** an older build can't know a type it never had; keeping the new types invisible to it is what keeps them safe (library and canvas spec §A.1, §A.5).
**Fix prompt:** none. Update again; every item reads as before.

### KI-66: An older Design Chamber shows rows and flows of up to 12
🟣 Minor · found 2026-12-20 · `src/shared/design-json.ts` (`ROW_SCREENS_MAX`, `FLOW_STEPS_MAX`), `src/shared/limits.ts` · owner: deliberate, no fix planned
**What:** This build holds 20 screens in a row or a flow. A build from before Phase 4 shows the first 12 as the row or flow and the rest as normal screens, with its existing warning. Longer rows and flows are kept on disk and come back after updating. It also keeps `walls` and `notes` in design.json as keys it does not know, and ignores a screen's `wall` and a viewport's `kind`, `paper` and `orientation`, all of which stay on disk.
**Who:** a user who downgrades the extension, or opens the same Designs folder from an older install, after an agent made a longer row or flow · **Seen:** visible: a row or flow is cut at 12
**Happens:** downgrade or mixed versions only · rare · **Effect:** a different wall on the older build only; the marks are kept (normalising happens in memory, and screen actions move the raw entries as they are), so the full rows and flows return after updating
**Why not fixed now:** an older build can't know limits or fields it never had; every addition is readable by it (library and canvas spec §D.3).
**Fix prompt:** none. Update again; the canvas reads as before.

### KI-67: A `<head>` written inside a comment or a script string before the real one stops the screen from starting
🟣 Minor · found 2026-12-21 (QA of the frame feed, issue #54) · `src/service/bundle.ts` (`injectBridgePlaceholder`), `src/guest/frame-doc.ts` (`injectBridge`) · owner: backend-developer
**What:** the bridge goes right after the first `<head>` tag found in the text of the design file. When that first match sits inside an HTML comment or a script string ahead of the real `<head>`, the bridge lands inside the comment or string and never runs, so the screen never says ready and shows "This didn't load" after 12 s. The same in a blob and a `srcdoc` frame; older than the frame feed.
**Who:** the OpenChamber user · **Seen:** visible · **Happens:** a design file with the text `<head>` in a comment or script before its real head · rare · **Effect:** that screen does not show
**Why not fixed now:** not part of issue #54; finding the real head means tokenising comments and scripts in the bundler, a change on the frame boundary that wants its own spec
**Fix prompt:**
> In `injectBridgePlaceholder` (`src/service/bundle.ts`) and the fallback search in `injectBridge` (`src/guest/frame-doc.ts`), skip `<head` matches that sit inside `<!-- -->`, `<script>`, `<style>`, `<template>` or `<textarea>`. Failing tests first in `test/guest/frames.test.ts` and the bundler's tests (a comment and a script string holding `<head>` before the real one). Risk surface: slow pass, through the architect. Run `npm run typecheck`, `npm run build`, `npm test`, `npm run guest-check`.

### KI-68: On a loaded machine, panning a wall of slow screens away and straight back restarts them as srcdoc
🟣 Minor · found 2026-12-21 (QA round 2 of the frame feed, issue #54) · `src/guest/frame-feed.ts` (`createLoadFilter`), `src/guest/frame-doc.ts` (`applyFrameDocument`) · owner: backend-developer
**What:** on a loaded machine, panning a wall of slow screens away and straight back restarts them as srcdoc: the blank page's `load` arrives later than `STALE_LOAD_MS` (CPU x8: 10 to 12 frames restarted of 12). And switching a frame from srcdoc to blob fires a blank load that starts the 0.6 s wait early.
**Who:** the OpenChamber user on a slow or busy computer · **Seen:** visible · **Happens:** panning a wall of slow screens away and back at once · edge case · **Effect:** those screens start twice and the page keeps srcdoc; nothing is lost
**Why not fixed now:** the release fix for issue #54 goes out first; this needs its own traces and tests
**Fix prompt:**
> In `createLoadFilter` (`src/guest/frame-feed.ts`), drop the first `load` after each emptying without a time limit (each emptying produced exactly one blank load in every trace), and call it from `applyFrameDocument` when the feed changes kind. Failing tests first in `test/guest/frame-feed.test.ts`; a harness case with slow screens panned away and back at CPU x8. Run `npm run typecheck`, `npm run build`, `npm test`, `npm run guest-check`.

### KI-69: The scan drops the "themes in code" count whenever it names other CSS themes
🟣 Minor · found 2026-12-20 · `src/ui/model/new-system-model.ts:261` · owner: ui-ux-developer
**What:** `missedLine` leaves out "N themes in code" whenever `otherThemes` is not empty. The two are different things: `codeThemes` counts files the scan never reads (`theme.ts`, `tailwind.config.*`, `*.styles.ts`, `styled*.ts`, from `CODE_THEME` in `src/service/systems/candidates.ts:44`), while `otherThemes` names selector themes found inside the CSS it did read (`[data-theme=ocean]`). Hiding one because of the other drops real information, and `documentation/features/design-systems.md` says they are "the same themes".
**Who:** a user scanning an existing design system folder · **Seen:** visible: the missed line says less than the scan saw
**Happens:** a project with both a theme config in code (a Tailwind config, a `theme.ts`) and a CSS file with a non light/dark theme selector · edge case · **Effect:** the sheet no longer says those code theme files were left for the agent; the general sentence ("themes written in code are left for the agent") still stands
**Why not fixed now:** small effect; found in re-QA of Phase 4 PR 1
**Fix prompt:**
> In `src/ui/model/new-system-model.ts` `missedLine`, count `codeThemes` again whatever `otherThemesOf(summary)` holds, and word it so the two lines don't read as a repeat (for example "1 theme file in code"). Update the test in `test/ui/new-system-model.test.ts` and the `system-brand-files.mjs` harness check that asserts "themes in code" is absent, and fix the "Other themes" paragraph in `documentation/features/design-systems.md`. Gates: `npm run check`, `npm run guest-check`.

### KI-70: On a phone the Filters selects are 26 px tall, below the 44 px touch target
🟣 Minor · found 2026-12-20 · `src/ui/styles.css` (the Filters block), `src/ui/rail/`, `src/ui/page/` · owner: ui-ux-developer
**What:** at phone width (390 px, coarse pointer) the Type, System and Sort selects in Filters are 26 px tall. Buttons, options and icon buttons already grow to 44 px under `[data-dc-pointer='coarse']`, but the selects do not. The Type select follows the same existing pattern as the other two.
**Who:** the OpenChamber user on a phone · **Seen:** visible, and felt as missed taps · **Happens:** opening Filters on a touch device · common there · **Effect:** harder to hit, nothing breaks
**Why not fixed now:** found in the browser test of Phase 4 PR 1; the System and Sort selects had the same height before it
**Fix prompt:**
> In `src/ui/styles.css`, next to the other `[data-dc-pointer='coarse']` rules, make the select triggers (`.dc-type-select`, `.dc-system-select`, `.dc-sort-select` `.oc-sdk-select`) at least 44 px tall without moving the label or the chevron. Add a check to the `library-types` and `rail-filters` scenarios that every Filters select is at least 44 px tall at phone 390, light and dark, with no horizontal overflow. Gates: `npm run check`, `npm run guest-check`.

### KI-71: On the Android app page and wall screens never started (issue #54): fixed in code, not yet confirmed on the phone
🟣 Minor · found 2026-12-20, cause found 2026-12-21 · `src/guest/frame-feed.ts`, `src/guest/frame-doc.ts`, `src/ui/wall/frame-slot.ts` · owner: backend-developer
**What:** on the OpenChamber 2.11 Android app every page and wall screen stayed on Loading. The cause is now known from the owner's Copy details report (Pixel 10 Pro, Android 17, System WebView Chrome 159, secure context, our panel mounted as a `srcdoc`): "Stopped at: before frame answered ready. Frame load events: 1. frame loaded 156 ms, frame answered ready: never. Self-test: blob never, srcdoc 196 ms, data never." On that WebView a `sandbox="allow-scripts"` frame given a `blob:` or `data:` address fires `load` and never runs its script; a `srcdoc` frame starts. Every design frame was a `blob:` one. Desktop Chrome shows the same signature when the panel's policy forbids `blob:` frames (`frame-src 'self'`), which is how the harness now reproduces it. Why the WebView refuses is not known (no CSP of the host forbids it; Capacitor's `launchIntent` lets `blob:` through).
**The fix (branch `fix/frame-feed-srcdoc`):** blob first, and a blob frame that loaded and did not answer within 0.6 s (or did neither within 6 s) is fed again as `srcdoc` with `<base href="about:srcdoc">`, a new nonce and a new channel; the page remembers and starts later frames as `srcdoc`. Measured in Chrome 159: with that base a relative URL fails to resolve and a `#fragment` link stays in the document, as in a blob document; without it (or with `about:blank`) a `#fragment` link navigates the frame away. An 8 MB `srcdoc` starts in under half a second.
**What stays open:** (1) not confirmed on a real device yet: the owner opens a page and a canvas on the phone with a build of this branch. (2) Blob stays first for the quirks-mode and base differences: a design file with no doctype renders in standards mode in a `srcdoc` frame (quirks mode in a blob one), and a design script in a `srcdoc` frame can remove the base, after which its relative addresses resolve against our package path. The package address itself is no secret from a design either way (a blob design can read it from a `securitypolicyviolation` event's `originalPolicy`), and neither kind of frame can send it anywhere: the guest CSP the frame inherits reaches nothing but our own package files and the sandbox has no popups and no top navigation. (3) If a frame blocks for more than 6 s before its `load` and no other frame on the page has answered by then, it is restarted once as `srcdoc`. (4) Fixed in QA round 1 and listed for the record: the second (`srcdoc`) document is built from the page data and preview as they stand at the fallback; a rewritten design no longer gets a stale `load` that restarted it as `srcdoc` on a healthy desktop (`test/ui/visual/scenarios/frame-feed-reload.mjs`).
**Who:** the OpenChamber user on the Android app · **Seen:** visible · **Happens:** opening a page or a canvas on the Android app · reported, then seen by the owner · **Effect:** before the fix no page or canvas screen showed on the phone
**Why not closed now:** it needs the owner's phone to confirm
**Fix prompt:**
> On the phone with a build of `fix/frame-feed-srcdoc`, open a page and a canvas. If they show, delete this entry. If a screen still says "This didn't load", take **Copy details**: its "Feed:" line says whether the srcdoc document was tried and when. "Feed: srcdoc (fallback ...)" with "frame answered ready: never" means the srcdoc design document does not start either although the tiny self-test one does: look at the bridge under the inherited CSP (`src/guest/bridge/bridge.ts`) with `chrome://inspect/#devices`. "Feed: blob" after 12 s means the fallback did not run: check `frame-feed.ts` gets the frame's `load` (`frame-slot.ts`). Keep `sandbox="allow-scripts"` only, never `allow-same-origin`. Tests: `test/guest/frame-feed.test.ts`, the `no-blob` cases of `test/ui/visual/scenarios/android-zoom.mjs`. Run `npm run typecheck`, `npm run build`, `npm test`, `npm run guest-check`.

### KI-73: A stalled wall screen shows only a warning icon on small boards
🟣 Minor · found 2026-12-20 · `src/ui/wall/frame-slot.ts`, `src/ui/styles.css` (stalled placeholder) · owner: ui-ux-developer
**What:** when a screen stalls (see KI-71) and the board is small on screen (a phone zoomed out to about 9 to 17%), the "This didn't load" placeholder does not drop its words the way Loading and Paused do. The warning icon is clipped at the top of the board, Try again sits on the bottom edge, and a board about 65 px wide shows only the icon with no Try again, tooltip or accessible name. The "Didn't load" badge in the header is the only hint.
**Who:** the OpenChamber user on a phone · **Seen:** visible · **Happens:** a stalled screen at far zoom · rare (only after a stall) · **Effect:** cosmetic; zooming in shows Try again
**Why not fixed now:** found in the hotfix browser pass; the hotfix ships the stall message itself
**Fix prompt:**
> Give the stalled placeholder the same small-board rules as Loading and Paused (`.dc-ph` size rules in `src/ui/styles.css`): drop the words as the board shrinks, keep the icon centred, and keep Try again reachable (make the whole small board a button with an accessible name "Try again to load this screen"). Add a far-zoom stalled check to `test/ui/visual/scenarios/android-zoom.mjs` at phone 390 (no clipped icon, the board is a labelled button). Run `npm run build` and `node test/ui/visual/shoot.mjs '^android-zoom$' --out <scratch>`.

### KI-75: After both sides add the same id, Use mine and a replayed draft still use the old id
🟣 Minor · found 2026-12-20 · `src/shared/board/rebase.ts` (`renameFor` and `sameAs` in the `add` case, `finishClashes`) · owner: backend-developer
**What:** when the agent and the user both add an item with the same id, the user's item gets a fresh id (`n_2`) and their later ops follow it. Two things do not follow. A clash's `ours` values and Use mine ops are read from the user's own board, where the item is still `n`, so a connector the user attached to their new item is re-attached to the agent's. And when that save landed but the answer was lost, the draft is rebased again: `sameAs` only recognises the renamed item if it still equals the add, so an item the user edited afterwards is not found and is added once more as `n_3`.
**Who:** a user drawing while an agent writes the same board · **Seen:** visible: a connector on the wrong item, or a second copy of an item
**Happens:** both sides pick the same new id in one save window, then a clash on something that refers to it, or a lost save answer · rare (ids carry a writer prefix) · **Effect:** a wrong connector end after Use mine, or a duplicate item; both can be fixed by hand
**Why not fixed now:** found in QA of W1-A1; needs the rename map carried into the clash values and the landed check
**Fix prompt:**
> In `src/shared/board/rebase.ts`, (1) in `finishClashes` pass every `ours` value and Use mine op through `renameRefs` / `renameOp` with the final `renames` map, so references to a renamed add use the new id; (2) in the `add` case, let `sameAs` also accept a candidate that equals any version in `addedVersions` for that id after renaming (the user's later edits), so a landed rename is found again instead of minting `n_3`. Tests in `test/shared/board/rebase.test.ts`: both add `n`, the user sets a connector's `to` to `n` and edits `n`; assert Use mine points the connector at `n_2`, and that rebasing the same draft onto the result keeps no ops and renames nothing new. Start from `/tmp/opencode/qa-a1/p4c.mjs` case 5 if it is still there. Gates: `npm run typecheck`, `node --test test/shared/board/rebase.test.ts`.

### KI-76: Stacking order can shuffle when a save with two or more order changes is replayed
🟣 Minor · found 2026-12-20 · `src/shared/board/rebase.ts` (the `z` and `move-to-page` case) · owner: backend-developer
**What:** a `z` op (or a `move-to-page` with an index) is kept whenever its item exists. When a save landed and the answer was lost, the draft is rebased onto a file that already holds those moves. One op replays to the same place, but two or more are each applied against the finished order, so items end up stacked differently from what the user saved.
**Who:** a user who reorders several items, or moves several to another page, on a flaky connection · **Seen:** visible: items overlap in a different order
**Happens:** two or more order ops pending, the save lands, the answer is lost, the view rebases · rare · **Effect:** the wrong front-to-back order, nothing lost; Bring to front fixes it
**Why not fixed now:** found in QA of W1-A1; the landed check exists for adds and tables only
**Fix prompt:**
> In `src/shared/board/rebase.ts`, record the order of each page in the user's own replay after every `z` and `move-to-page` op (like the table states), and drop the op as `reflected` when the page's order in `current`, limited to the items both hold, already matches the user's order at or after that op. Test in `test/shared/board/rebase.test.ts`: for each op list in `/tmp/opencode/qa-a1/p6b.mjs` (two `z` ops, two `move-to-page` ops, an add followed by `z`), rebase the draft onto `applyOps(base, ops).board` and assert the board is unchanged and no op is kept. Gates: `npm run typecheck`, `node --test test/shared/board/rebase.test.ts`.

### KI-77: An item that could not be added at the item limit loses its typed text
🟣 Minor · found 2026-12-20 · `src/shared/board/rebase.ts` (`keep`, the `failed` clash; the `set` case) · owner: backend-developer
**What:** the user adds a sticky and types in it while the agent fills the board to its 3,000 items. The add can no longer apply and is listed as a failed clash, but the later `set` with the text is dropped as `gone` with no clash, and Use mine retries the add as first written: empty.
**Who:** a user on a board at the item limit · **Seen:** visible once room is made: the note comes back empty
**Happens:** the board reaches 3,000 items between the user's add and the next save · rare · **Effect:** the typed text of that one item is lost
**Why not fixed now:** found in QA of W1-A1; only at the cap
**Fix prompt:**
> In `src/shared/board/rebase.ts` `keep`, when a failed op is an `add`, `topic-add` or `page-add`, put its id in `lostAdds` so later ops on it drop as part of that clash, and in `finishClashes` build a failed add's Use mine from the user's final state (`putItemBack`, `putTopicBack`, `putPageBack`) instead of the first op. Test in `test/shared/board/rebase.test.ts`: base with 2,999 items, theirs with 3,000, pending add `n` with empty text then `set n {text}`; assert one clash, the set dropped as `clash`, and Use mine holding an add whose item has the typed text. Gates: `npm run typecheck`, `node --test test/shared/board/rebase.test.ts`.

### KI-78: Use mine on a table clash can write into the wrong cell
🟣 Minor · found 2026-12-20 · `src/shared/board/rebase.ts` (the `cells` clash) · owner: backend-developer
**What:** when the agent adds or removes a row or column, the user's pending cell edit is dropped and listed, which is right. Its Use mine holds the edit with the row and column numbers it had before, so after the agent added a row above, Use mine overwrites the cell that is at that place now, not the one the user typed in.
**Who:** a user editing a table an agent is reshaping · **Seen:** visible: the wrong cell changes
**Happens:** a cell edit pending while the other side changes the row or column count, then Use mine · rare · **Effect:** one cell overwritten; Undo puts it back
**Why not fixed now:** found in QA of W1-A1; tables arrive in W2, where rows get a way to be told apart
**Fix prompt:**
> In `src/shared/board/rebase.ts`, for a `cells` clash on a table whose shape changed, map each cell to its place in the current table before offering Use mine: match the row by the base row's content (the same cells as in `base`, found once in `current`), and leave out a cell whose row can't be found, saying so in the clash. Keep the op as it is when the shape is unchanged. Test in `test/shared/board/rebase.test.ts`: base `[[a,b],[c,d]]`, theirs with a new first row, pending cell `{r:1,c:1}`; assert Use mine writes `{r:2,c:1}`. Gates: `npm run typecheck`, `node --test test/shared/board/rebase.test.ts`.

### KI-79: A section that grows to fit its items can cover the section below it
🟣 Minor · found 2026-12-20 · `src/shared/board/placement.ts` (`placeMissing`, the growth of a section without `w`/`h`) · owner: backend-developer
**What:** a section with a position and no size grows to hold the items placed in it. The growth does not look at other positioned sections, so a section with many unplaced items grows down over a section the agent put below it.
**Who:** a user opening a board an agent wrote with positions on the sections and none on the items · **Seen:** visible: two sections overlap
**Happens:** two positioned sections without sizes, close together, the upper one holding more items than fit in the gap · uncommon · **Effect:** an overlap on first open; dragging a section fixes it, nothing is lost
**Why not fixed now:** found in QA of W1-A1; the fix is a layout decision (wrap wider, or push the lower section)
**Fix prompt:**
> In `src/shared/board/placement.ts` `placeMissing`, when a positioned section has no `w`, pick the width its grid wraps at so the grown box stays clear of the nearest positioned box below it (widen before growing down, up to `PAGE_FLOW_ROW_WIDTH`); when it still can't fit, keep the growth and let the check report the overlap. Never move a positioned item. Test in `test/shared/board/placement.test.ts` from `/tmp/opencode/qa-a1/p2b.mjs`: sections at (0,0) and (0,700) without sizes, 12 stickies in the upper one; assert the two placed boxes don't overlap, in both file orders. Gates: `npm run typecheck`, `node --test test/shared/board/placement.test.ts`.

### KI-80: Undo is not exact for a board key set to null
🟣 Minor · found 2026-12-20 · `src/shared/board/ops.ts` (`priorProps`) · owner: backend-developer
**What:** applying a `board-set` (or any `set`) on a key whose stored value is JSON `null`, and then its inverse, does not give back an equal board. The inverse records null as the value to restore, and setting null deletes, so undo removes the key instead of putting the null back. (The other half of this entry, a column op on an uneven table, is fixed.)
**Who:** a user pressing Undo on a board with a null-valued unknown key · **Seen:** silent: the file differs by a key
**Happens:** only with files an agent wrote by hand with a null value (the app never writes one) · rare · **Effect:** a null-valued key is dropped; nothing the user typed is lost
**Why not fixed now:** found in QA of W1-A1; in ops, null means "delete" by contract, so an exact undo needs a decision on stored nulls
**Fix prompt:**
> Decide with the architect whether a stored `null` value is kept or dropped on read (`src/shared/board/parse.ts`); dropping it on read with a warning makes `priorProps` exact with no change to the ops contract. Test in `test/shared/board/ops.test.ts`: an `invertOps` round trip for `board-set` on a null-valued key. Gates: `npm run typecheck`, `node --test test/shared/board/ops.test.ts`.

### KI-81: The board check's "and N more like this in the full report" promises findings that are only counted
🟣 Minor · found 2026-12-20 · `src/shared/board/check-rules.ts` (`Findings`), `src/service/check/report-text.ts` (`boardFindingLine`, `formatBoardCheckText`) · owner: backend-developer
**What:** past 5 findings of a code the board check keeps one entry with the count of the rest, and the text says "and N more like this in the full report". The full report holds only that count, not the findings. The header's tally also counts that entry as one warning or error, so "3 warnings" can stand for 5 shown plus 40 more.
**Who:** the agent reading `dc check` on a busy board · **Seen:** visible: the wording and the count in the header
**Happens:** any code past 5 findings · common on big boards · **Effect:** the agent may look in check.json for findings that are not there; the tally understates
**Why not fixed now:** found in QA of W1-C; the wording and the counting rule are a small decision
**Fix prompt:**
> In `src/service/check/report-text.ts` `boardFindingLine`, say "and N more like this (counted, not listed). Fix these and check again." In `formatBoardCheckText`, count a "more" entry (no `board`, `params.count`) as `params.count` findings of its severity in the header tally, and do the same in `boardJsonOutput` `counts`. Keep `countFindings` for designs unchanged. Tests in `test/cli/dc-board-check.test.ts`: a report with 5 overlaps and a more entry of 3 reads "8 warnings" and the new sentence. Gates: `npm run typecheck`, `node --test test/cli/dc-board-check.test.ts`.

### KI-82: A board check cut short by the time limit says "artboards were not rendered", with no dc look hint
🟣 Minor · found 2026-12-20 · `src/service/check/engine.ts` (`runTypeCheck`, the `render-skipped` for `budget`/`failures`, ~484) · owner: backend-developer
**What:** when the run's deadline or repeated failures stop the pictures, a whiteboard gets the generic "N artboards were not rendered" note. AD-26 says what a cap or the deadline leaves out is a `board-pictures-partial` note with the `dc look` command for the rest.
**Who:** the agent checking a large board on a slow machine · **Seen:** visible: the wrong words and no next step
**Happens:** a board run that hits the 165 s budget or three failures in a row · rare · **Effect:** the agent doesn't learn which pictures are missing or how to get them
**Why not fixed now:** found in QA of W1-C; the engine is generic and needs a hook for the type's own note
**Fix prompt:**
> Give `CheckAdapter` an optional `partialNote(notDrawn: LookPart[]): CheckFindingData[]` in `src/service/artifacts/registry.ts`; in `src/service/check/engine.ts` `runTypeCheck`, when it is present, use it instead of `render-skipped` for `budget` and `failures` (keep `render-skipped` otherwise). In `src/service/whiteboard/check.ts`, answer one `board-pictures-partial` per page with the parts not drawn (field `tiles` or `sections`, ids of the sections). Test in `test/service/whiteboard/check.test.ts` with a fake budget (an inspect that aborts after the first part). Gates: `npm run typecheck`, `node --test test/service/whiteboard/check.test.ts test/service/check/type-dispatch.test.ts`.

### KI-83: A picture in assets/ that is a link is reported as missing
🟣 Minor · found 2026-12-20 · `src/service/whiteboard/check.ts` (`headOf`, `mediaFindings`) · owner: backend-developer
**What:** a board picture whose `assets/` file is a symbolic link is refused (correctly: links are never followed), but the finding says "assets/x.png is missing." The file is there; the problem is that it is a link.
**Who:** an agent that linked a picture into `assets/` instead of copying it · **Seen:** visible: a misleading sentence
**Happens:** a symlink under `assets/` · rare · **Effect:** the agent may copy the file again under the same name and still fail
**Why not fixed now:** found in QA of W1-C; needs its own sentence
**Fix prompt:**
> In `src/service/whiteboard/check.ts` `headOf`, return `'link'` when `lstat` of the target (each segment) is a symbolic link, and in `mediaFindings` report `board-media-type` with `detail: 'a link'` (or add a `field: 'link'` param to `board-media-missing` with its own RULES sentence in `src/shared/checks.ts`: "assets/x.png is a link. Copy the file into assets/ instead."). Test in `test/service/whiteboard/check.test.ts` with a symlinked `assets/x.png`. Gates: `npm run typecheck`, `node --test test/service/whiteboard/check.test.ts test/shared/checks.test.ts`.

### KI-84: Media count past the limit reports the limit plus one
🟣 Minor · found 2026-12-20 · `src/service/whiteboard/check.ts` (`mediaFindings`, `seen.size >= BOARD_MEDIA_FILES_MAX + 1`) · owner: backend-developer
**What:** the media scan stops reading new files once it has seen one more than the limit, so the `board-media-cap` finding for the number of files always says "limit + 1", whatever the real count is.
**Who:** the agent on a board with far too many pictures · **Seen:** visible: a wrong number
**Happens:** more media files than `BOARD_MEDIA_FILES_MAX` · rare · **Effect:** the agent doesn't know how many to remove
**Why not fixed now:** found in QA of W1-C
**Fix prompt:**
> In `src/service/whiteboard/check.ts` `mediaFindings`, keep counting distinct `src` values past the limit without reading them (a `Set` of names, bounded by the item cap), and report that count in the `files` finding. Test in `test/service/whiteboard/check.test.ts`: `BOARD_MEDIA_FILES_MAX + 5` distinct missing images give `params.count` of `BOARD_MEDIA_FILES_MAX + 5`. Gates: `npm run typecheck`, `node --test test/service/whiteboard/check.test.ts`.

### KI-85: Board check pictures are named page-<id>@part.png, not page-<id>.png as AD-26 says
🟣 Minor · found 2026-12-20 · `src/service/check/engine.ts` (`savePng` names `<label>@<viewport>`), `src/service/whiteboard/check.ts` (`inspect`) · owner: backend-developer
**What:** the generic engine adds `@part` to every saved picture, so a board's pictures are `page-pg_main@part.png` and `section-pg_main-sec_a@part.png`. The spec's names have no suffix. The docs follow the code.
**Who:** the agent and anyone reading the spec · **Seen:** visible: file names differ from the spec
**Happens:** every board check with pictures · always · **Effect:** cosmetic; paths in the text and check.json are right
**Why not fixed now:** found in QA of W1-C; the name comes from the shared engine
**Fix prompt:**
> In `src/service/check/engine.ts`, let a type's `inspect` save a picture under its plain name (an option on `page.save`, or a `CheckAdapter.pngName(part)` hook) still matched by `PNG_PATTERN`; use it in `src/service/whiteboard/check.ts` `inspect`. Update `documentation/features/design-checks.md` and the tests in `test/service/whiteboard/check.test.ts` and `test/cli/dc-board-check.test.ts` that match `@part`. Gates: `npm run typecheck`, `node --test test/service/whiteboard/check.test.ts test/cli/dc-board-check.test.ts test/service/check/type-dispatch.test.ts`.

### KI-86: `facts` in the whiteboard check is never called
🟣 Minor · found 2026-12-20 · `src/service/whiteboard/check.ts` (`facts`) · owner: backend-developer
**What:** `createWhiteboardCheck` returns a `facts` function (board pages and item count) that nothing uses; the check text reads `board.json` again through `readBoardSource`.
**Who:** maintainers · **Seen:** silent
**Happens:** always · **Effect:** dead code
**Why not fixed now:** found in QA of W1-C; W1-B may use it when it registers the adapter
**Fix prompt:**
> Once W1-B's `src/service/whiteboard/adapter.ts` has landed, grep for `.facts(`; if nothing calls it, delete `facts` from `WhiteboardCheck` and `createWhiteboardCheck` in `src/service/whiteboard/check.ts`. Gates: `npm run typecheck`, `node --test test/service/whiteboard/check.test.ts`.

### KI-87: A link swapped in between the size check and the read could put an outside file into a check picture
🟣 Minor · found 2026-12-20 · `src/service/whiteboard/check.ts` (`readSmallFile`) · owner: backend-developer
**What:** `readSmallFile` asks `lstat` whether the path is a plain file and then opens it by name. If the file is replaced by a symbolic link between those two steps, the open follows the link, and a file outside the board's folder could be embedded in a check picture.
**Who:** someone with write access to the board's folder while a check runs · **Seen:** silent
**Happens:** only with a swap timed between two calls · rare · **Effect:** bytes of an outside file (only if they pass the picture type sniff and the size cap) appear in a PNG under `.chamber/`
**Why not fixed now:** found in QA of W1-C round 2 as an FYI; the caller already resolves the path with `resolvePlainTarget` and the bytes must still look like a picture
**Fix prompt:**
> In `src/service/whiteboard/check.ts` `readSmallFile` (and `headOf`, which opens the same way), open with `constants.O_RDONLY | constants.O_NOFOLLOW` from `node:fs` (on Windows `O_NOFOLLOW` is undefined: use `constants.O_NOFOLLOW ?? 0`), then take the size and `isFile()` from `handle.stat()` on the open handle instead of `lstat` on the name, and read from that handle. Test in `test/service/whiteboard/check.test.ts`: a symlinked `assets/x.png` pointing outside the folder is never inlined (skip on Windows). Gates: `npm run typecheck`, `node --test test/service/whiteboard/check.test.ts`.

### KI-88: A disk read or write error while a board is saved reaches the editor as a raw error, not a sentence
🟣 Minor · found 2026-12-20 · `src/service/whiteboard/board-store.ts` (`writeFailure`) · owner: backend-developer
**What:** when the write of `board.json` fails with an I/O error (`EIO`), the error is rethrown as it is. The save answers 500 with the system's own text instead of a plain sentence, where a full disk or a read-only folder already gets one.
**Who:** anyone saving a board on a failing disk or a network folder that drops · **Seen:** a save that fails with a message nobody wrote for a person
**Happens:** only when the disk reports an I/O error mid-write · rare · **Effect:** the change stays pending in the editor and is tried again; nothing is lost, the message is just unhelpful
**Why not fixed now:** found by QA of the W1 fix pass as log only; the file itself stays whole (temp file, then rename)
**Fix prompt:**
> In `src/service/whiteboard/board-store.ts` `writeFailure`, map `EIO` (and any other errno it does not name: check `codeOf(error)` is a string) to an `ApiError('invalid', ...)` with a plain sentence such as "Design Chamber couldn't save the board because the disk reported an error. Check the folder and try again.", next to the existing full-disk and read-only cases. Keep non-errno errors rethrown. Test in `test/service/whiteboard/patch.test.ts` beside the existing write-failure cases: a write that fails with `EIO` answers that sentence with status 422 and leaves `board.json` byte for byte the same. Gates: `npm run typecheck`, `node --test test/service/whiteboard/patch.test.ts`, `node --test test/copy-no-em-dash.test.ts`.

### KI-89: A thumbnail temp file left by a crash is never removed
🟣 Minor · found 2026-12-20 · `src/service/thumbnails.ts` (`publish`, `capture`) · owner: backend-developer
**What:** a thumbnail is saved as a temp file (`.thumb.<time>.<random>.<name>.tmp` in an item's `.chamber/`, `.thumb.<time>.png` in a design folder) and then renamed. If the service is killed between the two steps the temp file stays, and nothing sweeps it later (old work folders are swept, these files are not).
**Who:** anyone whose OpenChamber is killed mid-capture · **Seen:** silent
**Happens:** only on a kill between a write and a rename · rare · **Effect:** a stray file of a few kilobytes per crash; it is ignored by the watcher, versions and exports
**Why not fixed now:** found by QA of the W1 fix pass as log only; no user-visible effect
**Fix prompt:**
> In `src/service/thumbnails.ts`, add a sweep beside `removeStaleWorkDirs`: before a capture, remove plain files (never a link or a folder: `lstat`) older than `STALE_WORK_MS` whose names match `/^\.thumb\.\d+\.([0-9a-f]+\.)?[\w.]+\.tmp$/` in an item's `.chamber/`, and `/^\.thumb\.\d+\.png$/` in a design folder. Call it from `captureItem` (after the `.chamber` check) and `capture`. Tests in `test/service/whiteboard/thumbnail.test.ts` (fake browser) and `test/service/render/thumbnails.test.ts`: an old temp file is gone after a capture, a fresh one and a link with a matching name are left alone. Gates: `npm run typecheck`, `node --test test/service/whiteboard/thumbnail.test.ts test/service/render/thumbnails.test.ts`.

### KI-90: A change taken in from a view that is still open sits in two queues
🟣 Minor · found 2026-12-20 · `src/guest/whiteboard/doc.ts` (`readDrafts`, `restoreDrafts`) · owner: backend-developer
**What:** a view that opens takes in every draft of the board, also the draft of a view that is still open (the rail beside the page). The change is then in both views' queues. If the first view is cut off from the service, the user edits again there (removes the item, say) and that view dies, its stale draft can bring a deleted item back or add it twice on the next open.
**Who:** someone with the rail and the page open on one board whose connection drops in one of them · **Seen:** silent
**Happens:** only with two views, unsaved work in one, a cut-off view and a reload, in that order · rare · **Effect:** an item the user removed is back, or is there twice; nothing typed is lost
**Why not fixed now:** found by QA round 2 of W1-D as log only; the board cannot tell a live view's draft from a dead one's without a freshness stamp
**Fix prompt:**
> In `src/guest/whiteboard/draft.ts` add a freshness stamp to the stored draft (`at`: `timers.now()` when written) and have an open view rewrite its own draft on a lease (every 5 seconds while it has unsaved changes, from the doc's injected `DocTimers`). In `readDrafts` (`src/guest/whiteboard/doc.ts`) take in only drafts whose stamp is older than two leases; leave fresher ones in place and read them again after one lease if this view is still open. Keep `decodeDraft` strict: a stamp that is not a finite number is no draft. Tests in `test/guest/whiteboard/undo.test.ts`: a view opening beside a live one with unsaved work takes nothing in and the change lands once; a draft older than the lease is taken in as today; dispose clears the lease timer (count timers). Gates: `npm run typecheck`, `node --test "test/guest/whiteboard/*.test.ts"`, `node --test test/copy-no-em-dash.test.ts`.

### KI-91: Restoring a version of a board can show "The agent changed" for the user's own restore
🟣 Minor · found 2026-12-20 · `src/service/versions.ts` (`restore`, around the `target.emit(slug, 'files')` call) · owner: backend-developer
**What:** a restore writes `board.json`, then `design.json` and removals, and only then emits its `files` event with no file list, which is how the open board knows a restore from the agent writing. The file watcher can report `board.json` in that gap, and the open board then reads the restored file as the agent's change.
**Who:** someone who restores a version while the board is open · **Seen:** a notice "The agent changed N items" with Undo, for their own restore
**Happens:** only when the watcher fires between the first write and the emit · occasional on a slow disk · **Effect:** a wrong notice; the board itself is right
**Why not fixed now:** found by QA round 2 of W1-D as log only; `versions.ts` was being changed for another fix
**Fix prompt:**
> In `src/service/versions.ts` `restore`, emit the no-list files event (`target.emit(slug, 'files')`) once before the first write as well as after the last, so an open board has heard of the restore before the watcher can report a file. Check the other listeners first: `src/service/status-designs.ts` records `restoredAt` on that event (a second one only moves the time) and `src/guest/whiteboard/doc.ts` sets `quietNext`, which the next read clears. Tests: in `test/service/whiteboard/restore-event.test.ts` assert two `{ slug, kind: 'files' }` events around a restore and that the first comes before `board.json` changes on disk; in `test/guest/whiteboard/sync.test.ts` feed the first event, then a watcher event naming `board.json`, then the second, and assert no agent notice. Gates: `npm run typecheck`, `node --test test/service/whiteboard/restore-event.test.ts test/service/core/status-designs.test.ts "test/guest/whiteboard/*.test.ts"`.

### KI-92: A new item whose save was not answered can come back as a second copy after a reload
🟣 Minor · found 2026-12-20 · `src/guest/whiteboard/doc.ts` (`writeDraft`, `restoreDrafts`), `src/guest/whiteboard/draft.ts` · owner: backend-developer
**What:** the user adds an item, the save lands but its answer is lost (or the frame dies while the save is on its way), the board is closed, and the agent or another view changes that new item before the board is opened again. The reopen cannot tell the item in the file is the user's own (ids are only the next free one, so someone else may have picked the same), so it adds the user's version beside it under a new id. If the user had removed the item before closing, the item stays.
**Who:** someone whose frame reloads around a lost save, with the agent editing the same new item · **Seen:** two copies of one item, or a removed item still there
**Happens:** only in that order · rare · **Effect:** a duplicate the user can remove; nothing is lost. Taking the item as the user's by its id alone was tried and loses the other side's item, so a copy is the safe answer
**Why not fixed now:** found by QA of W1-D; the only way to know is to ask the service, which needs the unanswered request kept across the reload
**Fix prompt:**
> Keep the unanswered save in the draft and ask the service again on reopen, so its `(writer, seq)` memo answers instead of a guess. In `src/guest/whiteboard/doc.ts`, when `failSave` keeps a `flight` (no answer), and in `doSave` before `sendPatch`, store the exact request in the draft (`out: { writer, seq, base, ops }`, inline saves only; an uploaded save is left as today) through `encodeDraft` in `src/guest/whiteboard/draft.ts`; validate it in `decodeDraft` (`isWriterId`, positive integer seq, `SHA256_PATTERN`, `parseOps`). In `restoreDrafts`, before merging a draft that has `out`, send that request once exactly as stored, under the old writer id: on 200 treat those transactions as saved (drop them from the draft's queue and read the file again before merging the rest); on 409 or any refusal merge the draft as today. Never decide from ids in the file. Tests in `test/guest/whiteboard/undo.test.ts` beside "a save landed, its answer was lost": lost answer, closed, the agent moves the new item, reopen gives one item and no copy; a save that never arrived and an agent item under the same id still gives two items (the existing test must stay green); the stored request is sent at most once. Mutation: skip the resend and the first test goes red. Gates: `npm run typecheck`, `node --test "test/guest/whiteboard/*.test.ts"`, `node --test test/copy-no-em-dash.test.ts`.

### KI-93: The shape text fit memo is cleared whole on a full rebuild once convex-shape texts pass about 200,000 key characters
🟣 Minor · found 2026-12-20 · `src/shared/board/scene/build.ts` (`SHAPE_FIT_MEMO_CHARS_MAX`, the memo reset near line 339) · owner: backend-developer
**What:** when the fits held for convex shapes would go over `SHAPE_FIT_MEMO_CHARS_MAX` (200,000 key characters) or `SHAPE_FIT_MEMO_MAX` (2,000 entries), the whole memo is cleared. A board with many shapes holding long text then fits every shape again on each full rebuild: 25 shapes of 10,000 characters took 0.2 ms to rebuild with the memo and 28 ms without it.
**Who:** someone with a board of many shapes with very long text · **Seen:** a short stall on each full rebuild (zoom end, page switch, agent change)
**Happens:** only past the cap · rare · **Effect:** a few tens of ms per rebuild; nothing is wrong on screen
**Why not fixed now:** found by QA of W1; bounded and harmless at real sizes
**Fix prompt:**
> In `src/shared/board/scene/build.ts`, where the memo for a text cache is cleared when it is full, evict the oldest entries (a `Map` keeps insertion order: delete from `memo.fits.keys()` and subtract each key's length from `memo.chars`) until the new fit fits, instead of clearing everything. An entry bigger than the whole cap is simply not remembered. Test beside the `shapeFitMemoSize` tests: 25 shapes of 10,000 characters built twice: the second build adds no fit work (count calls to the fitting function, or assert `shapeFitMemoSize(cache).entries` stays above 0 after the build that crossed the cap) and `chars` never goes above `SHAPE_FIT_MEMO_CHARS_MAX`. Mutation: go back to clearing and the test goes red. Gates: `npm run typecheck`, `node --test "test/shared/board/**/*.test.ts"`.

### KI-94: Use mine runs a trial apply for every chosen clash, not only the ones that could be stuck
🟣 Minor · found 2026-12-20 · `src/guest/whiteboard/doc.ts` (`useClashes`, about line 976) · owner: backend-developer
**What:** `useClashes` applies each chosen clash to a trial board to find the ones that still do not fit (kind `failed`), but it also does that for clashes of other kinds, whose result is then only used to carry the trial board forward. With 3,000 clashes chosen at once this took 25 ms before the change and 220 ms with it.
**Who:** someone who presses Use mine on a very long list of clashes · **Seen:** a short pause on the click
**Happens:** only with thousands of clashes in one notice · rare · **Effect:** a pause of about 0.2 s; the result is right
**Why not fixed now:** found by QA of W1-D; no real board has that many clashes
**Fix prompt:**
> In `src/guest/whiteboard/doc.ts` `useClashes`, run the trial apply only when the list holds a `failed` clash, and for each clash that is not `failed` skip its own trial. A later `failed` clash is judged on the board the earlier ones leave, so the trial board must still be carried forward: apply the ops of the earlier clashes in one batch (`applyWithInverse(trial, [...ops])`) only when a `failed` clash is next, not once per clash. Keep `USE_MINE_STILL_BLOCKED` and the stuck list as they are. Tests in `test/guest/whiteboard/` beside the Use mine tests: the existing stuck tests stay green; 3,000 non-failed clashes call `applyWithInverse` at most once (spy through a count of trial applies, or time it under 100 ms). Mutation: trial every clash again and the count test goes red. Gates: `npm run typecheck`, `node --test "test/guest/whiteboard/*.test.ts"`.

### KI-95: The thumbnail work folder cleanup, in a swap case, removes `dc-thumb-<random>` in the link target
🟣 Minor · found 2026-12-20 · `src/service/thumbnails.ts` (`captureItem` and the design capture, the `finally` that removes the work folder) · owner: backend-developer
**What:** if `.chamber` is swapped for a link while the browser runs (only someone with write access to the design folder can do that), the final `rm` of the work folder follows the link and removes the folder named `dc-thumb-<random>` in the link target. Only a swapper could have made that folder (the name is random and the capture is the only thing that makes it), so no existing file is lost, and the tests show nothing else in the target is touched.
**Who:** someone who deliberately swaps `.chamber` mid-capture · **Seen:** nothing a normal user would see
**Happens:** only with that swap · very rare · **Effect:** a folder with a random thumbnail name in the target is removed, if the swapper made it
**Why not fixed now:** found by QA of PR 3; the folder is the swapper's own, and a fix means holding a handle on the work folder
**Fix prompt:**
> Before the final `rm(work, ...)` in the `finally` of `captureItem` (and the design capture), check with `lstat` that the parent of `work` is still the real `.chamber` folder (`itemChamber(dir) === 'folder'`, the check used before publishing) and skip the `rm` when it is a link, leaving the folder for `removeStaleWorkDirs` to clear on the next capture. Extend the swap test in `test/service/whiteboard/thumbnail.test.ts` ("nothing is written or read through a link"): the `dc-thumb-` folder the browser made in the link target stays, and nothing else changes. Mutation: remove the check and that assertion goes red. Gates: `npm run typecheck`, `node --test test/service/whiteboard/thumbnail.test.ts test/service/render/thumbnails-links.test.ts`.

### KI-96: The agent changes the text of the item being typed in, and on close the user's text replaces it with no clash notice
🟣 Minor · found 2026-12-21 · `src/ui/whiteboard/text-editor/text-editor.ts` (the save on close) and `src/guest/whiteboard/doc.ts` (where clashes are found) · owner: ui-ux-developer, with a product decision first
**What:** while the user types in a sticky, text, shape or topic, the agent rewrites that same item's text in `board.json`. The field stays open with the user's words. When it closes, the user's text is saved over the agent's, and no "The agent changed 1 item you were editing" notice with Use mine appears, because the user's edit is committed after the agent's write, not before it.
**Who:** someone typing in an item while the agent edits the same item · **Seen:** the agent's new words for that item are gone after the field closes, without a word
**Happens:** only when both change the same item's text at the same time · rare · **Effect:** the agent's text for one item is lost; the user's is kept. Undo brings the agent's text back
**Why not fixed now:** a product question, found by QA of the whiteboard editor (round 3, FYI 4): should the user's text win quietly, or should the close show a clash with both texts? The owner has not decided
**Fix prompt:**
> Ask the owner first: when the agent changed the text of the item open in the text editor, should closing the field (a) keep the user's text and show a notice "The agent also changed this sticky note. Showing yours." with **Use the agent’s**, or (b) stay as it is. For (a): in `src/ui/whiteboard/text-editor/text-editor.ts`, record the item's text when the session opens; in `finish('commit')`, compare it with `view.item(id)`'s text now, and when they differ pass the agent's text to `deps.onClose` beside the reason. In `src/ui/whiteboard/editor/board-editor.ts` `onEditorClose`, show a notice (a new `ChromeNotice` kind in `src/ui/whiteboard/chrome/port.ts`, its sentence in `notice-model.ts`) whose action applies one `set` of the agent's text as one undo step. Tests: a view-model test of the sentence and action in `test/ui/board/chrome-models.test.ts`, and a step in the `agent` part of `test/ui/visual/scenarios/whiteboard-editor.mjs` (type in `st_pair`, the agent rewrites its text, close: the notice shows, the action puts the agent's text back, one Ctrl+Z undoes it). Mutation: skip the compare and the scenario step goes red. Gates: `npm run typecheck`, `npm run build`, `node --test --test-concurrency=1 "test/ui/**/*.test.ts" test/copy-no-em-dash.test.ts`, the scenario alone with `--out`.

### KI-110: The merge's two-writer property test still fails on a few seeds past 5,000 (a page removal against a colliding add)
🟣 Minor · found 2026-12-21 · `src/shared/board/rebase.ts` (the page-remove and add handling in `rebaseOnto`) · owner: backend-developer
**What:** run on more seeds than the default, the merge's seeded test still finds cases. Seeds 5,001 to 25,000: 12 cases, all one pattern, where the user removes a page (or an item) after adding something whose id the agent also picked, and the merge brings the removed thing back or loses the user's add with no clash naming it. First failing seeds: 7412 (the user's add `n_1` is gone with no clash), 12784 (the user's removed item is still there), 18987 (the user's removed page is still there). (The open board's test is green on 25,000 seeds: Undo there is compared with keys sorted, since a key Undo puts back may come back last among its object's keys with every value the same, and `commit` keeps only the ops that applied, so a skipped op is never replayed from a draft.)
**Who:** someone adding items while the agent adds items with the same new ids, then removing a page · **Seen:** an item or page the user removed is back, or an item they added is missing, with no notice
**Happens:** only when both sides mint the same ids and the user then removes the page those ids sit on (about 1 board in 1,700 of the random ones) · very rare · **Effect:** one removed page or item stays, or one new item is lost; the agent's version is kept. The same cases were on HEAD before the fixes of PR 3 (18); those fixes took the count down, they did not reach zero
**Why not fixed now:** found by the second-pass merge review; the merge test is clean on its first 5,000 seeds and these need their own trace
**Fix prompt:**
> Reproduce with `DC_TWO_WRITER_SEEDS=25000 node --test test/shared/board/two-writer.property.test.ts` (stops at the first seed, 7412; to see the next ones, skip the seeds already fixed by starting the loop from them). Trace seeds 7412, 12784 and 18987 in `src/shared/board/rebase.ts`: the user's add under an id the agent also used is probably renamed (not traced), and the later `page-remove` or `remove` is then judged against the old id (or the renamed item is on a page the agent removed), so it is dropped as "reflected" or kept without a clash. If so, carry the rename into the later ops of the same pending list before they are judged. Add the shrunk case of each seed to `test/shared/board/rebase.test.ts`. Mutation: undo the fix and the new test goes red. Gates: `npm run typecheck`, `npm run build`, `node --test --test-concurrency=1 "test/shared/board/**/*.test.ts" "test/guest/whiteboard/**/*.test.ts"`, then the merge property test at `DC_TWO_WRITER_SEEDS=25000`.

### KI-111: A board's card counts can stay stale when the agent writes a file of exactly the same size right after a save
🟣 Minor · found 2026-12-21 · `src/service/whiteboard/board-store.ts` (`keepFacts`, called from `patch` after `lstat`) · owner: backend-developer
**What:** for a board too large for a summary read, a save keeps the board's facts (hash, size, modified time, counts) in `.chamber/board-facts.json`. The save writes the file, then reads its modified time with `lstat`. If the agent writes `board.json` between those two steps and the new file has exactly the same size, the facts hold the hash of our save with the modified time of the agent's file. The library card then trusts them (size and time match) and shows the counts of our save until the next read of the board.
**Who:** someone with a very large board (over the summary read size) whose agent writes at the instant of a save · **Seen:** a library card with the wrong page and item counts
**Happens:** only with a write in a gap of a few milliseconds and an identical size · very rare · **Effect:** a card shows old counts until the board is opened or read again; the board itself is right
**Why not fixed now:** found by the second-pass merge review; cosmetic, and the next read repairs it
**Fix prompt:**
> In `src/service/whiteboard/board-store.ts` `patch`, take the modified time from the file handle that `replaceFileIfHashUnchanged` wrote (or read the file's hash again after the `lstat` and skip `keepFacts` when it differs from `plan.sha`) instead of an `lstat` of the name afterwards. Test in `test/service/whiteboard/patch.test.ts`: a `replaceFile` seam that writes a same-size different file after the save leaves no facts, or facts whose hash is the new file's. Mutation: put back the plain `lstat` and the test goes red. Gates: `npm run typecheck`, `node --test test/service/whiteboard/patch.test.ts`.

### KI-112: Undo the agent's change on a subset of items can report no change, or put a reordered item in the wrong place
🟣 Minor · found 2026-12-21 · `src/guest/whiteboard/doc.ts` (`undoAgentChange`), `src/guest/whiteboard/notices.ts` (`opsAbout`) · owner: backend-developer
**What:** `undoAgentChange(noticeId, itemIds)` keeps only the inverse ops about the chosen items and applies them in order. An item the agent only reordered has its order op dropped once the earlier inverse ops have put its index back, so choosing just that item answers "nothing changed". Choosing an item whose order op is not first applies it out of context: with `[st_3, st_2, ag_1]` after the agent's change, undoing only `st_2` puts it at index 1 and gives `[st_3, st_2, ag_1]`.
**Who:** nobody today: the notice's buttons call `undoAgentChange(noticeId)` with no subset (`notice-model.ts`, `board-editor.ts`) · **Seen:** not reachable from the screen
**Happens:** only when a caller passes `itemIds` · none yet · **Effect:** a partial undo that does nothing or lands an item at the wrong index; nothing is lost
**Why not fixed now:** found by the second-pass merge review; no UI uses a subset, and the right behaviour for a partial undo of an order change is a product choice
**Fix prompt:**
> Decide with the owner what undoing one item of a reorder means (put it back next to its old neighbour, or not offered). Then in `src/guest/whiteboard/notices.ts` `opsAbout`, build the subset's ops from the diff of just those items (`invertDiff` with a scope, as `diffIds` does) against the board now, instead of filtering the full inverse list, and have a `z` op judged against the current order. Tests in `test/guest/whiteboard/undo.test.ts`: the two cases above (the probe boards are `[st_1, st_2, st_3, ag_1]` with the agent moving `st_3` first) give the decided result. Mutation: go back to filtering and they go red. Gates: `npm run typecheck`, `node --test "test/guest/whiteboard/*.test.ts"`.

### KI-113: A view that opens before the closed view's last draft write lands can add a second copy of a new item
🟣 Minor · found 2026-12-21 · `src/guest/whiteboard/doc.ts` (`writeDraft`, `readDrafts`, `closingSave`) · owner: backend-developer
**What:** each change queues a write of the draft to the extension's storage. When a board closes, its closing save sends every unsaved change, while draft writes may still be queued. A view that opens the board in that moment reads the older draft (some of the changes, not all). If the closing save lands, the file holds all of them, the older draft matches no leading part of it, and its changes are merged as new: an item the user added and then edited or moved comes back as a second copy under a new id (with the older words), and an item they added and then deleted comes back. The notice that follows names the agent.
**Who:** someone who closes a board and has it open again before storage has taken the last draft write · **Seen:** a second copy of a new item, or a deleted new item back, with "the agent changed" beside it
**Happens:** only when storage is slower than leaving the board and opening it again (reproduced with a draft store whose writes are held; never seen with a store that answers) · very rare · **Effect:** a copy or a returned item the user can delete; no words are lost, and when the closing save does not land the full draft is taken on the next open
**Why not fixed now:** found by QA round 2 of the PR 3 fixes; the closing save made it possible, and the fix needs the opening view to look at the taken draft again before it merges
**Fix prompt:**
> In `src/guest/whiteboard/doc.ts`, let a view notice that a draft it took in at open was written again afterwards. `adopted` already keeps each taken draft's key and text. Before `merge` rebases the queue (and in `restoreDrafts`' callers when a read brings a new sha), read the adopted keys again; when one differs from the text taken, drop the transactions that came from it and restore from the newer value with `restoreDrafts`' own steps (base rebuilt from its `was`, `rebase` onto the file now, so the landed prefix is found). Also send the closing save only after `draftChain` has settled, so the newer draft is in storage before that save can land. Keep the rule that the draft is cleared only when the save landed holding every change. Test in `test/guest/whiteboard/sync.test.ts` beside "closing the board with unsaved changes": a draft store whose `set` is held, a change, `dispose`, a second view opened before the write is let go, then the write let go: the file is what the first view showed (one copy of an added and edited item, a deleted new item stays gone) and no agent notice, whether the closing save lands, lands unanswered or never arrives. Mutation: skip the second read of the adopted keys and the test goes red. Gates: `npm run typecheck`, `node --test --test-concurrency=1 "test/guest/whiteboard/**/*.test.ts"`, then the open-board property test at `DC_TWO_WRITER_SEEDS=2000`.

### KI-114: The board fonts ride in the panel stylesheet, so every panel and page load carries about 1 MB of fonts
🟣 Minor · found 2026-12-21 · `scripts/board-fonts.mjs` (`inlineBoardFonts`), `scripts/build.mjs` (step 5), `src/ui/styles/whiteboard-fonts.css`, `src/ui/whiteboard/render/board-fonts.ts` · owner: backend-developer (loading), ui-ux-developer (the board's first draw)
**What:** OpenChamber serves no font file out of a package, so the build writes the 16 board faces into `dist/panel/styles.css` as `data:` URLs. The stylesheet went from about 335 kB to about 1.3 MB, and the rail panel, the full-screen page and the phone's relay document (which holds the stylesheet again as base64, about 1.7 MB of text) all carry the fonts even when no whiteboard is open.
**Who:** everyone, most of all on the phone, where the host puts the whole panel into one document on each load · **Seen:** nothing wrong on screen; a larger download and a little more memory and parse time each time a panel or page frame loads
**Happens:** on every frame load · always · **Effect:** cost only. The faces are decoded only when a board first draws text in them, so the list and the design views do no font work
**Why not fixed now:** the fix for the phone (the panel did not load at all there) had to be small and sure; loading the faces on demand needs a service route, a guest loader and a fallback, and its own review
**Fix prompt:**
> Load the board faces only when a board needs them. Take the `@font-face` rules out of the panel stylesheet (`src/ui/styles/whiteboard-fonts.css`) and stop `inlineBoardFonts` in `scripts/build.mjs`. Add a read-only service route that answers one bundled face by its `FaceId` (`src/shared/board/fonts/faces.ts`; the files are already in `dist/panel/fonts/`, as `src/service/whiteboard/check.ts` reads them): bearer check as every route, the id looked up in `BOARD_FACES` so no path comes from the request, the route added to `src/shared/api.ts` (`ROUTE_OWNERS`, the count in `test/shared/api.test.ts`; these are WP0 files, so through the main agent). In `src/ui/whiteboard/render/board-fonts.ts`, `ensureFaces` asks for each face once with `serviceRequest({ responseType: 'bytes' })` when `ready.features.serviceBytes` is set, makes a `FontFace` from the bytes under the same family, weight and style, adds it to `document.fonts` and lets the existing `loadingdone` redraw run. Without `serviceBytes`, or when the request fails, the board keeps the system font it falls back to today and asks again on the next open, never in a loop. Never name a font by URL in a frame: `scripts/host-files.mjs` must stay green. Tests: the route (a known id answers the bytes, an unknown id is 404, no token is 401), the loader (asked once per face, a failure leaves the fallback and does not throw), and `test/package-tree.test.ts` (the panel CSS holds no font). Check the board in the visual harness, dark and light, and on a phone through a dev build. Gates: `npm run typecheck`, `npm run build`, `npm test`, `npm run guest-check`.

### KI-115: A big JSON data file is read in one stretch
🟣 Minor · found 2026-12-21 · `src/shared/data/read/json.ts` (`JSON.parse`, `jsonValueToRows`) · owner: backend-developer
**What:** a JSON data file is parsed and turned into rows without a pause, so a 19 MB file holds the service for about 300 ms. CSV files are read a piece at a time.
**Who:** someone whose data page reads a very large JSON file · **Seen:** other panels wait a moment while it loads
**Happens:** JSON files of 10 MB and more · uncommon · **Effect:** a short pause, once per change of the file; the numbers are right
**Why not fixed now:** found by QA of PR 4; `JSON.parse` can't be paused, so the fix is a reader of its own
**Fix prompt:**
> In `src/shared/data/read/json.ts`, call `yieldBetweenChunks` every 8,192 rows inside `jsonValueToRows` (it is already passed to the CSV reader the same way), and for files over 4 MB parse off the loop: either a streaming tokenizer built on the existing pre-scan, or a worker thread in `src/service/data/store.ts` that returns the rows. Test in `test/service/data/engine.test.ts` beside the 1,000,000 row test: a 20 MB JSON file never holds the loop for 50 ms. Mutation: remove the yield and it goes red. Gates: `npm run typecheck`, `node --test --test-concurrency=1 "test/shared/data/*.test.ts" "test/service/data/*.test.ts"`.

### KI-116: `first` and `last` step over missing periods
🟣 Minor · found 2026-12-21 · `src/shared/data/formula/evaluate.ts` (the window functions) · owner: backend-developer
**What:** the window functions walk the groups that exist. When a month has no rows there is no group for it, so "vs last month" compares with the month before the gap.
**Who:** someone reading a change chip on data with empty periods · **Seen:** a change worked out against an older month than the label says
**Happens:** only when a period in the middle has no rows at all · uncommon · **Effect:** a misleading comparison on that one point
**Why not fixed now:** found by QA of PR 4; filling gaps changes what every bucketed chart draws and needs a product decision
**Fix prompt:**
> In `src/shared/data/query/group.ts`, when a part groups by a date bucket, add an empty group for each missing period between the first and the last (capped by `DATA_CHART_POINTS_MAX`), so the window functions in `src/shared/data/formula/evaluate.ts` see a blank where the period is. A blank previous period gives n/a with the reason "There's nothing in the period before." Test in `test/shared/data/query.test.ts`: January and March with rows, February without: March's `pctChange` is n/a, not March against January. Gates: `npm run typecheck`, `node --test --test-concurrency=1 "test/shared/data/*.test.ts"`.

### KI-117: The change chip and `pctChange` disagree when the base is negative
🟣 Minor · found 2026-12-21 · `src/shared/data/scene/format.ts` (`formatChange`) and `src/shared/data/formula/evaluate.ts` (`pctChange`) · owner: backend-developer
**What:** the chip divides by the size of the base, the formula by the base itself, so from -100 to -50 the chip says +50% and `pctChange` says -50%.
**Who:** someone comparing a headline number's chip with a formula on the same page · **Seen:** two different signs for one change
**Happens:** only when the earlier value is below zero · uncommon · **Effect:** one of the two reads the wrong way round
**Why not fixed now:** found by QA of PR 4; which of the two is right is a product decision
**Fix prompt:**
> Make `pctChange` in `src/shared/data/formula/evaluate.ts` divide by `Math.abs(base)` like `formatChange` in `src/shared/data/scene/format.ts` (an improvement from -100 to -50 reads +50%), and say so in `documentation/features/data-pages.md`. Update the naive reference in `test/shared/data/formula-fuzz.test.ts` and add a case to `test/shared/data/formula.test.ts`: base -100, value -50 gives 0.5 from both. Gates: `npm run typecheck`, `node --test --test-concurrency=1 "test/shared/data/*.test.ts"`.

### KI-118: Chart series 9 to 12 reuse the colours of series 1 to 4
🟣 Minor · found 2026-12-21 · `src/shared/data/scene/palette.ts` · owner: ui-ux-developer
**What:** a chart draws up to 12 series but the palette holds 8 colours, so the last four repeat the first four.
**Who:** someone reading a chart with more than 8 series · **Seen:** two lines of the same colour
**Happens:** charts with 9 to 12 series · uncommon · **Effect:** the legend can't tell those pairs apart by colour
**Why not fixed now:** found by QA of PR 4; needs four more colours that work in every host theme, or a dash pattern
**Fix prompt:**
> In `src/shared/data/scene/palette.ts`, give series 9 to 12 a dash pattern (lines) or a lighter tint of their colour (bars), set as its own paint so the legend swatch shows it too. Extend `test/shared/data/scene/palette.test.ts`: 12 series give 12 different paint and dash pairs. Update the golden pictures on purpose and say so. Gates: `npm run typecheck`, `node --test --test-concurrency=1 "test/shared/data/scene/*.test.ts"`.

### KI-119: Axis labels repeat when the values differ by a hair
🟣 Minor · found 2026-12-21 · `src/shared/data/scene/ticks.ts` (`niceTicks`) · owner: backend-developer
**What:** when a chart's highest and lowest values differ by about a trillionth of their size, the ticks are so close that their labels are all the same.
**Who:** someone charting values that are all but equal · **Seen:** the same number written on every tick
**Happens:** only with that spread · rare · **Effect:** an axis that tells nothing; the points are right
**Why not fixed now:** found by QA of PR 4; no real data seen with it
**Fix prompt:**
> In `src/shared/data/scene/ticks.ts` `niceTicks`, when the range is under 1e-9 of the largest value, widen it to that before choosing the step, so the labels differ. Test in `test/shared/data/scene/scene.test.ts`: values 1 and 1 + 1e-12 give ticks whose labels are all different. Gates: `npm run typecheck`, `node --test --test-concurrency=1 "test/shared/data/scene/*.test.ts"`.

### KI-120: Years 1 to 99 are read as 1900 and later in time zone maths
🟣 Minor · found 2026-12-21 · `src/shared/data/formula/zone.ts` · owner: backend-developer
**What:** the time zone helper builds a date with `Date.UTC(year, ...)`, which reads the years 0 to 99 as 1900 to 1999.
**Who:** someone with dates and times in the first century · **Seen:** a day that is off
**Happens:** only for those years · very rare · **Effect:** a wrong day bucket for such a value
**Why not fixed now:** found by QA of PR 4; no real data seen with it
**Fix prompt:**
> In `src/shared/data/formula/zone.ts`, after `Date.UTC(...)` for a year under 100, set the year with `setUTCFullYear` on a `Date` (as `daysFromCivil` in `src/shared/data/read/values.ts` avoids the problem). Test in `test/shared/data/formula.test.ts`: `dayOfInstant` of 0050-06-01T12:00Z in UTC is that day. Gates: `npm run typecheck`, `node --test --test-concurrency=1 "test/shared/data/*.test.ts"`.

### KI-121: The shared Windows device name checks miss COM and LPT with a superscript digit
🟣 Minor · found 2026-12-21 · `src/service/paths.ts` (`isWindowsReservedName`), `src/shared/system-json.ts`, `src/shared/export-names.ts`, `src/service/references/types.ts` (`DEVICE_STEM`) · owner: backend-developer
**What:** Windows also treats `COM¹`, `COM²`, `COM³` and the same for `LPT` as devices. A data source path now refuses them (`isSourcePath` in `src/shared/data/data-json.ts`); the four older checks still know only the digits 0 to 9.
**Who:** someone on Windows whose agent names a file that way · **Seen:** a file that can't be written or opened
**Happens:** only with those names on Windows · very rare · **Effect:** that one write fails with the system's own message
**Why not fixed now:** found by QA of PR 4; `src/service/paths.ts` is a risk-surface file that changes through the main agent
**Fix prompt:**
> Put one `WINDOWS_DEVICE_STEM = /^(con|prn|aux|nul|com[0-9¹²³]|lpt[0-9¹²³])$/i` in `src/shared/path-compare.ts` and use it in `src/service/paths.ts`, `src/shared/system-json.ts`, `src/shared/export-names.ts`, `src/service/references/types.ts` and `src/shared/data/data-json.ts`. Add `COM¹` and `lpt³.txt` to each one's rejecting test. Mutation: drop the superscripts and each goes red. Gates: `npm run check`.

### KI-122: A source write tidies data.json and can change a value JSON can't hold
🟣 Minor · found 2026-12-21 · `src/service/data/sources.ts` (`definitionBytes`, `rawDefinitionOf`) · owner: backend-developer
**What:** Add, Replace, Remove and Undo parse the agent's data.json and write it back with `JSON.stringify`. Its layout and byte order mark are lost (expected), and so is any value JSON parsing can't keep: a whole number past 2^53 is rounded, `1e400` becomes `null`, and a key written twice keeps only its last value.
**Who:** someone whose agent wrote such a value in data.json · **Seen:** a changed number or a missing key after adding a source
**Happens:** only with those values, which data.json's own checks don't need · rare · **Effect:** that value changes on disk; the version taken first holds the old file
**Why not fixed now:** found by QA of WP-D1d; refusing the write needs a scan of the raw text that the parser does not give today
**Fix prompt:**
> In `src/service/data/sources.ts`, before a source write uses `rawDefinitionOf(page)`, scan data.json's raw text for a value the write would change: a number token whose `Number()` is not finite or is an integer past `Number.MAX_SAFE_INTEGER` written without a fraction, and an object with the same key twice (a small tokenizer over the text, or `JSON.parse` with a reviver that cannot see duplicates, so a tokenizer). When one is found, answer `invalid` with "data.json has a value Design Chamber can't write back without changing it. Ask the agent to add this source." and move nothing. Tests in `test/service/data/write-order.test.ts`: `1e400`, `9007199254740993` and `{"a":1,"a":2}` in an unknown key each refuse an add and leave the page folder byte-identical; `1.5e3` and `9007199254740991` still add. Mutation: drop the scan and the three go red. Gates: `npm run typecheck`, `node --test --test-concurrency=1 "test/service/data/**/*.test.ts"`. Then remove the sentence "A write tidies the agent's data.json" from `documentation/features/data-pages.md`.

### KI-123: A whole number past 2^53 in a JSON data file is rounded
🟣 Minor · found 2026-12-21 · `src/shared/data/read/json-table.ts` (`JSON.parse`), `src/shared/data/read/json-prescan.ts` · owner: backend-developer
**What:** a JSON data file is parsed with `JSON.parse`, which rounds a whole number past 2^53 before any check sees it: `[{"a":9007199254740993}]` reads as 9007199254740992, and two long IDs can become one value. A CSV, TSV or text file keeps such digits as text (an ID), so only JSON is affected. Same family as KI-122.
**Who:** someone whose JSON file holds long numeric IDs (order, account or tweet numbers) as numbers, not strings · **Seen:** an ID that is off in its last digits, or two rows that group as one
**Happens:** only with whole numbers past 9,007,199,254,740,991 written as JSON numbers · uncommon · **Effect:** the column reads as numbers with wrong values, and nothing says so
**Why not fixed now:** found by the PR 4 code review; the fix needs the number's source text, which `JSON.parse` doesn't give
**Fix prompt:**
> The JSON prescan in `src/shared/data/read/json-prescan.ts` already walks every token of the text. Have it record each number token that is an integer (no fraction, no exponent) outside `Number.MIN_SAFE_INTEGER`..`Number.MAX_SAFE_INTEGER`, by its position, and have `src/shared/data/read/json-table.ts` parse with a reviver (or a second pass over the recorded positions) that hands such a value to the table builder as its source text, a string, so inference keeps the column as text the way `unsignedNumber` in `src/shared/data/read/values.ts` does for a CSV cell. Tests in `test/shared/data/json-prescan.test.ts` and `test/shared/data/column-types.test.ts`: `[{"a":9007199254740993},{"a":9007199254740994}]` reads column `a` as text with the exact digits; `[{"a":9007199254740991},{"a":1.5e300}]` stays a number column. Mutation: drop the record and the first goes red. Gates: `npm run typecheck`, `node --test --test-concurrency=1 "test/shared/data/**/*.test.ts" "test/service/data/**/*.test.ts"`.

### KI-301: Finger drawing is on only when no pen has been seen, and there is no switch for a pen user who also wants to draw with a finger
🟣 Minor · found 2026-12-21 · `src/ui/whiteboard/input/pointer-input.ts` (`downRoute` input) · owner: ui-ux-developer, with a product decision first
**What:** after a pen touches the board, a finger only pans for half a second, then draws again. There is no setting to make a finger always pan or always draw.
**Who:** a tablet user with a pen · **Seen:** a finger draws when they meant to scroll once the pen has been idle
**Happens:** a finger touch more than 500 ms after the last pen event · rare · **Effect:** a stray line (one undo step)
**Why not fixed now:** the spec only asks for the 500 ms rule; a setting is a product question
**Fix prompt:**
> Ask the owner whether the Draw options row should have a "Pen only" switch. If yes: add a `penOnly` flag to `DrawState`, a toggle button in `chrome/tool-options.ts`, and pass it to the input layer so a touch becomes a pan whenever it is on and a pen has been seen this session. Test in `test/ui/model/board/draw-model.test.ts` and extend the `draw` part of `test/ui/visual/scenarios/whiteboard-draw.mjs`.

### KI-302: Undo of Arrange snaps back instead of sliding
🟣 Minor · found 2026-12-21 · `src/ui/whiteboard/arrange.ts` · owner: ui-ux-developer
**What:** Align, Distribute and Tidy up slide the items to their new spots, but Undo (and Redo) put them back at once with no slide.
**Who:** anyone arranging a selection · **Seen:** the items jump on Undo
**Happens:** every Undo or Redo of an Arrange step · **Effect:** looks abrupt next to the slide on the way in; nothing is lost
**Why not fixed now:** the slide is driven by the arrange action, and Undo comes from the board's history with no hook for it; polish
**Fix prompt:**
> In `src/ui/whiteboard/editor/board-editor.ts`, when an Undo or Redo changes only the positions of items that are in view, hand the old and new frames to the same slide the arrange part uses (skip it under reduced motion and over 200 items). Extend the `arrange` part of `test/ui/visual/scenarios/whiteboard-organise.mjs` with a frame at 100 ms after Undo.

### KI-303: Tidy up chooses its column count by a simple rule and can lay a mixed selection out in a way the user did not expect
🟣 Minor · found 2026-12-21 · `src/ui/model/board/tidy.ts` · owner: ui-ux-developer
**What:** Tidy up picks the number of columns from the selection's overall shape. A selection of very different sizes (a wide banner among notes) can end up in a grid that is correct but not what the user pictured. Undo restores it.
**Who:** anyone tidying a mixed selection · **Seen:** one wide item making a column wider than the rest
**Happens:** selections with one or two items much larger than the others · **Effect:** an extra Undo and a manual drag
**Why not fixed now:** the rule is the specified one; a better heuristic needs a product look at real boards
**Fix prompt:**
> Collect five real mixed selections from the owner's boards, add them as cases in `test/ui/board/align-tidy.test.ts`, and try grouping by size class before choosing columns in `src/ui/model/board/tidy.ts`. Keep the existing cases green.

### KI-304: The minimap draws the items layer again when the contents change while the view is panned away from every item
🟣 Minor · found 2026-12-21 · `src/ui/whiteboard/minimap.ts` (`drawBase`) · owner: ui-ux-developer
**What:** the items layer is redrawn on any change to the page's contents, including a change (the agent's write, a remote edit) that lands off the visible area. On a 3,000-item board a burst of such changes redraws the whole layer each time.
**Who:** someone with a very large board open while the agent edits it · **Seen:** none in the harness at 3,000 items (one redraw takes a few milliseconds)
**Happens:** each change notice while the minimap is on · **Effect:** a few dropped frames at worst
**Why not fixed now:** not seen to matter; a guess at a threshold would be speculative
**Fix prompt:**
> In `src/ui/whiteboard/minimap.ts`, coalesce `drawBase` to one call per animation frame and skip it when the changed items' boxes are all inside the already drawn marks. Measure with the `perf` part of `test/ui/visual/scenarios/whiteboard-organise.mjs` plus a loop of 50 remote changes.

### KI-305: The Tidy up notice covers the top of a large selection
🟣 Minor · found 2026-12-21 · `src/ui/whiteboard/arrange.ts` (the notice goes through `host.say`) · owner: ui-ux-developer
**What:** "Already lined up. Nothing moved." and the other Arrange notices appear at the top centre of the board, over the top handles of a selection that reaches that high.
**Who:** anyone arranging a large selection · **Seen:** the notice over the rotate handle
**Happens:** every Arrange notice with a tall selection · **Effect:** the handle is covered until the notice goes (a few seconds, or close it)
**Why not fixed now:** the notice position is shared by every board notice
**Fix prompt:**
> Move the board notice below the top row when the selection's top edge is within 60 px of it, in the notice host in `src/ui/whiteboard/chrome/chrome.ts`, or let the notice be dismissed by a click on the board. Check at 320, 480 and 1400 px in the `arrange` part of `test/ui/visual/scenarios/whiteboard-organise.mjs`.

### KI-306: Moving a section that holds a locked item leaves that item pointing at the moved section, and the notice does not say it stayed
🟣 Minor · found 2026-12-21 · `src/shared/board/pages.ts` (`moveItemsToPageOps`, about lines 285 to 311) · owner: backend-developer
**What:** when a section moves to another page and one of the items inside it is locked, the locked item stays on the old page but its `in` still names the moved section. `skippedLocked` stays 0, so the notice ("N items moved.") does not say a locked item stayed, and `parseBoard` reports a non-fatal `board-missing-ref`.
**Who:** anyone moving a section that holds a locked item · **Seen:** a quiet notice and a board warning
**Happens:** every time a moved section has a locked member · **Effect:** the locked item is left loose on the old page; nothing is lost
**Why not fixed now:** `src/shared` is not the UI lane
**Fix prompt:**
> In `moveItemsToPageOps` count a locked member of a moved section in `skippedLocked` and clear its `in` (a `set` op with `in` removed). Add a case to `test/shared/board/pages.test.ts`: the board parses with no `board-missing-ref` and `skippedLocked` is 1. Gates: `npm run typecheck`, `node --test test/shared/board/pages.test.ts`.

### KI-307: A search that runs out of its text budget with no match says "No matches."
🟣 Minor · found 2026-12-21 · `src/ui/model/board/find-model.ts` (`countView`, about lines 61 to 64) · owner: ui-ux-developer
**What:** the search reads at most 4,000,000 characters. If that runs out with no match, `findText` returns `more: true` but the bar says "No matches.", as if the whole board had been read.
**Who:** someone searching a board near the 5 MB size cap · **Seen:** "No matches." for a word that is further down
**Happens:** only on a board near the cap · **Effect:** a missed match
**Why not fixed now:** only a board near the cap is affected
**Fix prompt:**
> In `countView`, when `more` is true and there are zero matches, say the search stopped early (for example "Stopped searching early. Narrow the search or search one page."). Add a test in `test/ui/board/find-model.test.ts`. Gates: `npm run typecheck`, `node --test test/ui/board/find-model.test.ts`.

### KI-308: The eraser rebuilds every stroke before any box test, once per coalesced point
🟣 Minor · found 2026-12-21 · `src/shared/board/ink/` (`eraseTargets`, which calls `readStroke` on each stroke) · owner: backend-developer
**What:** while the eraser drags, each coalesced pointer point makes `eraseTargets` rebuild every stroke on the page (`readStroke`) before it tests the stroke's stored box. With 1,500 strokes a frame costs about 43 ms, with 3,000 about 87 ms.
**Who:** someone erasing on a page with more than about a thousand strokes · **Seen:** the eraser lags behind the pointer
**Happens:** every eraser drag on such a page · **Effect:** a choppy eraser; nothing is lost
**Why not fixed now:** `src/shared` is not the UI lane, and normal boards are far below this
**Fix prompt:**
> In `eraseTargets`, test the stored `x`, `y`, `w`, `h` of each stroke against the eraser's box before calling `readStroke`, or cache the rebuilt strokes for the length of one eraser drag. Add a test with 3,000 strokes that counts `readStroke` calls (only the strokes near the eraser) and extend the perf part of `test/ui/visual/scenarios/whiteboard-draw.mjs`.

### KI-309: A drawing the board refused stays painted for up to 3 seconds, and the eraser says "Erased N drawings." without knowing it worked
🟣 Minor · found 2026-12-21 · `src/ui/whiteboard/tools/draw.ts` (settling) and `src/ui/whiteboard/tools/eraser.ts` · owner: ui-ux-developer
**What:** `ToolHost.commit` does not say whether the editor accepted the change. When a drawing is refused (a full board, a failed apply) the settled line is still painted for up to 3 seconds and then vanishes, and the eraser announces "Erased N drawings." even when nothing was removed.
**Who:** someone drawing or erasing on a full board, or when saving fails · **Seen:** a line that disappears, or an announcement that is wrong
**Happens:** only when a change is refused · **Effect:** a short confusing moment; the board is correct
**Why not fixed now:** it needs a change to the tool host contract
**Fix prompt:**
> Make `ToolHost.commit` return the editor's boolean. In `draw.ts` drop the settling line at once when it is false (the editor already says why). In `tools/eraser.ts` announce only when it is true. Test both with a fake host in `test/ui/board/` and add a full-board case to the draw scenario.

### KI-310: 1,000 elbow connectors take about 900 ms to route each time the region is rebuilt
🟣 Minor · found 2026-12-21 · `src/shared/board/route.ts` · owner: backend-developer
**What:** elbow connectors are routed again for every region rebuild. With 1,000 of them that is about 900 ms, so a board full of elbow connectors stalls on load and on a big move.
**Who:** someone with hundreds of elbow connectors on one page · **Seen:** a pause when opening or moving
**Happens:** each region rebuild on such a page · **Effect:** a slow board, no wrong result
**Why not fixed now:** `src/shared` is not the UI lane, and it needs a cache with a clear rule for when a route is stale
**Fix prompt:**
> In `src/shared/board/route.ts` cache the route per connector, keyed by both ends' boxes and the connector's style, and drop an entry when either end moves. Test that a second build of 1,000 connectors makes no route calls and that moving one end routes only that connector. Measure with the page of 1,000 connectors in `test/shared/board/`.

### KI-311: The emoji picker's group tabs scroll sideways at 320 px and nothing shows there are more
🟣 Minor · found 2026-12-21 · `src/ui/whiteboard/tools/emoji-picker.ts`, `src/ui/styles/whiteboard-emoji.css` · owner: ui-ux-developer
**What:** at 320 px (and the 390 px phone) six of the ten group tabs fit across; the rest scroll sideways with no fade or arrow.
**Who:** someone on the narrow rail · **Seen:** Search still finds everything, so no emoji is out of reach
**Happens:** every time the picker opens at 320 or 390 px · **Effect:** the Objects, Symbols and Flags tabs are easy to miss
**Why not fixed now:** the picker is complete and usable; a fade needs the same scroll-edge treatment other strips use, which is a small polish pass of its own
**Fix prompt:**
> In `.dc-wb-emoji-tabs` add the edge fade other scroll strips use (see the pages strip in `whiteboard-organise-pages.css`), toggled from a scroll listener in `emoji-picker.ts`. Add a check to `whiteboard-emoji.mjs` rail part that a fade shows at 320 px and is gone at 480 px.

### KI-312: The Recently used tab with only a few emoji leaves a tall empty grid
🟣 Minor · found 2026-12-21 · `src/ui/styles/whiteboard-emoji.css` · owner: ui-ux-developer
**What:** the grid box is six rows tall whatever it holds, so Recently used with two emoji shows a large blank area under them.
**Who:** anyone with few recent emoji · **Seen:** the picker looks half empty
**Happens:** Recently used with fewer than a row or two of emoji · **Effect:** looks unfinished, nothing breaks
**Why not fixed now:** a fixed height keeps the picker from jumping while the user switches tabs; the better answer (a hint line in the blank) is a design choice
**Fix prompt:**
> When Recently used holds fewer than 2 rows, show a muted line under them ("Emoji you place show up here.") in `emoji-picker.ts`, using the empty-state classes already in `whiteboard-emoji.css`. Cover it in the `emoji` part of `whiteboard-emoji.mjs`.


### KI-313: Pasting an emoji into the emoji picker search finds nothing
🟡 Nit · found 2026-12-21 · `src/ui/model/board/emoji-model.ts:151` (`searchEmoji`) · owner: ui-ux-developer
**What:** the picker's search matches words in an emoji's name and keywords, never the emoji character itself, so pasting an emoji into the search box gives no results.
**Who:** someone pasting an emoji instead of typing its name · **Seen:** visible: **No emoji match "😃"**
**Happens:** paste an emoji into the picker search box · rare · **Effect:** they have to type a word or pick from the grid
**Why not fixed now:** QA polish finding not being fixed now; the spec does not ask for it
**Fix prompt:**
> In `src/ui/model/board/emoji-model.ts` `searchEmoji` (about line 151), try the lookup of the whole query first with `lookupEmoji`: when the whole query is an emoji this build knows, return that entry before the word search. Add a case to `test/ui/model/board/emoji-model.test.ts` and run `npm run check`.


### KI-314: Pasting large videos from another board can time out, report every file missing, and leave unused copies
🟣 Minor · found 2026-12-21 · `src/service/whiteboard/media/store.ts:475` (`copy`) · owner: backend-developer
**What:** `POST /whiteboards/:slug/media/copy` copies, hashes and sniffs every file in one request, and checks the board's 250 MB media cap only after each file is fully copied into staging. Past the host's 20 second request limit the guest says every file is missing while the service keeps adding them, and copies saved under a `-2` name that nothing uses count against the cap until they are cleaned up.
**Who:** an end user pasting pictures and videos from one board into another · **Seen:** visible: every pasted file reported missing, then a board that is nearly full
**Happens:** pasting several large videos between boards · rare · **Effect:** the paste looks failed but partly worked; unused copies take up the board's media allowance
**Why not fixed now:** rare; the paste works for normal sizes
**Fix prompt:**
> In `src/service/whiteboard/media/store.ts` `copy()`, before `stage(board)`, read `mediaTotals(board.dir)` and refuse the file with `mediaOverBoardCapMessage` when `totals.bytes + located.size > BOARD_MEDIA_BYTES_MAX`. Add a test case in `test/service/whiteboard/media-routes.test.ts` (a copy that would go over the cap is refused before anything is staged) and run `npm run check`.


### KI-315: The three arrow stickers read the same: "Arrow pointing…" cut off
🟣 Minor · found 2026-12-21 · `src/shared/board/stickers.ts:145`, `src/ui/whiteboard/tools/stickers.ts` · owner: ui-ux-developer
**What:** the right, left, down and up arrows are named "Arrow pointing right", "Arrow pointing left" and so on, and in the Stickers picker's name line and tooltips the name is cut at the width, so the arrows all read "Arrow pointing…".
**Who:** someone picking a sticker by its name, and a screen reader user only if the name is cut in what they hear · **Seen:** visible: three names that look identical
**Happens:** the Stickers picker at 320 and 390 px · **Effect:** the picture is the only way to tell them apart
**Why not fixed now:** polish found in browser testing; the stickers work and each button keeps its full name for a screen reader
**Fix prompt:**
> Show the whole name or a distinct short one in the Stickers picker (`src/ui/whiteboard/tools/stickers.ts`): let the name line wrap to two lines or put the full name in the button's `title`. If the labels in `src/shared/board/stickers.ts` are shortened ("Arrow right", "Arrow left", "Arrow down", "Arrow up") the backend owner changes them there. Add a check to the stickers part of `whiteboard-draw.mjs` that no two visible names are the same at 320 px.

### KI-316: The phone Pages sheet shows about five of twenty rows and feels tight
🟣 Minor · found 2026-12-21 · `src/ui/whiteboard/pages-bar.ts`, `src/ui/styles/whiteboard-organise-pages.css` · owner: ui-ux-developer
**What:** on the 390 px phone the Pages sheet lists 44 px rows under a header and a foot with Add page, so with 20 pages only about five rows are in view at once.
**Who:** someone with many pages on a phone · **Seen:** visible: a short list that scrolls a lot
**Happens:** a board with 14 or more pages on the phone · **Effect:** more scrolling to find a page; nothing breaks
**Why not fixed now:** it scrolls and every page is reachable; the sheet's height is a design choice
**Fix prompt:**
> Let the Pages sheet take more of the phone's height (up to about 80%) and trim the sheet's head and foot padding in `whiteboard-organise-pages.css`, keeping the 44 px rows. Check with 20 pages at 390 x 844 in `whiteboard-organise-pages.mjs` that at least eight rows show.

### KI-317: The rail's page strip with 50 pages shows only "Page 1", and Add page and Add inside… are greyed out without a reason
🟣 Minor · found 2026-12-21 · `src/ui/whiteboard/chrome/page-strip.ts`, `src/ui/whiteboard/pages-bar.ts` · owner: ui-ux-developer
**What:** at 320 px the strip shows the open page and nothing says there are 49 more, and once the board has its 50 pages the Add page and Add inside… menu rows are disabled with no line saying why.
**Who:** someone with a large board on the narrow rail · **Seen:** visible: one tab and two dead rows
**Happens:** 50 pages at 320 px · **Effect:** they may not find the other pages, and think Add is broken
**Why not fixed now:** reaching the pages through the Pages control works, and 50 pages is the cap
**Fix prompt:**
> In `page-strip.ts` show a count on the strip ("Page 1 of 50") when more than one page exists and the tabs do not all fit. In `pages-bar.ts` give the disabled Add page and Add inside… rows the menu kit's `reason` line ("A board has at most 50 pages."). Cover both in `whiteboard-organise-pages.mjs` at 320 px with 50 pages.

### KI-318: Phone menus (table options, More tools with a selection) cut their last row with no sign that they scroll
🟣 Minor · found 2026-12-21 · `src/ui/components/kit.ts` (`openMenu`), `src/ui/styles.css` (`.oc-sdk-popup`) · owner: ui-ux-developer
**What:** a menu taller than the room it has scrolls, but the last row sits half cut at the edge and nothing hints there is more. The menu now never goes past the window's edge, so every row is reachable, but a cut row is still not a clear sign.
**Who:** anyone on a phone opening a long menu · **Seen:** visible: a half row at the bottom
**Happens:** the table options menu, and More tools while something is selected, on the phone and in landscape · **Effect:** a tool or an option can be missed
**Why not fixed now:** the rows are all reachable by scrolling, so the harm is discoverability only
**Fix prompt:**
> In `openMenu` snap the menu's height down to a whole number of rows when it has to scroll (so the last visible row is never cut), and add a soft fade at the foot while there is more below (a mask on `.oc-sdk-popup[data-scrolls]`, removed at the end of the scroll). Cover it in `whiteboard-landscape.mjs` (the More tools menu at 667 x 375 shows only whole rows).

### KI-319: Phone formatting row: a divider with an empty half after Connect to…, and the rail's "Replaced 8 in 7 items" notice is small and low contrast in light
🟡 Nit · found 2026-12-21 · `src/ui/whiteboard/chrome/format-row.ts`, `src/ui/styles/whiteboard.css`, `src/ui/model/board/find-model.ts:115` · owner: ui-ux-developer
**What:** on the phone, once Connect to… is in the formatting row, the Duplicate and Delete group wraps onto its own line with a divider that has nothing on its left. And on the rail at 320 px the notice after Replace all ("Replaced 8 in 7 items.") is small olive text that is hard to read in the light theme.
**Who:** a phone user with one item selected; someone using Find and replace on the narrow rail · **Seen:** visible in both
**Happens:** every time those two states show · **Effect:** looks untidy; the notice is harder to read than it should be
**Why not fixed now:** nothing is lost; both are polish
**Fix prompt:**
> In `format-row.ts` drop the divider when it would be the first thing on a wrapped line. For the notice use the success tone's text colour with the normal 0.8125rem size in `whiteboard.css` and check its contrast against `--oc-elevated` in light and dark at 320 px in `whiteboard-organise-find.mjs`.

### KI-320: Connect to… by keyboard takes eight keys from a selected item, and the first Tab picks the first item on the page, not one near the selection
🟣 Minor · found 2026-12-21 · `src/ui/whiteboard/tools/connect-pick.ts`, `src/ui/model/board/connect-pick-model.ts` · owner: ui-ux-developer
**What:** to connect two items without a pointer the user presses F6 to reach the formatting row, arrows to Connect to…, Enter, then Tab until the target is outlined. Tab starts at the first item in reading order on the page, which is rarely near the selected item.
**Who:** keyboard users · **Seen:** visible: the outline starts far from the item
**Happens:** every keyboard connection on a board with more than a few items · **Effect:** many Tab presses for a target that is next to the source
**Why not fixed now:** it works and says each name; the owner asked for click only plus a keyboard route, not a short one
**Fix prompt:**
> In `connect-pick-model.ts` start the Tab order at the item nearest the selected one (by distance between their centres) and walk outward in reading order from there, Shift+Tab the other way. Add the check to the `connect` part of `whiteboard-emoji.mjs`: from a selected sticky the first Tab outlines a neighbour within 400 px.


### KI-321: Five more file name cleaners lack the Windows device name rule
🟣 Minor · found 2026-12-21 · `src/shared/data/data-json.ts:414`, `src/shared/system-json.ts:1717`, `src/shared/export-names.ts:12`, `src/service/references/types.ts:126` · owner: backend-developer
**What:** on Windows a name whose first part (before the first dot, minus spaces before that dot) is a device name (`CON`, `PRN`, `AUX`, `NUL`, `COM0` to `COM9`, `LPT0` to `LPT9`, and the superscript forms `COM¹`, `COM²`, `COM³`, `LPT¹`, `LPT²`, `LPT³`) is opened as the device, so a file saved as `CON .png` or `nul . x.csv` does not land on disk as a file. Commit `d4908153` added one helper, `isWindowsDeviceName` in `src/shared/file-name.ts`, and uses it for design reference names (`cleanReferenceName`) and whiteboard media names (`media-rel.ts`). These name cleaners do not use it yet: `src/shared/data/data-json.ts` line 414 (no trim of spaces before the dot), `src/shared/system-json.ts` lines 1717 and 1742 (no superscripts, no trim), `src/shared/export-names.ts` lines 12 and 28 (the whole stem is checked, so `CON .x` and the superscript forms pass), and `src/service/references/types.ts` line 126 `isReferenceName` (no device check).
**Who:** a Windows user, or an agent writing on Windows, who names a data source, a design system file, an export or a reference that way · **Seen:** visible: the write fails or the file does not land on disk
**Happens:** one of those names is written on Windows · **Effect:** a failed or lost write, not a wrong file elsewhere
**Why not fixed now:** a small real bug in the name cleaners; the shared helper exists and can be adopted one cleaner at a time
**Fix prompt:**
> In each place call `isWindowsDeviceName` from `src/shared/file-name.ts` and give a refused name the same `-file` rename `cleanReferenceName` uses; add a hostile-name case (`CON .png`, `nul . x.csv`, `COM¹.txt`) to each cleaner's tests; one cleaner at a time, tests first.

### KI-322: Landscape phone Pages sheet shows one page row and cuts the second
🟣 Minor · found 2026-12-21 · `src/ui/styles/whiteboard-organise-pages.css`, `src/ui/whiteboard/pages-bar.ts` · owner: ui-ux-developer
**What:** in landscape on a phone the Pages sheet is about 195 px tall, so it shows one page row plus Add page and cuts the second row off.
**Who:** someone with several pages on a landscape phone · **Seen:** visible: only one page is in view and the next is half cut
**Happens:** opening the Pages sheet on a phone in landscape · **Effect:** more scrolling and a cramped list; nothing breaks
**Why not fixed now:** polish found in browser testing; every page is still reachable by scrolling
**Fix prompt:**
> Let the Pages sheet use more of the free height in landscape (or show a page count in its head) in `whiteboard-organise-pages.css` and `pages-bar.ts`, keeping the 44 px rows. Check in `whiteboard-landscape.mjs` with several pages at 844 x 390 (screenshot `bt6b3-p-844/p844-dark-chrome-01-pages.png`) that at least two whole rows show.

### KI-323: Landscape message box after Send is squeezed to two lines and cuts its confirmation
🟣 Minor · found 2026-12-21 · `src/ui/styles/whiteboard.css`, `src/ui/whiteboard/chrome/chrome.ts` · owner: ui-ux-developer
**What:** in landscape at 667 and 844 px, after Send the message field narrows to about 190 px, so the placeholder wraps to two lines and the confirmation is cut to "Started a new chat with your me…".
**Who:** someone using Ask the agent on a landscape phone · **Seen:** visible: a two-line placeholder and a cut sentence
**Happens:** sending a message from the ask bar in landscape · **Effect:** the confirmation cannot be read in full; cosmetic
**Why not fixed now:** polish found in browser testing; the message is still sent
**Fix prompt:**
> Let the confirmation use a line of its own or shorten it in the ask bar (`src/ui/whiteboard/chrome/chrome.ts`, `src/ui/styles/whiteboard.css`) so the field keeps a readable width and "Started a new chat with your message." is not cut (screenshot `bt6b3-landscape/land-667-dark-wb-landscape-04-sent.png`). Check in `whiteboard-landscape.mjs` at 667 x 375 and 844 x 390 that the field does not wrap its placeholder and the confirmation is not cut.

### KI-324: The More tools menu has no scroll cue when a row lines up with the edge
🟣 Minor · found 2026-12-21 · `src/ui/components/kit.ts` (`openMenu`), `src/ui/styles.css` (`.oc-sdk-popup`) · owner: ui-ux-developer
**What:** when the More tools menu has more rows than fit and a row boundary lines up with its bottom edge (at 844 px with a selection), the last rows are hidden with nothing to hint they are there.
**Who:** someone on a phone or in landscape opening More tools · **Seen:** visible: the menu looks complete while rows are below
**Happens:** More tools with a selection at 844 px · **Effect:** a tool can be missed
**Why not fixed now:** the rows scroll and are reachable; discoverability only (same area as KI-318)
**Fix prompt:**
> Add a fade at the menu’s foot while it has more to scroll, or keep a half row visible at the edge, in `openMenu` (`src/ui/components/kit.ts`) and `.oc-sdk-popup[data-scrolls]` in `src/ui/styles.css` (screenshot `bt6b3-p-build/p844-dark-build-04-more.png`). Check in `whiteboard-landscape.mjs` that the More tools menu at 844 x 390 shows a scroll cue when more rows are below.

### KI-325: More tools with a selection opens with Duplicate and Delete on top
🟣 Minor · found 2026-12-21 · `src/ui/whiteboard/chrome/toolbar.ts`, `src/ui/whiteboard/chrome/toolbar-model.ts` · owner: ui-ux-developer
**What:** with an item selected the More tools menu lists Duplicate and Delete first, so on a short screen the real tools are pushed down and out of view.
**Who:** someone using More tools while something is selected on a short phone screen · **Seen:** visible: the tools they opened the menu for are below the fold
**Happens:** opening More tools with a selected item on a short screen · **Effect:** extra scrolling to reach the tools
**Why not fixed now:** polish found in browser testing; every row is reachable
**Fix prompt:**
> Put Duplicate and Delete after the tool rows in the More tools menu (`toolbar.ts`, `toolbar-model.ts`) so the tools stay at the top on short screens, and update the toolbar model test and the menu order check in `whiteboard-landscape.mjs`.

### KI-326: Emoji picker cuts its third grid row mid-cell at 640 x 360 and 667
🟣 Minor · found 2026-12-21 · `src/ui/whiteboard/tools/emoji-picker.ts`, `src/ui/styles/whiteboard.css` · owner: ui-ux-developer
**What:** at 640 x 360 and 667 the emoji picker’s third grid row is cut mid-cell, and a clipped cell with a hover background shows as a pale pill at the edge.
**Who:** someone picking an emoji on a landscape phone · **Seen:** visible: a half cell and a pale pill at the bottom edge
**Happens:** opening the emoji picker at 640 x 360 or 667 · **Effect:** looks untidy; every emoji is still reachable by scrolling
**Why not fixed now:** polish found in browser testing
**Fix prompt:**
> Snap the emoji grid’s height to whole rows in `emoji-picker.ts` / `whiteboard.css` so a row is never cut mid-cell, and clear the hover background on clipped cells (screenshot `bt6b3-p-640/p640-light-emoji-01-search.png`). Check in `whiteboard-emoji.mjs` at 640 x 360 and 667 that the grid’s last visible row sits flush with the edge.

### KI-327: Landscape selection bar hides an item low on the board and the board does not scroll to keep it clear
🟣 Minor · found 2026-12-21 · `src/ui/whiteboard/chrome/format-row.ts`, `src/ui/whiteboard/editor/board-editor.ts`, `src/ui/styles/whiteboard.css` · owner: ui-ux-developer
**What:** in landscape the 54 px selection bar sits on the bottom of the board, so a selected item low on the board is hidden while its bar is open, and the board does not scroll to keep it clear.
**Who:** someone selecting an item near the bottom of a board in landscape · **Seen:** visible: the selected item is covered by the bar
**Happens:** selecting an item low on the board on a landscape phone · **Effect:** the item cannot be seen while it is selected
**Why not fixed now:** polish found in browser testing; deselecting shows it again
**Fix prompt:**
> When the selection bar opens in landscape, scroll or pan the board so the selected item stays clear above the bar in `board-editor.ts` / `format-row.ts` (screenshot `bt6b3-landscape/land-844-dark-wb-landscape-selected-01.png`). Add a check in `whiteboard-landscape.mjs`: select an item low on the board and assert its box sits above the bar’s top edge.

### KI-328: The whiteboard-media phone-390 02-uploading shot catches the tile mid fade-in
🟣 Minor · found 2026-12-21 · `test/ui/visual/scenarios/whiteboard-media.mjs` · owner: ui-ux-developer
**What:** the phone-390 `02-uploading` screenshot is taken during the 160 ms tile fade-in, so the tile still looks translucent in the shot.
**Who:** maintainers and reviewers reading the visual harness shots · **Seen:** visible in the screenshot only
**Happens:** running `whiteboard-media` · always · **Effect:** the shot misrepresents the tile’s settled look; no user-facing bug
**Why not fixed now:** test-only polish found in browser testing
**Fix prompt:**
> In `test/ui/visual/scenarios/whiteboard-media.mjs`, wait about 200 ms after the tile appears (before taking the phone-390 `02-uploading` shot) so the 160 ms fade-in has finished. Re-run `npm run build` and `node test/ui/visual/shoot.mjs '^whiteboard-media$' --out <scratch>`.

### KI-329: No board has a Present button in landscape or on the phone yet
🟣 Minor · found 2026-12-21 · `src/ui/whiteboard/chrome/toolbar.ts`, `src/ui/whiteboard/chrome/page-strip.ts` · owner: ui-ux-developer
**What:** no board has a Present button in landscape or anywhere on the phone yet. Present on a board is planned as W6 (`documentation/specs/phase-4-whiteboard-technical.md`) and `documentation/features/whiteboard.md` lists it with Templates and Board ZIP import as not built yet, so Present from the strip could not be tested.
**Who:** someone wanting to present a board on a phone or in landscape · **Seen:** visible: no Present control on a board
**Happens:** opening a board on a phone or in landscape · **Effect:** Present cannot be started from a board yet
**Why not fixed now:** Present on a board is not built yet (W6)
**Fix prompt:**
> When W6 builds Present on a board (`src/shared/board/present.ts`, `src/ui/whiteboard/present.ts`), add the Present control to the board’s strip and More tools at every width including the phone and landscape, and add the check to `whiteboard-landscape.mjs` and the phone scenario.

### KI-401: The visual harness draws no embedded parts
🟣 Minor · found 2026-12-21 · `src/guest/fake-services.ts`, `src/guest/fakes/data.ts` · owner: backend-developer
**What:** the harness's fake renders return the design's HTML without the bundler, so an `<img data-dc-part>` shows its alt text there, not the picture the real service draws.
**Who:** whoever checks a design with embeds in the visual harness · **Seen:** alt text where the part should be
**Happens:** only in the harness · **Effect:** embeds can't be checked visually without a folder install
**Why not fixed now:** WP-D7 is the service side; the harness has no scenario with embeds yet
**Fix prompt:**
> In `src/guest/fake-services.ts`, where a fake render returns a document, replace each `<img data-dc-part="slug#part">` whose ref matches `DATA_PART_REF_PATTERN` and whose slug is a fake data page with `<picture data-dc-part="…"><source media="(prefers-color-scheme: dark)" srcset="data:image/svg+xml;base64,…"><img src="data:image/svg+xml;base64,…" width height alt></picture>`, drawing with `drawPartPicture(part, result, size, { drawnOnly: true })` from `src/shared/data/part-picture-svg.ts` as `src/guest/fakes/data.ts` does for the picture route, and `drawPartMessage` for a missing part. Add a scenario under `test/ui/visual/scenarios/` with one embed and one missing part. Test in `test/guest/fake-data.test.ts`. Gates: `npm run check`, then the harness with `--out` a scratch folder.

### KI-403: `dc check` and `dc look` draw embedded parts as empty images
🟣 Minor · found 2026-12-21 · `src/cli/dc.ts`, `src/service/bundle.ts` (`registerPartPictures`) · owner: backend-developer
**What:** the agent's `dc check` and `dc look` bundle in their own process, where no part picture provider is registered (only `registerDataRoutes` in the service registers one), so an `<img data-dc-part>` stays as written and shows as an empty image with its alt text in the agent's pictures.
**Who:** the chat agent checking a design that embeds a data part · **Seen:** an empty box where the part should be in `dc look` pictures
**Happens:** every embed, in the CLI only (the panel's Checks and the service's `design_check` draw them) · **Effect:** the agent may "fix" a design that is fine
**Why not fixed now:** found by QA of WP-D7; the CLI is a separate entry and needs its own root and data reader
**Fix prompt:**
> In `src/cli/dc.ts`, before a check or look runs, register a provider for the target's designs root, built as `registerDataRoutes` in `src/service/routes/data.ts` builds its own: `registerPartPictures(createPartPictures({ root, locate, read, input, engine }))` with `locate` the same data page guard (slug pattern, `resolveInside`, the folder's type), and call the returned function when the command ends. Test in `test/cli/`: `dc look` on a design with one embed pictures the part (its SVG text in the bundled HTML), and a missing part draws the quiet picture. Gates: `npm run check`, `npm run guest-check`.

### KI-404: Hand-off planning and the static check draw every embed just to list a screen's files
🟣 Minor · found 2026-12-21 · `src/service/handoff/plan.ts` (`inputsOf`), `src/service/check/static.ts` · owner: backend-developer
**What:** both call `bundleDocument` only for its `inputs`, but the bundler also reads each embedded data page and draws its parts, so a slow data page can add up to the 15 second picture budget per screen. Not measured.
**Who:** someone handing off or checking a design that embeds a large or slow data page · **Seen:** a slower hand-off plan or check
**Happens:** only with embeds of a slow page · **Effect:** a wait; the result is right
**Why not fixed now:** found by QA of WP-D7, unverified; the callers are other lanes' files
**Fix prompt:**
> Add `parts?: boolean` to `BundleOptions` in `src/service/bundle.ts` (default true); when false, `embedPart` leaves the tag as authored and reads nothing. Pass `parts: false` from `inputsOf` in `src/service/handoff/plan.ts` and from the inputs-only bundle in `src/service/check/static.ts`. Test in `test/service/render/bundle-parts.test.ts`: with `parts: false` the provider is never asked and the HTML is byte for byte. Gates: `npm run check`, `npm run guest-check`.

### KI-410: A data page takes a design system's chart colours only from a copy, and only some colour formats
🟣 Minor · found 2026-12-21 · `src/shared/color.ts` (`parseCssColor`), `src/shared/data/scene/palette.ts` (`readColour`, `systemTokensOfCss`) · owner: backend-developer
**What:** the window now takes the chart colours from the page's copy of a design system's tokens (`GET /data/:slug` `systemTokensCss`), but the copy exists only when the agent has put the system's tokens file in the page folder as `system/tokens.css` (nothing links a data page to a design system yet, KI-423). Even then `parseCssColor` reads only hex, `rgb()` and `color(srgb)`, so a token value written as `oklch()`, `hsl()`, `var()` or `color-mix()` is silently skipped, although `rules/system-reference/foundations.md:8-9` allows all four.
**Who:** someone whose data page should use a design system's colours · **Seen:** charts in the host theme's colours, or a system with some of its colours missing
**Happens:** a data page with no copy, or a copy whose colours use those functions · **Effect:** the palette falls back to the host theme (or a shorter system set); nothing says which values were skipped
**Why not fixed now:** `parseCssColor` is shared code that the contrast figures use too, outside the UI lane
**Fix prompt:**
> In `src/shared/color.ts` teach `parseCssColor` (or a palette-only reader in `src/shared/data/scene/palette.ts`) `hsl()`, `oklch()` and `oklab()`, and resolve `var()` and `color-mix()` against the other tokens of the same file before the palette reads them (`systemTokensOfCss`; mind the 64-character limit in `readColour`). `rules/system-reference/foundations.md:8-9` allows `oklch()`, `hsl()`, `var()` and `color-mix()` in token values, and today they are silently skipped. Tests in `test/shared/data/scene/palette.test.ts` and `test/shared/color.test.ts`: each form gives the right colour, a cycle of `var()` gives none without hanging. Gates: `npm run check`, `npm run guest-check`.

### KI-411: A data page's `appearance` and a Light, Dark or Follow control are not built
🟣 Minor · found 2026-12-21 · `src/ui/data/data-view.ts`, `src/shared/data/types.ts` (`DataJson.appearance`) · owner: ui-ux-developer
**What:** `data.json` may say `appearance: "light" | "dark" | "follow"`, and the spec has a control for the user's own choice. The window follows the host theme only, so a page that asks for dark still shows light in a light theme, and there is no control, so no hand edit (`set-appearance`) either.
**Who:** someone whose agent wrote `appearance` · **Seen:** the page in the host theme
**Happens:** only when `appearance` is `light` or `dark` · **Effect:** none beyond the colours; nothing is lost
**Why not fixed now:** it needs a theme island (the view's colours set from one place for the whole window) and a hand-edit route, which are Phase 5 with the other hand edits
**Fix prompt:**
> Give `.dc-data-view` a `data-scheme` that is the page's `appearance` (or the host's scheme for `follow`), set the `--oc-*` tokens it reads from the matching scheme's host tokens, and add a Light, Dark, Follow control in the ⋯ menu that writes the choice with `set-appearance`. Tests: the visual scenario in both host themes with `appearance: "dark"`; `chartPalette` called with the forced scheme. Gates: `npm run check`.

### KI-405: No test checks that the bundle uses the `partsTimeMs` value it is passed
🟣 Minor · found 2026-12-21 · `src/service/bundle.ts:828`, `test/service/render/bundle-parts.test.ts:143` · owner: backend-developer
**What:** `bundleDocument` takes an optional `partsTimeMs` cap and the time-cap test passes 1500 ms, but the test only checks which pictures are quiet, never how long the bundle took. A change that ignores the passed value and always applies the 15 second default leaves the test green, after about 15 seconds.
**Who:** whoever runs the bundle time-cap test · **Seen:** silent, the test still passes but takes about 15 seconds
**Happens:** any change that stops reading the passed cap · edge case of the test · **Effect:** the time-cap test guards nothing and slows down by ten times
**Why not fixed now:** found by the WP-D7 QA round 2; a missing assertion, not a product bug
**Fix prompt:**
> In `test/service/render/bundle-parts.test.ts`, in the time-cap test that calls `bundle(tmp.root, 1500)`, record the time before the call and assert the elapsed time is under about 10 seconds. Mutation: replace `options.partsTimeMs ?? PART_PICTURES_TIME_MS` in `src/service/bundle.ts` with `PART_PICTURES_TIME_MS`, and the test must go red in about 15 seconds. Gates: `npm run typecheck`, `node --test --test-concurrency=1 test/service/render/bundle-parts.test.ts`.

### KI-406: An embedded picture can't be reached by keyboard
🟣 Minor · found 2026-12-21 · `src/service/bundle.ts:209` · owner: ui-ux-developer
**What:** `pictureMarkup` draws an `<img>` inside a `<picture>`, and nothing opens the part on keyboard focus or Enter: an `<img>` takes no focus. A mouse click or a tap opens its data page from Play and Present, but Tab skips the picture.
**Who:** keyboard and screen-reader users of a design with an embedded part · **Seen:** the part opens only with a pointer; Tab skips it
**Happens:** every embed, in Play and Present · **Effect:** a keyboard user can't open a part's data page from the design (they can still open the data page from the library)
**Why not fixed now:** the WP-D7 spec asks only for a click on the part; found by QA round 2
**Fix prompt:**
> In `src/service/bundle.ts` `pictureMarkup`, wrap the `<picture>` in a focusable element with the accessible name `Open <part title>` only where it is not already inside a link, and have the bridge open the part's data page on Enter and Space as it does on click. Tests in `test/service/render/bundle-parts.test.ts` and the bridge tests: a part alone is focusable with that name and Enter opens its data page; a part inside a link keeps the link. Gates: `npm run check`, `npm run guest-check`.

### KI-420: The single-file snapshot of a data page is a picture, not a page you can filter
🟣 Minor · found 2026-12-21 · `src/service/data/export-kinds.ts` (`runSnapshot`), `src/ui/data/snapshot/main.ts` · owner: backend-developer, ui-ux-developer
**What:** AD-D19 allows a snapshot that carries its rows and a small script so its filters still work. WP-D8 built the static variant: the dashboard and every story step drawn once as script-free HTML, with no rows in the file. `src/ui/data/snapshot/main.ts` is still a placeholder.
**Who:** someone who sends the snapshot to a colleague who wants to change a filter · **Seen:** the numbers as the page showed them, nothing to click
**Happens:** every snapshot · **Effect:** the reader sees the page's default view and story only
**Why not fixed now:** filters ship with Phase 5, so there is nothing yet for an interactive snapshot to change; the build plan's acceptance asks for no script
**Fix prompt:**
> When Phase 5 ships filters: build `src/ui/data/snapshot/main.ts` as an IIFE (esbuild entry in `scripts/build.mjs`, main agent) that reads one `<script type="application/json" id="dc-snapshot">` block and redraws with `planDataView` and the shared query layer. In `src/service/data/export-kinds.ts`, write the rows as JSON with `<`, `>`, `&`, U+2028 and U+2029 escaped as `\u` sequences, inline the bundle, and set a CSP of `default-src 'none'; script-src 'sha256-<hash of the bundle>'; style-src 'unsafe-inline'`. Keep the 30 MB cap (`DATA_SNAPSHOT_BYTES_MAX`) by leaving rows out with a sentence. Tests in `test/service/export/data-export.test.ts`: a cell of `</script><script>alert(1)</script>` stays inside the JSON block; no `src`, `href` or `url(` anywhere. Mutation: drop the `<` escape and the test goes red. Gates: `npm run check`, `npm run guest-check`.

### KI-421: A differently cased .Chamber or .Versions folder counts as a design's own files
🟣 Minor · found 2026-12-21 · `src/shared/design-files.ts` (`designFileClass`, `SERVICE_TOP`) · owner: backend-developer
**What:** `designFileClass` compares the first folder with `.versions` and `.chamber` exactly, before it folds case. On Windows and macOS a folder the agent made as `.Chamber` is the same folder the service writes `live.json` into, and the walk then sees it as the design's content (versions, the design ZIP). The data ZIP folds the path itself (`isPageContent` in `src/service/data/export-zip.ts`), so it is safe.
**Who:** someone on Windows or macOS whose agent made such a folder first · **Seen:** service files in a version or a ZIP
**Happens:** only with that folder name, made before the service made its own · very rare · **Effect:** the service's state is copied into a version or a ZIP
**Why not fixed now:** found by WP-D8 self-QA; `src/shared/design-files.ts` is shared by versions, thumbnails and checks, so the change needs its own review
**Fix prompt:**
> In `src/shared/design-files.ts` `designFileClass`, compare `foldsCase ? first.toLowerCase() : first` with `SERVICE_TOP`. Tests in `test/shared/design-files.test.ts`: `.Chamber/data/live.json` and `.VERSIONS/x` are `service` with `foldsCase` true and `design` with it false. Mutation: compare `first` and the first goes red. Then drop the fold in `isPageContent` in `src/service/data/export-zip.ts`. Gates: `npm run check`.

### KI-422: A snapshot writes the time two ways
🟣 Minor · found 2026-12-21 · `src/service/data/export-view.ts` (`snapshotLine`), `src/shared/data/view-plan.ts` (`asOfText`) · owner: backend-developer
**What:** the snapshot's line writes the time as `December 21, 2026 at 8:36 PM`, while the card's "As of" line writes the same instant as `Dec 21, 2026, 20:36`: one uses the long date with short time, the other a short date with a 24-hour clock.
**Who:** someone reading a snapshot beside the page it came from · **Seen:** two different times for one page
**Happens:** every snapshot with a timestamp · **Effect:** only a difference in wording; the instant is the same
**Why not fixed now:** found by WP-D8 self-QA; it is cosmetic and the two formatters are in different lanes
**Fix prompt:**
> Use one formatter for both lines: build one `Intl.DateTimeFormat` (locale, timeZone, the same date and time styles) and have `snapshotLine` and `asOfText` both format through it, so the snapshot line and the "As of" line read the same. Tests: one instant, one locale and zone, both lines carry the same time text. Gates: `npm run check`.

### KI-423: A data page cannot be linked to a design system
🟣 Minor · found 2026-12-21 · `src/service/systems/link.ts` (`store.get(slug)`), `src/service/data/system-copy.ts` (`readSystemTokensCss`) · owner: backend-developer, ui-ux-developer
**What:** nothing writes `<page>/system/`: copy-on-link for data pages is not built, and `src/service/systems/link.ts` only finds designs through `store.get(slug)`. So `GET /data/:slug` answers no `systemTokensCss` and the charts use the host theme's colours, unless the agent writes `system/tokens.css` into the page folder by hand.
**Who:** someone whose data page should use a design system's chart colours · **Seen:** charts in the host theme's colours, not the system's
**Happens:** every data page without a hand-written copy · **Effect:** the palette follows light and dark in the host theme, not the system's brand
**Why not fixed now:** WP-D8 built the reading of the copy; linking a data page needs its own route and menu entry
**Fix prompt:**
> Let `src/service/systems/link.ts` find a data page as well as a design (the artifact store knows both), with a route for it and a design system entry in the data page's menu (`src/ui/data/`) that links one; keep the containment, version-first swap and refusal rules. Add a rule for the agent in the data instructions (`src/shared/agent/data-prompts.ts`, `rules/reference/data.md`) to link the system rather than copying tokens by hand. Tests: linking writes `<page>/system/tokens.css` and `COPY.json`, `GET /data/:slug` then answers `systemTokensCss`, a non-plain `system` path is refused, undo restores. Gates: `npm run check`, `npm run guest-check`.

### KI-424: `GET /data/:slug` reads `system/tokens.css` on every call
🟣 Minor · found 2026-12-21 · `src/service/data/page.ts` (`pageResponse`), `src/service/data/system-copy.ts` (`readSystemTokensCss`) · owner: backend-developer
**What:** every `GET /data/:slug` answer, and every route that changes the page and builds the same answer, reads and decodes `system/tokens.css` from disk with no cache. The read is bounded at 256 KB, but the text can reach about 1.5 MB in the JSON answer after escaping.
**Who:** someone opening or changing a data page that holds a large system copy · **Seen:** silent, a slower answer
**Happens:** every read of such a page · **Effect:** extra disk reads on each call; the answer is right
**Why not fixed now:** found by WP-D8 self-QA; the read is bounded and whole, so a cache is an optimisation
**Fix prompt:**
> In `src/service/data/system-copy.ts`, cache the text by the file's resolved path, mtime and size (stat before reading), so a changed file is read again and a missing, linked or non-plain file gives null without a read; cap the cache at a few entries. Test in `test/service/data/`: a second call on an unchanged file does not read again, and a changed file answers its new text. Gates: `npm run check`.

### KI-425: The CSV formula guard does not cover a space, a non-breaking space or a BOM before `=`
🟣 Minor · found 2026-12-21 · `src/shared/data/csv-write.ts` (`FORMULA_START`, `guardText`) · owner: backend-developer
**What:** the formula guard covers text cells that start with `=`, `+`, `-`, `@`, a tab, a carriage return or their full-width forms. A cell that starts with a space, a non-breaking space or a byte order mark and then `=` is not guarded. That matches the specification's set (the OWASP list), but it has not been checked how Google Sheets and LibreOffice read such a cell.
**Who:** someone exporting a CSV whose cells hold padded formulas · **Seen:** silent; not yet tried in the two spreadsheets
**Happens:** only with that padding before a formula character · uncommon · **Effect:** none seen; a spreadsheet may still run the cell as a formula
**Why not fixed now:** the guard matches the spec; whether to widen it depends on how both spreadsheets read those cells
**Fix prompt:**
> Open a CSV with cells ` =1+1`, a non-breaking space then `=1+1`, and a byte order mark then `=1+1` in Google Sheets and LibreOffice Calc and note whether either runs the formula. If either does, extend `FORMULA_START` in `src/shared/data/csv-write.ts` (or strip leading spaces, non-breaking spaces and BOM before the test) and add cases to `test/shared/data/csv-write.test.ts`; if neither does, record that in `documentation/features/picture-export.md`. Gates: `npm run typecheck`, `node --test --test-concurrency=1 test/shared/data/csv-write.test.ts`

### KI-412: Present on a data page has no swipe on a touch screen
🟣 Minor · found 2026-12-21 · `src/ui/data/data-present.ts`, `src/ui/present/present-stage.ts:44` (`swipeOf`) · owner: ui-ux-developer
**What:** Present on a data page moves between slides with the arrows, the keys and the on-screen buttons, but a swipe left or right does nothing. Present on a design has a swipe.
**Who:** someone presenting a data page on a phone or a tablet · **Seen:** a swipe on the slide does nothing; the buttons work
**Happens:** every touch-screen Present of a data page · **Effect:** one more tap per slide; nothing is lost
**Why not fixed now:** found by the WP-D6 QA; the buttons are a full alternative
**Fix prompt:**
> In `src/ui/data/data-present.ts`, listen for pointer events on the stage and reuse `swipeOf` and its thresholds from `src/ui/present/present-stage.ts:44` to go to the next or previous slide, ignoring a swipe that starts on a control or inside a scrolling part. Respect `prefers-reduced-motion` as the buttons do. Tests: a unit test of the swipe decision with the shared thresholds, and a touch pass in the `present-data` visual scenario (phone, swipe left and right). Gates: `npm run typecheck`, `npm run build`, `npm test`, `npm run guest-check`.

### KI-413: A story step with a number in it and several paragraphs becomes one paragraph once the numbers arrive
🟣 Minor · found 2026-12-21 · `src/shared/data/query/page.ts:976`, `src/ui/data/story-view.ts:86` · owner: backend-developer
**What:** the story view splits a step's words into paragraphs on line breaks. A step with a `{{value}}` in it is sent through the engine, which joins its line breaks with spaces (`page.ts:976`), so the paragraphs run together as soon as the numbers arrive. A step with no value keeps its paragraphs.
**Who:** someone reading a story whose steps have several paragraphs and a number · **Seen:** a step shows paragraphs first, then one block of text
**Happens:** every such step, once the numbers are in · **Effect:** harder to read; the words are right
**Why not fixed now:** found by the WP-D6 QA; the join is in the engine's lane
**Fix prompt:**
> In `src/shared/data/query/page.ts` (the step line near line 976), keep the author's line breaks as `\n` in the step line instead of joining them with spaces, so `splitStepText` in `src/ui/data/story-view.ts:86` still splits on them. Check that the read aloud script and the snapshot, which also use the step line, still read well (a break reads as a pause, not a word). Tests in `test/shared/data/query/`: a step `A {{x}}.\n\nB` keeps two paragraphs after values are filled in. Gates: `npm run check`, `npm run guest-check`.

### KI-414: In a landscape phone the story area is short and the reader bar covers the headline number
🟣 Minor · found 2026-12-21 · `src/ui/styles/data-story.css`, `src/ui/data/story-view.ts` · owner: ui-ux-developer
**What:** at 844 x 390 the story area is 232 px tall (the bar, the Dashboard | Story switch and the step buttons take the rest), and while Read aloud is on its bar sits over the bottom of the area, on top of the headline number. Screenshot: `/tmp/opencode/shots/qad6-probe/` (QA round 1).
**Who:** someone reading a story aloud on a phone held sideways · **Seen:** the bar over the headline number
**Happens:** a reading in landscape on a phone · **Effect:** the number is hidden until the reading is stopped or the story scrolled
**Why not fixed now:** found by the WP-D6 QA; it needs a layout choice (a smaller bar, or the bar in the step buttons' row)
**Fix prompt:**
> In landscape on a phone (`max-height` about 430 px), put the reader bar in the same row as the step buttons, or pad the bottom of the story scroll area by the bar's height while a reading is on, so nothing is covered. Keep the 44 px targets. Check 844 x 390 and 390 x 844, dark and light, in the `data-story` scenario (add a landscape step with a reading on). Gates: `npm run typecheck`, `npm run build`, `npm test`.

### KI-415: A failed story script can delete a newer cached one
🟣 Minor · found 2026-12-21 · `src/ui/data/data-view.ts` (`scriptFor`, `run.catch(() => scripts.delete(key))`) · owner: ui-ux-developer
**What:** `scriptFor` keeps each read aloud and story script by key and, when a fetch fails, deletes the key. If the numbers changed while that fetch was on its way, the key may already hold the newer fetch's entry, and the failed one deletes it.
**Who:** someone reading aloud or opening a story step as the numbers change · **Seen:** silent; one extra fetch
**Happens:** only when a fetch fails after the numbers changed · rare · **Effect:** one more request to the service; the script is right
**Why not fixed now:** found by the WP-D6 QA; it costs one fetch
**Fix prompt:**
> In `scriptFor` in `src/ui/data/data-view.ts`, delete the key only when the cache still holds this fetch (`scripts.get(key) === run`). Test: with a fake service that fails the first fetch late and answers the second, the second entry stays cached. Gates: `npm run typecheck`, `npm run build`, `npm test`.

### KI-430: A DataCard's Open opens the data page, not the part
🟣 Minor · found 2026-12-21 · `src/ui/blocks/data-card.ts` (`open`), `src/shared/api.ts` (`DesignOpenRequest`, `OpenRequestBody`) · owner: backend-developer, then ui-ux-developer
**What:** BD-4 says Open "opens the data page at that part". The open request carries only a slug and an intent, so the rail opens the data page and nothing scrolls to or lights the part. The `open-part` click in an embed has the same limit.
**Who:** someone pressing Open on a card of one part of a long data page · **Seen:** the page opens at the top
**Happens:** every Open · **Effect:** the user has to find the part (its title is on the card)
**Why not fixed now:** it needs a new field on a shared type and the open-request route (the WP0 interface files), and a part focus in the data view (`src/ui/data/`); neither is in this block's lane
**Fix prompt:**
> Add an optional `part` (checked with `DATA_ID_PATTERN`, only honoured for a data page) to `OpenRequestBody` and `DesignOpenRequest`, validate it in `parseOpenRequestBody` (`src/service/routes/chat.ts`), hand it to the rail's open path and have the data view scroll to that part card and give it the brief highlight the pin jump uses. Pass `part` from `src/ui/blocks/data-card.ts` and from `src/guest/open-part.ts`. Tests: the route keeps `part` for a data page and drops or refuses it for a design; a scenario opens a card and checks the part is in view. Gates: `npm run check`, `npm run guest-check`.

### KI-431: A DataCard reads twice per refresh because the picture answer has no `stale`
🟣 Minor · found 2026-12-21 · `src/ui/blocks/data-card-data.ts` (`readPart`), `src/shared/api.ts` (`DataPictureResponse`) · owner: backend-developer
**What:** `DataPictureResponse` carries the svg, the title, the age and the state, but not whether the numbers are stale or the failure's sentence. The card asks `POST /data/:slug/query` for the one part, in parallel with the picture, only to read `stale` and `message`. The engine memoises the result, so the second read is cheap, but it is a second request per change. The query route also returns the page's formulas, filter options and read-aloud lines, which the card never shows; this is not a leak, because the block frame is our own trusted code and the host proxies the answer anyway.
**Who:** anyone with a DataCard on screen · **Seen:** silent (two requests, not one)
**Happens:** each read of a card · **Effect:** one extra loopback request; the card is right
**Why not fixed now:** the response type is a WP0 interface file and the route count and shape are pinned; the task forbade a change there
**Fix prompt:**
> Add `stale: boolean` and `message: string | null` to `DataPictureResponse` (`src/shared/api.ts`), fill them in `drawPartPicture` (`src/shared/data/part-picture-svg.ts`) from the part's result, keep embeds unchanged (they ignore them), update `src/guest/fakes/data.ts` and `test/ui/visual/fake-data.ts`, then drop the `POST /data/:slug/query` call and the `stale`/`message` plumbing from `readPart` (`src/ui/blocks/data-card-data.ts`) and its tests. Gates: `npm run check`, `npm run guest-check`, scenarios `data-card`, `data-view`.

### KI-432: The DataCard writes "As of" itself instead of sharing the data page's formatter
🟣 Minor · found 2026-12-21 · `src/ui/model/block-data-card-model.ts` (`asOfLine`), `src/shared/data/view-plan.ts` (`dateFormat`, `asOfText`) · owner: ui-ux-developer
**What:** the data page builds "As of 19 Dec 2026, 09:40" with two private functions in `view-plan.ts`. The card repeats the same Intl options so it reads the same, but a change to the page's wording would not reach it.
**Who:** anyone changing the data page's date wording · **Seen:** silent until the two differ
**Happens:** only after such a change · **Effect:** a card and its page would word the age differently
**Why not fixed now:** `src/shared/**` is outside the block's lane, and the data view is being changed in parallel
**Fix prompt:**
> Export `asOfText` and `dateFormat` (or one `asOfLine(iso, locale, timeZone)`) from `src/shared/data/view-plan.ts`, use it in `asOfLine` in `src/ui/model/block-data-card-model.ts` and keep its tests in `test/ui/data-card-model.test.ts`. Gates: `npm run typecheck`, `node --test --test-concurrency=1 test/ui/data-card-model.test.ts test/shared/data/view-plan.test.ts`.

### KI-433: Each DataCard on screen runs its own change feed
🟣 Minor · found 2026-12-21 · `src/ui/blocks/data-card.ts` (`createChangeFeed`) · owner: ui-ux-developer
**What:** every chat block is its own frame, so each DataCard starts its own long-poll on `GET /changes` (15 second waits, paused while the frame is hidden, stopped when the card goes). A chat with many data cards holds that many open polls on the local service.
**Who:** a long chat with many DataCards · **Seen:** silent; more open loopback requests
**Happens:** one per card shown · **Effect:** a little service load; the cards stay correct
**Why not fixed now:** frames cannot share a feed, and the host mounts a block only once it is finished and on screen, which keeps the number small
**Fix prompt:**
> Measure the service with 10 DataCards on screen. If it matters, have the card read once after the first answer and follow changes only while the frame is visible (it already pauses while hidden), or have the host's `ready` carry a change signal. Tests: a scenario with several cards counts `GET /changes` hits. Gates: `npm run check`.

### KI-434: The first change feed answer is taken as "synced", so a change in the first few milliseconds can be missed
🟣 Minor · found 2026-12-21 · `src/ui/blocks/data-card.ts` (`synced`) · owner: ui-ux-developer
**What:** the feed's first answer always says "reset" and only tells where the feed is. The card ignores it, because it has just read. A change that lands between that read and the first answer is not seen until the next change. A card that mounted while the service was still starting is not affected: it asks again when the feed's first answer comes, and once more if the first read failed after the feed had answered (scenario `data-card-recover`).
**Who:** a card that mounts at the moment the agent writes the page · **Seen:** a picture one change behind
**Happens:** a window of a few milliseconds at mount · **Effect:** the card shows the numbers from just before the write until the next change or a reload
**Why not fixed now:** closing it means a second read at mount on every card, which costs more than the window is worth
**Fix prompt:**
> After the first feed answer, compare the page's `definitionSha` or the picture's `asOf` with the first read and read again only when they differ, or start the feed before the first read. Tests: a harness hook that writes the page between the read and the first feed answer, and a check that the card catches up. Gates: `npm run check`.

### KI-435: Esc stops a reading instead of closing the first sheet opened in a session
🟣 Minor · found 2026-12-21 · `src/ui/data/read-aloud.ts` (`onKey`, added to the document when a reading starts), `src/ui/components/kit.ts` (`installModalKeys`, added when the first sheet opens) · owner: ui-ux-developer
**What:** both listen for Esc on the document, and the one added first runs first. If a reading starts before any sheet has been opened in the session, Read aloud hears Esc first, stops the reading and marks the key handled, so the sheet stays open.
**Who:** someone who starts Read aloud and then opens Sources for the first time · **Seen:** the first Esc stops the reading, a second one closes the sheet
**Happens:** only for the first sheet of a session · **Effect:** one extra key press and the reading has to be started again
**Why not fixed now:** found by the data ways out QA; nothing is lost
**Fix prompt:**
> Make the order independent of who listened first: in `src/ui/data/read-aloud.ts`, ignore Esc while a modal sheet or dialog is open (or listen on `window`, which runs after every document listener). Test in the `data-story` or `present-data` visual scenario: reload, start Read aloud, open Sources, press Esc once; the sheet closes and the reading goes on. Gates: `npm run typecheck`, `npm run build`, `npm test`.

### KI-436: Focus falls to the page body when a reading is stopped on a page that just broke
🟣 Minor · found 2026-12-21 · `src/ui/data/read-aloud.ts` (`paint`, `returnFocus`), `src/ui/data/data-view.ts` (`returnFocus`, `paintActions`) · owner: ui-ux-developer
**What:** stopping a reading gives focus back to Read aloud. When `data.json` broke while the page was being read, that button is already off, so it can't take focus and focus lands on the page body. The rail is not affected (focus goes to ⋯).
**Who:** a keyboard user on the full-screen page whose page breaks while it is read · **Seen:** the focus ring disappears after Stop or Esc
**Happens:** only when a reading is stopped on a broken page · rare · **Effect:** the next Tab starts from the top of the window
**Why not fixed now:** found by the data ways out QA; it needs a broken file and a reading at the same moment
**Fix prompt:**
> In `src/ui/data/data-view.ts`, have `returnFocus` give the Read aloud button only when it is shown and enabled, else the Export button, else the bar's first button. Test in a data visual scenario: start reading from the keyboard, `breakJson` the page, press Esc; `document.activeElement` is a button in the bar. Gates: `npm run typecheck`, `npm run build`, `npm test`.

### KI-437: In a short window the menu row the arrow keys are on can sit under the foot note
🟣 Minor · found 2026-12-21 · `src/ui/styles/data-export.css` (the sticky `.dc-menu-note[data-kind='foot']`), `src/ui/components/kit.ts` (`setActive`, `scrollIntoView`) · owner: ui-ux-developer
**What:** the foot note "This file contains your data." stays stuck to the bottom of a scrolling menu. Moving down with the arrow keys scrolls the current row only to the menu's bottom edge, which is behind the note.
**Who:** a keyboard user with a window shorter than the Export menu · **Seen:** the highlighted row is hidden or half hidden behind the sentence
**Happens:** windows of about 420 px tall or less · **Effect:** they can't see what Enter will pick
**Why not fixed now:** found by the data ways out QA; it needs a very short window
**Fix prompt:**
> In `src/ui/styles/data-export.css`, give a popup that has a sticky foot note `scroll-padding-bottom` of the note's height (`.dc-popup:has(.dc-menu-note[data-kind='foot'])`), so `scrollIntoView` stops above it. Test in the `data-export` scenario at 1400 x 300: after each ArrowDown the active row's bottom is above the note's top. Gates: `npm run typecheck`, `npm run build`, `npm test`.

### KI-438: A running CSV or snapshot notice says "Exporting…" twice
🟣 Minor · found 2026-12-21 · `src/ui/model/export-sheet-model.ts` (`RUNNING_TITLE`), `src/ui/export/export-notices.ts` (the progress label falls back to the title) · owner: ui-ux-developer
**What:** these two kinds have no step name, so the progress bar's label falls back to the notice's title and "Exporting…" shows once as the title and again over the bar.
**Who:** someone watching a CSV or snapshot export · **Seen:** the same word twice
**Happens:** every such export long enough to show · **Effect:** looks like a mistake; the export is fine
**Why not fixed now:** found by the data ways out QA; wording only
**Fix prompt:**
> In `src/ui/model/export-sheet-model.ts`, give `data-csv` and `data-html` a step line of their own (the job's `progress.label`, cleaned with `plainLine`, as the handoff model does, so a CSV reads "Exporting 2,000 of 10,000 rows"), or title them "Exporting the CSV…" and "Making the snapshot…" with a different bar label. Test in `test/ui/` that the title and the step of a running `data-csv` job are not the same text. Gates: `npm run typecheck`, `npm run build`, `npm test`.

### KI-439: The Export menu offers the ZIP for a page whose data.json can't be opened, and the ZIP is then refused
🟣 Minor · found 2026-12-22 · `src/ui/model/data-export-model.ts` (`DATA_EXPORT_BROKEN_LINE`, `dataExportEntries`) · owner: ui-ux-developer
**What:** when `data.json` can't be opened at all (permissions, another program's lock), the menu says "only the ZIP can be saved" and leaves Export ZIP on. The service then refuses the ZIP, because it would be missing that file.
**Who:** someone exporting a page whose `data.json` is locked or has no read permission · **Seen:** the menu offers something that fails
**Happens:** rare; a half written or invalid `data.json` can still be zipped · **Effect:** one wasted click, then a sentence that names the file and says what to do. Nothing is saved
**Why not fixed now:** the refusal is clear, and a lock is often gone by the time the ZIP is asked for
**Fix prompt:**
> In `src/ui/model/data-export-model.ts`, change `DATA_EXPORT_BROKEN_LINE` so it doesn't promise the ZIP will work, for example "This page can’t be drawn right now, so only the ZIP can be tried." Keep the row on: a lock can go at any moment and the service checks again. Update the same sentence in `test/ui/visual/scenarios/data-export.mjs` and `documentation/features/data-pages.md` if it is quoted there. Gates: `npm run typecheck`, `npm run build`, `npm test`.

### KI-450: A slow but healthy load shows "This didn't load" after 12 s, then recovers (issue #54)
🔵 FYI, a documented change · found 2026-12-21 · `src/ui/wall/frame-slot.ts`, `src/ui/model/wall-model.ts` · owner: ui-ux-developer
**What:** the wall and page stall timer now counts from the design file request (12 s), not from the document. A design that is only slow, a large one on a slow desktop or a held service request, can show "This didn't load" with its stuck step before it finishes. If the document then says ready, the screen shows by itself (the wall and page recover; the Present stage does not and still counts from its document). Nothing is lost; the sentence just appears earlier than before.
**Who:** anyone with a slow service or a very large design · **Seen:** visible · **Happens:** a render that takes over 12 s · rare · **Effect:** a short error state that clears itself, or Try again
**Why not fixed now:** the earlier, request-based limit is what makes the owner's phone report say where it is stuck instead of a bare spinner; raising it would hide the case again
**Fix prompt:**
> If reports of the early error on healthy desktops come in, measure real render times, then raise `WALL_READY_TIMEOUT_MS` in `src/ui/model/wall-model.ts` or make it depend on the design's size (`meta.bytes`, known only after the meta call). Keep `test/ui/wall-stall.test.ts` and the `android-zoom` stall cases in step. Run `npm run typecheck`, `npm run build`, `npm test`, `npm run guest-check`.

### KI-451: On the phone wall the first screen can be paused while lower rows are live
🔵 FYI, the owner's call · found 2026-12-21 (QA round 2, four live frames on a phone) · `src/ui/model/wall-model.ts` (`liveBoards`) · owner: ui-ux-developer
**What:** the live budget goes to the boards nearest the centre of the view, so on the phone wall the first screen (Home) can be one of the paused tiles while lower rows are live. Not from the change to four live frames; it shows more with it.
**Who:** the OpenChamber user on a phone · **Seen:** visible · **Happens:** opening a canvas with more boards in view than the budget · common there · **Effect:** the first screen says Paused until it is panned to the centre
**Why not fixed now:** which boards should win (the first screens, or the nearest) is a product decision
**Fix prompt:**
> Ask the owner whether the first screens should win a tie or always be live. Then change the order in `liveBoards` (`src/ui/model/wall-model.ts`), test first in the wall model tests, and check `phone` and `android-zoom` in the harness. Run `npm run typecheck`, `npm run build`, `npm test`, `npm run guest-check`.

### KI-452: An imported diagram can draw a line across a section title
🟣 Minor · found 2026-12-22 · `src/shared/board/import/flow-layout.ts` (`clearLines`, `judge`) · owner: backend-developer
**What:** link routes are judged against shapes, labels and other links, but not against section titles, so a line can run through one. In a 47 link order flow it crosses "Payment" and "Retry loop", top down and left to right.
**Who:** someone who imports a flow with subgraphs · **Seen:** a line through one or two letters of the title, or along it
**Happens:** large flows whose links enter or pass a section near its top left corner · **Effect:** the title is harder to read; moving the link's end or the section clears it
**Why not fixed now:** found by QA round 2 of the import fix; the title can still be read and nothing is wrong or lost
**Fix prompt:**
> In `src/shared/board/import/flow-layout.ts`, pass the title boxes (the width of the title text, `SECTION_TITLE_BAND` high) to `clearLines` and add a soft cost in `judge` for a route that crosses one, below the cost of a shared line. Keep the routes tried within `REROUTES_MAX`. Test in `test/shared/board/import-lines.test.ts`: a flow with nested subgraphs has no route through a title, and the shared line tests stay green. Gates: `npm run check`, `npm run guest-check`.

### KI-453: Another line can be drawn over an imported link's label
🟣 Minor · found 2026-12-22 · `src/shared/board/import/flow-layout.ts` (`placeLabels`) · owner: backend-developer
**What:** when two links leave a decision by the same side, the label of one can sit on the part they share, and the link drawn later runs through the word. Example, top down: `t -->|yes| dep` and `t -->|no| fix` where `fix` is far below: the "no" line crosses "yes".
**Who:** someone who imports a flow with decisions · **Seen:** a thin line through a short label
**Happens:** some decisions with a long way out beside a short one · **Effect:** the word is harder to read, still legible; dragging the label clears it
**Why not fixed now:** found by QA round 2 of the import fix; cosmetic
**Fix prompt:**
> In `src/shared/board/import/flow-layout.ts`, when `placeLabels` finds no spot clear of other lines, prefer a spot past the point where the links part, or give one link another side. Test in `test/shared/board/import-lines.test.ts`: for the example above, no other link's route crosses the box of the "yes" label. Gates: `npm run check`, `npm run guest-check`.

### KI-470 — An empty "No project" scope on the rail has no chip, and Show reads All designs
🟣 Minor · found 2026-12-22 · `src/ui/rail/list-view.ts` `paintShow` · owner: ui-ux-developer
**What:** `scopeOptions` leaves "No project" out once nothing is unfiled, but the remembered scope stays. `paintShow` then finds no matching entry, so the Show select says "All designs", and there is no chip, no dot and no Reset. The select's wrong name is older; the missing chip and dot came with the tidied list head.
**Who:** end user · **Seen:** visible: an empty list whose text names No project, while the filters say All designs
**Happens:** Show is on No project and the last design without a project is filed under one or deleted · rare · **Effect:** the only way back is to open Filters and pick All designs, which already looks picked
**Why not fixed now:** rare, and the empty state does name the scope
**Fix prompt:**
> In `src/ui/rail/list-view.ts` `paintShow`, when the scope is not `all` and no entry matches it, use the scope's own label (`scopeLabel`, as `paintList` does) for `railScope` and for the select's name, and add that entry to the select's options. Test: in `test/ui/visual/scenarios/qa-p7tidy-probe.mjs`, `remembered` expects the "No project" chip. Run the four gates.

### KI-474 — Exports and thumbnails can catch a long entrance animation half done
🟣 Minor · found 2026-12-22 · `src/service/export/runners.ts`, `src/service/thumbnails.ts` · owner: backend-developer
**What:** a picture is taken a moment after the page loads (about 0.4 s for an export, 1.5 s of virtual time for a thumbnail). An entrance that runs longer is pictured on its way, so a headline can be faded or missing.
**Who:** end user exporting such a design · **Seen:** visible: a faded or missing element in the picture
**Happens:** the design has an entrance longer than that · uncommon, `rules/reference/motion.md` asks for entrances that finish by then · **Effect:** that picture is wrong; a shorter entrance fixes it
**Why not fixed now:** two ways were built, failed QA over four rounds and were taken out (2026-12-22)
**Fix prompt:**
> Read what was tried first. (1) Forcing the animations to their end with `finish()` before the picture: it plays exits too and fires end events, so toasts, scenes and rotators vanish, and pages that move on when an entrance ends leave. Cancelling endless loops blanks slideshows, and holding the page in place with a 204 breaks pages that redirect as they load. Don't touch the page's animations. (2) Rendering with `prefers-reduced-motion: reduce`: with the common `* { transition-duration: .01ms !important }` reset, full-length PNG exports tore between strips and thumbnails were cut at 82% of their height. To try it again: pass reduced motion to `renderMediaFeatures` for the export renders only, wait about 100 ms plus two frames before each export strip (`src/service/export/capture.ts`), and put no `--force-prefers-reduced-motion` flag on the thumbnail command, so thumbnails stay as they are. Checks, `design_look`, Present and web page captures keep the motion as designed. Tests, in a real browser: a 3 s fade switched off under reduced motion exports finished; a full-length export of a page with the reset above and a sticky header has no torn strip. Run the four gates.
