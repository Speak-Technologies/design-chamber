PROBE A: the 0.10.1 release code plus only PR 64's frame diagnostic. If the panel loads here, the panel failure came from PRs 1 to 4; then open a page, wait 12 s and tap Copy details.

# Dev build 1 (version 0.11.0-probe.a.1)

This is a test build of Design Chamber, made from branches that are not merged yet. It is for testing only and is not a release.

- Source: origin/master at de7c3ae667b66d1a4006fc67719ad13280dd5b25 (d5d280d9f66bfee4cd995ff700a64d46692939d7 after the merges)
- Merged on top: origin/fix/mobile-designs-load at d5d280d9f66bfee4cd995ff700a64d46692939d7
- Built: 2026-12-21T10:38:02.402Z
- Node: v26.13.0
- CI when it was built: master de7c3ae6 is the 0.10.1 release; PR 64 (d5d280d9) CI green on Ubuntu, Windows and Fedora at build time. A probe build only

## Go back to the release

In OpenChamber, Settings, Extensions: remove Design Chamber, then Add from Git with https://github.com/Speak-Technologies/design-chamber#release.
The release is a lower version number than this build (a dev build counts as the next release), so going back is a fresh install of #release, not an Update.

## What is in this build

The newest 30 commits (`git log --oneline -30`):

```
d5d280d9 docs(android): the 12 s count from the request; KI-65 adds the render size and transport facts (#54)
e759950f fix(android): the wall and page stall timer counts from the design file request, so a request the host holds stops spinning at step 1 (#54)
6401d9b0 docs(android): Didn't load names the step and offers Copy details; KI-65 updated with what was ruled out (#54)
f6def957 fix(android): a design frame that never starts names the step it stopped at, with Copy details (#54)
de7c3ae6 Merge pull request #60 from Speak-Technologies/chore/release-0.10.1
057be2f6 chore: release 0.10.1
4d6189b9 Merge pull request #59 from Speak-Technologies/fix/android-app
eccfc927 test(wall): cover the late-ready recovery and the stall timer; docs for Didn't load and the https chip
73d59c10 fix(android): https chip links, small-board placeholders, and a wall frame that never starts says so (#54)
2bc78302 Merge pull request #57 from Speak-Technologies/chore/agent-team-2
f0d3a33f Upgrade agent team to agent-team-generator 2.0.0
b9a64019 docs(agents): drop Phase 4 PR 1 facts master does not have yet
aff4522b docs(agents): split the protocol into a core and qa-grading.md, move engineering standard to builders, trim AGENTS.md
8ffede5f docs(agents): outbound web note names the planned live-data exception
f9c3114a docs(agents): refresh AGENTS.md for v0.10.0 and Phase 4
b7e4d649 Merge pull request #56 from Speak-Technologies/chore/release-0.10.0
fd5ee83c chore: release 0.10.0
1cd36c61 Merge pull request #55 from Speak-Technologies/feat/phase-3
1aeb31a2 fix(ci): handoff compares the repo system's real path with the project's real path (Windows short names, macOS symlinks); attach size test skips de-DE where the runtime lacks that locale data
5239cbcb docs: SPEC says Export single-file HTML; known issues KI-63 and KI-64; Phase 4 Claude-native notes
ba566bba test(qa): known issue KI-62 (a screen moved into view can end up under the notice that announces it)
9a7263cc fix(ui): a notice above the wall never moves the boards for a view the user moved either: the camera follows the wall's top edge on a height-only change whatever moved it (zoom and the user's position kept, never refitted), a pan or zoom during the slide lands where the gesture puts it, a held drag or pinch no longer pans by the edge's travel, and the side dock's top eases level with the wall's (KI-61 closed); wall-shift harness samples every frame for untouched, pan, zoom, pin, pan-during and zoom-during at page 1400, rail 480/320 and phone 390, dark and light
b5b17e08 test(qa): known issue KI-61 (the side dock's top edge jumps while the wall's edge eases as a notice comes or goes)
90ddb9a1 fix(ui): a notice above the wall no longer moves the boards: the ease animates the wall surface's own top, so the camera follows the edge on the same frame (exact top, not rounded) and the boards hold still on every frame while the edge slides; wall-shift harness samples the first board per frame as the notice comes and goes, page 1400 and rail 480/320, dark and light
030fa279 test(qa): known issues KI-59 (web pictures missing from picture export with no note) and KI-60 (a save from the screen that left Present leaves the one on stage behind)
ecbb289f fix(ui): Present never shows a screen with old saved page data: a waiting screen is loaded again as it comes on stage when the data changed since it loaded (the old screen stays up meanwhile), a screen that has not been on stage cannot save, and writes reach the Present wall and the viewer's wall both ways; harness present-data, page-data and screens copy checks follow the curly apostrophes
23853635 test(ui): capture scenario checks focus stays on the notice's Cancel capture across polls (KI-57 closed); fresh page export menu picture; SPEC says Export ZIP
40da1714 docs: Export ZIP and Export single-file HTML wording in the page, export and README docs; drop KI-58
c4bdeba0 fix(ui): Phase 3 browser-test polish: References and Hand off focus, Project control named and 44 px, one apostrophe style, Present enter without a white frame or hard cut, no screen N notice, counter follows the picture, 44 px pin target, wall eases when a notice moves it, capture bar attached, lighter light drop scrim, compact Hand off footer; KI-57 capture notice keeps focus, KI-58 line copies the written prompt, capturedSince boundary, sheet keyframes on tokens, Present hairline 3:1+
fdcfc4b4 test(qa): known issues KI-57 (capture notice drops focus each poll) and KI-58 (handoff line copies the default prompt)
```
