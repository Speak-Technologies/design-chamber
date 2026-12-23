# Agent playbook: which type to make, and how

**What it does:** Tells the user's chat agent which kind of design to make for a job (a page, a canvas, a design system, a whiteboard or a data page), gives it 52 worked recipes for the jobs people bring, one guide per type, guides to motion and video, and a guide to looking at its own work. It is plain Markdown in `rules/`, built into the `design-chamber` skill by the skill build, so it reaches every agent while the extension is on.

Why it exists: an agent that is only told how to make a canvas makes a canvas of everything, including a mind map or a carousel that would be better as something else. The playbook makes it choose first, say its choice in one line, and ask one round of questions.

## What the agent reads, and when

| File (source in `rules/`) | Ships as | Holds | Read |
|---|---|---|---|
| `CHOOSER.md` | a section of SKILL.md, "Pick the type first" | the one-line rule, one line per type, the rules of thumb | every design task |
| `reference/choose.md` | `reference/choose.md` | the types in a table, how to choose, combining types, common wrong picks, and a lookup: the words people use, the recipe number, the one file to open | before a new design |
| `reference/recipes-make.md` | `reference/recipes-make.md` | R1, R2, R11 to R14, R28, R47, R48: landing page, website, decks, print, email, brand system, one-page document, logo | when the job is a site, a deck, print or brand |
| `reference/recipes-app.md` | `reference/recipes-app.md` | R3 to R5, R29, R30, R43 to R46, R52: app flow, compare directions, wireframes, prototype, states, swipes and opening panels, redesign, review, "make it look like this", hand off | when the job is a product screen |
| `reference/recipes-social.md` | `reference/recipes-social.md` | sizes by platform, then R6 to R10, R15, R31 to R35: carousels, ads, stories, campaign kit, storyboard, single post, series and quote cards, thumbnails and banners, animated post, content calendar | when the job gets posted somewhere |
| `reference/recipes-flows.md` | `reference/recipes-flows.md`, only with whiteboards | how to import Mermaid, then R19, R36 to R42: integration flow with branches and retries, architecture, automation, swimlanes, decision tree, states, database map, an existing diagram | when the job has arrows |
| `reference/recipes-plan.md` | `reference/recipes-plan.md` | R16 to R18, R20 to R27, R49 to R51: mind map, brainstorm, retro, journey map, sitemap, roadmap, timeline, kanban and SWOT, KPI dashboard, report, a product's dashboard screen, moodboard, affinity map, story map | when the job is planning or numbers |
| `reference/motion.md` | `reference/motion.md` | the user's words first, the project's own motion, three styles in numbers, how where a thing comes from decides how it moves (edge or spot), no jank, quiet hover, glow, reduced motion, the still picture | when something moves |
| `reference/motion-surfaces.md` | `reference/motion-surfaces.md` | working code for a menu or dialog that grows from a spot, a bottom sheet, a side panel and a swipe stack, closing included | when something opens |
| `reference/motion-states.md` | `reference/motion-states.md` | working code for accordions, a collapsing sidebar, busy buttons and skeletons, lists that change | when something changes on screen |
| `reference/video.md` | `reference/video.md` | how to make an MP4 | when the user wants a video |
| `reference/page.md`, `canvas.md`, `system.md` | `reference/<type>.md` | one guide per type, ten headings each (below) | before the first file of that type |
| `reference/see.md` | `reference/see.md` | the check, `dc look` and `design_look`: targets, options, limits | before saying done |
| `DESIGN-RULES.md` section 7 | head of `reference/canvas.md` | rows, flows, directions, options, tweaks, decks | before writing a canvas's design.json |
| `WAYS-OUT.md` | `reference/ways-out.md` | now also a table of what Export saves by type, and a short list by job | when the user asks for a way out |
| `QUESTIONS.md` | `reference/questions.md` | when to ask and how, the first question for each kind of job, how to settle the size | before a new design |

## The recipe format

Every recipe has the same eight fields, in this order, so the agent can scan: **They say** (the user's words), **Make** (the type, and the one line to say), **Layout** (files, sizes, marks), **They can then** (what the user does by hand), **Way out** (Export, Present, Hand off), **Ask first** (one round, each question with a bold default), **Not** (when this is the wrong recipe, and the better one), **Uses** (a machine line of type and way-out words, such as `Uses: canvas, png`).

## The ten headings of a type guide

`# <Type>`, then `## When to use it`, `## Files`, `## Write order`, `## Layout`, `## What the user owns`, `## Worked example`, `## Common mistakes`, `## See it`, `## Before you say done`. The last tick is always "You looked at the pictures, and your reply says in one line what you made and how it is laid out." A new type adds its own guide with the same headings.

## Lines that depend on a type being shipped

A line that starts `[whiteboard] ` or `[data] ` is kept by the build only when that type ships, and the marker is removed. A line that starts `[!whiteboard] ` or `[!data] ` is kept only when it does not. Every recipe that names a whiteboard or a data page has a `[!...]` line for the build without it (a page with an inline SVG diagram, or a page built from the user's file), so the agent never offers a type the user cannot open. Nothing else in the files names an unshipped type. The marker list is closed; the build refuses any other.

## What this build ships

This build ships every type: page, canvas, design system, whiteboard and data page. The guides describe only what exists: rows and flows of up to 20 screens, directions, options, tweaks, decks, Present, the exports, Hand off, references, `dc look`. The second pass (2026-12-22) added the whiteboard's widgets, drawings, templates, exports and Present, link cards, the data page's story and read aloud, and what the import refuses. It also took out what a data page cannot do yet: filtering by the user, filters on a story step, and hand edits. When one of those ships, `reference/data.md` and `examples/data-kpi` change with it (a test in `test/agent/data-guide.test.ts` says so).

## Sizes

Measured on the source files, in characters. Each guide stays under the 13,000 cap, and all of them together under 147,500 (raised from 130,000 for the motion code, by 1,000 when the data pages and the canvas tools met, then by 500 when Watch joined them, then by 1,000 for the design judgement rules). The total can be large because an agent opens about five files for one job; the cap per file is the one that protects it.

| File | With nothing shipped | With every type shipped |
|---|---|---|
| Chooser (cap 1,750) | 1,492 | 1,726 |
| `design-practice.md` | 3,951 | 3,951 |
| `questions.md` | 5,780 | 5,780 |
| `ways-out.md` | 4,263 | 4,723 |
| `choose.md` | 6,035 | 7,056 |
| `recipes-make.md` | 8,430 | 8,444 |
| `recipes-app.md` | 8,714 | 8,714 |
| `recipes-social.md` | 11,665 | 11,923 |
| `recipes-plan.md` | 8,878 | 10,516 |
| `motion.md` | 6,071 | 6,071 |
| `motion-surfaces.md` | 8,732 | 8,732 |
| `motion-states.md` | 6,015 | 6,015 |
| `video.md` | 4,360 | 4,360 |
| `page.md` | 3,846 | 3,846 |
| `canvas.md` (with section 7) | 11,986 | 12,998 |
| `system.md` | 3,075 | 3,075 |
| `see.md` | 4,708 | 4,977 |
| `whiteboard.md` | not shipped | 12,185 |
| `recipes-flows.md` | not shipped | 10,477 |
| `data.md` | not shipped | 10,785 |
| `data-show.md` | not shipped | 2,517 |
| **All reference docs** (cap 147,500) | 106,509 | 147,145 |
| SKILL.md (cap 19,000) | 18,684 | 18,982 |

## Making a video

Design Chamber has no video export. The agent makes the MP4 itself with the script in `video.md`: a headless browser pictures the screen 30 times a second with every animation paused at that moment, and ffmpeg joins the pictures. It looks for a browser and ffmpeg first and asks before installing either. The script needs Node 22 or newer and no packages. It was run as printed: a 1080×1350 post of six seconds took 15 seconds and gave a 6.00 s H.264 file of about 840 kB.

## Platform sizes

The size table in `recipes-social.md` was checked on each platform's own help page in December 2026, and says where it could not be. Platforms change these, so check the table again when a recipe is edited.

## Keeping it true

Recipes name real things: preset ids, Export entries, viewport sizes, limits. When a feature changes (a renamed export, a new limit), the same piece of work updates the recipe. Sizes and limits quoted in the guides match `src/shared/limits.ts`: 20 screens in a row or flow, 120 screens in a canvas, 8 viewports, 12 tweaks, 24 artboards a check run, and the look limits (4 targets, 12 pictures, 1,600 px a side, 6 tiles, 6 animation frames).

Code: `rules/CHOOSER.md`, `rules/reference/*.md`, `rules/DESIGN-RULES.md`, `rules/WAYS-OUT.md`, `rules/QUESTIONS.md`; the build is `scripts/build-skill.mjs` with `src/shared/agent/skill-doc.ts` and the line filter.
