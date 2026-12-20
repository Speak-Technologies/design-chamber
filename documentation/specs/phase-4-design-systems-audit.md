# Phase 4 design systems audit (roadmap item V3)

Status: audit, read-only. Written 2026-12-19 on `feat/phase-3` by the product specialist. No code, no technical design.
The owner's question: "Design systems (we have but is there anything missing or to improve?)". This audit answers it
for Phase 4 item V3 on the review page (`/home/sam/Documents/Designs/design-chamber-review/index.html`, Phase 4 block).

## 1. Overview

Design Chamber's design systems are broad and deep already: four ways to make one (code, brand files, description,
an existing system), two homes (internal, repo with a living page), an interview builder with SystemAsk blocks, an
editable system page with a specimen board, screens, motion, icons, colour pairs, a depth checklist, versions,
re-sync, token export, board comments, copy-on-link with overrides, and "Use the project". Against Claude Design the
gaps are not in making or documenting a system. They are in **what happens after**: how well a design is held to its
system, how a user goes from a finished system to a design, and how a change to a system reaches the designs that
use it. A handful of small board issues and doc drift round it out.

## 2. Sources

| Id | Source | Fetched |
|---|---|---|
| C1 | Claude Help Center, "Get started with Claude Design", https://support.claude.com/en/articles/14604416-get-started-with-claude-design | 2026-12-19 |
| C2 | Claude Help Center, "Set up your design system in Claude Design", https://support.claude.com/en/articles/14604397-set-up-your-design-system-in-claude-design (linked from C1) | 2026-12-19 |
| R1 | Review page, section 04 "Next to Claude Design" and the Phase 4 block, `/home/sam/Documents/Designs/design-chamber-review/index.html` | 2026-12-19 |

Design Chamber facts come from `documentation/features/design-system*.md`, `documentation/pages/design-systems.md`,
`documentation/features/design-checks.md`, the specs named in the task, `documentation/known-issues.md`, `docs/BRIEF.md`
and the code paths cited per finding.

## 3. Claude Design's design systems, as sourced

Every claim below names its source. Anything not in C1 or C2 is marked unverified.

| Claude capability | Source and wording | Design Chamber today |
|---|---|---|
| Make from a codebase, decks, documents, brand assets | C2 "Before you start": "A codebase…", "A slide deck or document…", "Brand guideline assets (logos, color palettes, typography specs)". C2 "From a chat": "connected apps, uploaded files, Figma files, decks, logos, and fonts" | Code, an existing system folder, brand files (fonts, logos, pdf, md, txt), a description. No decks, no Figma, every picture is filed as a logo (finding F4) |
| Sync from code with a command | C2 "From Claude Code": `/design-sync` "reads your tokens and components directly". C1: "Use `/design-sync` to pull in your design system" | `/design-system` builder, re-sync from code, repo home with living page. Even |
| A system synced from code is read-only on its page | C2 "Update your design system": "If you sync it from Claude Code, its page is read-only. Change the code, then run `/design-sync` again." | Repo-backed systems are read-only here; proposals go through a reviewed diff. Even |
| Edit on its page or ask Claude | C2 "Update your design system" | Hand edits on the full page, ask bar, Needs work, board comments. Even or ahead |
| Several systems, a default | C1: "Bring in one or several design systems". C2: an Owner can "set the default" | Many systems, a global default, per-project pins, "Use the project". Whether Claude applies several systems to one design at once is **unverified** (C1's wording allows either reading) |
| Output checked against the system | C1 "Attach or import your design system": "Claude builds with your real design system components, checks its own output against your design system, and makes corrections before you see them." | The design check reads the system's tokens for two token findings and notes hardcoded colours; nothing else about the system is checked (F1). The agent is not pointed at component example markup (F2) |
| Test a system by starting a design with it | C2 "Test and share your design system": "start a design with it and check that the result matches your brand" | No action on the system page starts a design with it (F3) |
| Real examples make better systems | C2 "Tips": "Include real examples, not just specs. A finished landing page or marketing site tells Claude more…" | Screens may name a screenshot of the real app as `source`, but the New design system sheet has no way to add a screenshot as a reference (F4) |
| Keyboard access to a system | C2 "Use a design system with a keyboard": list of sections, Cmd/Ctrl+F6 between list and section; "Live component previews … can't be reached with Tab" | Sections and values are buttons; board comments have a full keyboard path. Even |
| Decks use the system | C2 intro: "Claude applies them to every new design and deck" | No decks yet; Phase 3 PPTX is pictures of screens that already use the system |
| Org sharing, admin roles, retention | C2 "Manage your design systems", C1 | Local by design (R1 marks sharing out of scope). Skip |
| What happens to existing designs when a system changes | Not in C1 or C2. **Unverified** | Per-design "Review update", never automatic; no batch (F5) |
| Token export, multi-brand themes, staleness warnings, contrast checks on the system | Not in C1 or C2. **Unverified** | Token export (W3C, CSS, Tailwind), colour pairs with ratios, light and dark only (F9), no staleness hint (F6) |

R1 rates "Design system import and self-check" as **Even**. On import that holds. On self-check it does not yet:
C1 promises the output is checked against the system and corrected, and Design Chamber checks only token
redefinitions and hardcoded colours (F1). The row should read Partial until F1 and F2 land.

## 4. Findings, ranked by user impact

Each finding: who it hits, evidence, recommendation (Phase 4 / later / skip), rough size (S under a day, M a few days,
L a week or more).

### F1. Designs are barely checked against their system
- **What:** with a linked system, the design check reads the system's `tokens.css` for "redefines N tokens" and
  "has N hardcoded colours although the design system defines colours", and the copy's drift. Hardcoded colours are a
  **Note**, not a warning. Nothing checks fonts outside the system's families, font sizes off its type scale, spacing
  and radius off its scale, or a component built differently from the system's example. The agent can ship a design
  that ignores the system and the check stays green.
- **Who:** the OpenChamber user (designs drift from their brand without anyone saying so) and the chat agent (it has
  no signal to correct against, unlike C1's "checks its own output … and makes corrections").
- **Evidence:** `documentation/features/design-checks.md:117-119` (the finding table, hardcoded colours under Notes),
  `:247-268` (what a design with a system adds). C1 "Attach or import your design system".
- **Recommendation:** Phase 4. Add system-aware findings for a design with a linked system: off-system font families,
  colours that exactly match a system token's value but are hardcoded (the fix is obvious: use the token), and values
  off the system's spacing, radius and type scales. Severity is an owner call (Q1). "Follows the project" designs
  are out of this item (no system to compare with).
- **Size:** M.

### F2. The design agent is not told to build from the system's component examples
- **What:** a design's copy of the system carries each component's live example (`components/<id>.html`) as agent
  reference, but the rules only tell the agent to read the component's note in `system.json`. Agents copy structure
  from markup far more reliably than from prose (the same reasoning as Phase 3 item 18).
- **Who:** the chat agent, and through it the user who sees a "Primary button" that does not look like the system's.
- **Evidence:** `src/shared/agent/rules-doc.ts:234-239` ("a component's note in system.json before you build that
  component"); `documentation/features/design-systems.md:116` (copies carry the examples). C1: "Claude builds with
  your real design system components".
- **Recommendation:** Phase 4. The linked-system rules point the agent at the example file for every component it
  builds and tell it to start from that markup and the system's tokens. Pairs with F1 (the check then confirms it).
- **Size:** S.

### F3. A finished system has no way to start a design
- **What:** after **Mark ready** the toast offers **Review the N**, and the system page offers Versions, Re-sync,
  Export and Continue in chat, but nothing that says "make a design with this system". The user goes back to the
  library, opens New design and picks the system. C2's own test advice is exactly this step.
- **Who:** the OpenChamber user, at the moment they most want to see the system work.
- **Evidence:** `src/ui/systems/system-page.ts` (the page's actions: Rename, Continue in chat, Reveal, Versions,
  Re-sync, Export; no design action); `documentation/pages/design-systems.md:101` (Mark ready's toast). C2 "Test and
  share your design system".
- **Recommendation:** Phase 4. A **New design with this system** action on a Ready system's page (and in the Mark
  ready toast), opening the existing New design dialog with the system preselected. Draft systems show it off with
  the reason "Mark it ready first." (the same rule Make default uses).
- **Size:** S.

### F4. Screenshots and real examples can't be given to a system as references
- **What:** in the New design system sheet every picture (`svg png jpg jpeg webp`) becomes a **logo**. A screenshot of
  the real site or app, which C2 says tells Claude the most, either pollutes the Logos section or is left out. The
  service already accepts pictures as sources, and system screens can name a screenshot in `sources/screens/`, but the
  user has no way in. Slide decks and Figma files are not accepted at all.
- **Who:** the OpenChamber user making a system from brand files; the agent, which gets fewer real examples.
- **Evidence:** `src/ui/model/new-system-model.ts:57-61` (every picture kind is `logo`);
  `documentation/features/design-system-brand-files.md:28-32` (sources take "any picture"); `design-systems.md:174`
  (screen `source` screenshots). C2 "Tips", C2 "From a chat" (decks, Figma).
- **Recommendation:** Phase 4 for a **Reference** choice on each picture (logo or reference picture, with a sensible
  guess: square-ish SVG or small PNG is a logo, a wide or large picture is a reference) and the same on the system
  page's brand area. Slide decks: later, after Phase 3 decides how decks are read. Figma: skip (P25 out of scope,
  and it needs a remote source).
- **Size:** S.

### F5. A system change reaches designs one at a time
- **What:** when a system gets a new revision, each design shows **System updated** and its own Review update. A user
  with 20 designs on the system opens 20 designs. "Updating all designs that use a system at once" was deliberately
  out of scope in Phase 2.5.
- **Who:** the OpenChamber user with many designs on one system (the more they use systems, the worse it gets).
- **Evidence:** `documentation/specs/phase-2-5-design-systems.md` Out of Scope ("Updating all designs that use a
  system at once"); `documentation/features/design-systems.md:152` (the badge and per-design review). Claude's
  behaviour here is unverified.
- **Recommendation:** Phase 4. From the system page, **Review updates (N designs)**: one sheet listing every design on
  an older revision, each with what would change and its overrides kept, a tick per design, and one Apply. Each design
  gets its own version first and its own Undo, as today. Never automatic. Shape is an owner call (Q2).
- **Size:** M.

### F6. A system made from code goes stale without a word
- **What:** an internal system made from code only learns the code changed when the user opens ⋯ → Re-sync from code.
  Nothing on the page or in the list hints that the values it was read from have moved. Repo-backed systems already
  show "Code that differs from the system".
- **Who:** the OpenChamber user who made a system from their app and kept shipping the app.
- **Evidence:** `documentation/features/design-system-resync.md:1-5` (re-sync is user-started);
  `documentation/specs/phase-2-5-design-systems.md` Out of Scope ("Automatic or scheduled re-sync; a 'code changed'
  watcher"); `documentation/pages/design-systems.md:172` (the repo-backed line).
- **Recommendation:** Phase 4, as a hint only: when the system page opens, Design Chamber checks the files it recorded
  values from and, when any changed, says "shop changed since the last sync." with **Re-sync**. No watcher, no
  automatic apply, nothing written. Whether the list shows it too is Q4.
- **Size:** S to M.

### F7. Board polish: KI-35, KI-36, KI-42, KI-43, and the row menu
- **What:** four open board issues and one missing menu path:
  - KI-35: links in notes look clickable but only select the card.
  - KI-36: pattern and brand bodies that start with their title show it twice (common, the reference system does it).
  - KI-42: the board never points to the system's screens; they hide behind the Board / Screens switch.
  - KI-43: board comments read **Sent** before the agent has them (busy chat or outbox).
  - The list's row menu has no **Continue in chat** or **Pin to project…**; the docs still say they "arrive with the
    system page and with Settings", which have both shipped.
- **Who:** the OpenChamber user reading and reviewing a system; KI-43 also the agent, which misses feedback the user
  thinks was sent.
- **Evidence:** `documentation/known-issues.md:105-160` (each entry has a fix prompt);
  `documentation/pages/design-systems.md:18,22`; `documentation/features/design-systems.md:221-222`.
- **Recommendation:** Phase 4, one bundle. KI-43 first (it is the only one that loses a message). For KI-35 pick
  option (a), open the link, so the board behaves like the living page's readers expect.
- **Size:** M for the bundle (each S).

### F8. Doc drift around systems
- **What:** three places no longer match the code:
  - `design-system-resync.md:5-6` says the repo re-sync "is not built yet"; the repo review sheet exists
    (`src/ui/systems/repo-review.ts`, `resync-sheet.ts:187-191`) and the page doc describes it (`pages/design-systems.md:174`).
  - `pages/design-systems.md:28` lists three empty-state starts; the code has four, including **From an existing
    system…** (`src/ui/systems/systems-list.ts:102-105`).
  - `features/design-systems.md:221-222` and `pages/design-systems.md:22` (see F7).
- **Who:** future sessions and agents that read the docs as truth; the user reading them.
- **Recommendation:** Phase 4, with F7. Docs only.
- **Size:** S.

### F9. Light and dark are the only modes; other themes are dropped quietly
- **What:** extraction reads light from `:root`, `html`, `:host`, `.light`, `[data-theme=light]` and dark from `.dark`,
  `[data-theme=dark]`, `[data-mode=dark]` and the dark media query. A project with a second brand or a high-contrast
  theme (`[data-theme=ocean]`, `.theme-b`) has those blocks treated as component styling and left out, and the scan
  summary does not say so. More modes than light and dark were out of scope in Phase 2.5.
- **Who:** the OpenChamber user with a multi-brand or multi-theme product.
- **Evidence:** `src/shared/token-edit.ts:366-367`; `phase-2-5-design-systems.md` Out of Scope ("More modes than light
  and dark (high contrast, brand themes)"); `docs/BRIEF.md` "One system per design this phase". Whether the scan's
  `missed` count already names these blocks: **NOT FOUND: verify** (`features/design-systems.md:43` says `missed`
  covers "themes written in code", which may mean JS themes only).
- **Recommendation:** Phase 4 only for the honest part: the scan says "Found 2 other themes (ocean, contrast). Design
  Chamber reads light and dark; tell the agent if they matter." Real multi-mode or multi-brand systems: later (Q3).
- **Size:** S for the notice; L for real modes.

### F10. No @ mention for a system or a component
- **What:** `@` in a chat lists designs only. C1 advises naming components ("Use the Primary Button component"); plain
  text works, but a chip would carry the system's folder and the component's note the way a design chip does.
- **Who:** the OpenChamber user asking in a chat outside a design; the agent reading it.
- **Evidence:** `documentation/features/design-mentions.md:3-9`. C1 "Tips for best results".
- **Recommendation:** later. The design's rules already name the system; the gain is small next to F1 to F5.
- **Size:** M.

### F11. No duplicate, no system from a design
- **What:** a system can't be duplicated (a starting point for a sub-brand) and can't be made from an existing design's
  `DESIGN.md` and `tokens.css`. Both were out of scope in Phase 2.5 and 2.6.
- **Who:** the OpenChamber user with a second brand, or one who designed first and wants to keep the look.
- **Evidence:** `phase-2-5-design-systems.md` Out of Scope ("Duplicating a system; merging two systems", "Making a
  system from an existing design's DESIGN.md and tokens.css"); `phase-2-6-library-and-systems.md` Out of Scope.
- **Recommendation:** later. A description start plus the agent covers "from a design" today. Duplicate is Q5.
- **Size:** S (duplicate), M (from a design).

### F12. The agent outside designs doesn't use the system in real code
- **What:** coding agents in the project are not told to use the system's tokens when they write app code. Phase 3's
  handoff (item 16) carries `tokens.json`, which covers the handoff path.
- **Evidence:** `phase-2-5-design-systems.md` Out of Scope ("Telling coding agents (outside designs) to use the system in
  the project's real code"); R1 Phase 3 item 16.
- **Recommendation:** skip for Phase 4; revisit after Phase 3 handoff ships.
- **Size:** n/a.

### Looked at, nothing to do
- **Token export:** W3C tokens, CSS variables and a Tailwind theme already ship (`features/design-systems.md:181-195`).
  Claude's export of tokens is unverified. No gap found.
- **Accessibility of the system itself:** colour pairs with ratios on board and panel, `system-contrast-low`,
  `system-motion-no-reduced`, the `accessibility` and `focus-disabled` checklist topics (`design-checks.md:292-308`).
  Covered. The design check already measures contrast on every design.
- **Rail editing and rail re-sync:** absent by design (rail width); the page has both. Skip.
- **Discoverability in the library:** systems already have a library tab, tiles, a sidebar section and "Used by N"
  links (`pages/library.md:37-44`); Phase 4 V1 adds a Design system tile to "Make something new". Nothing extra here.
- **Org sharing and admin roles:** local-first by design. Skip.

## 5. Recommended Phase 4 scope (at most 8)

| # | Item | Findings | Size |
|---|---|---|---|
| 1 | Check designs against their system (fonts, exact-match hardcoded colours, spacing, radius, type scale) | F1 | M |
| 2 | Tell the design agent to build components from the system's examples | F2 | S |
| 3 | **New design with this system** on a Ready system's page and in the Mark ready toast | F3 | S |
| 4 | Reference pictures as a brand-file choice (logo or reference) | F4 | S |
| 5 | **Review updates (N designs)** from the system page, per-design ticks, version and Undo each | F5 | M |
| 6 | "Code changed since the last sync" hint on an internal from-code system | F6 | S to M |
| 7 | Board polish bundle: KI-43, KI-36, KI-42, KI-35, row menu Continue in chat and Pin to project | F7 | M |
| 8 | Docs drift fix and the "other themes found" scan notice | F8, F9 (notice only) | S |

With 1 and 2 shipped, R1's compare row "Design system import and self-check" can honestly stay Even.

## 6. Acceptance criteria (for the scope above)

- [ ] A design with a linked system whose screen sets a `font-family` the system doesn't define gets a finding naming
      the family and the screen.
- [ ] A design with a linked system that hardcodes a colour equal to a system token's value gets a finding naming the
      token to use; a colour that matches no token keeps today's wording.
- [ ] A design with a linked system and spacing, radius or font-size values off the system's scales gets one finding
      per kind with a count and the first examples; a design that "Follows the project" or has no system gets none of
      these.
- [ ] Overrides in the design's own `tokens.css` are never reported as off-system.
- [ ] The rules a design agent reads with a linked system name each component's example file and tell it to start
      from that markup; a system with no examples keeps today's wording.
- [ ] A Ready system's page has **New design with this system**; it opens New design with the system preselected and
      no other field changed. On a Draft it is off with "Mark it ready first."
- [ ] The Mark ready toast offers the same action.
- [ ] Each picture in the New design system sheet and the system page's brand area can be set to Logo or Reference;
      a Reference lands in `sources/`, never in Logos, never in an export or a living page.
- [ ] **Review updates (N designs)** lists every design on an older revision with its token changes and kept
      overrides; Apply updates only ticked designs, each saved as a version first, each with its own Undo; a design
      that changed meanwhile is skipped with its reason and the rest still apply.
- [ ] Opening an internal from-code system whose recorded source files changed shows the stale line with **Re-sync**;
      unchanged files, a repo-backed system and a system with no code source show nothing.
- [ ] KI-35, KI-36, KI-42 and KI-43 are closed per their fix prompts and removed from `known-issues.md`.
- [ ] The list's row menu has **Continue in chat** and **Pin to project…**.
- [ ] A scan that skipped theme blocks other than light and dark names them in its summary.
- [ ] The three doc drifts in F8 are fixed.

## 7. User flows

**Start a design from a system (item 3).**
1. User opens a Ready system, presses **New design with this system** (1 step).
2. New design opens with the system picked; user types a brief and presses Create (2 steps).
3. Failure: the system was deleted or went back to Draft between the press and Create: New design says so and falls
   back to the project's normal choice, keeping the brief.

**Review updates across designs (item 5).**
1. System page shows **Review updates (5 designs)** when any design is on an older revision.
2. Sheet lists the five: title, revision it copied, "12 tokens change, 2 overrides kept". All ticked.
3. Apply: each design is versioned, then updated; a toast says "Updated 4 designs. 1 skipped: Pricing changed while
   you were reviewing." with **Undo** (undoes all four).
4. Empty: no design on an older revision, no action shown. Error: the service fails part way: designs done stay done,
   the rest are named, nothing is half-written in any one design.

**Stale hint (item 6).**
1. User opens an internal from-code system. Design Chamber compares the source files it recorded.
2. Changed: a line "shop changed since the last sync." with **Re-sync** (opens the existing sheet).
3. Project folder gone or unreadable: no stale line; re-sync's existing "Choose another folder…" covers it.

## 8. Roles and access

- **OpenChamber user:** every new action is theirs; nothing applies a system change without their press.
- **Chat agent:** gets stricter findings and clearer rules (items 1 and 2); never gets a way to update designs to a new
  system revision, start a re-sync, or mark a reference picture.
- **Untrusted design:** no new route, message or capability. The new checks read its files the same way the check does
  today, offline, in the existing sandboxed render.
- **First run, no designs folder, changed designs folder:** no system means none of these actions show; a changed root
  ends any open Review updates sheet with "Your Designs folder changed. Nothing was changed." as re-sync does.

## 9. Edge cases

- A system with no fonts, no spacing scale or no radius: the matching off-system check is skipped, not reported as a
  gap.
- A design whose copy is damaged (missing files, unreadable `COPY.json`): the off-system checks don't run; today's
  copy findings stand.
- A design's override of a system token: never off-system, never a reason to block Review updates.
- A colour equal to two system tokens' values: the finding names the first by the system's order and says "or".
- A design whose system was deleted: shows in no Review updates sheet; its chip keeps reading "(deleted)".
- Review updates while the agent is writing one of the designs: that design is skipped with its reason.
- A user ticks nothing: Apply is off with "Tick at least one design."
- Two windows run Review updates at once: the second finds the designs already updated and skips them with a reason.
- A reference picture over 10 MB or not a real picture: refused by name, same as logos today.
- A picture guessed wrong (a wide wordmark logo guessed as a reference): the user flips it before Make; after Make,
  the brand area can move it.
- Stale hint on a project of thousands of files: compares only the recorded source files, within today's scan bounds;
  a source file now behind a link or outside the project counts as changed, never followed.
- Many designs (hundreds) on one system: the sheet shows a bounded list with "Show N more", same as re-sync's 60 rows.
- Undo after a design changed again: refused for that design with "restore the version" as today; the others undo.

## 10. Security and abuse

- **Who must not do this:** the agent and any design must not update a design to a new revision, apply a re-sync or
  reclassify a brand file. These stay user presses in the panel or page.
- **Untrusted design:** the new checks read a design's own files and its system copy, offline, as the check does now.
  A design can't use a finding's text to inject instructions: finding details carry token names, counts and file
  names, never the design's own text. Values quoted in findings are run through the same value check the system uses.
- **Paths:** Review updates writes only inside design folders under the Designs root, through the same contained,
  version-first write path a single update uses. The stale hint reads only files the system recorded inside its code
  folder and never follows a link out of it.
- **Reference pictures:** same signature checks and limits as logos; kept in `sources/`, which is never copied into a
  design, exported or put on a living page (`design-system-brand-files.md`, `design-systems.md:174`). A picture is
  only ever drawn as a picture.
- **Token and logs:** no new route sends the bearer token anywhere new; finding text and toasts carry no absolute
  paths outside the Designs folder beyond what re-sync already shows.

## 11. Sandbox, path and file safety

- Item 5 is a filesystem write under the user's Documents, many designs in one action: every design gets a version
  first, each write is all or nothing per design, the root is checked before any write, and a root change mid-sheet
  stops it.
- Item 6 reads project files: read-only, contained to the recorded code folder, no link followed.
- Items 1 and 2 add no sandbox or CSP change.

## 12. Data requirements

- Per design: no new stored data; the update reuses its copy record and versions.
- Per system: whatever the stale hint needs to compare is already recorded (provenance by file); nothing new is
  shown that the re-sync sheet doesn't already show.
- Brand files: each picture records whether it is a logo or a reference. A reference is reference for the agent only.
- Findings: token names, counts, screen file names. No design text.

## 13. Out of scope

- Multi-mode or multi-brand systems (more than light and dark).
- Several systems on one design.
- Reading slide decks or Figma files as sources.
- Duplicating a system; making a system from a design.
- @ mentions of systems or components.
- Telling coding agents outside designs to use the system.
- Automatic re-sync or a file watcher on the project.
- Org sharing, roles, retention.

## 14. Decisions made

| # | Decision | Rationale | Date |
|---|---|---|---|
| 1 | Claude parity is judged from C1 and C2 only; anything else is marked unverified | Task rule: source every claim | 2026-12-19 |
| 2 | R1's "Even" for import holds; "self-check" is Partial until items 1 and 2 ship | C1's promise vs `design-checks.md:247-268` | 2026-12-19 |
| 3 | No item applies a system change to a design without a user press | BRIEF: "never updates by itself" | 2026-12-19 |
| 4 | Real multi-mode systems stay out; only the honest notice is in | BRIEF "one system per design this phase", P25 out of scope | 2026-12-19 |

## 15. Questions for the owner

1. **How strict should "off the system" be?** Recommendation: a **warning** (the agent fixes it) for a font family
   the system doesn't have and for a hardcoded colour that equals a system token; a **note** for spacing, radius and
   type-scale misses, since those have honest exceptions.
2. **Review updates across designs: per-design ticks, or one "Update all"?** Recommendation: one sheet with every
   design ticked and a tick per design, one Apply and one Undo. Designs with overrides stay ticked; their overrides are
   kept.
3. **Do you need multi-brand or extra modes (high contrast, a second brand) in Phase 4?** Recommendation: no. Ship the
   notice that names skipped themes now; build real modes later only if a project needs it.
4. **Should "code changed since the last sync" also show as a badge in the systems list?** Recommendation: yes, as a
   folded badge after the existing ones, so a stale system is visible without opening it. It never re-syncs by itself.
5. **Duplicate a system in Phase 4?** Recommendation: later, unless you have a second brand to set up now.

## 16. Open questions

- Whether the scan's `missed` count already names non-light, non-dark theme blocks (F9). NOT FOUND: verify in
  `src/service/systems/extract.ts` before sizing item 8.
- Whether Claude applies several systems to one design, and what Claude does to existing designs when a system
  changes: unverified from C1 and C2.
- How Phase 3 reads decks (for a later deck source in F4).

## 17. Handoff

Recommended next: architect, technical design for the eight items in §5, with items 1 and 2 designed together and
item 5 threat-modelled as a multi-design write. Overall complexity: **M to L** (eight items, two M, the rest S).
