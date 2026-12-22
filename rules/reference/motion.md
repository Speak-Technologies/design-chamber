# Motion: animation, swipes, glow and video

Open this when something moves. It covers pages, app screens, posts and the MP4 at the end.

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
- Every swipe has a button that does the same: `row.scrollBy({ left: 292, behavior: 'smooth' })`.

## 6. Glow

Glow points at one thing: the main button, something live, the chosen card on a dark screen. `box-shadow: 0 0 28px rgb(242 180 65 / .45)` in the accent colour. One per view, unless they ask for more. To make it breathe, fade a second layer's opacity over 2 to 3 s; don't animate the shadow. Never on body text.

## 7. No jank

- Animate `transform` and `opacity`. Never width, height, top, left or a shadow. Never `transition: all`.
- Nothing jumps when it ends: the last frame is the resting state.
- Nothing blocks a click while it moves. Stop loops that are off screen.

## 8. Reduced motion

Every file that moves has a `prefers-reduced-motion: reduce` block: movement becomes a short fade or nothing, loops stop, smooth scrolling becomes `auto`.

## 9. The still picture must be right

The check and every export picture a screen about 0.4 s after it loads. So entrances on a screen that gets exported finish by then, or a still screen is made for the picture. For a reveal on scroll, move or scale the thing but keep it visible: something hidden until a scroll or a script shows it exports as a blank.

## 10. Look at it

`dc look <slug> <screen> --frames 0,150,400` pictures up to 6 moments. It sees CSS and Web Animations that start on load, not what a click or a script starts. For a panel, draw the open state as its own screen, and tell the user to try it with Play.

## 11. Make an MP4

Say it plainly: Design Chamber has no video export, and you can make the file here. It takes Node 22 or newer, Chrome, Chromium or Edge, and ffmpeg.

1. Look first: `node -v`, `google-chrome --version`, `ffmpeg -version`, then `node_modules/ffmpeg-static/ffmpeg` in the project. **Something missing? Name it, say what it is for, and ask before you install it.** A no is fine: hand over the animated page as one HTML file (Export) and the still pictures.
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
