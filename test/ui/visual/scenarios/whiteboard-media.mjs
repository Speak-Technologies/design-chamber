// Visual scenario for WP-W2 pictures, video and uploads on a whiteboard: the real board editor over the fake media
// routes (src/guest/fakes/whiteboard-media.ts, behind fake-whiteboards.ts). Walks:
//   pictures  a board with pictures drawn from their files, a missing one that says which file, a table, alt text
//             edited from the format row and read back as the screen-reader name, Replace file
//   insert    Insert, Picture or video (the picker), a drop under the pointer, a paste in the middle of the view,
//             three files at once as one undo step, a big file's progress, Cancel, a failure with the service's
//             sentence and Retry, a refused file with Remove, the upload going on while the board pans
//   video     two videos: poster first, play on click, only one plays at a time, Enter on a selected video, pause off
//             screen, the player's controls, a video that can't play here says so
//   recording two real Chrome screen recordings (test/fixtures/media): the WebM's length is unknown until it has
//             played through, so the player shows the time played only and a still position bar that says why, then
//             the full time once the length arrives; the MP4 knows its length at once (page 1400 and rail 320)
//   keys      keys only, no mouse: Tab to a picture, a video, a text and a table, F6 into each one's toolbar (said
//             as "Picture toolbar, 7 buttons"), arrows, Home, End and Tab along it with a focus ring, Escape and Tab past
//             either end back to the board (no trap), F2 Alt text, Enter Crop, Shift+F10 a table's menu, a colour and a
//             size picked from the toolbar leave focus on their button (page 1400, and rail 320 once)
//   versions  a restore that could not bring a picture back says which, in the notice
//   leave     leaving with an upload going stops it and says so
//   phone     390 px, coarse pointer: Insert, a tile's buttons and the player's controls are 44 px
//   forced    forced colours: a failed tile keeps its border, a table's cells show
//   crop      double-click a picture: drag a handle, arrows, Enter keeps it (one undo step), the Crop button, Escape,
//             Reset
//   animated  an animated GIF plays in place, not under a sticky, paused while the board moves, off screen, and under
//             reduced motion
//   copy      pictures copied from one board to another: files brought, renamed, missing, forty at once
//   perf      200 pictures at CPU x4: p95 frame time while panning and zooming
// Light and dark. WB_MEDIA=<part> runs one part (development only).

import { readFileSync } from 'node:fs';

const ITEM = 'window.frames[0].__dcFake.whiteboards';
/** Two screen recordings made in Chrome (MediaRecorder): a WebM that never states its length, and an MP4 that does. */
const fixture = (name) => [...readFileSync(new URL(`../../../fixtures/media/${name}`, import.meta.url))];
const RECORDINGS = { webm: fixture('chrome-recording-vp8.webm'), mp4: fixture('chrome-recording-avc1.mp4') };
const ED = 'win.__dcBoardEditor';

export const run = async ({ PHONE, openPage, check, checkSoon, sleep }) => {
  const only = process.env.WB_MEDIA ?? '';
  const part = (name) => only === '' || only === name;

  const open = async (surface, width, height, theme, label, extra = {}) => {
    const p = await openPage({ width, height, surface, theme, label, query: '&ship=whiteboard', storage: { 'library-view:page': 'tiles' }, ...extra });
    await p.host(`${ITEM}.seed(); ${ITEM}.seedMedia(); true`);
    await p.waitFor('return !!doc.querySelector("[data-slug=\\"media-board\\"]")', 'the media boards in the library');
    return p;
  };
  const openBoard = async (p, slug) => {
    await p.click(`[data-slug="${slug}"] button`);
    await p.waitFor('return !!doc.querySelector(".dc-wb-frame")', `the board editor for ${slug}`);
    await p.waitFor('return !!doc.querySelector(".dc-wb-chrome") && doc.querySelector(".dc-wb-chrome").getAttribute("aria-busy") === "false" && !doc.querySelector(".dc-wb-chrome").hidden', `${slug} to load`);
    await sleep(300);
  };
  const back = async (p) => {
    await p.guest('doc.querySelector(".dc-wb-bar button").click(); return true');
    await p.waitFor('return !doc.querySelector(".dc-wb-frame")', 'the library again');
    await sleep(200);
  };
  const fileBoard = (p, slug) => p.host(`${ITEM}.board(${JSON.stringify(slug)})`);
  const fileItems = async (p, slug) => (await fileBoard(p, slug))?.pages?.[0]?.items ?? [];
  const viewItems = (p) => p.guest(`return JSON.parse(JSON.stringify(${ED}.view.page()?.items ?? []))`);
  const saved = (p, what) => checkSoon(async () => (await p.guest(`return ${ED}.doc.state().pending`)) === 0, `${what}: saved`);
  const said = (p) => p.guest('return [...doc.querySelectorAll(".dc-wb-notice, .dc-wb-frame-notices *")].map((n) => n.textContent).join(" | ")');
  const center = async (p, x, y, scale) => {
    await p.guest(`const v = ${ED}.view; const r = v.element.getBoundingClientRect(); v.setCamera({ x: r.width / 2 - ${x} * ${scale}, y: r.height / 2 - ${y} * ${scale}, scale: ${scale} }); return true`);
    await sleep(300);
  };
  const worldToPage = (p, x, y) => p.guest(`const v = ${ED}.view; const s = v.toScreen({ x: ${x}, y: ${y} }); const r = v.element.getBoundingClientRect(); return { x: r.left + s.x, y: r.top + s.y }`);
  const pageToWorld = (p, x, y) => p.guest(`const v = ${ED}.view; const r = v.element.getBoundingClientRect(); return v.toWorld({ x: ${x} - r.left, y: ${y} - r.top })`);
  /** Files made in the frame: PNGs drawn on a canvas (`noise` makes one that does not compress: a big upload). */
  const makeFiles = (p, specs) =>
    p.guest(`return (async () => {
      win.__files = await Promise.all(${JSON.stringify(specs)}.map(async (spec) => {
        if (spec.text !== undefined) return new File([spec.text], spec.name, { type: spec.type ?? 'image/png' });
        if (spec.bytes !== undefined) return new File([new Uint8Array(spec.bytes)], spec.name, { type: spec.type ?? 'image/png' });
        const c = doc.createElement('canvas'); c.width = spec.w; c.height = spec.h; const x = c.getContext('2d');
        if (spec.noise) { const img = x.createImageData(spec.w, spec.h); for (let i = 0; i < img.data.length; i += 1) img.data[i] = (Math.random() * 256) | 0; x.putImageData(img, 0, 0); }
        else { const g = x.createLinearGradient(0, 0, spec.w, spec.h); g.addColorStop(0, 'hsl(' + spec.hue + ' 70% 55%)'); g.addColorStop(1, 'hsl(' + ((spec.hue + 60) % 360) + ' 70% 75%)'); x.fillStyle = g; x.fillRect(0, 0, spec.w, spec.h); }
        if (spec.exif6) {
          // A phone photo: stored on its side, with EXIF orientation 6 (turn a quarter clockwise to show).
          const jpeg = new Uint8Array(await (await new Promise((r) => c.toBlob(r, 'image/jpeg', 0.9))).arrayBuffer());
          const app1 = [0xff, 0xe1, 0x00, 0x22, 0x45, 0x78, 0x69, 0x66, 0, 0, 0x4d, 0x4d, 0, 0x2a, 0, 0, 0, 8, 0, 1, 0x01, 0x12, 0, 3, 0, 0, 0, 1, 0, 6, 0, 0, 0, 0, 0, 0];
          return new File([jpeg.slice(0, 2), new Uint8Array(app1), jpeg.slice(2)], spec.name, { type: 'image/jpeg' });
        }
        const blob = await new Promise((r) => c.toBlob(r, 'image/png'));
        return new File([blob], spec.name, { type: 'image/png' });
      }));
      return win.__files.length; })()`);
  const dropAt = (p, pt) =>
    p.guest(`const dt = new DataTransfer(); for (const f of win.__files) dt.items.add(f); const el = doc.querySelector('.dc-wb-surface');
      el.dispatchEvent(new DragEvent('dragenter', { dataTransfer: dt, bubbles: true, cancelable: true, clientX: ${pt.x}, clientY: ${pt.y} }));
      const over = new DragEvent('dragover', { dataTransfer: dt, bubbles: true, cancelable: true, clientX: ${pt.x}, clientY: ${pt.y} }); el.dispatchEvent(over);
      win.__dropHint = el.dataset.drop;
      el.dispatchEvent(new DragEvent('drop', { dataTransfer: dt, bubbles: true, cancelable: true, clientX: ${pt.x}, clientY: ${pt.y} }));
      return over.defaultPrevented`);
  const pasteFiles = (p) =>
    p.guest(`const dt = new DataTransfer(); for (const f of win.__files) dt.items.add(f); const el = doc.querySelector('.dc-wb-surface'); el.focus();
      const e = new ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true }); el.dispatchEvent(e); return e.defaultPrevented`);
  /** The file picker: Insert's click is caught, then the files are given to the input as the browser would. */
  const pick = (p) =>
    p.guest(`const input = doc.querySelector('.dc-wb-file-input'); const dt = new DataTransfer(); for (const f of win.__files) dt.items.add(f); input.files = dt.files; input.dispatchEvent(new Event('change')); return true`);
  const catchPicker = (p) => p.guest(`win.__picked = 0; const was = win.HTMLInputElement.prototype.click; win.HTMLInputElement.prototype.click = function () { if (this.type === 'file') { win.__picked += 1; return; } return was.call(this); }; return true`);
  const tiles = (p) => p.guest('return [...doc.querySelectorAll(".dc-wb-tile")].map((t) => ({ state: t.dataset.state, text: t.textContent, bar: t.querySelector("[role=progressbar]")?.getAttribute("aria-valuenow") ?? null, label: t.querySelector("[role=progressbar]")?.getAttribute("aria-label") ?? null, buttons: [...t.querySelectorAll("button")].map((b) => b.getAttribute("aria-label")) }))');
  const mediaCount = async (p) => (await viewItems(p)).filter((i) => i.type === 'image' || i.type === 'video').length;
  const undo = (p) => p.guest(`${ED}.doc.undo(); return true`);
  const picState = (p, rel) => p.guest(`return ${ED}.media.pictures.picture(${JSON.stringify(rel)}, 300).kind`);

  for (const theme of ['dark', 'light']) {
    // ------------------------------------------------------------ pictures
    if (part('pictures')) {
      const tag = `page-1400-${theme}-wb-media-pictures`;
      console.log(tag);
      const p = await open('page', 1400, 900, theme, tag);
      await openBoard(p, 'media-board');
      await checkSoon(async () => (await picState(p, 'assets/sunset.png')) === 'image', `${tag}: the picture is drawn from its file`);
      await checkSoon(async () => (await picState(p, 'assets/gone.png')) === 'missing', `${tag}: a picture whose file is gone is drawn as missing`);
      await sleep(400);
      await p.shot(`${tag}-01-board`);
      // Crisp when zoomed in: the level asked for at 4x is the 2048 one, or the file itself.
      await center(p, 280, 240, 4);
      await sleep(800);
      await p.shot(`${tag}-02-zoomed`);
      await center(p, 560, 300, 1);
      // Alt text from the format row: one step, read back as the screen-reader name.
      await p.guest(`${ED}.view.setSelection(['pic_tall']); return true`);
      await sleep(200);
      check(await p.guest('return !!doc.querySelector(".dc-wb-format:not([hidden]) [data-action=alt]")'), `${tag}: a selected picture offers Alt text`);
      check(await p.guest('return !!doc.querySelector(".dc-wb-format:not([hidden]) [data-action=replace]")'), `${tag}: and Replace file`);
      await p.click('.dc-wb-format [data-action=alt]');
      await p.waitFor('return !!doc.querySelector(".dc-wb-alt-input")', 'the alt text box');
      await p.shot(`${tag}-03-alt`);
      await p.type('.dc-wb-alt-input', 'A tall lighthouse');
      await p.click('.dc-pop-foot button', { text: 'Save' });
      await saved(p, `${tag}: alt text`);
      check((await fileItems(p, 'media-board')).find((i) => i.id === 'pic_tall')?.alt === 'A tall lighthouse', `${tag}: the alt text is in the file`);
      await checkSoon(async () => p.guest('return [...doc.querySelectorAll("[aria-label]")].some((n) => n.getAttribute("aria-label").startsWith("Picture: tall.png, alt text A tall lighthouse"))'), `${tag}: the screen-reader name is "Picture: tall.png, alt text A tall lighthouse"`);
      // Replace file: the new file takes its place, its width and middle kept.
      await makeFiles(p, [{ name: 'harbour.png', w: 600, h: 400, hue: 190 }]);
      await catchPicker(p);
      await p.click('.dc-wb-format [data-action=replace]');
      check((await p.guest('return win.__picked')) === 1, `${tag}: Replace file opens the picker`);
      await pick(p);
      await checkSoon(async () => (await fileItems(p, 'media-board')).find((i) => i.id === 'pic_tall')?.src === 'assets/harbour.png', `${tag}: Replace file puts the new file in the picture`, 20000);
      const harbour = (await fileItems(p, 'media-board')).find((i) => i.id === 'pic_tall');
      check(harbour?.w === 180 && harbour?.h === 120, `${tag}: the replacement keeps the width and takes the new file's shape (${harbour?.w} x ${harbour?.h})`);
      await p.shot(`${tag}-04-replaced`);
      // A phone photo stored on its side (EXIF orientation 6) is shaped as it shows, upright, never squashed.
      await makeFiles(p, [{ name: 'portrait.jpg', w: 400, h: 200, hue: 40, exif6: true }]);
      await p.guest(`${ED}.view.setSelection(['pic_tall']); return true`);
      await sleep(200);
      await catchPicker(p);
      await p.click('.dc-wb-format [data-action=replace]');
      await pick(p);
      await checkSoon(async () => (await fileItems(p, 'media-board')).find((i) => i.id === 'pic_tall')?.src === 'assets/portrait.jpg', `${tag}: the phone photo replaces the picture`, 20000);
      const portrait = (await fileItems(p, 'media-board')).find((i) => i.id === 'pic_tall');
      check(portrait?.w === 180 && portrait?.h === 360, `${tag}: a photo turned by its EXIF orientation is shaped upright (${portrait?.w} x ${portrait?.h}, want 180 x 360)`);
      await sleep(400);
      await p.shot(`${tag}-05-portrait`);
      await p.close();
    }

    // ------------------------------------------------------------ insert
    if (part('insert')) {
      const tag = `page-1400-${theme}-wb-media-insert`;
      console.log(tag);
      const p = await open('page', 1400, 900, theme, tag);
      await openBoard(p, 'blank-board');
      // Files refused before any upload (empty, over a size cap): a tile each with the sentence and Remove, never a
      // blank tile; on the empty board the hint and its Ask the agent step aside so nothing covers Remove.
      check(await p.guest('return !doc.querySelector(".dc-wb-empty").hidden'), `${tag}: the empty board shows its hint`);
      await makeFiles(p, [{ name: 'empty.png', bytes: 0 }, { name: 'huge.png', bytes: 21 * 1024 * 1024 }, { name: 'long.mp4', bytes: 101 * 1024 * 1024, type: 'video/mp4' }]);
      check(await pasteFiles(p), `${tag}: the three files are taken`);
      await checkSoon(async () => (await tiles(p)).length === 3 && (await tiles(p)).every((t) => t.state === 'refused'), `${tag}: each refused file keeps a tile`);
      const caps = await tiles(p);
      check(caps.some((t) => t.text.includes('empty.png is empty.')), `${tag}: an empty file says so (${caps.map((t) => t.text).join(' | ')})`);
      check(caps.some((t) => t.text.includes('huge.png is too large. Pictures can be up to 20 MB.')), `${tag}: a 21 MB picture names the 20 MB limit`);
      check(caps.some((t) => t.text.includes('long.mp4 is too large. Videos can be up to 100 MB.')), `${tag}: a 101 MB video names the 100 MB limit`);
      check(caps.every((t) => t.buttons.length === 1 && /^Remove /.test(t.buttons[0] ?? '')), `${tag}: each offers Remove`);
      check(await p.guest('return doc.querySelector(".dc-wb-empty").hidden'), `${tag}: the empty hint steps aside while tiles show`);
      await sleep(300);
      await p.shot(`${tag}-00-caps`);
      for (let n = 0; n < 3; n += 1) await p.click('.dc-wb-tile button');
      check((await tiles(p)).length === 0, `${tag}: Remove takes each tile away`);
      check(await p.guest('return !doc.querySelector(".dc-wb-empty").hidden'), `${tag}: the hint comes back once the tiles are gone`);
      // Insert, Picture or video.
      await catchPicker(p);
      await makeFiles(p, [{ name: 'beach.png', w: 1600, h: 900, hue: 30 }]);
      await p.click('.dc-wb-tool[data-tool=insert]');
      await p.waitFor('return !!doc.querySelector(".dc-popup [role=menuitem]")', 'the Insert menu');
      check(await p.guest('return [...doc.querySelectorAll(".dc-popup [role=menuitem]")].map((n) => n.textContent).join("|").includes("Picture or video")'), `${tag}: Insert offers Picture or video`);
      check(await p.guest('return [...doc.querySelectorAll(".dc-popup [role=menuitem]")].map((n) => n.textContent).join("|").includes("Table")'), `${tag}: and Table`);
      await p.shot(`${tag}-01-menu`);
      await p.click('.dc-popup [role=menuitem]', { text: 'Picture or video…' });
      check((await p.guest('return win.__picked')) === 1, `${tag}: Picture or video opens the picker`);
      const mid = await p.guest(`const r = ${ED}.view.element.getBoundingClientRect(); return ${ED}.view.toWorld({ x: r.width / 2, y: r.height / 2 })`);
      await pick(p);
      await checkSoon(async () => (await mediaCount(p)) === 1, `${tag}: the picked picture is on the board`);
      const first = (await viewItems(p)).find((i) => i.type === 'image');
      check(first && Math.abs(first.x + first.w / 2 - mid.x) < 2 && Math.abs(first.y + first.h / 2 - mid.y) < 2, `${tag}: a picked file lands in the middle of the view`);
      check(first && first.w === 480 && first.h === 270, `${tag}: a 1600 by 900 picture keeps its shape in 480 (${first?.w} x ${first?.h})`);
      check(await p.guest(`return ${ED}.view.selection().length === 1`), `${tag}: the new picture is selected`);
      // A drop of three files lands under the pointer, one undo step.
      await makeFiles(p, [{ name: 'a.png', w: 400, h: 300, hue: 0 }, { name: 'b.png', w: 300, h: 400, hue: 120 }, { name: 'c.png', w: 200, h: 200, hue: 240 }]);
      const box = await p.guest('const r = doc.querySelector(".dc-wb-surface").getBoundingClientRect(); return { x: r.left + r.width * 0.3, y: r.top + r.height * 0.35 }');
      const dropWorld = await pageToWorld(p, box.x, box.y);
      check(await dropAt(p, box), `${tag}: the board takes a drag of files`);
      check((await p.guest('return win.__dropHint')) === 'true', `${tag}: the board shows where files will land while they are over it`);
      await checkSoon(async () => (await tiles(p)).length === 3 || (await mediaCount(p)) === 4, `${tag}: three tiles show while they upload`);
      await checkSoon(async () => (await mediaCount(p)) === 4, `${tag}: the three dropped files are on the board`);
      const three = (await viewItems(p)).filter((i) => i.type === 'image').slice(1);
      const minX = Math.min(...three.map((i) => i.x));
      const maxX = Math.max(...three.map((i) => i.x + i.w));
      const minY = Math.min(...three.map((i) => i.y));
      const maxY = Math.max(...three.map((i) => i.y + i.h));
      check(Math.abs((minX + maxX) / 2 - dropWorld.x) < 3 && Math.abs((minY + maxY) / 2 - dropWorld.y) < 3, `${tag}: the dropped files land around the pointer`);
      await sleep(400);
      await p.shot(`${tag}-02-dropped`);
      await undo(p);
      await checkSoon(async () => (await mediaCount(p)) === 1, `${tag}: one Undo takes the three dropped files away together`);
      await p.guest(`${ED}.doc.redo(); return true`);
      await checkSoon(async () => (await mediaCount(p)) === 4, `${tag}: Redo brings them back`);
      // A paste of a file lands in the middle of the view (the pointer is not over the board).
      await p.guest('doc.querySelector(".dc-wb-surface").dispatchEvent(new PointerEvent("pointerleave")); return true');
      await center(p, 2000, 2000, 1);
      await makeFiles(p, [{ name: 'pasted.png', w: 300, h: 200, hue: 300 }]);
      check(await pasteFiles(p), `${tag}: a pasted file is taken`);
      await checkSoon(async () => (await viewItems(p)).some((i) => i.src === 'assets/pasted.png'), `${tag}: the pasted picture is on the board`);
      const pasted = (await viewItems(p)).find((i) => i.src === 'assets/pasted.png');
      check(pasted && Math.abs(pasted.x + pasted.w / 2 - 2000) < 2 && Math.abs(pasted.y + pasted.h / 2 - 2000) < 2, `${tag}: a pasted file lands in the middle of the view`);
      // A big file: progress, and it goes on while the board pans.
      await makeFiles(p, [{ name: 'big-noise.png', w: 1300, h: 1300, noise: true }]);
      await pasteFiles(p);
      await p.waitFor('return [...doc.querySelectorAll(".dc-wb-tile")].some((t) => t.dataset.state === "sending" && Number(t.querySelector("[role=progressbar]").getAttribute("aria-valuenow")) > 0)', 'the upload to be under way', 20000);
      const during = (await tiles(p))[0];
      check(/^Uploading, \d+%$/.test(during?.text.replace('big-noise.png', '').replace(/Cancel$/, '').trim() ?? ''), `${tag}: the tile says how far the upload is (${during?.text})`);
      check(/^Upload progress \d+ percent$/.test(during?.label ?? ''), `${tag}: the progress bar's name is "Upload progress N percent" (${during?.label})`);
      check(during?.buttons.includes('Cancel upload of big-noise.png'), `${tag}: the tile has Cancel`);
      await p.shot(`${tag}-03-progress`);
      await p.guest(`const v = ${ED}.view; const c = v.camera(); v.setCamera({ ...c, x: c.x - 200 }); return true`);
      await sleep(200);
      const moved = await p.guest('const t = doc.querySelector(".dc-wb-tile"); return t ? parseFloat(t.style.left) : null');
      check(moved !== null, `${tag}: the tile stays while the board pans`);
      await checkSoon(async () => (await viewItems(p)).some((i) => i.src === 'assets/big-noise.png'), `${tag}: the upload finished while the board moved`, 40000);
      // Cancel: no item, the tile goes.
      const countBefore = await mediaCount(p);
      await makeFiles(p, [{ name: 'cancel-me.png', w: 1300, h: 1300, noise: true }]);
      await pasteFiles(p);
      await p.waitFor('return !!doc.querySelector(".dc-wb-tile button")', 'the tile with Cancel');
      await p.click('.dc-wb-tile button');
      await sleep(600);
      check((await tiles(p)).length === 0 && (await mediaCount(p)) === countBefore, `${tag}: Cancel stops the upload, adds nothing and the tile goes`);
      // A failure says the service's sentence and offers Retry, which finishes it.
      await p.host(`${ITEM}.failUploads("The disk is full. Free some space and try again."); true`);
      await makeFiles(p, [{ name: 'retry.png', w: 300, h: 300, hue: 90 }]);
      await pasteFiles(p);
      await checkSoon(async () => (await tiles(p))[0]?.state === 'failed', `${tag}: an upload part that fails makes the tile a failure`);
      const failed = (await tiles(p))[0];
      check(failed?.text.includes('The disk is full. Free some space and try again.'), `${tag}: the tile says the service's sentence (${failed?.text})`);
      check(failed?.buttons.includes('Retry upload of retry.png') && failed?.buttons.includes('Remove retry.png'), `${tag}: a failure offers Retry and Remove`);
      await p.shot(`${tag}-04-failed`);
      await p.host(`${ITEM}.failUploads(null); true`);
      await p.click('.dc-wb-tile button', { text: 'Retry' });
      await checkSoon(async () => (await viewItems(p)).some((i) => i.src === 'assets/retry.png'), `${tag}: Retry finishes the upload`);
      // A refused file: the service's sentence, Remove only.
      await makeFiles(p, [{ name: 'notes.png', text: 'just some words', type: 'image/png' }]);
      await pasteFiles(p);
      await checkSoon(async () => (await tiles(p))[0]?.state === 'refused', `${tag}: a file that is not a picture is refused`);
      const refused = (await tiles(p))[0];
      check(/notes\.png/.test(refused?.text ?? '') && refused?.buttons.length === 1, `${tag}: the refusal names the file and offers Remove (${refused?.text})`);
      await p.shot(`${tag}-05-refused`);
      await p.click('.dc-wb-tile button');
      check((await tiles(p)).length === 0, `${tag}: Remove takes the tile away`);
      await p.close();
    }

    // ------------------------------------------------------------ video
    if (part('video')) {
      const tag = `page-1400-${theme}-wb-media-video`;
      console.log(tag);
      const p = await open('page', 1400, 900, theme, tag);
      // Two short WebM videos recorded from a canvas, put in by the agent with two video items.
      const made = await p.guest(`return (async () => {
        const record = async (hue) => {
          const c = doc.createElement('canvas'); c.width = 320; c.height = 180; const x = c.getContext('2d');
          const stream = c.captureStream(30); const rec = new MediaRecorder(stream, { mimeType: 'video/webm' }); const parts = [];
          rec.ondataavailable = (e) => parts.push(e.data); rec.start();
          const t0 = performance.now();
          await new Promise((done) => { const draw = () => { const t = performance.now() - t0; x.fillStyle = 'hsl(' + ((hue + t / 10) % 360) + ' 70% 50%)'; x.fillRect(0, 0, 320, 180); x.fillStyle = '#fff'; x.fillRect((t / 5) % 320, 70, 40, 40); if (t < 1500) requestAnimationFrame(draw); else done(); }; draw(); });
          rec.stop(); await new Promise((r) => (rec.onstop = r));
          return new Uint8Array(await new Blob(parts).arrayBuffer());
        };
        win.__videos = [await record(200), await record(20)];
        return win.__videos.map((v) => v.length); })()`);
      check(made.every((n) => n > 1000), `${tag}: two videos were recorded (${made.join(', ')} bytes)`);
      await p.host(`const f = window.frames[0]; ${ITEM}.media.agentAdd('media-board', 'assets/clip-a.webm', f.__videos[0]); ${ITEM}.media.agentAdd('media-board', 'assets/clip-b.webm', f.__videos[1]); true`);
      // A WebM that stops after its header: the browser can't play it.
      await p.host(`${ITEM}.media.agentAdd('media-board', 'assets/damaged.webm', window.frames[0].__videos[0].slice(0, 64)); true`);
      await openBoard(p, 'media-board');
      const board = await fileBoard(p, 'media-board');
      board.pages[0].items.push({ id: 'vid_a', type: 'video', x: 560, y: 460, w: 320, h: 180, src: 'assets/clip-a.webm', alt: 'Intro clip' }, { id: 'vid_b', type: 'video', x: 920, y: 460, w: 320, h: 180, src: 'assets/clip-b.webm' }, { id: 'vid_c', type: 'video', x: 560, y: 680, w: 320, h: 180, src: 'assets/lost.webm' }, { id: 'vid_d', type: 'video', x: 920, y: 680, w: 320, h: 180, src: 'assets/damaged.webm' }, ...['e', 'f', 'g'].map((k, n) => ({ id: `vid_${k}`, type: 'video', x: n * 360, y: 3000, w: 320, h: 180, src: n % 2 === 0 ? 'assets/clip-a.webm' : 'assets/clip-b.webm' })));
      await p.host(`${ITEM}.agentWrite('media-board', ${JSON.stringify(JSON.stringify(board))}); true`);
      await p.waitFor(`return !!${ED}.view.item('vid_b')`, 'the videos on the board');
      await center(p, 640, 400, 1);
      await checkSoon(async () => (await p.guest(`return ${ED}.media.pictures.poster('assets/clip-a.webm').kind`)) === 'image', `${tag}: the poster is drawn first, from the video's frame`);
      await checkSoon(async () => (await p.guest('return doc.querySelectorAll(".dc-wb-play").length')) === 3, `${tag}: each video in view has a play button`);
      check(await p.guest('return [...doc.querySelectorAll(".dc-wb-play")].some((b) => b.getAttribute("aria-label") === "Play Video: clip-a.webm, alt text Intro clip")'), `${tag}: the play button names the video`);
      check(await p.guest('return doc.querySelectorAll("video").length === 0'), `${tag}: nothing plays by itself`);
      await sleep(300);
      await p.shot(`${tag}-01-posters`);
      await p.click('.dc-wb-play[data-item=vid_a]');
      await checkSoon(async () => (await p.guest(`return ${ED}.media.parts.playing()`)) === 'vid_a', `${tag}: a click plays the video`);
      check(await p.guest('const v = doc.querySelector(".dc-wb-player video"); return !!v && v.muted'), `${tag}: a video starts muted`);
      check((await p.guest('return doc.querySelector(".dc-wb-player-bar [aria-label=\\"Turn sound on\\"]") !== null')), `${tag}: the player offers Turn sound on`);
      await p.click('.dc-wb-player-bar [aria-label="Turn sound on"]');
      check(await p.guest('const v = doc.querySelector(".dc-wb-player video"); return !!v && !v.muted && !!doc.querySelector(".dc-wb-player-bar [aria-label=\\"Mute\\"]")'), `${tag}: Turn sound on unmutes it, and the button becomes Mute`);
      check(await p.guest('const b = doc.querySelector(".dc-wb-player-bar"); return !!b && [...b.querySelectorAll("button, input")].map((n) => n.getAttribute("aria-label")).join("|").includes("Pause")'), `${tag}: the player has Pause, mute and a position`);
      await sleep(400);
      await p.shot(`${tag}-02-playing`);
      await p.click('.dc-wb-play[data-item=vid_b]');
      await checkSoon(async () => (await p.guest(`return ${ED}.media.parts.playing()`)) === 'vid_b', `${tag}: the second video plays`);
      check(JSON.stringify(await p.guest(`return ${ED}.media.parts.playingAll()`)) === '["vid_a","vid_b"]' && (await p.guest('return doc.querySelectorAll(".dc-wb-player").length')) === 2, `${tag}: two videos play at once`);
      await sleep(300);
      await p.shot(`${tag}-02b-two-playing`);
      // Stop the first: the rest of this walk has one player.
      await p.guest('doc.querySelector(".dc-wb-player .dc-wb-player-btn[aria-label=\\"Stop the video\\"]").click(); return true');
      check((await p.guest('return doc.querySelectorAll(".dc-wb-player").length')) === 1, `${tag}: Stop the video closes that player only`);
      // Off screen: it pauses.
      await center(p, 4000, 4000, 1);
      await sleep(300);
      check((await p.guest(`return ${ED}.media.parts.playing()`)) === null, `${tag}: a video that leaves the view pauses`);
      await center(p, 640, 400, 1);
      // Escape stops it; Enter on a selected video plays it.
      await p.guest('doc.querySelector(".dc-wb-player-btn").focus(); return true');
      await p.key('Escape');
      check(await p.guest('return !doc.querySelector(".dc-wb-player")'), `${tag}: Escape stops the video`);
      await p.guest(`${ED}.view.setSelection(['vid_a']); return true`);
      await p.key('Enter', { focus: '.dc-wb-surface' });
      await checkSoon(async () => (await p.guest(`return ${ED}.media.parts.playing()`)) === 'vid_a', `${tag}: Enter on a selected video plays it`);
      await p.guest('doc.querySelector(".dc-wb-player-btn[aria-label=\\"Stop the video\\"]")?.click(); return true');
      check(await p.guest('return !doc.querySelector(".dc-wb-player")'), `${tag}: Stop the video closes the player`);
      // A video whose file is gone: no play button, and Enter on it says why it can't play.
      await center(p, 900, 680, 1);
      await checkSoon(async () => (await p.guest(`return ${ED}.media.pictures.poster('assets/lost.webm').kind`)) === 'missing', `${tag}: a video whose file is gone is drawn as missing`);
      await sleep(200);
      check(await p.guest('return !doc.querySelector(".dc-wb-play[data-item=vid_c]")'), `${tag}: a missing video has no play button`);
      await p.guest(`${ED}.view.setSelection(['vid_c']); return true`);
      await p.key('Enter', { focus: '.dc-wb-surface' });
      await checkSoon(async () => (await said(p)).includes('lost.webm is missing from the board’s files, so it can’t play'), `${tag}: Enter on it says the file is missing`);
      check(await p.guest('return !doc.querySelector(".dc-wb-player")'), `${tag}: and opens no player`);
      // A video this device can't play: the player says why, with the way out.
      await p.guest(`${ED}.view.setSelection([]); ${ED}.media.play('vid_d'); return true`);
      await checkSoon(async () => p.guest('const m = doc.querySelector(".dc-wb-player-message"); return !!m && !m.hidden && m.textContent.includes("damaged.webm") && !m.textContent.startsWith("Loading")'), `${tag}: a video that can't be played says why, naming the file`, 12000);
      await sleep(300);
      await p.shot(`${tag}-03-cant-play`);
      // Up to 4 at once: a fifth stops the oldest.
      await p.guest('doc.querySelectorAll(".dc-wb-player .dc-wb-player-btn[aria-label=\\"Stop the video\\"]").forEach((b) => b.click()); return true');
      await center(p, 520, 3090, 1);
      for (const id of ['vid_a', 'vid_b', 'vid_e', 'vid_f']) await p.guest(`${ED}.media.play('${id}'); return true`);
      await checkSoon(async () => (await p.guest('return doc.querySelectorAll(".dc-wb-player").length')) === 4, `${tag}: four videos can be open at once`);
      await p.guest(`${ED}.media.play('vid_g'); return true`);
      await sleep(300);
      const players = await p.guest('return [...doc.querySelectorAll(".dc-wb-player video")].length');
      check(players === 4, `${tag}: a fifth keeps four open (${players})`);
      check(!(await p.guest(`return ${ED}.media.parts.playingAll()`)).includes('vid_a'), `${tag}: the oldest (vid_a) stopped for the fifth`);
      // Loop: a toggle kept in the board file, one undo step.
      const loop = '.dc-wb-player .dc-wb-player-btn[aria-label="Loop"]';
      check((await p.guest(`return doc.querySelector('${loop}')?.getAttribute('aria-pressed')`)) === 'false', `${tag}: the player has Loop, off`);
      await p.guest(`doc.querySelector('${loop}').click(); return true`);
      await saved(p, `${tag}: loop`);
      const looped = (await fileItems(p, 'media-board')).find((i) => i.loop === true);
      check(looped !== undefined && (await p.guest(`return doc.querySelector('${loop}').getAttribute('aria-pressed')`)) === 'true', `${tag}: Loop turns on and is kept in the file (${looped?.id})`);
      await sleep(200);
      await p.shot(`${tag}-04-loop`);
      await undo(p);
      await checkSoon(async () => (await p.guest(`return doc.querySelector('${loop}')?.getAttribute('aria-pressed')`)) === 'false', `${tag}: one Undo turns Loop off again, in the player too`);
      await p.close();
    }

    // ------------------------------------------------------------ keys only: every item's toolbar
    if (part('keys')) {
      for (const [surface, width] of [['page', 1400], ['panel', 320]]) {
        if (surface === 'panel' && theme === 'light') continue;
        const tag = `${surface === 'page' ? 'page' : 'rail'}-${width}-${theme}-wb-media-keys`;
        console.log(tag);
        const p = await open(surface, width, 900, theme, tag);
        await p.host(`${ITEM}.media.agentAdd('media-board', 'assets/rec.mp4', new Uint8Array(${JSON.stringify(RECORDINGS.mp4)})); true`);
        const board = await fileBoard(p, 'media-board');
        board.pages[0].items.push({ id: 'vid_keys', type: 'video', x: 560, y: 460, w: 320, h: 180, src: 'assets/rec.mp4', alt: 'Screen recording' });
        await p.host(`${ITEM}.agentWrite('media-board', ${JSON.stringify(JSON.stringify(board))}); true`);
        await openBoard(p, 'media-board');
        await p.waitFor(`return !!${ED}.view.item('vid_keys')`, 'the video on the board');
        await p.guest(`${ED}.view.setCamera({ x: 40, y: 140, scale: ${width < 400 ? 0.3 : 0.9} }); return true`);
        await sleep(200);
        /** One real key to whatever has focus (no refocusing between keys). */
        const press = async (key, mods = {}) => {
          const modifiers = (mods.alt ? 1 : 0) | (mods.ctrl ? 2 : 0) | (mods.shift ? 8 : 0);
          const codes = { Enter: 13, Tab: 9, Escape: 27, ArrowDown: 40, ArrowUp: 38, ArrowLeft: 37, ArrowRight: 39, Home: 36, End: 35, F2: 113, F6: 117, F10: 121, ContextMenu: 93 };
          const base = { key, code: key, windowsVirtualKeyCode: codes[key] ?? 0, modifiers };
          await p.send('Input.dispatchKeyEvent', { type: 'rawKeyDown', ...base });
          if (key === 'Enter') await p.send('Input.dispatchKeyEvent', { type: 'char', ...base, text: '\r' });
          await p.send('Input.dispatchKeyEvent', { type: 'keyUp', ...base });
          await sleep(150);
        };
        /** Where focus is: the board itself, or a control (its key, label, focus ring), and what is selected. */
        const at = () => p.guest(`const a = doc.activeElement; const s = getComputedStyle(a); const surface = doc.querySelector('.dc-wb-surface');
          return { board: a === surface, key: a.dataset.key ?? (a.classList.contains('dc-wb-table-fill') ? 'cell-colour' : a.classList.contains('dc-wb-table-options') ? 'table-options' : a.className), label: a.getAttribute('aria-label') ?? '',
            ring: a !== surface && a.matches(':focus-visible') && (s.outlineStyle !== 'none' || s.boxShadow !== 'none'), sel: ${ED}.view.selection(), said: [...surface.querySelectorAll('[role=status]')].map((n) => n.textContent).join(' | '),
            menu: !!doc.querySelector('.dc-popup[role=menu]'), pop: doc.querySelector('.dc-pop')?.getAttribute('aria-labelledby') ? doc.getElementById(doc.querySelector('.dc-pop').getAttribute('aria-labelledby')).textContent : null,
            crop: !doc.querySelector('.dc-wb-crop').hidden }`);
        /** Tab on the board until the item is selected (keys only; at the end Tab leaves the board, then focus comes back). */
        const tabTo = async (id) => {
          for (let n = 0; n < 12; n += 1) {
            const now = await at();
            if (now.board && now.sel.length === 1 && now.sel[0] === id) return true;
            if (!now.board) {
              // Tab went on past the last item (out of the board): back in, nothing selected, Tab starts at the first.
              await p.guest('doc.querySelector(".dc-wb-surface").focus(); return true');
              await press('Escape');
            }
            await press('Tab');
          }
          return false;
        };
        const keys = async (list) => {
          const out = [];
          for (const k of list) {
            await press(k.key ?? k, k);
            out.push((await at()).key);
          }
          return out;
        };
        await p.guest('doc.querySelector(".dc-wb-surface").focus(); return true');

        // A picture: F6 into its toolbar, along it, out of it at either end and on Escape.
        check(await tabTo('pic_sunset'), `${tag}: Tab on the board selects the picture`);
        await press('F6');
        let now = await at();
        check(now.key === 'alt' && now.ring, `${tag}: F6 puts focus on the picture's first button, Alt text, with a focus ring (${now.key}, ring ${now.ring})`);
        check(now.said.includes('Picture toolbar, 7 buttons. Escape goes back to the board.'), `${tag}: a screen reader hears "Picture toolbar, 7 buttons" (${now.said})`);
        await p.shot(`${tag}-01-picture-toolbar`);
        check(JSON.stringify(await keys(['ArrowRight', 'ArrowRight', 'ArrowRight', 'End', 'Home', 'ArrowLeft'])) === JSON.stringify(['replace', 'crop', 'move-to-page', 'connect', 'alt', 'connect']), `${tag}: the arrows go along it and round, Home and End to the ends (Move to page, Link, Order and Connect to are the organising buttons at its end)`);
        check(JSON.stringify(await keys(['Home', 'Tab', 'Tab'])) === JSON.stringify(['alt', 'replace', 'crop']), `${tag}: Tab goes along it too`);
        check(JSON.stringify(await keys(['Tab', 'Tab', 'Tab', 'Tab'])) === JSON.stringify(['move-to-page', 'link', 'order', 'connect']), `${tag}: Tab goes on to Move to page, Link, Order and Connect to`);
        await press('Tab');
        now = await at();
        check(now.board && now.sel[0] === 'pic_sunset', `${tag}: Tab past the last button goes back to the board, the picture still selected (no trap)`);
        await press('F6');
        await press('Tab', { shift: true });
        now = await at();
        check(now.board && now.sel[0] === 'pic_sunset', `${tag}: Shift+Tab before the first button goes back to the board too`);
        await press('F6');
        await press('ArrowRight');
        await press('Escape');
        now = await at();
        check(now.board && now.sel[0] === 'pic_sunset', `${tag}: Escape in the toolbar goes back to the board, the picture still selected`);
        // F2: Alt text; Escape gives focus back to its button, then to the board.
        await press('F2');
        now = await at();
        check(now.pop === 'Alt text' && now.label === 'Alt text', `${tag}: F2 opens the picture's Alt text, its field focused (${now.pop}, ${now.label})`);
        await press('Escape');
        now = await at();
        check(now.key === 'alt' && now.ring && now.pop === null, `${tag}: Escape closes it and focus is back on Alt text (${now.key})`);
        await press('Escape');
        // Enter: Crop, and Escape back to the board; Crop from the toolbar too.
        await press('Enter');
        now = await at();
        check(now.crop && now.key.includes('dc-wb-crop'), `${tag}: Enter on the picture opens Crop, focused`);
        await press('Escape');
        now = await at();
        check(!now.crop && now.board && now.sel[0] === 'pic_sunset', `${tag}: Escape leaves Crop for the board, the picture still selected`);
        await press('F10', { shift: true });
        await press('End');
        await press('ArrowLeft');
        await press('ArrowLeft');
        await press('ArrowLeft');
        await press('ArrowLeft');
        await press('Enter');
        check((await at()).crop, `${tag}: Shift+F10 then End and Enter: Crop from its toolbar button`);
        await press('Escape');

        // A video: its toolbar is Alt text and Replace file; F2 is its Alt text.
        check(await tabTo('vid_keys'), `${tag}: Tab selects the video`);
        await press('F6');
        now = await at();
        check(now.key === 'alt' && now.said.includes('Video toolbar, 6 buttons'), `${tag}: F6 on a video: Alt text first, "Video toolbar, 6 buttons" (${now.said})`);
        await press('Escape');
        await press('F2');
        check((await at()).pop === 'Alt text', `${tag}: F2 opens the video's Alt text`);
        await press('Escape');
        await press('Escape');
        check((await at()).board, `${tag}: and Escape twice is back on the board`);

        // A text: colour, size, font and alignment; a colour and a size picked by keys keep focus on their button.
        check(await tabTo('tx_mood'), `${tag}: Tab selects the text`);
        await press('F6');
        now = await at();
        check(now.key === 'color' && now.ring && now.said.includes('Text toolbar, 10 buttons'), `${tag}: F6 on a text: Colour first, "Text toolbar, 10 buttons" (${now.said})`);
        check(JSON.stringify(await keys(['ArrowRight', 'ArrowRight', 'ArrowRight', 'End'])) === JSON.stringify(['size', 'font', 'align-left', 'connect']), `${tag}: along the text's toolbar: Size, Font, the alignments, and Connect to at the end`);
        await press('Home');
        await press('Enter');
        await press('ArrowRight');
        await press('Enter');
        await saved(p, `${tag}: a colour by keys`);
        now = await at();
        check(now.key === 'color' && now.ring && !now.board, `${tag}: after a colour is picked, focus is on Colour again (${now.key})`);
        check((await viewItems(p)).find((i) => i.id === 'tx_mood').color !== undefined, `${tag}: and the text has the colour`);
        await press('ArrowRight');
        await press('Enter');
        check((await at()).menu, `${tag}: Enter on Size opens its menu`);
        await press('ArrowDown');
        await press('Enter');
        now = await at();
        check(now.key === 'size' && !now.menu, `${tag}: after a size is picked, focus is on Size again (${now.key})`);
        await press('Escape');
        check((await at()).board, `${tag}: Escape is back on the board`);

        // A table: Cell colour and Table options lead its toolbar; Shift+F10 is its menu.
        check(await tabTo('tb_plan'), `${tag}: Tab selects the table`);
        await press('F6');
        now = await at();
        check(now.key === 'cell-colour' && now.ring, `${tag}: F6 on a table: Cell colour first, with a focus ring (${now.key})`);
        await press('ArrowRight');
        check((await at()).key === 'table-options', `${tag}: then Table options`);
        await press('Home');
        await press('Enter');
        now = await at();
        check(now.pop === 'Cell colour', `${tag}: Enter opens the cell colour box`);
        await p.shot(`${tag}-02-table-colour`);
        await press('Escape');
        check((await at()).key === 'cell-colour', `${tag}: Escape gives focus back to Cell colour`);
        await press('Escape');
        check((await at()).board, `${tag}: and Escape again to the board`);
        await press('F10', { shift: true });
        check((await at()).menu, `${tag}: Shift+F10 on the selected table opens its menu`);
        await press('Escape');
        await press('Escape');
        now = await at();
        check(now.board && now.sel[0] === 'tb_plan', `${tag}: Escape from the menu, then the toolbar: the board, the table still selected`);
        await p.close();
      }
    }

    // ------------------------------------------------------------ screen recordings (length unknown)
    if (part('recording')) {
      for (const [surface, width] of [['page', 1400], ['panel', 320]]) {
        const tag = `${surface === 'page' ? 'page' : 'rail'}-${width}-${theme}-wb-media-recording`;
        console.log(tag);
        const p = await open(surface, width, 900, theme, tag);
        await p.host(`${ITEM}.media.agentAdd('media-board', 'assets/rec.webm', new Uint8Array(${JSON.stringify(RECORDINGS.webm)})); ${ITEM}.media.agentAdd('media-board', 'assets/rec.mp4', new Uint8Array(${JSON.stringify(RECORDINGS.mp4)})); true`);
        const board = await fileBoard(p, 'media-board');
        board.pages[0].items.push({ id: 'rec_w', type: 'video', x: 40, y: 1200, w: 480, h: 270, src: 'assets/rec.webm', alt: 'Screen recording' }, { id: 'rec_m', type: 'video', x: 560, y: 1200, w: 480, h: 270, src: 'assets/rec.mp4' });
        await p.host(`${ITEM}.agentWrite('media-board', ${JSON.stringify(JSON.stringify(board))}); true`);
        await openBoard(p, 'media-board');
        await p.waitFor(`return !!${ED}.view.item('rec_m')`, 'the recordings on the board');
        /** Plays one and reads the player just after it learns what the file says (before a short clip can end). */
        const playAndRead = async (id, x) => {
          await center(p, x, 1335, width / 1400 * 1.6);
          await p.guest(`win.__rec = null; doc.addEventListener('loadedmetadata', (e) => { const v = e.target; const at = String(v.duration); setTimeout(() => { const pl = v.closest('.dc-wb-player'); const s = pl.querySelector('.dc-wb-player-scrub'); win.__rec = { duration: at, time: pl.querySelector('.dc-wb-player-time').textContent, disabled: s.disabled, title: s.title, valuetext: s.getAttribute('aria-valuetext'), max: s.max, value: s.value }; }, 0); }, { capture: true, once: true }); return true`);
          await p.click(`.dc-wb-play[data-item=${id}]`);
          await checkSoon(async () => (await p.guest('return win.__rec')) !== null, `${tag}: ${id} is read by the player`);
          return p.guest('return win.__rec');
        };
        const webm = await playAndRead('rec_w', 280);
        const clean = (r) => Object.entries(r).every(([k, v]) => k === 'duration' || !/NaN|Infinity/.test(String(v)));
        const unknownUi = (r) => !r.time.includes('/') && /^\d+:\d\d$/.test(r.time) && r.disabled && r.title === 'Length unknown until it has played once' && r.max === '0' && r.value === '0' && r.valuetext.endsWith('played, length unknown');
        const knownUi = (r) => r.time.includes(' / ') && !r.disabled && r.title === '' && Number(r.max) > 0;
        // A tiny recording may be read whole before its first frame, and then the browser knows its length already.
        check(webm.duration === 'Infinity' ? unknownUi(webm) : knownUi(webm), `${tag}: the WebM recording's player matches what the browser knows (length ${webm.duration}: ${webm.time})`);
        check(clean(webm), `${tag}: no NaN or Infinity in any word (${webm.valuetext})`);
        await checkSoon(async () => p.guest('const v = doc.querySelector(".dc-wb-player video"); return !!v && Number.isFinite(v.duration)'), `${tag}: the length is known once it has played through`, 15000);
        // Length unknown, then known, as Chrome reports a longer recording (duration Infinity, then durationchange).
        const drive = (duration) => p.guest(`const v = doc.querySelector('.dc-wb-player video'); v.pause(); Object.defineProperty(v, 'duration', { get: () => ${duration}, configurable: true }); v.dispatchEvent(new Event('durationchange')); const pl = v.closest('.dc-wb-player'); const s = pl.querySelector('.dc-wb-player-scrub'); return { duration: String(v.duration), time: pl.querySelector('.dc-wb-player-time').textContent, disabled: s.disabled, title: s.title, valuetext: s.getAttribute('aria-valuetext'), max: s.max, value: s.value }`);
        const unknown = await drive('Infinity');
        check(unknownUi(unknown) && clean(unknown), `${tag}: an unknown length shows the time played only and a still bar that says why (${unknown.time}, ${unknown.valuetext})`);
        const before = await p.guest('return doc.querySelector(".dc-wb-player video").currentTime');
        await p.key('ArrowRight', { focus: '.dc-wb-player-bar button' });
        check((await p.guest('return doc.querySelector(".dc-wb-player video").currentTime')) === before && !(await p.guest('return doc.querySelector(".dc-wb-player-time").textContent')).includes('NaN'), `${tag}: keys on the player don't seek into an unknown length`);
        // The controls lie inside the player (a grid row grown to the video's own height once clipped them away).
        check(await p.guest('const pl = doc.querySelector(".dc-wb-player").getBoundingClientRect(); const inside = (b) => b.height > 0 && b.top >= pl.top - 0.5 && b.bottom <= pl.bottom + 0.5 && b.left >= pl.left - 0.5 && b.right <= pl.right + 0.5; return [doc.querySelector(".dc-wb-player-bar"), ...doc.querySelectorAll(".dc-wb-player-bar button")].every((n) => inside(n.getBoundingClientRect()))'), `${tag}: the player's controls are inside the player, not clipped`);
        await p.shot(`${tag}-01-unknown`);
        const known = await drive('12.5');
        check(knownUi(known) && known.time.endsWith(' / 0:12') && clean(known), `${tag}: once the length arrives: played and length, and the bar works (${known.time})`);
        await p.key('Escape', { focus: '.dc-wb-player-bar button' });
        const mp4 = await playAndRead('rec_m', 800);
        check(mp4.duration !== 'Infinity' && Number(mp4.duration) > 0, `${tag}: the MP4 recording states its length (${mp4.duration})`);
        check(knownUi(mp4) && clean(mp4), `${tag}: so its player shows played and length at once (${mp4.time})`);
        await p.shot(`${tag}-02-known`);
        await p.close();
      }
    }

    // ------------------------------------------------------------ crop
    if (part('crop')) {
      const tag = `page-1400-${theme}-wb-media-crop`;
      console.log(tag);
      const p = await open('page', 1400, 900, theme, tag);
      await openBoard(p, 'media-board');
      await center(p, 280, 240, 1);
      await checkSoon(async () => (await picState(p, 'assets/sunset.png')) === 'image', `${tag}: the picture is drawn`);
      // A double-click on the picture opens the crop.
      const mid = await worldToPage(p, 280, 240);
      await p.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: mid.x, y: mid.y });
      for (const clickCount of [1, 2]) {
        await p.send('Input.dispatchMouseEvent', { type: 'mousePressed', x: mid.x, y: mid.y, button: 'left', buttons: 1, clickCount });
        await p.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: mid.x, y: mid.y, button: 'left', buttons: 0, clickCount });
      }
      await checkSoon(async () => (await p.guest(`return ${ED}.crop.active()`)) === 'pic_sunset', `${tag}: a double-click on a picture opens the crop`);
      await checkSoon(async () => p.guest('const i = doc.querySelector(".dc-wb-crop-full"); return !!i && i.complete && i.naturalWidth > 0'), `${tag}: the whole picture shows behind the window`);
      check(await p.guest('return doc.activeElement === doc.querySelector(".dc-wb-crop")'), `${tag}: the keyboard is in the crop`);
      check(JSON.stringify(await p.guest('return [...doc.querySelectorAll(".dc-wb-crop-bar button")].map((b) => b.textContent)')) === '["Reset","Cancel","Apply"]', `${tag}: Reset, Cancel and Apply`);
      // The left edge dragged 120 px in, then the arrows move the window 4 to the right.
      const west = await p.guest('const r = doc.querySelector(".dc-wb-crop-handle[data-handle=w]").getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }');
      await p.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: west.x, y: west.y });
      await p.send('Input.dispatchMouseEvent', { type: 'mousePressed', x: west.x, y: west.y, button: 'left', buttons: 1, clickCount: 1 });
      for (let n = 1; n <= 6; n += 1) await p.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: west.x + n * 20, y: west.y, button: 'left', buttons: 1 });
      await p.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: west.x + 120, y: west.y, button: 'left', buttons: 0, clickCount: 1 });
      const dragged = await p.guest(`return ${ED}.crop.window()`);
      check(Math.abs(dragged.x - 160) < 1 && Math.abs(dragged.w - 360) < 1, `${tag}: a drag of the left handle moves the left edge (${JSON.stringify(dragged)})`);
      await p.shot(`${tag}-01-cropping`);
      await p.key('ArrowLeft', { focus: '.dc-wb-crop' });
      check(Math.abs((await p.guest(`return ${ED}.crop.window()`)).x - 156) < 1, `${tag}: an arrow moves the window`);
      await p.key('Enter', { focus: '.dc-wb-crop' });
      await saved(p, `${tag}: crop`);
      const cropped = (await fileItems(p, 'media-board')).find((i) => i.id === 'pic_sunset');
      check(cropped && Math.abs(cropped.x - 156) < 1 && Math.abs(cropped.w - 360) < 1 && cropped.h === 320 && Math.abs(cropped.crop?.x - 116 / 480) < 1e-4 && Math.abs(cropped.crop?.w - 360 / 480) < 1e-4, `${tag}: Enter keeps the crop: the box and the window on the picture (${JSON.stringify(cropped && { x: cropped.x, w: cropped.w, crop: cropped.crop })})`);
      check((await p.guest(`return ${ED}.crop.active()`)) === null && (await p.guest('return doc.querySelector(".dc-wb-crop-layer").hidden')), `${tag}: and closes`);
      await sleep(300);
      await p.shot(`${tag}-02-cropped`);
      await undo(p);
      await checkSoon(async () => (await viewItems(p)).find((i) => i.id === 'pic_sunset')?.crop === undefined, `${tag}: one Undo takes the crop away`);
      // The Crop button in the format row; Escape leaves it as it was.
      await p.guest(`${ED}.view.setSelection(['pic_sunset']); return true`);
      await sleep(200);
      check(await p.guest('return !!doc.querySelector(".dc-wb-format:not([hidden]) [data-action=crop]")'), `${tag}: a selected picture offers Crop`);
      await p.click('.dc-wb-format [data-action=crop]');
      await checkSoon(async () => (await p.guest(`return ${ED}.crop.active()`)) === 'pic_sunset', `${tag}: Crop opens it from a click`);
      await p.key('ArrowUp', { focus: '.dc-wb-crop', alt: true });
      check(Math.abs((await p.guest(`return ${ED}.crop.window()`)).h - 316) < 1, `${tag}: Alt with an arrow moves the bottom edge`);
      await p.key('Escape', { focus: '.dc-wb-crop' });
      await sleep(200);
      check((await p.guest(`return ${ED}.crop.active()`)) === null && (await viewItems(p)).find((i) => i.id === 'pic_sunset')?.crop === undefined, `${tag}: Escape leaves the picture as it was`);
      // Reset shows the whole picture again.
      await p.guest(`${ED}.doc.redo(); return true`);
      await checkSoon(async () => (await viewItems(p)).find((i) => i.id === 'pic_sunset')?.crop !== undefined, `${tag}: Redo brings the crop back`);
      await p.guest(`${ED}.crop.open('pic_sunset'); return true`);
      await p.click('.dc-wb-crop-bar button', { text: 'Reset' });
      await p.click('.dc-wb-crop-bar button', { text: 'Apply' });
      await checkSoon(async () => { const i = (await viewItems(p)).find((n) => n.id === 'pic_sunset'); return i?.crop === undefined && i.x === 40 && i.w === 480; }, `${tag}: Reset then Apply shows the whole picture in its first place`);
      await p.close();
    }

    // ------------------------------------------------------------ animated pictures
    if (part('animated')) {
      const tag = `page-1400-${theme}-wb-media-animated`;
      console.log(tag);
      const p = await open('page', 1400, 900, theme, tag);
      // A 1 by 1 GIF of two frames (red, then blue), looping: drawn big so the frames are easy to see.
      const gif = [0x47, 0x49, 0x46, 0x38, 0x39, 0x61, 1, 0, 1, 0, 0x80, 0, 0, 0xff, 0, 0, 0, 0, 0xff, 0x21, 0xff, 0x0b, ...[...'NETSCAPE2.0'].map((c) => c.charCodeAt(0)), 3, 1, 0, 0, 0,
        0x21, 0xf9, 4, 0, 10, 0, 0, 0, 0x2c, 0, 0, 0, 0, 1, 0, 1, 0, 0, 2, 2, 0x44, 1, 0,
        0x21, 0xf9, 4, 0, 10, 0, 0, 0, 0x2c, 0, 0, 0, 0, 1, 0, 1, 0, 0, 2, 2, 0x4c, 1, 0, 0x3b];
      await p.host(`${ITEM}.media.agentAdd('media-board', 'assets/blink.gif', new Uint8Array(${JSON.stringify(gif)})); true`);
      const board = await fileBoard(p, 'media-board');
      board.pages[0].items.push({ id: 'gif_1', type: 'image', x: 40, y: 700, w: 200, h: 200, src: 'assets/blink.gif', alt: 'Blinking light' }, { id: 'gif_2', type: 'image', x: 300, y: 700, w: 200, h: 200, src: 'assets/blink.gif' }, { id: 'st_over', type: 'sticky', x: 420, y: 760, w: 120, h: 120, text: 'Over it' });
      await p.host(`${ITEM}.agentWrite('media-board', ${JSON.stringify(JSON.stringify(board))}); true`);
      await openBoard(p, 'media-board');
      await center(p, 300, 800, 1);
      await checkSoon(async () => JSON.stringify(await p.guest(`return ${ED}.media.parts.animating()`)) === '["gif_1"]', `${tag}: the animated picture in view plays in place`, 12000);
      check(!(await p.guest(`return ${ED}.media.parts.animating()`)).includes('gif_2'), `${tag}: one with a sticky drawn over it keeps its still frame`);
      check(await p.guest('const a = doc.querySelector(".dc-wb-anim-layer"); const c = doc.querySelector(".dc-wb-canvas:not(.dc-wb-canvas-base)"); return !!a && !!c && !!(a.compareDocumentPosition(c) & Node.DOCUMENT_POSITION_FOLLOWING)'), `${tag}: the moving copy sits under the selection layer`);
      await sleep(300);
      await p.shot(`${tag}-01-playing`);
      // Panning: the copies go, and come back once the board rests.
      await p.guest(`const v = ${ED}.view; const c = v.camera(); v.setCamera({ ...c, x: c.x - 30 }); return true`);
      check((await p.guest(`return ${ED}.media.parts.animating()`)).length === 0, `${tag}: it pauses while the board moves`);
      await checkSoon(async () => (await p.guest(`return ${ED}.media.parts.animating()`)).length === 1, `${tag}: and plays again once it rests`);
      // Off screen: none plays.
      await center(p, 5000, 5000, 1);
      await sleep(400);
      check((await p.guest(`return ${ED}.media.parts.animating()`)).length === 0 && (await p.guest('return doc.querySelectorAll(".dc-wb-anim").length')) === 0, `${tag}: off screen nothing plays or is kept`);
      // Reduced motion: the still frame only.
      await p.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'reduce' }] });
      await center(p, 300, 800, 1);
      await sleep(500);
      check((await p.guest(`return ${ED}.media.parts.animating()`)).length === 0, `${tag}: under reduced motion the still frame stays`);
      await p.send('Emulation.setEmulatedMedia', { features: [] });
      await p.close();
    }

    // ------------------------------------------------------------ copy between boards
    if (part('copy')) {
      const tag = `page-1400-${theme}-wb-media-copy`;
      console.log(tag);
      const p = await open('page', 1400, 900, theme, tag);
      /** Copy the items on this board into a clipboard kept in the frame (as the browser's would be). */
      const copyIds = async (ids) => {
        await p.guest(`${ED}.view.setSelection(${JSON.stringify(ids)}); return true`);
        return p.guest(`const dt = new DataTransfer(); const el = doc.querySelector('.dc-wb-surface'); el.focus();
          el.dispatchEvent(new ClipboardEvent('copy', { clipboardData: dt, bubbles: true, cancelable: true }));
          win.__clip = Object.fromEntries(dt.types.map((t) => [t, dt.getData(t)])); return Object.keys(win.__clip).length`);
      };
      const pasteClip = () =>
        p.guest(`const dt = new DataTransfer(); for (const [t, v] of Object.entries(win.__clip)) dt.setData(t, v); const el = doc.querySelector('.dc-wb-surface'); el.focus();
          const e = new ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true }); el.dispatchEvent(e); return e.defaultPrevented`);
      const hasFile = (slug, rel) => p.host(`!!${ITEM}.media.files.get(${JSON.stringify(slug)})?.has(${JSON.stringify(rel)})`);
      // Board B already holds different files named sunset.png and gone.png.
      await p.guest(`return (async () => { const c = doc.createElement('canvas'); c.width = 64; c.height = 64; c.getContext('2d').fillRect(0, 0, 64, 64); win.__other = new Uint8Array(await (await new Promise((r) => c.toBlob(r, 'image/png'))).arrayBuffer()); return true; })()`);
      await p.host(`const f = window.frames[0]; ${ITEM}.media.agentAdd('blank-board', 'assets/sunset.png', f.__other); ${ITEM}.media.agentAdd('blank-board', 'assets/gone.png', f.__other.slice()); true`);
      await openBoard(p, 'media-board');
      check((await copyIds(['pic_sunset', 'pic_tall', 'pic_gone'])) >= 2, `${tag}: the three pictures are copied`);
      check(JSON.parse(await p.guest('return win.__clip["application/x-design-chamber-board+json"] ?? "{}"')).assets?.length === 2, `${tag}: the copy names the two files it has`);
      await back(p);
      await openBoard(p, 'blank-board');
      check(await pasteClip(), `${tag}: the paste is taken`);
      await checkSoon(async () => (await viewItems(p)).filter((i) => i.type === 'image').length === 3, `${tag}: the three pictures arrive on board B`, 20000);
      const items = (await viewItems(p)).filter((i) => i.type === 'image');
      const sunset = items.find((i) => i.alt === 'Sunset over the bay');
      const tall = items.find((i) => i.w === 180);
      const gone = items.find((i) => i.alt === 'Team photo');
      check(sunset && sunset.src !== 'assets/sunset.png' && (await hasFile('blank-board', sunset.src)), `${tag}: a file named like one of B's gets a new name, never B's file (${sunset?.src})`);
      check(tall?.src === 'assets/tall.png' && (await hasFile('blank-board', 'assets/tall.png')), `${tag}: a file B lacks is brought under its own name`);
      check(gone && gone.src !== 'assets/gone.png', `${tag}: a file the other board lacks never shows B's file of that name (${gone?.src})`);
      await checkSoon(async () => (await picState(p, sunset?.src ?? '')) === 'image' && (await picState(p, 'assets/tall.png')) === 'image', `${tag}: the brought pictures draw`);
      await checkSoon(async () => (await picState(p, gone?.src ?? '')) === 'missing', `${tag}: the one that could not come shows as missing`);
      await checkSoon(async () => (await said(p)).includes('gone.png couldn’t be brought from the other board, so it shows as missing.'), `${tag}: and the board says which file could not come`);
      await sleep(400);
      await p.shot(`${tag}-01-pasted`);
      await undo(p);
      await checkSoon(async () => (await viewItems(p)).filter((i) => i.type === 'image').length === 0, `${tag}: one Undo takes the whole paste away`);
      // Forty pictures at once.
      await back(p);
      await openBoard(p, 'pictures-board');
      await copyIds(Array.from({ length: 40 }, (_, n) => `pic_${n + 1}`));
      await back(p);
      await openBoard(p, 'blank-board');
      await pasteClip();
      await checkSoon(async () => (await viewItems(p)).filter((i) => i.type === 'image').length === 40, `${tag}: forty pictures arrive in one paste`, 40000);
      const forty = (await viewItems(p)).filter((i) => i.type === 'image');
      const present = await Promise.all(forty.map((i) => hasFile('blank-board', i.src)));
      check(present.every(Boolean), `${tag}: each of the forty points at a file of board B`);
      await undo(p);
      await checkSoon(async () => (await viewItems(p)).filter((i) => i.type === 'image').length === 0, `${tag}: one Undo takes the forty away`);
      await p.close();
    }

    // ------------------------------------------------------------ versions
    if (part('versions')) {
      const tag = `page-1400-${theme}-wb-media-versions`;
      console.log(tag);
      const p = await open('page', 1400, 900, theme, tag);
      await openBoard(p, 'media-board');
      await p.host(`${ITEM}.restoreMissing({ count: 1, message: "1 picture wasn't brought back because its file is gone: gone.png" }); true`);
      await p.click('.dc-wb-bar button', { text: 'Versions' });
      await p.waitFor('return !!doc.querySelector(".dc-versions button, .dc-ver-row button")', 'the versions list');
      await p.click('button', { text: 'Restore' });
      await checkSoon(async () => p.guest('return [...doc.querySelectorAll(".dc-banner, .dc-restore-notice, [role=status]")].some((n) => n.textContent.includes("gone.png"))'), `${tag}: the restore notice says which picture did not come back`);
      await p.shot(`${tag}-01-missing`);
      await p.close();
    }

    // ------------------------------------------------------------ leave
    if (part('leave')) {
      const tag = `page-1400-${theme}-wb-media-leave`;
      console.log(tag);
      const p = await open('page', 1400, 900, theme, tag);
      await openBoard(p, 'blank-board');
      await makeFiles(p, [{ name: 'slow-a.png', w: 1400, h: 1400, noise: true }, { name: 'slow-b.png', w: 1400, h: 1400, noise: true }]);
      await pasteFiles(p);
      await p.waitFor('return doc.querySelectorAll(".dc-wb-tile").length === 2', 'the two tiles');
      await p.host('window.__host.toasts.length = 0; true');
      await back(p);
      await checkSoon(async () => (await p.host('JSON.stringify(window.__host.toasts.map((t) => t.message))')).includes('2 uploads were stopped because you left the board'), `${tag}: leaving stops the uploads and says so`);
      await sleep(400);
      check((await p.guest('return 0')) === 0 && (await fileItems(p, 'blank-board')).length === 0, `${tag}: nothing was added after leaving`);
      await p.close();
    }

    // ------------------------------------------------------------ phone
    if (part('phone')) {
      const tag = `phone-390-${theme}-wb-media`;
      console.log(tag);
      const p = await open('panel', PHONE.width, PHONE.height, theme, tag, { device: PHONE.device });
      await openBoard(p, 'media-board');
      await checkSoon(async () => (await picState(p, 'assets/sunset.png')) === 'image', `${tag}: pictures draw on the phone`);
      const insert = await p.guest('const b = doc.querySelector(".dc-wb-tool[data-tool=insert]"); if (!b) return null; const r = b.getBoundingClientRect(); return [r.width, r.height]');
      check(insert !== null && insert[0] >= 44 && insert[1] >= 44, `${tag}: Insert is a 44 px target (${insert})`);
      await p.shot(`${tag}-01-board`);
      // Crop on a phone: each handle answers a press 21 px from its middle (a 44 px target).
      await p.guest(`${ED}.view.setCamera({ x: 0, y: 0, scale: 0.6 }); ${ED}.crop.open('pic_sunset'); return true`);
      await checkSoon(async () => (await p.guest(`return ${ED}.crop.active()`)) === 'pic_sunset', `${tag}: crop opens on the phone`);
      await checkSoon(async () => p.guest('const i = doc.querySelector(".dc-wb-crop-full"); return !!i && i.complete && i.naturalWidth > 0'), `${tag}: the picture shows in the crop`);
      const reach = await p.guest('const h = doc.querySelector(".dc-wb-crop-handle[data-handle=e]"); const r = h.getBoundingClientRect(); const x = r.left + r.width / 2, y = r.top + r.height / 2; return [doc.elementFromPoint(x + 21, y), doc.elementFromPoint(x, y - 21), doc.elementFromPoint(x - 21, y + 21)].every((n) => n === h)');
      check(reach, `${tag}: a crop handle is a 44 px target on touch`);
      await p.shot(`${tag}-01b-crop`);
      await p.key('Escape', { focus: '.dc-wb-crop' });
      await makeFiles(p, [{ name: 'phone-big.png', w: 1300, h: 1300, noise: true }]);
      await pasteFiles(p);
      await p.waitFor('return !!doc.querySelector(".dc-wb-tile button")', 'the tile');
      const btn = await p.guest('const r = doc.querySelector(".dc-wb-tile button").getBoundingClientRect(); return [r.width, r.height]');
      check(btn[0] >= 44 && btn[1] >= 44, `${tag}: the tile's Cancel is a 44 px target (${btn})`);
      await p.shot(`${tag}-02-uploading`);
      await checkSoon(async () => (await viewItems(p)).some((i) => i.src === 'assets/phone-big.png'), `${tag}: the upload finishes on the phone`, 40000);
      await p.guest(`${ED}.view.setSelection(['pic_sunset']); return true`);
      await sleep(250);
      check(await p.guest('return !!doc.querySelector(".dc-wb-format:not([hidden]) [data-action=alt]")'), `${tag}: Alt text is offered on the phone`);
      await p.shot(`${tag}-03-selected`);
      await p.close();
    }

    // ------------------------------------------------------------ rail
    if (part('rail')) {
      for (const width of [320, 480]) {
        const tag = `rail-${width}-${theme}-wb-media`;
        console.log(tag);
        const p = await open('panel', width, 800, theme, tag);
        await openBoard(p, 'media-board');
        await checkSoon(async () => (await picState(p, 'assets/sunset.png')) === 'image', `${tag}: pictures draw in the rail`);
        check(await p.guest('return !!doc.querySelector(".dc-wb-tool[data-tool=insert]")'), `${tag}: Insert is in the rail's toolbar`);
        const fits = await p.guest('const bar = doc.querySelector(".dc-wb-toolbar"); return bar.scrollWidth <= bar.clientWidth + 1');
        check(fits, `${tag}: the toolbar still fits`);
        await sleep(300);
        await p.shot(`${tag}-01-board`);
        await p.close();
      }
    }
  }

  // ------------------------------------------------------------ forced colours
  if (part('forced')) {
    const tag = 'page-1400-dark-wb-media-forced';
    console.log(tag);
    const p = await open('page', 1400, 900, 'dark', tag);
    await p.send('Emulation.setEmulatedMedia', { features: [{ name: 'forced-colors', value: 'active' }] });
    await openBoard(p, 'media-board');
    await checkSoon(async () => (await picState(p, 'assets/sunset.png')) === 'image', `${tag}: pictures draw`);
    // A failed upload tile, and the table's cells, in the system colours.
    await p.host(`${ITEM}.failUploads("The disk is full. Free some space and try again."); true`);
    await makeFiles(p, [{ name: 'forced.png', w: 300, h: 200, hue: 10 }]);
    await center(p, 600, 400, 1);
    await pasteFiles(p);
    await checkSoon(async () => (await tiles(p))[0]?.state === 'failed', `${tag}: the failed tile shows`);
    const border = await p.guest('const t = doc.querySelector(".dc-wb-tile"); const cs = getComputedStyle(t); return cs.borderTopStyle + " " + cs.borderTopWidth');
    check(border.startsWith('solid') && border !== 'solid 0px', `${tag}: the tile keeps a border in forced colours (${border})`);
    await p.guest(`${ED}.tools.table.enter('tb_plan', { r: 1, c: 1 }); return true`);
    await sleep(300);
    await p.shot(`${tag}-01-tile-and-table`);
    await p.send('Emulation.setEmulatedMedia', { features: [] });
    await p.close();
  }

  // ------------------------------------------------------------ perf
  if (part('perf')) {
    const tag = 'page-1400-dark-wb-media-perf';
    console.log(tag);
    const p = await open('page', 1400, 900, 'dark', tag);
    await openBoard(p, 'pictures-board');
    await p.guest(`${ED}.view.setCamera({ x: 40, y: 20, scale: 0.2 }); return true`);
    // Every picture in view decoded before the measure (the decode is lazy; the frames under test are pan and zoom).
    await p.waitFor(`const s = ${ED}.media.parts.store.bytes(); return new Promise((r) => setTimeout(() => r(${ED}.media.parts.store.bytes() === s && s > 0 ? true : null), 600))`, 'the pictures to decode', 60000);
    const visible = await p.guest(`return ${ED}.view.stats().visible`);
    console.log(`  pictures in view: ${visible}`);
    check(visible >= 150, `${tag}: most of the 200 pictures are in view (${visible})`);
    await p.shot(`${tag}-01-all`);
    await p.send('Emulation.setCPUThrottlingRate', { rate: 4 });
    const gesture = (kind, ms) =>
      p.guest(`
        const v = ${ED}.view;
        const el = v.element;
        const r = el.getBoundingClientRect();
        const statsFrom = v.stats().frameTotal;
        const gaps = [];
        let last = 0;
        const start = performance.now();
        let i = 0;
        return new Promise((resolve) => {
          const step = (t) => {
            if (last) gaps.push(t - last);
            last = t;
            i += 1;
            const phase = Math.sin(i / 20);
            const ev = ${JSON.stringify(kind)} === 'pan'
              ? new WheelEvent('wheel', { deltaX: 14 * phase, deltaY: 9 * Math.cos(i / 30), clientX: r.left + r.width / 2, clientY: r.top + r.height / 2, bubbles: true, cancelable: true })
              : new WheelEvent('wheel', { deltaY: 6 * phase, ctrlKey: true, clientX: r.left + r.width / 2, clientY: r.top + r.height / 2, bubbles: true, cancelable: true });
            el.dispatchEvent(ev);
            if (performance.now() - start < ${ms}) requestAnimationFrame(step);
            else setTimeout(() => {
              const s = v.stats();
              resolve({ gaps, work: s.frames.slice(-Math.max(1, Math.min(s.frames.length, s.frameTotal - statsFrom))), visible: s.visible });
            }, 400);
          };
          requestAnimationFrame(step);
        });`);
    const p95 = (list) => {
      if (list.length === 0) return 0;
      const sorted = [...list].sort((a, b) => a - b);
      return sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * 0.95))];
    };
    const round = (n) => Math.round(n * 10) / 10;
    for (const kind of ['pan', 'zoom']) {
      const r = await gesture(kind, 4000);
      const gapP95 = p95(r.gaps);
      const workP95 = p95(r.work);
      console.log(`  ${kind} at CPU x4, 200 pictures: ${r.gaps.length} frames, frame interval p95 ${round(gapP95)} ms, draw work p95 ${round(workP95)} ms (max ${round(Math.max(...r.work, 0))}), in view ${r.visible}`);
      check(gapP95 <= 20, `${tag}: ${kind} frame p95 ${round(gapP95)} ms <= 20 at CPU x4`);
    }
    await p.send('Emulation.setCPUThrottlingRate', { rate: 1 });
    await p.close();
  }
};
