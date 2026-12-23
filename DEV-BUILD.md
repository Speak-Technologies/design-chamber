# Dev build 11 (version 0.11.0-dev.11)

This is a test build of Design Chamber, made from branches that are not merged yet. It is for testing only and is not a release.

- Source: origin/dev at 6d7288f9b89fc79daae111a459900c3bad797316
- Merged on top: nothing
- Built: 2026-12-23T10:23:39.754Z
- Node: v26.13.0
- CI when it was built: typecheck, build and SDK package check passed; full test suite passed in CI on all three systems

## Go back to the release

In OpenChamber, Settings, Extensions: remove Design Chamber, then Add from Git with https://github.com/Speak-Technologies/design-chamber#release.
The release is a lower version number than this build (a dev build counts as the next release), so going back is a fresh install of #release, not an Update.

## What is in this build

The newest 30 commits (`git log --oneline -30`):

```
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
626f4808 docs(watch): KI-594 (designs folder compared as written with a project's path behind a link) and KI-595 (the minimap clips Ask the agent at 1000 px)
152998e1 Merge origin/dev (33dbe810: data pages, and the data approvals' path fix for linked and short-name folders) into feat/watch-live
33dbe810 Merge pull request #80 from Speak-Technologies/feat/data-steps
739ca5b9 fix(watch): a value in a long list or table whose rows differ by one word goes back again, by the eight rows on each side of it
2f2dd43c fix(watch): the guard puts common edits back again: a rule is its selector, a value is found by the named part it is in, and a deleted row is said as removed
ecb7d9a3 fix(data): approvals, the library list and Undo work when the designs or settings folder is reached through a link or a Windows short name; links inside those folders are still refused
41eaf8c8 fix(watch): on the full-screen canvas the drawings notice sits above the toolbar, as in the rail, so it covers nothing of the watch bar or Kept (a watch-canvas check at 1400 and 1000 px)
f01c09de test(watch): the drawings walk looks for the drawings step after the screen, not the bar's earlier words
a2f59e92 fix(data): a filter's own default the data doesn't take is refused like a step value: no chip or export header names it, and dc check reports it when the source has rows
95e07ac9 fix(merge): the data guide's cap is 11,000: data pages and Watch both added to it (10,970 characters); the Watch doc says what happens to drawings
d45b8a56 Merge feat/data-steps (a3754aec, with origin/dev e3720380) into feat/watch-live
a3754aec docs(data): Duplicate is in the page menu, and what a part's CSV download holds
690d73eb build(skill): raise the reference docs' total cap by 1,000; data pages and canvas tools both added guidance
27d9402a Merge remote-tracking branch 'origin/dev' into feat/data-steps
37655807 Merge branch 'docs/readme-pictures' into feat/data-steps
dd1828c7 Merge commit '944a574b' into feat/data-steps
```
