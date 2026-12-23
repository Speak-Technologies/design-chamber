# Dev build 10 (version 0.11.0-dev.10)

This is a test build of Design Chamber, made from branches that are not merged yet. It is for testing only and is not a release.

- Source: origin/dev at 33dbe8104db99bb2244febcceac0df26dafca577
- Merged on top: nothing
- Built: 2026-12-23T07:37:34.377Z
- Node: v26.13.0
- CI when it was built: typecheck, build and SDK package check passed; full test suite passed in CI on all three systems

## Go back to the release

In OpenChamber, Settings, Extensions: remove Design Chamber, then Add from Git with https://github.com/Speak-Technologies/design-chamber#release.
The release is a lower version number than this build (a dev build counts as the next release), so going back is a fresh install of #release, not an Update.

## What is in this build

The newest 30 commits (`git log --oneline -30`):

```
33dbe810 Merge pull request #80 from Speak-Technologies/feat/data-steps
ecb7d9a3 fix(data): approvals, the library list and Undo work when the designs or settings folder is reached through a link or a Windows short name; links inside those folders are still refused
a3754aec docs(data): Duplicate is in the page menu, and what a part's CSV download holds
690d73eb build(skill): raise the reference docs' total cap by 1,000; data pages and canvas tools both added guidance
27d9402a Merge remote-tracking branch 'origin/dev' into feat/data-steps
37655807 Merge branch 'docs/readme-pictures' into feat/data-steps
dd1828c7 Merge commit '944a574b' into feat/data-steps
f4f74f79 docs(data): Review for sources waiting on approval, and a phone's Add row
48166506 fix(data): no step finding when the rows aren't there; a refused step value names the default shown; Review first for sources waiting on approval; a phone's Add row opens the row; the status drops below a source name at 320
85cf3107 docs(readme): dismiss the arrange hint before the wall and tweaks pictures
ad50f641 docs(readme): refresh the five out-of-date pictures without the ask bar
e3720380 Merge pull request #79 from Speak-Technologies/feat/canvas-tools
944a574b fix(p4d): Show in folder works again when the designs folder is reached through a link
70a92ecb Merge commit 'e5603e59' into feat/data-steps
e5603e59 fix(p4d): a query is approved for one project, and Show in folder and Copy path work on data pages
80bba629 Merge commit '20e9d840' into feat/data-steps
5a2a0180 Merge commit '90ef15be' into feat/data-steps
2708eca6 fix(data): a step chip waits until the service has taken its value; scenario covers a held answer
90ef15be fix(data): polish duplicate, add source, phone saved table and source states
d900d1eb fix(data): a step value the data refuses warns instead of showing as on; dc check draws step filters; The whole page turns defaults off (T14 review)
20e9d840 fix(p4d): comments work on data pages; the first file or folder makes the designs folder; a data page can be linked to a project; As of is the oldest time
f0932941 Merge branch 'feat/data-final' into feat/data-steps
db33032a fix(tools): drawings follow the wall's camera under 5% zoom, so they sit and save where they are; the zoom to readable words eases (at once with reduced motion) and shows the whole shape or table with its handles; the wall pictures have notes over the screens and sections under them
f37d9d3e docs(data): the guide teaches filters, source parameters, editable tables and hand edits as shipped
4c40667d docs(data): the filter bar in Story (T14)
1f6ee343 fix(data): step filter chips keep their own spacing; story filter scenario and docs (T14)
d06ab57b feat(data): step filters apply in Story and Present, and exports can carry the filters on screen (T14)
d16d9fbc Merge remote-tracking branch 'origin/dev' into feat/data-present
bd1aded4 feat(data): switch web addresses and agent queries on, with the guide and dc check findings (T20)
5c61f9f5 Merge feat/rail-flow-fix into feat/canvas-tools
```
