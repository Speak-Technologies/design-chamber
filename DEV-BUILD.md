Dev build 5: PR 4 (free canvas, whiteboard, data pages, panel font fix) merged with release 0.10.2 (frame feed fix, phone diagnostic, four live frames)

# Dev build 5 (version 0.11.0-dev.5)

This is a test build of Design Chamber, made from branches that are not merged yet. It is for testing only and is not a release.

- Source: dev-merge-p4-4-release at 5203b7a9d54e7168e64a4d89be1fea4cf79a00bf
- Merged on top: nothing
- Built: 2026-12-21T14:13:44.384Z
- Node: v26.13.0
- CI when it was built: local gates only (typecheck, build, guest-check, host-files, frame feed tests, phone, android-zoom, frame-feed-wall-first-open); merge of origin/feat/p4-4-data c10a2533 and origin/master b175b463

## Go back to the release

In OpenChamber, Settings, Extensions: remove Design Chamber, then Add from Git with https://github.com/Speak-Technologies/design-chamber#release.
The release is a lower version number than this build (a dev build counts as the next release), so going back is a fresh install of #release, not an Update.

## What is in this build

The newest 30 commits (`git log --oneline -30`):

```
5203b7a9 Merge remote-tracking branch 'origin/master' into dev-merge-p4-4-release
b175b463 Merge pull request #67 from Speak-Technologies/chore/release-0.10.2
8e9bf404 fix(frame feed): the 6 s no-load wait asks again when it ends, so a wall opened first is not restarted as srcdoc once one frame answered as a blob (#54)
01941060 test(qa): frame feed round 2: frames fed together on a healthy page are not restarted as srcdoc at 6 s once one has answered as a blob; a scenario for the first open of a wall of slow designs (both red until the 6 s wait checks again when it fires) (#54)
852caf4e chore: release 0.10.2
5b40f0eb feat(phone): a canvas keeps four screens live on a phone, as the rail does (was two)
4659bcd1 fix(frame feed): a reloaded design is not restarted as srcdoc by the emptied frame's load; a slow design is left alone once blob has answered; the fallback reads init again (#54)
fa936320 test(qa): frame feed: the healthy order of ready and load, 200 fallbacks without a leak, a stop mid-swap, the waits, the nonce, the base; a scenario for a slow design reloaded on a healthy page (red until the stale load is ignored) (#54)
c7ff624e fix(android): a design frame whose blob document does not start is fed again as srcdoc, and the page remembers (#54)
c10a2533 Merge remote-tracking branch 'origin/feat/p4-3-whiteboard' into feat/p4-4-data
ea5287ab docs(p4w): the host's served file types and relay rule in the agent guide; KI-114 for loading the board fonts on demand
4f7d70ac fix(p4w): the panel loads on the phone again: the board fonts are in the panel CSS as data: URLs, because OpenChamber serves no font file out of a package and its relay refuses a frame whose CSS names a file it cannot fetch; the build now fails when any frame names such a file
44f3d363 docs(android): the report never waits on a stuck host; KI-66 records the earlier 12 s error on a slow load (#54)
dbfaa48a fix(android): Copy details never waits on a held host (1.5 s), a second tap does nothing, stall sentences say 'taking too long' with no step count (#54)
eb69f87d test(#54): the frame self-test takes answers only from its own frame with its crypto nonce, stays allow-scripts only, and removes its frames and listener
d5d280d9 docs(android): the 12 s count from the request; KI-65 adds the render size and transport facts (#54)
e759950f fix(android): the wall and page stall timer counts from the design file request, so a request the host holds stops spinning at step 1 (#54)
404d839d ci: Fedora installs nodejs-full-i18n (its nodejs has English locale data only); the label layout test allows twice its 50 ms budget on a CI runner, still failing the old quadratic cut, and names every layout over budget
35cac786 fix(p4d): a staged upload refuses a taken name before the open and checks the name is its own file after it: Windows has no O_NOFOLLOW, and its O_EXCL follows a dangling link to make the file it points at
9defb81e fix(p4d): view.json is read when the settings folder is reached through a link (Fedora Silverblue's /home, Windows' 8.3 TEMP); the file itself being a link is still refused. Before, the window's locale was dropped there and slash dates ignored it
5893950d fix(p4d): compact numbers name their minimum decimals, so Node 22 writes $30 as newer engines do, not $30.0 (CI on Ubuntu, Windows and Fedora run Node 22)
6401d9b0 docs(android): Didn't load names the step and offers Copy details; KI-65 updated with what was ruled out (#54)
f6def957 fix(android): a design frame that never starts names the step it stopped at, with Copy details (#54)
0901f76c test(ui): library-views first run expects a tile per shipped type (Data and Whiteboard join Canvas, Page and Design system)
b2e055c0 feat(data): ship it: the type flips on, the real adapter joins the production registry, and /data starts one
c8569a12 docs(p4d): renumber this branch's known issues to follow PR 3's (KI-93 to KI-96 and KI-110 to KI-114 are PR 3's): 93-101 to 115-123, 112-113 to 124-125, every reference with them
559b9bac docs(p4d): after the rebase onto PR 3: AGENTS.md keeps PR 3's Phase 5.5 wording (sharing, research only) beside this branch's 7 PRs and live data in Phase 5
3c494ed6 docs(p4): live data (PR 8) moves to Phase 5 (owner, 2026-12-21)
3c0dd0cc fix(p4d): the check's memo holds the window's date order; a saved table's key and hash hold its column types; a data upload gone quiet for 20 s gives its slot to a new one (an active one never does), and the busy sentence says to wait and try again
2e642451 fix(p4d-ui): QA round 3: an open trace reads its working again after the agent changes its number (says so, closes if it can't); closed and refused says to add the file from the list; one locale date rule for window and service; the unreachable close check goes; docs say what a close does at each step
```
