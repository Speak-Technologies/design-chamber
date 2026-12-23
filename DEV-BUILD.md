# Dev build 14 (version 0.11.0-dev.14)

This is a test build of Design Chamber, made from branches that are not merged yet. It is for testing only and is not a release.

- Source: origin/dev at e45c74258ddd5c168a1eaaf014cfd0605e1006c5 (4692f46eccf1c86c17b5262ff93e3963d5889ac0 after the merges)
- Merged on top: origin/feat/design-fonts at 4692f46eccf1c86c17b5262ff93e3963d5889ac0
- Built: 2026-12-23T15:46:48.755Z
- Node: v26.13.0
- CI when it was built: Includes the design fonts (pull request #87) ahead of its merge. Its checks were still running when this was built.

## Go back to the release

In OpenChamber, Settings, Extensions: remove Design Chamber, then Add from Git with https://github.com/Speak-Technologies/design-chamber#release.
The release is a lower version number than this build (a dev build counts as the next release), so going back is a fresh install of #release, not an Update.

## What is in this build

The newest 30 commits (`git log --oneline -30`):

```
4692f46e Wait out navigation races in the font proof page probe
cd73a6c4 Merge remote-tracking branch 'origin/dev' into feat/design-fonts
19fad43d Point agents at the design font shelf in the type rules
962f2560 Merge remote-tracking branch 'origin/docs/design-judgement-rules' into feat/design-fonts
e45c7425 Merge pull request #84 from Speak-Technologies/chore/no-local-paths
367006d3 Merge pull request #86 from Speak-Technologies/docs/design-judgement-rules
b2046543 Merge pull request #85 from Speak-Technologies/docs/readme-rewrite
5f78720f Add design font shelf beside the bundled skill
d9875579 test: steady the two cross-platform CI flakes and cover home folder path forms
75bc7f06 Add design judgement rules to the agent guides
c631e2b7 docs: README says what watching does, clean data page picture, plainer version row
2fe69700 docs: rewrite the README, shorter, with a fair comparison and new pictures
a28f94d3 chore: replace the local home path in docs and tests and keep dev builds free of it
a37c439b Merge pull request #65 from Speak-Technologies/chore/dev-install-script
eb7ba41c Merge pull request #82 from Speak-Technologies/ci/macos
fe95622e Merge remote-tracking branch 'origin/ci/macos' into chore/dev-install-script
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
```
