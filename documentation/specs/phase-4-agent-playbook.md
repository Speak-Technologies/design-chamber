# Phase 4: agent playbook (which type to make, how to make each, and how the agent sees it)

Status: requirement and technical design, architect, 2026-12-19. Cross-type: it sits on top of
`phase-3-ways-out.md` / `phase-3-technical.md`, `phase-4-library-and-canvas.md` / `-technical.md` (the artifact type
contract, §A), `phase-4-data.md` / `phase-4-data-technical.md` and `phase-4-whiteboard.md` /
`phase-4-whiteboard-technical.md`. The data and whiteboard technical docs were still being written when this was;
where this doc and theirs disagree on agent guidance, this one is the proposal and §E lists the amendments.

The owner's request: really good skill instructions for every type of artifact, recommendations of what to use and
when (an Instagram carousel is a canvas or whiteboard with the slides in one row), for every kind of job people bring
(websites, motion, mind maps, integration planning, marketing and more), and the agent must be able to see every type
and every page inside it.

Four parts: **A** the chooser and 30 recipes, **B** the per-type reference docs and how they ship, **C** what the
agent can see of each type today and how every gap closes, including a new `dc look` command, **D** work packages.
Appendix 1 is the SKILL.md chooser text, Appendix 2 the first six recipes in final wording.

---

## 0. Verified ground (this session, file:line)

| Fact | Where |
|---|---|
| SKILL.md cap 20,000 characters; one reference doc 12,000; all of them 40,000; three docs today | `src/shared/agent/skill-doc.ts:19`, `:25`, `:26`, `:29` |
| The build refuses an over-cap skill or doc, an em dash in a doc, a doc the skill names that wasn't built | `scripts/build-skill.mjs:156-170` |
| The built SKILL.md is **19,547** characters today (453 left); the reference docs are 3,326 + 4,296 + 2,866 = 10,488 | measured: `buildDesignChamberSkill` run into `/tmp/opencode/pb/dist` this session |
| Section sizes of SKILL.md: How to work 3,066 · DESIGN-RULES §5 File & technical rules 5,854 · §3 anti-slop 2,241 · Rendering constraints 1,472 · Check your work 1,160 · §2 discovery 1,266 · §6 self-check 1,028 | measured, same build |
| DESIGN-RULES §4 already ships as `reference/design-practice.md` by heading split, with a pointer left in its place | `skill-doc.ts:32-50` (`splitDesignRules`) |
| In §5, the canvas-only bullets are: options 314, wall layout 1,256, tweaks 346, decks/references/examples 491 characters; six bullets (offline, self-contained, prototype links, hooks, sandbox, responsive) repeat what `renderingSection()` already says | measured; `rules/DESIGN-RULES.md` §5; `rules-doc.ts` `renderingSection` used by both SKILL.md (`skill-doc.ts:137`) and RULES.md (`rules-doc.ts:474`) |
| The workflow bullet "A page is one index.html ... Make a canvas when ..." | `skill-doc.ts` `workflow()` |
| Skill description (in the frontmatter, counts toward the cap); description cap 1,024 | `src/shared/agent/guide.ts:28-31`; `src/shared/limits.ts:251` |
| The instructions note in every chat: 953 characters measured with a typical root, cap `SERVICE_INSTRUCTIONS_MAX` 4,096 | `src/shared/agent/instructions.ts:70-79`; `node_modules/@openchamber/sdk/dist/service-host.js:4` |
| `<root>/AGENTS.md` guide: about 6,900 characters measured; cap 8,000 | `src/shared/agent/guide.ts` `buildAgentGuide`; `limits.ts:248` |
| Commands today: `design`, `page`, `design-system`; the build refuses a bundled skill named like a command | `package.json` `openchamber.contributes.commands`; `build-skill.mjs:100-106` |
| `dc` verbs: `check`, `check --system`, `list`, `read`; no picture-of-one-thing verb | `src/service/check/report-text.ts:32-52` (`USAGE`), `:56-115` (`parseArgs`); `src/cli/dc.ts:144-160` |
| Design check: every artboard at its viewport, up to 4 slices from the top, light scheme, 1 device px per CSS px | `src/service/check/render.ts:624` (`CHECK_SLICES_MAX`), `:257` (light), `:460` (`deviceScaleFactor: art.scale ?? 1`) |
| At most 24 artboards per run; the rest are a `render-skipped` finding | `src/service/check/engine.ts:203`, `:261-266`; `limits.ts:160` |
| Canvas wall picture `wall.png`: scale 0.01 to 0.3, at most 4,096 px a side and 8 MP, labels "small" below 64 px boards | `src/service/check/wall-picture.ts:38-47`; `png-stitch.ts:23`, `:25`; engine call `engine.ts:297-307` |
| Design-system board pictures: two widths (1,526 and 1,046), area overviews plus full-size 900 px bands, findings first, up to 120 PNGs, dark pass | `src/service/check/board-pictures.ts:1-6`; `limits.ts:519-543` |
| `design_check` tool: input validated, bare slug only, at most 16 screens, no path reaches the CLI | `src/plugin/check-tool.ts:129-176`, `:145` |
| The check target: realpath, same parent as the root, `isDesignFolder` | `src/service/check/target.ts:58-80` |
| Check output: `.chamber` and `.chamber/check` refused when links; run folders; `resolveInside` | `src/service/check/output.ts:1-5`, `:27`, `:44-46`, `:85` |
| Flow and row: 2 to 12 screens | `limits.ts:389` (`FLOW_STEPS_MAX`), `:395-396` |
| Phase 4 contract: types in `ARTIFACT_TYPES` with `shipped`; adapter `renderTrusted(dir, signal)`; Types list text; `reference/<type>.md` per type | `phase-4-library-and-canvas-technical.md` §A.3, A.4 (line 200), A.8, §K |
| Phase 4 §K wants **+1,100** characters in SKILL.md (Types 400, walls paragraph 700) and says the walls paragraph moves to a reference doc if the cap is passed | `phase-4-library-and-canvas-technical.md` §K, last paragraph |
| Whiteboard check (committed design 774aa7a, AD-26): a page overview per board page (≤ 4,096 a side, 16 MP, for layout), plus section and loose-area detail pictures at scale ≥ 0.5 and ≤ 1,600 a side (`LOOK_SCALE_MIN`, `LOOK_SIDE_MAX`), tiled up to 4; caps 12 detail pictures per page, 20 pages, 60 PNGs a run. Section presets `free, 16:9, 4:3, 1:1, 4:5, 9:16, a4, letter, phone` (Square 1:1, Portrait 4:5 and Story 9:16 added on the owner's acceptance) | `phase-4-whiteboard-technical.md` AD-26 (line 767), picture table (lines 819-830), §4 schema (line 207), §14.4 (line 1500) |
| Data check: at the first writing, static findings only and no PNGs. The committed data technical design (1800b82) adds check pictures built in its WP-D1g: dashboard at full 1,400 (scale 1) and beside the chat 400 (scale 2), in the page's scheme, one per section; the first section in the other scheme; each story step (≤ 12) at full width; at most 21 pictures. No 390 px check picture | `phase-4-data-technical.md` AD-D20; the picture table and "Built once, owned once" (lines 845-874); WP-D1g (line 1704) |
| Data guidance source is `rules/DATA.md`; whiteboard guidance source is `rules/reference/whiteboard.md` | `phase-4-data-technical.md` §12 line 1118; `phase-4-whiteboard-technical.md` §14 line 1198 |

---

## A. The chooser

### A.1 The types and the ways out, as the agent should think of them

| Pick | It is | Use it for | It is not for |
|---|---|---|---|
| **Page** | one `index.html` shown full screen, at the design's viewports | one landing page, one email, one poster, a one-page report or invite | several screens (canvas), real numbers that must trace (data page), free arranging (whiteboard) |
| **Canvas** | screens side by side, each at one or more sizes; rows, flows, directions; walls (Phase 4); hand styling (Phase 4 C-5) | app screens and flows, a site with several pages, carousels, ad sets in several sizes, decks, storyboards, options to compare | thinking and mapping (whiteboard), live numbers (data page) |
| **Design system** | `_systems/<id>/`: tokens, type, components, brand, screens | a look a team reuses across many designs | one-off designs; a system is made with `/design-system`, never by hand inside a design |
| **Whiteboard** (Phase 4, W1+) | a free board of items the user moves by hand: stickies, shapes, connectors, sections, mind maps, pictures, video, tables | mind maps, brainstorms, retros, journeys, architecture and integration maps, roadmaps, moodboards, loose layouts | anything that ships as pixel-exact screens; real numbers |
| **Data page** (Phase 4, D1+) | numbers, charts and tables drawn by Design Chamber from datasets; every number traces | KPI dashboards, reports and data stories on the user's real data | a product's dashboard UI with sample numbers (canvas) |
| Ways out | PDF, Pictures (PNG), Slides (PPTX), Present, Hand off, Whole wall | getting any of the above out | never a type of its own; never made by hand |
| References | `references/` in a design: files and captured pages the user gives | "make it like this", brand material | design assets (those go in `assets/`) |

Rules of thumb, in the order the agent applies them:

1. **Ships as screens, or has an exact pixel size** → page (one) or canvas (several or several sizes).
2. **Ideas, maps, plans, things the user will drag around** → whiteboard.
3. **The user's real numbers, which they will act on** → data page. Sample numbers inside a product screen → canvas.
4. **A look to reuse** → design system, then designs linked to it.
5. **Several jobs in one request** → combine (A.4), one item per job, linked by link cards; never two types in one
   folder.
6. **A way out is asked for** ("make it a PDF", "slides") → make the type that exports well, then point at Export.
   Never hand-write a PDF, PPTX or PNG.
7. **The type the user names wins.** If they say "whiteboard" for a landing page, do it and mention in one line what
   a page would give them.

**The one line.** Before the first file, the agent says which type and why, and names the other choice:
"I'll make a canvas with the 8 slides in one row, so each exports as its own 1080 by 1350 picture. A whiteboard works
too if you'd rather drag things around yourself." It then goes on in the same message with its one round of
questions (`rules/QUESTIONS.md`), so the choice costs the user no extra turn. If the user picks the alternative, the
agent switches before writing anything.

**Unshipped types.** A recipe that needs a type this build does not ship uses its "Until then" line, and the agent
says the better type is coming only if the user asks why. The build drops lines for unshipped types (B.4), so the
agent never offers a type the user cannot open.

### A.2 Recipe format

Each recipe in `reference/recipes-*.md` has the same fields, in this order, so the agent can scan:

- **They say**: two or three typical phrasings.
- **Make**: the type(s), and the one line to say.
- **Layout**: files, viewports, marks.
- **They can then**: what the user moves and edits by hand.
- **Way out**: Export, Present, Hand off.
- **Ask first**: one round, 3 to 5 questions, each with a **bold default**.
- **Not**: when this recipe is the wrong one, and the alternative.
- **Uses**: a machine line, `Uses: canvas, pdf` (B.5 tests it).

### A.3 The 30 recipes

Grouped by doc: R1 to R15 go in `reference/recipes-make.md` (things that ship as visuals), R16 to R30 in
`reference/recipes-plan.md` (thinking, planning, numbers, handoff). Written here in spec wording; the rules author
writes the final wording (Appendix 2 settles the tone for R1 to R6).

#### Websites and screens

**R1 Landing page.** They say: "a landing page for X", "a homepage". Make: page. Layout: `index.html`, viewports from
the project else Laptop 1280×800 and Phone 390×844; one responsive file. They can then: edit text and tweaks today;
with Phase 4 C-5, move and restyle elements. Way out: Export ZIP or single HTML, Pictures, PDF; Hand off when done.
Ask first: audience and the one action (**sign up**), sections (**hero, proof, features, pricing, FAQ**), look
(**from the project**, else 2 to 3 named directions), real copy and pictures (**placeholders marked as slots**).
Not: three alternative heroes to compare → canvas with a row (R4). Uses: page, zip, html, png, pdf, handoff.

**R2 Website with several pages.** They say: "our marketing site", "home, pricing, about and blog". Make: canvas, one
screen per site page, each its own row, at Laptop and Phone. Layout: `screens/home.html` ...; links between them with
`data-dc-goto` or relative `<a>`; a shared `tokens.css`. They can then: click through in Play; edit text; Phase 4: move,
restyle, set destinations. Way out: Pictures, PDF, Hand off. Ask first: pages (**home, pricing, about, contact**),
viewports (**Laptop and Phone**), look. Not: a sitemap or IA discussion first → whiteboard (R18 shape) then the
canvas, linked. Uses: canvas, png, pdf, handoff.

**R3 App flow.** They say: "the onboarding flow", "sign up to first project", "checkout". Make: canvas with a flow.
Layout: one screen per step, `"flow": "Onboarding"` on each in order, one shared viewport (Phone 390×844 for a mobile
app); the wall numbers them, so titles carry no numbers; screens linked in order. They can then: Play it as a
click-through; Present it; comment per step. Way out: Present, PDF, Hand off (one picture per step per size). Ask
first: platform (**phone**), steps (**proposed list**), the states to show (**empty and error on the key step**), look.
Not: a journey across channels with feelings and pain points → whiteboard journey (R20). Uses: canvas, present, pdf,
handoff.

**R4 Compare directions.** They say: "show me three takes on the home page", "try a bolder version of pricing". Make:
canvas. Layout: new screens side by side in `"row": "Home"` (`home-a`, `home-b`, `home-c`) when nothing exists yet;
directions (`"direction": { "of": "pricing", "letter": "A", "name": "Bold" }`, 2 to 4) when the user will keep one
version of a screen that already exists. They can then: Keep one direction with one click; compare side by side. Way
out: Hand off warns about screens that still have directions. Ask first: how many (**3**), what varies (**layout and
type, same content**). Not: separate design folders, unless asked; DirectionPick only chooses between separate
folders. Uses: canvas.

**R5 Wireframes.** They say: "rough wireframes", "low fi first". Make: canvas, greyscale, the `technical-mono` or a plain
look, one screen per page or step, same marks as R2/R3. Until whiteboards ship this is the only option; once they do,
offer a whiteboard when the user wants to sketch boxes and move them by hand. Way out: Pictures, PDF. Ask first:
screens (**proposed**), fidelity (**grey boxes with real labels**). Not: lorem ipsum, ever. Uses: canvas, png, pdf.

#### Social, ads and marketing visuals

**R6 Instagram carousel.** They say: "an Instagram carousel about X", "10 slides for IG". Make: canvas, the slides as
one flow. One line: "I'll make a canvas with the N slides in one numbered row, each 1080 by 1350, so each exports as
its own picture. A whiteboard works too if you'd rather move every piece yourself." Layout: one viewport
`{ "id": "post", "label": "Instagram 4:5", "width": 1080, "height": 1350 }` (or 1080×1080 when the user says square);
one screen per slide `slide-1` ... in `"flow": "Carousel"` so the wall numbers them; each screen exactly one slide tall
with no scroll; the shared look in `tokens.css`; the cover slide carries the hook, the last one the call to action;
text at least 32 px (read on a phone). More than 12 slides: two flows, "Carousel 1 to 12" and "Carousel 13 to 20",
until the cap question (Q1) is answered. A seamless swipe (a shape crossing a slide edge): draw each part on its own
screen at matching offsets and look at the row (`dc look <slug> flow:Carousel`) to see the seams. They can then: edit
text today; Phase 4 C-5: move, resize and restyle each element, swap pictures into slots. Whiteboard alternative
(once shipped): one section per slide with the matching preset (`4:5` portrait, `1:1` square, `9:16` story), side by
side left to right; every item moves freely; export each section as a PNG. Way out: Export, Pictures, 1x (exactly 1080×1350). Ask first: slide count (**7**), size
(**4:5 portrait**), the hook and the call to action (**proposed**), brand (**the project's system**, else 2 directions),
pictures (**slots the user fills**). Not: one tall page cut into slices. Uses: canvas, whiteboard, png.

**R7 LinkedIn carousel (document post).** They say: "a LinkedIn carousel", "a PDF carousel". Make: canvas as R6, one
flow, viewport 1080×1350 (or 1080×1080). Way out: Export, PDF, Visible area: one PDF page per slide, which is the file
LinkedIn takes. Ask first: as R6 plus **PDF** as the output. Not: a PPTX unless asked. Uses: canvas, pdf.

**R8 Social post or ad set in several sizes.** They say: "an ad in all the sizes", "a post for Instagram, LinkedIn and
X". Make: canvas; one screen per concept, rendered at every size. Layout: viewports for each placement (Square
1080×1080, Portrait 1080×1350, Story 1080×1920, Link 1200×628); one responsive file per concept that reflows per size;
concepts to compare in `"row": "Concepts"`. They can then: see every concept at every size on one wall. Way out:
Pictures at 1x, one PNG per screen per size. Ask first: placements (**square, portrait, story**), concepts (**3**),
the offer and call to action. Not: one file per size (`ad-square.html`): that breaks "one responsive file". Uses:
canvas, png.

**R9 Story or reel cover.** They say: "an IG story", "a reel cover", "TikTok cover". Make: canvas, viewport Story
1080×1920, one screen per frame in a flow when it is a sequence; keep text inside the middle 1080×1420 (the app's
bars cover the rest). Way out: Pictures. Ask first: frames (**1**), the safe area (**apply it**). Uses: canvas, png.

**R10 Marketing campaign kit.** They say: "a launch campaign", "everything for the launch". Make: three items, linked:
a whiteboard for the plan (channels, dates, owners), a design system if the brand has none (`/design-system`), and a
canvas for the assets with one row per channel ("Email", "Social", "Ads") linked to the system. One line names all
three and offers to start with the canvas alone. Until whiteboards ship: the plan is a page. Way out: Pictures per
channel, PDF for review. Ask first: channels (**email, social, ads**), the date, brand source. Not: everything on one
canvas with plan stickies between screens: the plan belongs where it can be moved. Uses: whiteboard, system, canvas,
png, pdf.

#### Decks, print and email

**R11 Pitch deck.** They say: "a pitch deck", "slides for the board meeting". Make: canvas as a deck (the Phase 3
deck rule: viewport `slide` 1920×1080, one screen per slide in order, exactly one slide tall, text 24 px and up, body
36 px and up, one idea per slide). They can then: Present full screen with pins; reorder screens. Way out: Present,
Slides (PPTX, one picture per slide, notes from each screen's description), PDF. Ask first: audience and the ask
(**investors, the raise**), slide list (**10: problem, solution, market, product, traction, model, team, competition,
plan, ask**), look. Not: editable PowerPoint shapes: PPTX slides are pictures (owner decision 2026-12-19). Uses:
canvas, present, pptx, pdf.

**R12 Deck with real numbers.** They say: "the quarterly review deck with our numbers". Make: a data page for the
numbers (R25) and a deck canvas (R11); the deck shows parts of the data page with `<img data-dc-part="<slug>#<part>">`
(data spec §12 item 12), so the numbers stay true. Until data pages ship: a deck with each number's source named in
the screen description. Uses: data, canvas, present, pptx.

**R13 Poster, flyer, print.** They say: "a poster for the event", "an A4 flyer", "a menu". Make: page with one print
viewport (A4 794×1123, A3, Letter; Phase 4 C-4 adds print sizes with page breaks), or a canvas when there are several
pieces or sizes. Look: the `poster-print` preset when nothing settles it. Way out: PDF (page size equals the
artboard). Ask first: size (**A4 portrait**), the one message, date and place, print or screen (**print: 3 mm of
background past the edge is a printer's job, so keep text 10 mm inside**). Uses: page, canvas, pdf.

**R14 Email.** They say: "a newsletter", "the welcome email", "an onboarding email series". Make: page at Email
600×900 and Phone 390×844 for one email; a canvas for a series, one screen per email in `"flow": "Onboarding emails"`.
Say plainly that this designs the email and the coding chat turns it into email-client HTML at handoff. Way out:
Pictures for review, Hand off. Ask first: emails (**1**, or the series list), the one action, brand. Not: tables and
inline styles for email clients in the design itself. Uses: page, canvas, handoff, png.

#### Motion

**R15 Motion storyboard or animated explainer.** They say: "a 30 second explainer", "an animated intro", "a storyboard
for the promo video". There is no motion type yet (candidate future type, Q3). Make today: canvas storyboard: one
screen per shot at the video's frame size (`slide` 1920×1080 or Story 1080×1920) in `"flow": "Storyboard"`; each
screen's description holds the shot's length, the movement, the transition and the voice-over line; motion that can be
shown is real CSS animation inside the screen (it plays in Play mode and Present; it respects
`prefers-reduced-motion`). Plan the story first on a whiteboard (once shipped) when the user is still finding it. They
can then: Present the storyboard; Play each shot. Way out: PDF storyboard (one page per shot), Slides with the
descriptions as notes. Ask first: length (**30 s**), frame size (**16:9**), shots (**proposed, about one per 3 s**),
voice-over (**yes, written by me**). Not: claiming a video file. Look with `dc look <slug> shot-3 --frames 0,500,1000`
to see the motion. Uses: canvas, whiteboard, present, pdf, pptx.

**R15b UI animation (inside R3).** A loading button, a transition between two screens: the states as a row
(`"row": "Pay button"`: idle, pressed, loading, done), the motion in the screen's CSS, seen with `dc look --frames`.
(Counted with R15.)

#### Thinking and planning (`recipes-plan.md`)

**R16 Mind map.** They say: "a mind map of X", "map out the topics". Make: whiteboard, one mind map written as a tree
without positions (Design Chamber lays it out). Until then: a page with the map as an inline SVG drawn from a nested
list; say it can't be rearranged by hand yet. They can then: Tab and Enter to grow it, drag branches, collapse,
switch layout (right, both sides, org chart). Way out: PNG, PDF, SVG, Copy as outline. Ask first: the centre topic,
depth (**3 levels**), layout (**both sides**). Uses: whiteboard, page, png, pdf.

**R17 Brainstorm.** They say: "brainstorm names", "ideas for the campaign". Make: whiteboard from the Brainstorm
template (a question, three idea sections, a parked area), the agent's ideas as stickies, a few per section. They
can then: add stickies, vote, cluster. Way out: PDF, PNG. Ask first: the question, the sections (**template's**),
ideas to seed (**8**). Uses: whiteboard, pdf, png.

**R18 Retro.** They say: "a retro board", "sprint retro". Make: whiteboard, Retro template (went well, didn't go well,
actions, dot voting). Seed only when the user gives notes; otherwise leave it empty with clear headings. Uses:
whiteboard.

**R19 Integration or architecture plan.** They say: "how our systems connect", "the Stripe and HubSpot integration",
"an architecture diagram". Make: whiteboard: one section per system or boundary, shapes for services, connectors
labelled with what flows (event, API, direction), a legend; read the project's code and config first and name the
sources in the reply. Until then: a page with an inline SVG diagram. They can then: move boxes, reroute, add notes;
Present one section at a time. Way out: PDF, SVG, PNG; Hand off is not for diagrams (link the board in the coding
chat instead). Ask first: scope (**the systems I found in the repo**), detail (**services and data flows, no
infrastructure**), the question it must answer. Not: Mermaid in a page when the user wants to rearrange it. Uses:
whiteboard, page, pdf, png.

**R20 User journey map.** They say: "a journey map for new customers". Make: whiteboard, the User journey template
(stages across, rows for actions, thoughts, feelings, pain points, ideas); link a card to the canvas flow (R3) for the
screens of the journey. Uses: whiteboard, canvas.

**R21 Sitemap or org chart.** They say: "a sitemap", "our team structure". Make: whiteboard, mind map in org chart
(down) layout. Until then: page with SVG. Uses: whiteboard, page.

**R22 Roadmap.** They say: "a product roadmap", "now, next, later". Make: whiteboard, Roadmap template (Now, Next, Later
by quarter), one sticky or card per item, colour by theme with a legend. If the roadmap lives in a tracker the agent
can read, say the board is a snapshot and offer to refresh it on request. Way out: PDF, PNG, Present by section. Ask
first: horizon (**3 quarters**), themes, source (**the tracker I can see, else your list**). Uses: whiteboard, pdf.

**R23 Timeline or launch plan.** They say: "a launch timeline", "the project plan to March". Make: whiteboard,
Timeline template (a dated line, milestones, owners). A page when the user wants a polished one-pager for others.
Uses: whiteboard, page, pdf.

**R24 Kanban, 2 by 2, SWOT.** Make: whiteboard with that template. Uses: whiteboard.

#### Numbers

**R25 Live KPI dashboard.** They say: "a dashboard of our signups", "weekly KPIs from the database". Make: data page.
One line: "I'll make a data page, so every number traces back to its rows and refreshes on your click." Layout:
datasets from the files or the approved query; headline numbers, 2 to 4 charts, a table; a one-line summary per
chart, written with placeholders, never typed numbers. They can then: trace any number, filter, switch Dashboard and
Story, hide and move parts. Way out: PNG, PDF, CSV, snapshot; Present on the story. Ask first: the question it
answers, the source (**the file you gave / the tool I can see**), range (**last 6 months**), refresh (**on your
click**). Never ask for a password. Not: numbers typed into HTML. Until data pages ship: a page built from the given
file, each number with its source and date in the text. Uses: data, page, png, pdf.

**R26 Monthly report or data story.** They say: "the monthly report", "walk the board through the numbers". Make: data
page with a story (steps, one or two parts each). Way out: Present on the story, PDF. Uses: data, present, pdf.

**R27 A product's dashboard screen.** They say: "design the analytics screen for our app", "an admin dashboard UI".
Make: canvas (the `data-dense-dashboard` preset when nothing settles the look), sample numbers that look real and are
marked as sample. One line: "This is a design of your app's screen, so it's a canvas with sample numbers. For your real
numbers, a data page is the better fit." Uses: canvas, handoff.

#### Systems, references and handoff

**R28 Brand or design system.** They say: "our brand guidelines", "a design system for the app". Make: design system
with `/design-system` (or the design-system-builder skill); then link designs to it. A brand book PDF is the system's
board exported, not a separate page. Uses: system.

**R29 Make it look like this.** They say: "like stripe.com", "match this screenshot", "use our app's look". Make: the
type the job needs; the look comes from references (`references/`; the user captures a URL, the agent never does) or
from the project (its system or design files first). Never copy a reference's text, logo or pictures unless its note
says so. Uses: references, page, canvas.

**R30 Hand off to developers.** They say: "it's done, build it", "give this to the dev". Make: nothing new; offer Hand
off in the viewer; write `INTERACTIONS.md` for what a link can't show; keep one direction per screen first. Uses:
handoff.

### A.4 Combining types

| Job | Combination | Linked by |
|---|---|---|
| Find the story, then design it | whiteboard plan → canvas screens | link card on the board next to the section it came from (whiteboard spec), link card on the wall (Phase 4 C-7) |
| Design with true numbers | data page → parts shown in a canvas or deck | `data-dc-part` pictures (data technical AD-D18) |
| Campaign | whiteboard plan + system + canvas assets | link cards; the canvas links the system |
| Journey and screens | whiteboard journey + canvas flow | link card per stage |
| Report deck | data page story + deck canvas | `data-dc-part` |

Rule: one item per job, each in its own folder, each listed in the reply with a DesignCard. The agent asks before
making more than two items in one turn ("I'd make three things: ... Start with all three, or just the canvas?").

### A.5 When not to use a type (the common wrong picks)

- A tall page made of board-like sections → a canvas with one screen per board (existing rule, §5).
- A deck as one long page → canvas with the slide viewport.
- A carousel as one wide page sliced later → one screen per slide.
- A per-size copy of a screen (`home-phone.html`) → one responsive file, several viewports.
- A diagram as screenshots of another tool → whiteboard items (or SVG in a page until then).
- Real numbers typed into HTML → data page.
- A design system inside a design folder → `/design-system`.
- Plan stickies between screens on a canvas wall → a whiteboard, unless they are short notes about those screens
  (Phase 4 C-2 notes).

---

## B. Per-type skill instructions

### B.1 What ships where

| Piece | Holds | Read when |
|---|---|---|
| `SKILL.md` | core rules, the chooser (Appendix 1), one pointer per type | every design task (the skill loads) |
| `reference/choose.md` | A.1, A.4, A.5, the one-line rule, an index of the recipes by keyword | before a new design |
| `reference/recipes-make.md` | R1 to R15 | when the job is a visual |
| `reference/recipes-plan.md` | R16 to R30 | when the job is planning, numbers, systems, handoff |
| `reference/page.md`, `canvas.md`, `system.md`, `whiteboard.md`, `data.md` | the type's full guidance, outline B.2 | before the first file of that type |
| `reference/ways-out.md` (exists) | exports, decks, references, handoff, examples; gains a "by type" table of exports | when the user asks for a way out |
| `reference/questions.md`, `design-practice.md` (exist) | as today | as today |
| `reference/see.md` | how to look: `design_check`, `design_look`, `dc look` targets per type (C.3) | before saying done |
| `examples/` (exists) | `page-landing`, `canvas-flow`, `deck`; adds `canvas-carousel` (PB-6); `whiteboard-mindmap` and `data-kpi` ship with their types | when the recipe names one |

Rules sources (rules author's lane), one folder for every type doc so the build has one rule:
`rules/reference/<name>.md` → `reference/<name>.md`. Existing sources stay where they are and keep their build path
(`DESIGN-RULES.md` §4, `QUESTIONS.md`, `WAYS-OUT.md`). Amendment: the data technical doc's `rules/DATA.md` becomes
`rules/reference/data.md` (§E; adopted by the data technical design, §12.1).

### B.2 The outline every type doc follows

The build checks the headings (B.5). Exact headings, in order:

1. `# <Type name>`: two sentences on what it is and what the user does with it.
2. `## When to use it`: three to six bullets; then "Not for:" with the alternative for each.
3. `## Files`: the contract cheat sheet: the folder tree, the marker file (`design.json` or `artifact.json`), the
   content files, a minimal valid example (under 40 lines), what Design Chamber writes and the agent never touches
   (`layout.json`, `.chamber/`, `.versions/`, `handoff/`, `live.json`), the four forbidden top-level names for an
   `artifact-json` type (contract A.1).
4. `## Write order`: numbered.
5. `## Layout`: the type's own layout rules (canvas: rows, flows, directions, walls, notes; whiteboard: pages,
   sections, positions optional, mind maps as trees, templates by name; data: parts, story; page: sections and
   viewports; system: areas).
6. `## What the user owns`: hand edits, positions, locked items, notes the user edited, saved rows; "re-read before
   you change it".
7. `## Worked example`: one or two short examples tied to recipes, and the `examples/` folder name when there is one.
8. `## Common mistakes`: 6 to 10 lines, each "Wrong: ... Do: ...".
9. `## See it`: which pictures the check makes for this type and the `dc look` targets (C.3), with one sample command.
10. `## Before you say done`: a checklist of 6 to 10 ticks, the last always "You looked at the pictures, and your
    reply says in one line what you made and how it is laid out."

Per-type contents beyond the outline:

| Doc | Moves in from | Adds |
|---|---|---|
| `page.md` | the page half of the old workflow bullet | sections, long pages (when to split into a canvas), print and email sizes, Full width |
| `canvas.md` | DESIGN-RULES new **§7 Canvas layout** (options, wall layout, tweaks, deck sentence), library §K walls paragraph and picture slots line | walls, notes, sizes (C-4), hand styling and what it writes, link cards, social and deck viewports table |
| `system.md` | nothing (the builder skill has the depth) | when a design links a system, what the copy-on-link folder is, "never edit `system/`", pointer to `/design-system` and the builder skill's reference docs |
| `whiteboard.md` | whiteboard technical §14 text | outline headings, social section presets, recipes R16 to R24 by template name |
| `data.md` | data technical §12 items 1 to 14 | outline headings, R25 to R27 |
| `see.md` | the wall-picture paragraph of "Check your work" stays in SKILL.md | the `dc look` grammar and per-type targets |

### B.3 Byte budget (from the real constants)

**Constants after this design** (PB-0 changes one, the rest stay):

| Constant | Today | After | Where |
|---|---|---|---|
| `BUNDLED_SKILL_TEXT_MAX` | 20,000 | 20,000 | `skill-doc.ts:19` |
| `SKILL_REFERENCE_DOC_MAX` | 12,000 | 12,000 | `skill-doc.ts:25` |
| `SKILL_REFERENCE_TOTAL_MAX` | 40,000 | **90,000** | `skill-doc.ts:26`. Reference docs load on demand (one to three per task), so the total guards against runaway, not context. Precedent: `SYSTEM_REFERENCE_TOTAL_MAX` 80,000 (`limits.ts:577`). |
| `SKILL_DESCRIPTION_MAX` | 1,024 | 1,024 | `limits.ts:251` |
| `SERVICE_INSTRUCTIONS_MAX` (SDK) | 4,096 | 4,096 | SDK |
| `GUIDE_TEXT_MAX` | 8,000 | 8,000 | `limits.ts:248` |
| `EXAMPLE_BYTES_MAX` | 150 KB | 150 KB | `limits.ts:792` |
| new `SKILL_CHOOSER_MAX` | | **1,750** | `skill-doc.ts`; the chooser section with every type shipped |
| new `SKILL_SELF_BUDGET` | | **19,000** | `skill-doc.ts`; a test asserts SKILL.md ≤ this, so 1,000 stays free for fixes; the build cap stays 20,000 |

**SKILL.md, measured today and planned** (characters):

| Change | Delta | Running |
|---|---|---|
| Today (measured) | | 19,547 |
| Rules author moves options, wall layout, tweaks and the deck sentence from §5 into a new `## 7. Canvas layout`; the skill ships §7 as `reference/canvas.md` with a 230-character pointer (same mechanism as §4) | about -1,850 | 17,697 |
| Rules author removes from §5 the six bullets `renderingSection()` already says, keeping three unique clauses (compress images and give `<img>` width and height; no frameworks or build step; one responsive file) in one short bullet | about -1,000 | 16,697 |
| The workflow bullet "A page is one index.html ... Make a canvas when ..." becomes "Pick the type with the chooser above." | about -180 | 16,517 |
| Chooser section (Appendix 1, all types shipped) | +1,700 | 18,217 |
| Description widened (B.6, measured) | +150 | 18,367 |
| Tool lines: `design_look`, `/board`, `/data` | +250 | 18,617 |
| Library §K Types list | 0: merged into the chooser's type lines | 18,617 |
| Library §K walls paragraph and picture slots | 0: in `canvas.md` | 18,617 |
| Data technical §12 skill paragraph (300) and whiteboard §14 Types line (200) | 0: merged into the chooser's type lines and the docs | 18,617 |
| **Planned total** | | **about 18,620** (≤ 19,000 self budget; about 1,380 under the cap) |

With no Phase 4 type shipped, the chooser drops the whiteboard and data lines and adds two fallback lines, about
1,200 characters, so the total is about 18,130.

**Reference docs** (each ≤ 12,000; target sizes the rules author writes to):

| Doc | Target | Status |
|---|---|---|
| `design-practice.md` | 3,326 | exists |
| `questions.md` | 4,296 → 4,600 (adds "ask about the type only when two fit equally") | exists |
| `ways-out.md` | 2,866 → 4,500 (exports by type table) | exists |
| `choose.md` | ≤ 5,000 | new, PB-1 |
| `recipes-make.md` | ≤ 11,500 | new, PB-1 |
| `recipes-plan.md` | ≤ 11,500 (lines for unshipped types filtered) | new, PB-1 |
| `page.md` | ≤ 5,000 | new, PB-1 |
| `canvas.md` | ≤ 9,500 | new, PB-1 (moved §7 plus §K) |
| `system.md` | ≤ 3,500 | new, PB-1 |
| `see.md` | ≤ 3,500 | new, PB-1 after PB-3's grammar |
| `whiteboard.md` | ≤ 11,500; **10,211 measured** (whiteboard technical §14.4: the ten-heading B.2 outline, four worked examples) | WP-W1-G, ships when whiteboard ships |
| `data.md` | ≤ 10,000; **9,675 measured** (data technical §12.3), **7,174** in a build without live sources (`[data-web]` and `[data-agent]` lines dropped) | WP-D1f, ships when data ships |
| **Total, everything shipped** | **about 83,100** at the targets above (data.md at 9,675); **about 81,800** with whiteboard.md at its measured 10,211; about 79,300 with that and no live data sources (**this is the Phase 4 total**: live data moved to Phase 5 on 2026-12-21) | ≤ 90,000 |

### B.4 How the build makes it (backend, PB-2)

- `SKILL_REFERENCE_DOCS` becomes a function of the shipped types: the fixed docs always, `whiteboard.md` and
  `data.md` only when `ARTIFACT_TYPES` marks them `shipped` (library technical A.8). A doc for an unshipped type is
  not copied, and SKILL.md never names it.
- **Line filter** (pure, `src/shared/agent/type-filter.ts`, new): in `rules/CHOOSER.md` and every
  `rules/reference/*.md`, a line starting `[whiteboard] ` or `[data] ` ships only when that type ships; `[!whiteboard] `
  and `[!data] ` only when it does not; the marker is removed. A recipe whose heading line carries a marker is dropped
  whole (up to the next `**R` heading or `#` heading).
- **Data source markers** (data technical A12): two more markers from a closed list, `[data-web] ` (kept when
  `DATA_SOURCE_KINDS_SHIPPED` in `src/shared/data/types.ts` holds `web`, slice D4) and `[data-agent] ` (kept when it
  holds `agent`, slice D5). Same rule: at the start of a line, one space after, removed when kept. No `[!data-web]`
  form. A build where data is unshipped drops these lines with the rest of data.md. They exist so the guide never
  describes a data source the build cannot run; only data.md uses them today.
- Any marker outside the closed list (`whiteboard`, `data`, `data-web`, `data-agent`, and `!` before the first two)
  fails the build with one sentence.
- **Heading split** generalised: `splitDesignRules` today moves `## 4. Design best practices`; a table of
  `{ heading, doc, pointer }` moves `## 4.` to `design-practice.md` and `## 7. Canvas layout` to the head of
  `canvas.md` (the rest of `canvas.md` comes from `rules/reference/canvas.md`). RULES.md and the `/design` attachment
  keep DESIGN-RULES.md whole (they have no cap problem), so a canvas agent with RULES.md loses nothing.
- **The chooser** is `rules/CHOOSER.md` (rules author), filtered, inserted after "What you can do" as
  `## Pick the type first`. Its filtered length is capped by `SKILL_CHOOSER_MAX`.
- Every doc passes today's checks (name pattern, size, em dash) plus B.5.

**Exact pointer texts** (each ends a line; the rules author may not shorten the file names):

- §4 (exists): "In reference/design-practice.md next to this file: hierarchy, type, spacing, colour and contrast,
  layout, responsive, states, accessibility, motion, real content and character. Read it before your first screen."
- §7 (new): `## 7. Canvas layout` + "In reference/canvas.md next to this file: rows, flows and directions, walls and
  notes, tweaks, decks, sizes and what the user arranges by hand. Read it before you write a canvas's design.json."
- Chooser type lines: each ends "Read reference/<type>.md." (Appendix 1).
- Chooser last line: "Read reference/choose.md for 30 worked examples before a new design."
- Check section, one added sentence: "To see one screen, wall, section or part up close, use design_look or
  dc look; reference/see.md has the targets."

### B.5 Tests (backend, PB-2; all can fail)

| Test | Asserts | Mutation that must turn it red |
|---|---|---|
| `test/agent/playbook-docs.test.ts` | every shipped type has `reference/<type>.md`; each has the ten outline headings in order | delete `## Common mistakes` from `page.md` |
| same | every doc ≤ 12,000, all ≤ 90,000, no em dash (U+2014) | add one em dash |
| same | every `Uses:` line names only known words: type ids from `ARTIFACT_TYPES` plus `zip, html, png, pdf, pptx, present, handoff, references, wall` | write `Uses: motion` |
| same | with whiteboard unshipped, no shipped doc and no SKILL.md line names `whiteboard` except inside "Until" lines, and every recipe that `Uses` an unshipped type has an `[!type]` line | drop R16's "Until then" line |
| same | every `examples/<name>` a doc names exists in `rules/examples/` | rename `canvas-carousel` |
| same | every `reference/<x>.md` a doc or SKILL.md names is shipped | point at `reference/motion.md` |
| `test/agent/type-filter.test.ts` | the filter keeps, drops and unmarks lines and whole recipes; `[data-web]` and `[data-agent]` follow `DATA_SOURCE_KINDS_SHIPPED` (web only: agent lines gone; neither: both gone); `[!data-web]` and an unknown marker throw | treat `[!data]` as `[data]`; keep `[data-agent]` lines when only `web` ships |
| `test/agent/skill-doc.test.ts` (extend) | SKILL.md ≤ `SKILL_SELF_BUDGET` with everything shipped and with nothing shipped; chooser ≤ `SKILL_CHOOSER_MAX`; the §7 pointer present and `canvas.md` starts with §7's text | inline §7 again |
| `test/build-skill.test.ts` (extend) | a fixture with an over-cap `recipes-make.md` or a missing outline heading fails the build with its sentence | |
| recipe count | `recipes-make.md` + `recipes-plan.md` hold at least 25 `**R` recipes with all seven fields | delete the "Ask first" field of one |

### B.6 How a skill-only agent finds each piece

An agent with no slash command and no Design Chamber note still gets the skill when its description matches, then
reads the chooser in SKILL.md, then the docs by relative path "next to this file". Three changes make that work for
every type:

1. **Description** (`guide.ts:28-31`, backend; ≤ 1,024; 472 measured, +150 on today's 322):
   "Use when the user asks for a design, mockup, wireframe, UI screen, landing page, website, prototype, design canvas,
   deck, carousel, social post, ad, poster, email, storyboard, mind map, whiteboard, diagram, roadmap or dashboard,
   wants something to look like their app, or mentions Design Chamber, the Designs folder, a design system or their
   pins. Covers which type to make, where it goes, following the project, and design_list, design_read, design_check
   and design_look."
   ("mind map", "whiteboard", "diagram", "roadmap" stay even when whiteboards are not shipped: the chooser's fallback
   line then makes a page, which is still the right skill.)
2. **Instructions note** (`instructions.ts`, backend; +about 230, to about 1,190 of 4,096), one line after "Load the
   design-chamber skill first": "Pick the type before you write: a page, a canvas, a design system[, a whiteboard][,
   a data page]. The skill's chooser and reference/choose.md say which fits the job."
3. **`<root>/AGENTS.md`** (`guide.ts`, backend): the Types list (library §K, now the chooser's type lines without the
   "Read reference" tails) plus "The design-chamber skill's reference/choose.md has worked examples." About +700, to
   about 7,600 of 8,000. If a later change passes 7,800, the guide's checks paragraph moves first (it is also in the
   skill).

### B.7 Slash commands (recommendation; the names are the owner's call, Q4)

| Command | Today or planned | Recommendation |
|---|---|---|
| `/design <brief>` | canvas | keep. The attachment gains one line: "If this brief fits another type better (a page, a whiteboard, a data page), say so in one line and offer it before you start." So `/design a mind map of our Q3 goals` gets a one-line offer of a whiteboard. |
| `/page <brief>` | page | keep, same line. |
| `/design-system` | system | keep. |
| `/data <brief>` | data technical §12 | ship it as specified. |
| `/board <brief>` | owner accepted (whiteboard technical line 43, §14.3) | ships with W1. Its attached text names `reference/whiteboard.md`, the same file the chooser's whiteboard line points at; whiteboard technical §14.1 quotes both chooser lines from Appendix 1 word for word (checked). The skill is named `design-chamber`, so no clash with the build check (`build-skill.mjs:100-106`). |
| `/make <brief>` (chooser only) | not built | **not recommended**: the skill and the one-line rule already choose; a fifth command adds a choice to the user's menu for no new power. |

### B.8 The instructions note size

Today about 953 characters with a typical root and the check command (measured); after B.6 item 2 about 1,190; the
cap is 4,096. `buildInstructions` already drops the check-command clause, then the reference folder, on a very long
root (`instructions.ts:70-79`); the new line drops before both (it is the least needed: the skill has it). Test: a
512-character root still yields a note ≤ 4,096 with the designs folder path whole.

---

## C. Agent visibility parity

### C.1 How the agent sees anything today

- `design_check` (plugin, `src/plugin/check-tool.ts`) or `dc check <slug>` (`src/cli/dc.ts`): renders offline in
  headless Chrome, writes PNGs under `<design>/.chamber/check/<run>/`, prints their paths and the findings. The
  agent opens a PNG with its own file read tool. A model that reads images scales any picture larger than about
  1,600 px on its long side down before it sees it, so a 4,096 px wall picture reaches the model at about 40%.
- `dc check --system <id>` (`dc.ts:63-119`): board overviews and 900 px tiles at two widths, dark too, and system
  screens.
- `design_read` / `dc read`: text only (pins, open state, hand edits, last check).
- References and handoff pictures are files the agent can open: `references/` (including URL captures, PNG), and
  `handoff/` pictures (Phase 3 D14).

### C.2 The matrix

Columns: **Sees** = how the agent sees it today; **Caps**; **Findings**; **Gap**; **Closed by**. "Look" means the new
`dc look` / `design_look` (C.3).

| Type | Sub-surface | Sees (today, file:line) | Caps | Findings | Gap | Closed by |
|---|---|---|---|---|---|---|
| Page | each design viewport, top of page | per-viewport PNG slices (`render.ts:624`) | 4 slices of one viewport height each; 24 artboards a run (`engine.ts:203`) | overflow, cut-off text, contrast, alt, labels, script errors, blocked requests | none | n/a |
| Page | below 4 viewport heights | not pictured | `CHECK_SLICES_MAX` 4 | measured anyway (`screen-tall` at 6×) | a long landing page's lower half is never seen | **PB-3** look `page --from <px>` tiles |
| Page | the user's own width (Full width view) | not pictured | n/a | n/a | the page at 1,600 or 1,920 is never seen | **PB-3** look `--width <px>` (320 to 1,920) |
| Page | dark scheme (`prefers-color-scheme`) | designs are drawn light only (`render.ts:257`) | n/a | n/a | a design's dark styles are never seen | **PB-3** look `--scheme dark` |
| Page, canvas | motion (CSS and Web Animations) | first paint only | n/a | n/a | the agent cannot see an animation it wrote | **PB-3** look `--frames 0,300,600` |
| Page, canvas | one element close up | only inside a full artboard PNG | n/a | findings name a selector | a small control is a few pixels in a phone slice | **PB-3** look `--element "<selector>"` |
| Canvas | each screen at each viewport | per-artboard PNGs | 24 artboards a run; tool takes ≤ 16 screens (`check-tool.ts:145`) | as page, plus flow and row findings | none for small canvases | n/a |
| Canvas | more than 24 artboards (walls up to 40 screens, 120 per canvas) | the first 24; the rest a `render-skipped` finding | 24 | skipped count | the agent never sees most of a big canvas in one run | **PB-3** `dc check --wall <id>` and `--from-screen <id>` batches; library technical §O keeps 24 per run |
| Canvas | the whole wall | `wall.png` (`wall-picture.ts:38-47`, `engine.ts:297-307`) | scale ≤ 0.3, ≤ 4,096 a side, 8 MP | "labels are small" line | layout yes, content no: titles and text are unreadable after the model's downscale | **PB-3** look `row:<name>`, `flow:<name>`, `wall` overview with a row list |
| Canvas | the user's arranged layout, notes, stickies, arrows (Phase 4 C-1, C-2) | not yet | n/a | n/a | the picture shows the agent's rows, not what the user arranged | **WP-C1a** arranged `wall.png`; **WP-C2** notes as glyph text |
| Canvas | each wall (Phase 4 C-3) | not yet | n/a | n/a | one picture for all walls | **WP-C3** `wall-<id>.png`; look `wall:<id>` (**PB-3**) |
| Canvas | a board the user dragged to a responsive width (C-4) | not pictured (check uses design viewports) | n/a | n/a | "Home · 1104 wide" never seen | **WP-C4** acceptance gains "check renders arranged widths as extra artboards within the 24"; look `--width` (**PB-3**) |
| Canvas | print sizes with page breaks (C-4) | not yet | n/a | n/a | page breaks unseen | **WP-C4**: print artboards pictured one PNG per print page |
| Canvas | directions | rendered like any screen; `wall.png` from `NO_CHOICES` plans (`engine.ts:297`) | as canvas | direction findings | none | n/a |
| Canvas | link cards on a wall (C-7) | not yet | n/a | n/a | the card's target is a box | **WP-C7**: picture shows the card as a labelled box; the agent looks at the target item itself (look works on any slug) |
| Canvas | Present order and Play state | not pictured | n/a | n/a | low value: Present uses the same screens | not building (P.1) |
| Design system | each board area at two widths, dark | overviews plus tiles (`board-pictures.ts`, `limits.ts:519-543`) | 120 PNGs, 100 MP of tiles | board findings | an entry far down a huge area may only be in the overview | **PB-3** look `--system <id> components/<entry>` |
| Design system | system screens at their viewports | `system-run.ts:827` (light and dark twins) | as design check | design checks | none | n/a |
| Design system | a design's linked copy (`system/`) | via the design's own render | n/a | Phase 4 S-B A1 warnings (font, colour, spacing) | none | **WP-S-B** |
| Whiteboard | each board page | check: page overview (whiteboard technical AD-26), for layout only | ≤ 4,096 a side, 16 MP; 20 pages a run | parse, media, overlap, cut-off, far items, empty sections, connectors | a large page's overview is too small to read (and is scaled down again past 1,600 px before the agent sees it) | **WP-W1** detail pictures (next rows); **PB-4a** look `page:<id>` tiles at ≥ 0.5 scale |
| Whiteboard | each section and loose area | check: section and area pictures at scale ≥ 0.5 and ≤ 1,600 a side, tiled up to 4 (AD-26); images over 1,600 px would be scaled down before the agent sees them | 12 detail pictures per page (areas ≤ 4), 60 PNGs a run | as above | sections and areas past 12 a page | **WP-W1** (AD-26); **PB-4a** look `section:<id>` |
| Whiteboard | one item, a mind map branch, a group of items, any area | not pictured | n/a | n/a | can't zoom on one thing or an area | **PB-4a** look `item:<id>` (item box plus 200 units), `items:<id>,<id>,...` (≤ 50, their box plus 200 units), `region:<page id>:<x>,<y>,<w>,<h>` (board units) |
| Whiteboard | dark rendering (W-D5) | light only | n/a | n/a | low: exports default light | **PB-4a** look `--scheme dark` |
| Whiteboard | video, embeds | poster frame, last picture | as spec | n/a | none beyond spec | n/a |
| Data | dashboard at full 1,400 and beside the chat 400, page's scheme, plus the other scheme | not yet built (data technical AD-D20) | ≤ 21 pictures a run; sections ≤ 1,600 device px; ≤ 4 sections per view and width | static findings plus layout and contrast, `data-check-partial` for what was not pictured | until WP-D1g ships, the agent never sees a data page | **WP-D1g** (data technical): check pictures, one build, host-code render path |
| Data | story view, each step | not yet built | ≤ 12 steps (`DATA_CHECK_STORY_STEPS_MAX`) | as above | steps past 12; the story beside the chat | **WP-D1g** check pictures each step at full width; **PB-4b** look `story`, `step:<n>` at any look width |
| Data | phone width 390 | not a check picture (by decision, data technical A11) | n/a | layout computed at 390 in the static check | seen only on request | **PB-4b** look `--width 390` |
| Data | one part | not pictured | n/a | summary mismatch finding | unseen | **PB-4b** look `part:<id>`, on WP-D1g's functions |
| Data | a part embedded in a design (`data-dc-part`) | the design check renders the bundled picture | as design | as design | none | n/a |
| Ways out | PDF, PPTX, Pictures | the same renderer as the check | Phase 3 caps | n/a | none: the export draws what the check draws | n/a |
| Ways out | handoff bundle | files in `handoff/` the agent can open | Phase 3 caps | n/a | none | n/a |
| References | files and URL captures | the agent opens them | Phase 3 caps | n/a | none | n/a |
| Any | "this", what the user has open now | text from `design_read` (open state) | n/a | n/a | the agent has to rebuild the user's view from text | **PB-3** look `open` |

### C.3 `dc look`: one thing at a readable size

**Purpose.** A read-and-picture command. It never writes `check.json`, never changes the Checks badge, never lists
findings (it reports at most five "seen while drawing" lines: script errors, blocked requests). It exists so the
agent can see one screen, row, wall, section, part or element at a size a model can read.

**Usage** (added to `USAGE`, `report-text.ts:32`):

```
dc [--root <folder>] look <design> [<what>]... [--size <viewport id>] [--width <px>] [--from <px>]
                                    [--element <css selector>] [--frames <ms,ms,...>] [--scheme light|dark] [--json]
dc [--root <folder>] look --system <id> [<area>[/<entry id>] | screen:<id>]... [--width wide|narrow] [--scheme light|dark] [--json]
```

**Targets** (`<what>`; default: `page` for a page, `wall` for a canvas, the first board page for a whiteboard,
`dashboard` for a data page):

| Type | Target | Picture |
|---|---|---|
| page | `page` | full length at each viewport (or `--size`), tiled |
| canvas | `<screen id>` | that screen at each of its viewports (or `--size`), full length, tiled |
| canvas | `row:<name>`, `flow:<name>` | the row as on the wall, at the largest scale ≤ 1 that fits 1,600 px wide; under scale 0.5 it splits into several pictures of consecutive screens |
| canvas | `wall`, `wall:<wall id>` (after WP-C3) | an overview ≤ 1,600 px plus the printed list of rows and flows to look at next |
| any | `open` | what the user has open now (screen and viewport, board page, data view), from the same view file `dc read` uses |
| system | `<area>`, `<area>/<entry id>`, `screen:<id>` | the area or one entry at full size (tiles of 900 px bands), or a system screen |
| whiteboard (PB-4a) | `page:<id>`, `section:<id>`, `item:<id>`, `items:<id>,<id>,...` (≤ `BOARD_ANCHOR_IDS_MAX` 50), `region:<page id>:<x>,<y>,<w>,<h>` | at scale ≥ 0.5, tiled ≤ 1,600 a side; `item:` and `items:` take their box plus `BOARD_LOOK_ITEM_MARGIN` (200 units); `region:` is four finite numbers within `±BOARD_COORD_MAX`, positive sizes, on a board page that exists (whiteboard technical AD-26) |
| data (PB-4b) | `dashboard`, `story`, `step:<n>`, `part:<id>` | at `--width` 1,400 (default), 400 or 390, drawn by WP-D1g's `renderTrusted(dir, signal, part)`; 390 exists only here, never in the check |

Options: `--width` (page, canvas: 320 to 1,920 CSS px, replaces the viewport width, keeps its height; data: 1,400,
400, 390); `--from` (start the tiles at this document y); `--element` (crop to the first element that matches, its box
plus 24 px, drawn at 2 device px per CSS px when that stays ≤ 1,600); `--frames` (pause every CSS and Web Animation and
seek to each time, one picture per time; rAF-driven script animation is not seekable and says so); `--scheme`.

**Caps** (new limits section "Agent look", `limits.ts`, main agent at PB-0):

| Constant | Value | Why |
|---|---|---|
| `LOOK_TARGETS_MAX` | 4 | one question at a time; four covers "these two screens at both sizes" |
| `LOOK_PICTURES_MAX` | 12 | per call, all targets; past it: "Showing 12 pictures; ask for fewer targets or use --from." |
| `LOOK_SIDE_MAX` | 1,600 | above this a model downscales; tile instead |
| `LOOK_SCALE_MIN` | 0.5 | below half size text stops being readable; split rather than shrink |
| `LOOK_TILES_MAX` | 6 | per target; 6 tiles of 1,600 ≈ 9,600 px at 1×; past it the text names the next `--from` |
| `LOOK_FRAMES_MAX` | 6; each time 0 to 10,000 ms | |
| `LOOK_SELECTOR_MAX` | `CHECK_SELECTOR_MAX` (300) | reuse |
| `LOOK_RUN_BUDGET_MS` | 60,000 | under the tool's 180,000 (`CHECK_TOOL_TIMEOUT_MS`) |
| `LOOK_RUNS_KEPT` | 3 | older look runs pruned after `CHECK_RUN_KEEP_MS` |

**Output.** `<design>/.chamber/look/<runId>/<target>-<viewport>[-t<n>|-f<ms>].png`, file names from validated ids
only (row and flow names are reduced to `[a-z0-9-]`, ≤ 40, with a counter on a clash). Text output: one line per
picture with its absolute path and what it shows ("home at Phone 390×844, 1 of 3, y 0 to 1,600"), then the seen-while-
drawing lines. `--json`: `{ pictures: [{ path, target, viewport, from, to, frame }], notes: [] }`. Exit 0 when at least
one picture was saved, 2 when none (with the sentence). Unknown target: exit 2, "No screen "hom". Screens: home,
pricing, checkout." (at most 20 names).

**No browser.** Exit 2: "No browser found, so nothing can be pictured. Run dc check --static for the file checks."

**Plugin tool `design_look`** (`src/plugin/look-tool.ts`, new; registered in `src/plugin/index.ts`): input
`{ design | system, what: string[] ≤ 4, size?, width?, from?, element?, frames?: number[], scheme? }`, validated like
`parseToolInput` (`check-tool.ts:129-176`): a bare slug or system id, each `what` against its grammar, numbers in
range, the selector ≤ 300 characters with no control characters; then `run-cli.ts` as the check does (timeouts, stdout
and stderr caps). Description: "Picture one screen, row, wall, section, part or element of a design at a size you can
read, and save the PNGs to look at. Use it after design_check when a picture is too small to read."

**Design `dc check` batches** (closing the 24-artboard gap): `--wall <id>` (after WP-C3) and `--from-screen <id>`
(the next 24 in wall order). The text output's `render-skipped` line names the next command: "24 of 60 artboards
drawn. Next: dc check shop --from-screen cart".

### C.4 Security for `dc look` and `design_look`

- **Who runs it.** The agent, in its own shell, with the user's permissions, as `dc check` today. No service, no token,
  no route; nothing new crosses the host bridge or a guest frame.
- **Inputs.** Slug: `SLUG_PATTERN`; target ids: `SCREEN_ID_PATTERN`, `SYSTEM_ENTRY_ID_PATTERN`, and the whiteboard and
  data id patterns from their limits; row and flow names compared by exact equality to the parsed `design.json`
  marks, never used as a path; numbers range-checked; the selector is passed to the page as a call argument
  (`Runtime.callFunctionOn` with `arguments: [{ value }]`), never concatenated into an expression (`render.ts:628`
  builds its scroll expression from numbers only; the look must not change that rule). An invalid selector: "That
  isn't a CSS selector the browser accepts." No match: "Nothing on home matches .pay-btn."
- **Paths.** The design folder through `resolveTarget` (`target.ts:58-80`; Phase 4 `classifyFolder`); output through
  `ensureNormalFolder` for `.chamber` and `.chamber/look` (links refused, `output.ts:27`) and `resolveInside` for each
  file; atomic writes. Windows: names are lower-case ASCII, so case-insensitive clashes cannot happen within a run.
- **Rendering.** The check's offline renderer: every request but the document is blocked (`render.ts` Fetch
  interception), the same probe, same timeouts. Whiteboard and data go through the adapter's trusted HTML with the
  contract's CSP (`default-src 'none'; img-src blob: data:; style-src 'unsafe-inline'`, no script). Nothing agent-
  written reaches host chrome.
- **The watcher.** `.chamber/look/` must not raise a `files` or `checks` event (`watch.ts:96-97` special-cases only
  `check.json`): PB-3 adds a test that a look run raises no event. NOT VERIFIED that every `.chamber/**` path is
  ignored today: PB-3 confirms in `src/service/watch.ts` first.
- **Abuse.** A design that loops forever: the per-artboard timeout and the run budget stop it. A selector that matches
  a 50,000 px element: the crop is clipped to `LOOK_TILES_MAX` tiles. Many runs: `LOOK_RUNS_KEPT`. Disk: at most 12
  pictures of ≤ 1,600² per run.

### C.5 Edge cases

- **The agent writes while a look runs** (partial `design.json`): the look reads `design.json` once at the start; a
  parse failure is exit 2 "design.json can't be read right now (it may be mid-write). Try again." A screen file half
  written renders as it is; the next look shows the fixed one.
- **Designs folder moved or missing:** as `dc check` (`dc.ts:164-165` sentences).
- **Theme switch:** irrelevant; looks are drawn in the chosen scheme, not the user's theme.
- **Huge `design.json`:** the existing read caps apply before anything is drawn.
- **Chrome missing:** exit 2 with the sentence above; `--static` is not offered for look (nothing to look at).
- **Service restart:** look needs no service.
- **Windows:** paths through `resolveInside` and `samePath`; the selector text is never a path.
- **Two looks at once:** separate run folders (`newRunId`, `output.ts:55`); pruning keeps the 3 newest and anything
  younger than `CHECK_RUN_KEEP_MS`.
- **A row name with spaces or emoji:** matched exactly against the parsed mark; the file name uses the reduced form.
- **An unshipped type:** "This Design Chamber can't picture a whiteboard yet." exit 2.

---

## D. Work packages

Fits after Phase 3 and beside Phase 4. Phase 4 WP-K (library §K) is folded in: its Types list becomes the chooser's
type lines and its walls paragraph goes into `canvas.md`; WP-K's backend part (`rules-doc.ts`, `hand-edits.ts`,
`report-text.ts` check sentences) stays as it is.

### PB-0 Constants and contract (High | S) **Agent:** main agent (Opus medium)
**Depends on:** Phase 4 T0. **Blocks:** PB-2, PB-3, PB-4.
**Files:** `src/shared/limits.ts` (section "Agent look"), `src/shared/agent/skill-doc.ts` (`SKILL_REFERENCE_TOTAL_MAX`
90,000, `SKILL_CHOOSER_MAX`, `SKILL_SELF_BUDGET`), the type adapter interface (library technical A.2/A.4): optional
`lookParts(dir): Promise<LookPart[]>` and `renderTrusted(dir, signal, part?: LookPart)`.
**Acceptance:** constants exported; data and whiteboard lanes notified of the adapter extension (WP0 rule).
**Docs:** none. **Gates:** typecheck, build, test.

### PB-1 Playbook content (High | M) **Agent:** rules author (Sonnet high; or a cheaper writer model for the first
draft with a Sonnet edit pass), with the main agent's permission for `rules/**`.
**Depends on:** this spec; Appendix 2 tone approved by the owner (Q5). **Blocks:** PB-2's content tests passing.
**Files:** `rules/CHOOSER.md`, `rules/reference/choose.md`, `recipes-make.md`, `recipes-plan.md`, `page.md`,
`canvas.md`, `system.md`, `see.md` (after PB-3's grammar is merged), `rules/DESIGN-RULES.md` (§5 de-dup, new §7),
`rules/QUESTIONS.md` (the type question), `rules/WAYS-OUT.md` (exports by type).
**Acceptance:** 30 recipes with all fields; every doc on the B.2 outline; sizes within B.3; no em dash; plain words,
no AI phrasing; markers `[whiteboard]`, `[data]`, `[!...]` on every line that needs them (data.md's `[data-web]` and
`[data-agent]` lines are WP-D1f's, not PB-1's).
**Docs:** `documentation/features/agent-playbook.md` (new), `agent-instructions.md`.

### PB-2 Skill build and guidance text (High | M) **Agent:** backend-developer (Sonnet high)
**Depends on:** PB-0. Runs beside PB-1 against fixtures; its content tests go green when PB-1 lands.
**Files:** `src/shared/agent/skill-doc.ts`, `src/shared/agent/type-filter.ts` (new), `scripts/build-skill.mjs`,
`src/shared/agent/guide.ts` (description, Types list in the guide), `src/shared/agent/instructions.ts` (one line),
the `/design` and `/page` chip text (`src/shared/agent/chip.ts`, sequenced after Phase 3 work in it), tests in B.5
and B.8.
**Acceptance:** B.4 and B.5 in full, including the `[data-web]` and `[data-agent]` markers read from
`DATA_SOURCE_KINDS_SHIPPED` (data technical A12; until that constant exists the filter treats both kinds as unshipped);
data.md builds at 9,675 with every source kind and 7,174 with none; SKILL.md ≤ 19,000 with all types shipped and with none.
**Docs:** `documentation/features/agent-discovery.md`, `agent-instructions.md`.

### PB-3 `dc look`, `design_look`, check batches (High | L) **Agent:** backend-developer (**Opus**: filesystem writes
under the designs root, CDP inputs from the agent); QA on Opus, strongest model on a second round.
**Depends on:** PB-0; Phase 3 changes to `render.ts` merged (they are in flight now). **Blocks:** PB-4, PB-1's
`see.md`.
**Files:** `src/service/look/**` (new: `targets.ts` pure grammar and plan, `tile-plan.ts` pure, `run.ts`),
`src/service/check/report-text.ts` (USAGE, parse), `src/cli/dc.ts` (verb), `src/service/check/output.ts`
(`ensureLookDir`, pruning), `src/service/check/render.ts` (width override, element box, animation seek: additive,
sequenced with Phase 3), `src/plugin/look-tool.ts` (new), `src/plugin/index.ts`, engine batches (`--wall`,
`--from-screen`), tests.
**Acceptance:** every target in C.3 for page, canvas and system; every cap enforced with its sentence; tile planner
pure and tested (a 9,000 px page at Laptop gives 6 tiles ≤ 1,600; a 12-screen flow at 1,080 wide splits so scale ≥
0.5); selector passed as an argument (a test with `'); alert(1); ('` as selector shows no script runs and returns the
invalid-selector sentence); output links refused; no watcher event; Windows path tests through `resolveInside`.
**Docs:** `documentation/features/agent-render-and-check.md` (or the check feature page that exists), `see.md` input.

### PB-4a Whiteboard look (Med | S) **Agent:** backend-developer (Sonnet high)
**Depends on:** PB-3, WP-W1. **Files:** the whiteboard adapter's `lookParts` and `renderTrusted(part)`; tests.
**Acceptance:** `page:`, `section:`, `item:`, `items:`, `region:` at scale ≥ 0.5 and ≤ 1,600 a side, at most 6 tiles
then the "Showing 6 of N" note, unknown ids named; `--scheme dark`; tests as whiteboard technical
`picture-plan-look.test.ts` and `dc-look-whiteboard.test.ts`. **Docs:** whiteboard feature page.

### PB-4b Data look targets (Med | S) **Agent:** backend-developer (Sonnet high)
**Depends on:** PB-3, WP-D1g (which builds the data render path, the adapter's `lookParts` and
`renderTrusted(dir, signal, part)`, and the check pictures; data technical A11).
**Files:** the data branch of `src/service/look/targets.ts` and `run.ts` (PB-3's modules), `design_look` input
validation for data ids (`DATA_ID_PATTERN`), tests. No render code of its own: it calls WP-D1g's functions.
**Acceptance:** look `dashboard`, `story`, `step:<n>`, `part:<id>` at `--width` 1,400, 400 and 390 and `--scheme`;
caps and sentences as C.3; an unknown view gives the data technical sentence ("Those aren't views of this data
page. Use dashboard, story or step:1 to step:6."); without Chrome, exit 2 with the C.3 sentence. **Docs:** data
feature pages (the look targets).

### PB-5 Carousel example (Low | S) **Agent:** rules author (Sonnet), backend for the examples test entry.
**Depends on:** PB-1. **Files:** `rules/examples/canvas-carousel/**` (7 slides, 1080×1350, one flow, ≤ 150 KB),
`test/agent/examples.test.ts`. **Docs:** `features/example-designs.md`.

### QA
qa-tester (Opus medium) after PB-2 and after PB-3; the strongest model (Fable) for PB-3 if its first round fails.
A read-through by a fresh agent with only the built skill: give it five briefs (an IG carousel, a mind map, a KPI
dashboard from a CSV, a storyboard, an integration map) and check it picks the recipe's type, says the one line and
asks one round. browser-tester is not needed (no UI change).

### Order

```
Phase 3 done ── Phase 4 T0 ── PB-0 ─┬─ PB-2 ──────────────┐
                                    ├─ PB-3 ─┬─ PB-4a (after WP-W1)
                                    │        └─ PB-4b (after WP-D1g)
PB-1 (starts with this spec) ───────┴─ see.md after PB-3 ─ PB-5
```
Shared files to sequence: `src/service/check/render.ts` (Phase 3 → PB-3), `src/shared/agent/chip.ts` and `guide.ts`
(Phase 3 E and I → PB-2), `report-text.ts` (Phase 4 WP-K check sentences → PB-3), `rules/DESIGN-RULES.md` (Phase 4
WP-K → PB-1; one rules author at a time).

---

## E. Amendments to other specs

1. **Library technical §K and A.8:** the Types list is the chooser's type lines (Appendix 1), not a separate list; the
   walls paragraph and picture slots line go to `reference/canvas.md`. The +1,100 skill growth becomes about +0 net
   (B.3).
2. **Data technical §12 (done in 1800b82):** `rules/reference/data.md`, no separate skill paragraph, the B.2 outline;
   9,675 characters, 7,174 without live sources, inside the 12,000 doc cap and this doc's ≤ 10,000 target.
3. **Data technical AD-D20 and WP-D1g (A11, accepted):** the data check saves pictures, built once in WP-D1g on the
   host-code render path: full 1,400 and beside the chat 400 in the page's scheme, the other scheme's first section,
   story steps (≤ 12). No 390 px check picture; 390 is a `dc look` width only. PB-4b keeps only the look targets and
   reuses WP-D1g's functions.
3b. **Line filter markers (A12, accepted):** PB-2 accepts `[data-web]` and `[data-agent]` (B.4); until PB-2 lands,
   WP-D1f ships data.md without the marked lines.
4. **Whiteboard technical §14:** the Types line is the chooser's whiteboard line; `whiteboard.md` follows the B.2
   outline; the section presets gain `1:1`, `4:5`, `9:16` (owner accepted; whiteboard technical §4 line 207 has them).
5. **Whiteboard technical AD-26** (the check moved there from AD-21): unchanged; PB-4a adds the look targets on top,
   including `items:` and `region:`, which that design added.
6. **Phase 4 WP-C4:** the check pictures arranged responsive widths and print pages (C.2).
7. **Library technical §O:** `dc check --wall` and `--from-screen` batches (PB-3) are how a 120-screen canvas is seen.

---

## F. Failure and recovery

| Call | Fails how | The agent sees | Way back |
|---|---|---|---|
| Skill build | a doc over cap, a missing heading, an unknown marker, an em dash | the build refuses with one sentence naming the file | the rules author fixes the file |
| Skill load | the agent's harness has no skill support | the instructions note's chooser line and `<root>/AGENTS.md` Types list | none needed |
| `dc look` | no browser | exit 2 with the sentence | `dc check --static`, or set the browser path in Settings |
| `dc look` | unknown target | exit 2 with the valid names | retry with a listed name |
| `dc look` | over a cap | pictures up to the cap and a line naming the next `--from` | run again with `--from` |
| `dc look` | `.chamber` is a link | the existing refusal sentence (`output.ts`) | the user removes the link |
| `dc look` | run budget passes | pictures so far, "Stopped after 60 s; 4 of 9 pictures saved." exit 0 | fewer targets |
| WP-D1g data check pictures | Chrome missing | static findings and the data technical sentence | Settings |
| PB-4b data look | Chrome missing | exit 2 with the C.3 sentence | Settings |

## G. Not building

- A motion or video type now: Q3 asks the owner; the storyboard recipe covers today.
- A `/make` chooser command (B.7).
- Picturing Present order or Play state: same screens, little to learn.
- Picturing the library: `design_list` text answers it.
- Look as a service route or a UI control: it is the agent's tool; the user already sees everything.
- Auto-running look inside every check: the check's pictures stay the default; look is on request, to keep runs fast.
- Recipes generated from code: they are content, written and owned by the rules author.

## H. Risks

| Risk | Severity | Mitigation |
|---|---|---|
| SKILL.md creeps back to the cap as Phase 4 slices add lines | Med | `SKILL_SELF_BUDGET` 19,000 test; new guidance goes to a reference doc by default |
| Agents skip the reference docs and pick from SKILL.md alone | Med | the chooser is in SKILL.md; the one-line rule and the type lines carry the decisions; recipes are detail |
| Recipes drift from what the product does (a removed export, a renamed preset) | Med | the `Uses:` test and the example-name test; the rules author updates recipes in the same piece of work as a feature change (§4 contract) |
| `dc look` selectors used to run script | Low | argument passing, never concatenation; a test |
| A 1,600 px side is wrong for a future model | Low | one constant |
| Data and whiteboard designs disagree with this playbook | Med | §E amendments relayed by the main agent before their guidance WPs run |

## I. Questions for the owner (new)

1. **Carousels longer than 12 slides.** Rows and flows hold 2 to 12 screens today; Instagram allows 20 slides and
   LinkedIn document posts more. Raise the row and flow cap to 20? **Recommend yes, to 20** (long rows already wrap
   with `rowColumns`).
2. **Social section sizes on the whiteboard.** Answered: yes. Sections come in 16:9, 4:3, Square 1:1, Portrait 4:5,
   Story 9:16, A4, Letter and Phone.
3. **A motion or video type.** Today a storyboard is a canvas with real CSS motion in each shot. Do you want a future
   "Motion" type (a timeline with keyframes, export to MP4 or GIF) on the roadmap? **Recommend: list it as a Phase 6
   candidate, not Phase 4.**
4. **Command names.** Keep `/design`, `/page`, `/design-system`, add `/data`, and name the whiteboard command
   `/board` (or `/whiteboard`)? **Recommend `/board`.** And no separate "choose for me" command.
5. **Tone.** Appendix 2 has the first six recipes in final wording. Is that the voice you want for all 30?
   **Recommend yes.**
6. **Default for an Instagram carousel.** A canvas (exact sizes, brand look, hand styling once Phase 4 C-5 ships) with
   the whiteboard offered as the alternative, or the whiteboard first? **Recommend canvas first.**

## Open Questions (for the main agent)

- PB-3 must confirm that `src/service/watch.ts` raises no event for `.chamber/look/` before writing there.
- The Phase 3 edits to `render.ts` are uncommitted; PB-3's line numbers will move.
- Whether `ARTIFACT_TYPES` lands at Phase 4 T0 as the library technical says; PB-2's filter reads it.

---

## Appendix 1. The SKILL.md chooser (source `rules/CHOOSER.md`; budget `SKILL_CHOOSER_MAX` 1,750)

Measured: 1,841 characters with markers; **1,685** with every type shipped; **1,199** with none. Lines with `[x]` ship
only when type x ships; `[!x]` only when it does not.

```
## Pick the type first

Before you write a file, pick what to make. Say it in one line with the reason, and name the other choice: "I'll make a canvas with the 8 slides in one row, so each exports as its own picture. A whiteboard works too if you'd rather drag things around yourself."

- Page: one HTML page shown full screen. A landing page, one email, a poster, a one-page report. Read reference/page.md.
- Canvas: screens side by side, each at one or more sizes. App flows, a site with several pages, carousels, ad sets, decks, storyboards, options to compare. Read reference/canvas.md.
- Design system: the look a team reuses: tokens, type, components, brand. Use /design-system or the design-system-builder skill. Read reference/system.md.
[whiteboard]- Whiteboard: a free board of stickies, shapes, arrows, mind maps, pictures and sections that the user moves by hand. Mind maps, brainstorms, retros, journeys, architecture, roadmaps. Read reference/whiteboard.md.
[data]- Data page: the user's real numbers from files or live sources, as headline numbers, charts and tables that trace back to their rows. Read reference/data.md.
- PDF, pictures, slides, Present, Hand off and references are ways out of a type, not types. Read reference/ways-out.md.

- Anything that ships as screens or has an exact pixel size is a page or a canvas.
[whiteboard]- Ideas, maps and plans go on a whiteboard. Plan there, design on a canvas, and link the two with a link card.
[!whiteboard]- A map or plan is a page with an inline SVG diagram for now. Tell the user it can't be moved by hand yet.
[data]- Sample numbers in a product screen belong on a canvas. Numbers the user will act on belong on a data page.
- One folder, one type. Never put another type in design.json "kind".
- Read reference/choose.md for 30 worked examples before a new design.
```

Note for the rules author: with the whiteboard unshipped, the example sentence in the second paragraph names a
whiteboard. The source keeps two versions of that paragraph, `[whiteboard]` and `[!whiteboard]`; the second reads:
"... so each exports as its own picture. A single tall page works too, but you'd cut it up by hand." Counted in the
budget above as equal length.

## Appendix 2. The first six recipes in final wording

These go into `rules/reference/recipes-make.md` as written. They set the voice for the rest: short sentences, the
user's words first, no filler.

```
**R1 Landing page**

They say: "a landing page for our app", "a homepage", "a page for the launch".
Make: a page. Say: "I'll make this as a page, so you can scroll it like the real thing at laptop and phone size."
Layout: one index.html. Viewports from the project, else Laptop 1280×800 and Phone 390×844. One responsive file, never a copy per size. Mark pictures the user should supply with data-dc-slot.
They can then: change the text and the tweaks by hand, comment on any element, and send the comments back to you.
Way out: Export as ZIP or one HTML file, pictures or PDF. When they say it's done, offer Hand off.
Ask first:
1. Who is it for, and what's the one thing they should do? **Sign up for the free plan.**
2. Which sections? **Hero, how it works, three features, proof, pricing, questions.**
3. The look? **From your project** (or two or three named directions if there is none).
4. Real copy and pictures? **I'll write real copy and leave marked slots for pictures.**
Not: if they want three heroes to choose from, use a canvas with the options in one row (R4).
Uses: page, zip, html, png, pdf, handoff

**R2 Website with several pages**

They say: "our marketing site", "home, pricing, about and contact", "the whole website".
Make: a canvas. Say: "I'll make a canvas with one screen per page of the site, so you see them all side by side and can click through."
Layout: one screen per site page (screens/home.html, screens/pricing.html, ...), each its own row, at Laptop and Phone. Link the pages with data-dc-goto or a relative link. One tokens.css for the whole site.
They can then: click through the site in Play, change text, comment per page.
Way out: pictures, PDF, or Hand off when it's done.
Ask first:
1. Which pages? **Home, pricing, about, contact.**
2. Which sizes? **Laptop and phone.**
3. The look? **From your project.**
Not: if they're still working out what pages the site needs, map it first and design second, then link the two.
Uses: canvas, png, pdf, handoff

**R3 App flow**

They say: "the onboarding flow", "sign up to first project", "the checkout".
Make: a canvas with a flow. Say: "I'll make a canvas with each step as a screen in one numbered row, so you can click through it in order."
Layout: one screen per step, each with "flow": "Onboarding", in order, all at one viewport (Phone 390×844 for a phone app). The wall adds the numbers, so keep them out of titles. Link each step to the next.
They can then: play it as a click-through, present it, comment on any step.
Way out: Present, PDF, or Hand off, which sends one picture per step.
Ask first:
1. Phone or desktop? **Phone.**
2. Which steps? **Here's my list: welcome, account, team, first project, done.**
3. Which states should I show? **The empty and error states of the account step.**
Not: a journey with feelings, channels and pain points is a journey map, not a flow.
Uses: canvas, present, pdf, handoff

**R4 Compare directions**

They say: "show me three takes on the home page", "try a bolder pricing page".
Make: a canvas. Say: "I'll put the options side by side on one canvas so you can compare them and keep the one you like."
Layout: nothing exists yet: new screens in one row, "row": "Home", as home-a, home-b, home-c. A screen already exists and they'll keep one version: leave it as it is and mark each new version "direction": { "of": "pricing", "letter": "A", "name": "Bold" }, two to four of them.
They can then: keep a direction with one click; the others step aside.
Way out: Hand off asks them to keep one direction first.
Ask first:
1. How many options? **Three.**
2. What should change between them? **Layout and type. Same content.**
Not: separate design folders, unless they ask for them.
Uses: canvas

**R5 Wireframes**

They say: "rough wireframes", "low fi first", "just the layout".
Make: a canvas in grey. Say: "I'll make quick grey wireframes on a canvas with real labels, so we can agree the layout before the look."
Layout: as R2 or R3, plain boxes and real words, one shared grey tokens.css.
They can then: comment and ask for changes before any colour goes in.
Way out: pictures or PDF to share.
Ask first:
1. Which screens? **Here's my list.**
2. How rough? **Grey boxes with real labels and real button text.**
Not: lorem ipsum. Write the real words, even in a wireframe.
Uses: canvas, png, pdf

**R6 Instagram carousel**

They say: "an Instagram carousel about our new feature", "10 slides for IG", "a swipe post".
Make: a canvas with the slides as one flow. Say: "I'll make a canvas with the slides in one numbered row, each 1080 by 1350, so each one exports as its own picture." Then offer the other choice: "A whiteboard works too if you'd rather move every piece yourself."
Layout: one viewport { "id": "post", "label": "Instagram 4:5", "width": 1080, "height": 1350 }, or 1080 by 1080 if they want square. One screen per slide, slide-1 to slide-7, each with "flow": "Carousel" so the wall numbers them. Each screen is exactly one slide tall, with no scroll. The shared look goes in tokens.css. The first slide hooks, the last one asks for the action. Keep text at 32px or more: people read it on a phone.
For a seamless swipe, where a shape runs across two slides, draw each half on its own screen at matching positions, then look at the row with dc look <slug> flow:Carousel to check the join.
[whiteboard]On a whiteboard instead: one section per slide with the preset "4:5" ("1:1" for square, "9:16" for a story), in a row left to right. Each section exports as its own picture.
They can then: change the text, swap pictures into the marked slots, comment on any slide.
Way out: Export, Pictures, at 1x. Each picture is exactly 1080 by 1350.
Ask first:
1. How many slides? **Seven.**
2. Which shape? **Portrait 4:5.**
3. The hook and the ask? **Here's my draft of both.**
4. The look? **Your brand from the project.**
5. Photos? **I'll leave marked slots for yours.**
Not: one tall page cut into slices later.
Uses: canvas, whiteboard, png
```

Note on the appendix: the R6 whiteboard sentences (the offer in "Make" and the "On a whiteboard instead" line) carry
a `[whiteboard]` marker in the shipped source, so a build without whiteboards drops them, and `Uses:` then reads
`canvas, png`. The presets match whiteboard technical §14.4 (line 1500) and its carousel example (lines 1543-1568).

---

Architecture Complete → main agent (task breakdown) | → rules author (PB-1, PB-5), backend-developer (PB-2, PB-3,
PB-4a, PB-4b)
