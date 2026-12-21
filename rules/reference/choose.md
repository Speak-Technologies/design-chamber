# Choosing what to make

Pick the type before you write a file. The type decides the folder, the files, the sizes and what the user can do with it afterwards.

## The types

| Pick | It is | Use it for | Not for |
|---|---|---|---|
| **Page** | one `index.html` shown full screen, at the design's sizes | a landing page, one email, a poster, an invite, a one-page report | several screens (canvas) |
| **Canvas** | screens side by side, each at one or more sizes; rows, flows, directions | app screens and flows, a site with several pages, carousels, ad sets, decks, storyboards, options to compare | one scrolling page (page) |
| **Design system** | `_systems/<id>/`: tokens, type, components, brand | a look a team reuses across designs | a one-off design; build it with `/design-system`, never by hand inside a design |
[whiteboard] | **Whiteboard** | a free board the user moves by hand: stickies, shapes, arrows, sections, mind maps, pictures | mind maps, brainstorms, retros, journeys, architecture and integration maps, roadmaps, moodboards | anything that ships as exact screens; real numbers |
[data] | **Data page** | numbers, charts and tables drawn from the user's datasets; every number traces to its rows | KPI dashboards, reports, data stories on real data | a product's dashboard screen with sample numbers (canvas) |

PDF, pictures, slides, Present and Hand off are ways out of a type, never a type of their own, and you never write them by hand. A `references/` folder holds what the user gives you to work from; design assets go in `assets/`.

## How to choose

Go down the list and stop at the first line that fits.

- It ships as screens, or has an exact pixel size: a page (one) or a canvas (several, or several sizes).
[whiteboard] - It is ideas, a map or a plan the user will drag around: a whiteboard.
[!whiteboard] - It is a map or a plan: a page with an inline SVG diagram. Tell the user it can't be moved by hand yet.
[data] - It uses the user's real numbers, which they will act on: a data page. Sample numbers inside a product screen: a canvas.
- It is a look to reuse: a design system, then designs that use it.
- Several jobs in one request: one item per job, each in its own folder. See Combining below.
- They ask for a PDF, slides or pictures: make the type that exports well, then point at Export. Never hand-write a PDF, PPTX or PNG.
- The type the user names wins. If it is not the best fit, do it anyway and say in one line what the other type would give them.

## Say it in one line

Before the first file, say which type and why, and name the other choice. Then ask your one round of questions in the same message (`reference/questions.md`), so the choice costs no extra turn. If the user picks the other one, switch before you write anything.

Not sure between two? Ask about the type only when two fit equally. Otherwise decide.

## Combining

One item per job, each in its own folder, each shown in your reply with a DesignCard. Ask before making more than two items in one turn: "I'd make three things: ... Start with all three, or just the canvas?"

- A brand with no system, then its designs: make the system with `/design-system`, then the canvas or page that uses it.
[whiteboard] - Find the story, then design it: a whiteboard for the plan, a canvas for the screens.
[data] - Design with true numbers: a data page for the numbers, a canvas or deck that shows parts of it.

## Common wrong picks

- A tall page made of board-like sections that are slides, cards or screens: a canvas with one screen per board.
[whiteboard] - A workshop board (brainstorm, retro, journey, architecture map): a whiteboard, not a canvas.
[!whiteboard] - A workshop board (brainstorm, retro, journey, architecture map): a page for now, not a canvas. It is a plan, not screens.
[!data] - A dashboard brief: a design of the app's own screen is a canvas (R27); numbers from the user's file are a page (R25). Ask which if the words don't say.
- A deck as one long page: a canvas on the slide size.
- A carousel as one wide page sliced later: one screen per slide.
- A copy of a screen per device (`home-phone.html`): one responsive file, several sizes.
[whiteboard] - A diagram drawn as pictures of another tool: whiteboard items.
[data] - Real numbers typed into HTML: a data page.
- A design system inside a design folder: `/design-system`.

## Find a recipe

Find the user's words here, open the one file named, and search it for the number (`**R6 `). Read that recipe, not the whole file. Then read the guide of the type it makes. Nothing fits? Take the closest and say so.

**`reference/recipes-social.md`**: posts, ads and videos

| They say | Recipe |
|---|---|
| carousel, slides for IG, swipe post | R6; for LinkedIn R7 |
| one post, an announcement, a picture for LinkedIn | R31 |
| a week of posts, quote cards, testimonials | R32 |
| ads, banners, all the sizes, headline tests | R8 |
| story, reel, TikTok, poll | R9 |
| thumbnail, cover, header, profile banner | R33 |
| animated post, MP4, video, make it move | R34 |
| explainer, promo video, storyboard | R15 |
| content calendar, posting plan | R35 |
| campaign, everything for the launch | R10 |

**`reference/recipes-make.md`**: sites, decks, print, email and brand

| They say | Recipe |
|---|---|
| landing page, homepage, pricing, waitlist, case study, what's new | R1 |
| whole website, several pages | R2 |
| pitch deck, slides, presentation | R11; with the user's numbers R12 |
| poster, flyer, menu, leaflet, business card | R13 |
| email, newsletter, receipt, welcome series | R14 |
| proposal, invoice, CV, one-pager | R47 |
| logo, app icon | R48 |
| design system, brand guidelines | R28 |

**`reference/recipes-app.md`**: product screens

| They say | Recipe |
|---|---|
| onboarding, checkout, app flow | R3 |
| options, three takes, bolder | R4 |
| wireframes, low fi | R5 |
| prototype, clickable, user test | R45 |
| states, empty states, error screens | R46 |
| swipe cards, bottom sheet, panel that opens | R52 |
| redesign, looks dated, freshen up | R43 |
| review, feedback, what's wrong | R44 |
| like this site, match our app | R29 |
| it's done, build it | R30 |

[whiteboard] **`reference/recipes-flows.md`**: anything with arrows
[whiteboard] 
[whiteboard] | They say | Recipe |
[whiteboard] |---|---|
[whiteboard] | integration flow, webhook, conditions, branches, retries | R36 |
[whiteboard] | architecture, how our systems connect | R19 |
[whiteboard] | automation, when this then that, Zapier | R37 |
[whiteboard] | swimlane, who does what, handover | R38 |
[whiteboard] | decision tree, which one should I pick | R39 |
[whiteboard] | states of an order, life of a ticket | R40 |
[whiteboard] | database diagram, tables, schema | R41 |
[whiteboard] | here is a Mermaid file, sequence diagram | R42 |
[whiteboard] 
**`reference/recipes-plan.md`**: thinking, planning and numbers

| They say | Recipe |
|---|---|
| mind map, outline, topics | R16 |
| brainstorm, ideas | R17 |
| retro | R18 |
| journey map | R20 |
| sitemap, org chart, team structure | R21 |
| roadmap, now next later | R22 |
| timeline, launch plan, dates and owners | R23 |
| kanban, 2 by 2, SWOT | R24 |
| moodboard | R49 |
| group these notes, themes, research | R50 |
| story map, first release, MVP | R51 |
| dashboard of our numbers, KPIs, a CSV | R25 |
| monthly report, tell the story of the numbers | R26 |
| the dashboard screen of our app | R27 |

No recipe needed:

- "Make it move", "add a glow", "make it feel premium" on a design that exists: edit it, with `reference/motion.md`.
- "Dark mode for this": edit its tokens.css (a dark value per colour under `prefers-color-scheme: dark`), then `dc look <slug> <screen> --scheme dark`.
[!whiteboard] - A diagram, an integration flow or a swimlane: a page with an inline SVG. Every decision has a labelled line per outcome, every path ends, failures included.
