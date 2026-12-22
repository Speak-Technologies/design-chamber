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

### KI-65: On the Android app page and wall screens never started (issue #54): fixed in code, not yet confirmed on the phone
🟣 Minor · found 2026-12-20, cause found 2026-12-21 · `src/guest/frame-feed.ts`, `src/guest/frame-doc.ts`, `src/ui/wall/frame-slot.ts` · owner: backend-developer
**What:** on the OpenChamber 2.11 Android app every page and wall screen stayed on Loading. The cause is now known from the owner's Copy details report (Pixel 10 Pro, Android 17, System WebView Chrome 159, secure context, our panel mounted as a `srcdoc`): "Stopped at: before frame answered ready. Frame load events: 1. frame loaded 156 ms, frame answered ready: never. Self-test: blob never, srcdoc 196 ms, data never." On that WebView a `sandbox="allow-scripts"` frame given a `blob:` or `data:` address fires `load` and never runs its script; a `srcdoc` frame starts. Every design frame was a `blob:` one. Desktop Chrome shows the same signature when the panel's policy forbids `blob:` frames (`frame-src 'self'`), which is how the harness now reproduces it. Why the WebView refuses is not known (no CSP of the host forbids it; Capacitor's `launchIntent` lets `blob:` through).
**The fix (branch `fix/frame-feed-srcdoc`):** blob first, and a blob frame that loaded and did not answer within 0.6 s (or did neither within 6 s) is fed again as `srcdoc` with `<base href="about:srcdoc">`, a new nonce and a new channel; the page remembers and starts later frames as `srcdoc`. Measured in Chrome 159: with that base a relative URL fails to resolve and a `#fragment` link stays in the document, as in a blob document; without it (or with `about:blank`) a `#fragment` link navigates the frame away. An 8 MB `srcdoc` starts in under half a second.
**What stays open:** (1) not confirmed on a real device yet: the owner opens a page and a canvas on the phone with a build of this branch. (2) Blob stays first for the quirks-mode and base differences: a design file with no doctype renders in standards mode in a `srcdoc` frame (quirks mode in a blob one), and a design script in a `srcdoc` frame can remove the base, after which its relative addresses resolve against our package path. The package address itself is no secret from a design either way (a blob design can read it from a `securitypolicyviolation` event's `originalPolicy`), and neither kind of frame can send it anywhere: the guest CSP the frame inherits reaches nothing but our own package files and the sandbox has no popups and no top navigation. (3) If a frame blocks for more than 6 s before its `load` and no other frame on the page has answered by then, it is restarted once as `srcdoc`. (4) Fixed in QA round 1 and listed for the record: the second (`srcdoc`) document is built from the page data and preview as they stand at the fallback; a rewritten design no longer gets a stale `load` that restarted it as `srcdoc` on a healthy desktop (`test/ui/visual/scenarios/frame-feed-reload.mjs`).
**Who:** the OpenChamber user on the Android app · **Seen:** visible · **Happens:** opening a page or a canvas on the Android app · reported, then seen by the owner · **Effect:** before the fix no page or canvas screen showed on the phone
**Why not closed now:** it needs the owner's phone to confirm
**Fix prompt:**
> On the phone with a build of `fix/frame-feed-srcdoc`, open a page and a canvas. If they show, delete this entry. If a screen still says "This didn't load", take **Copy details**: its "Feed:" line says whether the srcdoc document was tried and when. "Feed: srcdoc (fallback ...)" with "frame answered ready: never" means the srcdoc design document does not start either although the tiny self-test one does: look at the bridge under the inherited CSP (`src/guest/bridge/bridge.ts`) with `chrome://inspect/#devices`. "Feed: blob" after 12 s means the fallback did not run: check `frame-feed.ts` gets the frame's `load` (`frame-slot.ts`). Keep `sandbox="allow-scripts"` only, never `allow-same-origin`. Tests: `test/guest/frame-feed.test.ts`, the `no-blob` cases of `test/ui/visual/scenarios/android-zoom.mjs`. Run `npm run typecheck`, `npm run build`, `npm test`, `npm run guest-check`.

### KI-66: A slow but healthy load shows "This didn't load" after 12 s, then recovers (issue #54)
🔵 FYI, a documented change · found 2026-12-21 · `src/ui/wall/frame-slot.ts`, `src/ui/model/wall-model.ts` · owner: ui-ux-developer
**What:** the wall and page stall timer now counts from the design file request (12 s), not from the document. A design that is only slow, a large one on a slow desktop or a held service request, can show "This didn't load" with its stuck step before it finishes. If the document then says ready, the screen shows by itself (the wall and page recover; the Present stage does not and still counts from its document). Nothing is lost; the sentence just appears earlier than before.
**Who:** anyone with a slow service or a very large design · **Seen:** visible · **Happens:** a render that takes over 12 s · rare · **Effect:** a short error state that clears itself, or Try again
**Why not fixed now:** the earlier, request-based limit is what makes the owner's phone report say where it is stuck instead of a bare spinner; raising it would hide the case again
**Fix prompt:**
> If reports of the early error on healthy desktops come in, measure real render times, then raise `WALL_READY_TIMEOUT_MS` in `src/ui/model/wall-model.ts` or make it depend on the design's size (`meta.bytes`, known only after the meta call). Keep `test/ui/wall-stall.test.ts` and the `android-zoom` stall cases in step. Run `npm run typecheck`, `npm run build`, `npm test`, `npm run guest-check`.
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

### KI-69: On the phone wall the first screen can be paused while lower rows are live
🔵 FYI, the owner's call · found 2026-12-21 (QA round 2, four live frames on a phone) · `src/ui/model/wall-model.ts` (`liveBoards`) · owner: ui-ux-developer
**What:** the live budget goes to the boards nearest the centre of the view, so on the phone wall the first screen (Home) can be one of the paused tiles while lower rows are live. Not from the change to four live frames; it shows more with it.
**Who:** the OpenChamber user on a phone · **Seen:** visible · **Happens:** opening a canvas with more boards in view than the budget · common there · **Effect:** the first screen says Paused until it is panned to the centre
**Why not fixed now:** which boards should win (the first screens, or the nearest) is a product decision
**Fix prompt:**
> Ask the owner whether the first screens should win a tie or always be live. Then change the order in `liveBoards` (`src/ui/model/wall-model.ts`), test first in the wall model tests, and check `phone` and `android-zoom` in the harness. Run `npm run typecheck`, `npm run build`, `npm test`, `npm run guest-check`.


### KI-550: A design linked to the wrong chat before 0.10.3 stays linked to it
🟣 Minor · `src/guest/flows.ts:142` · A design linked to the wrong chat before 0.10.3 stays linked to it: 0.10.3 stops a chip on another project's chat from taking over a design but does not repair wrong links. Comments keep going to that chat until it is deleted. The right chat can't be told from the files. Fix prompt: add a 'Use another chat' action to a design's menu that sets `sessionId` to null through `PATCH /designs/:slug`, so the next comment starts a new linked chat; add a flow test and run the gates.

### KI-551: The design tools can't find their setup file when OpenCode's config folder was moved
🔵 FYI · found 2026-12-22 (hands-on test of 0.10.3) · `src/plugin/run-cli.ts` (`runtimeRecordFile`), `src/shared/app-data.ts` · owner: backend-developer
**What:** on Linux with `XDG_CONFIG_HOME` set for OpenChamber itself, the service can write `runtime.json` under that folder while the plugin always reads `~/.config/design-chamber/`, so `design_check`, `design_list` and `design_read` answer "Design Chamber hasn't set up its check tool yet", and opening the panel does not help.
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
