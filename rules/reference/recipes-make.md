# Recipes: sites, decks, print, email, logos and brand

Find the closest job and follow it. Say is your one line before the first file. Ask first is your one round of questions, each with a bold default. Skip a question the user or the project has already answered.

**R1 Landing page**

They say: "a landing page for our app", "a homepage", "a pricing page", "a case study", "what's new in 3.0".
Make: a page. Say: "I'll make this as a page, so you can scroll it like the real thing at laptop and phone size."
Layout: one index.html. Viewports from the project, else Laptop 1280×800 and Phone 390×844. One responsive file, never a copy per size. By kind:
- Pricing: the plans side by side, one picked out, the price switch (monthly, yearly) working, then what each plan includes and the questions people ask before paying.
- Case study: the result first, then the problem, what was done, one quote. Only numbers and quotes the user gave you.
- What's new: the biggest change first with a picture, the rest as short entries by date, from the changelog.
- Waitlist or RSVP: design the state after they join too. The form is a design until someone builds it, so say that.
They can then: change the text and tweaks by hand, comment on any element, send the comments back.
Way out: Export as ZIP, one HTML file, pictures or PDF. Offer Hand off when it's done.
Ask first:
1. Who is it for, and what's the one thing they should do? **Sign up for the free plan.**
2. Which sections? **Hero, how it works, three features, proof, pricing, questions.**
3. How should it move? **Lively: one entrance, parts arriving in turn** (reference/motion.md).
4. Copy and pictures? **Real copy from me, labelled placeholders for pictures.**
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

**R11 Pitch deck**

They say: "a pitch deck", "slides for the board meeting".
Make: a canvas as a deck. Say: "I'll make the deck as a canvas, one screen per slide, to present or export."
Layout: presented and read alone are two decks. Presented: a few words a slide, and the talk goes in the notes. Read alone: whole sentences, because nobody is there to explain. One viewport, { "id": "slide", "label": "Slide", "width": 1920, "height": 1080 }. One screen per slide, in order, each exactly one slide tall. One idea per slide, text 24px and up. Put the speaker notes in each screen's description.
They can then: present it, reorder the screens, change text.
Way out: Present, Slides (PPTX), PDF.
Ask first:
1. Who is it for, what do you want from them, and will you present it or send it? **Investors, the raise, presented.**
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
Layout: one viewport: A4 794×1123, A3 1123×1587 or Letter 816×1056. The poster-print preset suits when nothing else decides the look. Keep text 38px in from the edge. A folded menu or leaflet is a canvas with one screen per panel, in fold order. A business card is too small at true size: draw it three times larger, 963×603 for 85 by 55 mm, front and back in one row.
They can then: change the text, comment, send changes back.
Way out: PDF, one page the size of the screen. It has no bleed or crop marks and the page is a picture, so say that if a print shop is involved.
Ask first: what size, and what is the one message? **A4 portrait; event name, date and place.**
Not: a scrolling web layout.
Uses: page, canvas, pdf, png

**R14 Email**

They say: "a newsletter", "the welcome email", "an onboarding email series", "receipt and password reset emails".
Make: a page at Email 600×900 and Phone 390×844 for one email; for a series, a canvas with one screen per email in "flow": "Onboarding emails". Say: "This designs the email. The coding chat turns it into email HTML when you hand it off."
Layout: one responsive file per email. One column, one button, the point in the first two lines. In a series, name what sends each one ("Day 3, no project yet") in its description. System emails share one layout in a "row", with the real wording from the code.
They can then: change the text, comment, send changes back.
Way out: pictures to review, then Hand off.
Ask first: how many emails, and what should the reader do? **One, and the button you give me.**
Not: email-client tables and inline styles in the design.
Uses: page, canvas, handoff, png

**R47 One-page document**

They say: "a one-page proposal", "an invoice template", "my CV".
Make: a page at A4 794×1123 or Letter 816×1056. Say: "I'll make this as one A4 page to save as a PDF. Its text will be a picture, so it can't be selected or searched."
Layout: one column with a clear order: who it's from and to, the point, the details, what happens next. 14 to 16px text. Proposal: the outcome and the price above the middle. Invoice: number, dates, lines, tax, total, how to pay, with sample lines marked as samples. CV: the newest job first.
They can then: change the text by hand, comment.
Way out: PDF.
Ask first: who reads it, and which paper? **A4; the reader you name.** For a CV: will it go through a job site? **If yes, use a word processor, since hiring software can't read a picture.**
Not: a long report. More than one page is a canvas with one screen per page.
Uses: page, canvas, pdf

**R48 Logo or icon ideas**

They say: "three logo ideas", "an app icon".
Make: a canvas, one row. Say: "I'll draw three ideas as SVG and show each one large and tiny."
Layout: one screen per idea: the mark at 400 px, then at 200, 32 and 16, on light and on dark, in one colour. The ideas differ in thought, not in font. Each is an SVG file in assets/, with no text element: draw the letters as paths or say which font it needs.
Check: look at the 16 px one with dc look --element.
They can then: pick one, ask for changes.
Way out: the SVG file in assets/. Export has pictures, no SVG.
Ask first: the name, what it should feel like, and must it work very small? **Yes, down to 16 px.**
Not: a check that the name or mark is free to use. Say you haven't checked.
Uses: canvas, png

**R28 Brand or design system**

They say: "our brand guidelines", "a design system for the app".
Make: a design system. You can't start it: ask them to run /design-system, which opens the interview. Say: "This is a design system, so every design after it follows the same look. Run /design-system and I'll ask you a few questions."
Layout: not yours to write by hand inside a design folder. After it exists, link the designs that use it.
They can then: link new designs to it, review what changed, ask for updates.
Way out: Export tokens saves the tokens as files for code. The system's own page is the brand reference.
Ask first: where does the brand come from? **The project's code and files.**
Not: a one-off design. Use a page or a canvas.
Uses: system
