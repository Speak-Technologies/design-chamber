# Dev build 8 (version 0.11.0-dev.8)

This is a test build of Design Chamber, made from branches that are not merged yet. It is for testing only and is not a release.

- Source: origin/dev at 4ad6a91d190c85e1091433553b92497b75dbeb88
- Merged on top: nothing
- Built: 2026-12-22T16:04:12.914Z
- Node: v26.13.0
- CI when it was built: local build and SDK package check only; no tests run

## Go back to the release

In OpenChamber, Settings, Extensions: remove Design Chamber, then Add from Git with https://github.com/Speak-Technologies/design-chamber#release.
The release is a lower version number than this build (a dev build counts as the next release), so going back is a fresh install of #release, not an Update.

## What is in this build

The newest 30 commits (`git log --oneline -30`):

```
4ad6a91d Merge pull request #75 from Speak-Technologies/fix/chat-card-other-types
2c7b91b5 test(board): sizing a dropped picture never decodes a GIF with a huge frame; KI-558 for a GIF inside an SVG (not verified)
165831b5 Merge branch 'fix/board-gif-bounds' into fix/chat-card-other-types
198d0b6d fix(chat card): a whiteboard, data page, design system or unknown item shows as what it is instead of "isn't responding"; Open, Present and Work Status take them; Updated follows the board file; thumbnails frame the whole board with no dark edge; the zoom bar keeps clear of the toolbar
36931d86 fix(board): a GIF is bounded by every frame, not its screen only (KI-206)
cb301ce9 Merge pull request #74 from Speak-Technologies/fix/dev-saved-chat
d501c1b4 fix: Open chat on a design system that did not load reads its saved chat first, never taking it for none
01f64060 fix: a whiteboard or data page links to the chat that made it (KI-556)
ba15460d chore: dev's version is 0.10.3, the released one it now contains
2a0a31ad Merge origin/master (0.10.3 release) into the dev line
6f785900 Merge fix/issue-69-link-chat (0.10.3) into the dev line
8226837b Merge pull request #73 from Speak-Technologies/fix/issue-69-link-chat
695c60f8 fix: the design tools run on a Node with a versioned name, such as Fedora's node-22; a program built from Node into one file stays refused (KI-553 closed, KI-555 logged)
d8ce7985 fix: a message from a board, data page or design system never starts a new chat just because its link is not known yet
51feb9f4 docs(#69): KI-552 to KI-554 from QA of the waiting message and the design tools
58c950d2 test(#69): the Work Status frame must watch the outbox
3c6f44d6 docs(#69): how a waiting message reaches the linked chat, how the design tools start on current OpenChamber, KI-551
34955ce5 fix: design_check, design_list and design_read run again on current OpenChamber, which starts OpenCode on its own program instead of opencode-cli
b10d723b Merge pull request #72 from Speak-Technologies/feat/p4-7-ways-out
435a9917 Merge pull request #70 from Speak-Technologies/feat/p4-6b-whiteboard-media
196ccb95 Merge pull request #71 from Speak-Technologies/feat/p4-6a-canvas-layers
8f3f81e6 Merge pull request #66 from Speak-Technologies/feat/p4-5-canvas-depth
4a149f3d fix(#69): a message for the linked chat arrives with the rail closed: the Work Status frame delivers it too, one frame takes it, and nothing waiting is dropped without a word
881cc213 fix(#69): the claims folder is checked to exist before it is resolved, so a link made in between is not followed
66e10779 fix(#69): a chat's claim waits until the agent's design.json is adopted; KI-550 for links made wrong before 0.10.3
40ff88d0 chore: version 0.10.3
87b497ee fix(#69): a design made in an ordinary chat is linked to that chat by its first check
44c6dd31 fix(#69): a chip left on another project's chat no longer takes over a design's link
c407cec4 docs(p4-7): measured panel bundle size after the second motion merge
a0559970 Merge branch 'feat/p4-7-motion2' into feat/p4-7-final2
```
