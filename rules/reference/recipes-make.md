# Recipes: things that ship as visuals

Find the closest job and follow it. Say is your one line before the first file. Ask first is your one round of questions, each with a bold default.

**R1 Landing page**

They say: "a landing page for our app", "a homepage".
Make: a page. Say: "I'll make this as a page, so you can scroll it like the real thing at laptop and phone size."
Layout: one index.html. Viewports from the project, else Laptop 1280×800 and Phone 390×844. One responsive file, never a copy per size.
They can then: change the text and tweaks by hand, comment on any element, send the comments back.
Way out: Export as ZIP, one HTML file, pictures or PDF. Offer Hand off when it's done.
Ask first:
1. Who is it for, and what's the one thing they should do? **Sign up for the free plan.**
2. Which sections? **Hero, how it works, three features, proof, pricing, questions.**
3. Copy and pictures? **Real copy from me, labelled placeholders for pictures.**
Not: three heroes to choose from. Use a canvas with the options in one row (R4).
Uses: page, zip, html, png, pdf, handoff

**R2 Website with several pages**

They say: "our marketing site", "home, pricing, about and contact".
Make: a canvas. Say: "I'll make a canvas with one screen per page, so you see them side by side and can click through."
Layout: one screen per site page (screens/home.html, ...), each its own row, at Laptop and Phone. Link the pages with data-dc-goto or a relative link.
They can then: click through in Play, change text, comment per page.
Way out: pictures, PDF, or Hand off when it's done.
Ask first:
1. Which pages? **Home, pricing, about, contact.**
2. Which sizes? **Laptop and phone.**
Not: still working out the pages. Map them first, design second.
Uses: canvas, png, pdf, handoff

**R3 App flow**

They say: "the onboarding flow", "the checkout".
Make: a canvas with a flow. Say: "I'll make a canvas with each step as a screen in one numbered row, so you can click through it."
Layout: one screen per step, each with "flow": "Onboarding", in order, all at one viewport (Phone 390×844 for a phone app). The wall adds the numbers, so keep them out of titles. Link each step to the next.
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

**R6 Instagram carousel**

They say: "an Instagram carousel about our new feature", "10 slides for IG".
Make: a canvas with the slides as one flow. Say: "I'll make a canvas with the slides in one numbered row, each 1080 by 1350, so each one exports as its own picture."
[whiteboard] Then offer the other choice: "A whiteboard works too if you'd rather move every piece yourself."
Layout: one viewport { "id": "post", "label": "Instagram 4:5", "width": 1080, "height": 1350 }, or 1080 by 1080 for square. One screen per slide, slide-1 to slide-7, each with "flow": "Carousel" so the wall numbers them (a flow holds up to 20). Each screen is exactly one slide tall, with no scroll. The first slide hooks, the last one asks for the action. Text 32px or more: people read it on a phone.
For a seamless swipe, draw each half of a shape on its own screen at matching positions, then check the join with dc look <slug> flow:Carousel.
[whiteboard] On a whiteboard instead: one section per slide with the preset "4:5" (square and story presets exist too), in a row. Each section exports as its own picture.
They can then: change the text, comment on any slide.
Way out: Export, Pictures, at 1x. Each picture is exactly 1080 by 1350.
Ask first:
1. How many slides? **Seven.**
2. Which shape? **Portrait 4:5.**
3. The hook and the ask? **Here's my draft of both.**
4. The look and photos? **Your brand from the project, labelled placeholders for photos.**
Not: one tall page cut into slices later.
[whiteboard] Uses: canvas, whiteboard, png
[!whiteboard] Uses: canvas, png

**R7 LinkedIn carousel**

They say: "a LinkedIn carousel", "a document post".
Make: a canvas, built as R6. Say: "I'll make the slides as one numbered row, then export one PDF with a page per slide."
Layout: as R6: one flow, 1080 by 1350 or 1080 by 1080.
They can then: change the text, comment on any slide.
Way out: Export, PDF, every screen. LinkedIn takes that one file.
Ask first: as R6, plus: is the PDF what you'll post? **Yes.**
Not: a PPTX, unless they ask.
Uses: canvas, pdf

**R8 Ad set in several sizes**

They say: "an ad in all the sizes", "a post for Instagram, LinkedIn and X".
Make: a canvas. Say: "I'll make each ad once and show it at every size on one canvas."
Layout: one viewport per placement: Square 1080×1080, Portrait 1080×1350, Story 1080×1920, Link 1200×628. One responsive file per concept that reflows for each size. Each concept is its own line, every size beside it.
They can then: compare concepts and sizes on one wall.
Way out: Pictures at 1x, one PNG per screen per size.
Ask first: which placements and how many concepts? **Square, portrait and story; three.**
Not: one file per size (ad-square.html).
Uses: canvas, png

**R9 Story or reel cover**

They say: "an IG story", "a reel cover".
Make: a canvas. Say: "I'll make this at story size, 1080 by 1920, with the text clear of the app's buttons."
Layout: one viewport, Story 1080×1920. One screen per frame, in a flow for a sequence. Keep text and logos inside the middle 1080 by 1420.
They can then: change the text, comment.
Way out: Pictures at 1x.
Ask first: how many frames? **One.**
Not: a 4:5 post stretched taller.
Uses: canvas, png

**R10 Campaign kit**

They say: "a launch campaign", "everything for the launch".
[whiteboard] Make: a whiteboard for the plan, a design system if the brand has none, and a canvas for the assets.
[!whiteboard] Make: a page for the plan, a design system if the brand has none, and a canvas for the assets.
Say: "I'd make three things: the plan, the brand and the assets. All three, or just the canvas?"
Layout: one folder per item, each shown in your reply with a DesignCard. The canvas has one row per channel ("Email", "Social", "Ads") when its pieces share a size.
They can then: work on each item on its own.
Way out: pictures per channel, PDF for review.
Ask first: which channels, and where does the brand come from? **Email, social and ads; your project, else a system first.**
Not: the plan and the assets on one canvas.
[whiteboard] Uses: whiteboard, system, canvas, png, pdf
[!whiteboard] Uses: page, system, canvas, png, pdf

**R11 Pitch deck**

They say: "a pitch deck", "slides for the board meeting".
Make: a canvas as a deck. Say: "I'll make the deck as a canvas, one screen per slide, to present or export."
Layout: one viewport, { "id": "slide", "label": "Slide", "width": 1920, "height": 1080 }. One screen per slide, in order, each exactly one slide tall. One idea per slide, text 24px and up. Put the speaker notes in each screen's description.
They can then: present it, reorder the screens, change text.
Way out: Present, Slides (PPTX), PDF.
Ask first:
1. Who is it for, and what do you want from them? **Investors, the raise.**
2. Which slides? **Problem, solution, market, product, traction, team, ask.**
Not: editable PowerPoint shapes. Slides come out as pictures.
Uses: canvas, present, pptx, pdf

**R12 Deck with real numbers**

They say: "the quarterly review deck with our numbers".
[data] Make: a data page for the numbers and a deck canvas as R11. Say: "I'll keep the numbers on a data page and show parts of it in the deck."
[!data] Make: a deck canvas as R11. Say: "I'll build the deck from your file and name each number's source."
[data] Layout: a slide shows a part of the data page with <img data-dc-part="<slug>#<part>">. See reference/data-show.md.
[!data] Layout: take each number from the file as it is, and name the file and its date in the screen's description. Never round up or invent a figure.
They can then: present it, comment on a slide.
Way out: Present, Slides (PPTX), PDF.
Ask first: which numbers and which period? **The ones in your file, the latest quarter.**
Not: numbers typed from memory.
[data] Uses: data, canvas, present, pptx
[!data] Uses: canvas, present, pptx

**R13 Poster, flyer or print piece**

They say: "a poster for the event", "an A4 flyer".
Make: a page at one print size. Say: "I'll make this at A4, so what you see is what prints." A canvas when there are several pieces or sizes.
Layout: one viewport: A4 794×1123, A3 1123×1587 or Letter 816×1056. The poster-print preset suits when nothing else decides the look. Keep text 38px in from the edge.
They can then: change the text, comment, send changes back.
Way out: PDF, one page the size of the screen.
Ask first: what size, and what is the one message? **A4 portrait; event name, date and place.**
Not: a scrolling web layout.
Uses: page, canvas, pdf, png

**R14 Email**

They say: "a newsletter", "the welcome email", "an onboarding email series".
Make: a page at Email 600×900 and Phone 390×844 for one email; for a series, a canvas with one screen per email in "flow": "Onboarding emails". Say: "This designs the email. The coding chat turns it into email HTML when you hand it off."
Layout: one responsive file per email.
They can then: change the text, comment, send changes back.
Way out: pictures to review, then Hand off.
Ask first: how many emails, and what should the reader do? **One, and the button you give me.**
Not: email-client tables and inline styles in the design.
Uses: page, canvas, handoff, png

**R15 Motion storyboard**

They say: "a 30 second explainer", "a storyboard for the promo video".
Make: a canvas storyboard. Say: "I can't make a video file. I'll make a storyboard, one screen per shot, with the motion in each so you can play it."
Layout: one viewport at the frame size (Slide 1920×1080, or Story 1080×1920). One screen per shot, in "flow": "Storyboard". Each description holds the shot's length, movement, transition and voice-over line. Draw motion in CSS animation with a prefers-reduced-motion fallback. A small UI animation is a row of its states. See it with dc look <slug> shot-3 --frames 0,500,1000.
They can then: present the storyboard, play each shot, comment.
Way out: PDF, one page per shot. Slides, with the descriptions as notes.
Ask first: how long, and which shots? **30 seconds; my list, about one every three seconds.**
Not: promising a video file.
[whiteboard] Uses: canvas, whiteboard, present, pdf, pptx
[!whiteboard] Uses: canvas, present, pdf, pptx
