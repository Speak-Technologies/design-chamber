# Agent playbook: which type to make, and how

**What it does:** Tells the user's chat agent which kind of design to make for a job (a page, a canvas, a design system, and later a whiteboard or a data page), gives it 30 worked recipes for the jobs people bring, one guide per type, and a guide to looking at its own work. It is plain Markdown in `rules/`, built into the `design-chamber` skill by the skill build, so it reaches every agent while the extension is on.

Why it exists: an agent that is only told how to make a canvas makes a canvas of everything, including a mind map or a carousel that would be better as something else. The playbook makes it choose first, say its choice in one line, and ask one round of questions.

## What the agent reads, and when

| File (source in `rules/`) | Ships as | Holds | Read |
|---|---|---|---|
| `CHOOSER.md` | a section of SKILL.md, "Pick the type first" | the one-line rule, one line per type, the rules of thumb | every design task |
| `reference/choose.md` | `reference/choose.md` | the types in a table, how to choose, combining types, common wrong picks, an index of the recipes | before a new design |
| `reference/recipes-make.md` | `reference/recipes-make.md` | R1 to R15: landing page, website, app flow, compare directions, wireframes, Instagram and LinkedIn carousels, ad sets, stories, campaign kit, pitch deck, deck with numbers, poster, email, motion storyboard | when the job is a visual |
| `reference/recipes-plan.md` | `reference/recipes-plan.md` | R16 to R30: mind map, brainstorm, retro, architecture plan, journey map, sitemap, roadmap, timeline, kanban and SWOT, KPI dashboard, report, a product's dashboard screen, brand system, "make it look like this", hand off | when the job is planning, numbers, systems or handoff |
| `reference/page.md`, `canvas.md`, `system.md` | `reference/<type>.md` | one guide per type, ten headings each (below) | before the first file of that type |
| `reference/see.md` | `reference/see.md` | the check, `dc look` and `design_look`: targets, options, limits | before saying done |
| `DESIGN-RULES.md` section 7 | head of `reference/canvas.md` | rows, flows, directions, options, tweaks, decks | before writing a canvas's design.json |
| `WAYS-OUT.md` | `reference/ways-out.md` | now also a table of what Export saves by type, and a short list by job | when the user asks for a way out |
| `QUESTIONS.md` | `reference/questions.md` | now also: ask about the type only when two fit equally | before a new design |

## The recipe format

Every recipe has the same eight fields, in this order, so the agent can scan: **They say** (the user's words), **Make** (the type, and the one line to say), **Layout** (files, sizes, marks), **They can then** (what the user does by hand), **Way out** (Export, Present, Hand off), **Ask first** (one round, each question with a bold default), **Not** (when this is the wrong recipe, and the better one), **Uses** (a machine line of type and way-out words, such as `Uses: canvas, png`).

## The ten headings of a type guide

`# <Type>`, then `## When to use it`, `## Files`, `## Write order`, `## Layout`, `## What the user owns`, `## Worked example`, `## Common mistakes`, `## See it`, `## Before you say done`. The last tick is always "You looked at the pictures, and your reply says in one line what you made and how it is laid out." A new type adds its own guide with the same headings.

## Lines that depend on a type being shipped

A line that starts `[whiteboard] ` or `[data] ` is kept by the build only when that type ships, and the marker is removed. A line that starts `[!whiteboard] ` or `[!data] ` is kept only when it does not. Every recipe that names a whiteboard or a data page has a `[!...]` line for the build without it (a page with an inline SVG diagram, or a page built from the user's file), so the agent never offers a type the user cannot open. Nothing else in the files names an unshipped type. The marker list is closed; the build refuses any other.

## What this build ships

This build ships page, canvas and design system. The guides describe only what exists: rows and flows of up to 20 screens, directions, options, tweaks, decks, Present, the exports, Hand off, references, `dc look`. Features that arrive with later releases (free arranging and notes, several walls, new size kinds, hand styling, picture slots, link cards) are added to `reference/canvas.md` by the release that ships them, so the guide never describes something the build cannot do.

## Sizes

Measured on the source files, in characters. Each guide stays under the 12,000 cap, and the filtered totals under 90,000.

| File | With nothing shipped | With every type shipped |
|---|---|---|
| Chooser | 1,204 | 1,699 (cap 1,750) |
| `choose.md` | 3,698 | 4,573 |
| `recipes-make.md` | 11,193 | 11,493 |
| `recipes-plan.md` | 9,117 | 10,365 |
| `page.md` | 4,240 | 4,240 |
| `canvas.md` (with section 7) | about 7,470 | about 7,470 |
| `system.md` | 3,388 | 3,388 |
| `see.md` | 3,196 | 3,465 |
| `ways-out.md` | 3,784 | 3,952 |
| `questions.md` | 4,589 | 4,589 |

## Keeping it true

Recipes name real things: preset ids, Export entries, viewport sizes, limits. When a feature changes (a renamed export, a new limit), the same piece of work updates the recipe. Sizes and limits quoted in the guides match `src/shared/limits.ts`: 20 screens in a row or flow, 120 screens in a canvas, 8 viewports, 12 tweaks, 24 artboards a check run, and the look limits (4 targets, 12 pictures, 1,600 px a side, 6 tiles, 6 animation frames).

Code: `rules/CHOOSER.md`, `rules/reference/*.md`, `rules/DESIGN-RULES.md`, `rules/WAYS-OUT.md`, `rules/QUESTIONS.md`; the build is `scripts/build-skill.mjs` with `src/shared/agent/skill-doc.ts` and the line filter.
