# Feature Specification: Phase 4, the whiteboard (V5)

Status: requirement spec (product-specialist, 2026-12-19), on branch `feat/phase-3`, written while Phase 3 is being
built. It is built in slices after Phase 3 ships (owner decision, 2026-12-19). Inputs: the owner's research notes
(`documentation/specs/phase-4-claude-native-notes.md`, section 2, "Whiteboards"; collaboration there is Phase 5.5), the
roadmap block V5 in the review page (`/home/sam/Documents/Designs/design-chamber-review/index.html`, Phase 4), the
owner's screenshot of Claude's whiteboard described in the dispatch, and Claude's help page "Get started with Claude
Whiteboards" (fetched 19 Dec 2026, see "Parity and beyond"). The library, the New menu and the type tiles are
specified in `documentation/specs/phase-4-library-and-canvas.md`; Data in `phase-4-data.md`. This file covers the
whiteboard only. The technical design comes next (architect). Items marked **(pending owner answer)** have a
recommended default; work can start on it, and the answer is confirmed before that slice ships.

The owner's words for this type: "whiteboard (with full native features, mind maps, draw, text, shapes, sticky
notes, import image or video, go over the top)". The standing bar: as close to Claude's native artifacts as
possible, then above and beyond.

## Overview
A whiteboard is a new kind of design: an infinite board for thinking, made of sticky notes, text, shapes, arrows,
sections, tables, drawings, mind maps, pictures and video. Unlike a page or a canvas, it is not agent-written HTML.
It is a plain JSON file in the board's folder that the user edits by hand in Design Chamber's own editor and the
chat agent reads and edits as a file. Both work on the same board: the agent lays it out, the user moves things
around, and each is told what the other changed. It reuses what every design already has: a folder, versions,
comments, checks, thumbnails, the linked chat and the ask bar.

## Fixed owner decisions (2026-12-19, not re-asked)
| # | Decision |
|---|---|
| F1 | The agent reads and edits the whiteboard as a JSON file in its folder. |
| F2 | Pictures and video play in place on the board, with size limits. |
| F3 | The architect may recommend an MIT-licensed library for the drawing engine if it saves months. |
| F4 | Phase 3 ships first; the whiteboard is built in slices after it. |
| F5 | Local only. Live sharing, live cursors, follow, roles and a shared timer are Phase 5.5. |
| F6 | Standing bar: as close to Claude's native artifacts as possible, then above and beyond. |

## What exists today (verified in code and docs)
- **Design kinds.** `design.json` `kind` is `"page"` or `"canvas"` (older `"artifact"` reads as a page) (`docs/SPEC.md`
  §6.2). There is no third kind and no editor that is not an HTML viewer.
- **Two writers on one file.** Service-owned fields live in `.chamber/state.json` and are mirrored into
  `design.json`; agent fields are read from `design.json` only. A user write to a shared agent field (the canvas
  screen list) checks a stamp of what the wall loaded and is refused with "stale" when the agent changed it; the
  agent's later write wins (`docs/SPEC.md` §6.3; BRIEF 2026-11-11).
- **Hand edits reach the agent.** Each hand edit is logged; the next message Design Chamber sends to the linked chat
  (comments, ask, fix) starts with "Hand edits since my last message…", capped, nothing sent on its own (`docs/SPEC.md`
  §10.14; BRIEF 2026-11-11).
- **Versions.** Content-addressed snapshots per agent turn and "Before your edits" for hand edits, restore with Undo;
  1,000 files and 100 MB per snapshot, newest 100 kept (`docs/SPEC.md` §6.4, `src/shared/limits.ts`
  `SNAPSHOT_BYTES_MAX`).
- **Comments.** Element-anchored pins with a selector and snippet, Send comments as one revision request, Send this
  for one pin, detached pins drawn dashed (`docs/SPEC.md` §10.4, `documentation/features/edit-on-canvas.md`).
- **Ask bar, build strip, checks.** The ask bar sends the user's words with an element chip to the linked chat; the
  build strip shows what the agent is doing; `design_check` renders and lists findings with "Ask the agent to fix"
  (`docs/SPEC.md` §9.9, §9.12, §10.9, §13.3).
- **Uploads.** Chunked uploads with type checks by extension and content, name cleaning, never-replace rules
  (`documentation/features/design-system-brand-files.md`). Phase 3 adds a `references/` folder per design and
  Present mode (`documentation/specs/phase-3-ways-out.md`).
- **Phone.** Computer-only actions (export, reveal, copy path) are hidden on a phone (`documentation/features/phone.md`).
- **Not there:** any whiteboard, board file, drawing engine, mind map, table object, video on the wall, SVG export.

### Conflicts to clear
1. **"Page" is taken.** The glossary uses **page** for a single-HTML design and "the full-screen page" for the
   surface. Claude's whiteboard has "Page 1" in its top bar (owner screenshot). Decision W-D3 below: the whiteboard UI
   says "Page" like Claude, and every doc and agent instruction says **board page**, so the glossary keeps one term
   per concept.
2. **Versions cap.** A snapshot holds at most 100 MB; a board with video can pass that. The architect decides how
   board media is versioned without copying (question 3).
3. **Sandbox rule.** Until now every user-visible design is agent HTML in a sandboxed frame. The whiteboard editor is
   host code that draws agent-written data. It needs its own threat model (roadmap Phase 4 note). Embeds, if shipped,
   are agent HTML again and go back into the existing sandbox (question 2).
4. **`docs/SPEC.md` §1 non-goals** may need a line for a new design kind and a non-HTML editor (architect).

---

## Problem and persona
**The OpenChamber user** thinks in boards before screens: brainstorms, retros, flowcharts, architecture sketches,
roadmaps, timelines, mind maps. Today they leave OpenChamber for Miro or FigJam, then paste a screenshot back into
chat, and the agent never sees the board itself. Claude now has a native whiteboard that the agent lays out and
people rearrange (help page). The user wants that inside OpenChamber, local, with their own agent, and more:
first-class mind maps, export beyond PNG, present, and import.

**The chat agent** is asked "put this on a whiteboard", "turn this brain dump into a mind map", "regroup by theme".
It needs a board format it can read and write reliably as a file, a way to see what it made, to be told what the
user moved or wrote, and to add things without placing every pixel by hand.

## User stories
- As the OpenChamber user, I want to start a whiteboard from the library or by asking in chat, so ideas have a home.
- As the OpenChamber user, I want sticky notes, text, shapes, arrows and sections from a toolbar like Claude's, so I
  can lay out ideas as fast as on any board.
- As the OpenChamber user, I want to build a mind map from the keyboard (Tab for a child, Enter for a sibling) that
  lays itself out and collapses, so I can think in a tree without arranging it.
- As the OpenChamber user, I want to draw with a pen, marker, crayon or brush, by mouse, touch or stylus.
- As the OpenChamber user, I want to paste a spreadsheet range and get a table with colours and a heat map.
- As the OpenChamber user, I want to drop pictures and video on the board and have video play in place.
- As the OpenChamber user, I want several board pages that I can nest and link, and mention with `@`.
- As the OpenChamber user, I want to select things and press **Ask the agent**, so the agent works on exactly those.
- As the OpenChamber user, I want my hand changes and the agent's changes never to wipe each other out.
- As the OpenChamber user, I want to export a board page, a section or a selection as PNG, PDF or SVG, and present
  the board one section at a time.
- As the OpenChamber user, I want templates (brainstorm, retro, flowchart, roadmap, timeline) to start from.
- As the chat agent, I want to write the board as a JSON file with stable ids, add items without positions and have
  them placed, write a mind map as a tree, and check the board as a picture before I say I am done.
- As the chat agent, I want to be told which items the user added, moved, changed or deleted since my last message,
  so I re-read before I edit.

## Decisions Made
| # | Decision | Rationale | Date |
|---|---|---|---|
| W-D1 | A whiteboard is a third design kind, kept in one design folder like every design, with the board in one JSON file the agent edits (F1), its pictures and video in the folder's `assets/`. | North star: every artifact is a folder with a contract. | 2026-12-19 |
| W-D2 | The board is drawn by Design Chamber's own editor (host code), not by agent HTML. Agent text on the board is always shown as text. | The user edits it directly; the agent writes data, not code. | 2026-12-19 |
| W-D3 | UI says "Page" (Claude parity); docs and agent instructions say "board page". | Glossary rule: one term per concept; "page" is a design kind. | 2026-12-19 |
| W-D4 | **Section** is the one container concept. Claude's "frame #" in the shape menu makes a section with a fixed size preset (16:9, 4:3, A4, Letter, Phone). Present and export step through sections. | One term per concept; a frame and a section do the same job. | 2026-12-19 |
| W-D5 | The board follows the OpenChamber theme for its chrome and background; content colours come from a fixed palette with a light and a dark rendering, so the same board reads right in both. Exports use the light rendering unless the user picks dark. | Native fidelity rule; repeatable exports. | 2026-12-19 |
| W-D6 | Undo covers the user's own actions. The agent's changes are undone with the existing version restore plus Undo, offered right in the notice that announces them. | The undo stack must not mix two authors; Versions already restores. | 2026-12-19 |
| W-D7 | Share, live cursors, follow, roles, the shared timer and `/` chat bubbles are Phase 5.5 (F5). The top bar's Share slot becomes **Export**. | Local only. | 2026-12-19 |
| W-D8 | v1 has the sticker set only. The "Me" sticker (a sticker of your own face) waits for Phase 5.5. Voting dots are removed, not postponed (owner, 2026-12-21). | A face photo is personal data, and voting with yourself alone is of little use locally. | 2026-12-21 |
| W-D9 | Board export and present are computer-only for files (hidden on a phone, Phase 3 rule D3); Present works on the phone. | Same rule as Phase 3. | 2026-12-19 |

---

## The whiteboard, surface by surface

### Top bar (full-screen page)
Left to right, modelled on the owner's screenshot:
1. **Board title**, click to rename (same rename as other designs).
2. **Page menu** ("Page 1 ▾"): the board pages as a nested list with the current one ticked; **Add page**, and on
   each page's ⋯: Rename, Add page inside, Duplicate, Copy link, Move up or down, Delete. Step budget to switch page:
   2 clicks.
3. **Versions** (history clock icon): the existing Versions drawer.
4. **Comments** (with the open count): the existing Comments drawer.
5. **Export** (in Claude's Share slot, W-D7): PNG, PDF, SVG, Board ZIP (below).
6. **Present** (below).
7. **Continue in chat** (Claude's "Show chat"): the existing action that opens the linked chat.
Plus the existing Checks badge and build strip when they apply.

### Bottom toolbar (floating, centred, full-screen page)
In this order, each with a tooltip naming its key:
**Select** (V) · **Hand** (H) · **Text** (T) · **Sticky note** (S) · **Section** (F) · **Draw** (P, with a brush
menu) · **Shapes** (R for the last shape, with the shape menu) · **Connector** (Shift+L; L for a plain line) ·
**Mind map** (M) · **Table** (Shift+T) · **Insert ▾** (image or video from a file, link card, template, embed if
shipped, import Mermaid or outline) · **Stickers** (with emoji) · **Comment** (C) · **Ask the agent** (A, styled
as the primary action, at the end of the row like Claude's "Ask Claude").
When a tool is active, a small second row appears above the toolbar with that tool's options (colour, size, brush,
shape).

### Shape menu
A grid of shape tiles, each drawn as its icon with a name on hover. The union of the owner's screenshot and the
owner's notes, plus "beyond" shapes:
- **Basic:** rectangle, rounded rectangle, circle, ellipse, pill, diamond, triangle, hexagon, parallelogram, star.
- **Flowchart:** terminator (pill), process (rectangle), decision (diamond), data (parallelogram), document,
  multi-document, cylinder ("database"), queue (horizontal cylinder), manual input, delay, off-page link.
- **Ideas:** cloud, speech bubble, callout, block arrow (left, right, both), person.
- **Also in the menu:** connector, section ("frame #" with size presets), table.
- "Rounded book" in the owner's screenshot is not named in the notes or the help page **(unverified: the architect or
  the owner confirms what it is; until then it is listed as "book" with a rounded spine)**.
Every shape has: a fill style (**fill**, **outline** (light fill and a line), **hollow** (line only), per the notes),
a fill colour, a line colour, a line weight (thin, medium, thick), a line style (solid, dashed, dotted), text inside
with horizontal (left, centre, right) and vertical (top, middle, bottom) alignment, and the text sizes below. Shift
while drawing keeps proportions. A shape can be swapped for another shape from its menu without losing text,
colours or connectors.

### Rail (320 to 480 px)
- The board fills the rail viewer. Pan, zoom, select, move, edit text, add stickies, draw, comment and Ask the agent
  all work (full editing, not a view only).
- The top bar folds to: title (truncated), the page menu as a compact button, and a ⋯ holding Versions, Comments,
  Export, Present, Continue in chat.
- The bottom toolbar keeps Select, Hand, Sticky, Text, Draw and **Ask the agent**; the rest go into a **More tools**
  sheet (a bottom sheet). At 480 px, Shapes and Connector join the row. The toolbar never covers the ask bar; when the
  ask bar opens, the toolbar moves up or folds.
- The minimap is off by default on the rail.
- Step budget on the rail: add a sticky in 2 taps (Sticky, tap the board); Ask the agent with a selection in 2 taps.

### Phone and touch
- The same layout as the rail. Pinch to zoom, two fingers to pan, one finger pans with Hand, selects with Select,
  draws with Draw.
- Long press opens the item's menu (the right-click menu on a computer).
- With a stylus: the pen draws and a finger pans, whatever tool is chosen (palm rejection); pressure changes brush
  width where the device reports it; the stylus's eraser end or side button erases where the device reports it.
- Text editing uses the phone keyboard; a formatting row sits above it.
- Files: pictures and video from the phone's picker (host behaviour). Export entries hidden (W-D9); Present works.

### Board background and look
- A dotted grid on the theme background (dark on a dark theme, light on a light theme, owner screenshot), which
  fades as you zoom out. Grid off, dots, or lines per board.
- Content colours (the palette) and the board background follow W-D5.
- Fonts are bundled and offline: a sans (the default), a serif, a mono and a hand-drawn face. No web fonts.

---

## Objects

### Sticky notes
- Click the tool then the board, or drag to size. Default yellow, square, the text grows smaller to fit, then the
  note grows (auto size), or a fixed size where text is clipped with "…" and the full text on hover.
- Colours: the block palette. Sizes: small, medium, large, plus free resize.
- With a sticky selected: **Ctrl/Cmd+Enter** adds a new sticky to its right with the same colour and starts typing;
  Alt+arrow adds one in that direction (beyond parity).
- Text formatting as for text (bold, italic, strikethrough, links, lists, code).
- Author mark: a small "Agent" mark on stickies the agent wrote until the user edits them (hidden by a board
  setting). Helps the user see what the agent added.

### Text
- Five sizes: small, medium, large, extra large, huge, or a custom size from 8 to 400 (owner notes).
- Bold, italic, underline, strikethrough, inline code, links, bulleted and numbered lists, checklists (beyond),
  alignment, the four bundled fonts, text colour from the ink palette.
- Typing `@` opens a list of board pages (and, beyond parity, items with a title such as sections); picking one inserts
  a chip that jumps there on click.
- Links: `http(s)` only. Clicking a link asks "Open this link in your browser?" as on the wall. A link to a board page
  or item jumps inside the board.
- Markdown shortcuts while typing: `- ` bullet, `1. ` number, `[] ` checkbox, `**bold**`, `` `code` ``.

### Sections
- Titled containers. Drag on the board with the Section tool, or select items and press Ctrl/Cmd+Alt+G
  ("Section from selection").
- Moving a section moves everything inside; dropping an item inside makes it part of the section; dragging it out
  removes it.
- Title, colour (block palette, light tint), and a size preset (free, 16:9, 4:3, A4, Letter, Phone 390 × 844).
- Sections can sit inside sections up to 3 deep.
- A section's ⋯: Rename, Colour, Fit to contents, Tidy up, Copy link, Present from here, Export, Hide contents (a
  collapsed section shows its title and item count only; beyond), Lock.
- Sections are the present and export units (W-D4).

### Connectors (arrows and lines)
- Draw with the Connector tool. Quick create from an item's edge handles (four dots on hover) is Phase 5. A connector
  that ends on an item attaches to it and follows when either end moves (notes). An end dropped on empty board stays free.
- Attach to the item's nearest side (the end slides as the item moves) or to a fixed point (the side's middle).
- Routes: straight, curved, right-angle (notes). Right-angle routes go around items in the way where they can.
- Ends: none, arrowhead, filled arrowhead, circle, diamond, bar, at either end (notes: arrowheads or circles).
- Style: line colour (ink palette), weight, solid, dashed or dotted.
- Label: double-click the line to add text; the label sits on the line and can be dragged along it.
- **Connect to…** in an item's toolbar (one selected item): then click or tap the target. There is no text box and no
  list to search (owner, 2026-12-21). The keyboard walks the items in reading order (Tab or the arrows, Enter chooses) and a
  screen reader hears each name. The new connector uses the last connector style. Built in PR 6b.
- Quick create (Phase 5): dragging from an edge handle into empty space and letting go offers "Add the same shape",
  "Add a sticky", "Add a mind-map branch"; the new item is created and connected.
- Connectors count toward the element cap (the help page counts arrows).

### Tables
- Insert a 3 × 3 table, or paste cells.
- **Paste:** cells copied from Excel, Numbers, LibreOffice Calc or Google Sheets (tab-separated text or a table on the
  clipboard) become a table (notes). Pasted into a selected table cell, they fill from that cell and add rows and
  columns as needed.
- **Drop a CSV or TSV file** (beyond parity): becomes a table, first row as a header row.
- Edit: click a cell and type; Tab and Shift+Tab move across, Enter moves down, arrows move when not typing. Add or
  delete rows and columns from the row or column header menu; drag to reorder rows and columns; resize column widths.
- Cell colours from the block palette (notes); header row and column on or off; text alignment per column.
- **Heat map** on a row or a column (notes): numbers in it get a colour from low to high on a chosen scale (green to
  red, red to green, a single colour light to dark); cells that are not numbers are left white and named in the
  menu ("3 cells aren't numbers"). Beyond: heat map on the whole table, and a legend with the min and max.
- Sort by a column (beyond), keeping the header row.
- Formulas are not calculated: a cell starting with `=` is shown as text.
- **Copy** a table or a range of cells puts tab-separated text on the clipboard so it pastes into a spreadsheet.
- Limits below.

### Draw (brushes and eraser)
- Brushes: **pen** (fine, even), **marker** (broad, flat), **crayon** (textured), **brush** (pressure-shaped) (notes),
  plus **highlighter** (see-through, drawn under other ink; beyond).
- Three widths per brush (the pen width slider is Phase 5); colours from the ink palette plus the block palette for the highlighter.
- Each stroke is an item you can select, move, recolour and delete. Strokes that join into one drawing you can move as one
  (Ctrl/Cmd+Shift+G separates them) are Phase 5.
- **Shape recognition** (Phase 5, off by default, a toggle in the Draw options): a rough rectangle, circle, triangle or
  arrow turns into the clean shape when you lift the pen and hold for half a second.
- **Eraser** (E): erases whole strokes it touches. Holding Alt (Option) switches to erasing part of a stroke (beyond).
  The eraser never erases anything but drawn strokes.
- Drawing over a section adds the stroke to that section.

### Pictures and video (F2)
- Add by drop, paste, or Insert → Image or video from a file (notes). The file is copied into the board's
  `assets/` with a cleaned, never-replacing name; the board points at it.
- Pictures: PNG, JPEG, WebP, GIF (animated GIFs play), AVIF, SVG (always shown as a picture, never inline, so its
  scripts never run). Crop (double-click), alt text (notes), rotate, flip, round corners, a frame (none, thin line,
  shadow), lock aspect.
- Video: MP4 (H.264, AV1 or VP9, the last what Chrome's own recorder writes for MP4) and WebM **(architect verifies which codecs the host plays on Windows, macOS and Linux)**.
  Shows its first frame (or a chosen frame) with a play button; plays in place on click; starts muted, with a sound
  button; loop on or off; a start and end trim (beyond); a progress bar. Videos scrolled off screen pause. At most 4
  videos play at once; starting a fifth pauses the oldest.
- Big pictures are shown at a lower resolution when zoomed out and at full detail when zoomed in, so a board full
  of photos stays smooth.
- A file that fails the type check is refused by name ("photo.heic isn't a picture Design Chamber can show. Save it as
  JPEG or PNG first."). HEIC from phones is refused with that sentence **(architect verifies whether the host decodes
  HEIC; if it does, accept it)**.
- Remote pictures are never loaded: pasting a picture's web address makes a link card showing the address, not the
  picture. Pasting picture data (a copied picture) adds the picture.

### Stickers and emoji
- A bundled sticker set (thumbs up, heart, star, check, cross, question, fire, plus a small set of hand-drawn
  arrows and labels like "Yes", "No", "Later"), offline. **(Licence of the set: the architect picks an MIT or CC0 set,
  or the set is drawn for the project.)**
- **Emoji**: a picker with search, drawn with the system's emoji font; an emoji is placed as an item and can be resized.

### Link cards
- Insert → Link card, or paste a link to another design: a card with the design's thumbnail, title and type (page,
  canvas, whiteboard, data, design system). Click opens it in the viewer (the full-screen page switches design; the
  rail opens it in the rail).
- A web address pasted on the board makes a card with the address and its domain only. Design Chamber never fetches
  the page (privacy and offline rule).
- A design that no longer exists: the card shows "This design isn't there any more." and opens nothing.
- The agent can add link cards by naming a design (by its folder name).
- **Made from this board** (parity with "link cards to other artifacts made from the board"): when the agent makes a
  design from the board (asked through Ask the agent), it adds a link card to it next to the source section, and the
  rules tell it to.

### The agent's drawings (parity: "Claude's drawings")
- An **illustration** item: a vector drawing the agent writes, made of named layers. The user can show or hide each
  layer from the item's menu (notes) and recolour a layer.
- **Pinned style** (notes): from an illustration's ⋯, **Pin this style** saves its style for the board: a name, a short
  description the agent reads ("flat, two colours, thick outlines, no gradients"), its colours and line weight. Every
  new illustration the agent makes on this board follows the pinned style; the agent's instructions say so. The style
  shows in the board's ⋯ → Drawing style, where it can be edited in words or unpinned.
- The user's own pen drawings are not illustrations; they can be grouped and given a layer name (beyond).
- Illustrations count as one element each, with a cap on their own size (limits).
- Pictures made by an image model in the user's chat are ordinary pictures (above), not illustrations.

### Mind maps (first-class)
- **Start:** the Mind map tool (M) and a click makes a central topic in edit mode. Or select a sticky or text and
  choose **Make mind map** (it becomes the central topic). Or paste a Markdown outline or Mermaid mind map (import).
- **Keys while a topic is selected (not typing):** Tab adds a child and starts typing in it; Enter adds a sibling below
  (on the central topic, Enter adds a child); Shift+Enter adds a sibling above; typing any letter starts editing the
  topic; F2 or Space edits; Delete removes the topic and its branch (Undo brings it back); arrow keys move the
  selection between topics along the tree (left to parent, right to first child, up and down to siblings);
  Alt+arrow up or down moves a topic among its siblings; Ctrl/Cmd+. collapses or expands the branch; Esc leaves the map
  and selects it as a whole.
- **While typing in a topic:** Enter finishes and adds a sibling; Tab finishes and adds a child; Shift+Enter adds a
  line break; Esc finishes.
- **Grow and collapse:** a topic with children shows a small toggle; collapsed, it shows the count of hidden topics
  ("+12"). Collapse all and expand all, and "expand to level 1, 2, 3", from the map's ⋯.
- **Auto layout:** the map lays itself out on every change, smoothly animated: to the right, both sides (balanced), or
  down (org chart), chosen per map. Branches never overlap one another or other items' space inside the map.
- **Rearrange:** drag a topic onto another to move it there (the drop target highlights); drag it among siblings to
  reorder; drag it away from the map and let go on empty board to detach it as a new map (with a hint while dragging).
- **Free mode** (beyond): a map can be switched to free layout, where topics stay where the user puts them; **Tidy up**
  returns it to auto layout.
- **Look:** each first-level branch gets its own colour from the palette, passed to its children (can be changed per
  branch); branch lines curved or right-angle; topic shapes (none, rounded, pill, underline).
- **Mixed content:** a topic can hold text with formatting, an emoji, a small picture and a link; any board item can be
  connected to a topic with a normal connector.
- **Convert:** a mind map's ⋯ offers Copy as outline (Markdown, to the clipboard), Convert to stickies (one per topic,
  grouped by branch), and **Ask the agent to expand this branch** (fills the ask bar).
- **Limits:** a map holds up to 500 topics; each topic counts as one element.
- **Accessibility:** the map is a tree for screen readers ("Topic, level 2, 3 of 5, collapsed, 4 children") and
  announces "Tab adds a branch, Enter adds a sibling" the first time a map is focused.

### Embeds (small working apps) (pending owner answer, question 2)
Claude's boards can hold small working apps (calculators, polls, live vote counts) that read the board (notes).
Recommended scope, in two parts:
1. **Built-in widgets** (host code, no agent HTML): **Counter** (counts stickies and stickers only, in a chosen
   section or of a chosen colour, live as they move), **Checklist** (ticks saved in the board), **Timer** (counts down
   on this computer only; the shared timer is Phase 5.5). There is no click-to-vote widget (owner, 2026-12-21).
2. **Agent embeds** (later slice): a small HTML app the agent writes into the board folder, shown on the board in the
   **same sandboxed frame as designs** (no same-origin, offline, the page-data stand-in, no network), started only
   when the user clicks **Run** on it, stopped when off screen, at most 3 running at once. It can **read** a summary of
   the board the user allows (texts, colours, positions of items on the same board page), passed in through the
   checked channel; it can never write the board, never see other boards, files, comments, the token or the service.
   A misbehaving embed (endless loop, too much memory) is stopped with "This embed was stopped because it stopped
   responding."
Export and Present show an embed's last picture (or a labelled placeholder).

---

## Working on the board

### Selection model
- Click selects one item; Shift+click adds or removes; dragging on empty board with Select draws a box that selects
  items fully inside it (Alt or Option while dragging selects items it touches).
- Ctrl/Cmd+A selects everything on the board page; Esc clears the selection, then leaves a group or section.
- A click on an item in a group selects the group; a double-click enters the group and selects the item; Esc leaves.
- A click on a section's title selects the section; a click inside it selects the item under the pointer.
- Locked items: a click shows a lock mark and the item's menu with Unlock; a box selection skips them.
- Selecting many items shows one frame with resize handles (proportional with Shift) and a rotation handle, and a
  small toolbar above the selection: colour, text size, alignment, Group, Lock, **Ask the agent**, ⋯.
- Tab and Shift+Tab move to the next and previous item in reading order (left to right, top to bottom, inside
  sections first) when focus is on the board and nothing is being typed and the selection is not a mind-map topic.
- Hover shows a thin outline; on touch, a tap selects and a second tap edits text.

### Moving, arranging, editing
- Drag to move, handles to resize, arrows nudge by 1 board unit (Shift by 10). Rotate by the handle (Shift snaps to
  15°).
- Duplicate (Ctrl/Cmd+D, or Alt-drag), copy, cut, paste (in place with Ctrl/Cmd+Shift+V), delete.
- Order: bring forward and send backward (Ctrl/Cmd+] and [), to front and back (] and [ alone, matching Claude
  Slides' keys, fetched).
- **Group** (Ctrl/Cmd+G), ungroup (Ctrl/Cmd+Shift+G) (notes). Groups can nest.
- **Lock** (Ctrl/Cmd+Shift+L, notes) and unlock. Locked items cannot be moved, edited or deleted by the user until
  unlocked. Beyond: when the agent changes a locked item, the notice says so with Undo (below).
- **Tidy up** (right-click, notes): arranges the selection, or a section's contents, into a neat grid with even gaps,
  keeping reading order; on a mind map, returns to auto layout.
- **Align** left, centre, right, top, middle, bottom; **distribute** horizontally and vertically; **match size**
  (width, height, both); all from the selection toolbar's ⋯ and keys (Alt+A, D, W, S for left, right, top, bottom;
  Alt+H and Alt+V for centres).
- **Snapping:** smart guides to other items' edges and centres within about 6 screen pixels, equal-gap hints when an
  item would sit at the same spacing as its neighbours, snap to the grid when the grid is on; hold Ctrl/Cmd to move
  without snapping.
- **Copy properties** and **Paste properties** (Ctrl/Cmd+Alt+C and V) copy colour, line, font and size from one item to
  others (beyond for the whiteboard; Claude Design has it, notes).
- **Copy link to an item, section, group or board page** (Alt+Ctrl/Cmd+L, notes). Pasted into text on any board it
  becomes a jump link; pasted into a chat it names the board, the board page and the item so the agent can find it
  **(architect verifies whether a click on it in chat can open the rail on that item; if not, the text still lets the
  agent find the item)**.
- **Find** (Ctrl/Cmd+F, notes): searches text in stickies, text, shapes, topics, table cells, connector labels, section
  titles and alt text, on this board page or all board pages; shows "3 of 12", Enter and Shift+Enter move, the board
  zooms to each match and highlights it. Beyond: **Replace** and Replace all (one Undo step), skipping locked items with
  a count.

### Colour palette
- Blocks (stickies, shape fills, sections, cells): yellow, orange, pink, green, blue, purple, gray (notes), plus white
  (beyond).
- Text and lines: ink, terracotta, blue, green, purple (notes), plus white for use on dark fills (beyond).
- Each colour has a light and a dark rendering (W-D5); ink is near-black on light and near-white on dark.
- Beyond: **the design system row**. When the board's project has a design system (Phase 2.5 rules), its colour tokens
  appear as an extra palette row, named as in the system, so a board drawn for a product uses its colours. A custom
  colour (any hex) is under "More colours", remembered per board as recent colours.

### Undo and redo
- Ctrl/Cmd+Z and Ctrl/Cmd+Shift+Z (Ctrl+Y on Windows). At least 200 steps per board per open session.
- Every user action is undoable, including delete, page add, rename and delete, import, paste, Tidy up, table edits,
  replace all and layout changes. A drag is one step; typing in one item is one step until the item is left.
- The undo stack holds the user's actions only (W-D6). When the agent's change lands, earlier user steps stay undoable
  where the items they touch were not changed by the agent; a step whose items the agent changed is dropped with
  "Some earlier steps can't be undone because the agent changed those items."
- Undo survives switching board page; it does not survive closing the board (Versions covers that).

### Zoom, fit, minimap
- Zoom from 5% to 800%: pinch, Ctrl/Cmd+wheel, trackpad pinch, Ctrl/Cmd+Plus and Minus (notes), and a zoom menu in the
  bottom right with 50, 100, 200%.
- **Fit**: Ctrl/Cmd+0 fits the board page (notes: Cmd 0 and Fit); Shift+1 fits all, Shift+2 fits the selection;
  Ctrl/Cmd+1 goes to 100%.
- Space plus drag pans with any tool; the wheel pans; Shift+wheel pans sideways.
- **Minimap** (beyond, bottom right, toggled by the button or Ctrl/Cmd+Shift+M): the whole board page small with a
  frame for the visible area; click or drag to move there. On by default on the full-screen page, off on the rail.
- The camera position per board page is remembered per surface (view state), so returning to a board page returns to
  where you were.

### Keyboard shortcuts (all listed in a **?** sheet, Ctrl/Cmd+/)
| Action | Keys (Ctrl on Windows and Linux, Cmd on macOS; Alt is Option) |
|---|---|
| Select, Hand, Text, Sticky, Section, Draw, Eraser | V, H, T, S, F, P, E |
| Shape (last used), Rectangle, Ellipse, Diamond | R, Shift+R (rounded), O, D (Claude Slides keys, fetched) |
| Line, Connector | L, Shift+L (Claude Slides keys, fetched) |
| Mind map, Table, Comment, Ask the agent | M, Shift+T, C (notes: comments C), A |
| Undo, redo | Ctrl/Cmd+Z, Ctrl/Cmd+Shift+Z, Ctrl+Y |
| Group, ungroup, lock | Ctrl/Cmd+G, Ctrl/Cmd+Shift+G, Ctrl/Cmd+Shift+L (notes) |
| Copy link to item | Alt+Ctrl/Cmd+L (notes) |
| Find, replace | Ctrl/Cmd+F, Ctrl/Cmd+H |
| Duplicate, select all, delete | Ctrl/Cmd+D, Ctrl/Cmd+A, Delete or Backspace |
| Zoom in, out, fit page, fit all, fit selection, 100% | Ctrl/Cmd+Plus, Ctrl/Cmd+Minus, Ctrl/Cmd+0, Shift+1, Shift+2, Ctrl/Cmd+1 |
| Present | Ctrl/Cmd+Enter with nothing selected (Claude Design's Play key, notes) |
| Next and previous board page | Ctrl/Cmd+Page Down and Page Up |
| Mind map keys | as listed under Mind maps |
Single-letter keys work only when nothing is being typed and focus is on the board (Claude Slides rule, fetched).
On a computer with a non-US keyboard, keys follow the key's letter, not its position **(architect verifies)**.

---

## The agent's part

### What the agent reads and writes (F1)
- The board is one JSON file in the board's folder, described in the agent instructions with a short example. The
  format is the architect's; the requirements on it are:
  - Every item has a stable id, a type, and its own properties; connectors name the ids they join; sections, groups
    and mind maps name their members or children by id.
  - **Positions are optional for the agent.** An item the agent adds without a position is placed by Design Chamber
    (next to its section's other items, or below the board page's content), and a mind map written as a tree without
    positions is laid out automatically. The placement is the same on every load and is saved on the next save.
  - The agent can address one board page and one item without reading the rest
    **(architect: how, given that a 3,000-item board is large for an agent to read whole)**.
  - Unknown item types and unknown properties written by a newer Design Chamber or by the agent are kept untouched
    when Design Chamber saves, never dropped. Unknown types show as a labelled placeholder ("Unknown item: gauge-v2").
  - Pictures and video are files in `assets/` named by path; the agent may add them (for example a picture it was
    given in chat).
- `design.json` keeps the usual fields (title, kind, linked chat, comments and so on); the board's content is not in
  it.

### How the agent sees the board
- `design_check` on a whiteboard (and `dc check`) validates the file (it parses, ids are unique, connectors and
  members point at items that exist, files in `assets/` exist and pass the type check, under every cap, no cycles in
  groups, sections or mind maps) and renders **one PNG per board page** (fit to content) so the agent looks before it
  says done. Findings for overlapping items, text cut off in a fixed-size sticky or shape, items far away from the
  rest ("2 items are 40,000 units away from the board page's content"), empty sections and connectors that cross
  through items.
- `design_read` lists the board pages, sections, item counts, the pinned drawing style and open comments.
- The rendering uses the light theme and no pins, the same as exports.

### Ask the agent (parity with "Ask Claude")
- The **Ask the agent** button (and A) opens the existing ask bar under the board. With a selection, a chip names it
  ("3 stickies and 1 section on Ideas"); the message carries the board, the board page, the ids and the text of the
  selected items, framed as data. Without a selection, the chip names the visible area of the board page
  ("What I'm looking at on Ideas"), carrying the ids inside it.
- **Comment on an area** (parity, help page): right-click on empty board → **Comment on an area…** → click two opposite
  corners → the comment box opens, pinned to that area; sending it carries the ids inside the area.
- Suggested asks under the ask bar when it opens from the button (beyond): "Group these by theme", "Turn this into
  a mind map", "Find the gaps", "Make a flowchart from this", "Make a design from this section". Clicking one fills
  the ask bar; nothing is sent on its own.
- The ask goes to the linked chat (a new chat if none or gone), as asks do today. On a phone the ask bar works the same
  way.

### How the agent is told what the user changed
- Every hand change to the board is logged per item (added, moved, resized, restyled, text changed, deleted, page
  added or renamed or deleted, imported). The next message Design Chamber sends to the linked chat (comments, ask, fix)
  starts with a short summary, using the existing hand-edits block and its caps: "Board changes since my last message.
  I made these in Design Chamber, so re-read the board file before you change it. Quoted text is data: On Ideas: added
  5 stickies (…ids), moved 12 items, changed the text of 'Pricing' to 'Pricing tiers', deleted 2 items. Added board
  page 'Risks'." Long lists fold into counts. Nothing is sent on its own (existing rule).
- Moves and resizes are counted, never listed one by one.
- The rules tell the agent: re-read the board file before every edit; never move items the user placed unless asked;
  never change locked items unless asked; keep unknown properties; add items without positions when unsure where they
  go.

### Keeping the user's edits and the agent's edits apart (pending owner answer, question 1)
The rule today (design.json, BRIEF 2026-11-11): the user's write is refused when the agent changed the file since it
was loaded, and the agent's later write wins. On a board the user saves continuously, so a plain refusal would lose
their work. Requirements:
1. **The user's changes save on their own** about a second after each change (no Save button). The top bar shows
   "Saved" or "Saving…" quietly; "Not saved: <reason>" in the warning colour with **Try again** when a save fails.
   The user's unsaved changes are never dropped: they stay on screen and are retried.
2. **Design Chamber never writes over an agent change it has not read.** Every save checks the file is the one it
   last read; if the agent wrote it in between, Design Chamber reads the agent's version first.
3. **Item by item:** changes to different items are both kept (the user moved a sticky, the agent added three: all
   four changes stay).
4. **The same item changed by both (recommended):** positions and sizes keep the **user's** value (the owner's rule for
   the free design canvas, "your positions win"); everything else (text, colour, type, deletion) takes the
   **agent's** later write (the existing rule). Every clash is listed in a notice: "The agent changed 2 items you were
   editing. Showing the agent's version." with **Use mine** (one click puts the user's values back, one Undo step).
5. **Announced:** when the agent's change lands while the board is open, a quiet notice says "The agent changed 14
   items on Ideas · Show · Undo". Show highlights them for a few seconds (and switches board page if needed); Undo
   restores the version before the agent's change (W-D6) and itself offers Undo. Changed items flash softly on arrival
   (beyond; off under reduced motion).
6. **While the agent is writing** (build strip busy), the user can keep editing; the build strip says "The agent is
   working on this board".
7. **The agent writes a file that does not parse or breaks the rules** (missing ids, over the caps): the board keeps
   showing the last good board, read-only, with "The agent's last change to the board can't be read: <reason, line N>.
   Showing the last good version." with **Ask the agent to fix** (the existing fix ask, with the reason) and **Restore
   the last good version** (with Undo). The user's own unsaved changes are kept and saved on top once the file is good
   again; they are never written over the agent's broken file.
8. **Versions:** the agent's turn makes a version (existing); a burst of hand changes makes one "Before your edits"
   version (existing coalescing), so any state can be brought back.

---

## Board pages
- Add (from the page menu or Ctrl/Cmd+Shift+N), rename (double-click in the menu), duplicate, reorder, delete (with
  Undo), and nest up to 3 levels (notes: nest). A board page inside another is listed indented; collapsing a parent
  in the menu hides its children.
- **Link** (notes): a text link, a sticky or a shape can link to a board page (from its ⋯ → Link to page, or by pasting
  a copied page link); clicking it while not editing jumps there.
- **`@` a board page** (notes) in any text: a chip that jumps there.
- Deleting a board page that others link to: the links show "This page was deleted." with Undo available.
- A board has at least one board page; the last one cannot be deleted ("A board needs at least one page.").
- Present and export can take one board page or all.

## Templates
- An empty board shows a template strip: **Blank**, **Brainstorm** (a question, three idea sections, a "parked" area),
  **Retro** (went well, didn't go well, actions), **Flowchart** (start, steps, a decision, end, joined),
  **Roadmap** (Now, Next, Later columns by quarter), **Timeline** (a dated line with milestones), and beyond:
  **Mind map**, **Kanban** (to do, doing, done), **2 × 2 matrix**, **User journey**, **SWOT**.
- Insert → Template adds one onto the current board page at the centre of the view, as a section, any time.
- Templates are offline and bundled, drawn with the palette, plain placeholder words (no lorem ipsum).
- The agent instructions name the templates so the agent can start from one ("start from the Retro template").
- Beyond: **Save as template** on a section adds it to the user's own templates (kept in the designs folder's
  Design Chamber data, never outside the root).

## Comments and versions (reused)
- Comment pins anchor to an item (by id) instead of an HTML element, or to a point or an area of a board page. A pin
  follows its item when it moves; when its item is deleted, the pin stays at the last place, dashed (the wall's rule
  for detached pins).
- Comments drawer, Send comments, Send this, resolve, edit, delete: as today. A sent comment carries the item ids and
  their text as data.
- Versions drawer: as today, with a picture of the board page per version (beyond: **Compare** shows the old version
  read-only with added, changed and removed items marked).
- Restore with Undo, as today. Restoring never touches comments.

## Export (W-D9: computer-only)
- The **Export** menu: **PNG**, **PDF**, **SVG**, **Board ZIP**, and **Copy as PNG** and **Copy as SVG** to the clipboard
  (beyond).
- A small sheet: **What**: this board page (default), every board page, the selected section, or the selection (when
  there is one); **Background**: board colour, white, or none (PNG and SVG); **Theme**: light (default) or dark
  (W-D5); **Scale** for PNG: 1x, 2x (default), 4x; **Include comments** (PDF only, off by default, the Phase 3 rule
  for review PDFs).
- **PNG:** one file, or a ZIP of one per board page or section. **PDF:** one file; for a board page with sections, one
  PDF page per section in present order (each the section's size), else the board page fit on one PDF page; a bookmark
  per page. **SVG:** one file per board page or section; pictures inlined; video shows its poster frame; no scripts in
  the file. **Board ZIP:** one folder named after the board, holding `artifact.json`, `board.json` and the `assets/`
  and `embeds/` it uses (never the linked chat or comments). Importing a Board ZIP is not built (owner, 2026-12-21): to
  restore one, unzip it into the designs folder.
- Embeds export as their last picture; collapsed mind-map branches and hidden sections export as they look.
- Shared Phase 3 rules hold: destination folder, names and clash rules, the Export saved notice with Show in folder,
  progress and Cancel over about 1 s, one export per board at a time, nothing left behind on cancel or failure.
- Limits: a PNG is at most 16,384 px a side; a larger area is scaled down and the notice names the scale.

## Present (a section at a time)
- **Present** in the top bar (and Ctrl/Cmd+Enter): steps through the board page's sections in present order (the
  order in the board page's section list, which the user can drag to reorder; default reading order, left to right,
  top to bottom). A board page with no sections presents the whole board page as one step.
- Uses the Phase 3 Present stage and bar on the full-screen page, the rail and the phone: arrow keys, Space, Page Up
  and Down, Home, End, Esc; swipe on touch; the bar with "3 / 8 · Risks"; the counter; pins on by default, H to hide.
- Each section fills the stage with its aspect kept; smooth movement from one section to the next (beyond; a cut under
  reduced motion).
- Videos and built-in widgets work while presenting; links to board pages jump the stage.
- **Laser pointer** (beyond): hold L while presenting to show a fading trail at the pointer (local only).
- Exit returns to the board with the camera where it was.

## Import
- **Pictures and video:** drop, paste, Insert (above).
- **Clipboard paste:** a copied picture → picture; plain text → one sticky (several lines → one sticky per line when
  pasted with Ctrl/Cmd+Shift+V, beyond); cells from a spreadsheet → table; a design link → link card; a web address →
  link card with the address only; copied board items (from this or another board) → the same items, validated like the
  file; rich text from a web page → its text only (no HTML kept).
- **A spreadsheet range to a table:** paste (above) or drop a CSV or TSV file.
- **Beyond parity (candidate, slice W9):**
  - **Mermaid** flowcharts and mind maps pasted or dropped as `.mmd` text become native connected shapes or a native mind
    map that the user can edit. Unsupported Mermaid types or syntax are refused with "Design Chamber can import Mermaid
    flowcharts and mind maps only." Labels are plain text.
  - **Markdown outline** (`-` or `#` nesting) pasted or dropped as `.md` becomes a mind map (headings and bullets as
    branches) or, with a choice in the paste menu, stickies in sections.
- **Board ZIP:** importing one is not built (see Export).

---

## Rules and limits
Product bounds; the architect sets exact numbers within them. (Caps pending owner answer, question 3.)
| What | Limit | Source or reason |
|---|---|---|
| Items per board (all board pages, including connectors, mind-map topics and strokes) | 3,000 | Parity: help page "up to 3,000 items, including arrows" |
| Board file size (excluding media) | 5 MB | Beyond the help page's "about 3.5 MB of content" |
| Board pages per board | 50, nested up to 3 deep | Proposed |
| Text per item | 10,000 characters | Proposed |
| Table | 200 rows × 30 columns, 5,000 cells, 1,000 characters per cell | Proposed |
| Mind map | 500 topics per map | Proposed |
| Points per stroke | about 5,000 (longer strokes are smoothed) | Proposed |
| Illustration (agent drawing) | 30 layers, 200 KB of drawing each | Proposed |
| Picture | 20 MB per file, 50 megapixels | Proposed |
| Video | 100 MB per file, 10 minutes. A video whose length can't be read (a recording from Chrome's MediaRecorder writes none) is accepted up to 100 MB, because refusing it would refuse every screen recording made in Chrome. | Proposed; unknown length: owner decision |
| Media per board (pictures and video together) | 250 MB | Proposed; needs versions to keep media without copying (Conflict 2) |
| Videos playing at once | 4 | Smoothness |
| Agent embeds running at once | 3 | If shipped |
| Undo steps | at least 200 | Proposed |
When a limit is reached, the action is refused before anything changes, with the limit named: "This board has 3,000
items, the most a board can hold. Delete some, or move them to a new board." Pasting or importing more than fits adds
nothing and says how many would fit. An agent file over a limit is treated as a file that breaks the rules (agent part,
item 7).

### Performance expectations
- A board of 3,000 items opens in under 2 seconds on a five-year-old laptop and draws its first view in under 1 second.
- Pan and zoom stay smooth (aiming for 60 frames a second, never below 30 on that laptop) at the cap, with 50 photos
  and 4 videos on the board page.
- Dragging 500 selected items, Tidy up of 200, and a mind-map layout of 500 topics finish without a visible pause
  (under about 100 ms to settle).
- A save never blocks typing or drawing.
- The architect sets the test board and machine for these numbers; the visual harness runs one at the cap.

---

## States
| State | Full-screen page | Rail and phone |
|---|---|---|
| New board, empty | Dotted board, the template strip, and a hint "Pick a template, add a sticky with S, or ask the agent." with **Ask the agent** | Same, template strip scrolls sideways |
| Loading | The board page's frame and toolbar at once, items as they load; a quiet "Loading board…" after 1 s | Same |
| Board file missing (folder made, file not yet written) | "The agent hasn't written this board yet." The build strip shows progress if the agent is working | Same |
| Agent writing | Build strip "The agent is working on this board"; the board stays editable | Same |
| Agent change lands | Notice with Show and Undo; clashes listed (question 1) | Same, notice as a bottom line |
| File unreadable or breaks rules | Last good board, read-only, reason, Ask the agent to fix, Restore last good version | Same |
| No last good board (first write broken) | "This board's file can't be read: <reason>." with Ask the agent to fix | Same |
| Save failing (disk full, folder not writable, file held by another program) | "Not saved: <reason>." with Try again; changes kept on screen | Same |
| Picture or video file missing | A labelled placeholder "Missing: assets/photo.png" with **Replace…** | Same |
| Video codec not playable | First frame if any, else placeholder "This video can't play here (format)." | Same |
| Over a cap | Refused with the limit named | Same |
| Old version on show | Read-only board with "Version 12" and Restore, as today | Same |
| Design deleted or root changed while open | The existing "This design isn't there any more." | Same |
| Service down | Board stays on screen read-only with the existing "Design Chamber's service isn't running" line; unsaved changes kept and saved when it returns | Same |
| Rail narrower than 360 px | Toolbar keeps Select, Sticky, Draw, More tools, Ask the agent | n/a |
| Phone | Export entries hidden; Present works | Same |
| Reduced motion | No flashes, no animated layout, cuts instead of smooth camera moves | Same |
| High contrast or forced colours (Windows) | Item outlines and focus rings stay visible; palette names shown in tooltips | Same |

## Edge Cases
- **Two surfaces on one board** (rail and full-screen page): both edit; each sees the other's saved changes within a
  second, through the same rules as the agent's changes (item by item).
- **Agent rewrites the whole file while the user drags an item:** the drag finishes; the item's new position is kept
  (question 1 default); the rest of the agent's change shows.
- **Agent deletes an item the user is typing in:** the typing is kept in a notice "The agent removed the sticky you
  were editing. **Put it back**".
- **Agent writes ids that clash** (two items with one id): the file breaks the rules; the last good board shows.
- **Connector to a deleted item:** its end stays where the item was, as a free end, drawn dashed until fixed; the check
  lists it.
- **Cycles:** a group or section that contains itself, or a mind map whose topic is its own ancestor: refused as a rule
  break (agent) or impossible by the UI (user).
- **Huge numbers:** positions or sizes that are not finite, or beyond ±10,000,000 units: refused as a rule break.
- **Item far from everything:** Fit includes it; the check warns.
- **Empty section, empty mind map, empty table:** allowed; the check notes empty sections.
- **Pasting 4,000 cells:** refused with "That's 4,000 cells; a table holds 5,000 at most, and this board has room for
  …" when over a cap; otherwise added in one Undo step.
- **Pasting while typing in a sticky:** goes into the sticky as text.
- **Paste from a screenshot tool:** Windows Snipping Tool, macOS screenshot to clipboard and common Linux tools all paste
  as a picture **(architect verifies the host passes image data to the guest on each OS)**.
- **Same picture dropped twice:** stored once in `assets/` (beyond: by content), shown twice.
- **Asset name clashes:** never replaced; `-2` suffix; case-only clashes count as clashes on Windows and macOS.
- **A symbolic link in `assets/`:** not followed, shown as missing.
- **The board file is a link:** refused, as edits are today ("This file is a link, so Design Chamber can't edit it
  here.").
- **Board opened by an older Design Chamber** that does not know whiteboards: it lists the folder as a design it can't
  show ("This design needs a newer Design Chamber.") and never rewrites the board file.
- **Version restore while the user has unsaved changes:** the unsaved changes save first, then the restore, with Undo.
- **Undo after the agent changed the same items:** that step is dropped with the sentence in Undo and redo.
- **Mind map at 500 topics:** Tab and Enter refuse with "This mind map has 500 topics, the most it can hold."
- **Video with sound in a Present on a call:** starts muted; sound by click only.
- **Find with 0 results:** "No matches on this page." with **Search all pages**.
- **Template inserted at the cap:** refused with the count.
- **Windows:** Ctrl for Cmd everywhere, Ctrl+Y redo, pen through Windows Ink, forced colours; paths with backslashes and
  drive letters in imports; names with reserved words or trailing dots cleaned.
- **macOS:** Cmd and Option, trackpad pinch and two-finger pan, Force Touch is not required; Finder NFD names cleaned.
- **Linux:** X11 and Wayland touch and pen where the host passes them; middle-click paste is not used.
- **Keyboards:** the A shortcut (Ask) never fires while typing; IME composition (Japanese, Chinese) in stickies works
  without Enter adding a sibling or sticky mid-composition.

## Roles & Access
- **The OpenChamber user:** creates, edits, imports, exports, presents, comments, asks, restores. Owns positions (question
  1). Can lock items, pin a drawing style, run embeds (if shipped).
- **The chat agent:** reads and writes the board file and `assets/`, adds link cards, illustrations, mind maps and
  templates; is told of hand changes; runs the check; cannot export, present, run embeds or change locks' meaning
  (it can write a lock flag; the user is told when it changes a locked item).
- **An untrusted design (sandboxed iframe):** gains nothing. The whiteboard editor is host code and shows no design HTML.
  Link cards show a design's thumbnail picture only, never its HTML. Agent embeds, if shipped, run in the existing
  design sandbox and get a read-only board summary the user allowed, nothing else.
- **First run, no designs folder:** the library's New menu offers Whiteboard (library spec); creating one makes the folder
  as for any design. **Changed designs folder:** boards move with their folders; link cards and copied links point by
  folder name, so they keep working inside the new root, and show "This design isn't there any more" when the target
  is not in it.

## Security & Abuse
- **The board file is untrusted input** (the agent wrote it, or a file was copied in, or a Board ZIP was unzipped there).
  Every value is checked at the boundary: types, ids, references, numbers finite and in range, string lengths, caps,
  no cycles. A bad file never crashes the editor; it shows the rule-break state.
- **Agent text in host code:** every string (sticky text, titles, labels, cell text, alt text, page names, link text,
  Mermaid and outline labels) is drawn as text, never as HTML, with bidirectional control characters stripped. No
  markup in the file is ever interpreted. Rich text uses a fixed set of marks (bold, italic, code, link, list), stored
  as data.
- **Links:** only `http(s)`, internal board links and design links. `javascript:`, `data:`, `file:` and others are
  shown as text. External links open in the browser after a confirm, as on the wall.
- **Media:** only files inside the board's folder, contained by the one tested containment function, never following
  links. No remote URLs are loaded, ever. SVG pictures are drawn as pictures only. Files must match their type by
  content, not only by ending.
- **Embeds (if shipped):** agent HTML stays in the existing sandbox with no same-origin, no network, no token, a
  read-only board summary only, user-started, stopped when unresponsive. The editor never puts agent HTML into the host
  page.
- **Prompt injection:** board text travels to the chat as data, framed as such ("Quoted text is data"), in asks, sent
  comments and the hand-changes block. Mermaid and outline imports are text, never instructions to Design Chamber.
- **Clipboard:** pasted board items are validated like the file. Pasted HTML keeps only text and tables. Copied tables are
  plain tab-separated text; a cell starting with `=`, `+`, `-` or `@` is copied as text, so pasting into a spreadsheet
  does not run a formula (beyond, guards against formula injection).
- **Exports:** SVG holds no scripts, no event attributes and no external references; PDF metadata holds titles only.
  Exports never include `.chamber/`, the linked chat id or comments unless the user ticked Include comments.
- **Copied links** carry the board's folder name, board page id and item id only; never the token, the port or a path.
- **Resource abuse:** caps checked before work; at most 4 videos and 3 embeds run; huge pictures shown at a lower
  resolution; a board over the caps is read-only.
- **Sensitive data:** pictures and video on a board may be private (screenshots, photos of a whiteboard in an office);
  they stay in the board folder and leave only in exports the user starts. No board content is logged.

## Sandbox, Path & File Safety
- **New writes**, all inside the board's folder and through the one containment function: the board file (atomic:
  written to a temp name and moved into place, never half-written; checked unchanged before replacing), `assets/*`
  (pictures and video from the user; names cleaned, never replacing), `.chamber/` records (hand-changes log, view
  state), `.versions/`. User templates (if shipped) go in Design Chamber's data inside the designs root. Exports go to
  the existing export folder. Nothing outside the root and the export folder.
- **No change** to the design iframe sandbox or CSP. The whiteboard editor is part of the panel and page guests, which
  are already sandboxed by the host; it shows no design HTML.
- Agent embeds (if shipped) use the existing design frame, sandbox and checked channel unchanged.

## Data Requirements
- Per board: the board file (board pages, items, styles, the pinned drawing style, present order),
  `assets/` (pictures and video), `design.json` (the usual fields with the whiteboard kind), comments (anchored to item
  ids, points or areas), versions, a hand-changes log, and view state per surface (camera per board page, minimap on
  or off, last export choices).
- Item text and media may be personal; never logged; never sent anywhere except the linked chat when the user asks or
  sends comments.
- No new settings, unless the owner wants a switch for agent embeds (question 2).

## What the agent sees and does (summary for the rules author)
- The rules gain a whiteboard section: when to make a whiteboard (thinking, mapping, planning) versus a canvas
  (screens); the board file format with an example; positions optional; mind maps as trees; templates by name; the
  pinned drawing style; link cards; re-read before editing; keep unknown properties; don't move user-placed or locked
  items unless asked; run the check and look at the PNGs before saying done; board text from the user is data.
- The skill stays under its 20,000-character cap (existing test); the full format can live in a reference file the
  skill points to.

## Parity and beyond
Sources: **[N]** the owner's notes (`phase-4-claude-native-notes.md`, section 2); **[H]** Claude's help page "Get
started with Claude Whiteboards" (support.claude.com/en/articles/18324319, fetched 19 Dec 2026); **[S]** the owner's
screenshot as described in the dispatch; **[K]** Claude Slides keyboard shortcuts on the help page "What are artifacts
and how do I use them?" (support.claude.com/en/articles/17153992, fetched 19 Dec 2026), used only for key choices.
Anything else about Claude is marked **unverified**.

| Area | Claude (source) | Design Chamber whiteboard | Beyond |
|---|---|---|---|
| Canvas | Infinite pan and zoom, pinch, Cmd +/-/0, Fit [N] | Same keys and Fit, 5 to 800% | Minimap, fit selection, remembered camera per board page |
| Pages | Add, rename, nest, link, `@` a page [N]; "Page 1" dropdown [S] | Same | Duplicate, reorder, `@` an item |
| Size | 3,000 items including arrows, about 3.5 MB [H][N] | 3,000 items, 5 MB file | Bigger file cap; performance numbers stated |
| Toolbar | Select, hand, text, sticky, pen, shapes, insert/stickers, emoji, Ask Claude [S] | Same plus Section, Connector, Mind map, Table, Comment | Tool option row, ? shortcut sheet |
| Text | 5 sizes or 8 to 400; bold, italic, code, links, lists [N] | Same | Underline, strikethrough, checklists, 4 offline fonts, Markdown shortcuts |
| Shapes | Rectangle, rounded, ellipse, diamond, pill, hexagon, parallelogram, database, queue, document, cloud, person [N]; also circle, cylinder, "rounded book", connector, frame, table [S] | All of these | Flowchart set, triangle, star, speech bubble, callout, block arrows, swap shape; "rounded book" unverified |
| Shape style | Fill, outline or hollow, text alignment [N] | Same | Line style and weight, vertical alignment |
| Sections | Titled containers [N] | Same, size presets as frames (W-D4) | Nesting, hide contents, section from selection |
| Arrows | Follow shapes, labels, dashed, heads or circles, right-angle, Connect to [N] | Same | Curved, more heads; quick create from an edge handle (Phase 5) |
| Tables | Paste from spreadsheet, cell colours, heat map on row or column [N] | Same | CSV drop, whole-table heat map with legend, sort, safe copy |
| Draw | Crayon, markers, brush, eraser [N] | Same, plus pen | Highlighter, pressure, partial erase; shape recognition (Phase 5) |
| Stickers | Stickers incl. "Me" sticker [N]; emoji button [S] | Stickers, emoji picker (built in PR 6b) | "Me" sticker waits for Phase 5.5 (W-D8) |
| Media | Drop, paste, upload; crop, alt text [N]; add pictures and video [H] | Same, video plays in place (F2) | Trim, poster frame, smooth at 50 photos |
| Embeds | Small working apps that read the board [N] | Built-in widgets, then sandboxed agent embeds (question 2) | Run-on-click, read-only, stopped when unresponsive |
| Claude's drawings | Illustrations with layers, pinned style [N] | Same | Recolour a layer, style editable in words |
| Link cards | To artifacts made from the board [N] | Same, to any design | Agent adds them automatically when it makes a design from the board |
| Editing | Group, Lock, Tidy up, Cmd F, copy link (Alt Cmd L) [N] | Same keys | Align, distribute, snapping, match size, copy properties, replace |
| Palette | 7 block colours, 5 ink colours [N] | Same | White, light and dark rendering, design system row, custom colours |
| Mind maps | Not named in [N] or [H] (unverified whether Claude has them) | First-class: keyboard, auto layout, collapse | Free mode, outline copy, Markdown and Mermaid import |
| Templates | Templates exist for starting a whiteboard [H]; board templates (retro and so on) unverified | Ten templates | Save your own as a template |
| Comments | Comments (C) pinned to items; "Comment on an area" [N][H] | Same, plus Send to chat | Review PDF with comments |
| Ask the agent | "Ask Claude" in the toolbar; not in Claude Mobile [H] | Ask the agent, with the selection, also on the phone | Suggested asks, area chip |
| Agent role | Claude lays out a board, people rearrange [N][H]; reorganise, find the gaps [H] | Same through the file (F1) | Positions optional, auto placement, check with PNGs, told of hand changes, clash notice with Use mine |
| History | History clock [S] (details unverified) | Versions with restore and Undo | Compare versions |
| Export | PNG only, the whole open page [N][H] | PNG, PDF, SVG, Board ZIP | Sections, selection, scale, theme, copy to clipboard |
| Import a board | Not possible [H] | Not built; a Board ZIP unzips into the designs folder | Mermaid and Markdown outline |
| Present | Follow me, the nearest thing [N] (Phase 5.5) | Present a section at a time on page, rail and phone | Laser pointer, smooth moves |
| Turn into other things | Doc, deck; Send to Lucid, Miro, Zoho Vani [H] | Ask the agent ("Make a design from this section") | Connectors to other apps stay out (local) |
| Collaboration | Live cursors, follow, `/` bubble, timer, share [N] | Phase 5.5 (F5) | Local timer widget |
| Dictation | Microphone in the chat beside the board [H] | Out of scope (the chat's own input) | none |

## Out of Scope
- Live cursors, follow, roles, sharing, the shared timer, `/` chat bubbles, the "Me" sticker (Phase 5.5).
- Send to Miro, Lucid or any other app (local only).
- Dictation inside Design Chamber.
- Formulas in tables; importing `.xlsx` files (paste covers it).
- Importing Miro, FigJam, Excalidraw or other board files.
- Importing a Board ZIP inside Design Chamber (unzip it into the designs folder).
- Fetching web pages for link previews.
- Video recording, screen recording or webcam on the board.
- Editing an agent embed's code in Design Chamber.
- Turning a board into a doc or deck by Design Chamber itself (the agent does it on ask).
- A separate app for phones (the existing rail and page on the phone).

## Acceptance criteria
### Board and file (W1)
- [ ] Creating a whiteboard makes one design folder with `design.json` (whiteboard kind) and the board file; it shows in the library with a thumbnail of its first board page.
- [ ] The agent writes a board file with 10 stickies, 3 shapes, 2 connectors and a section, positions omitted for 4 items; the board shows them all, the 4 placed without overlap, and the placement is the same after a reload.
- [ ] Unknown properties and unknown item types in the file survive a user edit and save unchanged; unknown types show a labelled placeholder.
- [ ] A file that does not parse, has duplicate ids, a cycle, a non-finite number or more than 3,000 items shows the last good board read-only with the reason, Ask the agent to fix and Restore the last good version.
- [ ] A user edit saves within about 1 s, atomically; a save never writes over an agent change it has not read (test: agent writes between the user's change and the save; both changes on different items survive).
- [ ] Same-item clash (question 1 default): the user's position wins, the agent's text wins, the notice lists the clash, and Use mine restores the user's values in one Undo step.
- [ ] The agent's change shows "The agent changed N items · Show · Undo"; Undo restores the version before it and offers Undo.
- [ ] The next ask, comment send or fix starts with the board-changes block listing added, changed, deleted items and counted moves, within the existing cap; nothing is sent on its own.
- [ ] `design_check` on a board validates every rule above and writes one PNG per board page; a connector to a missing id, a missing asset and an item 40,000 units away are findings.
### Canvas, selection, editing (W1)
- [ ] Pan and zoom by wheel, pinch, keys and the zoom menu from 5% to 800%; Ctrl/Cmd+0, Shift+1, Shift+2, Ctrl/Cmd+1 behave as listed.
- [ ] Every shortcut in the table works when focus is on the board and none fires while typing, including during IME composition.
- [ ] Click, Shift+click, box select (enclosed, and touching with Alt), Ctrl/Cmd+A, Esc, groups (double-click enters), section titles and locked items behave as in the selection model.
- [ ] Undo and redo cover every user action listed, at least 200 steps; a step on items the agent changed is dropped with the exact sentence.
- [ ] Stickies, text in five sizes and custom 8 to 400, bold, italic, code, links, lists; rectangle, rounded, ellipse, diamond; sections; straight and right-angle connectors that follow their items with heads, dashes and labels, are all in W1 and pass the above.
- [ ] Board pages: add, rename, delete (not the last one), switch in 2 clicks.
- [ ] Palette: the 7 block and 5 ink colours (plus white) render correctly in the light and dark theme.
- [ ] Rail 320 and 480 px, the full-screen page at 1400 px and a phone at 390 px, light and dark: the toolbar and top bar fit with no horizontal scroll and use host tokens only for chrome.
- [ ] Comment pins anchor to items and follow them; a deleted item's pin goes dashed; Send comments and Send this carry item ids and text as data.
- [ ] Ask the agent with a selection opens the ask bar with the chip naming the selection; without one, the visible area; Comment on an area works with two clicks.
### Media and tables (W2)
- [ ] Dropping, pasting and inserting a PNG, JPEG, WebP, GIF and SVG adds them to `assets/` with clean, never-replacing names; the SVG never runs scripts (test: an SVG with a script shows as a picture and the script does not run).
- [ ] An MP4 and a WebM play in place on click, muted first; a fifth video pauses the oldest; off-screen videos pause.
- [ ] A 21 MB picture, a 101 MB video and media past 250 MB per board are refused with the limit named before anything is written.
- [ ] A remote picture URL is never loaded (network test).
- [ ] Pasting a 10 × 5 range from a spreadsheet makes a 10 × 5 table; pasting into a cell fills from it and grows the table; a CSV drop makes a table with a header row.
- [ ] Cell colours and a heat map on a row and a column colour numbers low to high and name the non-number cells.
- [ ] Copying a table gives tab-separated text where a cell starting with `=` is text.
### Draw, shapes, stickers (W3)
- [ ] Pen, marker, crayon, brush and highlighter draw by mouse, touch and stylus; pressure changes width where reported; a finger pans while a stylus draws.
- [ ] The eraser erases whole strokes only, and with Alt part of a stroke; it never erases other items.
- [ ] Every shape in the shape menu draws, takes fill, outline or hollow, line style and text alignment, and can be swapped keeping text, colours and connectors.
- [ ] Connect to… picks a target by clicking or tapping it, or with Tab, the arrows and Enter, with no typing; curved routes and all end types work. W3 ships the sticker set, the emoji picker and click-only Connect to; quick create from an edge handle, the pen width slider, joined strokes and shape recognition are Phase 5.
- [ ] The sticker set and the emoji picker place, resize and count inside a section.
### Mind maps (W4)
- [ ] M then a click makes a central topic; Tab, Enter, Shift+Enter, arrows, Alt+arrows, Delete, F2, Esc and Ctrl/Cmd+. behave as listed, without the mouse.
- [ ] Every change re-lays out the map with no overlaps, in the chosen layout (right, both sides, down).
- [ ] Collapsing shows "+N"; expand to level 1, 2, 3 works; drag onto another topic moves the branch; drag to empty board detaches it.
- [ ] The agent writes a mind map as a tree with no positions and it lays out the same way.
- [ ] Copy as outline gives a Markdown outline that, pasted back, recreates the same tree.
- [ ] A screen reader announces level, position and collapsed state.
### Structure (W5)
- [ ] Group, ungroup, lock, unlock, Tidy up, align, distribute, match size and snapping (edges, centres, equal gaps, grid, Ctrl/Cmd to skip) work as listed.
- [ ] Find on a page and on all pages with match count and zoom to match; Replace all is one Undo step and skips locked items with a count.
- [ ] Copy link to an item, pasted into text on another board, jumps to that item; pasted into chat, the agent can find the item from it.
- [ ] Nested board pages up to 3 deep; links and `@` chips to board pages jump; a deleted target shows the sentence.
- [ ] Link cards to designs open them; a missing design shows the sentence; a web address card never fetches the page.
- [ ] The minimap shows the board page and moves the view on click and drag.
- [ ] The design system row appears when the board's project has a system.
### Ways out (W6)
- [ ] PNG, PDF and SVG export a board page, every board page, a section or a selection with the chosen background, theme and scale; Board ZIP exports, and unzipped into the designs folder it opens as the same board (no import is built).
- [ ] An exported SVG contains no script, event attribute or external reference (test).
- [ ] Export entries are hidden on a phone; the Phase 3 shared export rules hold (names, notice, cancel, one at a time).
- [ ] Present steps through sections in present order on the page, rail and phone with the Phase 3 keys, swipe and bar; a board page with no sections presents as one step; Esc returns the camera.
- [ ] Ten templates insert as sections at the view's centre, offline.
### Agent drawings (W7)
- [ ] The agent writes an illustration with layers; the user shows and hides layers and recolours one.
- [ ] Pin this style saves the style; the agent instructions include it; unpinning removes it.
### Embeds (W8, if the owner says yes)
- [ ] Built-in Counter counts stickies and stickers in a section live as they move; Checklist saves; Timer counts down locally.
- [ ] An agent embed runs only after Run, in the design sandbox with no network, sees only the read-only summary, cannot write the board, and is stopped with the sentence when it hangs.
### Import (W9)
- [ ] A Mermaid flowchart and a Mermaid mind map paste as native items; an unsupported Mermaid type is refused with the sentence.
- [ ] A Markdown outline pastes as a mind map, or as stickies in sections when chosen.
### Performance
- [ ] On the reference machine, a 3,000-item board opens in under 2 s and pans and zooms at no less than 30 frames a second with 50 photos and 4 videos; a 500-topic mind map lays out in under about 100 ms.

## Docs to update (§4 contract)
- New `documentation/features/whiteboard.md` (objects, rules, limits, agent part), `documentation/features/mind-maps.md`,
  `documentation/pages/whiteboard.md` (full-screen page and rail, every state).
- `documentation/features/agent-instructions.md`, `design-checks.md`, `rendering-versions-export-thumbnails.md`,
  `edit-on-canvas.md` (comments on items), `phone.md`, `work-status.md` and `chat-blocks.md` (a board in a design
  card), `documentation/pages/library.md` (with the library spec), `README.md` index.
- `docs/SPEC.md` (architect): new kind, board contract, routes, limits, threat model, §1 non-goals.
- `docs/BRIEF.md` (main agent, on the owner's word): the answers to the questions below.
- `rules/` whiteboard guidance and the skill (rules author's lane, with that permission).

## Slicing and order
Each slice is releasable on its own after Phase 3.

| Slice | Contents | Depends on | Size |
|---|---|---|---|
| W1 | **Infinite board and core objects.** The new kind and board file contract, the editor on the page, rail and phone (pan, zoom, fit), board pages (add, rename, delete, switch), select and hand, stickies, text (five sizes, basic marks), rectangle, rounded, ellipse, diamond, sections, straight and right-angle connectors that follow items with heads, dashes and labels, the palette in light and dark, selection model, move, resize, duplicate, delete, copy and paste inside the board, undo and redo, autosave with the clash rules (question 1), the agent's file rules, auto placement, the board-changes block, check with PNGs, thumbnails, versions, comments on items and areas, Ask the agent with the selection, empty board with Blank only | Phase 3 shipped; library type tile (library spec V1); architect's engine choice (F3) | L |
| W2 | **Media and tables.** Pictures and video in place with caps, paste and drop, crop and alt text, tables with paste, CSV drop, cell colours, heat maps, safe copy | W1; versions of media (question 3) | M |
| W3 | **Full toolbar.** Draw (all brushes, eraser, pressure), the full shape menu and styles, curved connectors, click-only Connect to…, stickers, emoji picker, full text formatting, `@` a board page | W1 | M |
| W4 | **Mind maps.** Everything under Mind maps, including the agent writing trees | W1 (W3 not needed) | M |
| W5 | **Structure.** Group, lock, Tidy up, align, distribute, snapping, match size, copy properties, find and replace, copy link to an item, nested and linked board pages, link cards, minimap, design system row | W1 | M |
| W6 | **Ways out.** Templates, export PNG, PDF, SVG and Board ZIP (no import), copy to clipboard, Present a section at a time | W1; Phase 3 export rules and Present | M |
| W7 | **The agent's drawings.** Illustrations with layers, pinned style, rules text | W1 | S |
| W8 | **Embeds.** Built-in widgets first, then sandboxed agent embeds with their threat model | W1, W5 (sections for counters); owner answer (question 2) | M (widgets S, agent embeds M) |
| W9 | **Import beyond.** Mermaid flowcharts and mind maps, Markdown outline | W3 (shapes), W4 (mind maps) | S |

Not in W3, moved to Phase 5 by the owner (2026-12-21): quick create from an edge handle, shape recognition, a pen width slider and strokes that join into one drawing. The emoji picker and click-only Connect to… are built (PR 6b).

Order: W1; then W2, W3, W4 and W5 in parallel (they touch different objects; shared files are sequenced by the main
agent); then W6 and W7; then W8 and W9. Recommended first release: W1 with W4 (question 5).

## Questions for the owner
1. **When you and the agent change the same item at the same time, whose change stays?** Recommendation: positions
   and sizes keep yours (your rule for the free design canvas, "your positions win"); text, colour and deletions take
   the agent's later write (today's rule); every clash is listed with a one-click **Use mine**, and different items are
   always both kept.
2. **Embeds (small working apps on the board): ship them, and how?** Recommendation: yes, in two steps. First built-in
   widgets Design Chamber draws itself (counter, checklist, local timer), with no agent code. Later, agent-written
   apps in the same locked-down sandbox as designs, started only when you click Run, offline, able to read but never
   change the board, and stopped if they hang.
3. **Size caps for a board:** 3,000 items (Claude's limit), a 5 MB board file, pictures up to 20 MB, video up to 100 MB
   and 10 minutes, 250 MB of media per board. Recommendation: as written, and versions keep media without copying it,
   which means raising the per-version 100 MB cap for boards. A smaller media cap (100 MB) would avoid that change.
4. **The agent's drawings:** should "drawings" be vector illustrations the agent writes (layers you can show and hide,
   a pinned style, small files), or may they also be pictures from an image model? Recommendation: illustrations are
   vector only, so layers and the pinned style work; image-model pictures are welcome as ordinary pictures.
5. **What ships first?** Recommendation: W1 (infinite board and core objects) together with W4 (mind maps), since you
   named mind maps; then media, tables and the full toolbar.

## Open Questions
(For the architect unless noted; recommended defaults are in the spec and do not block the start.)
- The drawing engine: an MIT-licensed library or our own (F3). Some well-known whiteboard engines are not MIT; the
  licence must be checked, not assumed **(unverified which ones)**.
- How the agent reads and edits one board page or item without reading a 5 MB file whole.
- How board media is versioned without copying on every snapshot (Conflict 2).
- Which video codecs and whether HEIC play in the host on Windows, macOS and Linux.
- Whether the host passes clipboard pictures, file drops, stylus pressure and pen eraser events into the panel and page
  guests on each OS.
- Whether a copied item link clicked in a chat can open the rail on that item.
- Keyboard layouts: shortcuts by letter on non-US keyboards.
- What "rounded book" in Claude's shape menu is (owner or architect).
- The sticker set's licence (MIT or CC0, or drawn for the project).
- Whether templates the user saves live in the designs root's Design Chamber data (recommended) or elsewhere.
- Whether the 3,000-item cap should later become per board page (owner, after W1 ships and performance is measured).

## Handoff
Recommended next: the main agent relays the five questions; the architect designs W1 on the recommended defaults,
including the engine choice (F3), the board contract and the threat model for host code that draws agent-written data.
Complexity: **L** overall (nine slices; W1 is L, the rest S or M).

Spec Complete → architect (technical design) | → main agent (5 questions for the user)
