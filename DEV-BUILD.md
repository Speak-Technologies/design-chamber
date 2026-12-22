# Dev build 6 (version 0.11.0-dev.6)

This is a test build of Design Chamber, made from branches that are not merged yet. It is for testing only and is not a release.

- Source: origin/dev at b10d723b578679ade89c4e761818cc9771361d80
- Merged on top: nothing
- Built: 2026-12-22T12:38:58.601Z
- Node: v26.13.0
- CI when it was built: local build and SDK package check only; no tests run

## Go back to the release

In OpenChamber, Settings, Extensions: remove Design Chamber, then Add from Git with https://github.com/Speak-Technologies/design-chamber#release.
The release is a lower version number than this build (a dev build counts as the next release), so going back is a fresh install of #release, not an Update.

## What is in this build

The newest 30 commits (`git log --oneline -30`):

```
b10d723b Merge pull request #72 from Speak-Technologies/feat/p4-7-ways-out
435a9917 Merge pull request #70 from Speak-Technologies/feat/p4-6b-whiteboard-media
196ccb95 Merge pull request #71 from Speak-Technologies/feat/p4-6a-canvas-layers
8f3f81e6 Merge pull request #66 from Speak-Technologies/feat/p4-5-canvas-depth
c407cec4 docs(p4-7): measured panel bundle size after the second motion merge
a0559970 Merge branch 'feat/p4-7-motion2' into feat/p4-7-final2
ff346338 test(p4-7): picture the new motion part way through, and let a leaving notice close before the board checks read it
c5529c02 fix(p4-7): side panels slide from their edge, notices and foldable parts open and close by height, the library sidebar slides, spinners wait 200 ms and busy buttons keep their width (notices above a design wall: KI-540)
921a4a27 test(p4-7): a block or status frame counts as mounted once its fake service is there, so a first seed can't fail without a word
31f7e4c1 docs(p4-7): measured panel bundle size after the whiteboard data part merge
82335c5f docs(p4-7): guide sizes with the whiteboard's data part lines
6037f4b0 docs(p4-7): KI-538 is built; the hash-checked write says what its lock does not guarantee
248454d4 Merge branch 'feat/p4-7-boardpart' into feat/p4-7-final2
9f1f28b4 docs(p4-7): KI-540 to KI-542 from the treefix QA; KI-501 also happens in the rail
b8581101 Merge branch 'feat/p4-7-treefix' into feat/p4-7-final2
f7319afd ci: the Fedora job drops a slow dnf mirror sooner and has 60 minutes
a656c5cf fix(p4-7): Settings keeps a typed path through a press beside it; a closing menu is not drawn over its dialog
abf96572 fix(p4-7): a half typed name stays in its field while the agent changes things
485bdf12 docs(p4-7): the playbook's motion docs, sizes and reference cap
196f5494 feat(p4-7): motion rules for agents: a surface moves from where it comes (edge or spot), no jank, quiet hover as a testable defect; tested snippets in new motion-surfaces.md and motion-states.md, MP4 steps moved to video.md; reference cap 145,000; fixes the swipe snippet's const top, which stopped its script
50de7f5a test(p4-7): retry the folder renames and removals Windows refuses while a file in them is being read
9ce9b912 fix(p4d): a table on a whiteboard is cut at its box in thumbnails, Check and exports as on the board, never squashed, and says there is more; the Board ZIP counts the parts without a still; deleting parts draws the refused ones
497a90d6 docs(p4-7): measured panel bundle size after the motion and tap-away merge
f0d3421e test(p4-7): the taps check closes the popup from clear ground, not from the popup's own heading
4f415975 fix(p4d): two processes writing one file at the same moment: a short lock across the check and the rename, so exactly one is told it replaced it (KI-536)
3d5a449b fix(p4-7): a dialog that was given a file stays when you tap outside it
0cbfd168 test(qa): the tap that closes a menu: only that press is swallowed and no blocker stays, by finger, pen, mouse and keys; list and canvas gestures
87a7eb0f Merge branch 'feat/p4-7-final' into feat/p4-7-final2
898c8e22 docs(p4-7): measured panel bundle size after the part link merge
b9713fd9 Merge branch 'feat/p4-7-partlink' into feat/p4-7-final2
```
