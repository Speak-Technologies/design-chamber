# Recipes: posts, carousels, ads, stories and short videos

## Where it goes decides the size

Ask where it will be posted first, and offer sizes by name. If the words already say it ("Instagram carousel"), take the default and say so.

| Place | Size | Good to know |
|---|---|---|
| **Instagram feed, portrait** | 1080×1350 | the default for a post or a carousel |
| Instagram feed, tall | 1080×1440 | allowed; some scheduling tools stop at 1080×1350 |
| Instagram feed, square | 1080×1080 | |
| Story, reel, TikTok | 1080×1920 | keep-clear space in R9 |
| LinkedIn carousel | 1080×1350 | posted as one PDF, up to 300 pages and 100 MB |
| LinkedIn link picture | 1200×627 | |
| LinkedIn cover | 1584×396 | a company page: 1512×256 |
| X header | 1500×500 | profile photo 400×400 |
| YouTube thumbnail | 1920×1080 | export at 2x: YouTube asks for 3840×2160 |
| YouTube banner | 2560×1440 | keep words in the middle 1235×338 |
| Pinterest pin | 1000×1500 | |
| Google display ads | 300×250, 336×280, 250×250, 300×600 | 150 KB each at most |

Checked on the platforms' help pages in December 2026, except TikTok's exact pixels. For any other place look up its help page. If you can't, say the size is your guess.

No side can be under 200 px here. For 728×90, 320×50 or 160×600, say so and draw it larger in the same shape (2184×270, 1280×200, 320×1200). Then scale the export down, with ffmpeg: `ffmpeg -i big.png -vf scale=728:90:flags=lanczos ad.png`.

Every piece: one screen tall, no scroll, words 32 px or larger at 1080 wide. Export, Pictures starts at 2x, so tell the user to pick 1x for the exact size.

**R6 Instagram carousel**

They say: "an Instagram carousel about our new feature", "10 slides for IG".
Make: a canvas. Say: "I'll make a canvas with the slides in one numbered row, each 1080 by 1350, so each one exports as its own picture."
[whiteboard] Then offer the other choice: "Want to plan the slides first? I can start on a whiteboard." The slides they post always come from a canvas.
Layout: one viewport { "id": "post", "label": "Instagram 4:5", "width": 1080, "height": 1350 }. One screen per slide, slide-1 to slide-7, each with "flow": "Carousel" so the wall numbers them (up to 20). What goes where:
- Slide 1 stops the thumb: one line of 3 to 8 words at 110 to 170 px, and it makes sense alone in the feed.
- Slide 2 is a second hook: it has to make them swipe again.
- Slides 3 to 6: one point each. A headline, one or two lines at 44 to 56 px, one picture or drawing.
- The last slide asks for one thing.
- Same headline position and margins (80 px or more) on every slide.
For a picture or line that runs across slides, put the same SVG in every slide and move its viewBox one width each time: "0 0 1080 560", "1080 0 1080 560", "2160 0 1080 560". It joins by itself. Never place a word or a face on a join.
Check: dc check <slug>, then dc look <slug> flow:Carousel to see the slides next to each other, joins included.
They can then: change the text, comment on any slide.
Way out: Export, Pictures, at 1x. Each picture is exactly 1080 by 1350.
Ask first:
1. Where will it be posted, and which size? **Instagram feed, portrait 1080×1350.** Or square, or LinkedIn (R7).
2. How many slides? **Seven.**
3. The hook and the ask? **Here's my draft of both.**
4. The look and photos? **Your project's brand; with none, the first of three looks I name here. Labelled placeholders for photos.**
Not: one tall or wide page cut into slices later.
[whiteboard] Uses: canvas, whiteboard, png
[!whiteboard] Uses: canvas, png

**R7 LinkedIn carousel**

They say: "a LinkedIn carousel", "turn this article into a carousel".
Make: a canvas, built as R6. Say: "I'll make the slides as one numbered row, then you export one PDF with a page per slide."
Layout: as R6. From an article: slide 1 is its strongest claim, then one slide per section with that section's one point, then what to do next. Cut, don't shrink: 25 words a slide at most.
They can then: change the text, comment on any slide.
Way out: Export, PDF, every screen. LinkedIn takes that one file.
Ask first: how many slides, and is the PDF what you'll post? **Eight; yes.**
Not: a PPTX, unless they ask.
Uses: canvas, pdf

**R8 Ad set in several sizes**

They say: "an ad in all the sizes", "Google banners", "five headlines for the same ad".
Make: a canvas. Say: "I'll make each ad once and show it at every size on one canvas."
Layout: one viewport per placement: the sizes they name, else from the table. One responsive file per concept that reflows for each size: on a small banner keep the offer, the logo and the button. Give the screens no "row": each concept is then its own row with every size in it. A "row" shows one size and hides the others. To test headlines, change only the headline and name each screen after its idea ("Price", "Speed").
They can then: compare concepts and sizes.
Way out: Pictures at 1x, one PNG per screen per size.
Ask first: which placements, how many concepts, and the offer? **The sizes you named, else portrait, square and story; three; the offer you give me.**
Not: one file per size (ad-square.html).
Uses: canvas, png

**R9 Story or reel cover**

They say: "an IG story", "a reel cover", "three story frames with a poll".
Make: a canvas. Say: "I'll make this at story size, 1080 by 1920, with the words clear of the app's buttons."
Layout: one viewport, Story 1080×1920. One screen per frame, in a flow for a sequence. The app draws over the edges: keep words, logos and faces 270 px from the top, 440 from the bottom, 65 from the left and 195 from the right (Pinterest's own numbers). For a reel or story ad leave 670 at the bottom (guides quote Meta; not confirmed). Leave about 800 by 300 empty for a poll or link sticker, and say where. One thought per frame.
They can then: change the text, comment, add the sticker in the app.
Way out: Pictures at 1x.
Ask first: how many frames, and will you add a sticker? **Three; yes, space kept for it.**
Not: a 4:5 post stretched taller.
Uses: canvas, png

**R10 Campaign kit**

They say: "a launch campaign", "everything for the launch".
[whiteboard] Make: a whiteboard for the plan, a canvas for the assets, and a design system if they want one.
[!whiteboard] Make: a page for the plan, a canvas for the assets, and a design system if they want one.
Say: "I suggest two things first: the plan and the assets."
Layout: one folder per item, each shown in your reply with a DesignCard. The canvas has one row per channel ("Email", "Social", "Ads") when its pieces share a size.
They can then: work on each item on its own.
Way out: pictures per channel, PDF for review.
Ask first: which of the three, which channels, and where does the brand come from? **The plan and the assets; email, social and ads; your project, else a look I propose here.** A system starts when they run /design-system.
Not: the plan and the assets on one canvas.
[whiteboard] Uses: whiteboard, system, canvas, png, pdf
[!whiteboard] Uses: page, system, canvas, png, pdf

**R15 Motion storyboard**

They say: "a 30 second explainer", "a storyboard for the promo video", "a video ad".
Make: a canvas storyboard. Say: "I'll make a storyboard first, one screen per shot, with the motion in each so you can play it. Once you like it, I'll check whether this computer can make the video."
Layout: one viewport at the frame size (Slide 1920×1080, or Story 1080×1920). One screen per shot, in "flow": "Storyboard". Each description holds the shot's length, movement, transition and voice-over line. Draw the motion in CSS (reference/motion.md). See a shot with dc look <slug> shot-3 --frames 0,500,1000.
They can then: present the storyboard, play each shot, comment.
Way out: PDF, or Slides with the descriptions as notes. For an MP4, make one screen with every shot in it once the storyboard is agreed, then reference/motion.md section 11.
Ask first: where will it be shown, how long, and what sound? **Your site, 1920×1080; 30 seconds, about ten shots; silent with words on screen.**
Not: a promise of filmed footage. You animate type, shapes and the pictures they give you.
Uses: canvas, present, pdf, pptx, video

**R31 Single post**

They say: "one LinkedIn post image announcing our raise", "a post for the new hire".
Make: a canvas with one screen. Say: "I'll make one picture at 1080 by 1350."
Layout: one viewport from the table. One message, one picture or one strong shape, the logo small in a corner. Details go in the caption: offer to write it in your reply.
They can then: change the text, ask for more sizes (R8).
Way out: Pictures at 1x.
Ask first: where will it be posted, and which facts can be public? **Portrait 1080×1350; only what you gave me.**
Not: three ideas in one picture.
Uses: canvas, png

**R32 Post series or quote cards**

They say: "a week of posts for the launch", "quote cards from these testimonials".
Make: a canvas, one row. Say: "I'll make one layout and fill it with each text, so they look like a set."
Layout: one viewport. One screen per post in one "row", or a row per channel. Build the card with the longest text first: if that fits, they all fit. Quotes word for word, with the name and role as given.
They can then: change the text, comment, reorder.
Way out: Pictures at 1x, every screen.
Ask first: which channel, one look for all, and may we use the real names? **Instagram portrait; yes; exactly as you gave them.**
Not: a new layout per post, or a quote you tidied up.
Uses: canvas, png

**R33 Thumbnail, cover or banner**

They say: "a YouTube thumbnail, 3 options", "a LinkedIn banner", "an X header".
Make: a canvas, the options in one row. Say: "I'll make three options side by side."
Layout: one viewport per place, from the table. A thumbnail: four words at most, one face or object filling half the frame, the bottom right corner empty (the video's length sits there). A profile banner: the profile photo covers the lower left, so keep words up and to the right.
Check a thumbnail small: show them all at 160 px wide on one more screen and look at it. If you can't read one, use fewer words.
They can then: change the words.
Way out: Pictures, 2x for a thumbnail, 1x for a banner.
Ask first: which account or video, and the words? **Three options; my draft of four words.**
Not: the video's full title on the picture.
Uses: canvas, png

**R34 Animated post or short video**

They say: "an animated Instagram post", "make this post move", "I need it as an MP4".
Make: a canvas with one screen, moved with CSS. Look for the MP4 tools first (reference/motion.md section 11). Say: "I'll animate it here so you can watch it, then make the MP4 on this computer." If one is missing, say so instead.
Layout: one viewport at the post's size. "This post" matches none? Ask which. Six seconds: the first frame already says something, the headline is in by 0.4 s, then hold still long enough to read it twice. For a loop, the last half second goes back to the first frame. To spin a shape, turn a g inside its SVG, not the svg itself, or the check sees it leave the edge.
Check: dc check <slug>, then dc look <slug> post --frames 0,400,1200,3000,5900.
They can then: watch it, change the text.
Way out: the MP4 (motion.md section 11). Pictures at 1x for a still cover.
Ask first: where will it be posted, how long, and should it loop? **Instagram portrait; six seconds; yes, silent.**
Not: installing anything without a yes.
Uses: canvas, video, png

**R35 Content calendar**

They say: "a content calendar for January", "plan our posts for the month".
[whiteboard] Make: a whiteboard. Say: "I'll lay the month out on a whiteboard, so you can move posts between weeks."
[!whiteboard] Make: a page with the month as a table. Say: "I'll lay the month out on a page. It can't be rearranged by hand yet."
[whiteboard] Layout: a section "January" with "arrange": "row", holding one section per week with "arrange": "column". One sticky per post: the day, the channel, the idea in under ten words. Colour by channel, with a small legend.
[!whiteboard] Layout: one column per week, one cell per post: the day, the channel, the idea in under ten words. Colour by channel, with a legend.
[whiteboard] They can then: move posts between weeks, add their own, comment.
[!whiteboard] They can then: comment and ask you for changes.
Way out: a canvas for the posts they approve (R31, R32).
Ask first: which channels, how many posts a week, and any fixed dates? **Instagram and LinkedIn; three; the dates you give me.**
Not: the finished posts. Agree the plan, then design.
[whiteboard] Uses: whiteboard, canvas
[!whiteboard] Uses: page, canvas
