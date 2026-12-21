PROBE D: PRs 1 to 3 + the panel fix + the frame feed fix (blob first, then srcdoc). Open a page and a canvas screen on the phone: they should start now. If one still says This didn't load, tap Copy details and send it (the Feed: line says what was tried).

# Dev build 1 (version 0.11.0-probe.d.1)

This is a test build of Design Chamber, made from branches that are not merged yet. It is for testing only and is not a release.

- Source: dev-merge-p4-3-feed at 21c64954f2fc12ecf4237db46d6df266ca2853a7
- Merged on top: nothing
- Built: 2026-12-21T11:18:58.214Z
- Node: v26.13.0
- CI when it was built: Source is a local merge of PR 62 (feat/p4-3-whiteboard ea5287ab, CI running at build time) and fix/frame-feed-srcdoc (c7ff624e, no CI run of its own; it holds PR 64's diagnostic, whose CI was green). Docs conflicts took PR 62's side and board-set.ts kept both imports. A probe build only

## Go back to the release

In OpenChamber, Settings, Extensions: remove Design Chamber, then Add from Git with https://github.com/Speak-Technologies/design-chamber#release.
The release is a lower version number than this build (a dev build counts as the next release), so going back is a fresh install of #release, not an Update.

## What is in this build

The newest 30 commits (`git log --oneline -30`):

```
21c64954 Merge origin/fix/frame-feed-srcdoc into feat/p4-3-whiteboard (probe only: docs take p4-3's side, board-set.ts imports keep both)
ea5287ab docs(p4w): the host's served file types and relay rule in the agent guide; KI-114 for loading the board fonts on demand
4f7d70ac fix(p4w): the panel loads on the phone again: the board fonts are in the panel CSS as data: URLs, because OpenChamber serves no font file out of a package and its relay refuses a frame whose CSS names a file it cannot fetch; the build now fails when any frame names such a file
75a39513 fix(p4w): the board check judges letter case from the folder listing, so Windows and macOS report a wrong-case picture too, and counts it as 0 bytes on every disk
068e8f20 docs(p4w): renumber this branch's known issues to follow PR 2's (KI-72 to KI-74 are PR 2's): 72-97 to 75-100, 107-111 to 110-114, every reference with them
dcb67f31 fix(p4w): after the rebase onto PR 2: api.ts imports JsonObject again, and the stub test counts PR 2's built system routes (22 stubs: 21 whiteboard, 1 system)
b8486834 feat(whiteboard): ship it: the type flips on, the real adapter joins the production registry, and /board starts one
48725f59 docs(spec): section 7 patch row: a newer schema answers 409 conflict, and the same seq holds only when the rebase left the ops unchanged
97ab00c0 fix(p4w): a change keeps only the ops that applied, and the open board's property test is green on 25,000 seeds
0320beec test(p4w): the three guards Fable's mutations left green: no closing save for a read-only board, a draft written since is not cleared, a map root set counts toward the cap
629f3a1f test(p4w-ui): the fake's chat-link PATCH answers as the real route does (the item with its link), and says so
9a8adcff docs(whiteboard): the pointer and wheel rules, Back and close saving the open field, notices on a touch rail, the undone notice and Undo, the phone keyboard
caa3c47c test(p4w-ui): the leave check reads board.json when the board disposes its doc, so it proves Back saved the field's words and not the dispose flush
e86e3c9a fix(p4w-ui): a field scrolled to its end keeps the wheel, so the board never pans under the words (real wheel test)
c5acf075 fix(p4w-ui): on a phone with the keyboard up the whole field shows above the formatting bar: the bar's height counts wherever it docks, the ask bar steps aside while a field is open, and a bar wider than the screen scrolls from its first button (KI-111)
cb4f5df9 fix(p4w-ui): a touch rail shows one notice at a time, and the list's Show or Hide is a named 44 px arrow, so the band keeps to about a fifth of the board
0c4541d6 fix(p4w-ui): the agent's "undone" notice goes when Undo takes its step back
8e88315e docs(known-issues): KI-110 and KI-111 from QA round 2 of the PR 3 fixes (half-written draft meets the closing save, formatting bar over the field with the phone keyboard up); KI-107 names the open-board seeds and their causes
3287efea fix(p4w): a board that closes with unsaved changes sends them in one save at once
55060331 fix(p4w-ui): presses, double clicks, right clicks and the wheel on the text field, its bar and the pins stay theirs (real-input tests); the field follows the view's frames (KI-106) with a bounded layout cache (KI-105); words in an open field are saved on Back and kept on pagehide; an eased camera move ends exactly on its target
34e24672 fix(p4w-ui): the notices band is no live region of its own, so a notice is read once
b3ffa031 docs(known-issues): KI-107 to KI-109 from the PR 3 merge review (leftover seeds, keepFacts race, subset undo); KI-77 trimmed to the null-key part
b3b25dd1 test(p4w): seeded two-writer property tests for the merge and the open board
1e9e13d8 fix(p4w): a save that landed unconfirmed is merged back as the user's, not the agent's (KI-95)
98f0ef3d fix(p4w): a pasted copy holding items and loose topics never gives the topics' map an item's id
973367f3 fix(p4w): undo of a column removal keeps absent and empty cells, and a change holding undefined is refused
45b2b667 fix(p4w): undoing an agent's rebuilt mind map gives the old tree back (invertDiff root, set root reindex)
41bd09d1 fix(p4w): a fresh id for an add they took is never one in base or another add's (rebase renameFor)
20c098ab docs(known-issues): KI-105 and KI-106 from the PR 3 UI review (text field layout cache, idle frame loop)
3ca67076 docs(known-issues): KI-95 from the PR 3 merge review (a landed, unconfirmed save is merged back as the agent's)
```
