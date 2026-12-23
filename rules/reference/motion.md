# Motion: what moves, and how

Open this when something moves. Working code: things that open (menu, dialog, sheet, side panel, swipe) in reference/motion-surfaces.md; things that change (accordion, sidebar, loading, lists) in reference/motion-states.md; an MP4 in reference/video.md.

## 1. The user's words win

"Flashy", "wild" or "like Apple" are instructions. Do it well; don't tone it down or ask them to justify it. Motion can be there because it feels good. A website may move to feel premium. A post or an ad may move to be noticed. An app moves to show what happened.

## 2. Read what is there first

Search the project for `transition`, `animation`, `@keyframes`, `--duration-`, `--ease-` and motion libraries in package.json. Use the same times and curves, and say so: "Your app uses 200 ms ease-out, so I kept that." In a design folder read tokens.css and DESIGN.md.

Nothing there? Ask once, with your other questions: "Calm, lively or showy? **Calm** for an app, **lively** for a website or a post."

Then write it down: `--duration-*` and `--ease-*` in tokens.css, and a Motion paragraph in DESIGN.md (style, times, what moves, what doesn't). If the project has a design system without motion, offer to add it there. That is its own job (/design-system).

## 3. What each style means

| Style | Times | What it does |
|---|---|---|
| Calm | 120, 200 and 320 ms | fades and short moves of 8 to 16 px, no overshoot |
| Lively | 200 to 500 ms | a small overshoot, items arriving 40 to 80 ms apart |
| Showy | one scene of 1 to 3 s per view | big type, depth, scenes tied to scrolling; around it, lively |

Things arrive with `cubic-bezier(0.2, 0, 0, 1)` and leave with `cubic-bezier(0.4, 0, 1, 1)`, in about two thirds of the time. An overshoot is `cubic-bezier(0.34, 1.4, 0.64, 1)`. One big moment per view beats ten small ones.

A scene may run 1 to 3 s, but the headline, text and buttons are in place by 0.4 s (section 9).

## 4. Where it comes from decides how it moves

- **Fixed to an edge** (bottom sheet, left or right panel or drawer, top banner or notice, toast): slides in from that edge and leaves the same way. A sheet rises and goes back down; a right panel comes from the right and returns there. A dragged sheet follows the finger.
- **Opened from a spot** (menu, popover, dialog, detail card, focused group): grows out of what was pressed and shrinks back into it, so the eye never has to look for it.

Closing is half the job: nothing just vanishes. `display: none`, `hidden` and a closed `<dialog>` cut the exit off unless the CSS holds it on screen until the movement ends. Code: reference/motion-surfaces.md.

## 5. No jank

- **Open and close:** accordions, show more, groups and sidebars ease to their new size.
- **Loading:** a spinner only after 300 ms, so quick loads don't flash. A busy button keeps its width. A skeleton or reserved space holds the room for content and pictures.
- **Lists:** items that are added, removed or reordered fade and slide into place, never snap.
- **No shift:** hover, focus, selected, error and busy states don't move anything else.
- **New content** replaces old without an empty frame in between.
- Animate `transform` and `opacity`. The one exception is a grid track (`grid-template-rows` for height, `grid-template-columns` for a sidebar the page makes room for). Never width, height, top, left or a shadow. Never `transition: all`.
- Something that plays once ends on its resting state. A loop ends where it began, so the first and last frames match.
- Nothing blocks a click while it moves. Stop loops that are off screen.
- A loop that moves content people read, such as a ticker or slides that change by themselves, has a visible Pause button, and stops on hover and focus. A slow glow or background needs none.

Code: reference/motion-states.md.

## 6. Hover is quiet

Only what can be pressed reacts: a small change of colour, background or border. No button, card or group that moves, scales, lifts or gains a shadow, no card or group lighting up as a whole unless it is itself the button or link, and no hover style on what can't be pressed. Put hover rules in `@media (hover: hover)`, so a tap on a phone doesn't leave one stuck. Lift and the like only when the user asks for it.

## 7. Glow

Glow points at one thing: the main button, something live, the chosen card on a dark screen. `box-shadow: 0 0 28px rgb(242 180 65 / .45)` in the accent colour. One per view, unless they ask for more. To make it breathe, fade a second layer's opacity over 2 to 3 s; don't animate the shadow. Never on body text.

## 8. Reduced motion

Every file that moves has a `prefers-reduced-motion: reduce` block: movement becomes a short fade or nothing, everything is in place and visible at once, loops stop, smooth scrolling becomes `auto`. A spinner keeps turning, slowly: it says the work is still going.

## 9. The still picture must be right

The check and every export take one picture, about 0.4 s after load.

- On a page, that picture is the page: there is no second screen for a still. Headline, text and buttons finish by 0.4 s. Only extras run on (depth, glow, a drifting shape), and they look right at any moment.
- On a canvas, do the same, or add a still screen for the export.
- On scroll, move or scale a thing but keep it visible: what is hidden until a scroll or a script shows it exports as a blank.

See the end of a long scene with `dc look <slug> <screen> --frames 400,1500,3000` (`page` for a page).

## 10. Look at it

`dc look <slug> <screen> --frames 0,150,400` pictures up to 6 moments. It sees CSS and Web Animations that start on load, not what a click or a script starts. For those, tell the user to try it with Play; R52 in recipes-app.md says when an open panel gets a screen of its own.

Reveals on scroll look broken in the tall pictures of the check and `dc look`: only the first window height of each picture has been scrolled into view, so what is lower is still hidden or cut. Before you change anything, look with `--from` at that height, such as `--from 1600`.
