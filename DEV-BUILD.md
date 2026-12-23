# Dev build 13 (version 0.11.0-dev.13)

This is a test build of Design Chamber, made from branches that are not merged yet. It is for testing only and is not a release.

- Source: origin/dev at eb7ba41cf77ff85d3887d913410bdff00b476dd9
- Merged on top: nothing
- Built: 2026-12-23T13:28:39.967Z
- Node: v26.13.0
- CI when it was built: typecheck, build and SDK package check passed; full suite passed in CI on Ubuntu, Windows, Fedora and macOS

## Go back to the release

In OpenChamber, Settings, Extensions: remove Design Chamber, then Add from Git with https://github.com/Speak-Technologies/design-chamber#release.
The release is a lower version number than this build (a dev build counts as the next release), so going back is a fresh install of #release, not an Update.

## What is in this build

The newest 30 commits (`git log --oneline -30`):

```
eb7ba41c Merge pull request #82 from Speak-Technologies/ci/macos
5e9da5d3 test(macos): the change-time test writes until the file's change time is past the watch's start; one ENOSPC and the default board time everywhere but macOS
88a66664 Merge dev (PR #83) into ci/macos: both sides kept
8b5c9a46 Merge fix/guard-put-back into ci/macos: the review's test repair and KI-605
05649ce4 test(data): the refresh tests wait for a run to say it failed, not 15 ms: the history line is written to the disk first, and a busy machine takes longer
3871bf5e Merge pull request #83 from Speak-Technologies/fix/blank-board-writing
b3733b40 test(watch): the Mac change-time test sets the time back exactly, so it can fail; KI-605, many broken saves in a row are told late
bf445dbe Merge fix/guard-put-back into ci/macos: Mac CI checks the watcher and guard fixes too
69e75951 fix(watch): on macOS a file written before the watch began is not told as the agent's save; tests: the watcher tests wait until the platform's watch is live, and the refresh test for the run's end
a7e7729c test(macos): five tests corrected for the Mac: Chrome's half-scale thumbnails, the 80 character problem value, a late folder event, board time on a slow machine, and swipes that carry the finger's own times
92a88e72 fix(watch): no view is told of a board caught half written before the user's edit is back in it; the guard looks again until the file is whole
1c21c6c8 docs: log three rough edges the user found (KI-602 to KI-604)
db4c89c5 ci(macos): run the whole suite on macOS too; three tests that assumed Linux corrected; docs say macOS is in CI
9d10f99c docs: a new blank whiteboard does not read as the agent writing
f3116116 docs: bring the Where we are line in AGENTS.md up to date
64a9d2ce fix(watch): a blank whiteboard the user just made no longer reads as the agent writing
6d7288f9 Merge pull request #81 from Speak-Technologies/feat/watch-live
d933257a Merge feat/one-whiteboard-button (f49eebe7: one Whiteboard button, Create blank in the New dialog) into feat/watch-live
020f44be fix(watch): one agent save told twice by Windows is announced once, and a put-back just written is never taken for the agent's; CI: 60 minutes for the Windows and Ubuntu checks
f49eebe7 test: the library scenario counts six New entries now there is one Whiteboard
fb016adc fix: Checks focuses Check again when Ask the agent to fix is hidden; put the plays comment back
85ed401f feat: one Whiteboard button; Create blank in the New dialog starts a board with no chat
d4f45c79 docs(watch): the guard's two plain limits, KI-600 (a replaced product can get the old one's edit), and Checks during a data refresh
3e0be10a fix(watch): saves made while the canvas is in Play or Present count in the finished total; Checks offers no Ask the agent to fix while a data refresh runs
f77a64bc Merge feat/watch-guard2 (51a4db3d: the guard for screens, stylesheets, tokens and data pages) into feat/watch-live; a board that does not open at the turn's end is still listed as lost
14504851 Merge feat/watch-guard-fix (3690fd71: the board guard fix, KI-590 closed) into feat/watch-live
1b8046eb fix(data): the Checks badge follows new rows (the service drops its findings on data events and the badge asks again; an older rendering counts as out of date), and a card whose source is loading says so with Stop instead of offering Ask the agent
3690fd71 docs(watch): KI-599, a turn's version named "Before your edits" after a lost board change
51a4db3d fix(watch): a value in a card, row or list item goes back only while that row still has its own name, so a price the agent moved to another row is never written over
4b3da3db fix(watch): a board change that can't go back is always in Versions, and a board that doesn't open at the turn's end lists what was held as lost (KI-590)
```
