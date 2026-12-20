# Claude's native artifact types: owner research notes (2026-12-19)

Source: the owner's own research, pasted into the Phase 4 questions page. It describes Claude's own artifact
types in the Claude app Library, which Design Chamber wants to match and go past. It is input for the Phase 4
requirements, not a spec of Design Chamber. Facts about Claude's product are the owner's notes: treat anything
the requirements spec relies on as "per owner notes" unless it is checked against Claude's help pages.

Owner decisions that came with the notes (2026-12-19):
- Data: **live sources are in scope** ("the same, plus live sources"), not only dropped files. The owner also said
  "feel free to web search too".
- Live sharing, live collaboration and sharing of documents, charts and designs is **Phase 5.5**, not Phase 4. The
  owner wants to look into recommending a **shared Google Drive** folder as the way to share.
- Order: Phase 3 first, then Phase 4 in slices.
- Whiteboard and charts: the architect may recommend an MIT-licensed library if it saves months.
- Free-moving design canvas: the user's positions win, "Tidy up" brings the agent's layout back.
- The agent reads and edits the whiteboard as a JSON file in its folder.
- Images and video play in place on the whiteboard, with size limits.

## 1. Claude Data (the "Data" artifact type)

**What it is.** A dashboard page. Dashboards, KPI trackers, scorecards, metrics pages, recurring reports and data
stories are all built here. It is a scrolling web page, not a free canvas. You get charts, headline numbers and
tables, all sitting on a data layer underneath.

**What it does.** It pulls numbers from real sources and draws them, and every number can be traced back to where
it came from. It can stay live, so the page re-queries the connected apps each time someone opens it.

### Where the data comes from
- Live queries on any connector (BigQuery, Supabase, Linear, Claude Sheets, etc.). The query runs again every time
  someone opens the page, using that reader's own access.
- Shared connectors: an owner can share their connection so everyone in the org sees the numbers, even people
  without access. Only the exact approved calls run.
- Certified queries: queries an org has signed off on show a Certified mark. If you change the query, it loses
  the mark.
- Attached files: CSV, TSV, JSON or text. Anyone who can open the dashboard can read the whole file.
- Files made by code: for modelling the page can't do itself. The code that made the file is kept with it so
  people can check and rerun it.
- Saved rows: people type data straight into the page (ticks, notes, targets). Each reader can keep private rows,
  and editors can save shared ones.
- Calculated values: shares, totals and changes are worked out in the open, and readers can see the formula.

### Reading it
- Sources panel beside the page. It shows every dataset, how fresh it is, the query behind it, a link to the
  source sheet or table, and any filter rules.
- Click any number and it shows which dataset and column it came from.
- Tooltips when you hover over chart points.
- Works at full width and at about 400px when it sits next to the chat.
- Can show as a normal dashboard or as a "scroll story" (a short visual walkthrough).
- Read aloud is supported.

### Interacting
- Filters: dropdowns, date pickers, search boxes. You can also click a bar or table row to filter by it. Each
  filter has a rule limiting what values a viewer can send.
- Reset filters back to the defaults.
- Refresh a source.
- A setting for how old a cached result can be before it re-runs.

### Reusing and sharing
- Embed one part: any chart card or headline number can be shown live inside another artifact (a doc, deck, board
  or design) using a `#part` link.
- Design system support: it can take on a brand system in light or dark.
- Comments, and drafts/remix versions.
- Can be rebuilt in another product.

### Limits
- People outside the org get no live data. They see the page, attached files and shared saved rows.
- Not a drag-and-drop builder. Layout changes go through Claude; no manual drag or reorder of cards was
  confirmed.
- It has no timer of its own. A query only runs while someone has the page open. A scheduled task can keep a file
  up to date.

## 2. Whiteboards

**What it is.** A shared infinite canvas for laying out ideas as blocks, arrows, sections, stickies and marker
sketches, with live cursors. Think Miro or FigJam, built into Claude.

**What it does.** Used for brainstorms, retros, flowcharts, architecture sketches, timelines, roadmaps,
storyboards, maps and voting sessions. Claude can lay out a board, then you and your team move things around by
hand.

### Canvas
- Infinite pan and zoom (pinch, or Cmd +/-/0), plus Fit the board.
- Pages: several canvases in one board. You can add, rename, nest and link them. Typing `@` in a note mentions a
  page, and clicking it jumps there.
- Up to 3,000 elements per board.

### Things you can add (toolbar)
- Sticky notes.
- Text in five sizes (small to huge), or a custom size from 8 to 400. Supports bold, italic, code, links and
  lists.
- Shapes: rectangle, rounded, ellipse, diamond, pill, hexagon, parallelogram, database, queue, document, cloud,
  person. Each has fill, outline or hollow, plus text alignment.
- Sections: titled containers that group things.
- Arrows: they join shapes and follow them when moved. Optional labels, dashed lines, arrowheads or circles at
  either end, right-angle routing. Also "Connect to..." from an item's menu.
- Tables: paste cells from a spreadsheet and they become a table. Cell colours, plus a heat map on a row or
  column.
- Draw: crayon, markers, brush, eraser.
- Stickers, including a "Me" sticker of your own face for voting.
- Images and video: drop, paste or upload. Images can be cropped and given alt text.
- Embeds: small working apps that run on the board (calculators, polls, live vote counts). They can read the
  board, so a count updates as stickies move.
- Claude's drawings: illustrations in a chosen style. They have layers you can show or hide, and you can pin a
  style so every new drawing matches.
- Link cards to other artifacts made from the board.

### Changing things
- Drag, resize, rearrange freely.
- Group (Cmd G), Lock (Shift Cmd L), Tidy up (right-click).
- Cmd F to find words.
- Copy link to an item, section or group (Alt Cmd L), which opens the board right on it.
- Colour palette: yellow, orange, pink, green, blue, purple, gray for blocks; ink, terracotta, blue, green,
  purple for text and lines.

### Collaboration (Phase 5.5 for Design Chamber)
- Live cursors (can be hidden), Follow a person or Follow me (the nearest thing to presenting).
- `/` opens a quick chat bubble at your cursor.
- Comments (C) pinned to items. `@claude` in a comment sends the ask to your own Claude chat.
- Shared timer that counts down for everyone.
- Share as view, comment or edit.

### Getting it out
- Export as PNG only: the whole open page.
- Send to connected apps like Miro, as an editable board.
- Turn into slides, a doc and more.
- Duplicate to keep a copy.

## 3. Claude Design (the "Design" artifact type)

**What it is.** A design canvas. An open canvas with artboards (frames) laid out on it, like Figma, but every
artboard is live HTML. Used for websites, landing pages, app screens, UI mockups, wireframes, posters, social
posts, ads, invites and print pieces.

**What it does.** Claude designs the artboards. You can then edit them by hand, link them into clickable
prototypes, and export or hand them off.

### Canvas
- Pan/zoom canvas with artboards arranged in rows. Fit artboards zooms to show them all.
- Pages: add, rename, duplicate, reorder, and move artboards between them.
- Notes: big title notes above groups of artboards, and coloured sticky notes.
- Artboards come in fixed sizes (poster, phone 390x844, social post) or as responsive "page" artboards (1280 to
  1440 wide, adapting to phone width). Print artboards support Letter/A4 and multi-page PDF flow.
- Sections, tables, shapes, pencil.
- Link cards that run another artifact live on the canvas (a dashboard or animation, for example).

### Editing by hand
- Double-click to edit text or crop a picture or video.
- Drop or paste images and video. Picture slots are placeholders you fill by dropping a photo in.
- Replace, or Paste to replace, to swap an element.
- Properties panel: font, size, colour, gradient, border, shadow, blur, opacity, rotation, alignment, layout
  (flex/grid), alt text, links. If a design system is installed, its colours and text styles appear here.
- Layers panel.
- Code panel: see and edit the selected element's CSS.
- Tweaks panel: controls Claude has set up (accent colour, toggles, and so on).
- Copy properties / Paste properties (copy the look from one thing to another).
- Group, Lock, Flip, Move to another page, Tidy up, Set as thumbnail.
- Hold Alt to show distances. Layout guides per artboard.
- Find and replace across one page or all.

### Prototyping
- Play (Cmd Return): one artboard at a time, with working buttons and links. Arrow keys step through. Reset
  prototype, full screen.
- Destination: link a text or box to another artboard to build click-through flows.
- Play on canvas runs a prototype in place.
- Working controls, animation and real interactions (added through Claude).

### Export and handoff
- Per artboard: PNG (1x or 2x), PDF, HTML.
- All artboards: one PDF, or PNGs in a zip. Selected artboards: one PDF.
- Entire project: a zip of the source files.
- Export one element as PNG/JPEG up to 4x.
- Copy as PNG, SVG or HTML.
- Send to Canva and other connected apps.
- Turn into another artifact (such as a deck).
- Hand off to Claude Code.

### Collaboration (Phase 5.5 for Design Chamber)
- Live edits and cursors, Follow / Follow me, comments (Alt Cmd M) with @mentions.
- Viewer, Commenter and Editor roles. Duplicate, rename.
- Works by touch on phones and tablets.

**Not there:** video export, PowerPoint, Figma export or import, SVG file export, rulers, version history.

## 4. Design Systems (the "Design System" artifact type)

**What it is.** A browsable brand reference that you build once and then reuse in every design, deck and
dashboard. A living brand book that both people and Claude read from.

**What it does.** It holds colours, fonts, spacing, components, logos and usage rules in one place. Anything
Claude makes afterwards follows it automatically. If one is set as the default, Claude uses it without asking.

### What is inside
- Cover page at the top.
- README / brand book: writing style, visual foundations, iconography, usage rules with real examples. Up to 24
  extra sections.
- Tokens:
  - Colours with themes (light/dark and so on), plus a usage note on each token.
  - Type: font files, font families, text styles grouped by size, line height and weight.
  - Spacing, radius and shadow scales.
- Components: each has a live preview, a guidelines README, and is grouped (for example "Actions"). Built from a
  real component bundle (React supported) with TypeScript types as docs.
- Assets: logos, icons, images, video and PDFs in named groups. Tile sizes are adjustable per group, and can be
  reordered.
- Fonts: real font files, or Google Fonts by name.

### Editing and features
- Edit tokens on the page and save. Saving regenerates the CSS other artifacts use.
- Select a row (a token, text style, component, asset, asset group or doc section) and ask Claude to change
  "this".
- Files panel for deleting files.
- Build from real sources: a codebase, design-tool files, decks or guidelines. With nothing given, Claude makes a
  small starter system and says so.
- Sync from code: `/design-sync` in Claude Code publishes a system from a repo. A synced system is read-only on
  the page, and is updated by changing the code and re-syncing.
- "Finish setting up" cleans up systems moved over from the old Claude Design.
- Comments, live collaboration, download.

### How other artifacts use it
- Design canvases: it is installed into the canvas, so its colours and text styles appear in the Properties
  menus, and real components get mounted rather than copied.
- Dashboards: applied in light or dark.
- Slides and other types read it too.
- Default system: a user or org can set one, and every new design uses it. Or choose no default.

**Limits:** 4,080 files and 256 MB per system, 32 MB per file. On Team/Enterprise the "Design systems" setting
must be on.
