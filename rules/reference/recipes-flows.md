# Recipes: flows, integrations and diagrams

All of these are whiteboards (reference/whiteboard.md has the files). Same fields as recipes-make.md. Read "How to import", then the one recipe that fits.

## How to import

Anything with arrows and decisions: write it as a Mermaid flowchart and let Design Chamber lay it out. Never work out positions by hand.

1. Make the folder with `artifact.json`.
2. Write the diagram to a file outside the Designs folder, such as `flow.mmd`.
3. `dc board <slug> import flow.mmd` (`--page <id>` for another board page). It adds shapes, labelled lines and a section per `subgraph` below what is there, and deletes nothing.
4. `dc check <slug>`, and look at the picture.

What it reads:

- `flowchart TD` (top down) or `flowchart LR` (left to right).
- `[Step]`, `{Question?}`, `([Start or end])`, `[(Database)]`. The part before the bracket is the item's id: use clear ones, you need them later.
- `-->|label|`, and `-.->|label|` for a dashed line. `<br>` for a new line in a label.
- `subgraph id [Title]` to `end`.

What it refuses, writing nothing: sequence, class, state, ER and Gantt diagrams (R40 to R42 say what to draw instead); and, naming the line, settings at the top (`%%{ }%%`, `---`), other shapes such as `[[ ]]` or `{{ }}`, `<-->` (draw two lines), `--o` and `--x`, and HTML in a label. `style`, `classDef`, `:::` and `click` are left out, with a note. A Markdown outline loses its code blocks.

Import a flow once. To change it later edit its items in `board.json`; a second import adds a second copy. Colours come after: give items `"color"`, green for a good end, pink for a failure, gray for "nothing happens".

A note that a line runs through a shape: look at it on the board first. The app draws lines round shapes, and the check's picture doesn't always. A label that covers another one, or a line you can't follow, is real: split the flow in two.

**R36 Integration flow with branches**

They say: "an integration flow for Stripe to our database", "map our webhook logic with all the conditions".
Make: a whiteboard, by import. Say: "I'll draw the flow on a whiteboard with every outcome as its own branch, failures and retries too, so you can move and change any of it."
Layout: read the handler, the routes and the queue settings first, and name the files in your reply. No code to read? Draw the usual path for the services they name, start each guess with "Assumed:", and list the guesses in your reply. Then:
- One `subgraph` per system or stage, in the order things happen.
- One question per condition in the code, with a label on every line that leaves it. More than two outcomes is one question with three or four lines, not a chain of yes and no.
- Always ask of each step: what if it's fake, arrives twice, fails, or is something we don't know?
- Every path reaches an end shape. Failures are dashed.
- Retries are a second small flow, "When any save or email fails", imported after the first. Lines from every step back to one retry box can't be read.
- Up to about 15 shapes a flow. More: a second flow, or another board page.

The main flow, one question with four outcomes:
```mermaid
flowchart TD
  subgraph stripe [Stripe]
    event([Payment event sent])
  end
  subgraph check [Our app: is it real and new?]
    signed{Signature valid?}
    reject([Answer 400 and log it])
    seen{Seen this event before?}
    skip([Answer 200, change nothing])
  end
  subgraph act [Our app: update the order]
    kind{Which event?}
    paid[Mark the order paid]
    failed[Mark the payment failed]
    refund[Mark the order refunded]
    other([Log it and stop])
  end
  subgraph people [Customer]
    receipt([Gets the receipt])
    ask([Gets a new payment link])
    told([Gets the refund note])
  end
  event --> signed
  signed -.->|no| reject
  signed -->|yes| seen
  seen -->|yes| skip
  seen -->|no| kind
  kind -->|succeeded| paid --> receipt
  kind -.->|declined| failed --> ask
  kind -->|refunded| refund --> told
  kind -->|anything else| other
```
The retry loop and the way out of it:
```mermaid
flowchart TD
  subgraph retry [When any save or email fails]
    try[Try the step]
    ok{Worked?}
    done([Carry on])
    left{Fewer than 3 tries?}
    wait[Wait 1, 5, then 30 minutes]
    alert([Alert the on-call engineer])
  end
  try --> ok
  ok -->|yes| done
  ok -.->|no| left
  left -->|yes| wait --> try
  left -.->|no| alert
```
They can then: move shapes, reroute lines, change labels, add notes and more branches.
Way out: the board itself, or link it in the coding chat that builds the integration.
Ask first:
1. What starts it? **The event I found in the code.**
2. Which outcomes branch? **Success, declined, refunded, anything else.**
3. What happens when a step fails? **Three tries, then tell someone.**
4. Can the same event arrive twice? **Yes, so the flow checks for it.**
5. Who is told, and where does each path end? **My draft.**
Not: only the good path with a note saying "handle errors".
Uses: whiteboard

**R19 Integration or architecture plan**

They say: "how our systems connect", "an architecture diagram of this repo".
Make: a whiteboard with one section per system or boundary, shapes for services and lines labelled with what flows. Read the project's code and config first and name your sources. Say: "I'll draw this on a whiteboard so you can move the boxes and reroute the arrows."
Layout: `flowchart LR`, a `subgraph` per system, one shape per service, `[(Name)]` for a database, one labelled arrow per flow (event, API call, direction). Add a small legend when you use colour. When it has decisions, it is R36.
They can then: move boxes, reroute arrows, add notes.
Way out: the board itself, or link it in the coding chat.
Ask first:
1. Which systems? **The ones I found in the repo.**
2. How much detail? **Services and data flows, no servers or networks.**
3. What must it answer? **Your question.**
Not: a picture of a diagram in a page. Hand off is for screens, not diagrams.
Uses: whiteboard

**R37 Automation**

They say: "when a lead comes in, tell sales and add them to the CRM", "a Zapier-style flow".
Make: a whiteboard, by import, as R36. Say: "I'll draw the automation with its conditions, and what happens when a step fails."
Layout: `flowchart LR`: the trigger, the conditions, then the actions. One shape per action, named by app and verb: "Slack: tell #sales". Actions that happen together leave the same shape side by side. End with what a person sees.
They can then: move steps, change conditions, add notes.
Way out: the board. Say that it is a plan: it doesn't run anything.
Ask first: the trigger, the conditions, and what happens if a step fails? **A new lead; by company size; try again once, then email you.**
Not: a claim that the automation is live.
Uses: whiteboard

**R38 Swimlanes: who does what**

They say: "who does what in support", "a swimlane of our approval process".
Make: a whiteboard, by import. Say: "I'll draw one lane per role, so you see each handover."
Layout: `flowchart LR` with one `subgraph` per role and each step in the lane of whoever does it. Three to five lanes. Every line that changes lane is a handover: label it when something is passed on.
They can then: move steps between lanes, rename roles.
Way out: the board.
Ask first: which roles, and where does it start and end? **Customer, support, engineers; from the first message to the answer.**
Not: a team chart. That is R21.
Uses: whiteboard

**R39 Decision tree**

They say: "help people choose a plan", "a tree for which refund applies".
Make: a whiteboard, by import. Say: "I'll draw it as questions, with one answer at the end of each path."
Layout: `flowchart TD`, questions in `{ }`, answers in `([ ])`, a label on every line. The question that rules out most goes first. Four questions deep at most. The same answer may appear twice: that reads better than crossing lines.
They can then: move, reword, add a branch.
Way out: the board. To put it in front of users, a canvas flow with one question per screen (R3).
Ask first: which questions, and what are the possible answers? **My draft from your plans.**
Not: a question that nobody could answer about themselves.
Uses: whiteboard, canvas

**R40 The states something can be in**

They say: "the states an order can be in", "the life of a support ticket".
Make: a whiteboard, by import, written as a flowchart. Say: "I'll draw each state as a shape and each change as a labelled line."
Layout: `flowchart LR`. States are nouns ("Paid"), lines are what causes the change ("we ship"). Start and end states in `([ ])`. Read the list of states in the code first, and point out any that nothing leads to or that nothing leaves.
They can then: move states, relabel changes.
Way out: the board.
Ask first: whose states? **The ones in your code.**
Not: a Mermaid state diagram. The import refuses it.
Uses: whiteboard

**R41 Database map**

They say: "a diagram of our database", "how do our tables relate".
Make: a whiteboard, written by hand in `board.json`. Say: "I'll draw each table as a real table you can edit, with lines between them."
Layout: one `table` item per database table, `"header": {"row": true}`, the name in the first row, then a row per column: name and type, "to customers" for a link. Ten tables at most, the busiest in the middle. This one needs positions: `"w": 280`, 44 of height per row, 200 between tables. Lines `"route": "elbow"` with a short label, "has many".
They can then: move tables, edit cells, add notes.
Way out: the board.
Ask first: every table or the core ones, and every column? **The ten most used; keys and the columns that matter.**
Not: a Mermaid ER diagram. The import refuses it.
Uses: whiteboard

**R42 "Here is a diagram, make it editable"**

They say: a pasted Mermaid block, "put this in my board", "the login sequence as a diagram".
Make: a whiteboard, by import. Say: "I'll import it, so every box and line can be moved."
Layout: import it as it is. Styles and clicks are left out: pass the note on. If a line is refused, take out only that line and say what you left out. A sequence diagram becomes `flowchart TD` with a `subgraph` per party and numbered labels ("1. sends the password"). Mermaid mind maps and Markdown outlines (nested lists) import as mind maps.
They can then: everything a board allows.
Way out: the board.
Ask first: a new board or one you have? **A new one.**
Not: a redraw from memory. Keep their words and ids.
Uses: whiteboard
