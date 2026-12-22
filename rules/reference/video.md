# Motion: make an MP4

Open this when the user wants a video. What moves and how is in reference/motion.md.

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
