# Dev build 9 (version 0.11.0-dev.9)

This is a test build of Design Chamber, made from branches that are not merged yet. It is for testing only and is not a release.

- Source: origin/dev at e3720380bedbbfdd4b88b64974d515bfe9e81b4f
- Merged on top: nothing
- Built: 2026-12-23T03:58:59.857Z
- Node: v26.13.0
- CI when it was built: typecheck, build and SDK package check passed; npm test reached 4126 passing before the 15 minute timeout

## Go back to the release

In OpenChamber, Settings, Extensions: remove Design Chamber, then Add from Git with https://github.com/Speak-Technologies/design-chamber#release.
The release is a lower version number than this build (a dev build counts as the next release), so going back is a fresh install of #release, not an Update.

## What is in this build

The newest 30 commits (`git log --oneline -30`):

```
e3720380 Merge pull request #79 from Speak-Technologies/feat/canvas-tools
db33032a fix(tools): drawings follow the wall's camera under 5% zoom, so they sit and save where they are; the zoom to readable words eases (at once with reduced motion) and shows the whole shape or table with its handles; the wall pictures have notes over the screens and sections under them
5c61f9f5 Merge feat/rail-flow-fix into feat/canvas-tools
eec89389 Merge remote-tracking branch 'origin/dev' into feat/canvas-tools
8a5476f7 fix(tools): the user walk's finds: Fit and the map take in the drawings, words in a new shape or cell are readable on the full page, Escape keeps a new note's words, the wall has the keyboard after a colour, a note at the edge opens whole, the starting red is a swatch, stickies keep colour and size in the wall picture; KI-589
d3a8d4c6 Merge pull request #78 from Speak-Technologies/feat/rail-full
5004ae16 test(rail): flow checks follow the rail's docked drawer and its far Fit
4ef40a6c fix(canvas-tools): the agent hears about drawings as drawings, not a board page; dc read counts drawing changes that wait
76e8057f Merge branch 'feat/rail-full' into feat/canvas-tools
5ed89d9e test(rail): the highlight resize test closes Chrome before it removes the folder
e7c9f394 Merge branch 'feat/rail-full' into feat/canvas-tools
26dd8be8 Merge feat/rail-full (05d8117d): a tablet's keyboard folds the drawer; the drawing tools give typed words their room, and whiteboard-media counts the Order button
e5f2e964 test(rail): the highlight resize test navigates after attaching and waits for the load
88277550 fix(canvas-tools): on a tablet's rail Ask stays in the tool row, the tools' options take one line in a low wall, and Map sits clear of the row above
05d8117d fix(rail): a tablet keyboard folds the drawer, not the wall; Ask on a full drawer
f1fb3cd7 fix(canvas-tools): hand changes to drawings go with the next message and only what was sent is cleared; Ctrl+Z takes a Replace's notice away; in the rail the drawing tools, their options, Map, Find, the message box and a drawer never cover each other, and Find leaves room for the drawing it steps to
88553ef7 fix(rail): the docked drawer gives way to the Find sheet in a short, wide rail
87924d68 Merge branch 'feat/rail-full' into feat/canvas-tools
275de57f fix(canvas-tools): Ctrl+Z takes back what was made last also when Replace, the agent or another view dropped the step in between: steps are numbered; it says why when nothing is left; Replace never runs over drawings that are not saved
afc31d28 Merge origin/dev into feat/rail-full
db396ed4 fix(rail): an open drawer and what floats over the view never cover each other
9abb7213 Merge remote-tracking branch 'origin/dev' into feat/canvas-tools
f203eb74 Merge pull request #77 from Speak-Technologies/feat/whiteboard-extras
7820e0ef test(canvas-tools): the text bar check stands where the bar is now that the rotate handle is higher
1d4d0609 test(extras): give the long selector list test room on slow runners (15 s; a read for each token takes about 60 s)
e20adb7c fix(canvas-tools): drawings beside the check markers, Alt to measure, Layers and the whiteboard's new keys: a tool draws over a pin or a marker and Alt measures nothing meanwhile, a drawing and a screen part are never both picked, a letter after Ctrl+arrow is the new shape's text, a picked pencil line has a box
63c89607 Merge branch 'docs/rules-drawings' into feat/canvas-tools
2da4f249 Merge branch 'feat/canvas-find-ui' into feat/canvas-tools
8b9f0d56 Merge branch 'feat/whiteboard-extras' into feat/canvas-tools
a464f518 fix(canvas-tools): QA's nine points: typed words survive the agent's delete and leaving, Undo and Redo only change drawings in sight, the text bar is over pins, no comment outline with a tool on, the tip clears the options, a rail table is usable, a copied arrow stays a drawing, old versions show their drawings
```
