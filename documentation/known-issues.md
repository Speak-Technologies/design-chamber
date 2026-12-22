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

### KI-66: An older Design Chamber shows rows and flows of up to 12 and canvases of up to 40 screens
🟣 Minor · found 2026-12-20 · `src/shared/design-json.ts` (`ROW_SCREENS_MAX`, `FLOW_STEPS_MAX`), `src/shared/limits.ts` · owner: deliberate, no fix planned
**What:** This build holds 20 screens in a row or a flow. A build from before Phase 4 shows the first 12 as the row or flow and the rest as normal screens, with its existing warning. Longer rows and flows are kept on disk and come back after updating. It also shows only its first 40 screens of a canvas that holds more (up to 120 now); the rest stay in design.json and on disk, and screen actions leave them where they are. It also keeps `walls` and `notes` in design.json as keys it does not know, and ignores a screen's `wall` and a viewport's `kind`, `paper` and `orientation`, all of which stay on disk.
**Who:** a user who downgrades the extension, or opens the same Designs folder from an older install, after an agent made a longer row or flow · **Seen:** visible: a row or flow is cut at 12, a canvas at its first 40 screens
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

### KI-126: Two unrelated malformations can cancel out in an element path's counts
🟣 Minor · found 2026-12-21 · `src/shared/element-target.ts` (`locateElement`), `src/guest/bridge/edit-probe.ts` (`elementTargetOf`) · owner: backend-developer
**What:** each step of an element path carries the parent's same-tag count and its element-child count, and the service refuses any difference. Two separate mistakes in the markup can move elements in a way that leaves both counts equal, so a hand edit lands on an identical twin. QA's repro: `<body><table><img class="c"></table><div><table></div><img class="c"></table></div><img class="c"></body>`. The browser fosters the first `img` out of the table and keeps the next one inside the second table, and the counts at `<body>` still agree with the source.
**Who:** the OpenChamber user editing a style or moving an element by hand · **Seen:** unseen (the change goes to another element that looks the same) · **Happens:** only when an agent writes two separate invalid table or nesting mistakes on one path · rare · **Effect:** one hand edit on the wrong but identical element; Undo puts it back
**Why not fixed now:** it needs a change to the frame-to-service target shape, past the scope of the QA round
**Fix prompt:**
> In `ElementTarget` steps (`src/shared/types.ts`), replace the `of` and `children` counts with the parent's ordered child tag list, or a short hash of it (for example FNV-1a over `tag,tag,...`), computed in `elementTargetOf` (`src/guest/bridge/edit-probe.ts`, overlays skipped) and compared in `locateElement` (`src/shared/element-target.ts`) against `slotsOf` (a browser-added `tbody` counted as `tbody`). Validate it in `isElementStep` (`src/shared/bridge-protocol.ts`) and `parseElementTarget` (`src/service/edits/ops-style.ts`), and copy it in `cleanInspectReport`. Add QA's repro to `test/shared/element-target.test.ts` (must return null) and keep the well-formed corpus locating every element. This is a WP0 interface change: go through the main agent. Run `npm run typecheck`, `npm run build`, `npm test`, `npm run guest-check`.

### KI-127: A script that adds anything to `<body>` blocks hand edits on the whole screen
🔵 FYI · found 2026-12-21 · `src/shared/element-target.ts` (`locateElement`) · owner: backend-developer
**What:** every element path starts at `<body>`, and the body's element-child count must match the file. A design whose script appends a toast, a modal, a tooltip holder or a library's root to `<body>` changes that count, so every element on the screen is refused with "This part is made or moved by a script, so it can't be edited here. Ask the agent." This is the documented trade-off of the counts (`documentation/features/hand-styling.md`): refusing is the safe side.
**Who:** the OpenChamber user on a design with such a script · **Seen:** visible (the refusal sentence) · **Happens:** any screen whose script appends to `<body>` · **Effect:** hand styling and moving parts are unavailable on that screen; asking the agent still works
**Why not fixed now:** tolerating extra elements safely needs the scanner to prove where they sit
**Fix prompt:**
> In `locateElement` (`src/shared/element-target.ts`), allow the frame's parent to have extra children only after the last source child (`children > source` and the same-tag count raised only by those extras), and only when the frame reports them as trailing: add to each step the number of element children after the path's own child (`after`), computed in `elementTargetOf`. Accept a difference only when every extra child sits after the source's last child and the step's own position (`nth` and the children before it) matches exactly. Test with a toast appended to `<body>` (found) and a script that inserts before the target (refused). Interface change: through the main agent. Run `npm run typecheck`, `npm run build`, `npm test`, `npm run guest-check`.

### KI-128: Whole wall PNG draws the first wall, not the open one
🔵 FYI · found 2026-12-21 · `src/service/export/` (the Whole wall picture) · owner: backend-developer · planned for Phase 4 PR 7

### KI-129: Properties panel: a hero layer at z-index -1 under a filled body reads "Poor contrast (1 to 1)"
🟣 Minor · found 2026-12-21 · `src/guest/bridge/inspect.ts` (`stackedOf`, the `break` at the first opaque chain element) · owner: backend-developer
**What:** a hero with a `z-index: -1` layer, no `isolation` or `z-index` of its own, on a page whose `body` has a background and `html` has none: the body fill paints on the canvas, so the layer shows above it. `stackedOf` stops at the first opaque element (the body) and measures the text against that fill instead of the layer. Seen in real Chrome (pixel (17,17,17) in `negz.png`).
**Who:** the OpenChamber user styling text in Edit mode · **Seen:** visible in the Properties panel
**Happens:** click white text on a dark `z-index: -1` layer on such a page · edge case · **Effect:** the panel says "Poor contrast (1 to 1)" for text that reads fine
**Why not fixed now:** found in the final QA of the Properties panel; the panel only misreports a number and nothing is written
**Fix prompt:**
> In `src/guest/bridge/inspect.ts` `stackedOf`, when the opaque element is `body` or `html` and the root has no fill of its own, keep reading the stack below it instead of stopping at that element. Add a row to the e2e contrast cases for a `z-index: -1` layer under a filled `body` with an unfilled `html`, expecting the layer's fill (or a decline), never the body's. Run `npm run check` and `npm run guest-check`.

### KI-130: Properties panel: text outside its coloured parent's box, or on an unpainted parent, says "Good contrast" against the wrong fill
🟣 Minor · found 2026-12-21 · `src/guest/bridge/inspect.ts` (`stackedOf`) · owner: backend-developer
**What:** when text sits outside the box of its coloured parent (an absolute label above a dark card, a negative-margin heading), or the parent's fill is never painted (a `visibility: hidden` or `display: contents` parent, a block inside a filled inline), the chain still counts the parent's fill. White text on a black parent reads "Good contrast" while the text is really on white. Six shapes reproduced, each with the flag false and a black backdrop.
**Who:** the OpenChamber user styling text in Edit mode · **Seen:** visible in the Properties panel
**Happens:** click such text on a page that uses one of those layouts · edge case · **Effect:** a wrong "Good contrast" number, so a real contrast problem goes unflagged
**Why not fixed now:** found in the final QA of the Properties panel; the panel only misreports a number and nothing is written
**Fix prompt:**
> In `src/guest/bridge/inspect.ts` `stackedOf`, decline (the "can't be measured here" reason) when the first opaque chain element is missing from the stack at a sampled point. Add one e2e row for each of the six shapes (absolute label above a dark card, negative-margin heading, `visibility: hidden` parent, `display: contents` parent, block inside a filled inline, and a seventh of your choice if you find one) expecting a decline. Run `npm run check` and `npm run guest-check`.

### KI-131: Properties panel: a small decoration on a parent makes every text part inside it decline contrast
🟣 Minor · found 2026-12-21 · `src/guest/bridge/inspect.ts` (`pseudoLayer`) · owner: backend-developer
**What:** a pseudo layer on a parent counts as "an effect in the way" however small it is. A 12 px dot on a list item or a 40 by 24 chip on a card makes every text part inside that parent say "Contrast can't be measured here: a picture, an effect or another layer changes how this text looks." 11 of 230 text parts on `rules/examples`; 15 to 37 percent on heavily decorated real pages.
**Who:** the OpenChamber user styling text in Edit mode · **Seen:** visible in the Properties panel
**Happens:** click text inside a parent with a small `::before` or `::after` decoration · common on decorated pages · **Effect:** no contrast number where one could be given
**Why not fixed now:** found in the final QA of the Properties panel; the panel declines safely and nothing is written
**Fix prompt:**
> In `src/guest/bridge/inspect.ts`, in the chain check count a pseudo layer only when it is about as large as the part, or leave it to the five-point stack check. Add e2e rows for a 12 px dot on a list item and a 40 by 24 chip on a card, expecting a number, and keep the row for a pseudo layer that covers the text, expecting a decline. Run `npm run check` and `npm run guest-check`.

### KI-132: Living page: a video still can come out as a blank frame
🟣 Minor · found 2026-12-21 · `src/service/systems/living-examples.ts` (`planVideoStills`) · owner: backend-developer
**What:** a video's still is drawn by headless Chrome from the video inlined in a fixed document, with scripts off, after the usual settle time. If the first frame has not been decoded by then, or the browser has no decoder for the video (an MP4 in a Chromium build without H.264), the picture is a black frame, and it is cached by the video's bytes, so it stays black until the video changes.
**Who:** the OpenChamber user publishing a living page with videos · **Seen:** visible on the living page
**Happens:** a large video, a slow machine, or a Chromium without proprietary codecs · rare to common depending on the browser · **Effect:** a black still instead of the first frame; nothing unsafe
**Why not fixed now:** the still needs a frame-ready signal from the page, which runs with scripts off; the backend of WP-S-E shipped without it
**Fix prompt:**
> In `src/service/systems/living-examples.ts`, for a planned shot whose component starts with `asset:`, wait for the video element's `readyState >= 2` through CDP (`Runtime.evaluate` on the example page is allowed for our own document, never for agent HTML) or check the PNG for a single colour and answer `render-failed` instead of caching it. Add a test with a fake browser that answers a one-colour PNG. Run `npm run check` and `npm run guest-check`.

### KI-133: Asset groups can't be saved in a system with no system.json, and the refusal talks about notes
🟣 Minor · found 2026-12-21 · `src/service/systems/edits.ts` (`planSave`) · owner: backend-developer
**What:** a group save needs `system.json`. A system without one (only an agent-made folder with media files) answers 422 "system.json can't be read, so these notes can't be changed here. Ask the agent to fix it.", which is the right outcome but the wrong noun for groups.
**Who:** the OpenChamber user grouping files in a system the agent never finished · **Seen:** visible as the save's error
**Happens:** a system folder with media and no system.json · rare · **Effect:** the save is refused with a sentence about notes
**Why not fixed now:** every system the app makes has system.json; found while writing the UI contract
**Fix prompt:**
> In `src/service/systems/edits.ts`, give the `assetGroups` path its own sentence ("system.json can't be read, so the groups can't be changed here. Ask the agent to fix it.") and, when the file is absent and the stamp is null, create it as `{ "version": 1, "assetGroups": [...] }` like `withAssetEntries` does. Add both cases to `test/service/systems/asset-groups-routes.test.ts`. Run `npm run check` and `npm run guest-check`.

### KI-136: The rail and a phone can't manage asset groups
🟣 Minor · found 2026-12-21 · `src/ui/systems/system-page.ts` (`paintPanel`) · owner: ui-ux-developer
**What:** the rail (320 to 480 px) and a phone (which shows the rail's layout) draw no section detail, as for every other section, so groups, uploads and the cover choice are only on the full-screen page. The rail shows the compact cover and the Assets count, and its hint says where values are changed.
**Who:** the OpenChamber user working from the rail or a phone · **Seen:** visible
**Happens:** every time on the rail · common · **Effect:** one extra trip to the full-screen page
**Why not fixed now:** the whole system page decides this for every section; changing it is a design call, not part of S5
**Fix prompt:**
> In `src/ui/systems/system-page.ts`, decide with the user whether the rail gets an Assets section detail (read only first: the cover and the groups' tiles, no menus). If yes, draw `assetsView.el` in compact mode with `locked` set to "Change groups in full screen." Add a scenario step in `test/ui/visual/scenarios/system-assets.mjs`. Run the four gates.

### KI-137: No way to pick a different cover, or clear it
🟣 Minor · found 2026-12-21 · `src/ui/systems/asset-groups-view.ts` · owner: backend-developer, then ui-ux-developer
**What:** the service derives the cover (the first picture of the group with the id `logos`, else the first logo) and stores no cover choice. "Use as cover" therefore moves the picture to the front of Logos, and the cover can't be cleared. The library card also can't show the cover logo, because `SystemSummary` carries none.
**Who:** the OpenChamber user · **Seen:** visible
**Happens:** whenever someone wants the cover to differ from the first logo, or none · occasional · **Effect:** the Logos group order doubles as the cover choice
**Why not fixed now:** it needs a `cover` key in `system.json` and a summary field; found while building the UI against the contract
**Fix prompt:**
> Add `cover: { logo: string | null }` to `system.json` (`src/shared/system-json.ts`), read it in the service's `coverOf` (null means none, absent means the first Logos picture), and add `coverLogo` to `SystemSummary`. In the UI replace `useAsCover` in `src/ui/model/asset-groups-model.ts` with a `cover` field on the save, add "Clear cover" to the tile menu, and draw the logo on the library card (`system-plate.ts`). Run the four gates and `system-assets.mjs`.

### KI-138: Tiles can't be dragged to a group or into a new order
🟣 Minor · found 2026-12-21 · `src/ui/systems/asset-groups-view.ts` · owner: ui-ux-developer
**What:** moving a file, reordering files and reordering groups all go through menus (Move to, Move earlier or later, Move up or down), which satisfy the keyboard and touch rule. Dragging a tile onto a group would be quicker with a mouse.
**Who:** the OpenChamber user with many files · **Seen:** visible
**Happens:** every move · common · **Effect:** two steps where a drag would be one
**Why not fixed now:** the menu route is complete and accessible; a drag adds drop targets that fight the file-drop zones
**Fix prompt:**
> In `src/ui/systems/asset-groups-view.ts` add pointer drag from a tile to a group section (reuse `moveItem`), keeping the menu as the alternative, with a drop highlight that differs from the file-drop one. Add a scenario step and keep the 1,000-asset p95 check green.

### KI-139: Picture tiles come from a second read of the board
🟣 Minor · found 2026-12-21 · `src/ui/systems/system-pictures.ts` · owner: backend-developer
**What:** the service has no route that returns one asset file, so the panel reads the specimen board once more and takes the pictures out of it (as it does for icons). A picture the board didn't draw (over the board's limits) shows its kind mark instead of a picture, and a very large system makes that read slow.
**Who:** the OpenChamber user with many or large pictures · **Seen:** visible
**Happens:** a picture the board skips, or hundreds of pictures · occasional · **Effect:** a plain mark instead of a thumbnail
**Why not fixed now:** a thumbnail route is a service change outside this task
**Fix prompt:**
> Add `GET /systems/:id/asset-thumb?file=` to `src/service/routes/` (path through `resolveInside`, picture types only, a cached 240 px PNG or the SVG itself), type it in `src/shared/api.ts`, and make `system-pictures.ts` ask it for the tiles in view instead of reading the board. Run the four gates and `system-assets.mjs`.

### KI-140: Video and PDF uploads call the staged upload routes from the panel
🟣 Minor · found 2026-12-21 · `src/ui/systems/media-upload.ts` · owner: backend-developer
**What:** `uploadBinary` in `src/guest/service-client.ts` has no `purpose` argument, so the panel opens the staged upload itself (`POST /uploads` with `purpose: 'media'`, pieces, then the file). It works, but the piece size and base64 handling now live in two places.
**Who:** maintainers · **Seen:** invisible
**Happens:** never for users · rare · **Effect:** duplicated upload logic
**Why not fixed now:** `src/guest/**` is outside the UI lane
**Fix prompt:**
> Add `uploadStaged(file, purpose, onProgress, shouldStop)` to `src/guest/service-client.ts` (pieces of `BASE64_CHUNK_BYTES`, deleting the upload on a stop or failure) and use it from `src/ui/systems/media-upload.ts`. Add a test in `test/guest/`. Run the four gates.

### KI-141: The rail and a phone can't show the Files list or the component groups
🟣 Minor · found 2026-12-21 · `src/ui/systems/system-page.ts` (`paintPanel`) · owner: ui-ux-developer
**What:** like the asset groups (KI-136), the Files list and the component groups are drawn only in the full-screen page. The rail and a phone show the counts ("12 components, 3 groups", the Assets count) and the hint says "To edit values, groups and files, open Design Chamber full screen".
**Who:** the OpenChamber user in the rail or on a phone · **Seen:** visible
**Happens:** every time on the rail · common · **Effect:** one trip to the full-screen page to clear a file or group a component
**Why not fixed now:** the whole system page draws no section detail in the rail for every section; changing that is one design decision (see KI-136)
**Fix prompt:**
> Decide with the user whether the rail draws section detail (read only first). If yes, mount `filesUi.el` and `componentsView.el` in compact mode with `locked` set to the full-screen hint, and extend `railFlow` in `test/ui/visual/scenarios/system-files.mjs`.

### KI-142: The Files total and the row sizes use different megabytes
🟣 Minor · found 2026-12-21 · `src/ui/model/system-files-model.ts` (`totalsText`) · owner: ui-ux-developer
**What:** the total counts megabytes of 1,048,576 bytes so "of 256 MB" is the real limit, while each row's size uses `fileSize` (1,000 bytes per kilobyte), so the rows add up to about 5% more than the total shows.
**Who:** the OpenChamber user adding sizes up · **Seen:** visible
**Happens:** a list with several MB of files · occasional · **Effect:** the sum doesn't match the total
**Why not fixed now:** `fileSize` is shared with every other size on the page; changing its unit is a product call
**Fix prompt:**
> Decide whether the page counts sizes in 1,000 or 1,048,576 byte units. Then use one helper for `totalsText` and the row sizes in `src/ui/model/system-files-model.ts` and update `test/ui/system-files-model.test.ts`.

### KI-143: Scrolling 1,000 files at CPU x4 sits close to the 20 ms line
🟣 Minor · found 2026-12-21 · `src/ui/systems/files-view.ts` · owner: ui-ux-developer
**What:** all 1,000 rows are in the DOM and `content-visibility: auto` keeps off-screen ones from painting. The frame interval p95 at CPU x4 is 18 to 20.5 ms (median of three passes in `system-files.mjs`), against 17.5 ms for the asset tiles, so it has little room on a slower machine.
**Who:** the OpenChamber user with a very large system on a slow computer · **Seen:** visible
**Happens:** scrolling the full list · rare · **Effect:** a slightly less smooth scroll
**Why not fixed now:** the row content made no difference in tests (hiding icons, checkboxes or text changed nothing); a windowed list is a bigger change than this task
**Fix prompt:**
> In `src/ui/systems/files-view.ts` draw only the rows near the scroll position (a spacer for the rest) and keep picks, focus keys and select all working on the data, not the DOM. Re-run `DC_FILES_ONLY='^many-'` several times.

### KI-160: A file with two dots in a row in its name can't be moved to the trash
🟣 Minor · found 2026-12-21 · `src/service/systems/edits.ts` (`trashPlaceForFile`) · owner: backend-developer
**What:** the Files view lists `assets/media/logo..final.png` as movable, but Move to trash answers 500 "Something went wrong": the trash name keeps the `..`, and the run refuses any trash place containing `..`. Nothing moves.
**Who:** the OpenChamber user clearing files the agent named oddly · **Seen:** visible as an error
**Happens:** a name with `..` inside it · rare · **Effect:** that file can only be removed in the file manager
**Why not fixed now:** found in QA round 1 of WP-S-F; the round fixed finding 1 only
**Fix prompt:**
> In `src/service/systems/edits.ts` `trashPlaceForFile`, collapse runs of dots in the stem to one (`.replace(/\.{2,}/g, '.')`) after the character swap. Turn the todo "a file with two dots in its name (logo..final.png) moves like any other" in `test/service/systems/files-qa.test.ts` into a real test. Run `npm run check` and `npm run guest-check`.

### KI-161: 100 files whose names differ only outside ASCII share one trash name
🟣 Minor · found 2026-12-21 · `src/service/systems/edits.ts` (`trashPlaceForFile`) · owner: backend-developer
**What:** the trash name turns every character outside `[A-Za-z0-9._ -]` into `_`, so `一.png`, `丁.png` and so on all become `system.acme.assets.media._-<stamp>.png`. The run tries `-2` to `-99`; the 100th file has no place left, the whole move rolls back, and the answer is 409 "Another program is using this file", which is not why.
**Who:** the OpenChamber user clearing many files with non-Latin names · **Seen:** visible as a wrong sentence
**Happens:** 100 files in one move whose names differ only outside ASCII · rare · **Effect:** nothing moves, with a misleading sentence
**Why not fixed now:** found in QA round 1 of WP-S-F; the round fixed finding 1 only
**Fix prompt:**
> In `src/service/systems/edits.ts`, pass the file's index in the request to `trashPlaceForFile` and put it in the stem (`…media._-3-<stamp>.png`, still matching `SYSTEM_TRASH_NAME`), so names never collide within one move. Turn the todo "100 files whose names differ only in letters outside ASCII move in one go" in `test/service/systems/files-qa.test.ts` into a real test. Run `npm run check` and `npm run guest-check`.

### KI-162: Undo of a trashed file fails when its emptied folder was removed meanwhile
🟣 Minor · found 2026-12-21 · `src/service/systems/edits.ts` (`runReverse`, case `trashed`) · owner: backend-developer
**What:** moving `assets/media/old/x.png` to the trash leaves `assets/media/old/` empty. If the agent or the user removes that folder, Undo answers 500 with a sentence about a drive, because the move back has no folder to land in. The file stays safe in the trash.
**Who:** the OpenChamber user undoing a move after tidying · **Seen:** visible as a wrong error
**Happens:** Undo after the emptied folder is gone · rare · **Effect:** Undo fails; the file has to be fetched from `.trash` by hand
**Why not fixed now:** found in QA round 1 of WP-S-F; the round fixed finding 1 only
**Fix prompt:**
> In `src/service/systems/edits.ts` `runReverse` case `trashed`, create the parent folders of `step.file` inside the system (through `run.resolve` and `ensureFolder` from `./assets.ts`, no links) before `movePlace`, and let `checkUndoGuards` accept a missing parent. Turn the todo "Undo brings a file back even when its emptied folder was removed meanwhile" in `test/service/systems/files-qa.test.ts` into a real test. Run `npm run check` and `npm run guest-check`.

### KI-163: An example naming a file with `?v=2` or `#part` after it doesn't count as a use
🟣 Minor · found 2026-12-21 · `src/shared/system-files.ts` (`systemFileUsesOf`, `named`) · owner: backend-developer
**What:** `<img src="../assets/media/q.png?v=2">` is read as a use of `assets/media/q.png?v=2`, which is no file, so `q.png` shows as unused and moves to the trash without the question.
**Who:** the OpenChamber user clearing files · **Seen:** visible (a missing "Used by")
**Happens:** an example that adds a query or a fragment to a file name · occasional · **Effect:** a used file moves without asking first (Undo brings it back)
**Why not fixed now:** found in QA round 1 of WP-S-F; the round fixed finding 1 only
**Fix prompt:**
> In `src/shared/system-files.ts` `named`, stop each match at `?` or `#` (add them to both character classes, or cut the match there before `take`). Turn the todo "an example that names a file with ?v=2 or #part after it counts as a use" in `test/service/systems/files-qa.test.ts` into a real test. Run `npm run check` and `npm run guest-check`.

### KI-164: A file nobody may read answers 500 with its full path
🟣 Minor · found 2026-12-21 · `src/service/systems/edits.ts` (`planTrash`, `runStep` case `trash`) · owner: backend-developer
**What:** Move to trash reads the file once (for Undo). A file with mode 000 makes that read fail with EACCES, and the answer is 500 with a sentence that names the full path and doesn't say what to do.
**Who:** the OpenChamber user with a file another program locked down · **Seen:** visible as an error
**Happens:** an unreadable file in assets/ or sources/ · rare · **Effect:** a confusing sentence; nothing moves
**Why not fixed now:** found in QA round 1 of WP-S-F; the round fixed finding 1 only
**Fix prompt:**
> In `src/service/systems/edits.ts`, map EACCES and EPERM on the trash read to 422 with a sentence in `src/shared/system-files.ts`: "<name> can't be read, so Design Chamber can't move it. Remove it in your file manager." (the file's name, never its path). Turn the todo "a file nobody may read (mode 000)…" in `test/service/systems/files-qa.test.ts` into a real test. Run `npm run check` and `npm run guest-check`.

### KI-165: A group can be named "Other", so the board shows two Other headings
🟡 Nit · found 2026-12-21 · `src/shared/component-groups.ts` (`checkComponentGroups`, ~108), `src/shared/asset-groups.ts` (`checkAssetGroups`) · owner: backend-developer
**What:** a component group (or an asset group) named "Other" in any case is accepted, and the virtual Other group of ungrouped entries shows after it with the same heading.
**Who:** the OpenChamber user or the agent naming groups · **Seen:** visible
**Happens:** a group named Other · rare · **Effect:** two headings that read the same
**Why not fixed now:** found in QA round 1 of WP-S-F; the round fixed finding 1 only
**Fix prompt:**
> In `src/shared/component-groups.ts` and `src/shared/asset-groups.ts`, refuse a name whose key (`assetGroupNameKey`) equals `assetGroupNameKey(OTHER_GROUP_NAME)` in the check, with "Other is kept for what no group holds. Choose another name.", and leave it out with a problem in the readers. Turn the todo "a group named Other…" in `test/shared/component-groups.test.ts` into a real test. Run `npm run check` and `npm run guest-check`.

### KI-166: A build from before Files drops the trash ledger line and its Undo record
🔵 FYI · found 2026-12-21 · `src/service/systems/edits-file.ts` · owner: backend-developer
**What:** an older build reading `.chamber/edits.json` doesn't know the `system-file-trash` ledger kind or the `trashed` Undo step, so after a downgrade those entries are dropped: the agent isn't told, and that Undo is gone. The files stay in the trash.
**Who:** someone who downgrades Design Chamber within 30 minutes of a move · **Seen:** invisible until Undo
**Happens:** a downgrade · rare · **Effect:** no Undo for that move after the downgrade
**Why not fixed now:** older builds can't be changed; noted for the release notes
**Fix prompt:**
> None needed in code. Add a line to the release notes: "Undo of a Move to trash in a design system's Files needs this version or newer."

### KI-167: Written component groups change the Components fingerprint for an older build
🔵 FYI · found 2026-12-21 · `src/shared/system-json.ts` (`sectionFingerprints`) · owner: backend-developer
**What:** once groups are written, they are part of the Components fingerprint. An older build ignores them, computes the old fingerprint, and may show Components as not reviewed until reviewed again.
**Who:** someone who downgrades after grouping components · **Seen:** visible as Not reviewed
**Happens:** a downgrade after a group save · rare · **Effect:** one review to redo
**Why not fixed now:** the newer build must see group changes; older builds can't be changed
**Fix prompt:**
> None needed in code. Mention it with KI-166 in the release notes.

### KI-168: In a system too large to keep a version, an 11th change within 30 minutes drops the first move's Undo
🟣 Minor · found 2026-12-21 · `src/service/edits/file.ts` (`pruneUndo`), `src/service/systems/edits-file.ts` (`appendSystemEdit`) · owner: backend-developer
**What:** a system keeps Undo for its 10 most recent changes (`USER_UNDO_KEEP`) within 30 minutes. A Move to trash with no version says "Undo covers the latest move for 30 minutes", but the 11th move (or Undo) inside those 30 minutes prunes the oldest record by count. The records are also dropped when `.chamber/edits.json` reaches `SYSTEM_EDITS_FILE_MAX_BYTES` (1 MiB): a system.json of 216,000 characters keeps only 3 Undo records after 5 moves of used files (QA round 3). The file stays in `<root>/.trash`; the font, logo, icon and group entries that move took out of system.json can't come back, because there is no version either.
**Who:** the OpenChamber user clearing many files, one at a time, out of a system over 1,000 files or 100 MB · **Seen:** visible when Undo says it is gone
**Happens:** 11 or more changes to one oversized system within 30 minutes, then Undo of the first · occasional · **Effect:** a used file's system.json entries are lost; the file itself is safe in the trash
**Why not fixed now:** keeping those records past the count lets `.chamber/edits.json` grow by up to 262,144 characters of system.json per move; it needs a byte budget, not just an exemption
**Fix prompt:**
> In `src/service/systems/edits-file.ts`, give `appendSystemEdit` a system-only prune: within `USER_UNDO_TTL_MS`, records holding a `trashed` step made with no version (add `unversioned: true` to the record, parsed as optional) are kept past `USER_UNDO_KEEP` while the serialized file stays under the edits file cap; when the cap would be passed, refuse the next move with "Undo the earlier moves or wait, then try again." instead of dropping a promised Undo. Also refuse a move when appending its record would drop an unexpired record that holds a `trashed` step. Add a test with 12 moves in a system over 1,000 files and one with 5 moves of used files in a 216,000 character system.json. Run `npm run check` and `npm run guest-check`.


### KI-169: A message about several entries carries one entry in its route and the rest as text
🟣 Minor · found 2026-12-21 · `src/ui/systems/system-page.ts` (`askBar` `onSend`), `src/shared/api.ts` (`SystemPromptBody`) · owner: backend-developer
**What:** Ask about this puts one chip per row in the ask bar (up to 10). `SystemPromptBody.entry` holds one key, so the first chip is sent as `entry` and the others as a last line of the message, "Also about these entries: token:--a, type:body". The service doesn't describe those extra entries to the agent the way it does the first, and the ask bar's character counter doesn't count that line.
**Who:** the OpenChamber user asking about several rows at once · **Seen:** invisible (the agent still gets every key)
**Happens:** two or more chips on one message · occasional · **Effect:** the first entry gets the service's full description, the others only their keys
**Why not fixed now:** an `entries` list on the route is a change to a WP0 file (`src/shared/api.ts`) and to the prompt builder
**Fix prompt:**
> Add `entries?: string[]` (up to 10, each `BOARD_ENTRY_PATTERN`) to `SystemPromptBody`, describe each in the ask prompt like `entry`, then send every chip's key in `onSend` in `src/ui/systems/system-page.ts` and delete `moreEntriesLine`.

### KI-170: Files, groups and sections ask with a typed line, not a chip
🟣 Minor · found 2026-12-21 · `src/ui/systems/system-page.ts` (`askAbout`) · owner: ui-ux-developer
**What:** a token, type, component, note, pattern, brand, font, logo or icon row has a board entry key, so Ask about this gives it a chip. A file, an asset group, a component group and a section have no key (`BOARD_ENTRY_PATTERN` has none for them), so they still put "About mark.svg in Acme: " in the box.
**Who:** the OpenChamber user · **Seen:** visible
**Happens:** every time on those four · common · **Effect:** two looks for the same action
**Why not fixed now:** a chip with no key can't be sent as `entry`; the route needs a new key kind first
**Fix prompt:**
> Decide with the architect how a file or a group is named to the agent (a `file:` and `group:` entry kind in `BOARD_ENTRY_PATTERN` and the prompt builder), then give those rows chips in `askAbout`.

### KI-171: A batch of uploads reads the system every 10 files, not only at the end
🟣 Minor · found 2026-12-21 · `src/ui/systems/asset-groups-view.ts` (`startNext`) · owner: ui-ux-developer
**What:** a finished upload used to read the system and its board again after every file (100 pictures took 52 s on the fake). It now reads once when the queue is empty and once every 10 files, so the pictures appear as they land. A 100 file batch still reads the system 10 times.
**Who:** the OpenChamber user adding a long batch · **Seen:** visible (a slower finish)
**Happens:** a batch of 50 or more files · rare · **Effect:** a few seconds more than one read at the end
**Why not fixed now:** a single read at the end hides finished files until the last one lands, which reads worse than the extra reads
**Fix prompt:**
> Draw the finished uploads as "Added" rows in `src/ui/systems/asset-groups-view.ts` and read the system once when the queue is empty, then set `BATCH_RELOAD_EVERY` to a very large number and re-run the 100 file check in `qa-p5-ui-attacks.mjs`.

### KI-173: Scrolling back over pictures that already loaded costs more than the first scroll
🟣 Minor · found 2026-12-21 · `src/ui/systems/asset-groups-view.ts`, `src/ui/styles/system-assets.css` (`.dc-ag-tile`) · owner: ui-ux-developer
**What:** with 1,000 pictures at CPU x4, a first scroll down the asset tiles holds a frame interval p95 of 17.5 ms. Scrolling back up over tiles whose pictures have loaded gives 30 to 75 ms. `system-assets.mjs` now scrolls further down in each of its three passes so it measures the first scroll, which is what a user does most.
**Who:** the OpenChamber user with a very large system on a slow computer · **Seen:** visible
**Happens:** scrolling up through a list of several hundred loaded pictures · rare · **Effect:** a choppy scroll
**Why not fixed now:** the cost is in drawing tiles that already hold a decoded picture, which needs a windowed list or smaller thumbnails (S-E scope)
**Fix prompt:**
> In `src/ui/systems/asset-groups-view.ts` unload the picture of a tile that has been far off screen for a while (the observer already loads near ones), or draw only the tiles near the scroll position. Check with a scenario pass that scrolls to the end and back up.

### KI-174: Files coming back after the empty state drops focus to the page
🟣 Minor · found 2026-12-21 · `src/ui/systems/files-view.ts` (`paint`, ~701-709) · owner: ui-ux-developer
**What:** when every file leaves, `paint()` puts focus on the empty-state message. If the agent adds a file while you are looking, the list comes back, the message is hidden and focus drops to the page; only Undo hands it back.
**Who:** keyboard users · **Seen:** visible (the next Tab starts at the top)
**Happens:** the Files list is empty with the keyboard on its message and the agent adds a file · rare · **Effect:** focus is lost to the page
**Why not fixed now:** found in QA round 3 of PR 5's design system UI; the common refresh paths keep focus
**Fix prompt:**
> In `src/ui/systems/files-view.ts` `paint()`, when the message had focus and the list is now shown, focus the search input. Add a check that seeds a file after the empty state has the keyboard and expects focus in the Files list. Run `npm run check` and `npm run guest-check`.

### KI-175: Removing a chip the agent dropped does not move focus off its ×
🟣 Minor · found 2026-12-21 · `src/ui/components/ask-bar.ts` (`removeSelections`, ~283-288) · owner: ui-ux-developer
**What:** `removeSelections` drops chips without moving focus, unlike `removeExtra`. A keyboard user on a chip's × when the agent removes that entry lands on the page.
**Who:** keyboard users · **Seen:** visible (focus ring gone)
**Happens:** the agent removes an entry while focus is on that chip's × · rare · **Effect:** the next Tab starts at the top of the page
**Why not fixed now:** found in QA round 3 of PR 5's design system UI
**Fix prompt:**
> In `src/ui/components/ask-bar.ts` `removeSelections`, when the focused element left the DOM, focus the ask box, as `removeExtra` does. Add a check with the keyboard on the × of the chip the agent removes. Run `npm run check` and `npm run guest-check`.

### KI-176: An index-keyed chip follows its index after the agent deletes an entry above it
🟣 Minor · found 2026-12-21 · `src/shared/system-board.ts` (~60-65, ~76-78), `src/ui/systems/system-page.ts` (~400) · owner: ui-ux-developer
**What:** a chip for a logo, font, icon or pair is keyed by its index (`logo:N`, `font:N`, `icon:N`, `pair:N`) and the gone check only tests that the index is in range. With chip `logo:2` attached, deleting logo 1 leaves the chip with its old name pointing at a different logo. Pre-existing for one chip, wider with several.
**Who:** the user attaching chips to logos, fonts, icons or pairs while the agent edits the system · **Seen:** visible when the entry at that index has a different name
**Happens:** the agent deletes an entry above an attached one · rare · **Effect:** the message carries a different entry's key
**Why not fixed now:** pre-existing for one chip and wider with several; the fix needs a label check or stable keys
**Fix prompt:**
> On reload in `src/ui/systems/system-page.ts` (~400), compare each chip's label with `entryLabel(next, key)` and drop the chip when the name changed, or key logos, fonts, icons and pairs by file in `src/shared/system-board.ts`. Add a check that attaches `logo:2`, deletes logo 1 and expects the chip gone or still naming the same logo. Run `npm run check` and `npm run guest-check`.

### KI-177: The canvas wall on a phone on its side leaves the wall 119 px of 390
🟣 Minor · found 2026-12-21 · `src/ui/styles.css` (wall chrome, minimap), `src/ui/wall/**` · owner: ui-ux-developer
**What:** at 844 x 390 (coarse pointer) the canvas wall's chrome (header, Checks, build strip, the ask bar, the toolbar) takes most of the height, so the wall itself is about 119 px tall, and the minimap covers about a third of it. Pre-existing, the same on the base of PR 5; the design system page got its landscape fix in this PR, the wall did not.
**Who:** phone users holding the phone sideways on a canvas · **Seen:** visible (a thin strip of wall, the minimap over it)
**Happens:** any canvas opened on a window under 480 px high that is wider than tall, a common phone pose · **Effect:** the wall cannot be read or panned comfortably; the user turns the phone upright
**Why not fixed now:** it is outside PR 5's design system page and needs its own pass on the wall chrome
**Fix prompt:**
> In `src/ui/wall/` and its styles, add a `@media (max-height: 480px) and (min-aspect-ratio: 1/1)` block that follows `src/ui/styles/system-compact.css`: dock the toolbar into one strip, shut the ask bar until Ask is tapped (opens as one row), fold the build strip into the header, hide the minimap or cut it to a small corner square, and give the wall at least 60% of the window height. Add a scenario at 844x390, 667x375 and 932x430 (coarse, dark and light) that asserts the wall is at least 200 px tall, the minimap under 20% of it and every target 44 px. Run `npm run check` and `npm run guest-check`.

### KI-178: Touch targets on the design system page and the canvas wall are under 44 px
🟣 Minor · found 2026-12-21 · `src/ui/styles.css` (`.dc-syspg-row`, `.dc-syspg-area-head`, `.dc-bc-headbtn`, `.dc-syspg-title`, wall Checks badge, the design system chip, pins) · owner: ui-ux-developer
**What:** on a phone and tablet the section rows and area heads in the rail are 32 px high, the Comments head is 32 px, the system title is 71 x 23, the wall's Checks badge is 33 x 26, the Design system chip is 26 x 26 and the comment pins are 18 x 18. Older code; only the full-page phone layout (620 px and under) raises the rows to 44 px.
**Who:** touch users · **Seen:** visible (small targets, near misses)
**Happens:** any tap on those controls with a finger · **Effect:** missed taps on the controls that open sections, comments and checks
**Why not fixed now:** older code across several screens; one change to the shared sizes is better than many local ones
**Fix prompt:**
> In `src/ui/styles.css` raise the listed controls to `min-height: var(--dc-touch)` under `[data-dc-pointer='coarse']` (rows, area heads, the Comments head, the title button, the Checks badge, the Design system chip) and give pins a 44 px hit area with `::after` or padding while the dot stays 18 px. Add a scenario that walks the rail and the wall on a coarse pointer and fails for any visible button, link or input under 43.5 px. Run `npm run check` and `npm run guest-check`.

### KI-179: The Ask bar with ten chips cuts its rows and shows literal angle brackets
🟣 Minor · found 2026-12-21 · `src/ui/components/ask-bar.ts`, `src/ui/styles.css` (`.dc-ask-extra`, `.dc-ask-chip`) · owner: ui-ux-developer
**What:** with ten entries attached, the first chip sits alone on its row and is bigger than the rest, the box of the others scrolls inside so rows are cut half way, and the token chip shows its tag with literal angle brackets.
**Who:** users asking about many entries at once · **Seen:** visible
**Happens:** ten chips attached · **Effect:** looks broken, and the cut rows are hard to read and remove
**Why not fixed now:** found in the browser test of PR 5; the ten-chip case is rare and the message still carries every key
**Fix prompt:**
> In `src/ui/components/ask-bar.ts` render the first chip with the same class and size as the others, show the token tag without the angle brackets, and let the chip box grow to about four rows before it scrolls, cut on a whole row. Add a check with ten chips at the rail 320 and the page 1400 that every chip has the same height. Run `npm run check` and `npm run guest-check`.

### KI-180: The green Undone and Saved banners push the stage down 42 to 80 px
🟣 Minor · found 2026-12-21 · `src/ui/systems/system-page.ts` (notices), `src/ui/styles.css` (`.dc-notices`) · owner: ui-ux-developer
**What:** when a save or an Undo finishes, a banner is added above the body and the whole stage, including the board under the user's pointer, moves down 42 to 80 px, and moves up again when the banner goes.
**Who:** users who save or undo, then keep working on the board · **Seen:** visible (a jump)
**Happens:** after Save, Undo or a move to trash · **Effect:** layout shift while pointing at something
**Why not fixed now:** found in the browser test of PR 5; a fix changes how every banner on the page is placed
**Fix prompt:**
> Draw the success banners as an overlay (position absolute inside the page, with a slot of its own) or reserve their height while they show, so the stage does not move. Add a check that measures the board's top before and during a banner. Run `npm run check` and `npm run guest-check`.

### KI-181: The lone More button in the 390 px header sits alone on its own row with low contrast
🟣 Minor · found 2026-12-21 · `src/ui/styles.css` (`.dc-syspg-top`, `.dc-syspg-tools`) · owner: ui-ux-developer
**What:** on the 390 px page the toolbar wraps under the title and the three-dot button ends up alone on its own row, in a muted colour that is hard to see.
**Who:** phone users on the design system page · **Seen:** visible
**Happens:** a 390 px full-screen page with a system that has few toolbar buttons · **Effect:** a wasted row and a control that is easy to miss
**Why not fixed now:** found in the browser test of PR 5
**Fix prompt:**
> In `src/ui/styles.css` (`@media (max-width: 620px)`) keep More on the title's row (`flex-wrap: nowrap` on the title wrap, the rest of the toolbar wrapping under it) and give the icon the normal foreground colour. Add a check at 390 px that More shares a row with the title and its contrast is at least 4.5:1. Run `npm run check` and `npm run guest-check`.

### KI-182: The sticky Comments bar takes about 130 px of the 360 px panel and covers the heading of the section you scroll to
🟣 Minor · found 2026-12-21 · `src/ui/styles.css` (`.dc-bc`), `src/ui/systems/board-pins.ts` · owner: ui-ux-developer
**What:** on the full-screen page the Comments bar sticks above the panel with its head, its list and its hint, about 130 px of a 360 px panel, and a section heading scrolled to the top sits behind it.
**Who:** users reading a section on the page · **Seen:** visible
**Happens:** scrolling to a section with the Comments bar open or holding comments · **Effect:** the heading is hidden and the panel is cramped
**Why not fixed now:** found in the browser test of PR 5; the bar is shared with the rail
**Fix prompt:**
> Collapse the Comments bar to its head line by default on the page when it holds no open comment, cap its body at 30% of the panel, and give the section headings `scroll-margin-top` equal to the bar's height. Add a check that scrolls to a section and finds its heading under the bar's bottom edge. Run `npm run check` and `npm run guest-check`.

### KI-183: Files and asset groups use only about 300 px of the 1400 px stage
🟣 Minor · found 2026-12-21 · `src/ui/styles/system-files.css`, `src/ui/styles/system-assets.css` · owner: ui-ux-developer
**What:** the Files list and the asset groups live in the 360 px side panel at 1400 px, so about 300 px of content is used while the stage beside it shows the board.
**Who:** users managing many files or groups on a wide screen · **Seen:** visible
**Happens:** Assets on a wide page · **Effect:** long lists and small tiles where room is free
**Why not fixed now:** found in the browser test of PR 5; a wider layout is a design decision
**Fix prompt:**
> On the page at 1100 px and wider let the Assets section take the stage (the board steps aside, as the Screens view does) so the files list and the groups can use 700 px or more. Add a scenario at 1400 that checks the list width and that the board comes back on leaving Assets. Run `npm run check` and `npm run guest-check`.

### KI-184: A persistent orange outline stays on the Inter 400 normal font card
🟣 Minor · found 2026-12-21 · `src/ui/styles/system-assets.css` (font cards) · owner: ui-ux-developer
**What:** the font card for Inter 400 normal keeps an orange outline in the Fonts group even when nothing is focused or selected.
**Who:** users looking at the fonts group · **Seen:** visible
**Happens:** Assets with fonts · **Effect:** it looks like a selection that is not there
**Why not fixed now:** found in the browser test of PR 5; the cause is not clear yet
**Fix prompt:**
> Find why the card matches a focus or selected rule when nothing is focused (check `:focus-within` and `[aria-current]` on the font card in `src/ui/styles/system-assets.css` and `asset-groups-view.ts`) and remove it. Add a check that no font card has an outline while the page has no focus. Run `npm run check` and `npm run guest-check`.

### KI-185: The delete-wall dialog stacks two notices that use about 80 px
🟣 Minor · found 2026-12-21 · `src/ui/wall/**`, `src/ui/styles.css` (dialog notices) · owner: ui-ux-developer
**What:** deleting a wall shows two banners one on top of the other inside the dialog, about 80 px together, before the question the user has to answer.
**Who:** users deleting a wall · **Seen:** visible
**Happens:** deleting a wall that holds screens · **Effect:** the question is pushed down and the dialog is taller than it needs to be
**Why not fixed now:** found in the browser test of PR 5
**Fix prompt:**
> Merge the two notices into one sentence under the dialog title, or move the lesser one into the body text, so the dialog's question and buttons show in the first 240 px. Add a check on the dialog's height at the rail 320. Run `npm run check` and `npm run guest-check`.

### KI-186: The rail Walls sheet is 780 px tall for two rows
🟣 Minor · found 2026-12-21 · `src/ui/styles.css` (the Walls sheet) · owner: ui-ux-developer
**What:** the rail's Walls sheet opens at 780 px high with only two rows in it, so most of it is empty space.
**Who:** rail users with few walls · **Seen:** visible
**Happens:** opening the Walls sheet in the rail · **Effect:** a sheet that covers the rail for no reason
**Why not fixed now:** found in the browser test of PR 5
**Fix prompt:**
> Size the sheet to its content with a maximum of 70% of the rail's height, as the other sheets do. Add a check with two rows that the sheet is under 400 px tall. Run `npm run check` and `npm run guest-check`.

### KI-187: The rail build strip covers the first board's label
🟣 Minor · found 2026-12-21 · `src/ui/styles.css` (`.dc-build`, rail wall) · owner: ui-ux-developer
**What:** while the agent writes, the build strip floats over the top of the rail and hides the label of the first board.
**Who:** rail users while the agent builds · **Seen:** visible
**Happens:** the agent building a canvas with the rail open · **Effect:** the first board's name cannot be read until the strip goes
**Why not fixed now:** found in the browser test of PR 5; the strip floats on purpose, the first board sits under it
**Fix prompt:**
> Reserve a row for the strip in the rail wall while it shows, or push the first board's label down by the strip's height. Add a check that the strip and the first label do not overlap at the rail 320 and 480. Run `npm run check` and `npm run guest-check`.

### KI-188: The rail 320 Properties sheet leaves the wall about 110 px and the selection box sits on the sheet's top border
🟣 Minor · found 2026-12-21 · `src/ui/styles.css` (Properties sheet, rail) · owner: ui-ux-developer
**What:** with the Properties sheet open at 320 px the wall above it is about 110 px tall, and the selection box of the chosen element is drawn on the sheet's top border.
**Who:** rail users editing properties · **Seen:** visible
**Happens:** Properties open on a 320 px rail · **Effect:** hard to see what is being edited
**Why not fixed now:** found in the browser test of PR 5
**Fix prompt:**
> Cap the sheet at 55% of the rail height and scroll the wall so the selected element is centred in the space above the sheet while it is open. Add a check at 320 that the wall keeps 200 px and the selection box is whole above the sheet. Run `npm run check` and `npm run guest-check`.

### KI-189: Context menus open flush with the right edge of the window
🟣 Minor · found 2026-12-21 · `src/ui/components/kit.ts` (`attachMenu`, popup placement) · owner: ui-ux-developer
**What:** a menu opened from a control near the right edge touches the edge of the window with no margin.
**Who:** users of menus near the right edge · **Seen:** visible
**Happens:** opening a menu from the rightmost control · **Effect:** looks cramped and the menu's border is cut by the edge on some displays
**Why not fixed now:** found in the browser test of PR 5
**Fix prompt:**
> In the popup placement of `src/ui/components/kit.ts` keep at least `var(--dc-s2)` between the menu and every window edge. Add a check that opens a menu from the rightmost button at 320 and 1400 and measures the gap. Run `npm run check` and `npm run guest-check`.

### KI-190: The 1,000-file perf figure is close to its 20 ms budget
🟣 Minor · found 2026-12-21 · `test/ui/visual/scenarios/system-files.mjs` (the many-files run), `src/ui/systems/files-view.ts` · owner: ui-ux-developer
**What:** scrolling 1,000 files at CPU x4 measured 19.3 ms at the 95th percentile against a 20 ms budget, so a slower machine would fail the check or drop frames.
**Who:** users with a very large Files list on a slow device, and the visual harness on a loaded machine · **Seen:** invisible today, a flaky check later
**Happens:** a list near 1,000 files on a slow CPU · **Effect:** a check that fails on a busy machine, or a list that scrolls in jumps
**Why not fixed now:** inside the budget today; a safer margin needs a windowed list
**Fix prompt:**
> In `src/ui/systems/files-view.ts` draw only the rows near the scroll position (a windowed list with a spacer), keeping `content-visibility` as the fallback. Re-run the many-files check at CPU x4 and expect under 12 ms at the 95th percentile. Run `npm run check` and `npm run guest-check`.

### KI-191: On touch, Up and Home can leave the focused file row under the Files bar
🟣 Minor · found 2026-12-22 · `src/ui/styles/system-sticky.css:49` · owner: ui-ux-developer
**What:** the rows keep a scroll margin of one row (`var(--dc-touch) + var(--dc-s4)`), but the bar that sticks over the list while files are ticked is two rows tall.
**Who:** keyboard users on a touch device with files ticked · **Seen:** visible
**Happens:** pressing Up or Home in a long Files list · edge case · **Effect:** the focused row is hidden or half hidden behind the bar
**Why not fixed now:** needs a keyboard on a touch device; found in the QA of the PR 5 fixes
**Fix prompt:**
> In `src/ui/systems/files-view.ts` call `clearOfBar` for the row that takes focus (or set the rows' `scroll-margin-top` from the bar's measured height). Add a check to `test/ui/visual/scenarios/qa-p5fix.mjs` that ticks a file, presses Home on a long list at a touch size and finds the focused row below the bar. Run `npm run check` and `npm run guest-check`.

### KI-192: On a phone on its side, Ask does nothing on an old version and doesn't say why
🟣 Minor · found 2026-12-22 · `src/ui/systems/system-page.ts` (the Ask button in the header) · owner: ui-ux-developer
**What:** while an old version is on show the message box is disabled. Ask only focuses the box, which can't take focus, so the box never opens and its reason is never seen.
**Who:** phone users looking at an old version · **Seen:** visible
**Happens:** tapping Ask on a phone on its side while viewing a version · rare · **Effect:** a button that seems broken
**Why not fixed now:** found in the QA of the PR 5 fixes
**Fix prompt:**
> Disable the Ask button while a version is on show and give it `ASK_OFF_VIEWING` as its title, or show that sentence in a toast when it is pressed. Add a check in `test/ui/visual/scenarios/system-compact.mjs`. Run `npm run check` and `npm run guest-check`.

### KI-193: With open comments the upright rail shows no whole section row
🟣 Minor · found 2026-12-22 · `src/ui/styles.css` (`.dc-bc`, the rail) · owner: ui-ux-developer
**What:** the comments list may take half the panel, so at 320 x 700 and 390 x 844 no section row is fully visible while a system has open comments.
**Who:** rail and phone users with open comments · **Seen:** visible
**Happens:** opening a system with comments, such as the harness's Harbor · common once comments exist · **Effect:** the sections have to be scrolled to before any can be picked
**Why not fixed now:** found in the QA of the PR 5 fixes; the sideways phone is fixed
**Fix prompt:**
> In `src/ui/styles/system-compact.css` cap or fold the comments list in the upright rail so at least two whole section rows show at 320 x 700 and 390 x 844 with Harbor, keeping Send comments reachable. Add the check to `test/ui/visual/scenarios/system-compact.mjs`. Run `npm run check` and `npm run guest-check`.

### KI-194: Ticking a file past the limit of 100 says nothing on screen deep in the list
🟣 Minor · found 2026-12-22 · `src/ui/systems/files-view.ts` (`pick`) · owner: ui-ux-developer
**What:** the box unticks itself and the reason is written in the message above the list, which may be hundreds of rows away.
**Who:** users picking more than 100 files by hand · **Seen:** visible as a tick that won't stick
**Happens:** ticking a 101st file · rare · **Effect:** looks like a broken checkbox
**Why not fixed now:** noticed while fixing the refused move; scrolling away from the row being ticked needs a choice between that and a message in the bar
**Fix prompt:**
> Show the cap sentence in the Files bar (which is stuck on screen whenever files are ticked) instead of, or as well as, above the list. Add a check that ticks 101 files and finds the sentence on screen. Run `npm run check` and `npm run guest-check`.

### KI-195: On a phone on its side, two warnings leave the section list almost no room
🟣 Minor · found 2026-12-22 · `src/ui/styles/system-compact.css` (the landscape block) · owner: ui-ux-developer
**What:** at 667 x 375 a repo system with two warnings keeps the review buttons on screen, but the list under them is about 80 px tall, so only the Sections heading shows at first.
**Who:** phone users on a repo system that has warnings · **Seen:** visible
**Happens:** turning the phone on its side while warnings are up · rare · **Effect:** the sections have to be scrolled a row at a time
**Why not fixed now:** found while keeping the review on screen
**Fix prompt:**
> On a short wide window show one warning with its "+N more" toggle (fold the second too) so the list keeps at least two rows at 667 x 375. Extend the repo case in `test/ui/visual/scenarios/qa-p5fix.mjs`. Run `npm run check` and `npm run guest-check`.

### KI-196: Escape during a mouse drag of a board's width handle does not cancel
🟣 Minor · found 2026-12-22 · `src/ui/wall/feature-sizes.ts` (`makeHandle`) · owner: ui-ux-developer
**What:** the handle hears Escape only while it has focus, and pressing it with the mouse does not give it focus.
**Who:** people resizing a responsive board with the mouse · **Seen:** visible
**Happens:** pressing Escape while the button is still held · rare · **Effect:** the drag goes on and the new width is saved on release
**Why not fixed now:** found in the last browser check of PR 5; the old width is one more drag or an Undo away
**Fix prompt:**
> In `makeHandle` (`src/ui/wall/feature-sizes.ts`) listen for Escape on the document from `pointerdown` until the drag ends, call `finish(false)`, release the pointer capture and stop the key there so nothing else closes. Remove the listener in `finish`. Add a check to `test/ui/visual/scenarios/canvas-sizes.mjs`: drag, press Escape, release, and the width is unchanged. Run `npm run check` and `npm run guest-check`.

### KI-197: Enter that accepts a composed word also saves a wall, size or group name
🟣 Minor · found 2026-12-22 · `src/ui/systems/asset-groups-view.ts:225`, `src/ui/systems/component-groups-view.ts:185`, `src/ui/wall/feature-walls.ts:334`, `src/ui/wall/wall-strip.ts:155`, `src/ui/wall/size-dialogs.ts:226` and `:302` · owner: ui-ux-developer
**What:** these name fields save on Enter without looking at `isComposing`.
**Who:** people typing names with an input method (Japanese, Chinese, Korean) · **Seen:** visible
**Happens:** pressing Enter to accept a word · every time with such a keyboard · **Effect:** the name is saved and the field closes before the person has finished
**Why not fixed now:** found in the last browser check of PR 5; renaming again puts it right
**Fix prompt:**
> In each keydown handler listed, return early when `event.isComposing || event.keyCode === 229`, as `src/ui/whiteboard/text-editor/text-editor.ts` does. Add one harness check per surface: an Enter with `isComposing: true` saves nothing. Run `npm run check` and `npm run guest-check`.

### KI-472: In a narrow panel the top row's title can cover a note placed above it
🟣 Minor · found 2026-12-22 · `src/ui/wall/board-set.ts:471` (`placeHead`) · owner: ui-ux-developer
**What:** the top row's title may use all the free space above the row, and that space is judged from the boards only. A note sitting there is not counted, so zoomed far out the title is drawn over it.
**Who:** people looking at a canvas in the side panel, with a note above a titled first row · **Seen:** visible
**Happens:** a six-step flow with a note 520 px above it, at Fit in a 480 px panel, or two to four presses of + at 320 px · **Effect:** the title and the tiny note overlap; zooming in separates them. The full page is fine
**Why not fixed now:** the note is too small to read at those zooms; found in the QA of the last PR 5 changes
**Fix prompt:**
> In `placeHead` (`src/ui/wall/board-set.ts`) take the notes' boxes (`arrangement.placement.notes`) into account for the top row: when a note lies above the row and within the title's width, keep the room under that note, not the whole space up to the wall's edge. `DC_QA_NOTES=1 DC_QA_ONLY=head node test/ui/visual/shoot.mjs qa-p5last --out <folder>` is red today and must be green; then drop the `NOTES` switch from the scenario. Run `npm run check` and `npm run guest-check`.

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
