# Motion: animation, swipes, glow and video

Open this when something moves.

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
| Lively | 200 to 500 ms | a small overshoot, items arriving 40 to 80 ms apart, hovers that lift |
| Showy | one scene of 1 to 3 s per view | big type, depth, scenes tied to scrolling; around it, lively |

Things arrive with `cubic-bezier(0.2, 0, 0, 1)` and leave with `cubic-bezier(0.4, 0, 1, 1)`, in about two thirds of the time. An overshoot is `cubic-bezier(0.34, 1.4, 0.64, 1)`. One big moment per view beats ten small ones.

A scene may run 1 to 3 s, but the headline, text and buttons are in place by 0.4 s (section 9).

## 4. Panels grow from what opened them

A menu, dialog or detail card grows out of the button or card that was pressed, and shrinks back into it. The eye never has to look for it.

```css
.panel { opacity: 0; visibility: hidden; transform: scale(.3);
  transition: transform 200ms cubic-bezier(.4,0,1,1), opacity 200ms, visibility 0s 200ms; }
.panel.open { opacity: 1; visibility: visible; transform: none;
  transition: transform 320ms cubic-bezier(.2,0,0,1), opacity 120ms, visibility 0s; }
@media (prefers-reduced-motion: reduce) {
  .panel, .panel.open { transform: none; transition: opacity 120ms, visibility 0s; } }
```
```js
let opener;
const from = (el) => { const r = el.getBoundingClientRect();
  panel.style.transformOrigin = `${r.left + r.width / 2 - panel.offsetLeft}px ${r.top + r.height / 2 - panel.offsetTop}px`; };
const open = (el) => { opener = el; from(el); panel.classList.add('open'); panel.querySelector('button').focus(); };
const close = () => { from(opener); panel.classList.remove('open'); opener.focus(); };
```

The panel is `position: fixed`. A small menu starts at `scale(.9)`. Escape closes it too, and a dialog makes the page behind it `inert`. Because it is a transition, closing halfway through opening turns round smoothly.

## 5. Phone gestures

- A row to swipe is a scroller, not a script: `overflow-x: auto; scroll-snap-type: x mandatory` on the row, `scroll-snap-align: start; flex: 0 0 280px` on each card. Let the next card show at the edge, so people see there is more.
- A card or sheet you drag follows the finger with no easing. Past a third of the way it finishes, else it springs back in 200 ms.
- For a stack of cards the script sets a transform while the finger is down; the times stay in the CSS.
- Every swipe has a button that does the same: `row.scrollBy({ left: 292, behavior: 'smooth' })`, or `swipe(-1)` and `swipe(1)` for the stack below. Say what is there when the last card has gone.

```css
.stack { display: grid; }
.card { grid-area: 1 / 1; touch-action: pan-y; user-select: none; transition: transform 200ms, visibility 0s 200ms; }
.card.drag { transition: none; }
.card.gone { visibility: hidden; }
@media (prefers-reduced-motion: reduce) { .card { transition: none; } }
```
```js
const stack = document.querySelector('.stack');
const top = () => [...stack.querySelectorAll('.card:not(.gone)')].at(-1); // the last card in the HTML lies on top
let card = null, startX = 0, dx = 0, moved = false;
const swipe = (way) => { const one = top(); if (!one) return; // -1 left, 1 right: the buttons call this too
  one.classList.add('gone'); one.style.transform = `translateX(${way * 120}vw) rotate(${way * 12}deg)`; };
stack.onpointerdown = (e) => { moved = false; const one = top();
  if (e.isPrimary && one?.contains(e.target)) { card = one; startX = e.clientX; dx = 0; } };
stack.onpointermove = (e) => { if (!card) return; dx = e.clientX - startX;
  if (!moved && Math.abs(dx) < 8) return; // still a tap
  if (!moved) { moved = true; card.setPointerCapture(e.pointerId); card.classList.add('drag'); }
  card.style.transform = `translateX(${dx}px) rotate(${dx / 20}deg)`; };
const drop = (e) => { if (!card) return; const one = card; card = null; one.classList.remove('drag');
  if (e.type === 'pointerup' && Math.abs(dx) > one.offsetWidth / 3) swipe(Math.sign(dx)); else one.style.transform = ''; };
stack.onpointerup = stack.onpointercancel = drop;
stack.onclick = (e) => { if (!moved && top()?.contains(e.target)) open(top()); }; // a drag also ends in a click
```

`open` is the panel from section 4.

## 6. Glow

Glow points at one thing: the main button, something live, the chosen card on a dark screen. `box-shadow: 0 0 28px rgb(242 180 65 / .45)` in the accent colour. One per view, unless they ask for more. To make it breathe, fade a second layer's opacity over 2 to 3 s; don't animate the shadow. Never on body text.

## 7. No jank

- Animate `transform` and `opacity`. Never width, height, top, left or a shadow. Never `transition: all`.
- Nothing jumps. Something that plays once ends on its resting state. A loop ends where it began, so the first and last frames match.
- Nothing blocks a click while it moves. Stop loops that are off screen.
- A loop that moves content people read, such as a ticker or slides that change by themselves, has a visible Pause button, and stops on hover and focus. A slow glow or background needs none.

## 8. Reduced motion

Every file that moves has a `prefers-reduced-motion: reduce` block: movement becomes a short fade or nothing, everything is in place and visible at once, loops stop, smooth scrolling becomes `auto`.

## 9. The still picture must be right

The check and every export take one picture, about 0.4 s after load.

- On a page, that picture is the page: there is no second screen for a still. Headline, text and buttons finish by 0.4 s. Only extras run on (depth, glow, a drifting shape), and they look right at any moment.
- On a canvas, do the same, or add a still screen for the export.
- On scroll, move or scale a thing but keep it visible: what is hidden until a scroll or a script shows it exports as a blank.

See the end of a long scene with `dc look <slug> <screen> --frames 400,1500,3000` (`page` for a page).

## 10. Look at it

`dc look <slug> <screen> --frames 0,150,400` pictures up to 6 moments. It sees CSS and Web Animations that start on load, not what a click or a script starts. For those, tell the user to try it with Play; R52 in recipes-app.md says when an open panel gets a screen of its own.

Reveals on scroll look broken in the tall pictures of the check and `dc look`: only the first window height of each picture has been scrolled into view, so what is lower is still hidden or cut. Before you change anything, look with `--from` at that height, such as `--from 1600`.

## 11. Make an MP4

Design Chamber has no video export. You can make the file if this computer has Node 22 or newer, Chrome, Chromium or Edge, and ffmpeg. Do step 1 before you promise an MP4.

1. Look first: `node -v`, `google-chrome --version`, `ffmpeg -version`, then `node_modules/ffmpeg-static/ffmpeg` in the project. **Something missing? Name it, say what it is for, and ask before you install it.** For ffmpeg, the smallest step is `npm install ffmpeg-static` in the temporary folder of step 3, never in the project or the Designs folder: run it as `node_modules/ffmpeg-static/ffmpeg`, and it goes when that folder does. Chrome or Node: the user installs them. A no is fine: hand over the animated page as one HTML file (Export) and the still pictures.
2. Everything moves by CSS or Web Animations that start on load, with `both` as the fill. No timers, no random values, nothing that waits for a click. Width and height are even numbers.
3. Save this as `frames.mjs` in a temporary folder, never in the Designs folder:

```js
import { spawn } from 'node:child_process';
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
const [file, width, height, seconds, out] = process.argv.slice(2);
const chrome = spawn(process.env.BROWSER ?? 'google-chrome', ['--headless', '--remote-debugging-port=0',
  `--user-data-dir=${path.resolve('browser')}`, '--hide-scrollbars', '--host-resolver-rules=MAP * ~NOTFOUND', 'about:blank']);
const port = await new Promise((ok, no) => {
  chrome.on('error', no);
  chrome.stderr.on('data', (text) => { const m = /127\.0\.0\.1:(\d+)/.exec(text); if (m) ok(m[1]); });
});
const tabs = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json();
const socket = new WebSocket(tabs.find((tab) => tab.type === 'page').webSocketDebuggerUrl);
await new Promise((ok) => { socket.onopen = ok; });
let id = 0, loaded;
const waiting = new Map(), load = new Promise((ok) => { loaded = ok; });
socket.onmessage = ({ data }) => {
  const m = JSON.parse(data);
  if (m.method === 'Page.loadEventFired') loaded();
  waiting.get(m.id)?.(m.result);
};
const send = (method, params = {}) => new Promise((ok) => { waiting.set(++id, ok); socket.send(JSON.stringify({ id, method, params })); });
const run = (expression) => send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
await send('Emulation.setDeviceMetricsOverride', { width: +width, height: +height, deviceScaleFactor: 1, mobile: false });
await send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'no-preference' }] });
await send('Page.enable');
await send('Animation.enable');
await send('Animation.setPlaybackRate', { playbackRate: 0 });
await send('Page.navigate', { url: pathToFileURL(path.resolve(file)).href });
await load;
const found = await run('document.fonts.ready.then(() => { all = document.getAnimations(); all.forEach((a) => a.pause()); return all.length; })');
console.log(`${found.result.value} animations`);
await mkdir(out, { recursive: true });
for (let n = 0; n < seconds * 30; n += 1) {
  await run(`all.forEach((a) => { a.currentTime = ${(n * 1000) / 30}; }); new Promise((ok) => requestAnimationFrame(() => requestAnimationFrame(ok)))`);
  const { data } = await send('Page.captureScreenshot');
  await writeFile(path.join(out, `f_${String(n).padStart(4, '0')}.png`), Buffer.from(data, 'base64'));
}
await send('Browser.close');
process.exit();
```

4. Run it from that folder: page, width, height, seconds, folder for the frames. Six seconds of video takes about 15 seconds. "0 animations" means nothing moves on load: fix the page. If Chrome has another name or place, set `BROWSER` to its path.

```
node frames.mjs <design>/screens/post.html 1080 1350 6 frames
ffmpeg -y -framerate 30 -i frames/f_%04d.png -c:v libx264 -pix_fmt yuv420p -crf 18 -movflags +faststart post.mp4
```

5. Look before you say it's done: open the first, a middle and the last frame, and read the length and size with `ffmpeg -i post.mp4`. A loop is right when each animation's length divides the video's.
6. Ask where to save it; **their Downloads folder**. Say how long it is, how big, and that it has no sound. Then delete the temporary folder.
