# Design systems

**What it is:** A design system is its own item in the Designs folder: colours, type, spacing, corner radii, shadows, layers, sizes, components, notes on how to use each, and brand files. The user reviews it, marks it Ready, and from then on designs can start from it. Plain files, so the chat agent can read and write them.

Pieces, each with its own page:
- This page: what a system is, how one is made from the New design system sheet, and what the list shows.
- [Brand files](design-system-brand-files.md): fonts, logos and documents, and the rules the service holds them to.
- [Hand edits](design-system-hand-edits.md): changing a value or a note by hand.
- [Re-sync](design-system-resync.md): bringing token values up to date with the code a system was read from.
- [Homes and adoption](design-system-homes.md): internal and repo-backed systems, how the agent's BUILD.json is checked, and why a repo system is read-only here.
- [Proposals](design-system-proposals.md): what the agent proposes before it changes a repo, the checks and preview, the approval it stamps, and what landed.
- [The list and the sheet on screen](../pages/design-systems.md).

## Where a system lives
`<Designs folder>/_systems/<id>/`: `system.json` (the structured part), tokens, the overview and notes, `assets/` and `sources/`, and a hidden `.chamber/` for what Design Chamber itself records (review state, revision, where values came from). The list never shows a system among the designs, counts it as one, or offers it in Work Status.

An **internal** system lives there only. A **repo-backed** system is read from a project's repo (made with the `/design-system` command in chat, or registered from the sheet as it is, see below); its rows say **Repo · shop**. Everything else the sheet makes is internal.

## Making one (the New design system sheet)
Steps from the list to a system with an agent working on it:

1. **New design system** (or **From code…**, **From brand files…**, **Describe…** on the empty list): 1 step.
2. Name it and tick what to start from: 1 to 3 steps.
3. Fill each ticked source: choose a project (the scan starts by itself), drop or choose files, or type a description.
4. **Make design system**: 1 step. Everything that can be wrong is said then, beside the field.

What happens on **Make design system**, in order:

1. `POST /systems` creates the Draft with what was gathered: the code scan's values the service is sure of and the ticked font and logo files, the description and preset, and a note that brand files follow. Nothing was written before this. If it fails, the sheet keeps everything and says why.
2. Each brand file is read in the sheet and sent as base64 pieces (`POST /uploads` with `encoding: "base64"`, at most 60 000 characters a piece, one file at a time), then recorded with `POST /systems/:id/assets`. A folder goes through `POST /systems/:id/assets/from-folder`. A file the service refuses (a renamed file whose contents don't match its type, a clash with the limits) is kept in the result and never stops the rest.
3. `POST /systems/:id/prompt` with `purpose: "make"` returns the request for the agent and the chip that names the system. The request tells the agent the system's folder, what to write (overview, usage notes, component inventory, anything Design Chamber couldn't parse), the sources, and to change nothing in the project.
4. Delivery: **New chat** starts a chat in the project that was scanned (else the current project) with the chip attached; **Current chat** attaches the chip and puts the request in the composer. The system remembers the chat (`PATCH /systems/:id` with `sessionId`); a failure to remember it never undoes a request that was already sent.

If step 3 or 4 fails the system still exists as a Draft with what was gathered, and the result offers **Try again** (steps 3 and 4 only: no second system, no second upload) and **Copy request**.

## The code scan the sheet starts
`POST /system-scans { directory }` starts a bounded, read-only scan; the sheet polls `GET /system-scans/:scanId` about twice a second and stops it with `DELETE` on **Cancel scan**, on choosing another folder and when the sheet closes. Only counts and paths travel to the sheet: the values stay in the service until the system is made from that scan. The project is only read. Secret files and anything a link leads out of the project are never opened.

<!-- Phase 2.6 E1 (service facts). E2 adds the sheet's screens and copy for this in its own section. -->
## Starting from an existing system (Phase 2.6)
Many projects already have a design system: a page at `/design-system`, docs, components, token files. Design Chamber can find it, read what it can parse from it, and point the agent at the rest. It never fetches a web address and never writes the project.

**What every scan now says.** A scan's summary counts the files it actually opened (`read`, which is what "Files read (N)" shows, not only the files that held values) and what it saw but never parses (`missed`: pages, component files and themes written in code). Design Chamber reads CSS and token JSON; the rest is left for the agent.

**Other themes.** A scan also counts selector blocks that look like themes but are neither light nor dark (`[data-theme=ocean]`, `.theme-contrast`, `[data-mode=night]`, on their own or on `:root` or `html`). Their values are not read as tokens. The summary carries the first names it found (`otherThemes`, only when there are some) and the sheet says it under the scan: "Found 2 other themes (ocean, contrast). Design Chamber reads light and dark; tell the agent if they matter." It names up to five and counts the rest. When the scan names its themes, the "never parses" line above it leaves out "themes in code" so the same themes are not counted twice.

**Finding candidates.** A scan of a whole project also lists up to 10 folders that look like an existing system (`candidates`, with "and N more" past that). It works from the scan's own file list and token counts only: no second walk, no extra file opened, so `node_modules`, build output, dot folders, links and secret files are never considered. A folder qualifies when it holds Design Chamber's file contract (`system.json` and `tokens.css`), a design-system page (`app/design-system/page.tsx`, `public/design-system/index.html`, `src/pages/design-system.tsx`), when it is named like one (`design-system`, `style-guide`, `ui-kit`), when it holds `DESIGN.md` or `design-system*.md`, or when it has docs and token files together. A lone token file or a lone brand note does not. Each candidate carries its path, what marks it (contract, page, tokens, docs, components, theme), counts, whether it is strong enough for the sheet's nudge (contract, page or a system-named folder), and the system already made from it ("Already in Design Chamber as Speak UI"). Only a folder with `system.json` is ever marked as the contract.

**Reading one folder.** `POST /system-scans { directory, location }` scans only that folder. The location may be relative to the project or a full path, with either slash. It is refused before anything is touched when it looks like a web address ("Use the folder on this machine, not a web address.") or a network share from a local project; then it must exist, be a folder, not be the Designs folder or inside it, and lie inside the project compared as real paths, so a link inside the project that leads out is refused ("Pick a folder inside shop."). The answer's `location` lists the page, docs and component files found there (at most 20 of each) and, when the folder holds `system.json`, whether the contract is complete or what is missing. A complete one is read whole into the scan's memory, exactly as a snapshot is read, ready for registering.

**Make a new system from it.** `POST /systems` with that scan makes an internal Draft as from code. The folder is checked again first ("That folder is gone. Pick another location." if it went). The system records the folder as its code source, so a later re-sync reads the same place, plus the project and the files found there. The request to the agent names the project (not the folder) in "Don't change anything in…", says to start from the system in that folder, lists the files to read first and says to reconcile to what is there rather than invent a parallel system. When the request is too long the file lists shrink first (20, then 5, then none). A re-sync that moves the code source outside the project turns it into a plain code source.

**Register it as it is.** `POST /systems/register { scanId, name }` takes a done location scan whose folder holds a complete contract. It makes a repo-backed Draft that is read-only here, with its first snapshot from the scan's own read (re-hashed, never read again) and recorded as the user's. There is no ticket, no BUILD.json, no build record and no request to the agent. The living page goes to `index.html` in that folder, or `living-page.html` when `index.html` is taken; with both taken it is refused. P25's repo-home checks run inside the create step (another system in the same folder is named in the refusal), the name must be free, and a failure after the folder was made moves it to the trash so nothing half-registered stays. A registered system is not "being built"; Stop and "pick up the build" are refused because there was no chat build; re-sync, the living-page request and delete work as for any repo-backed system. The folder's own page is not adopted as the living page: when `index.html` is taken the living page path is `living-page.html`, and until the agent writes one the system shows the missing-page ask like any repo home without a page.

**The builder flow.** In a `/design-system` chat the agent may record the system it started from in BUILD.json as `"existing": { "folder": "design-system" }` (`"."` for the project root). On adoption it must be a folder inside the chat's project; otherwise it is ignored and the system page says "The existing system must be a folder inside the project this chat is in, so Design Chamber ignored it." The build is adopted either way. The adoption scan fills in the files found there and lists the candidates in `.chamber/scan.json` for round two.

<!-- Phase 2.6 E2 (the sheet's screens and copy for the existing start). -->
## The sheet's Existing design system start (Phase 2.6)
The New design system sheet has four starts: Project code, Brand files, A description and **Existing design system**. Project code and Existing design system exclude each other (ticking one unticks the other; the chosen project stays). Ticking Existing design system also unticks an empty A description with no preset, so a start stays within the step budget. At laptop width the sheet is three columns (what to start from / where the system lives / what Design Chamber read and what should happen with it); at the rail's width it is one column in that order. The approved canvas is `Designs/phase-2-6-library-ui`, screen `system-sheet-existing`.

**Finding it.** With Existing design system ticked, the sheet reads the chosen project (the same scan Project code uses) and says "Looking for a design system in <project>…" with Cancel. When it settles, **Looks like a design system** lists up to ten places, ranked, each with its path, what marks it ("system.json, page, tokens, 3 docs"), its counts ("24 colours · 29 tokens") or "Nothing to parse", and "and N more. Type a folder below to use another." past ten. A folder holding Design Chamber's file contract carries a **Complete** badge; a place already registered says "Already in Design Chamber as <name>" with an **Open** button that opens that system's page. With nothing found: "No existing design system found in this project. Point at a folder yourself, or start from the code." A failed project scan keeps its sentence and offers Try again.

**Reading one folder.** Picking a candidate fills **Where does it live?** and reads it in one action; the field also takes a typed path (Enter or **Read this folder**). The helper says "A folder inside <project>. Design Chamber only reads it." A refusal (a web address, a path outside the project, a folder that isn't there) shows the service's sentence under the field and keeps what was typed. While the folder is read, the third column says what it found, scoped to the folder: the found sentence, what Design Chamber never parses ("… It saw 1 page and 14 component files."), what is left for the agent (its page paths, doc and component counts), skipped files by name, **Files read (N)** with the real read count (the files with values listed first, then "and K more with no values"), and any font or logo found, ticked to copy in with the licence note. A folder with no token files says so and offers Make anyway: the agent can still read its page and docs.

**What should happen with it.** A complete contract offers two choices: **Register it as it is**, preselected and marked **Recommended** ("… Nothing is written to <project> and the agent isn't asked."), and **Make a new system from it** beside it. The footer's primary follows the choice: **Register design system** or **Make design system**. While Register is chosen, **Agent works in** is disabled with its reason: "Only needed when the agent writes the system. Registering it sends no request." An incomplete contract shows no choice, only the line naming what is missing ("This folder has a system.json but tokens.css is missing or holds no token values, so it can't be registered as it is. Make a new system from it instead."; the service names one gap for an absent tokens.css and for one with no custom property, so the line says both; if system.json goes missing between the walk and the read it says "While the folder was read, system.json went missing" and offers to read again); the project root gets its own line (a registered system needs a folder). The footer keeps the promise "Your repository stays exactly as it is." whenever Existing design system is ticked.

**The nudge.** With Project code ticked and a strong candidate found (a contract, a page or a system-named folder), a banner over the scan says "This project already has a design system in <path>/. Start from it instead?" with **Start from it** (ticks Existing design system, fills the location, reads it; the name and everything else typed stays) and **Dismiss**. Once per sheet session; it never blocks Make.

**Registering.** One call (`POST /systems/register`), no agent request, no chat. Success: the toast "Registered <name> from <project>. Review it, then mark it ready.", the sheet closes and the system's page opens on its read-only repo panel as a Draft. A refusal (name taken, overlap, no place for the living page, the folder gone or changed) shows its sentence above the buttons and keeps everything; nothing half-made stays. Making from a location goes through the same Make path as Project code, with the location's scan and its ticked assets; the agent's chat is the project the folder sits in.

**Steps** (budget ≤ 6): New design system (1) → tick Existing design system (2) → pick a candidate (3) → Register design system (4); an optional name edit is 5. The project is preselected and its name suggested, so nothing needs typing on the happy path.

## What the list shows
Each summary also carries when the system was made and up to six of its light colour values (brand colours first, each a valid colour, never a `var()` reference) for the library's tiles; they are system content, painted only after the guest checks them again. Each row: the plate (the system's own colours, Aa and a thin strip), name, **Draft** or **Ready**, where it lives, at most two badges by priority (**Being built**, **Changes to review**, **Default**, **Pinned for shop**, the living page's state), anything beyond two folded into "+N", a shared-repo line, what it was made from, who uses it and when it changed. **Used by 4 designs** is a link: it closes the list and shows the library filtered to that system (scope All designs, tab All, no search), one step from a system to its designs; a system nobody uses says "Not used yet" as plain words. The same row is the Design systems list on both surfaces; the page's library draws a system as a tile in All and Systems (the rail's library lists designs only, with a pinned entry to this list) ([Library: design systems in the library](../pages/library.md#design-systems-in-the-library)). Draft means no design can start from it yet; Ready means it can. The priority and folding rules are pure and tested (`src/ui/model/systems-model.ts`, `test/ui/systems-list-model.test.ts`).

### Code changed since the last sync (Phase 4)
A Ready system made from code asks `GET /systems/:id/code-changed` whether the code moved on. The answer is `{ changed, project, files }`: `files` is how many of the source files the system's values came from now differ, and `project` is the project folder's name (never a full path), or null when the system wasn't made from code. The check only reads: it opens the files the system recorded values from (its provenance), inside the recorded code folder, never through a link and never inside the Designs folder, at most 200 files of at most 1 MB each within 10 seconds, the same bounds as a scan. A value change or a name gone from its file counts; a comment, spacing or a new token does not, the same rule the Re-sync sheet uses, so the sheet always has something to show. A file that is missing, too large or now behind a link counts as changed. A repo-backed system, a system with no code source or no recorded values, and a code folder that is gone, unreadable or now a link elsewhere all answer "not changed". It never re-syncs: the user opens Re-sync. An unknown system answers 404 and a Draft 422, as Review updates does.

**Make default** writes the default into settings (`PUT /settings` with `systemDefault`); only a Ready system can be the default, and **Remove as default** goes back to asking each time. **Delete…** moves the system to the Designs folder's trash, clears the default and pins that named it, and says so. Designs that already use it keep their copy.

## Rules the screens hold
- Nothing is written before the footer button (**Make design system** or **Register design system**); input is kept on every failure.
- Register it as it is writes nothing to the project and asks the agent nothing; the agent field is disabled with its reason while it is chosen.
- One filled button per view. A description or a preset is enough to make one from a description; a code source needs a finished scan; a brand source needs a file or a folder; an existing source needs a read location.
- Names: 1 to 60 characters, no line breaks or tabs, unique ignoring case.
- Files by picking or dropping work inside the sandboxed frame (spike SP-1); **Add from a folder…** is the way for a folder.
- Text from a system, a scan or a file name is always shown as text, never as markup.

## Board layout hints
The agent that writes a system says how the specimen board lays out each entry; Design Chamber still draws the board and picks from a closed set. In `system.json`, a component, note, pattern or brand entry can carry `"layout"`, and a top-level `"layout"` object gives section defaults, for example `{ "components": "compact", "colours": "table" }`. An entry's own value wins, then its section's, then `card`.

| Layout | Looks like | For |
|---|---|---|
| `card` (default) | today's cards: components in columns at least 600 px wide, a too-wide preview takes the full width | most entries |
| `compact` | narrower columns (about 280 px) and smaller token swatches | buttons, badges, pills, avatars |
| `full` | one entry per row across the whole board | tables, navigation, toolbars, page headers |
| `table` | aligned rows with a header; stacks below 760 px of section width | long lists read row by row |

Components, notes, patterns and brand entries take all four. The notes' section default is written `"notes"` (Design Chamber also reads `"overview"`, which wins when both are set). Colours, spacing, radius, shadows and sizes take a section default of card, compact or table. Typography, layers and assets take none. An unknown value, or one a section doesn't take, is ignored (that entry uses the default) and the check warns, saying for each one what its place takes; it never makes an entry unreadable.

Rules the board holds:
- **Order is the agent's.** Neighbouring entries with the same layout form one group; nothing is reordered.
- **Light and dark grounds stack** in every layout, so a preview always has the card's full width.
- **Tables fit their content.** A token table's Token column is as wide as its longest name and value (up to 420 px), so the note sits beside it. A text table (notes, patterns, brand) drops its Note column when no entry in it has a note. Guidance, overview and note text stop at about 90 characters a line, whatever the layout's width, on the board and the living page.
- **Presentation only.** A layout change doesn't reset a section's "Looks good" review. It is still a change to `system.json`, so it is a new revision: linked designs see that a newer system exists, and a repo's living page reads out of date until it is regenerated.
- **Markdown in every layout.** Overview, note, pattern and brand bodies render as markdown (headings, lists, quotes, code, tables) the same way in card, compact, full and table layouts, on the board and in the living page's narrower vocabulary; a note's own leading title is dropped in table rows as on its card.
- **The living page follows the hints too**, with the same groups and table rows (its examples are pictures that scale down, so it needs no measuring).
- The panel has no layout control: the brief makes this the agent's job.

The visual system check draws the board with these hints and says when a hint is too small for an entry ("set to compact but needed the full width. Set its layout to full.") ([Design checks: drawing the board](design-checks.md#drawing-the-board)).

Code: `src/shared/system-json.ts` (`readItemLayout`, `readSectionLayouts`, `effectiveLayout`), `src/service/systems/specimen-html.ts` (runs and table markup), `src/service/systems/board-html.ts` (board CSS and script), `src/service/systems/living-html.ts` (living page CSS). Tests: `test/shared/system-json.test.ts`, `test/service/systems/specimen-html.test.ts`, `board-html.test.ts`, and the Chrome layout test `board-layout-e2e.test.ts`.

## Depth, live examples and colour pairs
A system can say how complete it means to be and show more of itself on the board (spec: `documentation/specs/system-builder-depth.md` §4.3, §4.4). Everything here is optional in `system.json`; a system written before it reads exactly as it did, and no review resets.

- **`depth`**: `tokens`, `core` or `full`. It drives the completeness check ([Design checks](design-checks.md)). Anything else is one problem on `depth` and the check is off.
- **`outOfScope`**: checklist topic ids the user agreed the system won't cover (the agent asks first, and an interview answer such as "No motion" counts), for example `["motion", "marketing"]`. Those topics stop counting as gaps. Only ids from the checklist are read (up to 40); unknown ones are named in one problem. Neither `depth` nor `outOfScope` changes a section's review.
- **Component sizes.** `components[].sizes` lists up to 10 size names, like `variants` and `states`. The board shows them on the card ("Sizes: sm, md, lg").
- **More pattern and brand kinds.** Patterns also take `navigation`, `overlay`, `forms`, `data-display`, `feedback`, `states`, `page`, `responsive`, `motion` and `accessibility`. Brand entries also take `colour`, `social` and `email`.
- **Live examples on patterns and brand entries.** `"example": "patterns/<id>.html"` (or `brand/<id>.html`) draws a live example exactly like a component's: bundled on its own, inert in a template, attached to a shadow root inside the board's sandboxed frame, light and dark grounds stacked. It sits under the entry's note and above its guidance, in cards and table rows, and a too-wide example takes the whole row. A missing or too large example says "This example couldn't be shown." A pattern and a component may share an id. A changed example resets that section's review, as a changed component example does. Copies of the system for a design carry the examples as agent reference, and a repo snapshot reads them with the example cap.
- **Colour pairs.** `pairs` lists what colour sits on what: `{ "fg": "--fg", "bg": "--bg", "use": "text" }`, where `use` is `text` (needs 4.5:1), `large` or `ui` (3:1), with an optional note. Both must be colour tokens the system sets. Every `--x-fg` or `--on-x` colour whose `--x` exists becomes a pair on its own, labelled "Found from the token names". Up to 60 pairs in all. The board shows a **Pairs** block at the end of Colours: "Aa Text" in the pair's colours on the light ground, and on the dark ground with the dark values when the system has any, each with its ratio (rounded down, so 4.499 never reads 4.50) or "Measured by the check" when the value isn't a plain hex or rgb colour. Pairs follow the Colours layout (card, compact or table). Declared pairs count toward the Colours review; found ones don't (they come from tokens already counted).
- **Recorded in BUILD.json too.** The agent writes the depth answer as `depth` and the platforms answer as `platforms` (a list of the choice ids) in BUILD.json, and copies `depth` into `system.json`, since the check reads only system.json. A wrong value in BUILD.json is one problem on that field; the build is still adopted.
- **The living page** shows the same: pattern and brand examples as pictures, the Pairs block, all inside its allowlist. Pictures are cached by their content, so a pattern and a component with the same example share one.

Code: `src/shared/system-json.ts` (the reader and fingerprints), `src/shared/system-checklist.ts` (the topic ids), `src/shared/pair-contrast.ts` (pair ratios, shared with the panel), `src/service/systems/specimen-html.ts`, `board-html.ts`, `board-assemble.ts`, `living-html.ts`, `living-examples.ts`. Tests: `test/shared/system-json.test.ts` (the "builder depth contract" block, with the 0.7.0 detail of an old system in `test/shared/fixtures/`), `test/service/systems/builder-depth-board.test.ts`.

## Motion
Durations and easings have their own section, **Motion**, under Foundations after Shadows (spec: `documentation/specs/system-builder-depth.md` §4.6, T10a).

- **Which tokens.** A token named `--duration-*`, `--ease-*` or `--motion-*` whose value is a time, an easing or a formula, or any token with `"section": "motion"` in `system.json`. A motion name holding something else (`--motion-distance: 8px`) is sorted as before.
- **Older systems.** The Phase 1 rules told agents to leave these tokens in `other`, so a recorded `"section": "other"` on such a token now reads as Motion; nothing in the files changes, and its note stays with it. The tokens leave the Sizes section, so a system that had them shows Sizes as not reviewed once, and a Ready one shows "Changes to review" for Sizes. That is accepted (spec open question 8): one re-review instead of a second fingerprint rule.
- **Values.** A time in `ms` or `s` from 0 to 10 000 ms, or an easing: `linear`, `ease`, `ease-in`, `ease-out`, `ease-in-out`, `cubic-bezier(x1, y1, x2, y2)` with both x from 0 to 1, or `steps(n)` / `steps(n, start|end)` with n from 1 to 100. `cubic-bezier()` and `steps()` are accepted in this section only. Anything else is shown as unreadable with that shape, and a hand edit is refused with it. A project scan keeps these values too.
- **Layouts.** Motion takes card, compact or table, like the other token sections.
- **Reviews and Ready.** A system marked Ready before Motion existed has no Motion entry in its Ready record, so the new section alone never shows "Changes to review". Motion starts not reviewed like any section, so marking a draft Ready now lists the Motion section as unreviewed, even when it is empty.
- **Checks.** The `motion` checklist topic is met by one time and one easing in the section, or (as before) by a `--duration-*` and an `--ease-*` token. `system-motion-no-reduced` warns when an example moves without a reduced-motion rule ([Design checks](design-checks.md)).
- **On the board.** A duration is a bar measured against the system's longest duration (dark values included). An easing is its curve, with an overshoot drawn past the box; `steps()` is a staircase. Under each, a track whose chip moves with that token while hovered or focused; with reduced motion on, it stays still. A plain alias (`var(--duration-base)`: no fallback, nothing else) is drawn from what it leads to, through up to four tokens; on the dark ground each step takes the dark value, else the light one. Any other formula, a longer chain, a loop or a target that isn't a time or an easing says "A formula, so there's no preview.", and a value that isn't a time or an easing shows the hatched "Can't read this value" box. Motion tokens with a dark value show both grounds.
- **On the living page.** The same bars and curves (the curves as embedded pictures), with no demo, since there is nothing to hover.
- **In the panel.** Motion rows say Duration or Easing, with one Value field (Light and Dark when the token has a dark value), edited in place like other tokens; a formula stays locked ([the system page](../pages/design-systems.md)).

Code: `src/shared/token-edit.ts` (`classifyToken`, `validateTokenValue`, `resolveTokenSection`, `motionValueKind`), `src/shared/system-json.ts` (`TOKEN_SECTIONS`, `LAYOUTS_OF_SECTION`), `src/shared/system-checklist.ts`. Tests: `test/shared/system-motion.test.ts`.

## Icons
A system can hold its own icon set (spec: `documentation/specs/system-builder-depth.md` §4.6, T11).

- **Files.** SVG files in `assets/icons/`, listed in `system.json` `icons` as `{ "file", "name", "note" }`. Without a `name` the file's name is used. Up to 150 icons; more are one problem with the true count. A listed file that isn't an SVG in that folder, is missing or is listed twice is a problem on that entry only. A system holds at most 1,000 files across `assets/` and `sources/`, icons included.
- **Always a picture.** Design Chamber checks that an icon file is an SVG but doesn't look inside it, so an icon is only ever drawn as `<img>`, where script in an SVG never runs. Its markup is never put into the board or the living page.
- **Drawing.** An **Icons** grid at the top of Assets shows each icon at each `--icon-*` size token (the first four; stroke width and colour tokens aren't sizes), on a light and a dark ground. With no size tokens, at 24px. An icon whose only paint is `currentColor` follows the ground's text colour: near-black on the light ground, near-white on the dark one, in both board schemes and on the living page. An icon with any colour of its own (including one that mixes a colour with `currentColor`) is shown as it is, and so is one that sets no paint at all, which draws black. The tint is a filter on the `<img>`; the file is never changed or inlined. A file over 32 KB, or one that isn't really an SVG, says "This icon file can't be drawn."; the living page also records it as left out.
- **Review.** Icons count toward the **Brand & marketing** review, with the logos. A system without icons keeps every fingerprint it had.
- **Copies and repo systems.** A design's copy carries the listed icons in `system/icons/`, and a ZIP export includes the ones its pages use. A repo-backed system's snapshot reads `assets/icons/*.svg`.
- **Checks.** A `full` system with no icons misses the `icons` topic, and `system-icons-mixed` notes a set that doesn't match ([Design checks](design-checks.md)).
- **In the panel.** Assets lists the icons (picture, name, file, note) above fonts and source files. There is no route for a single icon file, so the panel takes each picture from the specimen board's own data and only ever draws it as `<img>`; an icon the board doesn't draw says so.

Code: `src/shared/system-json.ts` (`readIcons`), `src/service/systems/specimen-html.ts` (the grid), `board-assemble.ts`, `living-page.ts`, `link.ts`, `src/service/check/system-static.ts`. Tests: `test/service/systems/icons.test.ts`.

## Starting a design from a system
A system page offers **New design** (Ready systems only): the page's one filled button, or an entry in the More menu in the rail. It opens the New design dialog with the system already picked. A Draft keeps the entry in More, off, with the reason "Mark it ready first.". Marking a system ready shows a notice that says so (with a review shortcut when sections were skipped); it does not repeat the New design button, which is already on the page. If the system is gone by the time Create is pressed, the dialog falls back to its usual pick and keeps the brief.

## Using a system from a design
A design shows its system as a chip in the viewer, with an update banner, a review sheet, Change… and Undo ([Viewer: a design's system](../pages/viewer.md)). Rows and cards in the designs list carry a **System updated** badge when the system has a newer revision than the design's copy, and a **chip** naming the system: one click opens it (Draft is marked, a deleted system reads "(deleted)" and says so when pressed). Defaults and project pins live in Settings, and the New design dialog preselects from them ([Settings: Design systems](../pages/settings.md)).

### Review updates (many designs at once)
When a system moves on, **Review updates** brings the designs still on an older revision up to date in one go (spec: `documentation/specs/phase-4-library-and-canvas-technical.md` §L A5, §M, §N).

- **The list.** Every design whose copy names this system at an older revision, up to 60 rows, then "N more". Each row counts what an update brings, as a single design's preview does: **changes** (tokens added, changed or removed between the design's copy and the system now) and **kept** (the design's own overrides of the system's tokens, which stay). A row whose tokens can't be read (a link, a file too large) shows neither. A Draft system has no list ("Acme is a draft, so it can't be used for designs yet."). Making the list remembers how each design looked (its copy, its own `tokens.css` and its `design.json`, comments aside) for 30 minutes.
- **Update.** Up to 200 designs per request, one at a time, each through the same path as a single design's update: a version first on the design's own history ("Before updating the design system"), the new copy staged and swapped in, the design's own `tokens.css` and overrides kept. A design that fails part way keeps its old copy whole; the others carry on.
- **Skipped designs say why**: "Pricing changed while you were reviewing.", "Pricing is already up to date.", "pricing wasn't in the list you reviewed.", "Pricing is no longer in your Designs folder.", or the single update's own sentence (the system is being changed, the copy is too large, the design's files are busy). If the system itself changed after the list was made, nothing is updated: "Acme changed since you opened this list. Nothing was changed." Without a list (it expired, or Design Chamber restarted): "This list is out of date. Open Review updates again."
- **Undo** undoes the whole batch once: each design goes back to the version taken before its update (a restore, which keeps a restore point). A design changed since the update is left as it is and named: "Pricing changed after the update, so it was left as it is." Undo lasts 30 minutes or until Design Chamber restarts; after that, "This update can't be undone any more."
- **Designs folder changed.** Switching the Designs folder ends every list and batch: designs not reached yet are skipped with "Your Designs folder changed.", and Undo answers "Your Designs folder changed. Nothing was changed." A design with the same name in the new folder is never touched.
- **The sheet** (⋯ menu of the system page, full screen and rail, **Review updates (5 designs)**; the entry is left out when no design is out of date, and off with its reason while you view an old version or have unsaved values). It lists the designs with a tick each, all ticked at first, and says in plain words what each brings ("12 tokens change, 2 overrides kept. On revision 7. The system is at 9."). **Untick all** and **Tick all** are above the list; the footer says how many are ticked and the button reads **Update 3 designs**, or is off with "Tick at least one design.". Designs go to the service five at a time against the revision you reviewed, so the bar shows real progress ("5 of 12 done") and a failure part way names how far it got ("Updated 5 of 12 designs. …"): the finished ones stay done, the rest are listed as **Not updated**, and a failure before anything was written keeps the ticks and says "Nothing was changed." with **Check the designs again**. When it ends the sheet lists **Skipped** designs with the service's reason, then **Updated**, with **Undo** (every request of the run, one after the other; a design refused names its sentence) and **Done**. Closing the sheet while it runs stops after the group being updated and leaves a page notice with **Undo** (also after **Done**, for five minutes). Nothing to update says "Every design is up to date with this system."; a failed read says "Couldn’t check the designs. …" with **Try again**; a Designs folder change says its sentence with only **Close**. Titles and reasons are shown as text, never as markup. Code: `src/ui/systems/review-updates-sheet.ts`, `src/ui/model/review-updates-model.ts` (tests `test/ui/review-updates-model.test.ts`), `src/ui/styles/review-updates.css`; visual scenario `review-updates.mjs`.
- Code: `src/service/systems/review-updates.ts` (`createReviewUpdatesService`: plan, apply, undo), `src/service/routes/systems.ts` (`GET` and `POST /systems/:id/review-updates`, `POST /systems/:id/review-updates/undo`), the sentences in `src/shared/review-updates-text.ts`, the guest fake `src/guest/fakes/systems-review.ts`. Tests: `test/service/systems/review-updates.test.ts`, `test/guest/fake-systems-review.test.ts`.

### Use the project (the default for every project)
A new design for a project picks its system in this order: the New dialog's pick, then the project's row in Settings, then **Use the project**, then your default.

- **Use the project** is what a project gets with nothing set. If the project has its own Ready system, the design links it (copy-on-link, as for any system). A project's own system is one kept in its repo (built there with `/design-system` or registered as it is) or made from its code, including a repo inside the project and a project opened in a package of the repo; with two, the closest wins, then a repo one, then the newest.
- **No own system, but design files.** When the project scan finds a design doc, a token or theme file, or a design section in AGENTS.md or CLAUDE.md, no system is linked and the design **follows the project** (`systemDecision: "project"` in its state). The agent is told to read those files, the project's component and screen folders and its stories, and to build the design the way the project already looks. The chip reads **Follows the project**. A thin project (only a Tailwind config, say) still counts: it wins over a global default system, which stays one click away on the chip (owner decision, 2026-11-27).
- **A project folder that can't be read** (or a scan that times out) follows the project too; the agent is told to look itself.
- **Nothing found.** Your default decides, as before (a system, none, or ask).
- **Use my default** in Settings skips the project rung; **No design system** links nothing, and the agent still follows the project's own files (owner decision). A system picked for the project wins over the project's own one, and Settings says so.
- A design made before this keeps its decision; nothing is re-linked. If a link of the project's own system is refused at creation (it changed a moment ago), the design follows the project instead.
- Agents in a project with its own Ready system and no pin also get the line "Designs for this project use the design system "<name>" in Design Chamber." ([Agent instructions](agent-instructions.md)).
- Code: `src/shared/systems.ts` (`effectiveSystemChoice`, `projectSystemOf`, `choiceSystemsOf`), `src/service/routes/chat.ts` (`POST /chip`), `src/service/agent-system.ts`. Spec: `documentation/specs/use-the-project-and-native-agent.md` §1. Code: `src/ui/components/system-chip.ts`, `src/ui/model/design-system-model.ts`.

## System screens
A system can hold full page templates, patterns shown as a whole page, states and marketing pieces as **screens** (spec: `documentation/specs/system-builder-depth.md` §4.6, T12a; owner decisions 2 and 5).

- **Files.** Each screen is `screens/<id>.html` inside the system folder: a full HTML document that links `../tokens.css` and loads its fonts with its own `@font-face` rules pointing at `../assets/fonts/…`. `system.json` lists them in `screens`: `{ "id", "title", "kind", "viewports"? }`. The kind is `page`, `pattern`, `state` or `marketing`.
- **Sizes.** Top-level `viewports` in `system.json` (the design.json shape: id, label, width, height) are the sizes every screen shows at; without them, Laptop 1280×800 and Phone 390×844. A screen with its own `viewports` uses only those, which is how a social card (1200×630) or an email (600 wide) gets its fixed size.
- **Limits.** Up to 24 screens; each further entry is a problem. A screen file is at most 60 000 characters: a longer one stays listed with "screens/<id>.html is longer than 60 000 characters." and is not shown. A listed screen without its file says "screens/<id>.html is missing.". A bad entry (an id that isn't lower-case letters, digits and dashes, a missing title, an unknown kind, a `file` other than its own path) is dropped with a problem naming it.
- **Showing one.** The page loads a screen through its own route, one screen at a time (the frame sets the width, as for a design screen), in the same sandboxed frame as a design's artboards. Only a listed screen is served; a file in `screens/` that `screens` doesn't list is not. Its references are bundled from the system's own files: a reference out of the system folder, or a link that points out of it, is never followed. The render is cached and dropped whenever the system's files change. The colour scheme keys the render, so the page loads it again on a scheme change; the screen's document itself is not rewritten.
- **Reviews.** Screens have no review section of their own. Page, pattern and state screens count toward **Patterns**, marketing screens toward **Brand & marketing**: a change to a screen's file, title, kind or sizes shows that section as not reviewed again. A system without screens keeps every fingerprint it had.
- **A picture of the real app** (T18). A screen may name a screenshot of the real app as `source`: exactly `sources/screens/<name>.png`, `.jpg` or `.jpeg`, a plain file name in that folder. Anything else (`..`, a backslash, a drive letter, an absolute path, a deeper folder, another type) is a problem on the screen ("Its source must be a PNG or JPEG in sources/screens/, such as sources/screens/home.png."), as is a file that is missing, a link, or over 10 MB; the screen still shows. Like everything in `sources/`, the picture is reference for the agent: never copied into a design, exported or put on the living page. The check sets it beside the drawn screen ([design checks](design-checks.md)).
- **Copies and repo systems.** A design's copy of the system carries the screens as agent reference (never exported). A repo-backed system's snapshot reads `screens/<id>.html` with the 60 000 character cap.
- **On the living page.** Each screen is a picture per viewport, under **Patterns & voice** or **Brand & marketing** by its kind, with its title and a label such as "Phone · 390 × 844". A picture is exactly the viewport, as its artboard shows it (a longer page shows its first screenful), at 1×, in the light scheme, with scripts off and nothing loaded from outside. Only the picture is on the page, never the screen's markup. A screen that can't be drawn (a missing or too long file, a failed render) says "This example couldn't be shown."; without Chrome or Edge, or when a picture is over the size bound, the reason follows. Each one is listed with what the page left out. Pictures are drawn after the examples within the same time budget, so a very large system may need a second generation to fill in the rest. A picture that fails, an example's or a screen's, is tried once more with twice the wait (5 s, then 10 s), since a slow machine or a browser just started can miss the first; the service log says why each try failed.
- **Screens view.** The system page gets a Board / Screens switch: a small pannable, zoomable wall of every screen at each of its sizes, in the same sandboxed frame as a design screen, following the OpenChamber theme. The rail lists the screens and shows one at a time, since an extension can't open its full-screen page from the rail. Screens don't preview pending value edits; the board does ([the system page](../pages/design-systems.md)). The board points at them: a **Screens** row after the entries of Patterns & voice and of Brand & marketing has a card per screen (`screen:<id>` entry), and a click on one opens that screen in the Screens view. The living page keeps its pictures and has no link.

Code: `src/shared/system-json.ts` (`readScreens`, `readSystemViewports`, `screenAreaOf`, the fingerprints), `src/service/systems/board.ts` (`renderScreen`), `living-examples.ts` and `living-html.ts` (the living page's pictures), `src/service/routes/system-screens.ts`, `src/guest/service-client.ts` (`systemScreen`). Tests: `test/shared/system-screens.test.ts`, `test/service/systems/system-screens-routes.test.ts`, `living-screens.test.ts`.

## Token export
A system's tokens can be saved as files to use outside Design Chamber (spec: `documentation/specs/system-builder-depth.md` §13 T19, decisions 3 and 9). On the system page or in the rail it is **⋯ → Export tokens…** ([export tokens](../pages/design-systems.md#export-tokens)).

- **One ZIP.** `<system id>-tokens.zip` goes where design exports go: your Downloads folder (or the folder set in Settings), else `<Designs folder>/.exports/`. A second export gets ` (2)`; nothing is overwritten. "Show in folder" opens it. Nothing is written in your project.
- **`tokens.json`** follows the W3C design tokens format (2025.10). Tokens are grouped by section, colours also by colour group, and dark values sit under `dark`. A token's note is its `$description`.
- **What gets a type.** Colours (hex, `rgb()`, `hsl()`, `hwb()`, `lab()`, `lch()`, `oklab()`, `oklch()`, `color()`, `black`, `white`, `transparent`), lengths in `px` or `rem`, font families, font weights, durations, easing curves and shadows that name a colour. Everything else (formulas, other units, other colour names, `steps()`, layers, plain numbers) is kept as its CSS text with no `$type`. A formula is never worked out.
- **Names.** A token is its custom property without `--`. Two names in one group that differ only by capitals get `-2`, `-3` on the later one.
- **`tokens.css`** is written again from the values (it isn't a copy of your file): a `:root` block, then the dark values in a `prefers-color-scheme: dark` block.
- **`tailwind-theme.css`** is a Tailwind v4 `@theme` block with the light values, under the names the system uses (Tailwind only makes utility classes for names such as `--color-*` or `--spacing-*`). It is offered only when the project uses Tailwind: a `tailwind.config.js`, `.cjs`, `.mjs` or `.ts` at the root of the code folder (checked for, never opened), one the last scan listed, a CSS file the last scan read that has `@import "tailwindcss"` (or a part of it, which is how Tailwind v4 projects are found), or the agent's `BUILD.json` drift report naming it. The CSS import is noted when the code is scanned, so a system scanned before this needs a new scan. `package.json` isn't read.
- **Only checked values.** Every name and value is checked again before it is written, so nothing in a system can break out of its line. A value that can't be read (or holds `url()`) is in no file.
- **`README.txt`** is in the ZIP when a name was changed or a value left out, and lists them.
- **Repo-backed systems** export what Design Chamber's snapshot holds.
- **Refusals.** A system with no readable tokens, or whose `system.json` can't be read, says so and writes nothing.

Code: `src/shared/token-export.ts`, `src/service/export.ts` (`systemTokens`), `src/service/routes/export.ts` (`GET` and `POST /systems/:id/export`), `src/guest/service-client.ts`. Tests: `test/shared/token-export.test.ts`, `test/service/systems/system-export-routes.test.ts`.

## Board comments
A comment sits on one entry of the board (a token, type style, font, logo, icon, component, note, pattern, brand entry or colour pair), not on a spot in the page, so it stays put when the agent redraws the board (spec: `documentation/specs/system-builder-depth.md` T20 and T21). What you see and press is in [Comments on the board](../pages/design-systems.md#comments-on-the-board).

- **Where they are kept.** `_systems/<id>/.chamber/comments.json` in the Designs folder, written only by Design Chamber. A system that lives in a project repo keeps its comments here too: they never go into the repo. They are not part of the system's files, so they are in no version, copy, export or living page, and they never raise the revision. The agent is told never to touch `.chamber/`.
- **Rules.** Up to 200 comments per system and 1 MiB for the file. The text is 1 to 2000 characters. A new comment must be on an entry the board has now. A comment can be reopened or resolved; only sending it marks it sent. If that entry later goes away, the comment stays and is flagged as being on an entry that's gone.
- **Send comments.** Every open comment goes to the system's chat as one message, oldest first, numbered, each under its entry. The user's words are quoted, and the agent is told to treat them as data. A repo-backed system's message adds the reviewed-diff rule. If they don't all fit, the newest wait for the next message and stay open. Comments are marked sent only when the agent will get the message: sent to the chat, or a new chat started with it. In a busy chat the text is only added to the message box, so the comments stay open and the board offers **Mark sent** for when the user has sent it there. For a chat that isn't open, the comment ids travel with the outbox entry (`PUT /outbox` with `system` and `commentIds`) and the rail or the Work Status frame that delivers the message marks them through `POST /systems/:id/comments/mark-sent`. A comment that never reached the agent can still be reopened. A retry never marks a comment twice and never changes the time it was first sent.
- **A damaged file.** A file that can't be read whole (not JSON, too large, a link, a bad comment) shows as damaged, with the comments that could be read. Nothing replaces it until you change a comment. Then it is renamed to `comments.damaged-<time>-<code>.json` beside the new file, never deleted, and the comments that could be read are carried over.
- **Two windows at once.** Changes queue per system, and each is written to a temp file that is then renamed into place, so none are lost. Every change that is saved tells every open window (a `comments` change on the system), so the rail and the page stay in step. The board and screens aren't drawn again for it, since nothing on them changed, and neither the systems list nor a design's system panel reads again.

Code: `src/service/systems/comments.ts` (the file), `src/service/routes/system-comments.ts` (`GET` and `POST /systems/:id/comments`, `PATCH` and `DELETE /systems/:id/comments/:commentId`, `POST /systems/:id/comments/mark-sent`), the `comments` purpose in `src/service/routes/system-chat.ts`, `buildSystemCommentsPrompt` in `src/shared/agent/system-prompts.ts`, `systemComments` in `src/guest/service-client.ts`. Tests: `test/service/systems/system-comments-routes.test.ts`, `test/service/systems/system-comments.test.ts`, `test/agent/system-prompts.test.ts`.

## Asking in chat (the SystemAsk block)
A `/design-system` chat asks its questions in place, as one chat block with three views (spec §8.12). It sits in the chat's reply and answers the chat with one message.

- **Round one, "Before I read the code" (Round 1 of 2).** Where the system lives, whether to fix the code or only describe it, which parts to cover (checkboxes), how complete it should be (**Product core**, recommended; Full system; Tokens only), and dark mode. The recommended answer is bold and already picked. **Go with these** sends the picks. With no project folder open in the chat, home and mode are hidden and a line says the system will live in Design Chamber and the code stays untouched.
- **Round two, "A few calls from the code" (Round 2 of 2).** Only the calls the agent found, each with its fixed options and "From the agent:" lines for why and what it proposes. Besides status colours, greys, who can open the living page, typography and dark values, the agent can raise platforms (laptop and phone, phone first, laptop only), navigation, overlays (sheets on phone, modals on laptop), motion, spacing and radius scales (fix mode only) and brand colour (a marketing palette apart from the product accent). Each says in the interview file what finding raises it. Picking **Custom** points to the note. A call the block can't show is counted in a line ("1 question couldn't be shown; answer it in the chat.").
- **The diff.** The header names the system (read from the service, never from the block's text). Each part (System files, Token fixes, Docs, Living page) has a switch, on by default, with its file count. Files open to their patch as plain text; unlisted use rewrites are summed up ("214 uses in 38 files. Listed in the chat."). **Preview living page** and **Open the board** open Design Chamber in the rail. **Approve** reads "Approve all 4 parts" or "Approve 3 of 4 parts" and is off, with the reason, when no part is on or the proposal has problems. **Decline** swaps the footer to **Describe only instead** (fix mode only), **Stop** and **Back**. Stop removes the draft first and then tells the chat; **Undo** brings it back for a few minutes. A 409 shows its own sentence and sends nothing.
- **Both rounds have their own note box.** A note alone never counts as approval.
- **Read-only states.** Superseded, rewritten, unknown, unreadable and expired proposals or tickets show a sentence and no buttons. An answered block shows what was picked. If the host won't take the answer, the choices stay and **Copy my answer** appears; any other refusal says "Couldn't send your answer. Type it in the chat instead." and keeps the form.
- **Fresh.** While it is visible and unanswered, the block rereads on window focus and every 5 seconds. It stops for good once there is nothing left to wait for: the ticket has expired or made its system, the system is gone, round two's build is finished, or the proposal was approved, declined, replaced or can't be found. While the service isn't answering (or a round-two build isn't in round two) the wait doubles each time, up to a minute; **Try again** reads at once. This lets the service reach its idle stop (rules: `src/ui/model/ask-poll.ts`).
- **On a phone** the sentences that name the rail name Design Chamber or the More menu instead, and "isn't responding" says it is your computer's.

Code: `src/ui/blocks/system-ask*.ts`, `src/ui/model/system-ask-model.ts` (pure) and `parseSystemAskArgs` in `src/ui/model/block-args.ts`. Visual check: `test/ui/visual/scenarios/system-ask.mjs`.

## Asset groups and the cover (Phase 4)
A system's logos, pictures, videos and PDFs show in **asset groups** under Brand & marketing. The Assets section of the
design system page on the full-screen page renames, reorders and fills them ([page](../pages/design-systems.md#asset-groups-and-the-cover-phase-4),
[UI contract](../specs/phase-4-s-e-ui-contract.md)).
- **Where they come from.** `system.json` `assetGroups`: up to 24 groups, each with an id, a name (1 to 40 characters,
  unique ignoring case), a tile size (`s`, `m` or `l`) and its files in order. A file is a picture in `assets/logos/`,
  or a picture, MP4, WebM or PDF in `assets/media/`, in one group only.
- **Before anyone groups anything** the logos show as a **Logos** group that is not written anywhere, and files no group
  lists show in **Other**, last. Reading a system never rewrites it: the Logos group is written the first time the user
  changes a group or files a logo in it.
- **The user's change wins.** A save replaces `assetGroups` whole, stamp-checked like any other system edit, with a
  version first and Undo; the agent is told in the hand-edit list ("the asset groups (renamed "Logos" to "Brand
  marks"; added "Shots")"). A key the agent put on a group the user kept stays. Deleting a group moves its files to
  Other; no save removes a file.
- **What the agent wrote wrong is read as far as it can be.** A bad group or a missing file is left out and named in
  the system's problems, and the files a bad group listed show in Other. A file listed in two groups shows in the first
  group that lists it; the second listing is named in the problems.
- **Board.** Each group is a grid of small, medium or large tiles. A video plays muted and looping, paused under
  reduced motion, up to 32 MB of video per board (it is carried inside the board document); past that the card says so.
  When the videos would take the whole board past 60 MB next to its fonts and logos, the board shows with no video
  played and every video card says so, rather than the whole board refusing to show.
  A PDF is a card with its page count. A system that only has logos keeps the board it had before groups existed.
- **Living page.** The same groups. A video is shown as its first frame (a picture, never a video element: the page's
  allowlist has none); when no still can be made the card says so. Media pictures are embedded like logos, within the
  page budget.
- **The cover** (header of the living page, and `detail.cover` for the library): the name, the description given at
  creation or the overview's first line, up to six brand colours as plates (plain colour values only), the first
  picture of the Logos group, and when the system last changed.
- **Review.** Written groups and media files are part of the Brand fingerprint, so changing them asks for review of
  Brand; a system with neither keeps the fingerprint it had before.
- **In the panel.** Every change (new group, rename, delete, tile size, move a group, move a file, set the cover) sends
  the whole list of groups in one save with the file's stamp, so it is one version with one Undo; the Logos group is sent
  with its id and Other never is. "Use as cover" moves a picture to the front of Logos (and makes Logos when there is none),
  because the cover is the first picture of Logos; there is no separate cover choice and no way to clear it. A refused
  change shows the service's own sentence beside what the user typed. Files go up one at a time: a picture in memory, a
  video or PDF staged on disk (`purpose: 'media'`), then filed with `POST /systems/:id/assets` (`kind: 'media'`, the group).
  The panel checks type, size and the system limits first, in the service's words, so a refusal doesn't wait for the
  upload. The tiles' pictures are read out of the specimen board, the way icons are.

## Files (Phase 4)
Every file in a system's `assets/` and `sources/`, so old fonts, replaced logos and sources can be cleared without the
file manager. The service side and the panel's Files view are built ([UI contract](../specs/phase-4-s-f-ui-contract.md);
the screen is in [the page doc](../pages/design-systems.md#files-phase-4)).
- **In the panel.** Files sits under Assets on the full-screen page: name, kind, size and use count, "Used by 3 designs"
  on tap, search, kind filter, sort and a Not used toggle, ticks up to 100 files and **Move to trash**. A used file asks
  with the service's sentence and names the designs before anything moves; a stale answer keeps the ticks; Undo is on
  the page for 30 minutes and then the page says plainly it is gone; the no-version notice shows as sent. Read only
  (repo) systems list files with no controls. The rail and a phone show the count only.
- **What is listed.** Each file's path, kind (font, logo, icon, picture, video, PDF, source, reference or other: by its
  folder first, then its extension), size, what in the system uses it (a font, logo or icon entry, an asset group and
  its place there, a token whose value names the file, a component, pattern or brand example that names it) and
  **Used by**: the designs whose copy of the system carries it (up to 20 named, all counted). Totals sit at the top
  against the limits (1,000 files, 256 MB). Only names, sizes and times are sent, never a file's content.
- **What is left out.** Names starting with a dot, Design Chamber's own temporary files, anything more than 6 folders
  down, and links of any kind (a symlink or a Windows junction is never listed or followed, even when `assets` itself
  is one). A system with more than 1,000 files lists the first 1,000 in path order and says so: "This design system has
  more than 1,000 files in assets and sources. Only the first 1,000 are listed." A folder of 10,000 files answers in
  well under a second.
- **Move to trash.** One or many files (up to 100 at a time) go to the Designs folder's `.trash`, with a version of
  the system first and Undo for 30 minutes. Each file must still have the size and time the view showed and the exact
  name the folder lists (so `HERO.png` never reaches `hero.png` on a disk that ignores case); otherwise nothing moves:
  "A file changed or moved while you were looking. Nothing was moved. Reload and try again."
- **A system too large to keep a version** (more than 1,000 files or 100 MB in all, while a system may hold 256 MB)
  still moves files: no version is taken, and the answer says "This design system is too large to keep a version, so
  Undo covers the latest move for 30 minutes. After that, the files stay in the trash in your Designs folder." Undo puts back
  the files and `system.json` as usual, also with no version while the system is still over the limit (only the Undo of
  a move does this; any other Undo there is still refused). A system keeps Undo for its 10 most recent changes, and drops older ones sooner when the
  file that holds them passes 1 MiB, so only the latest move can be counted on (KI-168). The panel offers Undo for the
  latest move. If `system.json` is also too long to keep in Undo (over 262,144 characters), it
  is left as it is and the answer adds that it still lists the files and the agent will be asked to take them out.
  Every other change to such a system is still refused without a version, as before.
- **A used file asks first.** The first try answers with the question and moves nothing: "mark.svg is the Logos
  group's first item. Remove it anyway?" (with "It's used in 2 more places." when there are more uses; for several
  files, "2 of these files are still used in this design system. Remove them anyway?"). Saying yes moves them.
- **What goes with a file.** Its own font, logo and icon entries and its place in asset groups leave `system.json` in
  the same edit; every other key stays as the agent wrote it. Tokens and examples that name the file are left alone
  and show as broken until the agent fixes them. The agent's hand-edit list says "Moved assets/logos/mark.svg to the
  trash; leave it out of system.json".
- **Undo** puts each file back under its own name, and `system.json` as it was, only while the file in the trash is
  still the one that was moved and nothing new took the old name.
- **Names Design Chamber won't move** (a device name like `CON.png`, a name ending in a dot or a space, a `:` or a
  control character) are listed but not movable: "Design Chamber won't move a file with that name. Rename it in your
  file manager first." The trash copy of any other name is made safe for every disk, and Undo restores the real name.
- **A system kept in a project repo** lists read only and refuses Move to trash with its usual sentence.

## Ask about this (Phase 4)
Every row of the panel that is an entry on the board (colour, type, component, note, pattern, brand, font, logo, icon)
puts a chip for itself in the page's ask bar from its ⋯ or Alt+Enter: up to 10 chips, one per entry, each with its own ×.
With chips already attached, a plain click on another row or board item adds a chip instead of replacing the others; at 10
chips the click adds nothing and a toast says "One message can carry up to 10 entries. Send this one first, then ask about
the rest." When the agent removes an entry that has a chip while the user is looking, the chip goes and a toast names the
entries no longer in the system ("An entry you attached is no longer in this design system, so it was taken off your
message.", with the count for several); typed text and ask box focus stay.
Sending uses the same send-to-chat route as any ask (no new route): the first chip is the route's `entry`, and the keys of
the others go as a last line of the message, "Also about these entries: token:--a, type:body" (KI-169). A file row, tile,
asset group, component group or section head has no board entry, so it puts one line, "About mark.svg in Acme: ", in the
box for the user to finish; existing text in the box is kept (KI-170). Names are cleaned of display and invisible
characters and cut, because they reach the agent as the user's own words. No linked chat: the bar says it starts a new
one. Off while an old version is on show.

## Component groups (Phase 4)
Components can sit in named groups ("Actions", "Inputs", "Feedback") on the board and in the panel.
- **Where they come from.** `system.json` `componentGroups`: up to 24 groups, each `{ id, name, components }`, the
  components by id. Names follow the asset group rules (1 to 40 characters, one line, unique ignoring case).
- **No groups yet** (no key, or an empty list): the components show as the one list they always were, and the board and
  the review fingerprint are unchanged.
- **With groups**, each group shows under its own heading in the group order, then **Other** with the components no
  group lists, in the system's order. An empty group shows nothing on the board. A component in two groups shows in the
  first; a bad group or a component that isn't there is left out and named in the system's problems.
- **In the panel.** Full-screen page only: New group, rename, move up or down, delete (components go to Other, said in the
  notice) and a component's menu to move it to a group; each change is one save with Undo, a refused name (empty, taken,
  "Other") reads under the box with the text kept, a stale stamp keeps the draft with **Reload and try again**, and the 24th group
  disables the button with the limit sentence. The rail and a phone show the counts ("12 components, 3 groups") and
  point to the page.
- **The user's change wins.** A save (`op: 'save'` with `componentGroups`) replaces the groups whole, stamp-checked,
  with a version first, Undo and a hand-edit line ("the component groups (renamed "Forms" to "Inputs")"). A key the
  agent put on a group the user kept stays. Written groups are part of the Components fingerprint.

## Not in this version
**Pin to project…** in the row menu (the pin is set in Settings, per project) and building a repo-backed system from the list. **Continue in chat** is in the row menu.

## Where it lives in the code
`src/ui/systems/` (the list, `system-row.ts` and `system-plate.ts` shared with the library, `system-tile.ts`, the sheet, the one seam for opening a system), `src/ui/model/systems-model.ts` and `new-system-model.ts` (pure), `src/ui/components/systems-store.ts` (the list, kept fresh by the change feed), `src/guest/make-system.ts` (create, upload, ask, register), `src/guest/service-client.ts` (`uploadBinary`). Asset groups and the cover in the panel (Phase 4): `src/ui/model/{asset-groups-model,asset-pictures-model,cover-model}.ts` (pure), `src/ui/systems/{asset-groups-view,media-upload,system-cover,system-pictures}.ts`, `src/ui/styles/system-assets.css`; tests `test/ui/asset-groups-model.test.ts` and the scenario `test/ui/visual/scenarios/system-assets.mjs`. Files and component groups (Phase 4): `src/service/systems/files.ts` (the listing), the `files-trash` op in `src/service/systems/edits.ts`, `src/shared/system-files.ts` and `src/shared/component-groups.ts` (rules and sentences), `src/guest/fakes/systems-files.ts`; tests `test/service/systems/{files-routes,component-groups-routes,component-groups-board}.test.ts`, `test/shared/{system-files,component-groups}.test.ts`. Existing systems: `src/service/systems/candidates.ts` (discovery, pure), `scan-folder.ts` (`validateLocation`), `extract.ts` (location scans, the contract verdict), `register.ts` and `routes/system-register.ts`; tests `test/service/systems/{candidates,scan-folder,location-scan,register}.test.ts` and the read-only proof in `repo-readonly.test.ts`. Tests: `test/ui/systems-list-model.test.ts`, `test/ui/systems-library-model.test.ts`, `test/ui/new-system-model.test.ts`, `test/guest/make-system.test.ts`, `test/guest/binary-upload.test.ts`; the screens: `test/ui/visual/scenarios/design-systems-list.mjs` and `existing-system.mjs` (the existing start, discovery, locations, register).
