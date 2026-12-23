# Whiteboard: a mind map and a cluster of stickies

A small board to copy from. It holds a title, one mind map and one section of stickies, with no positions anywhere. Design Chamber places everything, and the user can move it by hand afterwards.

Files:
- `artifact.json` says this folder is a whiteboard.
- `board.json` is the board, one item per line.

What to look at:
- `mm_launch` is a mind map. Topics are a tree with ids and no `x` or `y`. `layout` is `both`, so branches grow to the left and right of the root.
- `sec_ideas` is a section with `"arrange": "grid"`. Its stickies say `"in": "sec_ideas"` and have no position, so the section places them and grows to fit.
- `c_order` joins two stickies by their ids. A topic inside a mind map is not an item, so a connector can't end on one.
- Every id is unique in the file and never changes once written.

Read `reference/whiteboard.md` for the rules this follows.
