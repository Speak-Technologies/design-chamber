# Design Chamber — Known Issues

Minor issues found in review and accepted for now. Each has a fix prompt: paste it to the
owning agent to fix it. **When an entry is fixed, delete it** in the same commit — this file
lists what is open, git history holds what was closed. Anything serious does not belong here;
it blocks the merge instead. Anything nobody can hit does not belong here either: an entry is
added only if it passes the 🟣 gate (who it reaches, seen or unseen, can it actually happen).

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

### KI-35 — Links in system notes on the board look clickable but only select the card
🟣 Minor · found 2026-11-26 · `src/service/systems/markdown-html.ts:294` · `src/ui/systems/system-board.ts` (click overlay → `hit-test`) · owner: backend-developer
**What:** the board now draws markdown links as underlined `<a>` elements, but the system board puts a click overlay over the frame that turns every click into an entry hit-test, and `system-board.ts` has no `open-external` handling. Clicking a link selects the note instead of opening anything.
**Who:** end user reading a system's notes on the board · **Seen:** visible: an underlined link that does nothing when clicked
**Happens:** any note or overview with a link, clicked · common · **Effect:** mild confusion; the address is still readable by hovering in the panel's raw text
**Why not fixed now:** out of this diff's scope (the overlay predates it) and low impact
**Fix prompt:**
> In Design Chamber's system board, choose one: (a) make links work: when the board's hit-test lands on a `.dc-md-link`, ask the host to open http(s) and mailto addresses through the same external-open path designs use (`frame-messages.ts` `open-external`), and ignore relative ones; or (b) stop them looking clickable on the board by styling `.dc-md-link` there without the underline-as-affordance and adding the address after the label as the living page does. Add a test for the chosen behaviour (a view-model or generator test), and update `documentation/pages/design-systems.md`. Run `npm run check`.

### KI-36 — Pattern and brand bodies that open with their own title show it twice
🟣 Minor · found 2026-11-26 · `src/service/systems/specimen-html.ts` (`entryTextCard`, `entryTextRow`) · owner: backend-developer
**What:** a note whose markdown body opens with its own title as a heading shows that heading once (`withoutLeadingTitle`, from the markdown PR), in every board layout including table rows. Pattern and brand entries don't get the same treatment: a `patterns/<id>.md` that starts with `# App frame` under an entry titled "App frame" shows the title as the card's label and again as the body's first heading, and in a table row both in the Title cell and at the top of the Guidance cell.
**Who:** the user reading a system's Patterns & voice or Brand & marketing on the board or the living page · **Seen:** yes, a repeated heading (nexus's patterns all do this)
**Happens:** whenever the agent starts a pattern or brand file with its title, which agents commonly do · **Effect:** a little visual noise; nothing is lost or wrong
**Why not fixed now:** the markdown PR chose notes only; extending it to patterns and brand is a product call, not part of merging the layout hints
**Fix prompt:**
> In `src/service/systems/specimen-html.ts`, pass pattern and brand bodies through `withoutLeadingTitle(entry.text, entry.title)` in `entryTextCard` and `entryTextRow`, as notes already are (drop the `isEntryText` branch in `entryTextRow`). Extend the "markdown bodies render inside card, compact, full and table runs" test in `test/service/systems/specimen-html.test.ts` so a pattern shows its title once in every layout, both profiles. Update the board paragraph in `documentation/pages/design-systems.md` ("A note whose body opens with its own title…") to say notes, patterns and brand entries. Bump `BOARD_GENERATOR_VERSION` and `LIVING_PAGE_GENERATOR_VERSION`. Run `npm run check`.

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

### KI-42: The specimen board doesn't point to the system's screens
🟣 Minor · found 2026-11-27 · `src/service/systems/specimen-html.ts` (`patternsParts`, `brandParts`) · `src/ui/systems/system-board.ts` · owner: backend-developer, then ui-ux-developer
**What:** the design (`documentation/specs/system-builder-depth.md` §4.6) had the board list a system's screens as a link row to the Screens view. Phase 2 left it out, so a system's page templates and marketing screens appear only behind the Board / Screens switch, never on the board or in its check pictures.
**Who:** the user reading a system on the board, and the agent reading the board pictures · **Seen:** visible as an absence: Patterns & voice and Brand & marketing don't mention screens the system has
**Happens:** any system with `screens`, viewed on the board · common for full systems · **Effect:** screens are easy to miss; the switch still reaches them, and the check still draws them
**Why not fixed now:** cut from Phase 2 to keep T12a and T13 on the route and the view; a new board entry kind touches the shared entry pattern and the board script
**Fix prompt:**
> In Design Chamber, make the specimen board point to a system's screens. In `src/service/systems/specimen-html.ts`, after the entries of Patterns & voice (screens of kind page, pattern or state) and Brand & marketing (kind marketing), add a "Screens" row: one compact card per screen with its title, kind and sizes (no frame, no screen markup), carrying `data-dc-entry="screen:<id>"`. Add `screen` to `BoardEntryKind` and `screen:[a-z0-9-]{1,40}` to `BOARD_ENTRY_PATTERN` in `src/shared/system-board.ts`, with `sectionOfEntry` answering patterns or brand by kind. In `src/ui/systems/system-board.ts`, a hit on a `screen:` entry switches the stage to Screens and opens that screen (in the rail, its one-screen view). The living page keeps its screen pictures and gets no link. Bump `BOARD_GENERATOR_VERSION`. Tests: a generator test for the row and its escaping, a `system-board` entry-key test, and a UI model test for the switch. Update `documentation/pages/design-systems.md` and `documentation/features/design-systems.md`. Run `npm run check`.

### KI-43: Board comments read Sent before the agent has them
🟣 Minor · found 2026-11-27 · `src/ui/systems/system-ask.ts` (`sendSystemComments`, `deliverSystemMessage`) · owner: ui-ux-developer
**What:** Send comments marks the comments sent as soon as the message is handed over. When the linked chat is busy the text is only appended to its message box (`compose`), and when another chat is selected it is queued in the outbox for that chat; in both cases the comments already read **Sent**. If the user clears the box or never opens that chat, the agent never gets them.
**Who:** the user sending board comments while the system's chat is busy or not selected · **Seen:** visible: pins and rows say Sent to chat
**Happens:** send while the agent is working, or from the rail with another chat open, then discard the text · edge case · **Effect:** the comments look delivered but weren't; Reopen and send again recovers them
**Why not fixed now:** the outbox has no delivery receipt for system messages, and the busy case leaves sending to the user by design
**Fix prompt:**
> In Design Chamber, mark board comments sent only when the agent will get them. In `src/ui/systems/system-ask.ts` `sendSystemComments`, call `markSent` only when the outcome is `sent` or a new chat started. For `composed`, leave the comments open and show "Added to the chat's message box. Send it there, then mark these sent." with a **Mark sent** action. For `outbox`, put the comment ids in the `PUT /outbox` body's `commentIds` (today `[]`) and have the outbox delivery path mark them sent through `POST /systems/:id/comments/mark-sent` when it delivers, as design comments do. Add model tests for the three outcomes and update `documentation/features/design-systems.md` ("Send comments") and `documentation/pages/design-systems.md`. Run `npm run check`.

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

### KI-46: A full disk during a picture or PDF export reads as "something went wrong"
🟣 Minor · found 2026-12-19 · `src/service/export/jobs.ts:154` · owner: backend-developer
**What:** a write that fails while an export job is staging its files (disk full, the export folder turning read-only, a quota) reaches `failureOf` as a plain Node error, so the job ends with "The export stopped because something went wrong. Try again, and if it keeps happening, run Check." The spec's sentence for this state is "Couldn't save to <folder>: <reason>." (phase-3-technical §10, requirement spec item 14 States). Only a failure while the staging folder is created or the file is moved into place gets that sentence today. The log line `export.unexpected` also carries only the error's name ("Error"), never its code.
**Who:** the OpenChamber user · **Seen:** visible, a wrong reason in the export notice
**Happens:** the disk fills up, or the export folder stops taking writes, while pictures are being written (reproduced by making the staging folder read-only mid-job, for PNG and PDF) · rare · **Effect:** the notice sends the user to Check, which finds nothing; nothing is half-written and the staging folder is removed
**Why not fixed now:** rare, nothing is lost, and a second try after freeing space works.
**Fix prompt:**
> In `src/service/export/jobs.ts` `failureOf`, treat an error with a filesystem `code` (`ENOSPC`, `EDQUOT`, `EACCES`, `EPERM`, `EROFS`, `EIO`, `EFBIG`, `EMFILE`) as a save failure: code `save-failed` and the sentence from `folderErrorSentence` (`src/service/root.ts`) with the export folder's path. The picture runners know the folder (`delivery.dir`), so the simplest way is to catch such errors in `runPictures`, `runPdf` and `runWall` (`src/service/export/runners.ts`) and rethrow `new DeliveryError(saveFailedSentence(error, delivery.dir))`. Log the error's `code` (never its path or message) in `export.unexpected`. Add a test in `test/service/export/jobs.test.ts`: a handler whose `run` rejects with `Object.assign(new Error('x'), { code: 'ENOSPC' })` ends `failed` with a sentence that starts "Couldn't save to" and never the generic one. Mutation-check it by removing the new branch. Run `npm run check`.

### KI-47: The capture browser still calls Google on its own during every capture
🟣 Minor · found 2026-12-19 · `src/service/check/cdp.ts:123` · owner: backend-developer
**What:** `captureBrowserArgs` says the capture browser makes no background traffic, but Chrome 159 with those flags still asks the egress proxy for `clients2.google.com`, `www.gstatic.com`, `www.google.com`, `accounts.google.com` and (when the page has a form) `content-autofill.googleapis.com` during a capture. The proxy treats them like any public host and connects. Reproduced with a capture of a confirmed `localhost` page whose own requests were all local: the proxy's lookup saw those five names.
**Who:** the OpenChamber user · **Seen:** silent, extra connections from their computer to Google on each capture, also when the page is their own local app; these share the capture's 50 MB and 64-connection limits
**Happens:** any capture · common · **Effect:** nothing visible; no private address is reached (the policy still judges every connection), but the capture is not limited to the page's own requests as the comment and `documentation/features/references.md` suggest
**Why not fixed now:** it is Chrome's ordinary traffic to public hosts, not a way around the address policy; the right flag set needs trying against a real browser.
**Fix prompt:**
> In `src/service/check/cdp.ts` `captureBrowserArgs`, add the flags that stop Chrome's own traffic (start with `--disable-features=AutofillServerCommunication,OptimizationHints,OptimizationGuideModelDownloading,MediaRouter,Translate`, `--disable-component-extensions-with-background-pages`, `--metrics-recording-only`, `--no-service-autorun`, `--disable-breakpad`; that set removes the autofill call but not the other four, so find what does, or refuse them in the proxy by name when the page did not ask for them). Add a Chrome e2e test in `test/service/capture/run.e2e.test.ts` that captures a local page with a `lookup` seam recording every name and asserts only the page's own host was looked up. Mutation-check it by removing the new flags. Update the comment and `documentation/features/references.md` to say what is true. Run `npm run check`.

### KI-48: A capture cut off by the service stopping leaves its browser profile behind
🟣 Minor · found 2026-12-19 · `src/service/capture/run.ts:525` · owner: backend-developer
**What:** the throwaway profile (`dc-capture-*`) and the staging folder (`.chamber/capture-*`) are removed in the job's `finally`. When the service process is killed while a capture runs, nothing removes them later: on Windows and macOS the profile sits in the OS temp folder and is never swept; on Linux it sits in the design's `.chamber/` and is only swept by the next capture into that same design, 10 minutes or more later. The spec (`phase-3-technical.md` §13) says startup sweeps `.chamber/capture-*` leftovers; no startup sweep exists for either folder.
**Who:** the OpenChamber user · **Seen:** silent, a folder with the captured page's browser cache and cookies stays on disk
**Happens:** OpenChamber is quit or the service crashes during the up to 20 seconds a capture runs · rare · **Effect:** a few MB left in the temp folder or the design's `.chamber/`; nothing reads it again and it is never exported or shown
**Why not fixed now:** rare and nothing uses the leftover; every normal exit path (done, failed, timed out, cancelled) removes both folders (checked).
**Fix prompt:**
> Add a sweep for capture leftovers that does not wait for the next capture of the same design: at service start (where `.dc-export-*.tmp` is swept, `src/service/export/deliver.ts`) remove `dc-capture-*` folders older than 10 minutes from the OS temp folder, and `dc-capture-*` and `capture-*` from each design's `.chamber/` (reuse `removeStaleWorkDirs` from `src/service/thumbnails.ts`). Add a test in `test/service/capture/` that plants an old `dc-capture-x` and `capture-x` folder on a scratch root and asserts the sweep removes them and leaves a fresh one. Run `npm run check`.

### KI-49: A handoff fails when two of its files would get the same name in the bundle
🟣 Minor · found 2026-12-19 · `src/service/handoff/build.ts:128` and `:131` · owner: backend-developer
**What:** the bundle names a picture `screens/<screen id>-<viewport id>.png` and puts every design file that is not HTML or CSS under `assets/`. Two different sources can land on one name: screens `home` and `home-wide` with viewports `wide-laptop` and `laptop` both give `screens/home-wide-laptop.png`, and a screen that reads both `logo.png` at the design root and `assets/logo.png` gives `assets/logo.png` twice. The staging writer never replaces a file, so the second write fails and the whole job ends with "Couldn't prepare the handoff because something went wrong. ... Try again." Both reproduced through the job on a scratch root. Viewport ids that differ only by letter case would do the same on Windows and macOS.
**Who:** end user handing off such a design · **Seen:** visible, but the sentence names no cause and trying again fails the same way
**Happens:** screen and viewport ids that join to the same text, or the same file name in the design root and in `assets/` · rare · **Effect:** that design cannot be handed off or exported as a bundle until an id or a file is renamed; the previous `handoff/` folder stays as it was
**Why not fixed now:** it needs an unusual pair of names, nothing is lost, and renaming works round it
**Fix prompt:**
> In `src/service/handoff/build.ts`, make the bundle's names unique instead of failing. For pictures, keep `screens/<screen>-<viewport>.png` and, when that name (compared case-insensitively) is already taken in this build, add `-2`, `-3`; `HANDOFF.md` already prints the name from the `pictures` map, so it stays right. For design files, keep `bundleRelOf` and resolve a clash the same way before the extension (`assets/logo-2.png`), remembering the mapping so nothing is written twice. Add two cases to `test/service/handoff/build.e2e.test.ts`: a canvas with screens `home` and `home-wide` at viewports `wide-laptop` and `laptop` ends `done` with four pictures and four picture lines in HANDOFF.md, and a screen reading `../logo.png` and `../assets/logo.png` ends `done` with both files in `assets/`. Run `npm run check`.

### KI-50: The handoff says little about a design system that lives in the project
🟣 Minor · found 2026-12-19 · `src/service/handoff/build.ts:109` and `src/shared/agent/handoff-prompt.ts:178` · owner: backend-developer
**What:** two lines of the handoff spec are not built. `HANDOFF.md` names the linked design system but not where it lives in the repo (requirement spec item 16, the `HANDOFF.md` row and the repo-backed edge case), and the token map reads only the chosen project's token files, never the linked repo-backed system as a second, named source (`phase-3-technical.md` AD-13, B16-2).
**Who:** the coding agent, and so the user who handed off a design made with a repo-backed system · **Seen:** silent
**Happens:** every handoff of a design whose system lives in a project repo · edge case (few designs use one) · **Effect:** the coder is not pointed at the system's folder, and system tokens the project scan does not pick up are listed as "No match in the project (new)" although the project already has them. The prompt still tells the coder to use the project's own tokens first and to ask before adding global ones
**Why not fixed now:** the map still matches by value every token file the project scan reads, and the prompt tells the coder to use the project's tokens first; what is missing is the system's name as a source and its location
**Fix prompt:**
> In the handoff job (`src/service/handoff/build.ts`, `tokens.ts`), when the design's system copy (`system/COPY.json`) belongs to a repo-backed system, read that system's record from the system store by the copy's id (read only, never the repo for writing) and (1) add its location to the "Design system" line of `HANDOFF.md` as a path relative to its project, through `mdText`, never an absolute home path; (2) when its project is the chosen project, add its tokens to `matchTokens` as a second source and name it in the row ("in the design system at <location>"). Keep the caps in `token-map.ts`. Add a case to `test/service/handoff/build.e2e.test.ts` with a scratch project holding a system folder: the index names the location, a token only the system has is listed as matching, and the project tree hash is unchanged. Run `npm run check`.

