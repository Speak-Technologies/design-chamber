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
**Also here:** the whiteboard's and a canvas's drawings' saves (`src/service/whiteboard/board-store.ts` `runPatch`: `recordOwnWrite` before `replaceFile`, `selfWrites.forget` on failure) share the registry and the gap. Two quick saves of `board.json` or `drawings.json` (two views at once, or drawing without a pause) can send a `files` event with no `origin`, and an open view then says the agent changed the board or the drawings when it was the user's other view. Nothing is lost: every save is in the file.
**Why not fixed now:** cosmetic and timing-bound; the backend QA flagged the gap and the UI side is otherwise correct
**Fix prompt:**
> In `src/service/self-writes.ts`, keep the previous entry for a `(slug, rel)` while a newer write is pending: let `record` hold a small list (the last settled bytes plus the pending ones) and have `isEcho` answer true when the file matches any of them; `casWrite` (`src/service/edits/pipeline.ts:340`) marks the pending entry settled after `replaced` and drops it on `changed`/`conflict` instead of calling `forget` on the whole key. The watcher's `forget` on a miss must not drop a pending entry. Do the same in `runPatch` (`src/service/whiteboard/board-store.ts`), which serves `board.json` and `drawings.json`. Add a test in `test/service/core/self-writes.test.ts`: record A, file A, record B (pending), `isEcho` true (A), then file B, `isEcho` true; and one in `test/service/core/watch-echo.test.ts` with a flush between record and rename. Mutation-check by restoring the old `forget`. Run `npm run check`.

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

### KI-136: A phone can't manage asset groups
🟣 Minor · found 2026-12-21 · `src/ui/systems/system-page.ts` (`paintPanel`) · owner: ui-ux-developer
**What:** a phone (which shows the rail's layout) draws no section detail, as for every other section, so groups, uploads and the cover choice need a computer or a tablet. It shows the compact cover and the Assets count, and its hint says where values are changed.
**Who:** the OpenChamber user working from a phone · **Seen:** visible
**Happens:** every time on a phone · occasional · **Effect:** one trip to a computer
**Why not fixed now:** the whole system page decides this for every section; changing it is a design call, not part of S5
**Fix prompt:**
> In `src/ui/systems/system-page.ts`, decide with the user whether a phone gets an Assets section detail (read only first: the cover and the groups' tiles, no menus). If yes, draw `assetsView.el` in compact mode with `locked` set to "Change groups on a computer." Add a scenario step in `test/ui/visual/scenarios/system-assets.mjs`. Run the four gates.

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

### KI-141: A phone can't show the Files list or the component groups
🟣 Minor · found 2026-12-21 · `src/ui/systems/system-page.ts` (`paintPanel`) · owner: ui-ux-developer
**What:** like the asset groups (KI-136), the Files list and the component groups are not drawn on a phone. It shows the counts ("12 components, 3 groups", the Assets count) and the hint that says where to edit them.
**Who:** the OpenChamber user on a phone · **Seen:** visible
**Happens:** every time on a phone · occasional · **Effect:** one trip to a computer to clear a file or group a component
**Why not fixed now:** the whole system page draws no section detail in the rail for every section; changing that is one design decision (see KI-136)
**Fix prompt:**
> Decide with the user whether a phone draws section detail (read only first). If yes, mount `filesUi.el` and `componentsView.el` in compact mode with `locked` set to the phone's hint, and extend the phone steps in `test/ui/visual/scenarios/system-files.mjs`.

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

### KI-200: Three media sniffers follow the same rules in three places
🔵 FYI · found 2026-12-21 · `src/shared/media-sniff.ts` (canvas, PR 6a), `src/shared/board/media-sniff.ts` (whiteboard, PR 6b), `src/service/systems/assets.ts` (`imageSize`, `isSvgText`) · owner: backend-developer
**What:** the canvas's Replace has its own small sniffer because the whiteboard's longer one (lengths, codecs, frames) is on another branch. Both decide by content and bound pixels the same way, and the GIF walk is already one (the board calls `gifSize`); the design system's brand files have a third copy of the header readers.
**Who:** maintainers · **Seen:** not visible · **Happens:** always · **Effect:** a fix to one reader can miss the others
**Why not fixed now:** PR 6a and PR 6b are built in parallel; neither may depend on the other's branch
**Fix prompt:**
> Once PR 6a and PR 6b are both on master, make `src/shared/media-sniff.ts` call `sniffMedia` from `src/shared/board/media-sniff.ts` for the type and size (moving `gifSize` there, so the two don't import each other, and keeping the canvas caps: 10 MB a picture, 32 MB a video, 64 MP and 16,384 a side, no length cap), and make `src/service/systems/assets.ts` use the same header readers for `imageSize` and `isSvgText`. Keep `test/shared/media-sniff.test.ts` green unchanged. Run `npm run typecheck`, `npm run build`, `npm test`, `npm run guest-check`.

### KI-201: A video between 21 MB and 32 MB can't be uploaded for Replace yet
🔵 FYI · found 2026-12-21 · `src/service/uploads.ts` (in-memory base64 cap), `src/service/edits/ops-media.ts` · owner: backend-developer · planned for the merge of Phase 4 PR 4
**What:** the spec stages design media on disk with `POST /uploads` `purpose: 'media'` (Data AD-D22). That staging is on PR 4's branch, so this build takes the bytes from the in-memory upload store (28,000,000 base64 characters, about 21 MB). The op itself allows 32 MB.
**Who:** the OpenChamber user replacing a video · **Seen:** visible (the upload refusal) · **Happens:** a video over about 21 MB · **Effect:** the video can't be used until the agent adds it
**Why not fixed now:** PR 6a must not depend on PR 4's branch
**Fix prompt:**
> After PR 4 (disk-staged uploads, `src/service/staged-uploads.ts`) is on master, add `purpose: 'media'` to `CreateUploadBody` (main agent, WP0), stage it like `data-file` with the cap `DESIGN_VIDEO_BYTES_MAX`, and give op `media` a `takeUpload` that returns the staged file's bytes (or streams it into the `create` step). Keep the in-memory path for pictures. Test a 30 MB video end to end in `test/service/p4-stub-routes.test.ts`. Run `npm run typecheck`, `npm run build`, `npm test`, `npm run guest-check`.

### KI-202: Undo of a Replace leaves the new file in `assets/`
🟣 Minor · found 2026-12-21 · `src/service/edits/ops-media.ts`, `src/service/edits/pipeline.ts` (undo step `asset`) · owner: backend-developer
**What:** Undo puts the tag back but keeps the file Replace added. Replacing and undoing several times leaves unused pictures in `assets/`, which count toward the design's 100 MB.
**Who:** the OpenChamber user trying pictures · **Seen:** visible in the folder and in exports of `assets/` · **Happens:** every Replace that is undone · **Effect:** clutter and space, never a broken page
**Why not fixed now:** deleting a file is the riskier side; nothing in the tag names it after the undo, but the agent might have used it meanwhile
**Fix prompt:**
> In `src/service/edits/pipeline.ts`, make the reverse of the `asset` undo step move the file to the design's trash (like a screen's `create` undo, a new `.trash/<slug>.assets.<name>-<stamp>` place shape in `trash.ts`) only when it still hashes to `sha` and no `.html` or `.css` file of the design names it; otherwise leave it. Test both in `test/service/core/edits-media.test.ts`. Run `npm run typecheck`, `npm run build`, `npm test`, `npm run guest-check`.

### KI-203: A rule in an inline SVG's `<style>` is shown but never editable
🟣 Minor · found 2026-12-21 · `src/shared/css-edit.ts` (`cssRegionsOf`) · owner: backend-developer
**What:** a browser applies a `<style>` inside an inline `<svg>` to the whole page, so the frame reports its rules as the screen's. The service's reader leaves SVG content alone (its text is parsed differently), so `ruleIndexFor` finds no such rule and the panel shows it read only. When the screen also has a plain `<style>` rule with the same selector and the same properties, `ruleIndexFor` picks that one.
**Who:** the OpenChamber user on a design with styled inline SVGs · **Seen:** visible in the Code panel · **Happens:** rare (a same-selector, same-properties rule in both) · **Effect:** at worst the plain rule is changed instead of the SVG's
**Why not fixed now:** the frame does not say which `<style>` element a screen rule came from
**Fix prompt:**
> In the inspect report (`src/guest/bridge/inspect.ts`), add each screen rule's owner position: the index of its `<style>` among the document's `<style>` elements in tree order. In `ruleIndexFor` (`src/shared/css-edit.ts`), take that position and match only rules in the same `<style>` (count the scan's `<style>` elements, SVG ones included, the same way); refuse when the owner is inside an `<svg>`. Test in `test/shared/css-edit.test.ts`. Run `npm run typecheck`, `npm run build`, `npm test`, `npm run guest-check`.

### KI-204: A video's frame size is not bounded
🔵 FYI · found 2026-12-21 · `src/shared/media-sniff.ts` · owner: backend-developer
**What:** pictures are bounded by pixels from their header; a video is bounded by its 32 MB only. Its frame size is not read (that needs a box walk of the MP4 or WebM headers).
**Who:** the OpenChamber user · **Seen:** not visible · **Happens:** a video with huge frames under 32 MB · **Effect:** the browser decodes it in the sandboxed frame; nothing runs from it
**Why not fixed now:** the whiteboard's sniffer (PR 6b) already reads video headers; KI-200 brings it here
**Fix prompt:**
> With KI-200, bound a video's width and height by `MEDIA_SIDE_MAX` and `MEDIA_PIXELS_MAX` from the sniffed facts when they are known. Run `npm run typecheck`, `npm run build`, `npm test`, `npm run guest-check`.

### KI-205: A design holds 100 MB in all until linked media reaches designs
🔵 FYI · found 2026-12-21 · `src/service/versions.ts` (`fitsInVersion`, `UserEditSteps.grows`), `src/service/edits/ops-media.ts` · owner: backend-developer · planned for the rebase onto Phase 4 PR 6b
**What:** the spec allows 200 MB of pictures and video per design (`DESIGN_MEDIA_BYTES_MAX`), but a version copies every file and refuses a design over 100 MB (`SNAPSHOT_BYTES_MAX`). A Replace that crossed 100 MB locked every later hand edit and Undo, so a Replace (and any hand edit) that would take the design past the version cap is now refused first: "This design would pass 100 MB, which is the most it can keep versions of. Remove a picture you no longer use, or pick a smaller one."
**Who:** the OpenChamber user adding large pictures and video · **Seen:** visible (the refusal) · **Happens:** a design between 100 MB and 200 MB · **Effect:** a smaller limit than the spec's, never a locked design
**Why not fixed now:** keeping media by link instead of by copy (`mediaRule: 'link'` on a version target, Whiteboard AD-11) is on PR 6b's branch
**Fix prompt:**
> After PR 6b is on master, give the design version target `mediaRule: 'link'` (as the whiteboard's), make `fitsInVersion` and the growth check in `userEditNow` (`src/service/versions.ts`) count only the bytes a version copies (linked media out), and keep the check so the two still agree. Change the 100 MB in `documentation/features/hand-styling.md` and `documentation/specs/phase-4-c5b-ui-contract.md` back to 200 MB. Rewrite the "96 MB to 105 MB" test in `test/service/core/edits-c5b-qa.test.ts` to expect the Replace to pass and its Undo to work. Run `npm run typecheck`, `npm run build`, `npm test`, `npm run guest-check`.

### KI-207: A Replace refused after the file is read spends the upload
🟣 Minor · found 2026-12-21 · `src/service/edits/ops-media.ts`, `src/service/edits/pipeline.ts` · owner: backend-developer
**What:** the upload is taken when its bytes are sniffed. A refusal after that (the type, the size, the 100 MB version cap of KI-205) leaves no upload, so trying the same file again means uploading it again. The element checks run before the upload is taken, so picking another part keeps it.
**Who:** the OpenChamber user · **Seen:** visible (a second upload) · **Happens:** a refused Replace · **Effect:** a wait, nothing lost
**Why not fixed now:** the upload store hands out bytes once by design; the refusals that follow need the bytes
**Fix prompt:**
> Give the upload store a `peekBytes(id)` (read without taking), sniff and run the growth check on peeked bytes, and take the upload only in the step that creates the file. Test in `test/service/core/edits-media.test.ts` that a refused Replace leaves the upload usable. Run `npm run typecheck`, `npm run build`, `npm test`, `npm run guest-check`.

### KI-208: Undo is not held to the version cap
🔵 FYI · found 2026-12-21 · `src/service/edits/pipeline.ts` (`undo`) · owner: backend-developer
**What:** every edit is checked against the version cap before it writes (KI-205), but an Undo is not: an Undo that puts a deleted screen back can take a design that grew meanwhile past 100 MB, and then the next hand edit asks for a version first and is refused.
**Who:** the OpenChamber user · **Seen:** visible (a refusal on the next edit) · **Happens:** rare (a design within a screen's size of 100 MB) · **Effect:** the user asks the agent to remove files
**Why not fixed now:** refusing an Undo is the worse answer; the design is already at the edge
**Fix prompt:**
> If it is ever seen: pass a `grows` to the Undo's `versions.userEdit` in `src/service/edits/pipeline.ts` with the files its reverse steps put back, and the sentence "This would take the design past 100 MB, which is the most it can keep versions of. Ask the agent to remove files you no longer use, then undo." Test in `test/service/core/edits-c5b-qa.test.ts`. Run `npm run typecheck`, `npm run build`, `npm test`, `npm run guest-check`.

### KI-209: A very long file name is cut after the device-name rule ran
🟣 Minor · found 2026-12-21 · `src/shared/media-sniff.ts` (`mediaFileName`) · owner: backend-developer
**What:** a name over 80 characters is cut after `-file` was added for a Windows device name, so `con-_-_...x.png` can end as `con.png` and the Replace is refused with the rename sentence
**Who:** the OpenChamber user choosing a file with a very long name starting with a device name · **Seen:** visible (a refusal) · **Happens:** very rarely · **Effect:** the user renames the file
**Why not fixed now:** the service half was closed before the UI lane found it
**Fix prompt:**
> In `src/shared/media-sniff.ts` `mediaFileName`, cut the name to 80 characters first, then run the device-name check on the result. Test a 100-character name starting with `con.`

### KI-210: Replace and Crop are reached from the board, not from Properties or a Layers row
🔵 FYI · found 2026-12-21 · `src/ui/wall/feature-layers.ts`, `src/ui/wall/properties-panel.ts` · owner: ui-ux-developer
**What:** choosing a Layers row selects the part and rings it but opens no selection toolbar, so Replace picture and Crop appear only after a press on the part itself. Properties has a picture fit control but no Replace button
**Who:** the OpenChamber user · **Seen:** visible · **Happens:** every time they replace a picture from the list · **Effect:** one extra press
**Why not fixed now:** polish; the flow works and is walked in `canvas-media`
**Fix prompt:**
> Open the selection toolbar after a Layers row is chosen (the same `closeCard` then `ringPick` path, plus the toolbar), and add a Replace picture button to the picture section of Properties that calls `media.choose(pick)`

### KI-211: The Layers and Code sheets are small on the rail and the phone
🔵 FYI · found 2026-12-21 · `src/ui/styles/canvas-layers.css` · owner: ui-ux-developer
**What:** at 320 px the Code sheet shows about ten lines before it scrolls, the phone's Layers sheet shows few rows, and there is a gap above the Layers and Code tabs
**Who:** the OpenChamber user on a narrow rail or a phone · **Seen:** visible · **Happens:** always at those widths · **Effect:** more scrolling than needed
**Why not fixed now:** minor polish
**Fix prompt:**
> Tighten the tab strip's top padding, and let the bottom sheet take up to 60% of the height at 320 px and on a phone

### KI-212: A typed `@import` shows the parser's "can't contain @" sentence
🔵 FYI · found 2026-12-21 · `src/shared/css-safe.ts` · owner: backend-developer
**What:** typing `@import "x.css";` into a rule in the Code panel is refused, but the sentence names the character, not the import. The text is never written, so nothing is unsafe
**Who:** the OpenChamber user writing CSS by hand · **Seen:** visible · **Happens:** a typed import · **Effect:** a less clear sentence
**Why not fixed now:** the wording is shared with the agent-facing check
**Fix prompt:**
> In the declaration reader, answer a line starting with `@import` with the import sentence (`Line N: an @import can't be written here.`) before the character check. Test it in `test/shared/css-edit.test.ts`

### KI-213: A lock follows an exact path, not the part
🟣 Minor · found 2026-12-21 · `src/ui/model/element-locks-model.ts`, `src/ui/wall/feature-layers.ts` · owner: ui-ux-developer
**What:** a lock in `layout.json` stores the part's `:nth-of-type` path. If the agent adds a paragraph above a locked one, the path now names a different part: the lock guards the wrong one and the locked part can be edited. The user's own Delete, Group or Move of an earlier sibling shifts a lock the same way, not only the agent's edits. The service's link and Replace all checks (WP-C6, `lockedBy` in `src/shared/find-text.ts`) read the same path, so they follow it too
**Who:** the OpenChamber user · **Seen:** visible (a lock on the wrong row) · **Happens:** when the agent, or the user's own Delete, Group or Move in Layers or Properties, adds, removes or moves a sibling before a locked part · **Effect:** a part the user locked can be changed by hand
**Why not fixed now:** it needs the lock anchors resolved in the frame the way pins are (by text and tag first, the path second), a larger change than this round
**Fix prompt:**
> Resolve `locks.elements` anchors through the frame like comment pins (`anchor.text`, `html` tag, then `selector`) in `lockOf` callers (`feature-layers.ts` `lockedPart`, `feature-properties.ts`, `feature-edit-text.ts`), and move the row's lock badge with it. Test: a lock keeps its part after a sibling is inserted before it

### KI-214: Some Layers controls are under 44 px on a phone
🟣 Minor · found 2026-12-21 · `src/ui/styles/canvas-layers.css` (about lines 166 to 169) · owner: ui-ux-developer
**What:** the Layers and Code tabs are 36 px tall and the row twisty is 28 px wide under a finger
**Who:** the OpenChamber user on a phone · **Seen:** visible · **Happens:** always on a phone · **Effect:** harder to hit
**Why not fixed now:** polish
**Fix prompt:**
> Under a coarse pointer (`@media (pointer: coarse)` and `[data-dc-form='phone']`) give the tabs and the twisty `min-height` and `min-width: var(--dc-touch)`. `qa-6a-ui.mjs` prints the controls still under 44 px

### KI-215: The harness backend does not apply hand edits
🔵 FYI · found 2026-12-21 · `test/ui/visual/fake-backend.ts` (the `POST /designs/:slug/edits` handler) · owner: ui-ux-developer
**What:** the visual harness answers `css`, `media`, `style` and `text` edits with "not built yet" unless a scenario routes them. `src/guest/fakes/css.ts` and `media.ts` (`planFakeCss`, `planFakeMedia`) can apply them, but they work on the guest fake's design model, not this backend's, so wiring them is more than a small change
**Who:** whoever writes a scenario · **Seen:** not visible to users · **Happens:** every harness run that saves a hand edit · **Effect:** scenarios route their own answers (`canvas-media`), and the real service is checked with `live-run.mjs`
**Why not fixed now:** the two fake models would need joining
**Fix prompt:**
> Make `test/ui/visual/fake-backend.ts` build on `src/guest/fake-services.ts` for `POST /designs/:slug/edits` (it already calls `planFakeCss` and `planFakeMedia`), or give it the same `FakeDesign` shape, then drop the routes in `canvas-media.mjs`

### KI-225: After a Replace all the agent isn't told which files to re-read
🟣 Minor · found 2026-12-21 · `src/shared/agent/hand-edits.ts` (`filesOf`), `src/shared/types.ts` (the `replace-text` hand edit) · owner: main agent (WP0), then backend-developer
**What:** the hand-edit line says "Replaced "Sign in" with "Log in" in 6 places on 3 screens" but the "re-read these files" list names none of them, because the ledger entry holds counts only
**Who:** the chat agent · **Seen:** not visible to users · **Happens:** every Replace all · **Effect:** the agent may edit a screen from its memory of the old text and write "Sign in" back
**Why not fixed now:** the entry's fields are a WP0 type
**Fix prompt:**
> Add `files: string[]` (design-relative, at most `SCREENS_MAX` + 1) to the `replace-text` `HandEdit` in `src/shared/types.ts`, fill it in `ops-replace.ts` and `src/guest/fakes/find.ts` from the files written, validate it in `parseHandEdit` (`src/service/edits/file.ts`) with the same rule as the text entry's `file`, and list it in `filesOf`. Test in `test/agent/hand-edits.test.ts`

### KI-226: The agent's file list names a screen by its title for style, element, media and link edits
🟣 Minor · found 2026-12-21 · `src/shared/agent/hand-edits.ts` (`filesOf`) · owner: backend-developer
**What:** for these entries the file to re-read is built as `screens/<screen title>.html`, so a screen titled "Home page" with id `home` is listed as `screens/Home page.html`, a file that doesn't exist
**Who:** the chat agent · **Seen:** not visible to users · **Happens:** whenever a screen's title is not its id · **Effect:** the agent is pointed at a wrong file name; the line itself still names the screen
**Why not fixed now:** older than WP-C6 and outside its scope; the entries carry the title, not the id
**Fix prompt:**
> Carry the screen's file (or id) in the `style`, `element`, `media` and `goto` hand edits and list that in `filesOf`, or leave those entries out of the file list and keep the screen named in the line. Test: a screen titled "Home page" never yields `screens/Home page.html`

### KI-227: The harness backend doesn't answer links or Replace all either
🔵 FYI · found 2026-12-21 · `test/ui/visual/fake-backend.ts` · owner: ui-ux-developer
**What:** as KI-215 says for the other hand edits: `goto` and `replace-text` work on the guest fake (`src/guest/fakes/find.ts`, wired into `src/guest/fake-services.ts`), but a visual scenario has to route their answers itself until the two fake models are joined
**Who:** whoever writes the find bar and link picker scenarios · **Seen:** not visible to users · **Happens:** every harness run that saves a link or a Replace all · **Effect:** one route per scenario
**Why not fixed now:** the same join as KI-215
**Fix prompt:**
> When KI-215 is fixed, check `goto` and `replace-text` go through `planFakeGoto` and `planFakeReplace` in the harness too, and drop any routes the find scenarios added

### KI-228: Replace one place in a screen with more than 10,000 places answers the Replace all sentence
🟣 Minor · found 2026-12-21 (QA C6 round 1) · `src/service/edits/ops-replace.ts`, `src/shared/find-text.ts` (`planReplace` with `only`) · owner: backend-developer
**What:** a single-place Replace (`at`) in a screen whose search is capped answers "That's more than 10,000 places. Replace on fewer screens, or ask the agent.", which is not in the contract's `at` table and does not fit one place
**Who:** the OpenChamber user · **Seen:** visible · **Happens:** a screen with more than 10,000 places of the query · **Effect:** a sentence that names screens when they asked for one place
**Why not fixed now:** rare (10,000 places in one screen); logged by the QA round
**Fix prompt:**
> In `replaceTextOp.plan`, when `request.at` is set and `planReplace` answers 'too-many', answer a sentence fitted to one place ("This screen has too many places to pick one. Use Edit text on it, or ask the agent."), add it to the `at` table in `documentation/specs/phase-4-c6-ui-contract.md`, or have the page offer no single Replace when the search is capped. Test in `test/service/core/qa-c6-attacks.test.ts` (the bounds test records today's answer)

### KI-229: A lock on misnested markup can be missed by the link and Replace checks
🟣 Minor · found 2026-12-21 (QA C6 round 1) · `src/shared/find-text.ts` (`selectorsOf`, `lockedBy`), `src/service/edits/ops-goto.ts`, `src/service/edits/ops-replace.ts` · owner: backend-developer
**What:** on misnested markup (`<p><div>`, an `<a>` inside an `<a>`, an `<h1>` inside an `<h2>`) the browser moves elements, so the scanner's path and the frame's path differ and `lockedBy` can miss the lock: a Replace or a link can change a locked part. An extension of KI-213
**Who:** the OpenChamber user · **Seen:** visible (a locked part changed) · **Happens:** only on markup the browser repairs · **Effect:** a lock that does not hold there
**Why not fixed now:** it needs the lock anchors resolved in the frame, the fix KI-213 proposes
**Fix prompt:**
> With KI-213's fix (lock anchors resolved in the frame by text and tag first, then path), have the page send the locked parts it resolved, or resolve the anchors on the service by text and tag as `locateElement` does, and refuse a Replace or link whose target the scanner and the frame place differently. Test with `<p><div>Sign in</div></p>` under a lock on the div

### KI-230: The phone menu's Layers entry doesn't say whether the drawer is open
🟡 Nit · found 2026-12-21 (QA WP-C5b UI round 3) · `src/ui/components/kit.ts` (`MenuEntry`, `openMenu`), `src/ui/model/viewer-menu.ts` · owner: ui-ux-developer
**What:** in the phone's ⋯ menu, Layers is a plain `menuitem`: a screen reader hears "Layers" whether the drawer is open or not. References, Tweaks and the other drawer entries are the same: the kit's menu entries carry no checked or expanded state
**Who:** the OpenChamber user with a screen reader on a phone · **Seen:** heard only · **Happens:** opening the ⋯ menu while a drawer is open · **Effect:** they can't tell from the menu whether the drawer is open
**Why not fixed now:** it needs a checked state in the shared menu (a `menuitemcheckbox` with `aria-checked`) for every drawer entry, not one
**Fix prompt:**
> Add `checked?: boolean` to `MenuEntry` in `src/ui/components/kit.ts`; when it is set, `openMenu` draws the row as `role="menuitemcheckbox"` with `aria-checked`. In `viewerMenuEntries` pass `checked` for the Layers, References and Tweaks entries from the open drawer. Test in `test/ui/viewer-menu-model.test.ts`, and the role in `qa-6a-ui-r3-header.mjs`

### KI-231: On a tablet at 320 px a single page's tools row takes two lines
🔵 FYI · found 2026-12-21 (QA WP-C5b UI round 3) · `src/ui/wall/design-view.ts` (the rail's tools row), `src/ui/styles/canvas-layers.css` · owner: ui-ux-developer
**What:** under a coarse pointer the Layers icon and Find are 44 px targets, so at 320 px the design system chip, Layers and Find go to a second line under View and Comment (161 px header, 109 px at 480). Layers alone costs no row now that Find shares it (`qa-6a-ui-r3-header` checks the header with and without it)
**Who:** the OpenChamber user on a tablet with a narrow rail · **Seen:** visible · **Happens:** a single-page design on a 320 px rail with a finger · **Effect:** about 50 px less of the page
**Why not fixed now:** the row is shared with Find (WP-C6); moving the tools into the ⋯ menu under a coarse pointer at that width is a header decision for both
**Fix prompt:**
> In `design-view.ts`, when the rail is under 360 px and the pointer is coarse, put Layers and Find in the ⋯ menu (as on a phone, `layers: true` in `viewerMenuEntries`) instead of the tools row, and assert the header height in `qa-6a-ui-r3-header.mjs`

### KI-232: Your text is gone when the design is closed
🔵 FYI · found 2026-12-21 (QA WP-C5b UI round 3) · `src/ui/wall/feature-layers.ts` (`leftover`) · owner: ui-ux-developer
**What:** typed CSS the Code panel let go of (its rule changed, another part was picked, the drawer closed) waits in "Your text" until dismissed, but only while the design is open: leaving the design drops it with no word, as an unsaved draft in the panel always was
**Who:** the OpenChamber user who types CSS and leaves without saving · **Seen:** not shown · **Happens:** leaving the design with Your text or a draft · **Effect:** typed text lost
**Why not fixed now:** keeping it across designs needs a place to store drafts (the comment drafts' store is per pin), a larger change than this round
**Fix prompt:**
> Keep the Code drafts and Your text per design in the same session store the comment drafts use (`src/ui/model/comment-drafts.ts`), restore them when the design opens again, and say so in the panel ("Your text from before"). Test in a view-model test

### KI-233: Ctrl+F or Cmd+F does not open Find while a design frame has the keyboard
🟣 Minor · found 2026-12-21 (WP-C6 UI) · `src/ui/wall/feature-find.ts` (the key handler), `src/guest/bridge/**` (the forwarded keys) · owner: ui-ux-developer with backend-developer
**What:** the shortcut works anywhere in the host page, but a click inside a design frame gives that frame the keyboard, and the bridge forwards only a fixed set of keys to the page, so Ctrl+F or Cmd+F there reaches the browser instead of Find. The Find button works everywhere
**Who:** the OpenChamber user who reaches for the shortcut right after clicking on a design · **Seen:** visible (the browser's own find opens or nothing happens) · **Happens:** a design frame has the focus · **Effect:** one extra click on Find
**Why not fixed now:** the forwarded key set lives in `src/guest`, outside the UI lane
**Fix prompt:**
> Add Ctrl+F and Cmd+F to the keys the frame bridge forwards (`src/guest/bridge/`), with the usual `preventDefault` inside the frame, and let `feature-find.ts` take the forwarded key like the Layers shortcut does. Test: a scenario that clicks a design, presses Ctrl+F and expects the bar open

### KI-234: Layout guides have no keyboard shortcut
🔵 FYI · found 2026-12-21 (WP-C6 UI) · `src/ui/wall/feature-guides.ts` · owner: ui-ux-developer
**What:** guides are turned on and tuned from a board's ⋯ menu only (two steps). A Shift+G toggle was left out: the wall's key handling is shared and a key for one feature there needs the keyboard map decided first
**Who:** the OpenChamber user who toggles guides often · **Seen:** not shown · **Happens:** always · **Effect:** two presses instead of one key
**Why not fixed now:** the wall's key map is a shared decision, not one feature's
**Fix prompt:**
> Decide the key in the wall's shortcut list (`docs/SPEC.md` keyboard section), then call the guides toggle for the selected board from `input-controller.ts`. Keep the ⋯ entries

### KI-235: A line from a paused or still loading board leaves from the middle of the board
🔵 FYI · found 2026-12-21 (WP-C6 UI) · `src/ui/wall/links-layer.ts` · owner: ui-ux-developer
**What:** Show links finds where each linked part sits by asking its frame, so a board that is paused (the rail keeps only a few frames live) or not loaded yet has no part to ask: its lines leave from the middle of the board instead of the part. They move to the part when the frame loads
**Who:** the OpenChamber user with Show links on in the rail · **Seen:** visible · **Happens:** a board that is not live · **Effect:** a line starts in the wrong place until the board loads
**Why not fixed now:** the exact place needs the frame running; reading it from the source alone would mean laying the page out in the host, which the sandbox rules out
**Fix prompt:**
> Draw the line from the board's edge nearest the target instead of its middle while the frame is not live, and mark it dashed lighter, so it reads as "from this screen" rather than "from this part"

### KI-236: Play from here following a link is covered by view-model tests only
🔵 FYI · found 2026-12-21 (WP-C6 UI) · `test/ui/links-model.test.ts`, `src/ui/wall/wall.ts` (`playMove`) · owner: ui-ux-developer
**What:** the harness can press the ⋯ entry and checks the camera lands on the screen, but it cannot click a link inside a design frame, so the camera following a link in Play is proved by the `playMoveTarget` tests and not by a scenario
**Who:** a maintainer changing `playMove` · **Seen:** not shown · **Happens:** never at runtime · **Effect:** a regression there would show only in a folder install
**Why not fixed now:** it needs the frame bridge to accept a scripted click, which the harness has no way to send
**Fix prompt:**
> In a folder-installed smoke test, open a canvas with a `data-dc-goto` link, press Play from here and click the link: the camera should move to the target board and the frame should not swap. Add it to `documentation/smoke/`

### KI-237: The wall itself pans slowly at 120 screens when the CPU is slowed four times
🔵 FYI · found 2026-12-21 (WP-C6 UI) · `src/ui/wall/wall.ts`, `src/ui/wall/camera-controller.ts` · owner: ui-ux-developer
**What:** with 120 screens (81 boards drawn) and the CPU slowed four times, 90 wheel pans give a frame p95 of about 70 to 85 ms with Show links on or off. The lines add nothing to it (they are three SVG paths); the cost is the wall's own: every pan sets four custom properties on the stage (`--dc-grid-x` and the rest), which restyles every board
**Who:** the OpenChamber user on a slow machine with a very large wall · **Seen:** visible (choppy pan) · **Happens:** a canvas at its screen cap · **Effect:** a pan that is not smooth
**Why not fixed now:** it is the camera's design (Phase 4 C-1) and a change there touches every wall feature
**Fix prompt:**
> Move `--dc-grid-x`, `--dc-grid-y` and `--dc-grid` off the stage onto the grid layer's own element (or paint the grid on a canvas), so a pan changes one element's style, and re-measure with `canvas-links` (the 120 screen block prints both numbers)

### KI-238: Saving one of two drafts on rules of the same selector shows a false "Nothing was saved"
🟣 Minor · found 2026-12-21 (QA WP-C5b UI round 4) · `src/ui/wall/feature-layers.ts:633-641` (with `:752`) · owner: ui-ux-developer
**What:** the user types drafts in two rules of one selector in one file (for example `.lead` and `@media … .lead`), then saves the first. The save rewrites the file, so the second draft can no longer be proven unchanged, and the panel shows in red "This file changed while you were editing. Nothing was saved." under the rule that was just saved, at the same moment the banner says "Style rule updated…" with Undo. Nothing is lost (the second draft goes to Your text after Reload) but the message is false
**Who:** the user · **Seen:** visible, under the rule that was just saved
**Happens:** two drafts on two rules of one selector in one file, then Save the first · common when a selector has a rule inside `@media` · **Effect:** a red false "Nothing was saved" while the banner says the rule was updated; the second draft is safe
**Why not fixed now:** only the message is wrong; the save worked and the second draft goes to Your text after Reload
**Fix prompt:**
> In `src/ui/wall/feature-layers.ts`, when the only change since the last read is the panel's own Save (the response's new hash), take the new file as the base for the remaining drafts instead of marking them stale in `readCode`; or at least show the saved sentence for the piece that was saved. Add a test: two drafts on two rules of one selector in one file (a base rule and a rule inside `@media`), save the first, expect no "Nothing was saved" and the second draft kept in Your text after Reload. Run `npm run check`.

### KI-239: Reload and try again from the keyboard drops focus and Your text is not announced
🟣 Minor · found 2026-12-21 (QA WP-C5b UI round 4) · `src/ui/wall/code-panel.ts:221` and `:155-163` · owner: ui-ux-developer
**What:** pressing Reload and try again with the keyboard hides the button and focus falls to the page body; the Your text box that appears is not announced (its sentence is not a live region).
**Who:** keyboard and screen-reader users · **Seen:** keyboard focus is lost and nothing is announced
**Happens:** every Reload that gives text back to Your text · **Effect:** the user lands on the page body with no word that their text moved to Your text
**Why not fixed now:** found in the round 4 keyboard probe; the text is given back and can be copied
**Fix prompt:**
> In `src/ui/wall/code-panel.ts`, after a give-back focus the Your text box (or its Copy button), and put its sentence in a `role="status"` (the why line or the box's note), or both. Add a check to the live probe: press Reload and try again with the keyboard, expect `document.activeElement` in the Your text box or its Copy button and the sentence inside a live region. Run `npm run check`.

### KI-240: Undo of a Replace all can stop part way when edits.json was hand-edited
🟣 Minor · found 2026-12-21 (QA C6 round 2) · `src/service/edits/pipeline.ts:795-807`, `src/service/edits/execute.ts:195-213` · owner: backend-developer
**What:** an Undo of a Replace all checks each file's `afterSha` before it writes (`checkUndoGuards`), while the rebuilt file's hash (`beforeSha`) is checked only as each file is reversed (`reverseSplices`). If `.chamber/edits.json` was hand-edited between the Replace all and the Undo, a record that still validates can fail on the second of two files: the first file is already put back and the second is not. Without a hand-edit the record is consistent and the Undo is all or nothing.
**Who:** the OpenChamber user who hand-edits `.chamber/edits.json` between a Replace all and its Undo · **Seen:** visible: one screen is back and the other is not
**Happens:** hand-change a run's `removed` text in the Undo record of a Replace all over two or more files, then press Undo · rare (hand-edited service file only) · **Effect:** the error notice says "Something went wrong part way. The version 'Before your edits' holds everything as it was; restore it from Versions."; one screen's replaced text is back and the other's is not, and a second Undo refuses the record as stale
**Why not fixed now:** only reachable by hand-editing the service's own Undo record; no ordinary flow changes edits.json between the Replace and its Undo
**Fix prompt:**
> In `src/service/edits/pipeline.ts` `undo`, check every `splices` step's `beforeSha` against the rebuild `reverseSplices` would write during the precheck (dry-run each reverse step into memory) before the first write, so a hand-changed record is refused with no file changed; or roll the earlier reverse steps back when a later one fails. Add a test in `test/service/core/edits-replace.test.ts`: a Replace all over two screens, hand-change `removed` in the step undone second in `.chamber/edits.json`, press Undo, and assert both files are untouched and the Undo answers as before. Run `npm run check` and `npm run guest-check`.

### KI-241: Replace one place whose match spans more than 40,000 characters of source answers the budget sentence
🟣 Minor · found 2026-12-21 (QA C6 round 2) · `src/service/edits/ops-replace.ts:166-167` (`fileStep`) · owner: backend-developer
**What:** one stored Undo run may hold at most `UNDO_REMOVED_MAX` (40,000) characters of the raw text a place replaced. A Replace one place whose single match spans more than 40,000 characters of source (for example 5,000 characters written as long `&#…;` entities) is refused before anything is written, with "That’s too much text to undo in one step. Replace in fewer screens at a time, or replace one place at a time." The advice does not fit: the user asked for one place already, and replacing one place at a time cannot help.
**Who:** the OpenChamber user replacing text in entity-heavy markup · **Seen:** visible: the refusal sentence under the Find bar
**Happens:** Replace one place on a match whose raw source text is over 40,000 characters · rare · **Effect:** nothing is replaced, and the sentence suggests a step that cannot work
**Why not fixed now:** rare (entity-heavy text is the only way a 5,000-character match grows past 40,000 characters of source), and nothing is written
**Fix prompt:**
> In `src/service/edits/ops-replace.ts` `fileStep`, or in `replaceTextOp.plan` when `request.at` is set, refuse a run past `UNDO_REMOVED_MAX` with a sentence fitted to one place, for example "This place is too long to undo in one step. Ask the agent to change it." and add it to the `at` table in `documentation/specs/phase-4-c6-ui-contract.md`; keep the Replace all sentence as it is. Test in `test/service/core/edits-replace.test.ts`: a 5,000-character `find` on 5,000 `&#0000097;` entities (50,000 characters of raw source) through Replace one place is refused with the new sentence and the file is untouched. Run `npm run check` and `npm run guest-check`.

### KI-243: After a Replace press focus ends on the wall
🟣 Minor · found 2026-12-21 (QA C6 round 2) · `src/ui/wall/feature-find.ts` (`send`, `paint`) · owner: ui-ux-developer
**What:** after a Replace press the focus ends on the wall (`dc-wall`), so a keyboard user must Tab back to the Replace button or field for each press.
**Who:** keyboard users replacing one place at a time · **Seen:** the focus ring leaves the find card
**Happens:** every Replace press from the keyboard · **Effect:** one extra Tab trip per press
**Why not fixed now:** polish; the replace still works and the live region announces it
**Fix prompt:**
> After a Replace one or Replace all finishes, return focus to the button or field the user pressed it from. Add a check to `qa-c6r2-attacks`: press Replace with the keyboard and expect `document.activeElement` inside the find card. Run `npm run check` and `npm run guest-check`.

### KI-244: The generation guard in the source reads has no test
🟣 Minor · found 2026-12-21 (QA C6 round 2) · `src/ui/wall/source-reads.ts:39-42` (commit `4768bb2d`) · owner: backend-developer
**What:** a read that began before `clear` must not put its old text back in the cache; the `generation` guard does this and no test covers it.
**Who:** the OpenChamber user searching right after a Replace · **Seen:** a stale match list after a Replace if the guard were removed
**Happens:** only if the guard is changed by mistake · **Effect:** none today
**Why not fixed now:** the guard works; only the test is missing
**Fix prompt:**
> Add a unit test with a fake `store.loadSource`: a read that began before `clear` returns its text but does not cache it, and a newer read is never dropped. Run `npm run check`.

### KI-245: Layers and Code on a phone turned on its side are a full-screen sheet that covers the board
🟣 Minor · found 2026-12-21 (Browser test 6a, Find and Replace wave) · `src/ui/wall/feature-layers.ts`, `src/ui/wall/code-panel.ts`, `src/ui/styles/canvas-layers.css` · owner: ui-ux-developer
**What:** at 844 x 390 the Layers and Code sheet covers the whole board and only two or three rows show; picking a row cannot be seen on the board behind it.
**Who:** a phone user turning the phone on its side to pick a part or read the code · **Seen:** the board is hidden while the sheet is open
**Happens:** every Layers or Code open on a phone at a width above its height (667 x 375, 844 x 390, 932 x 430) · **Effect:** a pick cannot be checked on the board, and about two rows fit
**Why not fixed now:** the files were frozen after their QA rounds were used up; the Find card got its own landscape layout in the same wave and is the pattern to copy (two columns, a docked sheet, the message box giving way)
**Fix prompt:**
> Give the Layers and Code sheet a landscape layout like the Find card (`canvas-find.css`, the block under "A short window"): a docked panel on one side, two columns when 560 px wide or more, the rows in their own scroll box, the message box out of the way while it is open. Add a scenario `canvas-layers-landscape` with the real rectangles of the three sizes in `canvas-find-landscape.mjs`. Run `npm run check` and `npm run guest-check`.

### KI-246: The Look in select of the find card has no dropdown arrow
🟣 Minor (polish) · found 2026-12-21 (Browser test 6a, Find and Replace wave) · `src/ui/styles/canvas-find.css` (`.dc-find-scope`) · owner: ui-ux-developer
**What:** the "This wall" box looks like a text field: the kit input style takes the arrow off a native select and the card does not put one back. (Its height was 24 px on touch against 44 px for the buttons beside it; that is fixed.)
**Who:** anyone who has not tried tapping it · **Seen:** nothing says the box opens a list
**Happens:** every time the find card is open · **Effect:** people may not find This screen and All walls
**Why not fixed now:** adding an arrow to a native select is more than a line and the layers and code selects have the same look; best done once for all of them
**Fix prompt:**
> Add one shared select style in `src/ui/styles.css` (a chevron from `--oc-muted` on the right, room for it in the padding) for `.dc-find-scope`, `.dc-layers-screen`, `.dc-code-piece` and `.dc-crop-shape`. Check it in the visual scenarios `canvas-find` and `canvas-layers`, light and dark. Run `npm run check`.

### KI-247: Layers Hide shows only one part at a time and Lock clears the hide and its note
🟣 Minor · found 2026-12-21 (Browser test 6a, Find and Replace wave) · `src/ui/wall/feature-layers.ts`, `src/ui/model/layers-model.ts` · owner: ui-ux-developer
**What:** hiding a second part quietly shows the first one again, and Lock on a hidden part clears the hide and the note that said why.
**Who:** the OpenChamber user hiding several parts to look at one · **Seen:** a part comes back with no word
**Happens:** Hide on part B while part A is hidden; Lock on a hidden part · **Effect:** the user thinks A is still hidden, and loses the hide note after Lock
**Why not fixed now:** the Layers files were frozen after their QA rounds
**Fix prompt:**
> In `feature-layers.ts` keep a set of hidden parts, not one, and let Lock leave the hide as it is (a locked part can stay hidden). Add a check to `canvas-layers`: hide A, hide B, expect both hidden; lock A, expect A still hidden with its note. Run `npm run check`.

### KI-248: Replace all above 10,000 places stays on and the service refuses it
🟣 Minor (polish) · found 2026-12-21 (Browser test 6a, Find and Replace wave) · `src/ui/model/find-model.ts` (`replaceAllView`, `totalsOf`), `src/service/edits/ops-replace.ts:233` · owner: ui-ux-developer
**What:** the 10,000 places cap is checked per screen in the list (`capped`) and over the whole request in the service. With 5,000 places on each of three screens the button reads "Replace all (15,000)" and is on; pressing it sends the request and the service refuses it with "That's more than 10,000 places. Replace on fewer screens, or ask the agent." Nothing is written, so it is a late refusal, not a bug.
**Who:** the OpenChamber user with a very large text · **Seen:** the sentence shows after the press, not before
**Happens:** a search with more than 10,000 places over several screens · **Effect:** one wasted press, with a clear sentence
**Why not fixed now:** the refusal is correct and safe; turning the button off needs a total check against `FIND_MATCHES_MAX` in `replaceAllView` and the matching model test
**Fix prompt:**
> In `replaceAllView` (`find-model.ts`) turn Replace all off with the service's own sentence when `totals.places` is over `FIND_MATCHES_MAX`, and add the case to `test/ui/find-model.test.ts`. Run `npm run check`.

### KI-249: The rail 320 link picker opens over the comment card the pick came from
🟣 Minor · found 2026-12-21 (Browser test 6a, Find and Replace wave) · `src/ui/wall/feature-links.ts`, `src/ui/styles/canvas-links.css` · owner: ui-ux-developer
**What:** in the rail at 320 px the Link to... picker opens over the comment card that the pick opened and hides it.
**Who:** the OpenChamber user linking a part that has a comment · **Seen:** the card is gone behind the picker until the picker closes
**Happens:** rail 320, pick a part with a comment, then Link to... · **Effect:** the user loses sight of the comment while choosing the screen
**Why not fixed now:** found late in the browser test; the picker still works and closes back to the card
**Fix prompt:**
> In `feature-links.ts` place the picker so it does not cover the open comment card on a rail under 360 px (below the card, or close the card while the picker is open and bring it back after). Add a check to `canvas-links` at rail 320. Run `npm run check`.

### KI-250: The rail 320 Layers sheet covers 60% of the rail with a loose title gap and a small collapse arrow
🟣 Minor (polish) · found 2026-12-21 (Browser test 6a, Find and Replace wave) · `src/ui/wall/layers-panel.ts`, `src/ui/styles/canvas-layers.css` · owner: ui-ux-developer
**What:** in the rail at 320 px the Layers sheet covers about 60% of the rail and leaves about 200 px of wall; there is a 30 px gap between the title and the tabs; the collapse arrow is 28 px on touch.
**Who:** the OpenChamber user on a narrow rail · **Seen:** little wall is left to check a pick
**Happens:** rail 320, open Layers · **Effect:** a cramped wall and a small target
**Why not fixed now:** the Layers files were frozen after their QA rounds
**Fix prompt:**
> In `canvas-layers.css` tighten the title to tabs gap to the scale (`--dc-s2`), make the collapse arrow `var(--dc-touch)` on coarse pointers, and lower the sheet's share of the rail so the wall keeps about 280 px. Check `canvas-layers` at rail 320 and 480. Run `npm run check`.

### KI-251: The rail 320 Code panel in its stale state puts Save on a row of its own under Revert and Reload
🟣 Minor (polish) · found 2026-12-21 (Browser test 6a, Find and Replace wave) · `src/ui/wall/code-panel.ts`, `src/ui/styles/canvas-layers.css` · owner: ui-ux-developer
**What:** when the file changed under the panel, the three buttons do not fit one row at 320 px, and Save drops to a row of its own under Revert and Reload.
**Who:** the OpenChamber user who has the Code panel open while the agent writes · **Seen:** Save is away from the other two buttons
**Happens:** rail 320, Code panel, the file changes · **Effect:** the main button is easy to miss
**Why not fixed now:** the Code files were frozen after their QA rounds
**Fix prompt:**
> In `code-panel.ts` keep Save first on its own full-width row on a rail under 360 px, with Revert and Reload side by side under it, and say so in the `canvas-code` scenario at rail 320. Run `npm run check`.

### KI-252: The find card at 1024 x 768 shows one result row
🟣 Minor (polish) · found 2026-12-21 (Browser test 6a, Find and Replace wave) · `src/ui/styles/canvas-find.css` (`.dc-find-list`) · owner: ui-ux-developer
**What:** on a tablet 1024 x 768 the list is capped at `min(252px, 34vh)`, but the card above it is tall with the touch sizes, so only one result row shows before the list scrolls.
**Who:** a tablet user · **Seen:** one result at a time
**Happens:** a tablet in landscape or portrait with Find open · **Effect:** scrolling for every result
**Why not fixed now:** the card sits inside the wall there; a layout like the phone on its side would fit better and needs a look at the whole tablet range
**Fix prompt:**
> In `canvas-find.css` let the list take the card's remaining height on a coarse pointer (`flex: 1 1 0`, `max-height: none`, a minimum of three rows) and cap the card to the stage. Check at 1024 x 768 and 768 x 1024 in `canvas-find`. Run `npm run check`.

### KI-253: The rail 320 find card covers the whole wall so Replace is done blind
🟣 Minor · found 2026-12-21 (Browser test 6a, Find and Replace wave) · `src/ui/styles/canvas-find.css`, `src/ui/wall/feature-find.ts` · owner: ui-ux-developer
**What:** in the rail at 320 px the card fills the stage, so the wall behind it cannot be seen while the user steps through places or presses Replace.
**Who:** the OpenChamber user replacing text from the rail · **Seen:** the changed text on the board is out of sight
**Happens:** rail 320, Find open, Replace · **Effect:** the user sees only the card's own notice
**Why not fixed now:** a rail has no room for a card and the wall side by side; the full-screen page has both
**Fix prompt:**
> Let the card fold to its head and fields (results hidden) on a rail under 360 px after a Replace, or add a "Show wall" toggle that lowers the card for a moment. Check it in `canvas-find` at rail 320. Run `npm run check`.

### KI-254: A keyboard Undo does not clear the Undo on the find card's Replace notice
🟣 Minor · found 2026-12-21 (Browser test 6a, Find and Replace wave) · `src/ui/wall/feature-find.ts` (`toasts`) · owner: ui-ux-developer
**What:** the Replace notice now lives in a strip of the find card's own, so Ctrl or Cmd+Z, which shows "Undone" in the view's notices region, leaves the strip's Undo on screen for the rest of its thirty seconds. Pressing it asks the service for an edit that is already undone and shows its sentence in an error notice.
**Who:** a user who undoes with the keyboard right after a Replace · **Seen:** a second Undo that cannot work
**Happens:** Replace, then Ctrl or Cmd+Z, then the strip's Undo within thirty seconds · **Effect:** one error notice that says the edit cannot be undone
**Why not fixed now:** nothing is lost: the service refuses the stale Undo and says so
**Fix prompt:**
> In `feature-find.ts` clear the strip (`toasts.setTransient('edit', null)`) when the view's undo slot is used (`undoSlot.key`), or watch the edit notice region for "Undone". Add a check to `canvas-replace-stable`: Replace, Ctrl+Z, expect the strip empty. Run `npm run check`.

### KI-255: On a side panel 320 wide and about 500 high the strip that says what a Replace did lies over the Replace button
🟣 Minor · found 2026-12-21 (Browser test 6a, round 4) · `src/ui/styles/canvas-find.css:276-299` · owner: ui-ux-developer
**What:** the strip sits at the foot of the wall. In a side panel 320 px wide and about 500 px high the find card reaches down to the foot too, so after the first Replace the strip covers the card's Replace button.
**Who:** the OpenChamber user replacing text one place at a time in a short, narrow side panel · **Seen:** the button is under the notice
**Happens:** side panel about 320 x 500, Find, press Replace once · edge case · **Effect:** a second press lands on the strip, or on its Undo; the strip has no Close button, so the user waits thirty seconds or makes the panel taller
**Why not fixed now:** the panel is rarely that short, and the edit itself is right
**Fix prompt:**
> In `canvas-find.css` keep the find strip off the card's buttons in a side panel under 360 px wide and about 560 px high: end the card above the strip's height, or put the strip over the card's results. The card must still not move after a Replace. Add the size 320 x 500 to `canvas-replace-stable`: two presses at one point make two replacements. Run `npm run check`.

### KI-256: On a 480 x 440 panel the strip that says what a Replace did is behind the find card
🟣 Minor · found 2026-12-21 (Browser test 6a, round 4) · `src/ui/styles/canvas-find.css:365-399` · owner: ui-ux-developer
**What:** under 480 px high and wider than tall the card is a sheet over the view, and under 560 px wide it takes the full width. The strip keeps its place at the left foot, which is then behind the sheet.
**Who:** the OpenChamber user replacing text in a small, low panel · **Seen:** no notice and no Undo button after a Replace
**Happens:** a panel of 480 x 440, Find, Replace · edge case · **Effect:** the user can't see that it worked and can't press Undo there; Ctrl or Cmd+Z still works
**Why not fixed now:** the size is rare and the keyboard Undo works
**Fix prompt:**
> In `canvas-find.css`, inside the `max-width: 559.98px` part of the short window rules, give the strip a place in front of the card (above it, or its own line at the foot of the sheet with the sheet ending above it) without moving the card's controls. Add 480 x 440 to `canvas-find-landscape`: the strip's Undo is the element at its own middle. Run `npm run check`.

### KI-257: The strip that says what a Replace did covers the foot of the minimap and the last result rows for thirty seconds
🟣 Minor (polish) · found 2026-12-21 (Browser test 6a, round 4) · `src/ui/styles/canvas-find.css:276-299`, `src/ui/styles/free-canvas.css:234` · owner: ui-ux-developer
**What:** the strip and the minimap share the bottom right corner of the wall, and the strip is in front. It also lies over the last rows of a long result list. It stays for thirty seconds.
**Who:** the OpenChamber user who goes on working right after a Replace · **Seen:** the lower part of the minimap and the last results are hidden
**Happens:** every Replace with the minimap on, or with a result list that reaches the foot of the wall · common · **Effect:** the user waits up to thirty seconds to reach what is under it
**Why not fixed now:** the strip goes by itself, and moving it is a layout choice for the whole foot of the wall
**Fix prompt:**
> Put the find strip where it covers neither the minimap nor the card (the bottom left of the wall on the full-screen page), and give the result list room for it where the card reaches the foot. The card must not move after a Replace. Check `canvas-replace-stable` and `canvas-find` on the page at 1400 and the rail at 320 and 480. Run `npm run check`.

### KI-258: A picture or video slot's button says "Replace picture", never "Fill slot" and its name
🟣 Minor · found 2026-12-21 (Browser test 6a, round 4) · `src/ui/wall/feature-layers.ts:1007`, `src/ui/model/media-model.ts:81` · owner: ui-ux-developer
**What:** the toolbar can say "Fill slot hero" for a part marked `data-dc-slot="hero"`, but the caller always passes `null` as the slot's name, so it says "Replace picture" or "Replace video".
**Who:** the OpenChamber user filling the slots an agent left · **Seen:** nothing on the toolbar says the part is a slot or which one
**Happens:** every press on a slot · common · **Effect:** the user can't tell a slot from a finished picture; filling it works the same
**Why not fixed now:** only the label is wrong; the Layers list does show the slot's name
**Fix prompt:**
> In `feature-layers.ts` `replaceLabel`, pass the slot's name to `mediaTargetOf`: read it from the picked part's row in the source tree (`row.slot`), or null when the tree isn't read yet. The name is agent text: clean it with `stripDisplayControls` and cut it to a short length. Add a model test and a check in `canvas-media` that a slot's button says "Fill slot hero" and a plain picture's says "Replace picture". Run `npm run check`.

### KI-259: Clicking a picture shows a greyed Edit text with a line about text that can't be found
🟣 Minor · found 2026-12-21 (Browser test 6a, round 4) · `src/ui/wall/feature-edit-text.ts:99`, `src/ui/model/edit-text-model.ts` · owner: ui-ux-developer
**What:** the toolbar offers Edit text for every part. A picture or video has no text, so the button is grey and the line under it says its text can't be found in the file, as if something had gone wrong.
**Who:** the OpenChamber user who clicks a picture to replace or crop it · **Seen:** a grey button and a sentence that doesn't fit a picture
**Happens:** every press on a picture or video · common · **Effect:** the toolbar reads like an error although Replace and Crop beside it work
**Why not fixed now:** nothing is blocked
**Fix prompt:**
> On a picture or video (`mediaTargetOf` is not null) leave Edit text and its reason line off the selection toolbar, on every surface that shows Replace; on a phone keep today's toolbar. Every other part keeps its button and reason. Add a check to `canvas-media`: a picture's toolbar has Replace and Crop, no Edit text and no reason line. Run `npm run check`.

### KI-260: In Present, a video whose controls the design wrote keeps the arrows and Esc after a press on it
🟣 Minor · found 2026-12-21 (video controls fix, 6a) · `src/guest/bridge/video-controls.ts` (`release`) · owner: backend-developer
**What:** Chrome gives the keys to the player's own button after a mouse press and tells the page nothing about them. The bridge hands the focus back for videos it gave controls to, but leaves a video the design wrote with `controls` as it is.
**Who:** someone presenting a design with such a video by keyboard · **Seen:** the arrows and Esc do nothing until they click elsewhere
**Happens:** Present, press play on the video, then an arrow key · edge case · **Effect:** they click beside the video, or use the bar's own buttons
**Why not fixed now:** a video with written controls was to keep behaving as written
**Fix prompt:**
> In `video-controls.ts` let `release` also act on a video with written `controls` while the frame is in Present (not in Play). Focus that came by keyboard stays. Extend `test/e2e/video-controls.test.ts`: after a mouse press on the `written` video's play button, ArrowRight and Escape reach the stage. Run the four gates.

### KI-261: In Present, the arrows and Esc stay with the player after its ⋮ button, or after Enter on its play button
🟣 Minor · found 2026-12-22 (QA of the video controls, 6a) · `src/guest/bridge/video-controls.ts` (`release`) · owner: backend-developer
**What:** the bridge hands the keys back to the stage when the player has done what a mouse press asked (play, pause, seek, volume). The ⋮ button only opens a menu, which tells the page nothing, and focus that came by keyboard is left where the user put it. Chrome keeps every key pressed on those buttons from the page.
**Who:** someone presenting a design with a video · **Seen:** the arrows and Esc do nothing
**Happens:** Present, press ⋮ on the player, then an arrow; or Tab to play, Enter, then an arrow · edge case · **Effect:** they click beside the video, press Tab until focus leaves the player, or use the bar's own buttons
**Why not fixed now:** taking focus away while the ⋮ menu is open would close it, and taking it from a keyboard user would lose their place
**Fix prompt:**
> In `video-controls.ts`, while the frame is in Present: after a pointer took focus into a player, hand it back when the pointer next moves off that video (the ⋮ menu is closed or out of use by then). Leave focus that came by Tab, and say in `documentation/features/hand-styling.md` that Tab leaves the player. Extend `test/e2e/video-controls.test.ts` ("which presses on the player keep the keys"): after ⋮ and a move off the video, ArrowRight and Escape reach the stage, and the menu still opens and works. Run the four gates.

### KI-263: The Code panel cannot save a rule that already holds `!important`, `env()` or a web address
🟣 Minor · found 2026-12-22 (review of 6a) · `src/ui/model/code-model.ts` (`checkText`), `src/shared/css-safe.ts` (`parseDeclarations`) · owner: backend-developer
**What:** both check the whole text strictly, so a declaration the rule already had on disk is refused like a new one.
**Who:** someone editing a rule the agent wrote with one of these · **Seen:** Save is off and a sentence names the line
**Happens:** change any other line of such a rule · edge case · **Effect:** they remove the old declaration or ask the agent
**Why not fixed now:** telling old declarations from new ones has to be done by the service, against what it reads itself
**Fix prompt:**
> Accept declarations identical to ones already in the rule on disk (the service compares with the file it read itself, never with what the page says), and keep the strict checks for new or changed ones. `checkText` in `src/ui/model/code-model.ts` must let the same ones through, or Save stays off. Write the failing service test first. Run `npm run typecheck`, `npm run build`, `npm test`, `npm run guest-check`.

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

### KI-330: Tapping x on the ask box chip on a short screen closes the message box mid message
🟣 Minor · found 2026-12-21 · `src/ui/components/ask-bar.ts` (`clearChip`) · owner: ui-ux-developer
**What:** on a short screen (a phone held sideways) the ask box stays open while it has the focus. Tapping the x on the attached element chip hides the chip and drops the focus from the box, so the message box slides closed while the user is in the middle of a message. The text typed so far is kept.
**Who:** someone writing a message with an element attached on a short screen · **Seen:** visible: the box closes under their hands
**Happens:** tapping the x on the chip in the landscape ask box · **Effect:** the message is not lost, but the box has to be opened again to carry on
**Why not fixed now:** polish found in browser testing; the text is kept and nothing is sent
**Fix prompt:**
> In `src/ui/components/ask-bar.ts` `clearChip`, when the focus was on the chip’s x button, keep the focus in the text field (`area`) so the ask box stays open. Add the check to `test/ui/visual/scenarios/whiteboard-landscape.mjs`: with a chip attached and a message typed, click the x and assert the box is still in view and the typed text is kept.

### KI-331: On the phone full screen page held sideways the bottom inset is counted twice
🟣 Minor · found 2026-12-21 · `src/ui/styles/whiteboard-short.css` · owner: ui-ux-developer
**What:** on the phone full screen page (`data-variant='phone-page'`) held sideways, the page already pads its bottom by the home indicator’s inset (`--dc-inset-bottom`, in `src/ui/styles.css`), and the short-window whiteboard dock and stage chrome add the same inset again, leaving 42 px empty for a 21 px inset.
**Who:** someone using a whiteboard on the phone full screen page in landscape on a phone with a home indicator · **Seen:** visible: an empty band under the tools twice the inset
**Happens:** the phone full screen page held sideways (window height 480 px or less, landscape) · **Effect:** the board loses 21 px of height
**Why not fixed now:** polish found in browser testing; nothing is covered or unusable
**Fix prompt:**
> In `src/ui/styles/whiteboard-short.css` use 0 for the inset in `--dc-wb-dock` and the stage chrome’s `padding-bottom` under `[data-dc-form='phone'] .dc-app[data-variant='phone-page']`, keeping `var(--dc-inset-bottom, 0px)` for the rail. Check in `whiteboard-landscape.mjs` on the phone page that the gap under the tool strip matches the inset once, not twice.

### KI-332: On an 800 x 420 desktop page the zoom control overlaps the end of Ask
🟣 Minor · found 2026-12-21 · `src/ui/styles/whiteboard-short.css` (`--dc-wb-zoom-room`) · owner: ui-ux-developer
**What:** on a short wide desktop window (800 x 420) the full-screen page’s docked tool strip keeps 9rem for the zoom control at its right end, which is not enough, so the zoom control covers the right end of the Ask button.
**Who:** someone using a whiteboard on a short desktop window · **Seen:** visible: the end of Ask is under the zoom control
**Happens:** the whiteboard page at 800 x 420 · **Effect:** part of the Ask button is hidden; the tools before it still work
**Why not fixed now:** polish found in browser testing; the keyboard shortcut and the rest of the button still work
**Fix prompt:**
> In `src/ui/styles/whiteboard-short.css` set `--dc-wb-zoom-room` to at least `11.5rem` for the page layout (`.dc-wb-frame[data-layout='page']`, inside the short-window media query). Check in `whiteboard-landscape.mjs` at 800 x 420 that the zoom control’s left edge sits clear of the Ask button’s right edge.

### KI-333: The emoji picker is left off screen after rotating twice with it open
🟣 Minor · found 2026-12-21 · `src/ui/whiteboard/chrome/toolbar.ts` (`build`), `src/ui/whiteboard/tools/emoji-picker.ts` · owner: ui-ux-developer
**What:** with the emoji picker open, rotating the device twice changes the toolbar plan, so `build()` replaces the Insert button the picker is anchored to. The picker stays where the old button was, which after the second rotation is off screen.
**Who:** someone picking an emoji on a phone who rotates the phone twice · **Seen:** visible: the picker is gone from the screen but is still open
**Happens:** opening the emoji picker and rotating twice · **Effect:** the picker cannot be reached until it is closed
**Why not fixed now:** polish found in browser testing; closing and opening the picker again works
**Fix prompt:**
> In `src/ui/whiteboard/chrome/toolbar.ts` `build()`, when the Insert button is replaced while the emoji picker is open, re-anchor the picker to the new Insert button (or close it). Add the check to the emoji scenario: open the picker, rotate twice, and assert the picker is either closed or fully inside the window.

### KI-334: A restore on macOS can delete a file it has just written
🟣 Minor · found 2026-12-21 · `src/service/versions-index.ts:57` (`relsToRemoveOnRestore`) · owner: backend-developer
**What:** macOS treats two names as one file when they differ only by Unicode form (é stored as one character or two) or by `ß` and `SS`. The restore compares names in lower case only, so it writes the version’s file and then deletes it under the other spelling.
**Who:** someone on macOS restoring a version after such a rename · **Seen:** visible: the file is missing after the restore
**Happens:** restoring across a rename of that kind, rare · **Effect:** the file is gone from the design; the restore point taken just before still holds it
**Why not fixed now:** needs an unusual rename; the fix touches what a restore deletes and needs a test on a Mac
**Fix prompt:**
> In the restore’s delete loop (`src/service/versions.ts`, after `relsToRemoveOnRestore`), before removing a file, skip it when it has the same device and inode as a file this restore has just written and the folder lists only one of the two names, so they are one file and not two links. Still delete a hard-linked duplicate that stands under another name. Test both on macOS: a `ß` to `SS` rename, and two hard links where only one is in the version.

### KI-335: Restore says a picture "couldn't be brought back" when only its letter case changed
🟣 Minor · found 2026-12-21 · `src/service/versions.ts` (`restoreNow`, `missing`) · owner: backend-developer
**What:** on Windows and macOS, a large picture or video that the version keeps by reference is counted as missing when only the letter case of its name changed. The restore then gives it its old name, so it is there after all.
**Who:** someone on Windows or macOS restoring a board with large media · **Seen:** visible: a wrong message after the restore
**Happens:** restoring after a case-only rename of a picture kept by reference, rare · **Effect:** the message says it couldn’t be brought back although it was
**Why not fixed now:** only the message is wrong, and a picture is kept by reference only when it could not be cloned, linked or copied
**Fix prompt:**
> In `restoreNow` in `src/service/versions.ts`, after the letter case renames, drop from `missing` any file the folder now lists under its exact name (use a fresh `createDiskNames`, the first one caches listings) whose current hash is the version’s. Add a test with `mediaOps` that refuses clone and link.

### KI-336: A design that names `logo.PNG` for `logo.png` breaks once exported to a Linux host, with no warning
🟣 Minor · found 2026-12-21 · `src/service/check/static.ts` · owner: backend-developer
**What:** Windows and macOS ignore letter case, so an HTML design that names a file in other letters shows it correctly there. A Linux web host does not, and no design check says so.
**Who:** someone on Windows or macOS who exports a design and puts it on a web server · **Seen:** silent until the exported design is online
**Happens:** an agent writes a file name in the wrong case, edge case · **Effect:** the picture or stylesheet is missing on the hosted page
**Why not fixed now:** older behaviour of the design check, outside this change
**Fix prompt:**
> Add a letter case finding to the design check in `src/service/check/static.ts`: for every local file a page names, ask `createLetterCase` (`src/service/whiteboard/letter-case.ts`) and report `case` with the name as written and the name on disk. Test it with an injected `ReadNames` so it runs on Linux.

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
**What:** the agent's `dc check` and `dc look` bundle in their own process, where no part picture provider is registered (only `registerDataRoutes` in the service registers one), so an `<img data-dc-part>` stays as written and shows as an empty image with its alt text in the agent's pictures. A data part on a whiteboard shows as a box with its name there, for the same reason.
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
🟣 Minor · found 2026-12-21 · `src/service/data/export-kinds.ts` (`runSnapshot`) · owner: backend-developer, ui-ux-developer
**What:** AD-D19 allows a snapshot that carries its rows and a small script so its filters still work. WP-D8 built the static variant: the dashboard and every story step drawn once as script-free HTML, with no rows in the file. There is no snapshot script in the source or the build.
**Who:** someone who sends the snapshot to a colleague who wants to change a filter · **Seen:** the numbers as the page showed them, nothing to click
**Happens:** every snapshot · **Effect:** the reader sees the page's default view and story only
**Why not fixed now:** filters ship with Phase 5, so there is nothing yet for an interactive snapshot to change; the build plan's acceptance asks for no script
**Fix prompt:**
> When Phase 5 ships filters: add `src/ui/data/snapshot/main.ts`, built as an IIFE (esbuild entry in `scripts/build.mjs`, main agent) that reads one `<script type="application/json" id="dc-snapshot">` block and redraws with `planDataView` and the shared query layer. In `src/service/data/export-kinds.ts`, write the rows as JSON with `<`, `>`, `&`, U+2028 and U+2029 escaped as `\u` sequences, inline the bundle, and set a CSP of `default-src 'none'; script-src 'sha256-<hash of the bundle>'; style-src 'unsafe-inline'`. Keep the 30 MB cap (`DATA_SNAPSHOT_BYTES_MAX`) by leaving rows out with a sentence. Tests in `test/service/export/data-export.test.ts`: a cell of `</script><script>alert(1)</script>` stays inside the JSON block; no `src`, `href` or `url(` anywhere. Mutation: drop the `<` escape and the test goes red. Gates: `npm run check`, `npm run guest-check`.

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

### KI-426: A timer started in one open copy of a board is forgotten when another copy starts one
🟣 Minor · found 2026-12-22 · `src/ui/whiteboard/widgets/widgets.ts` (`save`, the one read of storage in `createWidgets`) · owner: ui-ux-developer
**What:** each open board reads its stored countdowns once, when it opens, and every start, pause or reset writes its whole list back. With the same board open twice (the rail and the full page), the second one writes a list without the first one's timer.
**Who:** someone with one board open in the rail and the page, running two timers · **Seen:** silent until the board is opened again
**Happens:** start a timer in one, then another timer in the other, then close and reopen the board · rare · **Effect:** the first timer is back at its full length; it runs right while its own view stays open
**Why not fixed now:** found by the WP-W8 QA; it needs two copies of one board and two timers
**Fix prompt:**
> In `src/ui/whiteboard/widgets/widgets.ts`, make a start, pause or reset read the stored list again (`readTimers(await deps.storage.get(key))`), change only its own widget's entry and write that. Chain the saves on one promise so two quick presses keep their order; a failed read or write still leaves the timer running here. Test with a fake storage shared by two stores: a timer started in each leaves both entries. Gates: `npm run typecheck`, `npm run build`, `npm test`.

### KI-427: A copied counter can count the agent's section when both took the same id at once
🟣 Minor · found 2026-12-22 · `src/shared/board/rebase.ts` (`rebase`, the `add` case) · owner: backend-developer
**What:** a merge gives an added item a new id when the other side took that id, and changes the references in the ops after it only. A counter that sits behind its section in the stack is added before it, so it keeps the old id, which is now the other side's section.
**Who:** someone who copies a section with a counter that lies behind it · **Seen:** the copy's caption names the other section, or its count is wrong
**Happens:** the counter is lower in the stack than the section, and the agent or another open copy of the board adds a section under the same new id before the copy is saved · rare · **Effect:** the copied counter counts the wrong section until Count in is set again
**Why not fixed now:** found by the second QA of the widgets; it needs a clash of ids within the save delay, and Count in puts it right
**Fix prompt:**
> In `rebase` in `src/shared/board/rebase.ts`, an op kept earlier in the same transaction must follow a rename made later in it (work out the renames of a transaction's adds before applying its first op, or apply a corrected `set` for the kept adds that name the old id). Connectors that lie below their items go the same way. Remove the `todo` from the KI-427 test in `test/guest/whiteboard/qa-p7u2-counter-merge.test.ts`. Gates: `npm run typecheck`, `npm run build`, `npm test`.

### KI-428: Undo loses the step that added a section when a merge renamed the section
🟣 Minor · found 2026-12-22 · `src/guest/whiteboard/doc.ts` (`merge`, `foreign`) · owner: backend-developer
**What:** when a merge renames a section the user just added, everything in it changes its `in` (or a counter its `section`) to the new name. That reads as the other side's change, so the user's own step is dropped from Undo.
**Who:** someone who duplicates or pastes a section with things in it while the agent adds a section · **Seen:** Undo skips the paste or is greyed out
**Happens:** both sides take the same new id before the copy is saved · rare · **Effect:** the copy has to be deleted by hand; nothing is lost
**Why not fixed now:** older than the widgets (the same with a plain note in a section); found by their second QA
**Fix prompt:**
> In `merge` in `src/guest/whiteboard/doc.ts`, leave out of `foreign` an item whose only change is a reference the merge renamed: compare `board` with `before` after `result.renamed` is applied to its ids and references. Remove the `todo` from the KI-428 test in `test/guest/whiteboard/qa-p7u2-counter-merge.test.ts`. Gates: `npm run typecheck`, `npm run build`, `npm test`.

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

### KI-454: The New design dialog opens with focus on the page behind it at 320 px
🟣 Minor · found 2026-12-22 · `src/ui/components/kit.ts` (`openSheet`, the first control that takes focus) · owner: ui-ux-developer
**What:** on a 320 px rail the Canvas and Page tabs turn into a select and the tab strip is hidden. `openSheet` still picks the first tab as the control to focus, because it only looks at the button's own `hidden`, so the call does nothing and focus stays on the page body. Older than the motion pass.
**Who:** someone using the keyboard or a screen reader on a narrow rail · **Seen:** no focus ring in the dialog, and the dialog is not announced
**Happens:** New, then Canvas at 320 px · common there · **Effect:** one Tab press moves into the dialog; Escape still closes it
**Why not fixed now:** not from the motion change; one key press gets past it
**Fix prompt:**
> In `openSheet` (`src/ui/components/kit.ts`), pick the first control that is drawn (`node.getClientRects().length > 0`) as well as not hidden and not disabled. In the harness scenario `qa-p7m-attack`, take the `width !== 320` guard off the focus check. Gates: `npm run check`, `npm run guest-check`.

### KI-456: An SVG export of a board with many SVG pictures takes minutes
🟣 Minor · found 2026-12-22 · `src/service/whiteboard/export/svg-pictures.ts` (`svgPictureDrawer`), `src/service/check/render.ts` (`SETTLE_EXPRESSION`) · owner: backend-developer
**What:** each SVG picture is drawn as its own page, and every page waits a fixed 400 ms to settle, so each adds about 0.54 s: 10 pictures 6 s, 50 pictures 27 s, 150 pictures 82 s. The same board's PNG takes 1 s, and the SVG file was made in under a second before pictures were drawn.
**Who:** someone exporting an SVG of a board full of SVG icons · **Seen:** the progress line counts "Drawing 12 of 150 pictures"
**Happens:** a board with dozens of different SVG files · edge case · **Effect:** a long wait, and other exports wait behind it; a slow computer with several hundred pictures can reach the 10 minute limit, and the rest become grey boxes the notice counts
**Why not fixed now:** the file comes out right, the progress shows and it can be cancelled
**Fix prompt:**
> In `src/service/whiteboard/export/svg-pictures.ts`, make drawing many small SVG pictures faster without changing what is drawn. The cheapest way is a shorter settle for these documents (our own page with one `<img>`, no fonts of its own: the load event already waits for the picture), as an option on `PlannedArtboard` read in `src/service/check/render.ts`; every other render keeps its 400 ms. Keep one picture per page, so one that hangs costs only itself. Test: the option is only sent by the SVG drawer. `test/service/export/board-export-svg.e2e.test.ts` still passes, and 50 icons take under 10 s. Gates: `npm run check`, `npm run guest-check`.

### KI-457: A very small SVG picture with a fractional size gets thin empty bands in an exported SVG
🟣 Minor · found 2026-12-22 · `src/service/whiteboard/export/svg-pictures.ts` (`FIT_SOURCE`) · owner: backend-developer
**What:** the picture is sized by `naturalWidth` and `naturalHeight`, which are whole numbers. An SVG of 9.6 x 4.3 px becomes 10 x 4, its shape no longer matches its `viewBox`, and the browser adds bands: that one is drawn about 11% too narrow. At 24.5 x 7.3 it is about 6%; at 120.5 x 30.4 about 1%.
**Who:** someone exporting a board with a small logo or rule whose size isn't a whole number · **Seen:** the picture is slightly narrower or shorter than on the board
**Happens:** an SVG file with a fractional `width` or `height` of a few px and a `viewBox` · rare · **Effect:** empty bands at two edges
**Why not fixed now:** only very small sizes show it; PNG and PDF exports are right
**Fix prompt:**
> In `FIT_SOURCE` in `src/service/whiteboard/export/svg-pictures.ts`, take the size from `img.getBoundingClientRect()` before any style is set (it keeps the fraction: 9.578 x 4.3125), not from `naturalWidth` and `naturalHeight`; keep the `naturalWidth > 0` check as the test of a loaded picture. Test in `test/service/export/board-export-svg.e2e.test.ts`: `width="0.1in" height="0.045in" viewBox="0 0 100 45"` filled with one colour in a 200 x 90 box has that colour at its left and right edges. Gates: `npm run check`, `npm run guest-check`.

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

### KI-472: In a narrow panel the top row's title can cover a note placed above it
🟣 Minor · found 2026-12-22 · `src/ui/wall/board-set.ts:471` (`placeHead`) · owner: ui-ux-developer
**What:** the top row's title may use all the free space above the row, and that space is judged from the boards only. A note sitting there is not counted, so zoomed far out the title is drawn over it.
**Who:** people looking at a canvas in the side panel, with a note above a titled first row · **Seen:** visible
**Happens:** a six-step flow with a note 520 px above it, at Fit in a 480 px panel, or two to four presses of + at 320 px · **Effect:** the title and the tiny note overlap; zooming in separates them. The full page is fine
**Why not fixed now:** the note is too small to read at those zooms; found in the QA of the last PR 5 changes
**Fix prompt:**
> In `placeHead` (`src/ui/wall/board-set.ts`) take the notes' boxes (`arrangement.placement.notes`) into account for the top row: when a note lies above the row and within the title's width, keep the room under that note, not the whole space up to the wall's edge. `DC_QA_NOTES=1 DC_QA_ONLY=head node test/ui/visual/shoot.mjs qa-p5last --out <folder>` is red today and must be green; then drop the `NOTES` switch from the scenario. Run `npm run check` and `npm run guest-check`.

### KI-475: A Code panel Undo right after Save leaves the undone text in the box under "Saved."
🟣 Minor · found 2026-12-22 · `src/ui/wall/feature-layers.ts` (`saveCode`) · owner: ui-ux-developer
**What:** after `applyEdit`, `saveCode` clears the typed drafts and marks the panel saved, then `readCode` reads the part and its files again. An Undo pressed in the gap before that first re-read finishes (about 0.4 s) reverts the file, but the read in flight still returns the saved text, which matches the box, so nothing resets it and the note stays "Saved."
**Who:** someone editing a rule in the Code panel and undoing the save right away · **Seen:** visible: the box shows the text that was undone while the note says "Saved."
**Happens:** Save is pressed and Undo is pressed within about 0.4 s, before the first re-read finishes · rare · **Effect:** the box and the file disagree until something reads the file again; typing and saving again would write the undone text back
**Why not fixed now:** narrow timing gap; the file holds the old rule, only the box text and note are stale
**Fix prompt:**
> In `src/ui/wall/feature-layers.ts` `saveCode`, after a successful Save compare the re-read text with the `text` that was sent: when they differ, reset the box (bump `current.resetKey`, clear `current.saved`) and paint; when they are equal, leave it alone so the caret stays where it was. Add a case to `test/ui/visual/scenarios/canvas-live.mjs`: after Save, press Undo before the panel's re-read finishes and expect the box to hold the old rule with no "Saved." note. Run `npm run check`.

### KI-476: A pasted diagram can land on a two-sided or downward mind map
🟣 Minor · found 2026-12-22 · `src/shared/board/import/index.ts` (`extentOf`) · owner: backend-developer
**What:** `extentOf` measures every mind map with `layoutMap(root, {})`, the default right-hand layout, whatever the map's own `layout`, `free` and `topicShape` say. A map that opens to both sides or downwards is judged smaller than it is drawn.
**Who:** end user importing or pasting a diagram onto a board · **Seen:** visible: the new items overlap the map
**Happens:** the page has a two-sided or downward mind map that reaches lower or further left than the right-hand layout would · uncommon · **Effect:** the pasted diagram lands on top of part of the map and has to be moved
**Why not fixed now:** nothing is lost and Undo or a drag puts it right; found in the PR 7 review
**Fix prompt:**
> In `src/shared/board/import/index.ts` `extentOf`, lay the map out with its own settings, as `mapFrame` in `src/shared/board/placement.ts` does (`layout`, `free`, `topicShape`); share that code instead of copying it. Test beside the import tests: a page with a downward map, import a diagram, and no new item's box overlaps the map as `placement.ts` measures it. Run the four gates.

### KI-477: A checklist edit is lost if the board locks while Edit list is open
🟣 Minor · found 2026-12-22 · `src/ui/whiteboard/widgets/widgets.ts` (`editList`) · owner: ui-ux-developer
**What:** the words are saved when the Edit list box closes. If the board has turned read-only, or the widget was locked, by then, `edit` refuses and what the user typed is dropped.
**Who:** someone editing a checklist while the agent or another window changes the board · **Seen:** visible: a short note says why, and the typed words are gone
**Happens:** the board turns read-only or the widget is locked while the box is open · rare · **Effect:** the user types the list again
**Why not fixed now:** rare; found in the PR 7 review
**Fix prompt:**
> In `src/ui/whiteboard/widgets/widgets.ts` `editList`, when the save is refused keep the title and rows for that widget, and fill the box with them the next time Edit list is opened; forget them once they are saved. Test with the widget tests or a harness scenario: type a new line, lock the widget, close the box, unlock it, open Edit list, and the line is there. Run the four gates.

### KI-478: "Run check" after a failed board export replaces a half written message
🟣 Minor · found 2026-12-22 · `src/ui/whiteboard/editor/board-editor.ts` (`onRunCheck`) · owner: ui-ux-developer
**What:** the "Run check" button in the "Nothing was saved" notice puts its line in the ask bar with `askBar.setText`, which replaces whatever is in the box.
**Who:** someone who was writing to the agent when an export failed · **Seen:** visible: their message is gone
**Happens:** there is unsent text in the ask bar and Run check is pressed · rare · **Effect:** the message has to be typed again
**Why not fixed now:** rare; found in the PR 7 review
**Fix prompt:**
> In `src/ui/whiteboard/editor/board-editor.ts` `onRunCheck`, call `askBar.setText(mergedAsk(askBar.text(), line))` with `mergedAsk` from `src/ui/model/ask-about-model.ts`. Test with a harness scenario: type in the ask bar, make a board export fail, press Run check, and both the typed text and the check line are in the box. Run the four gates.

### KI-479: Read aloud can stay silent in Firefox after Pause, Stop, Read aloud
🟣 Minor · found 2026-12-22 · `src/ui/model/read-aloud-reader.ts` · owner: ui-ux-developer
**What:** `speechSynthesis.cancel()` does not leave the paused state in Firefox, and the reader calls `cancel()` in start, stop and fail without resuming. The next reading is queued on a paused voice.
**Who:** someone using Read aloud on a data page in a Firefox based browser · **Seen:** visible: the window says it is reading and nothing is heard
**Happens:** Pause, then Stop, then Read aloud · edge case · **Effect:** no sound until Pause then Resume is pressed, or the page is reloaded
**Why not fixed now:** OpenChamber's desktop app is not Firefox; found in the PR 7 review
**Fix prompt:**
> In `src/ui/model/read-aloud-reader.ts`, call `synth.resume()` after `synth.cancel()` in `start`, `stop` and `fail` (inside `quietly`). Test with the fake voice: make `cancel` keep the paused flag, then pause, stop and start, and the new piece is spoken. Run the four gates.

### KI-480 — Bars by exact time cut their labels on a small card
🟣 Minor · found 2026-12-22 · `src/shared/data/scene/charts.ts` `rowLabelW` · owner: backend-developer
**What:** a bar chart whose x column is a date and time with no bucket turns into horizontal bars on a small card, and the label column stops at 40% of the chart. "Dec 1, 2026, 09:30 AM" doesn't fit, so every row reads "Dec 1,…".
**Who:** end user on the rail or a phone · **Seen:** visible: rows that all look alike
**Happens:** bars by exact time in a chart about 340 px wide or narrower · rare, time series are usually bucketed or drawn as lines · **Effect:** the rows can't be told apart without the tooltip, which has the full time
**Why not fixed now:** days and weeks were the reported fault; a time needs its own short form
**Fix prompt:**
> In `src/shared/data/scene/format.ts`, give `datesWithoutYear` a form for a `datetime` with no bucket ("Dec 1, 09:30" when all fall in one year, the time alone when all fall on one day), and let `shapeOf` in `charts.ts` use it for rows that would be cut. No two labels may read the same. Test in `test/shared/data/scene/bar-rows.test.ts`: 12 times at 240, 330 and 700 px, no "…". Run the four gates.

### KI-500: What is typed in the last half second, and in the boxes with their own button, is lost when OpenChamber takes the whiteboard away
🟣 Minor · found 2026-12-22 · `src/ui/whiteboard/editor/board-editor.ts` (`KEEP_TYPED_MS`, `keepTyped`) · owner: ui-ux-developer
**What:** when the tab is closed by keyboard, the project changes, OpenChamber reloads or quits, the frame is removed at once: a message sent from `pagehide` never arrives, and the sandbox has no storage of its own. Words are copied out every 500 ms, so the last half second can be missing. The ask box, a comment on an area, Alt text, the link box, the diagram box and the Rename board dialog are not copied at all.
**Who:** someone typing at the moment the app goes away · **Seen:** visible: the words are not there after reopening
**Happens:** only with the focus still in the field; a click elsewhere in OpenChamber copies the words first · uncommon · **Effect:** a few letters, or one short text in one of those boxes, typed again
**Why not fixed now:** the browser gives the frame no way to save once it is removed; those boxes save only with their own button
**Fix prompt:**
> The half second needs the host: ask OpenChamber for a "closing" message that waits for an answer before it removes an extension's frame, then call `settleTyping` and `doc.flush()` on it. For the ask box, keep its text per board through the same storage the comment cards use (`storedDrafts` in `src/ui/model/comment-drafts.ts`). For an area's comment, reopen its card from the stored key when the board opens, since no press can hit the same rectangle again. Extend `test/ui/visual/scenarios/whiteboard-leaving.mjs`. Run `npm run check` and `npm run guest-check`.

### KI-501: Escape while renaming a page in the Pages panel keeps the new name and closes the panel
🟣 Minor · found 2026-12-22 · `src/ui/whiteboard/pages-bar.ts` (`guardKey`), `src/ui/components/kit.ts` (`openPopover`) · owner: ui-ux-developer
**What:** the panel's own Escape runs before the name field's. It closes the panel, the field loses the focus and saves. In the page strip Escape drops the name.
**Who:** someone who starts renaming and changes their mind · **Seen:** visible: the page has the new name
**Happens:** every time, in the rail as well as on the full page · **Effect:** Undo brings the old name back
**Why not fixed now:** it was so before; found while checking that typed words are not lost
**Fix prompt:**
> In `guardKey` (`src/ui/whiteboard/pages-bar.ts`, a capture listener on the window that runs before the popover's) handle Escape when the target is `.dc-pg-rename`: stop the event and cancel the rename through a new `cancelRename` on the tree handle, leaving the panel open with the row focused. Then give the Pages panel field `drops: true` in `test/ui/visual/scenarios/whiteboard-leaving.mjs`. Run `npm run check`.

### KI-502: Opening a board for editing in a second window while the first is being typed in puts the half-typed words on the board
🟣 Minor · found 2026-12-22 · `src/guest/whiteboard/doc.ts` (`readDrafts`) · owner: backend-developer
**What:** a view that opens takes in every draft of the board, and cannot tell a view that is gone from one still open. A draft now also holds words still being typed.
**Who:** someone editing one board in two windows · **Seen:** visible: part of a sentence appears before it is finished
**Happens:** the second window opens the board while a field is open in the first; the rail only looks and never does this · rare · **Effect:** closing the field in the first window writes the whole text; dropping it with Escape leaves the half-typed words, and Undo in the second window does not take them back
**Why not fixed now:** the same was true of unsaved changes, which land a second later anyway
**Fix prompt:**
> Put the time in a draft that holds typed words and let `readDrafts` leave a draft alone while it is younger than a few seconds and its view is still writing it (read it again after that time and take it in only if it has not changed). Keep `BOARD_DRAFT_VERSION` readable both ways. Tests beside `two-drafts.test.ts`. Run `npm run check`.

### KI-520 — Copy and paste before a board page's first edit puts the copy below the view
🟣 Minor · found 2026-12-22 · `src/guest/whiteboard/clipboard.ts:135` `copyItems` · owner: backend-developer
**What:** an item the agent wrote without a position is copied without one, so the paste can't put it at the pointer or beside the original. It is placed like a new item, under everything on the page.
**Who:** end user · **Seen:** visible: the pasted item is selected but off the screen
**Happens:** the user copies an item on a page nobody has edited yet and pastes it · edge case, after the first edit every item has a position · **Effect:** they have to look for the copy or undo it
**Why not fixed now:** nothing is lost, and the placement change was kept as small as possible
**Fix prompt:**
> Give `copyItems` in `src/guest/whiteboard/clipboard.ts` a `frameOf(id)` (where the item is drawn) and write that position on each copied item that has none, with `positionAt` (`src/ui/model/board/mindmap/geometry.ts`) for a mind map; move `positionAt` to `src/shared` if the guest can't import it. Never write sizes: a section or a table without one must keep growing. `copyOut` in `src/ui/whiteboard/editor/board-editor.ts` passes `(id) => view.itemFrame(id)`. Test in `test/guest/whiteboard/clipboard.test.ts`: a sticky, a section with items and a mind map, all without positions, paste centred on the pointer with no `w` or `h`. Remove the KI-520 skip in `test/ui/visual/scenarios/qa-place3.mjs`. Run the four gates and scenario `qa-place3`.

### KI-521 — A growing section can still cover a neighbour when there is one below and one to the right
🟣 Minor · found 2026-12-22 · `src/shared/board/placement.ts` `placeMissing` (`clearOfOthers`) · owner: backend-developer
**What:** a section without a size that gets new items grows down, or to the right when something is below. With neighbours on both sides, or a stored width, it grows down over the one below. No item lands on another.
**Who:** end user and their agent · **Seen:** visible: one section's box over another
**Happens:** the agent adds more items than fit to a section with something close below and to the right, for example a table beside it and another section under it · common on mixed boards (8 of 150 random boards after up to 7 additions) · **Effect:** the section's box runs behind its neighbour and the new items sit below that neighbour, until the user or the agent moves one
**Why not fixed now:** the only cure is to move a neighbour, and placed items never move
**Fix prompt:**
> Do not move neighbours in `placeMissing`. In the board check (`src/shared/board/check-rules.ts`), report two sections that partly cover each other, neither being inside the other, as a warning that names both and asks the agent to move one. Agree the finding code and its sentence with the architect first. Tests in `test/shared/board/check-rules.test.ts`: covering sections are reported; nested and touching ones are not. Run the four gates.

### KI-522 — A section with something below it gets wider with every item added
🟣 Minor · found 2026-12-22 · `src/shared/board/placement.ts` `placeMissing` (`clearOfOthers`) · owner: backend-developer
**What:** when a section can't grow down, new items start to the right of everything it holds, from the top. Items added one at a time each start a column of their own, though the column before still has free cells under it.
**Who:** end user · **Seen:** visible: a wide section with one item per column
**Happens:** the agent adds to a full section a little at a time, with an edit in between, and another section is under it · common on boards built up in steps · **Effect:** the section goes from 800 up to 1,848 units wide over five additions, with empty space in it
**Why not fixed now:** nothing is covered or lost, and the placement change was kept as small as possible
**Fix prompt:**
> In `clearOfOthers` in `src/shared/board/placement.ts`, between the usual try and the one to the right, try the free cells inside the section's current box (`now`), column by column from the top, with the same `tryAt` test; items that don't fit there go to the right as today. Test in `test/shared/board/placement.test.ts`: six stickies in a section with another section under it, then five more added one at a time with their places saved in between: they fill two to a column, nothing is covered and nothing placed moves. Run the four gates and scenarios `qa-place` and `qa-place3`.

### KI-523 — A mind map that grows runs into what is below it
🟣 Minor · found 2026-12-22 · `src/shared/board/placement.ts` `placeMissing`, `src/ui/whiteboard/mindmap/controller.ts` · owner: architect, then backend-developer
**What:** a mind map gets taller as topics are added. Once the places on its page are saved, the items around it stay where they are, so after about 7 more topics the map is drawn over what is below it.
**Who:** end user · **Seen:** visible: topics over the section or the stickies under the map
**Happens:** the user or the agent adds about 7 topics to a map with something close below · common when a map is built on the board · **Effect:** the two overlap until the user moves one
**Why not fixed now:** placed items never move by themselves, so the cure is a product decision
**Fix prompt:**
> Architect first: choose between leaving more room under a mind map when places are first saved, and a "Make room" offer that moves what is below as one undo step after the user agrees. Never move placed items without asking. Write the choice into AD-6 of `documentation/specs/phase-4-whiteboard-technical.md`, then build it. Test: a map with a section under it takes 10 more topics; with the choice built nothing overlaps, or the offer appears and one Undo puts everything back. Run the four gates and scenario `whiteboard-mindmap`.

### KI-530: Typed words are written to an item the agent locked while its field was open
🟣 Minor · found 2026-12-22 · `src/ui/whiteboard/widgets/widgets.ts` (`listTyped`), `src/ui/whiteboard/text-editor/text-editor.ts` (`typed`) · owner: ui-ux-developer
**What:** a locked item can't be opened for typing, but the lock is only checked when the field opens. When the agent locks the item after that, the words still go into the draft, and they are on the item once the board opens again.
**Who:** someone typing in an item at the moment the agent locks it · **Seen:** visible: a locked item has new words
**Happens:** the agent locks the item while its field is open, and the board is then taken away before the field closes · rare · **Effect:** the text of a locked item changes; Undo is empty after a reopen, so it is typed back by hand
**Why not fixed now:** rare, and no words are lost; found in the review of the words kept while typing
**Fix prompt:**
> Decide one rule for an item locked while its field is open, for closing the field and for the draft alike: keep the words but list them with Use mine instead of writing them. In `restoreDrafts` (`src/guest/whiteboard/doc.ts`) treat a typed change to an item that is locked in the file, and was not when the field opened (`typed.was`), as a clash. Tests in `test/guest/whiteboard/sync.test.ts` and the `rewritten` part of `test/ui/visual/scenarios/whiteboard-leaving.mjs`. Run `npm run check`.

### KI-531: A saved comment edit can be stored again as an unsaved draft
🟣 Minor · found 2026-12-22 · `src/ui/wall/comment-ui.ts:280` (`draft`) · owner: ui-ux-developer
**What:** an open comment card says it has unsaved words when its text differs from the comment's text as the card opened. After Save the card stays open and the text still differs from that, so the saved words are kept again as a draft, on a whiteboard in storage too.
**Who:** someone who edits a comment and saves it · **Seen:** visible only when the comment is changed elsewhere later: its card then shows the older words
**Happens:** Save on an edited comment, then the card closes or the focus moves · common, but it shows rarely · **Effect:** the card offers old words as if they were unsaved; nothing is written until Save is pressed
**Why not fixed now:** older than this change in memory; found in the review of the words kept while typing
**Fix prompt:**
> In `createThread` (`src/ui/wall/comment-ui.ts`) keep the last saved text in a variable that starts as `comment.body` and is set after `onSave` (and the save inside `onSend`) succeeds, and use it wherever `comment.body` is compared: `draft()`, the Save button's state and the Enter key. Extend the comment part of `test/ui/visual/scenarios/whiteboard-leaving.mjs`: edit, Save, and no `board-comment-drafts:` key is left in the host's storage. Run `npm run check`.

### KI-532: Words being typed in a very large table are dropped without a word if the board is taken away
🟣 Minor · found 2026-12-22 · `src/guest/whiteboard/doc.ts` (`draftOf`, `writeDraft`) · owner: backend-developer
**What:** words still in an open field go into the draft only while the whole draft fits the storage limit. When they push it over, the draft is written without them, or not at all when nothing else is unsaved, and nothing says so.
**Who:** someone typing in a very large table as the app closes or reloads · **Seen:** visible: the words are not there after reopening
**Happens:** the draft with the typed words is over 60,000 bytes · rare · **Effect:** what was typed in that field is typed again
**Why not fixed now:** rare; found while checking the words kept while typing
**Fix prompt:**
> In `writeDraft` (`src/guest/whiteboard/doc.ts`), when the typed words don't fit, store the item's id and the words as plain text (cut to a safe length), and have `restoreDrafts` list them in a notice so they can be copied back. Keep `BOARD_DRAFT_VERSION` readable both ways. Tests beside `test/guest/whiteboard/two-drafts.test.ts`. Run `npm run check`.

### KI-533: Put back can miss the last words typed when the agent removed the item
🟣 Minor · found 2026-12-22 · `src/guest/whiteboard/doc.ts` (`restoreDrafts`, `mine ??=`) · owner: backend-developer
**What:** after a reopen, the board that Use mine and Put back read from is built from the first part of the drafts that clashed. An unsaved change and the words typed after it are two parts, so the later words can be left out.
**Who:** someone whose unsaved item the agent removed before the board was reopened · **Seen:** visible: the item comes back with older words
**Happens:** an item has an unsaved change and typed words on top of it, or two drafts clash · rare · **Effect:** the last words are typed again
**Why not fixed now:** rare; found in the QA of the drafts work
**Fix prompt:**
> In `restoreDrafts` (`src/guest/whiteboard/doc.ts`) build `mine` from every clashing part in order, not only the first, and keep one clash per item and field. Test in `test/guest/whiteboard/two-drafts.test.ts`: change an item's text, type more in it, remove it in the file, reopen and use Put back; the typed words are there. Run `npm run check`.

### KI-534: Words waiting in a "removed while you were editing" notice are lost if the board is taken away
🟣 Minor · found 2026-12-22 · `src/ui/whiteboard/editor/board-editor.ts` (`putBacks`) · owner: ui-ux-developer
**What:** the words held for Put back live only in the open view. Leaving the board puts them back first, but when OpenChamber removes the frame there is no chance to.
**Who:** someone who has such a notice open when the app closes, reloads or changes project · **Seen:** visible: the notice and its words are gone
**Happens:** the agent removed an item while it was typed in, and the notice was not answered · rare · **Effect:** the words are typed again
**Why not fixed now:** rare; it needs its own stored form
**Fix prompt:**
> In `src/ui/whiteboard/editor/board-editor.ts` keep the `putBacks` entries in extension storage, one key per board (under the 64 KiB value cap), written when an entry is added or leaves, and show them again when the board opens. Extend `test/ui/visual/scenarios/whiteboard-leaving.mjs`: remove the item while typing, remove the frame, reopen, and the notice is there. Run `npm run check` and `npm run guest-check`.

### KI-535: Dragging the minimap's view frame drops frames on a very full canvas
🟣 Minor · found 2026-12-22 · `src/ui/wall/notes-layer.ts` · owner: ui-ux-developer
**What:** with 80 boards and 500 notes, dragging the view frame on the minimap has a p95 frame time of about 33 ms, over the 20 ms gate in `free-canvas-perf`.
**Who:** someone with a canvas full of notes · **Seen:** visible: the drag stutters
**Happens:** a canvas near the note cap · edge case · **Effect:** less smooth panning; nothing is lost
**Why not fixed now:** only at sizes near the cap
**Fix prompt:**
> Either stop drawing notes that are off screen in `src/ui/wall/notes-layer.ts`, or put `content-visibility: auto` on an inner element of each note, not the note itself, so its chips and handles are not clipped. Check with `node test/ui/visual/shoot.mjs free-canvas-perf --out <folder>` and the other `free-canvas` scenarios. Run `npm run check`.

### KI-537: Zoomed far out, "Keep this one" covers the direction's name
🟣 Minor · found 2026-12-22 · `src/ui/wall/board-set.ts` · owner: ui-ux-developer
**What:** on a canvas with a direction row, the Keep this one button keeps its size as the wall zooms out, while the board and its name shrink, so the button sits on the name.
**Who:** someone comparing directions on the full-screen page · **Seen:** visible
**Happens:** zoom out until the boards are narrower than the button and the name together · edge case · **Effect:** the direction's name can't be read until zooming in
**Why not fixed now:** older than PR 7; found in its browser test
**Fix prompt:**
> Where the wall draws a direction row's board head (`src/ui/wall/board-set.ts`), hide or wrap Keep this one when the head is too narrow for the name and the button together; it stays in the ⋯ menu as on the rail. Add a harness check at a zoomed-out scale. Run the four gates.

### KI-539: Present on a phone held sideways keeps the small widget controls
🟣 Minor · found 2026-12-22 · `src/ui/whiteboard/present.ts` · owner: ui-ux-developer
**What:** upright, a phone gets full-size timer and checklist controls under the slide. Sideways there is no room under it, so only the drawn controls show, often under 44 px high.
**Who:** someone presenting a board from a phone held sideways · **Seen:** visible
**Happens:** a section wide enough that its rows are drawn small · **Effect:** hard to hit; turning the phone upright gets the full-size ones
**Why not fixed now:** the browser test asked for upright; a sideways list would sit over the slide and needs a design
**Fix prompt:**
> In `src/ui/whiteboard/present.ts` `frameStep`, find a place for the dock on a wide, short stage (beside the slide, with the fit leaving its width), reusing the dock `widgets.ts` already fills. Extend the `part-link-polish` scenario at 844 by 390. Run the four gates.

### KI-540: Typing with an input method doubles the text if the agent changes something mid-word
🟣 Minor · found 2026-12-22 · `src/ui/page/library-sidebar.ts` (`paint`), `src/ui/systems/system-page.ts` (`paintPanel`, `paintFoot`) · owner: ui-ux-developer
**What:** while Japanese, Chinese or similar is still being composed in a folder name, the "needs work" note or a new group name, a repaint takes the field out and puts it back, and the text being composed is entered twice.
**Who:** someone typing with an input method while the agent works · **Seen:** visible: the text is doubled
**Happens:** the agent changes something in the middle of a composition · edge case · **Effect:** the extra text has to be deleted by hand
**Why not fixed now:** ordinary typing keeps its words and caret now; composition needs the field never to leave the page
**Fix prompt:**
> Repaint around the field instead of taking it out: use `replaceKeeping` (`src/ui/components/dom.ts`) at each level between the root that is cleared and the field, in `paint` (`src/ui/page/library-sidebar.ts`) and in `paintPanel` and `paintFoot` (`src/ui/systems/system-page.ts`). The group views build a new name input on every paint (`editorRow` in `component-groups-view.ts` and `asset-groups-view.ts`), so keep that row first, as the rail keeps its rename row. Add a check that composes with CDP `Input.imeSetComposition` through a redraw to `test/ui/visual/scenarios/fields-through-redraw.mjs`. Run the four gates.

### KI-541: Enter in a folder's rename field can undo a rename made in another window
🟣 Minor · found 2026-12-22 · `src/ui/page/library-sidebar.ts` (`renameRow`) · owner: ui-ux-developer
**What:** the rename field is kept through repaints with the name it opened with. If the folder is renamed from another window meanwhile, Enter without typing anything saves the old name again.
**Who:** someone with the library open in two windows · **Seen:** visible: the folder goes back to its old name
**Happens:** rename the folder elsewhere while its field is open, then press Enter · rare · **Effect:** the newer name is lost
**Why not fixed now:** needs two windows renaming the same folder
**Fix prompt:**
> In `renameRow` (`src/ui/page/library-sidebar.ts`) remember the name the field opened with and close the field when the folder's name is no longer that one. Add a harness check: open the field, rename the folder behind it, press Enter, and the newer name stays. Run the four gates.

### KI-542: A comment card can partly cover "Try again" on a system board that failed to reload
🟣 Minor · found 2026-12-22 · `src/ui/styles.css` (`.dc-bc-layer > :not(.dc-bc-card)`), `src/ui/systems/system-board.ts` · owner: ui-ux-developer
**What:** pins hide while the board is not ready, but an open comment card stays so typing is not lost. If the reload fails, the card can sit over part of the message's "Try again" button.
**Who:** someone commenting on a system board · **Seen:** visible
**Happens:** the board fails to reload while a comment card is open · rare · **Effect:** closing the card clears it
**Why not fixed now:** rare, and closing the card is enough
**Fix prompt:**
> When the board's state is failed or missing (`src/ui/systems/system-board.ts`), keep the open card and its words but place it clear of the message and its "Try again" button. Do not hide the card: that drops the focus from what is being typed. Add a harness check that the button can be pressed with a card open. Run the four gates.

### KI-543: A notice above a design's wall vanishes at once when it goes
🟣 Minor · found 2026-12-22 · `src/ui/components/notices.ts`, `src/ui/wall/shift-ease.ts` · owner: ui-ux-developer
**What:** every other notice opens and closes by its height. Above a design's wall the notice itself is gone in one frame, and only the wall eases into the room.
**Who:** anyone who closes a notice or lets one time out on a design · **Seen:** visible
**Happens:** every time a notice goes there · **Effect:** a small snap; nothing is lost or blocked
**Why not fixed now:** closing it by height made the boards jump 20 px on one frame when a notice appeared (`wall-shift`, page 1400 dark), and the boards must stay still
**Fix prompt:**
> Give the design view's notices (`createNotices({ still: true })` in `src/ui/wall/design-view.ts`) a leaving animation that does not change layout frame by frame, or make `easeShift` in `src/ui/wall/shift-ease.ts` and the camera follow a height animation without a late frame. `node test/ui/visual/shoot.mjs '^wall-shift$' --out <dir>` must stay green, then run the four gates.

### KI-550: A design linked to the wrong chat before 0.10.3 stays linked to it
🟣 Minor · `src/guest/flows.ts:142` · A design linked to the wrong chat before 0.10.3 stays linked to it: 0.10.3 stops a chip on another project's chat from taking over a design but does not repair wrong links. Comments keep going to that chat until it is deleted. The right chat can't be told from the files. Fix prompt: add a 'Use another chat' action to a design's menu that sets `sessionId` to null through `PATCH /designs/:slug`, so the next comment starts a new linked chat; add a flow test and run the gates.

### KI-551: The design tools can't find their setup file when OpenCode's config folder was moved
🔵 FYI · found 2026-12-22 (hands-on test of 0.10.3) · `src/plugin/run-cli.ts` (`runtimeRecordFile`), `src/shared/app-data.ts` · owner: backend-developer
**What:** on Linux with `XDG_CONFIG_HOME` set for OpenChamber itself, the service can write `runtime.json` under that folder while the plugin always reads `~/.config/design-chamber/`, so `design_check`, `design_look`, `design_list` and `design_read` answer "Design Chamber hasn't set up its check tool yet", and opening the panel does not help.
**Who:** the chat agent of a Linux user with a custom `XDG_CONFIG_HOME` · **Seen:** visible in the chat · **Happens:** every tool call in that setup · rare · **Effect:** the agent has to use the check command from the Designs folder's AGENTS.md
**Why not fixed now:** the plugin leaves the variable out on purpose (OpenCode's own environment may differ from the service's), so this needs both sides to agree on one folder
**Fix prompt:**
> In Design Chamber, make the service and the OpenCode plugin agree on the app-data folder on Linux. In `src/plugin/run-cli.ts`, when `~/.config/design-chamber/runtime.json` is missing and `XDG_CONFIG_HOME` is an absolute path, read `<XDG_CONFIG_HOME>/design-chamber/runtime.json`, and pass `XDG_CONFIG_HOME` to the child only in that case so `dc` reads the same settings. Failing tests first in `test/plugin/check-tool.test.ts`, then run all four gates.

### KI-552: A message waiting for the linked chat can be lost, or an old one sent unchecked, in rare moments
🟣 Minor · found 2026-12-22 (QA of 0.10.3) · `src/guest/flows.ts` (`takeAndDeliver`, `sendThroughOutbox`), `src/service/outbox.ts` · owner: backend-developer
**What:** four gaps around the one-slot outbox. (1) Leaving the linked chat in the instant a frame takes the message puts it back with a new time, so an old message can later be sent without the check it should get. (2) Putting it back can overwrite a newer message. (3) If the service fails at that instant, or while a new message replaces an old one, the text is lost. (4) The slot is in memory only, so a service restart drops a waiting message.
**Who:** end user sending from the full-screen page to a chat that is not selected · **Seen:** silent
**Happens:** switching chats at the moment of delivery, or the service failing or restarting while a message waits · rare · **Effect:** a message never arrives, or one older than 10 minutes goes out without being put in the composer first
**Why not fixed now:** each needs a narrow moment, and closing them changes the route body and adds a stored file, too much for the hotfix
**Fix prompt:**
> In Design Chamber, make the outbox keep every waiting message. Add an optional `created` to `PutOutboxBody` (`src/shared/api.ts`, a WP0 file, through the main agent), validated in `src/service/routes/outbox.ts` as a time in the past; a PUT that carries it is stored only into an empty slot, so putting a message back in `takeAndDeliver` (`src/guest/flows.ts`) keeps its age and never overwrites a newer one. When putting back or replacing fails in `takeAndDeliver` or `sendThroughOutbox`, call `offerCopy` with the text. Keep the slot in the service data folder, written atomically, and read it at start (`src/service/outbox.ts`). Failing tests first in `test/guest/flows.test.ts` and `test/service/core/uploads-outbox.test.ts`, then run all four gates.

### KI-554: Comments still waiting for the linked chat can be shown as sent
🟣 Minor · found 2026-12-22 (QA of 0.10.3) · `src/ui/model/comments-model.ts` (`sendResultCopy`) · owner: ui-ux-developer
**What:** for the outcome `outbox` the notice says "Comment 2 sent to the chat." while the message is only waiting to be delivered in the linked chat.
**Who:** end user sending comments to a chat that is not selected · **Seen:** visible
**Happens:** sending comments while another chat is selected, where Design Chamber stays on screen · edge case · **Effect:** the notice says sent next to the one that says the linked chat is opening, so a message that still waits looks delivered
**Why not fixed now:** the other notice already says what to do, and the comments stay open until the message is delivered
**Fix prompt:**
> In `src/ui/model/comments-model.ts` `sendResultCopy`, return null for the outcome `outbox`, as `askRequestToast` in `src/ui/model/ask-bar-model.ts` does, because the flow already told the user. Do the same for the `outbox` notice in `src/ui/model/board-comments-model.ts`. Update the model tests first (`test/ui/comments-versions-model.test.ts`, `test/ui/board-comments-model.test.ts`), then run all four gates.

### KI-555: The notice about a waiting message fades while the message still waits
🟣 Minor · found 2026-12-22 (0.10.3) · `src/guest/flows.ts` (`sendThroughOutbox`, `MESSAGES.openingChat`) · owner: backend-developer
**What:** when the rail is closed in the linked chat and the Designs section of its Work Status is hidden or folded, nothing can deliver the message. The notice that says to open Design Chamber in that chat fades within about 13 seconds, and after that nothing shows that a message still waits.
**Who:** end user sending from the full-screen page to a chat that is not selected · **Seen:** visible, then gone
**Happens:** sending with the rail closed and that section hidden or folded · edge case · **Effect:** someone who misses the notice thinks the message was sent; it goes out once Design Chamber is opened in that chat
**Why not fixed now:** the message is kept and the notice does say what to do; the SDK's toast has no way to take a lasting one down, so it needs its own design
**Fix prompt:**
> In Design Chamber, keep the notice about a waiting message on screen until the message is delivered or expires (more than 10 minutes old, when it goes into the composer instead of being sent), and clear it then. It is the `MESSAGES.openingChat` toast in `sendThroughOutbox` (`src/guest/flows.ts`). First check in `node_modules/@openchamber/sdk/API.md` whether a toast can be cleared by the extension: `persistent: true` alone would stay after a normal delivery. If it can't, show the waiting state somewhere we control and can clear, and bring the choice to the main agent. Failing tests first in `test/guest/flows.test.ts` (it stays while waiting, and is cleared on delivery and on expiry), then run all four gates.

### KI-557: Whiteboards are missing from the @ menu
🟣 Minor · found 2026-12-22 (chat card for other types) · `src/service/mentions.ts` (`dataPageRows`) · owner: backend-developer
**What:** typing `@` in a chat lists canvases, pages and data pages, never whiteboards, though the type registry says a whiteboard can be mentioned (`capabilities.mentions`).
**Who:** end user naming a whiteboard in a chat · **Seen:** visible, the board is not in the menu
**Happens:** typing `@` and the name of a whiteboard · common · **Effect:** the user has to describe the board in words, or start from its Continue in chat
**Why not fixed now:** the menu row is small, but picking it needs the text the agent gets for a whiteboard, which is its own piece of work
**Fix prompt:**
> In Design Chamber, list whiteboards in the `@` menu. `dataPageRows` in `src/service/mentions.ts` keeps only `type === 'data'`: take every shipped type whose registry `capabilities.mentions` is true, and name the type in the row's subtitle. Resolve must answer for a whiteboard as it does for a data page (`src/shared/agent/mention.ts`): title, folder, page and item counts, open comments, and the board's reference doc, with every title cleaned as the data page's is. An unknown item keeps its refusal. Failing tests first beside `test/service/data/mentions.test.ts`, then run all four gates.

### KI-558: An SVG can carry a GIF that asks for a huge frame past the board's check
🟣 Minor · found 2026-12-22 (review of the KI-206 fix) · not verified · `src/shared/board/media-sniff.ts` (`isSvgPicture`, `sniffMedia`) · owner: backend-developer
**What:** a GIF is refused when one of its frames is larger than the board allows, but an SVG is only checked for its size and its first element. A GIF like that placed inside an SVG as a `data:` URL is still accepted. It is not tested whether Chrome decodes that GIF at its full size when the SVG is shown.
**Who:** end user opening a board with a picture someone else made · **Seen:** not yet, no such file has been tried
**Happens:** adding or opening an SVG made to do this · edge case · **Effect:** if Chrome does decode it at full size, a small file could use a lot of memory and slow or close the board
**Why not fixed now:** the effect is not confirmed, and reading pictures inside an SVG needs its own rules (nested SVGs, encodings, which types to allow)
**Fix prompt:**
> In Design Chamber, first find out whether this is real: make an SVG with an `<image>` whose `data:` URL is the GIF from `test/ui/board/media-size.test.ts` (a 1x1 screen with a 65,535 px frame), show it on a scratch board in Chrome and measure the memory of the tab against the same SVG with a sound GIF. Try `href`, `xlink:href` and a CSS `url()`. If Chrome does not decode it at full size, delete this entry and say so. If it does, have the architect choose between refusing an SVG with such a picture and judging each embedded picture with the same limits as a file on its own (`sniffMedia` in `src/shared/board/media-sniff.ts`), for the upload, the board check and the guest's `isDecodablePicture` alike. Failing tests first in `test/shared/board/`, then run all four gates.

### KI-570: A connector's end can only be moved by dragging
🟣 Minor · found 2026-12-22 · `src/ui/whiteboard/tools/connect-handles.ts` (`endDrag`) · owner: ui-ux-developer
**What:** a selected connector's end handles move an end by drag only. There is no click or keyboard way to move one end to another item.
**Who:** end user who can't drag, or works by keyboard · **Effect:** they delete the line and make a new one with Connect to…
**Why not fixed now:** it needs a pick mode of its own, like Connect to…, which did not fit the time.
**Fix prompt:**
> In Design Chamber's whiteboard, add "Move start…" and "Move end…" to a selected connector's toolbar. Each starts the same pick mode as Connect to… (`src/ui/whiteboard/tools/connect-pick.ts`), with its banner, keys and outline, and sets only that end in one undo step. Failing model tests first, then check it in the visual harness in light and dark at 320 px and the page.

### KI-571: A thick line with two arrowheads is crowded between items that are very close
🟣 Minor · found 2026-12-22 · `src/shared/board/route.ts` (`simpleElbow`, `plainElbow`) · owner: backend-developer
**What:** with less than about 60 board units between two items, a thick right-angle line with a head at both ends draws the heads over its own step.
**Who:** end user joining items that nearly touch · **Seen:** visible · **Happens:** thick or two-headed lines only · edge case
**Why not fixed now:** there is no room for both heads and a step; it needs a rule for dropping to a straight diagonal, which changes how saved boards draw.
**Fix prompt:**
> In `src/shared/board/route.ts`, when an elbow between two items has no plain way and the gap between the facing sides is shorter than both legs (`legsOf`), draw a straight line between the two side anchors. Failing test first in `test/shared/board/route-rules.test.ts`, then run all four gates.

### KI-572: In dark themes a connector's label sits on a box slightly unlike the board
🟣 Minor · found 2026-12-22 · `src/shared/board/scene/build.ts` (`buildConnector`, `look.background`) · owner: ui-ux-developer
**What:** the box behind a label uses the board look's own background, while the editor's canvas uses the host's `--oc-bg`. In a dark theme the two differ enough to show a faint rectangle.
**Who:** end user in a dark theme · **Seen:** visible, faint · **Happens:** every labelled connector
**Why not fixed now:** the same look draws exports and pictures, where the look's background is right.
**Fix prompt:**
> Give the on-screen board look (the one `src/ui/whiteboard/render` builds from the host theme) the host background as `look.background`, leaving export and check looks as they are. Check a labelled connector in light and dark in the visual harness scenario `whiteboard-connectors`.

### KI-580: A dragged mind map topic cannot be taken past the edge of the screen
🟣 Minor · found 2026-12-22 (mind map fixes) · `src/ui/whiteboard/mindmap/controller.ts` (`onPointerMove`) · owner: ui-ux-developer
**What:** dragging a topic near the edge of the board does not scroll the board, and the carried branch can go under the toolbar.
**Who:** end user moving a topic across a map larger than the screen · **Seen:** visible
**Happens:** the target is off screen · uncommon · **Effect:** the drag has to be cancelled, the board zoomed out, and tried again
**Why not fixed now:** out of the time for this piece of work
**Fix prompt:**
> In Design Chamber's mind map drag (`src/ui/whiteboard/mindmap/controller.ts`), pan the camera while the pointer is held within 32 px of the board's edge or over the bottom bars, at a steady speed, and recompute the drop target on each frame. Respect reduced motion (pan without easing). Cover it in `test/ui/visual/scenarios/whiteboard-mindmap-mouse.mjs`.

### KI-581: A branch dragged out into its own mind map changes colours
🟣 Minor · found 2026-12-22 (mind map fixes) · `src/ui/model/board/mindmap/colours.ts` · owner: backend-developer
**What:** the dragged topic becomes a central topic and its children take new palette colours, not the colour the branch had.
**Who:** end user splitting a map · **Seen:** visible
**Happens:** every detach of a topic with children · uncommon · **Effect:** cosmetic; one undo restores the old map
**Why not fixed now:** whether a new map should inherit the branch's colour is a product choice
**Fix prompt:**
> In Design Chamber, when `detachTopic` makes a new mind map, ask the owner whether its branches keep the old branch colour. If yes, set `color` on each first child of the new map in the same transaction (see `keepBranchColours`) with a test in `test/ui/board/mindmap/drag.test.ts`.

### KI-582: The text formatting bar can cover topics on a tablet with a keyboard attached
🟣 Minor · found 2026-12-22 (mind map fixes) · `src/ui/whiteboard/text-editor/text-editor.ts` (`updateBar`) · owner: ui-ux-developer
**What:** on a touch screen the bar always shows while a topic is typed in; with no on-screen keyboard it floats above the topic, over its neighbours.
**Who:** tablet user with a hardware keyboard · **Seen:** visible
**Happens:** typing in a mind map topic · rare · **Effect:** a neighbouring topic is hidden until typing ends
**Why not fixed now:** the docked phone bar must stay as it is, and the host's keyboard height changes without an event the editor hears
**Fix prompt:**
> In Design Chamber's board text editor, on a coarse pointer with no keyboard up (`keyboardNow() <= 0`), show the topic formatting bar only while words are selected, as with a mouse; show it again as soon as the keyboard docks. Call `updateBar` from the frame follow so host keyboard changes are picked up.

### KI-583: The mind map's options button can sit over a topic
🟣 Minor · found 2026-12-22 (mind map fixes) · `src/ui/whiteboard/mindmap/map-chrome.ts` (`update`) · owner: ui-ux-developer
**What:** when the map is larger than the screen, the ⋯ button is held inside the board and can cover a topic near the top right.
**Who:** end user zoomed into a large map · **Seen:** visible
**Happens:** the map's top right corner is off screen · edge case · **Effect:** that topic is partly hidden until the board is panned
**Why not fixed now:** moving the button changes where people look for the map's menu
**Fix prompt:**
> In Design Chamber's `map-chrome.ts`, when the held position of `.dc-wb-map-more` overlaps a visible topic box, move it to the nearest free spot along the top edge (or hide it while a branch topic is picked and offer the menu from the topic's own controls).

### KI-584: Editing a saved cell that holds several lines joins them into one
🟣 Minor · found 2026-12-23 (saved rows review) · `src/ui/data/saved-table.ts` (`makeControl`) · owner: ui-ux-developer
**What:** a text cell is edited in a one-line field, and the browser drops line breaks from what such a field is given. A value the agent wrote on several lines opens as one line, and saving any change to it writes that one line.
**Who:** end user editing a long text cell · **Seen:** visible in the open field, with no word about it
**Happens:** the cell's text has line breaks and the user changes it · rare · **Effect:** the line breaks are lost; a cell opened and left as it was keeps them, and the version from before the edit has them
**Why not fixed now:** a field with several lines needs its own height and Enter rule in the grid and the phone's sheet
**Fix prompt:**
> In Design Chamber's `makeControl` (`src/ui/data/saved-table.ts`), use a `textarea` for a text cell whose value has a line break: Enter saves, Shift+Enter adds a line, Tab and Escape as now, up to 4 lines high, the same in the phone's row sheet. Test in `test/ui/visual/scenarios/data-saved-edits.mjs`: a cell with "one\ntwo" edited to "one\ntwo!" is saved with its line break. Gates: `npm run typecheck`, `npm run build`, `npm test`, `npm run guest-check`.

### KI-588: In the rail, Fit pressed just after a canvas opens can leave the last row below the edge
🟣 Minor · found 2026-12-22 (rail parity) · `src/ui/wall/arrange-hint.ts` · owner: ui-ux-developer
**What:** the first-run tip takes its own line under the rail's wall about a second after the canvas opens. A Fit pressed before that fitted a taller wall, so the bottom row ends up under the fold.
**Who:** a new user on their first canvas · **Seen:** visible
**Happens:** only once per person, and only if Fit is pressed within that second · rare · **Effect:** pressing Fit again shows everything
**Why not fixed now:** the wall deliberately holds its view when only its height changes, so changing that would move boards under people's hands
**Fix prompt:**
> In Design Chamber, when the first-run tip takes or gives back its line in the rail (`src/ui/wall/arrange-hint.ts`), fit the wall again if the camera is still the fitted one (`quietFit` in `camera-controller.ts`). Keep `test/ui/visual/scenarios/wall-shift.mjs` passing.


### KI-589: A sticky added while the wall is zoomed far out is bigger than a whole screen
🟣 Minor · found 2026-12-23 (user test of the drawing tools) · `src/ui/model/note-model.ts` (`newBox`) · owner: ui-ux-developer
**What:** a new sticky or note is made about 200 px wide on screen whatever the zoom, so it can be read and typed in. At 10% that is 2,000 px on the wall, wider than a Laptop screen, and it stays that big when you zoom in.
**Who:** anyone who adds a sticky to a large canvas at Fit · **Seen:** visible
**Happens:** below about 15% zoom · sometimes · **Effect:** the sticky has to be made smaller by hand
**Why not fixed now:** a smaller sticky could not be read while it is typed at that zoom. It needs the wall to come closer when typing starts, as shapes and tables do, and that changes how every new note opens
**Fix prompt:**
> In Design Chamber, cap a new sticky's and note's size in `newBox` (`src/ui/model/note-model.ts`) at about twice `NEW_BOX`, and bring the wall closer when its editor opens with `readableScale` and `revealCamera` (`src/ui/model/board/text/edit-box.ts`), as `drawing-layer.ts` does for shapes. Check `walk-edge` in `canvas-tools.mjs` and `free-canvas-notes.mjs`.

### KI-591: A note in a hidden inner section is saved in the outer section during playback
🟣 Minor · found 2026-12-23 (watch board) · `src/ui/model/board/commit-ops.ts` (`opsForCommit`, `dropContainer`) · owner: ui-ux-developer
**What:** during playback `opsForCommit` decides a moved item's `in` from `dropContainer` over `sectionsOf(table)` minus `undrawn`, and only keeps the current `in` when `still && next === null`. An item whose current section is hidden (not a drop target: held by playback or collapsed) can have its centre still inside that section while `dropContainer` returns the drawn outer section. `next !== current` and `next !== null`, so `props.in` is set to the outer section even though the item never left its inner one.
**Who:** end user on a whiteboard while the agent's save plays back · **Seen:** silent until the board is saved or reopened
**Happens:** a note sits in an inner section that is hidden, and the user drags it before the outer new section is shown or while the inner section is still not a drop target; the outer section is on screen · edge case · **Effect:** the note is saved in the outer section instead of the inner one
**Why not fixed now:** narrow playback-time case, logged for the board UI owner
**Fix prompt:**
> In Design Chamber's `src/ui/model/board/commit-ops.ts`, in `opsForCommit`, if the item's current section (`current`) is a section that is not in `sections` (held by playback, hidden or collapsed) and the box is still inside that section's stored frame (`boxContains(container.frame, centre)`), do not change `props.in` to an outer section. Only drop the item out of its current section when its centre leaves that section's box, or when it has no current section. Add failing tests in `test/ui/board/input-commit.test.ts`: a note in an inner section that is excluded from drop targets (for example `undrawn` holds the inner section while the outer section is drawn, or the inner section is collapsed) dragged a little within its box must keep `in` (no `in` prop or the inner id), and dragged outside the inner box clears or sets `in` as before. Run the four gates.

### KI-592: An edit to a screen the user moved to the trash and brought back is no longer protected
🟣 Minor · found 2026-12-23 (code review of the watch guard for screens) · `src/service/edits/pipeline.ts` (trash-screen and its Undo) · owner: backend-developer
**What:** moving a screen to the trash ends the guard's hold on it, and Undo brings back the file but not the hold.
**Who:** end user during a running turn · **Seen:** silent
**Happens:** they change words on a screen, move it to the trash, undo that, and the agent then saves its older copy of the screen · edge case · **Effect:** the agent's copy stays and nothing is listed; the user's words are in Versions only if a version was taken in between
**Why not fixed now:** the hold would have to be kept beside the trashed file for as long as its Undo lasts
**Fix prompt:**
> In Design Chamber's `src/service/guard/guard.ts`, when a held file goes to the trash, keep its held edits aside by the trash edit's id instead of dropping them, and hand them back when that edit is undone in the same turn (`src/service/edits/pipeline.ts`). Drop them when the turn ends. Prove it in `test/service/guard/guard-owned.test.ts`: change words, trash the screen, undo, save the old copy, and expect the user's words back in the file.

### KI-593: A table column the user removed can come back after they undo removing its page
🟣 Minor · found 2026-12-23 (watch guard, random test: 1 in 90,000 turns) · `src/service/guard/board-adapter.ts` (`fold`) · owner: backend-developer
**What:** adding a table back holds it as a new table, so the rows and columns the user had taken out of it before are no longer known.
**Who:** end user during a running turn · **Seen:** visible
**Happens:** they remove a column, remove the page, undo that, and the agent then saves a copy from before all of it with a row added · edge case · **Effect:** the old column is back in the table, with no line; no current words are lost
**Why not fixed now:** it needs the held table to outlive its removal, for a case with four steps in one turn
**Fix prompt:**
> In Design Chamber's `src/service/guard/board-adapter.ts`, when `fold` drops a table's want because the user removed the table or its page, keep the values the user had taken out of it on the `gone` want. When the table is added back in the same turn, pass them on, and in `meetTable` answer `lost` when the agent's reshaped table holds one of them. Prove it with a test in `board-adapter.test.ts`.

### KI-594: Behind a link, a folder inside the designs folder can be treated as a project
🟣 Minor · found 2026-12-23 (linked-folder pass after the data merge) · `src/service/folders.ts:148`, `src/service/instructions.ts:130` and `:141`, `src/service/discovery.ts:436` and `:526` · owner: backend-developer
**What:** these check "is this project path inside the designs folder" with the designs folder as written. When one of the two paths goes through a link or a Windows short name and the other does not, the answer is no.
**Who:** someone whose designs folder is reached through a link · **Seen:** silent
**Happens:** a chat or a pinned design system names a folder inside the designs folder by its other path · edge case · **Effect:** that folder is taken for a project: its files can be read as project design rules, a design system instruction can be written for it, and it can be saved as a library folder's project
**Why not fixed now:** older code, and it only matters behind a link
**Fix prompt:**
> In Design Chamber, make the "inside the designs folder" checks in `src/service/folders.ts` (`normalizeProjectDirectory`), `src/service/instructions.ts` (both loops over pinned and owned systems) and `src/service/discovery.ts` (the project check and `insideDesigns`) compare a resolved path with a resolved path, using `realUserFolder` from `src/service/paths.ts` on both sides. Keep what is stored and used as a key as written. `normalizeProjectDirectory` is synchronous, so resolve in its callers or change them with it. Write the failing tests first with `linkTo` from `test/helpers/tmp-root.ts`. Run the four gates.

### KI-595: At 1000 px wide the canvas minimap covers the end of "Ask the agent"
🟣 Minor · found 2026-12-23 (watch canvas screenshots) · `src/ui/styles/canvas-tools.css`, `src/ui/wall/minimap.ts` · owner: ui-ux-developer
**What:** on the full-screen canvas the minimap sits over the right end of the bottom toolbar.
**Who:** anyone with a window about 1000 px wide · **Seen:** visible
**Happens:** open a canvas on the full page at 1000 px while the minimap shows · common at that width · **Effect:** the end of the "Ask the agent" button is hidden under the minimap
**Why not fixed now:** not part of the watch work, and the button can still be read and pressed on its left part
**Fix prompt:**
> In Design Chamber's full-screen canvas, at 1000 px wide the minimap (`src/ui/wall/minimap.ts`) covers the end of the toolbar's "Ask the agent" button. In `src/ui/styles/canvas-tools.css`, keep the minimap clear of the tool row on the page, the way the rail rules there already lift or hide it, so no part of the toolbar is under it between 900 and 1200 px. Extend the `canvas-tools` scenario with an `elementFromPoint` check on the button's right end at 1000 px, seen failing first. Run the four gates.

### KI-596: After a service restart in the middle of a turn, words a board can't take back are not in Versions
🟣 Minor · found 2026-12-23 (watch guard) · `src/service/guard/guard.ts` (`keepLastSave`), `src/service/guard/held-file.ts` · owner: backend-developer
**What:** the user's last save (`state.saves`) is held in memory only, while the held edits are in `held.json`. After a restart the edits are still put back, but when one has no place in the agent's board, or the board does not open, there are no bytes to make a version from.
**Who:** end user during a running turn · **Seen:** the change is listed as lost, and Versions does not have it
**Happens:** the service restarts between the user's save and an agent's save that can't take the change · rare · **Effect:** those words have to be typed again
**Why not fixed now:** it needs the user's last board on disk beside `held.json`, a new file with its own size cap
**Fix prompt:**
> In Design Chamber's `src/service/guard/`, keep the bytes of `state.saves` across a restart: written with `held.json` as a blob of its own, contained and capped as the held blobs are, and removed when the turn ends or the version is taken. Failing test first in `test/service/guard/guard-words.test.ts`: the user edits, the service restarts, the agent leaves half a file, the turn ends, and a version holds the user's board. Run all four gates.

### KI-597: Once the guard has stopped for a turn, later edits to a board that the agent saves over are not in Versions
🟣 Minor · found 2026-12-23 (watch guard) · `src/service/guard/guard.ts` (`note`, `tryPutBack`) · owner: backend-developer
**What:** after 20 put-backs `state.off` is true, and `note` returns before it remembers the user's save, so no version is taken when the agent saves over it. The list says "Your earlier versions are in Versions", which is not true of what was typed after the stop.
**Who:** end user during a running turn · **Seen:** the stopped message shows; the missing version does not
**Happens:** the agent saves over the user's changes 20 times in one turn and the user then edits more · rare · **Effect:** the words typed after the stop have to be typed again
**Why not fixed now:** the guard for screens and data pages (`feat/watch-guard2`) handles this with its own path; boards are best moved to it once that is merged
**Fix prompt:**
> In Design Chamber's `src/service/guard/guard.ts`, once `state.off` is true keep holding a board's edits and its last save, and when the agent's save lacks them take the version (`keepLastSave`) without writing to the board, as the adapters with `owed` do. Failing test first in `test/service/guard/guard-composed.test.ts`: after 20 put-backs the user edits a note, the agent saves over it, and Versions holds the user's board. Run all four gates.

### KI-598: On a board with no linked chat, changes lost to a file that does not open are not listed
🟣 Minor · found 2026-12-23 (watch guard, by reading) · `src/service/guard/guard.ts` (`check`, `finish`) · owner: backend-developer
**What:** held edits for a board that does not open are listed as lost at the last check of a turn (`finish`), because before that the agent may be half way through the file. With no linked chat there is no such check: the turn ends when 2 minutes pass with no save.
**Who:** end user on a board with no linked chat · **Seen:** the board says it can't be opened; no line in the kept list
**Happens:** no linked chat, the user edits within 2 minutes of an agent's save, and the agent then leaves a broken file · edge case · **Effect:** no line; the user's board is in Versions
**Why not fixed now:** no words are lost, and it needs a timer for the end of such a turn
**Fix prompt:**
> In Design Chamber's `src/service/guard/guard.ts`, when `check` finds that a turn with no session is over, list what is held for a file that does not open (`adapter.lose`) before `endTurn`, and make that check run once `GUARD_QUIET_TURN_MS` has passed with no save. Test it with the clock in `test/service/guard/guard.test.ts`. Run all four gates.

### KI-599: After a change was lost on a board, the turn's version can be named "Before your edits"
🟣 Minor · found 2026-12-23 (watch guard review) · `src/service/guard/guard.ts` (`keepLastSave`) · owner: backend-developer
**What:** when a held change has no place in the agent's board, and the user then saves once more before the turn ends, the last check of the turn takes a `user-edit` version of the user's last save. That is the file as it is on disk, so the turn's own version has nothing new in it and is not made.
**Who:** end user · **Seen:** in Versions the newest version says "Before your edits", and that turn has no "After agent turn"
**Happens:** a turn with a lost table change where the user, not the agent, saved last · edge case · **Effect:** a wrong name only; the version holds the right board and can be restored
**Why not fixed now:** nothing is lost, and the version itself is right
**Fix prompt:**
> In Design Chamber's `src/service/guard/guard.ts` `keepLastSave`, when there is nothing to write and the file on disk is the user's last save (`read.was === last.sha`), return without a version and leave `state.saves` as it is, so a later save of the agent's still finds it. Failing test first in `test/service/guard/guard-words.test.ts`: the user changes a table cell, the agent saves the table with a column of its own, the user edits a note, the turn ends, and the newest version's reason is `turn`. The other tests in that file must stay green. Run all four gates.

### KI-600: A replaced product can get the old one's edit
🟣 Minor · found 2026-12-23 (canvas and data page guard review) · `src/shared/watch/place-splice.ts` (`isOwnRow`) · owner: backend-developer
**What:** `isOwnRow` accepts a section recognised only by its class (a class or id none beside it has) without checking its heading or first text.
**Who:** end user who changed something while the agent worked · **Seen:** visible
**Happens:** they change a price in a section such as `<section class="featured">`, and the agent then puts another product in that same section · edge case · **Effect:** the new product gets the old one's price
**Why not fixed now:** passed review as minor
**Fix prompt:**
> In Design Chamber's `src/shared/watch/place-splice.ts`, in `isOwnRow`, where a level is taken by its class or id name alone (`was.slot`), also check the section's heading or first text (`was.label`) is still there, allowing for one the user changed. Write the failing test first in `test/service/guard/text-cards.test.ts`: the user changes a price in a section with its own class, the agent replaces the product in it and keeps the class, the edit is listed as lost and the agent's file is left as it is. Run the guard history tests and the four gates.


### KI-601: An edit of the user's saved in the same moment as the agent's can be told as the agent's
🟣 Minor · found 2026-12-23 (Windows CI, by reading) · `src/service/whiteboard/board-store.ts`, `src/service/edits/execute.ts`, `src/service/data/{saved,sources}.ts` · owner: backend-developer
**What:** a save records its bytes as our own before it writes them. If the watcher judges an earlier save of the agent's between the two, it reads the agent's bytes and forgets the record, so the user's save is then told as the agent's. The guard's put-back records its bytes again once they are there; the other writers do not.
**Who:** end user editing while the agent saves the same file · **Seen:** one "agent changed" step or notice too many
**Happens:** both saves within a few milliseconds, longer on Windows when another program holds the file · rare · **Effect:** no words are lost
**Why not fixed now:** several writers share the pattern, and nothing is lost
**Fix prompt:**
> In Design Chamber, make every writer that calls `recordOwnWrite` or `selfWrites.record` before a write record the same bytes again right after the write lands, as `write` in `src/service/guard/guard.ts` does. Test it as "a watcher that judges the agent’s bytes while a put-back is being written" in `test/service/guard/guard.test.ts` does. Run all four gates.

### KI-602: Opening the rail's lower drawer on a tablet-sized screen leaves a thin strip of canvas
🟣 Minor · found 2026-12-23 (by the user; files confirmed by reading, not reproduced) · `src/ui/components/drawer-dock.ts` (`columnNeed`), `src/ui/model/surface-model.ts` (`drawerHeight`), `src/ui/styles/rail.css` (`.dc-stage` min-height) · owner: ui-ux-developer
**What:** the only room the docked drawer must leave the canvas is the stage's CSS minimum, one button and a gap. The column's other rows take the rest, so little more than that minimum can be left.
**Who:** end user working on a canvas in the side panel · **Seen:** visible
**Happens:** open the lower drawer on a 1180 x 820 screen · common at that size · **Effect:** only about 70 px of canvas shows above the drawer
**Why not fixed now:** the user chose to log it
**Fix prompt:**
> In Design Chamber's side panel at 1180 x 820, opening the lower drawer leaves about 70 px of canvas. Give the canvas a usable least height above a part-height drawer (`.dc-design[data-docks] .dc-stage` in `src/ui/styles/rail.css`, read by `columnNeed` in `src/ui/components/drawer-dock.ts`), without breaking the short-screen case where the drawer goes full height (`drawerHeight` in `src/ui/model/surface-model.ts`). Reproduce it in the visual harness first, add the case to a scenario, and run all four gates.

### KI-603: In the rail, typing never zooms out below 50%, so a very big new box does not fit
🟣 Minor · found 2026-12-23 (by the user; file confirmed by reading) · `src/ui/wall/drawing-layer.ts` (`TYPING_SCALE_MIN`, `typingZoom`) · owner: ui-ux-developer
**What:** on the rail, the camera that brings a field being typed in into view is held at 50% or closer, so the words can be read. A box bigger than the view at 50% can't be shown whole.
**Who:** end user typing in a box in the side panel · **Seen:** visible
**Happens:** draw a very large box and type in it · edge case · **Effect:** part of the box is out of view while typing
**Why not fixed now:** the user chose to log it
**Fix prompt:**
> In Design Chamber's `src/ui/wall/drawing-layer.ts`, `typingZoom` holds the side panel at `TYPING_SCALE_MIN` (0.5) or closer. When the box being typed in does not fit at that zoom, keep the line with the caret in view, or allow a lower zoom while the words stay readable (`readableScale` and `revealCamera` in `src/ui/model/board/text/edit-box.ts`). Write the failing test first in the edit-box model tests and run all four gates.

### KI-604: Right after a shape is added and picked, a letter runs a tool shortcut
🟣 Minor · found 2026-12-23 (by the user; files confirmed by reading) · `src/ui/whiteboard/tools/box-tool.ts` (`host.made(made.id, 'select')`), `src/ui/whiteboard/tools/board-tools.ts` (`fresh`), `src/ui/wall/feature-draw.ts` (`onKey`) · owner: ui-ux-developer
**What:** a letter is taken as the new item's text only after Ctrl or ⌘+arrow made it (`fresh`). A shape placed with its tool is picked but not `fresh`, so the next letter is read as a tool shortcut.
**Who:** end user adding a shape and typing its label at once · **Seen:** visible
**Happens:** place a shape, then type without pressing Enter · common · **Effect:** a tool is switched on, or a note or sticky is added, and the words are not in the shape
**Why not fixed now:** the user chose to log it
**Fix prompt:**
> In Design Chamber, make a letter typed right after a shape is placed go into the shape, as it already does after Ctrl+arrow (`fresh` and `typesNext` in `src/ui/whiteboard/tools/board-tools.ts`; shapes are placed in `src/ui/whiteboard/tools/box-tool.ts`). It must hold on the design canvas too, where `onKey` in `src/ui/wall/feature-draw.ts` hears the letters first. Escape, Enter or a press elsewhere ends it. Write the failing test first, cover both surfaces in the visual harness, and run all four gates.

### KI-605: Many broken saves of a protected file in a row are told late, one after another
🟣 Minor · found 2026-12-23 (review of the half-written fix) · `src/service/watch.ts` (`inTurn`), `src/service/guard/guard.ts` (`settle`) · owner: backend-developer
**What:** a protected file that does not open is looked at again for up to 1.5 seconds before its save is told, and the batches of one item go out one at a time. When the agent leaves the file broken and saves it again sooner than that, each save waits its own 1.5 seconds, and saves of other files in the same item wait behind them.
**Who:** end user watching a turn in which they changed that file · **Seen:** the item updates late
**Happens:** the user has a change held, and the agent saves a broken file many times less than 1.5 seconds apart without fixing it · rare · **Effect:** ten such saves in 4 seconds told the last one, and another file, about 11 seconds late. It ends by itself, at once when the file is whole, and no words are lost
**Why not fixed now:** an agent rarely saves a broken file that often
**Fix prompt:**
> In Design Chamber's `src/service/watch.ts`, let the batches of an item that wait in `inTurn` become one: while one is on its way out and another waits, add the new files to the waiting one instead of queueing a third. Failing test first in `test/service/core/watch-echo.test.ts`: with a `settle` that takes three debounces, save `index.html` ten times and then `tokens.css`, and `tokens.css` is told within two waits. The two tests there about a save told twice and a second save must stay green. Run all four gates.
