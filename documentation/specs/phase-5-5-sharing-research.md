# Phase 5.5 sharing research: a shared Google Drive folder

Status: research report, 2026-12-19. No product decision is made here. It answers the owner's question: can we recommend a shared Google Drive folder as the way to share designs, whiteboards, charts and documents, with no hosted Design Chamber service?

How to read the evidence. Every claim about a third-party product carries a source tag like [S3] (list at the end) and one of three labels:

- **Verified**: said by the vendor's own help page that I read.
- **Reported**: said by a third party (forum, blog, issue tracker). Useful, not proof.
- **Unverified**: from memory or inference, or a gap I could not close. Each one is in the spike checklist (section 8) so it can be tested.

Nothing was run against the real `~/Documents/Designs`, and no sync client was tested hands-on. Part 2 is reasoned from the code and the spec (file and function named, line numbers are from this branch on 2026-12-19). "Traced" means I followed the code path by reading it, not by running it.

## 1. The answer in short

A shared Drive folder works for **taking turns**: a small team (2 to 5 people), each on Windows or macOS, mostly one person per design at a time, reviewing later. It does not work as **live collaboration**, and today Design Chamber would lose data on it in three places (version history, comments and the stale-copy overwrite of a design file). Those three need fixing first. Linux people have no official Drive client, so on Linux the folder is second-class (section 3).

The honest product line is: "shared folder, not shared canvas". We can add near-live refresh, a "someone else changed this" state, presence by heartbeat file and a read-only mode. We cannot add live cursors, real-time co-editing or enforced roles.

## 2. How synced folders behave (question 1)

### 2.1 Google Drive for desktop

| Topic | What is known | Label and source |
|---|---|---|
| Modes | **Stream**: files live in the cloud, a virtual drive shows them, local space is used for files you open or pin. **Mirror**: a full local copy in a normal folder, always available offline, works when the app is not running. | Verified [S1] [S3] |
| Which content can do what | My Drive can stream or mirror. **Shared drives can only be streamed.** "Shared with me" is not a folder you can sync: add a shortcut to My Drive. | Verified [S1] [S3]; the shortcut part Reported [S23] |
| Offline pin for streamed files | Right-click a file or folder, Offline access, Available offline. Works for shared drives too. Needs the app running and the account connected. | Verified [S3] |
| Unsynced edits in stream mode | Kept in a local cache and "can be lost if the cache is cleared or corrupted". Mirror keeps them as plain local files. | Verified [S3] |
| The virtual drive | Looks like a FAT file system (4 GB file limit). Network volumes (SMB, NFS) are not supported. Cache needs APFS, HFS+ or NTFS. | Verified [S2] [S4] |
| Where it is on disk | Windows: a drive letter for stream (default can be changed), a folder for mirror. macOS 12.1 and later streaming uses Apple's File Provider, under `~/Library/CloudStorage/...`, location not changeable. | Verified [S3] [S24] |
| Platforms | Windows 10 and up (64-bit), Windows 11 ARM64, macOS Ventura 13 and up. **Linux: "The desktop version isn't available"**, use Drive on the web. | Verified [S2] |
| Change events (`fs.watch`, `ReadDirectoryChangesW`, FSEvents, inotify) | Stream mode: one user report that a Windows file manager got no change notifications for the streaming drive until a manual refresh, and an older answer that online-only files raise no event until downloaded. Mirror mode writes real local files, so events are expected, but I found no source either way. | Reported [S17] [S18]; mirror Unverified |
| Sync delay | No figure from Google. Third-party reports range from seconds to a few minutes. | Unverified (measure in the spike) |
| Conflicts | Google does not publish a naming format I could find. Reports describe a second copy next to the file. One report says that when a file is replaced in Drive while a PC has unsynced edits to it, the edits end up in the trashed original, with no visible conflict copy. The only first-party statement: when switching stream to mirror into a folder with differing content, "Drive for desktop keeps both". | Reported [S21] [S31]; Verified [S1] for the switch case only |
| Same name twice | Drive allows two items with the same name in one folder (a mount may show one of them). | Reported [S14] |
| Locking | No general file lock found. The only presence feature documented is for Microsoft Office files. | Absence in pages read, treat as Unverified [S3] |
| Rename-over (our atomic write) | One developer reports that writing a temp file and renaming it over the original makes Drive see the old file vanish and a new one appear (new file id) on a Mac mount. For us the id only matters for per-file Drive shares and Drive comments. | Reported, single author [S19] |
| Temp folders | Older Drive clients created hidden `.tmp.driveupload` and `.tmp.drivedownload` folders inside synced folders. | Reported, may be outdated [S20] |
| Limits | Shared drive: 1,000,000 items including files, folders, shortcuts and items in trash (older pages say 500,000), 100 nested folder levels, 5 TB file, 750 GB per day per user upload. You cannot move a folder from My Drive into a shared drive using Drive for desktop. | Verified [S5] (older figure [S5b]) |
| File names and paths | No simple forbidden-character table found for Google. Windows still enforces its own 260-character path limit in many apps. | Unverified for Google; the Windows limit is Verified [S10] |

### 2.2 Others, for comparison

| Product | Conflicts | Placeholders | Limits and notes | Linux |
|---|---|---|---|---|
| **Dropbox** | A second file named with the editor, "conflicted copy" and the date; "the last version saved will always appear as the conflicted copy". Also made when a file is left open on another computer and auto-saves. No general locking: the help page tells people to move the file out of the folder or use the badge to take turns. [S7] Verified | Smart Sync online-only files exist (not read in detail) Unverified | Case conflicts are their own error page [S7]. Dropbox uses inotify on Linux, so the watch limit matters. Reported [S29] | Official client. Needs ext4, zfs, ecryptfs, xfs or btrfs. Verified [S8] |
| **OneDrive** | Duplicate-name conflicts when two PCs sync at once or someone edits offline; the fix advice is to rename and save again. [S9] Verified. Exact copy name format: Unverified (commonly the computer name is appended) | Files On-Demand. Network or mapped drives cannot be the sync location. Symlinks and junctions are not supported. [S9] Verified | Not allowed in names: `" * : < > ? / \ \|`, leading or trailing spaces; names `.lock`, `CON`, `PRN`, `AUX`, `NUL`, `COM0-9`, `LPT0-9`, `_vti_`, `desktop.ini`, anything starting `~$`. TMP files do not sync. Full path under 400 characters. About 300,000 items recommended. [S9] [S10] Verified | No official client found. Unverified |
| **iCloud Drive** | Conflict copy naming not confirmed (a low-quality source says "(conflicted copy from DeviceName)"). Unverified | Optimise Mac Storage evicts file data and leaves an empty-extents stub, which downloads when read. Names are changed (a digit added) when case clashes arise. [S11] Verified | BSD flags (including the lock flag) can cause sync errors. Extended attributes do not sync. [S11] Verified | None. Unverified |
| **Syncthing** (no cloud, devices talk directly) | The older file becomes `<name>.sync-conflict-<date>-<time>-<modifiedBy>.<ext>`. [S12] Verified | None, files are real | Both devices must be online at some point to exchange changes. Unverified | Native. Unverified |

Across all of them: **no vendor promises real-time delivery, and none has general file locking**. A rename-over write is normal for editors, so every client handles it somehow, but the result (new id, two files, or silent replacement) differs by product.

## 3. Linux: what exists for Google Drive

Google has no desktop client for Linux [S2]. Options as of late 2026 (all Reported unless noted):

| Option | What it is | Fit for Design Chamber |
|---|---|---|
| **rclone mount** | A FUSE view of Drive. Remote changes are polled (default `--poll-interval` 1 minute, directory cache 5 minutes), write-back to the cloud after 5 seconds by default, caching mode `writes` or `full` is needed for normal editors. [S13] Verified. Drive duplicates (same name twice) need `rclone dedupe`. [S14] A user could not get inotify events for new files on a mount. [S15] | Weak. Our Linux watcher uses inotify on each folder (`src/service/folder-watch.ts`), which will see our own writes but probably not other people's. We would run on the 3 second poll backstop and see changes at the rclone poll interval (about 1 minute). Hard links and some rename behaviour may fail (section 4, item 6). |
| **rclone bisync** | Two-way sync between a real local folder and Drive, run on a schedule. | Better: the local folder is a normal folder, so events and atomic writes work, at the price of periodic conflicts that bisync resolves by its own rules (not read). Unverified |
| **Insync** | Paid desktop client with Linux support, bidirectional sync with conflict handling [S16]. | The most "like Windows or Mac" option. Unverified for our write pattern. |
| **GNOME Online Accounts / GVFS** | The old "Drive in Files" route. Dropped in GNOME 50 (March 2026), so Ubuntu 26.04 no longer has it. [S16] | Not suitable anyway (browse only). |
| **Web only** | Drive in a browser. | View of exported PDFs and images only. Does not run our service. |

Verdict for Linux: possible with Insync or rclone bisync after a test, not something to promise. If Linux users are core to the team, Syncthing (section 5) is the better fit.

## 4. What breaks in Design Chamber today (question 2)

Setting: the designs root sits inside a folder that Drive, Dropbox or OneDrive syncs, and two or more people run Design Chamber on it, each with their own service. A single user on a synced folder is much safer, but a few items below also bite there (marked "single user too").

Risk classes: **Data loss** (a person's work or history disappears with no clear sign), **Lost in practice** (the data exists but sits where nobody looks), **Cosmetic** (wrong or noisy, nothing lost).

| # | What happens | Where in the code | Class |
|---|---|---|---|
| 1 | **Version history can be deleted by another machine.** After every snapshot the service deletes every object not named by *its own* copy of `.versions/index.json`, its backup, or its damaged copies (no grace period). If machine A has not yet received machine B's new index but has received B's new objects, A deletes them. B's version then lists files that no longer exist, so restoring it fails or is refused. Traced. | `src/service/versions.ts` `collectGarbage` (called at the end of every snapshot, about line 796) | **Data loss** (history, not the live design) |
| 2 | **Two machines write the same index and the same version number.** Each takes `n = max(index.next, latest.n + 1)` from its local index, appends and commits `index.json`. Two machines produce two `v13` entries, and the last upload wins or a conflict copy appears that the service never reads. Each machine also snapshots after 8 seconds of quiet, and every incoming change from the other person counts as a content change, so snapshots multiply. Traced. | `versions.ts` snapshot (about lines 730 to 800), `shared/limits.ts` `VERSION_QUIET_MS` | **Data loss** (history entries) |
| 3 | **A stale local copy silently overwrites a remote edit.** Every write is "compare, then rename", but the compare is against the local file. If A's agent changed `index.html` and the sync has not reached B yet, B's hand edit or restore compares against B's old bytes, passes, and replaces. When the sync meets, one version wins, or the loser lands in a hidden conflict file or a trashed original. The pre-edit version snapshot (the safety net) is then written into the same shared version store as items 1 and 2. Traced. | `src/service/paths.ts` `replaceFileIfHashUnchanged`, `replaceFileIfUnchanged`; hand edits and screen writes call them (SPEC section 9.16, section 6.3) | **Data loss** (design content) |
| 4 | **Comments are one file with no merge.** Comments, `sessionId`, `projectDirectory`, flags and the system fields live in `.chamber/state.json`, written whole with `writeFileAtomic`. Two people commenting within the sync window: one comment is lost or ends up in a conflict copy. A `Comment` has no author field, so even when all survive, nobody can tell who wrote what. | `src/service/store.ts` (state write about line 400), `src/shared/types.ts` `Comment` | **Data loss** (comments) |
| 5 | **Conflict copies are invisible.** The service only reads `design.json`, `.chamber/state.json`, `index.html`, `screens/*.html` and so on by exact name. A copy such as `design (1).json`, `index (conflicted copy 2026-12-19).html` or `.sync-conflict-...` is not read. A conflicting design folder `my-design (1)/` fails the slug rule (`^[a-z0-9][a-z0-9-]{0,62}$`) and is not listed. The edit exists on disk but nobody is told. | `src/shared/limits.ts` `SLUG_PATTERN`, `src/service/watch.ts` (`isSlug` filters), `store.ts` `isDesignFolder` | **Lost in practice** |
| 6 | **The hard-link move may fail.** `moveNoReplace` publishes with a hard link, and handles the "no hard links here" errors (`EPERM`, `ENOTSUP`, `ENOSYS`, `EXDEV`) by falling back to a rename. A FAT-like virtual drive or a FUSE mount may answer with another code. Then trash, duplicate or restore throws and the user sees an error. Which code each drive returns: Unverified. | `src/service/paths.ts` `moveNoReplace` (line 420), `NO_HARD_LINK_CODES` | Cosmetic to annoying (an error, no loss) |
| 7 | **Machine-specific files are shared and fight.** (a) The root `AGENTS.md` guide embeds the root path and the OS separators (`buildAgentGuide`), the service rewrites it when its text is "outdated". A Windows and a Mac user each see the other's file as outdated and rewrite it: a never-ending sync ping-pong, plus conflict copies. Traced. (b) `.chamber/bin/dc` and `dc.cmd` bake in `process.execPath`, the CLI path and `--root` of the machine that wrote them (`buildLaunchers`); the other person's `dc check` then points at a program that does not exist on their computer. Traced. (c) `.chamber/RULES.md` and the review messages name the absolute design folder (SPEC lines 895, 2473 and 2540); whether the other machine rewrites it: Unverified. (d) `projectDirectory` in the design is an absolute path from one computer, so project grouping and Work Status filtering do not match on another. | `src/shared/agent/guide.ts` `buildAgentGuide` (line 142), `src/service/agent-setup.ts` (line 310), `src/service/check/launcher.ts` `buildLaunchers`, `src/shared/types.ts` `projectDirectory` | Cosmetic, except (b): the agent's check command breaks for the second person |
| 8 | **Linked chat belongs to one person.** `sessionId` points at a chat that exists only in the first person's OpenChamber. "Continue in chat" and "send comments" open or start a new chat on the other machine (BRIEF says "new chat if none/gone"), so the history is not shared. Works as designed, but surprising. | `src/service/session-links.ts`, BRIEF "Linked chat" | Cosmetic |
| 9 | **The undo ledger and page data are shared files.** `.chamber/edits.json` (the hand-edit ledger behind Undo) and `.chamber/page-state.json` are single files, written whole. A second machine's appends are lost or clobbered, and an Undo on a stale ledger can reverse a step the other person did not expect. The folders registry `.chamber/folders.json` has the same shape (SPEC sections 6.9, 9.16, 9.17). Spec-level: I did not trace each write. | SPEC 6.9, 9.16, 9.17 | Lost work, small |
| 10 | **Placeholders turn reads into downloads.** A snapshot reads every tracked file (`readFile` in the snapshot loop), the echo filter reads files to hash them (`self-writes.ts` `isEcho`), and render and export read all assets. On a streamed or evicted folder each of these downloads data, can be slow, and fails with a read error when the sync app is closed or offline. A failed read makes the snapshot "torn" and skipped, which silently removes the safety net that item 3 relies on. Fingerprints only `stat`, which is cheap. | `versions.ts` snapshot loop (line 746), `src/service/self-writes.ts` `isEcho` | Annoying; weakens item 3 |
| 11 | **Change events may never arrive.** On a streaming virtual drive or a FUSE mount, `fs.watch` and inotify can stay silent for other people's changes. The watcher counts as "healthy", so the 3 second poll only gives each design a full check every ten ticks (`SWEEP_TICKS`), so a change shows up within about 30 seconds *after* the file has landed, on top of the sync delay. Nested changes (`assets/img/a.png`) take the same. Works as designed for OneDrive roots. | `src/service/watch.ts` `startWatcher`, `takeFingerprint`, `SWEEP_TICKS`; `folder-watch.ts` | Cosmetic (late updates) |
| 12 | **Our own temp files travel.** `writeFileAtomic` writes `.<name>.tmp-<pid>-<rand>` and renames it. The sync client may upload the half-written temp, then see it removed. The watcher ignores dot files, so Design Chamber is fine, but the cloud sees churn, and a client that locks the file mid-sync is why Windows rename retries exist (`renameWithRetry`, 5 tries, 400 ms). | `src/service/paths.ts` `writeFileAtomic`, `renameWithRetry` | Cosmetic; load on the sync client |
| 13 | **Thumbnails regenerate on every machine.** Each service re-renders `.thumb.png` in headless Chrome when it sees a content event, writes `.thumb.png` and `.chamber/thumb.json` into the shared design folder, and those writes sync back. | `src/service/thumbnails.ts` | Cosmetic (CPU, sync traffic, possible conflict copies) |
| 14 | **Path length and name rules (single user too).** The version store adds `.versions/objects/ab/<64 hex>` (about 84 characters) under the design. On Windows with a 260 character app limit [S10], a root longer than about 120 characters risks files that cannot be opened. OneDrive roots are usually long (`C:\Users\name\OneDrive - Company\...`). Slugs are safe, but agent-written asset names (spaces, accents, `:` or trailing spaces) are not checked against OneDrive's rules [S9]. | `src/shared/limits.ts`, `versions.ts` `putObject` | Annoying (sync errors on a few files) |
| 15 | **Item counts (single user too).** Content-addressed `.versions/objects/**` makes many small files (up to 100 versions x 1,000 files per design, `VERSIONS_KEEP`, `SNAPSHOT_FILES_MAX`), plus `.trash/`. A shared drive stops at 1,000,000 items counting trash [S5], OneDrive advises 300,000 [S9]. | `shared/limits.ts` | Cosmetic until large |
| 16 | **Echo filter and "who changed this" are per machine.** `self-writes.ts` remembers only this process's own writes. Another person's write looks like an agent write, so there is no "Maya changed this" message today. The edit ledger that tells the agent about hand edits is also local. | `src/service/self-writes.ts`, SPEC section 9.4 | Cosmetic (missing feature) |
| 17 | **Chat and settings stay local, which is good.** `settings.json`, `view.json` and `runtime.json` live in the per-user app data folder (SPEC lines 716 to 748, `designChamberDataDir`), not in the root, so the root path, the Chrome path and what each person has open never collide. | `src/shared/app-data.ts` | Fine |

Single-user note: items 5, 10, 11, 12, 14 and 15 also happen with only one person on a synced root, which is the case the existing 3 second poll was built for.

Working today and worth keeping: the dot-prefixed temp names and dot folders are skipped by the watcher; the poll backstop exists for roots that drop events; the compare-and-swap protects against the agent and the service racing on **one** machine; the version index recovers from a damaged file using its backup (`loadIndex`).

## 5. What "live" can honestly mean on a synced folder (question 3)

Everything here rides on the sync client, so every feature is **eventually consistent**: a change appears when the client delivers it, which can be seconds, minutes, or never if someone is offline.

### What we can offer

| Feature | How | Honest label in the UI |
|---|---|---|
| **Near-live refresh** | Already there: the file watcher plus the 3 second poll (about 30 seconds worst case, section 4 item 11). Add a small "Last change arrived 2 min ago" line so people understand the delay. | "Updates as your sync app delivers them" |
| **Presence** | Each service writes one tiny file it alone owns, `<root>/.chamber/presence/<user-id>.json`, with display name, the design and screen open, and a timestamp, refreshed every 30 to 60 seconds while a design is open and removed on close. Others read the folder. One writer per file means no conflicts. Treat a file older than about 3 minutes as gone. | "Recently open" (never "online now") |
| **"Someone else changed this"** | We already know which writes are ours (`self-writes.ts`). Any other change to an open design is "external". Add a one-line author stamp (`.chamber/activity/<user-id>.json`, one writer each) so the banner can say who and when, with "Reload" and "See what changed" (a version compare). | "Maya's change arrived" |
| **Soft editing hint** | Presence lists who has the same design open. Show "Maya has this open" before a hand edit. Advice, never a lock. | "Heads up" |
| **Read-only viewer mode** | Two levels. (1) Drive Viewer permission makes the folder read-only for that person, and Design Chamber turns every write control off when a write fails with a permission error (needs a test, Unverified how Drive for desktop reports it). (2) A "Open as viewer" switch in Design Chamber for people who do have write access. Level 2 is a convention, not security. | "View only" |
| **Per-author comments** | Store each person's comments in their own file (`.chamber/comments/<user-id>.json`) and merge on read, so two people never write the same file. Show the author name. Fixes item 4. | Authors on pins |
| **A conflict list** | Look for known conflict name patterns (section 2) next to files Design Chamber owns and list them with "Keep mine, keep theirs, keep both". Fixes item 5. | "Sync conflict found" |

### Roles: convention, not enforcement

Drive's roles are Viewer, Commenter and Editor on a folder [S6]. A Drive Commenter can add Drive comments on a file, not write new files into the folder, so a Drive Commenter **cannot** save a Design Chamber comment (it is a file write). In practice only two roles exist: people who can write the folder (designers and commenting reviewers) and people who cannot (viewers). "Comment only" for reviewers is a Design Chamber convention (they get Editor on the folder, the UI hides the edit controls). Anyone with Editor can still edit by hand or through their agent. We should say this plainly in setup.

### What we cannot promise

- Live cursors, selections or typing indicators.
- Real-time co-editing or merging two people's changes to the same file.
- A hard lock on a design or screen.
- That an edit survives if two people change the same file inside the sync window (some version wins, the other may sit in a conflict copy).
- That presence is current, or that "who changed this" is right for work done by an agent (the agent on Maya's computer is Maya).
- Speed. No vendor gives a delivery time.
- That every client or filesystem behaves the same. Our table in section 2 is a map to test against, not a guarantee.

## 6. Alternatives (question 4)

| Option | One line | Fits when |
|---|---|---|
| **Git-based sharing** (a private repo holding the designs folder, `.versions` and `.chamber` ignored) | Real history, branches, reviews by pull request. Merging HTML text works; large binary assets are awkward. No live refresh, people pull and push. | The team already uses Git and wants review gates. Not for non-technical reviewers. Also removes the sync-conflict problem by making conflicts explicit. |
| **Self-hosted relay** (a small server people run, which holds the folder and gives change events, presence and comments) | The only route to genuinely live presence, locks and per-user comments. We would write and support a server, which breaks the "no hosted service" goal. | Later, if the shared folder proves too weak and the owner accepts running a server. Size L. |
| **Export to link / static publishing** (Phase 3 exports, published as a static page or PDF a person opens in a browser) | Read-only sharing for people who only look. No sync client, no install, works on Linux. No comments back. | Stakeholders and clients. The cheapest first step and the right answer for viewers. |
| **Syncthing** (devices swap files directly, no cloud) | Free, native on Linux, real local folders so our watcher and atomic writes work. Conflict copies are named `.sync-conflict-...` [S12]. Devices must overlap online at some point. | Linux-heavy or privacy-minded teams, or when nobody wants a Google account on the data. |
| **Dropbox, OneDrive, iCloud** | Same shape as Drive (section 2). Dropbox has an official Linux client [S8]. | The team already pays for one. Everything in section 4 applies equally. |

Recommendation on alternatives: do **export to link** for viewers whatever else happens, and treat Drive, Dropbox, OneDrive and Syncthing as the same "synced folder" feature with one list of fixes.

## 7. Recommendation (question 5)

**Ship "shared folder" as a documented, safe-by-design mode for small teams on Windows and macOS, using a Google Drive Shared drive or shared My Drive folder, and say clearly it is take-turns, not live.** Gate it behind the "safe to share" work items below. Until they land, do not recommend a shared root to anyone but a single user.

Five lines:

1. Yes to a shared Drive folder, for 2 to 5 people on Windows or macOS who take turns on a design, not for live co-editing.
2. Not before three fixes: shared version history (items 1 and 2), per-author comments (item 4) and "this file changed on the other machine" before a write (item 3).
3. Use a Shared drive (steady ownership, stream only, pin "Available offline") or a My Drive folder shared with editors (can mirror); test both, because shortcut mirroring is Unverified.
4. Linux people: no official Drive client, so treat them as viewers or move to Syncthing; test Insync or rclone bisync before promising.
5. Give viewers an exported link or PDF first, it is the cheapest sharing and needs no sync client.

### How a team sets this up (outline)

1. **Pick the home.** If the team has Google Workspace: create a Shared drive (Shared drive availability for the owner's plan: Unverified) with a `Designs` folder. If not: a `Designs` folder in one person's My Drive, shared with editors (it should not live in "Shared with me" only, because that view does not sync [S3] [S23]).
2. **Roles.** Designers and commenting reviewers get an editing role on the folder; stakeholders who only look get Viewer. Remember a Drive Commenter cannot save our comments (section 5).
3. **Install Drive for desktop** (Windows 10 or later, macOS 13 or later) and sign in [S2].
4. **Make the files local.** Shared drive: streaming is the only mode, so right-click `Designs`, Offline access, Available offline, and keep the Drive app running [S3]. My Drive folder: use mirror mode, or add a shortcut and check that it syncs (Unverified [S23]).
5. **Short path.** On Windows keep the designs folder path under about 100 characters (a drive letter helps) [S10].
6. **Point Design Chamber at the folder** (Settings, designs folder). Today this is a manual step; the planned "Check this folder" self-test (item P5-12) would confirm writes, renames, hard links and watcher events work before anyone trusts it.
7. **Team rules** (until presence exists): one person per design at a time, say so in chat; wait for the sync icon to show "synced" before opening a design someone else just worked on; do not rename or delete design folders others have open; keep agent runs short; do not both ask agents to rewrite the same screen.
8. **Today's workaround for the guide ping-pong** (item 7a): once, make a small edit to the root `AGENTS.md`. The spec says an edited guide stops all updates, which ends the rewrite fight (the cost is that the path inside it is one person's). Unverified on two machines.
9. **Linux members:** no official client [S2]. Either they view exported PDFs and links, or the team tests Insync or rclone bisync [S16] for a week first.
10. **Viewers:** share an `_exports` subfolder of PDFs and PNGs from the Phase 3 exports; Drive previews those in the browser. HTML previews in the Drive web view: Unverified, assume not.

### Work Design Chamber would need (product level, no technical design)

Sizes: S under a day, M one to three days, L more than three days and needs a design pass.

**5a. Safe to share (needed before recommending it)**

| ID | Item | Size |
|---|---|---|
| P5-1 | "This folder is shared" mode: detect a cloud-synced root (known folder names), show a plain explanation once, and switch on the safeguards below. | S |
| P5-2 | Version history safe for many writers: each person's service keeps its own index and objects, the list shows all of them merged, nothing is deleted before a long grace period, version numbers cannot collide. | L |
| P5-3 | Comments and page data per author: one file per person, merged on read, author names on pins and in "send comments". Identity is a display name each person sets (no accounts). | M |
| P5-4 | Machine-specific files out of the shared folder: launchers and the guide stop embedding one computer's paths (or move to the per-user app data folder); `projectDirectory` becomes per-machine. | M |
| P5-5 | "This changed on another computer" check before a hand edit, restore or screen write: if the file differs from what the wall loaded (including a pending sync), stop and offer Reload instead of overwriting. | M |
| P5-6 | Sync conflict finder: list conflict copies (Drive, Dropbox, OneDrive, Syncthing naming) beside the design's files and design folders, with keep mine, keep theirs, keep both. | M |
| P5-7 | Placeholder awareness: detect online-only files, avoid reading everything for snapshots and echo checks, show "Not downloaded yet" and a hint to make the folder available offline. | M |

**5b. Aware of others (the "live" feel)**

| ID | Item | Size |
|---|---|---|
| P5-8 | Presence heartbeat files, avatars or initials on the list and canvas, "Maya has this open". | M |
| P5-9 | "Someone else changed this" state: author stamp, banner, Reload and See what changed. Needs P5-3's identity. | M |
| P5-10 | View-only mode: from a failed write (Drive Viewer role) and from a per-person switch; every edit control off, comments allowed or not by a setting. | S to M |
| P5-11 | Sync health line: watcher mode (events or poll only), how old the last incoming change is, "waiting for sync" when temp or pending files are seen. | S |

**5c. Setup and reach**

| ID | Item | Size |
|---|---|---|
| P5-12 | "Check this folder" self-test: write, rename-over, hard link, watcher event, path length, name rules, counts of items; shows a pass or fail per check and what to do. Doubles as the spike harness. | M |
| P5-13 | Setup guide inside the docs and Settings for Google Drive (stream vs mirror, offline pin, roles), plus Dropbox, OneDrive, Syncthing notes. | S |
| P5-14 | Linux recipe: tested steps for Insync or rclone bisync, or a clear "viewer only" statement. | M |
| P5-15 | Shared exports folder convention (`_exports`) and a one-click "Put a PDF or PNG in the shared exports folder". | S |

Dependencies: P5-3 before P5-9; P5-1 gates the rest; P5-2 and P5-5 are the data-loss fixes and come first. Rough total for 5a: about 3 to 4 weeks of one developer, mostly P5-2. (Estimate, not a commitment.)

### Risks

| Risk | Why it matters | Mitigation |
|---|---|---|
| The sync client changes behaviour (Google updates Drive for desktop often) | Our assumptions about events, renames and conflicts can break without a release of ours. | Self-test (P5-12) on every start in shared mode; record the Drive version in logs. |
| Users expect live | "Shared canvas" sounds like Figma. | Wording: "shared folder", delay line, presence labelled "recently open". |
| Silent loss that nobody sees | Conflict copies, trashed originals and stale index entries are all invisible. | P5-5, P5-6, and an honest "Not guaranteed when two people edit at once" note. |
| Data on Google | The folder holds unreleased work and local paths. | Owner and team decide; document it; no personal data in presence beyond a display name. |
| Support load | Sync issues look like Design Chamber bugs. | Health line and self-test so the first answer is on screen. |
| Linux promise | No official client. | Do not promise; test, then document. |
| Quota and item caps | `.versions` creates many small files. | Item count in the health line; cap and prune in shared mode. |

## 8. Spike checklist (to turn Unverified into Verified)

A scratch designs root on a shared folder, two machines (Windows stream on a Shared drive, macOS mirror on My Drive), a third optional Linux box with Insync or rclone bisync. Never the real `~/Documents/Designs`.

1. Does `fs.watch` (Windows) and FSEvents (macOS) fire for files that Drive writes locally: in mirror, in stream, with and without "Available offline"? Time from write on A to event on B.
2. Sync delay A to B for a 1 KB file and a 5 MB file, ten runs each.
3. What does a rename-over (our `writeFileAtomic`) look like on B: new file, same file, or a conflict copy? Does the temp file ever reach B?
4. What name does Drive give a conflict copy, and where does an unsynced edit go (a visible copy or a trashed original)?
5. Does `link()` fail on the Drive virtual drive and on an rclone mount, and with which error code? (Item 6.)
6. Do two services snapshot the same design and produce a colliding `index.json`? Reproduce items 1 and 2 on purpose.
7. What error does a Viewer get when writing, and what does Drive for desktop show?
8. Does a shortcut to a shared folder mirror in My Drive mirror mode?
9. Do hidden (dot) folders (`.chamber`, `.versions`) sync on Drive, Dropbox and OneDrive?
10. Is the root `AGENTS.md` ping-pong real between a Windows and a Mac machine, and does editing the file stop it?
11. Path-length test on Windows: root at 60, 100, 140 characters with a full version store.
12. macOS: can Design Chamber read and write under `~/Library/CloudStorage/...` without extra permission prompts?
13. Is Shared drive available on the owner's plan, and which role lets a designer edit but not delete?

## 9. Questions for the owner

Each has a recommendation.

1. **Is take-turns enough?** Everything here is eventually consistent. If the expectation is live co-editing, only a relay (section 6) delivers it. *Recommendation: yes, take-turns for 2 to 5 people; say so on the label.*
2. **Who are the people, and on what computers?** How many, Windows or macOS or Linux, and are any of them viewers only? *Recommendation: if more than one Linux person needs to edit, plan Syncthing instead of Drive.*
3. **Google Workspace or personal Google accounts?** Decides Shared drive (stream only) versus a shared My Drive folder (can mirror). *Recommendation: test both in the spike, prefer a Shared drive if available.*
4. **Is a display name enough as identity?** We cannot read a person's Google account from the folder. *Recommendation: yes, a name set once in Settings, no accounts.*
5. **May we block the shared mode until 5a is done?** I mean showing a clear warning, not preventing the setting. *Recommendation: warn now (P5-1), recommend only after P5-2 to P5-5.*
6. **Are reviewers allowed to edit?** Because Drive cannot do "comment only" for our files (section 5). *Recommendation: reviewers get Editor on the folder and a view-only switch; true viewers get Viewer plus exports.*
7. **How much should the shared folder carry?** All designs, or a separate shared root next to the private one? A second root avoids exposing drafts. *Recommendation: a separate shared root, switch with one click.* (Needs a product check: Design Chamber has one root today.)
8. **Is the "no hosted service" rule absolute?** If a small self-hosted relay is acceptable later, we can plan for it by keeping presence and activity files in a format a relay could take over. *Recommendation: keep the rule for now.*
9. **Company policy:** is design data allowed on Google Drive, and who owns the shared drive if a person leaves? *Recommendation: owner puts it in a Shared drive owned by the organisation.*
10. **Do we do export to link first?** It serves viewers on every platform and needs none of the above. *Recommendation: yes, schedule it ahead of the shared folder.*

## 10. Sources

Retrieved 2026-12-19. Labels: V = vendor help page read, R = third party.

- [S1] V. Stream & mirror files with Drive for desktop. https://support.google.com/drive/answer/13401938
- [S2] V. Learn about system requirements and browsers (Windows, Mac, Linux not available, FAT virtual drive, no SMB or NFS). https://support.google.com/drive/answer/2375082
- [S3] V. Manage Google Drive for desktop: advanced guide (streaming vs mirroring, offline access, shared drives stream, File Provider, Office presence). https://support.google.com/googleone/answer/16631477
- [S4] V. Advanced Drive for desktop configuration (cache, FAT, 4 GB, no network volumes). https://knowledge.workspace.google.com/admin/drive/advanced-drive-for-desktop-configuration
- [S5] V. Shared drive limits in Google Drive (1,000,000 items, 100 nested levels, no move from My Drive with Drive for desktop). https://support.google.com/a/users/answer/7338880
- [S5b] V, older figure of 500,000 items. https://developers.google.com/drive/api/v2/about-shareddrives
- [S6] V. Share and manage access to files and folders in Google Drive (Viewer, Commenter, Editor). https://support.google.com/drive/answer/7166529
- [S7] V. What's a conflicted copy? (Dropbox). https://help.dropbox.com/syncing-uploads/conflicted-copy
- [S8] V (search excerpt). Dropbox system requirements (Linux file systems). https://help.dropbox.com/installs/system-requirements
- [S9] V. Restrictions and limitations in OneDrive and SharePoint. https://support.microsoft.com/en-us/office/restrictions-and-limitations-in-onedrive-and-sharepoint-64883a5d-228e-48f5-b3d2-eb39e07630fa
- [S10] V (search excerpt). What are the file path length limits? (OneDrive, Windows 260 and 400). https://support.microsoft.com/en-us/onedrive/what-are-file-path-length-limits
- [S11] R (expert blog, 2026-12-09). What does and doesn't get synced in iCloud Drive. https://eclecticlight.co/2026/12/09/what-does-doesnt-get-synced-in-icloud-drive
- [S12] V. Syncthing, Understanding synchronization (conflict file names). https://docs.syncthing.net/v1.21.0/users/syncing.html
- [S13] V. rclone VFS documentation (poll interval, directory cache, write-back, cache modes). https://github.com/rclone/rclone/blob/master/vfs/vfs.md
- [S14] V. rclone Google Drive backend (duplicated files, shared drives). https://rclone.org/drive/
- [S15] R. Inotifywait not detecting file added to rclone mount. https://forum.rclone.org/t/inotifywait-not-detecting-file-added-to-rclone-mount/28714
- [S16] R (secondary, 2026-11-23). Google Drive on Linux: sync, mount or web app (GNOME 50, rclone, Insync). https://pake.run/blog/google-drive-linux
- [S17] R (one user report). Google Drive streaming folders not refreshing. https://resource.dopus.com/t/google-drive-streaming-folders-not-refreshing/60769
- [S18] R. FileSystemWatcher does not get notified when a new file is added to Google Drive. https://stackoverflow.com/questions/51544659/filesystemwatcher-does-not-get-notified-when-a-new-file-is-added-to-google-drive
- [S19] R (single author). Rename-over loses the Drive file id. https://dev.to/bokuwalily/6-pitfalls-syncing-ai-memory-to-google-drive-with-no-api-keeping-file-ids-intact-4a19
- [S20] R (older client). Drive's `.tmp.driveupload` and `.tmp.drivedownload` folders. https://github.com/nextcloud/desktop/issues/5083
- [S21] R (comparison, search excerpt only). https://cloudscope.org/articles/cloud-sync-conflicted-copy-duplicate-files
- [S23] R. Shared folders mirror only when they sit in My Drive. https://workalizer.com/insights/drive/mastering-google-drive-sync-how-to-mirror-shared-folders-locally-and-optimize-your-gdrive-stats
- [S24] V (search excerpt). Use Drive for desktop on macOS (`~/Library/CloudStorage`). https://support.google.com/drive/answer/12178485
- [S29] R (secondary). Dropbox on Linux and inotify limits. https://laoujin.github.io/Atlas/research/2026-07-30-design-a-staged-reversible-path-from-a-windows-dev-workstation-to-linux-testing-the-waters-before-committing-2026/dropbox-on-linux-and-shared-folders
- [S31] R (one report, search excerpt). Unsynced edits go into the trashed original when a file is replaced. https://talk.asustor.com/t/datasync-center-one-way-google-drive-to-nas-task-renames-files-in-google-drive/45344

Project files read for part 2: `AGENTS.md`, `docs/BRIEF.md`, `docs/SPEC.md` (sections 4.8, 6.3, 6.4, 6.9, 9.4, 9.9, 9.16, 9.17, 11, risk table), `src/service/{paths,watch,folder-watch,self-writes,store,versions,versions-index,root,session-links,thumbnails}.ts`, `src/service/check/launcher.ts`, `src/shared/agent/guide.ts`, `src/shared/{limits,types}.ts`.
