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

Each recipe has the same fields: They say, Make, Layout, They can then, Way out, Ask first, Not, Uses.

- `recipes-make.md`: R1 landing page · R2 website with several pages · R3 app flow · R4 compare directions · R5 wireframes · R6 Instagram carousel · R7 LinkedIn carousel · R8 ad set in several sizes · R9 story or reel cover · R10 campaign kit · R11 pitch deck · R12 deck with real numbers · R13 poster, flyer, print · R14 email · R15 motion storyboard
- `recipes-plan.md`: R16 mind map · R17 brainstorm · R18 retro · R19 integration or architecture plan · R20 user journey · R21 sitemap or org chart · R22 roadmap · R23 timeline · R24 kanban, 2 by 2, SWOT · R25 live KPI dashboard · R26 monthly report · R27 a product's dashboard screen · R28 brand or design system · R29 make it look like this · R30 hand off to developers
