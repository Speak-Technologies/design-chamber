# Recipes: app screens, flows, prototypes, redesigns, reviews and handoff

Same fields as recipes-make.md. Skip a question the user or the project has already answered.

**R3 App flow**

They say: "the onboarding flow", "the checkout".
Make: a canvas with a flow. Say: "I'll make a canvas with each step as a screen in one numbered row, so you can click through it."
Layout: one screen per step, each with "flow": "Onboarding", in order, all at one viewport (Phone 390×844 for a phone app). The wall adds the numbers, so keep them out of titles. Link each step to the next. Many errors on one step: keep the flow for the good path and put that step's states in a row under it.
They can then: play it as a click-through, present it, comment on any step.
Way out: Present, PDF, or Hand off, which sends one picture per step.
Ask first:
1. Phone or desktop? **Phone.**
2. Which steps? **Here's my list: welcome, account, team, first project, done.**
3. Which states? **Empty and error on the account step.**
Not: a journey with feelings, channels and pain points. That is a journey map, not a flow.
Uses: canvas, present, pdf, handoff

**R4 Compare directions**

They say: "three takes on the home page", "try a bolder pricing page".
Make: a canvas. Say: "I'll put the options side by side on one canvas so you can compare them and keep the one you like."
Layout: nothing exists yet: new screens in one row, "row": "Home", as home-a, home-b, home-c. A screen already exists and they'll keep one version: leave it and mark each new version "direction": { "of": "pricing", "letter": "A", "name": "Bold" }, two to four of them.
They can then: keep a direction with one click; the others step aside.
Way out: Hand off asks them to keep one direction first.
Ask first:
1. How many options? **Three.**
2. What should change between them? **Layout and type. Same content.**
Not: separate design folders, unless they ask for them.
Uses: canvas

**R5 Wireframes**

They say: "rough wireframes", "low fi first".
Make: a canvas in grey. Say: "I'll make grey wireframes with real labels, so we agree the layout before the look."
Layout: as R2 or R3, plain boxes and real words, one shared grey tokens.css.
They can then: comment and ask for changes before any colour goes in.
Way out: pictures or PDF to share.
Ask first:
1. Which screens? **Here's my list.**
2. How rough? **Grey boxes with real labels and button text.**
Not: lorem ipsum. Write the real words, even in a wireframe.
Uses: canvas, png, pdf

**R45 Clickable prototype**

They say: "a prototype to test with users", "make it clickable".
Make: a canvas, linked. Say: "I'll link the screens so you can click through the whole task in Present."
Layout: write the task in one sentence first ("Book a class for Sunday"). One screen per step in a "flow", plus the wrong turns people will take. Every link with data-dc-goto. Every button on the path goes somewhere; one that isn't built goes to a small "Not in this test" screen with a way back.
Check: walk every link yourself against the screen list. No dead ends, and a way back from every screen.
They can then: run it full screen on a laptop or phone, comment.
Way out: Present.
Ask first: which task, and on which device? **The main one in your brief; phone.**
Not: real accounts, typing that is saved, or real payments.
Uses: canvas, present

**R46 States and empty screens**

They say: "all the states of our button", "empty states for the whole app".
Make: a canvas, one row per control or screen. Say: "I'll lay every state out side by side, so a missing one shows."
Layout: a control: rest, hover, focus, pressed, disabled, loading, error, in one screen with labels, drawn as still states. A screen: loading, empty, error, full, and one with very long words, a screen each in one "row". An empty state says what will be here and has the button that fills it.
They can then: comment on one state, change the words.
Way out: pictures, or Hand off.
Ask first: just this once, or for reuse? **For reuse: put them in the design system (R28).**
Not: "No data" with nothing to press.
Uses: canvas, system, handoff

**R52 Phone screen with swipes or a panel that opens**

They say: "cards you can swipe", "swipe left to skip, right to save", "a panel that opens from the card you tap", "a bottom sheet".
Make: a canvas at 390×844. Say: "I'll make it move the way it should on a phone, so you can try it in Play."
Layout: one screen with working motion. The code is in reference/motion.md sections 4 and 5.
- A swipe row scrolls and snaps, with the next card showing at the edge.
- A stack of cards: the top one follows the finger, leaves past a third of its width, else springs back. A tap opens its details; a drag never does. One button per direction does the same.
- A panel grows out of the card that was tapped and shrinks back into it. It lives in the same file, closed: it is a state of the screen, not a variant.
- Add the open state as a second screen, in one "row" with the first, only when they need a picture of it (export, hand off, pins). It is a copy with the panel open, so change both together.
Check: dc check, then ask the user to try it in Play: click-started motion can't be pictured.
They can then: try it in Play, comment.
Way out: Present on a phone, or Hand off with INTERACTIONS.md.
Ask first: what does each swipe do, and how should it feel? **Left for next, right for back; as in your app, else calm.**
Not: a swipe as the only way to delete or leave.
Uses: canvas, present, handoff

**R43 Redesign something that exists**

They say: "redesign our homepage, it looks dated", "freshen up this screen".
Make: a canvas. Say: "I'll rebuild today's version first, then put two new ones beside it so you can compare."
Layout: one row: home-now, home-a, home-b. Rebuild today's version from the code or a capture in references/, with its real words. Then a safe version (same structure, better type, space and order) and a bold one (new structure). Same content in all. In your reply list what was wrong and what you changed, three lines at most.
They can then: compare, comment on either, keep one.
Way out: Hand off, once one is kept.
Ask first:
1. What must stay? **The content, the logo and the colours.**
2. How far can I go? **One safe version and one bold one.**
3. What isn't working today? **My reading of it, listed.**
Not: a new brand. Not new features either: suggest them in words.
Uses: canvas, references, handoff

**R44 Review a design**

They say: "review this", "what's wrong with my checkout", "give me feedback".
Make: no design files, and no changes to theirs. The report and pictures dc check saves in .chamber/ are fine. Say: "I'll look at it first and tell you what I'd fix. I won't change anything yet."
Layout: run dc check and open every picture before you form a view, then dc look for what is too small to read. Reply with what works in one line, then at most eight findings, the worst first. Each has the screen and element, what a person would run into, and the fix. Mark which are facts (contrast 2.9:1, the button is off the screen) and which are your taste.
They can then: say "fix 1, 3 and 4".
Way out: none until they ask for changes.
Ask first: what is it for, and who uses it? **Read from the design; ask only if you can't tell.**
Not: a rewrite, or a list of twenty nits.
Uses: page, canvas

**R29 Make it look like this**

They say: "like stripe.com", "match this screenshot", "use our app's look".
Make: the type the job needs. Say: "I'll follow the look in your references and your project."
Layout: the look comes from references/ (the user captures a URL, you never do) or from the project, its system or design files first. Read every reference and its note before the first change. Never copy a reference's text, logo or pictures unless its note says so.
They can then: add more references and comment on how close it is.
Way out: as the type you made.
Ask first: which file or site, and what to take from it? **The one you gave me; the layout and type, not the words.**
Not: copying someone else's brand.
Uses: references, page, canvas

**R30 Hand off to developers**

They say: "it's done, build it", "give this to the dev".
Make: nothing new. Say: "It's ready to hand off. Use Hand off in the viewer."
Layout: write INTERACTIONS.md at the design's root for what a link can't show: validation, hover, loading and errors, one line each. Have the user keep one direction per screen first.
They can then: start a coding chat with the bundle in the project they pick.
Way out: Hand off, which also saves a ZIP.
Ask first: which project builds it? **The one the design came from.**
Not: writing into handoff/. Design Chamber replaces it each time.
Uses: handoff
