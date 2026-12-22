# Recipes: thinking, planning and numbers

Same fields as recipes-make.md. Plans, maps and real numbers are not screens, so they are not a canvas.

Integration flows, architecture, automations, swimlanes, decision trees and database maps are in recipes-flows.md (R19, R36 to R42). When they want one to share, point them to the board's Export menu: don't make the file yourself.

A dashboard brief has two readings. A dashboard of the user's own numbers is R25 (a page). A design of their app's dashboard screen is R27 (a canvas). If the words don't say which, ask the one question in R27.

**R16 Mind map**

They say: "a mind map of our Q3 goals", "turn these notes into a mind map".
Make: a whiteboard with one mind map, written as a tree with no positions. Design Chamber lays it out. Say: "I'll make a mind map on a whiteboard, so you can grow it and move branches yourself."
Layout: the centre topic, four to seven branches, then to the depth asked. Labels of one to four words, one idea each.
Notes or an outline they already have: save it as a Markdown list outside the folder and run `dc board <slug> import notes.md`. Nested lines become branches, in their words.
They can then: grow the map from the keyboard, drag branches, collapse them, change the layout, comment.
Way out: Export.
Ask first: the centre topic, and how deep? **Your topic; three levels.**
Not: a flowchart with decisions (R36).
Uses: whiteboard, png, pdf

**R17 Brainstorm**

They say: "brainstorm names", "ideas for the campaign".
Make: a whiteboard with the question in a section at the top, three sections for ideas and one for parked ones. Your ideas go in as stickies, a few per section. Say: "I'll set up a board with some ideas to start, and you add and move your own."
Layout: one short idea each. Group by theme, not by who said it.
For a live session add a timer and a counter of the ideas (Tools for a session in the guide).
They can then: add stickies, move them, cluster them, comment.
Way out: Export.
Ask first: the question, and how many ideas to start with? **Yours; eight.**
Not: a finished plan. When they pick, plan it (R22, R23).
Uses: whiteboard, png, pdf

**R18 Retro**

They say: "a retro board", "sprint retro".
Make: a whiteboard with sections for what went well, what didn't and actions. Seed it only with notes the user gave you; otherwise leave it empty under clear headings. Say: "I'll set up the retro board for you and the team to fill in."
Layout: the three headings in plain words, a short line under each saying what goes there.
Add a timer for the writing and a checklist for the actions.
They can then: add and move stickies, group them, turn the biggest into actions, comment.
Way out: Export.
Ask first: do you have notes to start from? **Only the ones you give me.**
Not: invented complaints. Never write the team's feedback for them.
Uses: whiteboard

**R20 User journey map**

They say: "a journey map for new customers".
Make: a whiteboard with stages across the top and a row each for actions, thoughts, feelings, pain points and ideas. Say: "I'll map the journey on a whiteboard, one column per stage."
Layout: five to seven stages, a short phrase in each cell, pain points marked.
They can then: edit cells, move stickies, add stages, comment.
Way out: Export.
Ask first: whose journey, and which stages? **New customers; the stages I propose.**
Not: the screens themselves. Make those as a canvas flow (R3).
Uses: whiteboard, canvas

**R21 Sitemap or org chart**

They say: "a sitemap", "our team structure".
Make: a whiteboard with a mind map in the downward layout. Say: "I'll draw it as a tree on a whiteboard, so you can move branches."
Layout: one box per page or person, children below their parent, real names.
They can then: grow and move branches, comment.
Way out: Export.
Ask first: how deep? **Three levels.**
Not: a flow between screens (R3).
Uses: whiteboard

**R22 Roadmap**

They say: "a product roadmap", "now, next, later".
Make: a whiteboard with Now, Next and Later (or one per quarter), one sticky per item, colour by theme with a legend. Say: "I'll lay the roadmap out on a whiteboard, so you can move items between columns."
Layout: if the roadmap lives in a tracker you can read, say the board is a snapshot and offer to refresh it when asked.
They can then: move items, recolour them, add new ones, comment.
Way out: Export.
Ask first: the horizon, and where do the items come from? **Three quarters; the tracker you can see, else your list.**
Not: a dated project plan (R23).
Uses: whiteboard, pdf

**R23 Timeline or launch plan**

They say: "a launch timeline", "the project plan to March".
Make: a whiteboard with a dated line, milestones and owners. Say: "I'll lay the plan out on a whiteboard, so you can slide milestones around."
Layout: dates on the line, one milestone per marker, an owner under each. A page also suits a polished one-pager for others.
They can then: move milestones and add new ones, comment.
Way out: Export.
Ask first: the start and end dates? **Today to the date you give me.**
Not: a list of tasks with no dates.
Uses: whiteboard, page, pdf

**R24 Kanban, 2 by 2 or SWOT**

They say: "a kanban board", "a 2 by 2 for the options", "a SWOT".
Make: a whiteboard with a section per column or quadrant. Say: "I'll set up the board, and you move things between sections."
Layout: clear headings, a few real items to start, the axes of a 2 by 2 named.
They can then: move stickies between sections, comment.
Way out: Export.
Ask first: what goes on it? **The items you give me.**
Not: invented items.
Uses: whiteboard

**R25 Live KPI dashboard**

They say: "a dashboard of our signups", "weekly KPIs from the database".
Make: a data page. Say: "I'll make a data page, so every number traces back to its rows. Give me a newer file and it updates."
Layout: datasets from the files. A database: save a CSV into sources/ yourself with a tool that only reads, else ask the user to export one. No file at all: ask for it, or offer made-up rows with "Sample" in the page's title and the dataset's. Then headline numbers, two to four charts, a table; a one-line summary per chart written with placeholders, never typed numbers.
They can then: trace any number, present it, have it read aloud, and ask you for changes.
Way out: Export.
Ask first: the question it answers, the source, the range? **Your question; the file you gave me; the last six months.**
Not: numbers typed into HTML. Never ask for a password. A design of the app's own dashboard screen with sample numbers is R27, a canvas.
Uses: data, png, pdf

**R26 Monthly report or data story**

They say: "the monthly report", "walk the board through the numbers".
Make: a data page with a story, one or two parts per step. Say: "I'll make a data page with a story, so each step shows the numbers it talks about."
Layout: one point per step, a headline first, the number or chart that proves it.
They can then: step through the story, present it, have it read aloud, trace any number, and ask you for changes.
Way out: Export.
Ask first: the point of each step? **The three biggest changes since last month.**
Not: charts with no sentence saying what to see.
Uses: data, present, pdf

**R27 A product's dashboard screen**

They say: "design the analytics screen for our app", "an admin dashboard UI".
Make: a canvas. The data-dense-dashboard preset suits when nothing else decides the look. Say: "This is a design of your app's screen, so it's a canvas with sample numbers."
Layout: sample numbers that look real, each marked as sample (a small "sample" tag or data-placeholder). Show loading, empty and error states on their own screens.
They can then: click through in Play, comment, change text.
Way out: pictures, PDF, or Hand off when it's done.
Ask first: is this a design for your app, or a dashboard of your real numbers? **A design for the app.**
Not: real numbers the user will act on.
Uses: canvas, handoff

**R49 Moodboard**

They say: "a moodboard for the rebrand", "collect some looks".
Make: a whiteboard with pictures. Say: "I'll set the pictures out by theme on a whiteboard, so you can move them and drop your own in."
Layout: two or three directions, a section each: its name, three words for the feel, four to six pictures, five colours, one line of type. Use the pictures they gave you. Where one is missing, a box that says what to look for ("Photo: hands at work, warm light").
They can then: move pictures, add their own, write notes on them, comment.
Way out: the direction they pick becomes a design system (R28) or a canvas with options (R4).
Ask first: do you have pictures, and which feelings should it have? **Yours if you have them; my three words.**
Not: pictures taken from the web without asking.
Uses: whiteboard, system, canvas

**R50 Affinity map from research notes**

They say: "group these 40 interview notes", "find the themes in this feedback".
Make: a whiteboard, one section per theme, one sticky per note. Say: "I'll group the notes by theme on a whiteboard, in their own words, so you can move any I put in the wrong place."
Layout: read them all before naming a theme. Five to seven themes, each named as a finding ("People don't trust the total"), not a topic ("Pricing"). Keep every note, word for word, with who said it. One group called "Doesn't fit yet". The number of notes in each heading.
They can then: move notes, rename themes, comment.
Way out: a short summary in your reply, with the three biggest themes.
Ask first: keep the exact words, and may names be shown? **Exact words; initials only.**
Not: notes you tidied, merged or made up.
Uses: whiteboard

**R51 User story map**

They say: "a story map for the MVP", "what goes in the first release".
Make: a whiteboard. Say: "I'll lay the user's steps across the top and the stories under each, so you can drag them between releases."
Layout: the user's steps across the top, five to eight, in the order they happen. Under each, the stories. Two bands: first release, later. The first release must let someone finish the whole task, even if roughly.
Build it as two sections, "First release" and "Later", each with "arrange": "row", holding one "column" section per step.
They can then: move stories between releases, add their own, comment.
Way out: the first release becomes the screens to design (R3).
Ask first: whose steps, and what must the first release prove? **The main user; that one person can finish the task.**
Not: a list of features by team.
Uses: whiteboard, canvas
