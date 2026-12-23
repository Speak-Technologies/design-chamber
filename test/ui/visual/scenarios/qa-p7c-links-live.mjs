// Link cards against the real service, with a hostile page as the target (run by test/ui/visual/qa-p7c-live.mjs; skips otherwise).
import { readFile, rename, writeFile } from 'node:fs/promises';
import path from 'node:path';

import { retryHeld } from '../../../helpers/retry-held.ts';

const link = (id, target, x, y, extra = {}) => ({ id, kind: 'link', wall: 'main', x, y, w: 1280, h: 800, target, ...extra });

export const run = async (h) => {
  const root = process.env.DC_LIVE_ROOT;
  const web = process.env.DC_P7C_WEB;
  if (!process.env.DC_LIVE_PORT || !root || !web) {
    console.log('qa-p7c-links-live: run it with test/ui/visual/qa-p7c-live.mjs, skipping');
    return;
  }
  const { check, checkSoon, openPage, wallReady, straight } = h;
  const q = JSON.stringify;
  const only = process.env.DC_P7C_ONLY ? new RegExp(process.env.DC_P7C_ONLY) : /./;
  const file = (slug) => path.join(root, slug, 'layout.json');
  const readNotes = async (slug) => JSON.parse(await readFile(file(slug), 'utf8')).notes ?? [];
  const put = async (slug, notes) => writeFile(file(slug), JSON.stringify({ schema: 'design-chamber/layout@1', notes }));
  const of = (id) => `.dc-note[data-key="l:${id}"]`;
  const hits = async () => (await fetch(`${web}/hits`)).json();

  const kit = (p) => ({
    count: (s) => p.guest(`return doc.querySelectorAll(${q(s)}).length`),
    text: (s) => p.guest(`return doc.querySelector(${q(s)})?.textContent?.trim() ?? null`),
    attr: (s, n) => p.guest(`return doc.querySelector(${q(s)})?.getAttribute(${q(n)}) ?? null`),
    zoom: () => p.guest(`return doc.querySelector('.dc-zoom-label')?.textContent.trim() ?? null`),
    said: (kind) => p.guest(`return (win.__qa ?? []).filter((m) => m.qa === ${q(kind)})`),
    open: async (slug, n = 1) => {
      await p.waitFor('return doc.querySelectorAll(".dc-row[data-slug], .dc-card[data-slug]").length >= 5', 'the list', 30000);
      await h.thumbsReady(p);
      await p.guest(`if (!win.__qa) { win.__qa = []; win.addEventListener('message', (e) => { if (e.data && e.data.qa) win.__qa.push(e.data); }); } return true`);
      // Pictures arriving move the list under the pointer: press again until the design is open.
      await p.retry(() => p.click(`.dc-card[data-slug="${slug}"] .dc-card-main, .dc-row[data-slug="${slug}"] .dc-row-main`), async () => (await p.guest(`return doc.querySelectorAll('.dc-board').length`)) > 0, 'the design to open');
      await wallReady(p, n);
      await p.settle(700);
    },
    fit: async () => {
      await p.click('.dc-toolbar .oc-sdk-btn', { text: 'Fit' });
      await p.settle(700);
    },
  });
  const page = (label) => openPage({ width: 1400, height: 900, surface: 'page', theme: 'dark', label, query: '&live=1' });

  if (only.test('hostile')) {
    const p = await page('hostile');
    const k = kit(p);
    await k.open('wall-a', 2);
    await k.fit();
    await checkSoon(async () => (await k.attr(`${of('link-1')} .dc-linkcard-view`, 'data-live')) === 'true', 'hostile: the page runs in its card');
    await checkSoon(async () => (await k.said('probe')).length > 0, 'hostile: its probe reported', 20000);
    const probe = (await k.said('probe'))[0]?.out ?? {};
    console.log(`  probe: ${JSON.stringify(probe)}`);
    const reached = Object.entries(probe).filter(([name, value]) => String(value).startsWith('REACHED') && name !== 'beacon' && name !== 'worker').map(([name]) => name);
    check(reached.length === 0, `hostile: nothing outside the frame was reached (${reached.join(', ') || 'none'})`);
    check(probe.origin === 'null', 'hostile: opaque origin');
    // Everything counts: the picture the service made of the page, and the card itself.
    const net = (await hits()).filter((url) => url !== '/hits');
    check(net.length === 0, `hostile: the network listener heard nothing (${net.join(', ') || 'none'})`);
    const frame = `${of('link-1')} iframe.dc-frame`;
    check((await k.attr(frame, 'sandbox')) === 'allow-scripts', 'hostile: live DOM sandbox is allow-scripts only');
    // the document it runs is a blob made here, with no service token in it
    const src = await p.guest(`return doc.querySelector(${q(frame)}).src.split(':')[0]`);
    check(src === 'blob', 'hostile: fed as a blob document');
    // forged bridge messages: no editor, no dialog, no navigation, camera and note count unchanged
    await p.settle(600);
    check((await k.count('.dc-note-edit')) === 0 && (await k.count('.dc-sheet')) === 0, 'hostile: forged keys, links and drags open nothing');
    check((await k.count('.dc-board iframe')) === 4 && ((await readNotes('wall-a')).length) === 1, 'hostile: the wall and layout.json are as before');
    check((await k.text(`${of('link-1')} .dc-linkcard-title`)) === '<img src=x onerror=alert(1)>', 'hostile: a title with markup is text');
    await p.shot('hostile-1-card');

    // focus: the user is typing a note while the page asks for the focus
    await p.key('n', { code: 'KeyN', focus: '.dc-wall' });
    await checkSoon(async () => (await k.count('.dc-note-edit')) === 1, 'focus: a note is being typed');
    await p.send('Input.insertText', { text: 'half a th' });
    const before = await p.guest('return doc.activeElement?.className ?? null');
    await p.guest(`doc.querySelector(${q(frame)}).contentWindow.postMessage('qa-focus', '*'); return true`);
    await p.settle(800);
    const after = await p.guest('return doc.activeElement?.tagName + "." + doc.activeElement?.className');
    console.log(`  focus: ${before} -> ${after}; ${JSON.stringify(await k.said('focused'))}`);
    check((await k.count('.dc-note-edit')) === 1 && !after.startsWith('IFRAME'), 'focus: a card page cannot take the focus from a note being typed');
    await p.key('Escape');
    await p.close();
  }

  if (only.test('play')) {
    const p = await page('play');
    const k = kit(p);
    await k.open('wall-a', 2);
    await k.fit();
    await checkSoon(async () => (await k.attr(`${of('link-1')} .dc-linkcard-view`, 'data-live')) === 'true', 'play: the card runs');
    await p.click('.dc-toolbar button', { text: 'Play' });
    await p.settle(500);
    const over = async (selector, what) => {
      const r = await p.rect(selector);
      const from = await k.zoom();
      await p.wheel(r.x + r.w / 2, r.y + r.h / 2, 0, 60, { ctrl: true });
      await p.settle(400);
      const to = await k.zoom();
      console.log(`  ctrl+wheel over ${what}: ${from} -> ${to}`);
      return from !== to;
    };
    check(await over('.dc-board', 'a board'), 'play: Ctrl+wheel over a board zooms the wall');
    await k.fit();
    check(await over(`${of('link-1')} iframe.dc-frame`, 'a card'), 'play: Ctrl+wheel over a card zooms the wall (KI-455)');
    // a press in a frame, then a wall key
    const keyed = async (selector, what) => {
      await k.fit();
      const r = await p.rect(selector);
      const from = await k.zoom();
      await p.clickAt(r.x + r.w / 2, r.y + r.h / 2);
      await p.settle(200);
      await p.key('+', { code: 'Equal' });
      await p.settle(400);
      const to = await k.zoom();
      console.log(`  + after a press in ${what}: ${from} -> ${to}`);
      return from !== to;
    };
    check(await keyed('.dc-board', 'a board'), 'play: + zooms the wall after a press in a board');
    check(await keyed(`${of('link-1')} iframe.dc-frame`, 'a card'), 'play: + zooms the wall after a press in a card (KI-455)');
    // Typing in a card's own field is the page's: neither the zoom keys nor Fit reach the wall.
    await k.fit();
    const frame = await p.rect(`${of('link-1')} iframe.dc-frame`);
    const at = await k.zoom();
    // Where the field sits in a page 1280 wide (beside the 150 px tall frame).
    const scale = frame.w / 1280;
    await p.clickAt(frame.x + 60 * scale, frame.y + 157 * scale);
    await p.settle(200);
    for (const key of ['+', '-', '0', '+']) {
      await p.send('Input.dispatchKeyEvent', { type: 'keyDown', key, text: key, unmodifiedText: key });
      await p.send('Input.dispatchKeyEvent', { type: 'keyUp', key });
    }
    await p.settle(400);
    await p.guest(`doc.querySelector(${q(`${of('link-1')} iframe.dc-frame`)}).contentWindow.postMessage('qa-field', '*'); return true`);
    await p.settle(200);
    const field = (await k.said('field')).at(-1);
    const now = await k.zoom();
    console.log(`  typed in a card: ${JSON.stringify(field)}; ${at} -> ${now}`);
    check(field?.active === 'i' && field.value === '+-0+', 'play: what is typed in a card lands in its field');
    check(now === at, 'play: and leaves the wall alone');
    await p.close();
  }

  if (only.test('targets')) {
    const p = await page('targets');
    const k = kit(p);
    await put('wall-a', [
      link('link-1', 'gentle', 0, -1600, { w: 1920, h: 1200 }),
      link('link-2', 'newer', 2100, -1000),
      link('link-3', 'wall-b', 3500, -1000),
      link('link-4', '__proto__', 4900, -1000),
      link('link-5', '..', 0, -2600),
      link('link-6', '.trash', 0, -2600),
      link('link-7', '_systems', 0, -2600),
      link('link-8', 'gentle/../hostile', 0, -2600),
      link('link-9', 'GENTLE', 0, -2600),
      link('link-10', 'javascript:alert(1)', 0, -2600),
      link('link-11', ['gentle'], 0, -2600),
      link('link-12', 'constructor', 4900, -2100),
      link('link-13', 'gentle', 1e300, 0),
      { ...link('link-14', 'gentle', 0, 0), w: -5 },
      link('n:x"><b>', 'gentle', 0, 0),
    ]);
    await k.open('wall-a', 1);
    await k.fit();
    const keys = await p.guest(`return [...doc.querySelectorAll('.dc-note[data-kind="link"]')].map((n) => n.dataset.key)`);
    console.log(`  cards drawn: ${keys.join(' ')}`);
    check(keys.every((key) => ['l:link-1', 'l:link-2', 'l:link-3', 'l:link-12', 'l:link-13', 'l:link-14'].includes(key)), 'targets: no card for a path, a URL, a reserved folder or a list');
    await checkSoon(async () => (await k.text(`${of('link-2')} .dc-linkcard-say`)) === 'A card can only show a page or a canvas.', 'targets: a newer build\'s item is not run');
    check(straight(await k.text(`${of('link-12')} .dc-linkcard-say`)) === "This design isn't there any more.", 'targets: "constructor" is just a missing name');
    check((await k.count(`${of('link-3')} iframe.dc-frame`)) === 0 && (await k.count('.dc-linkcard .dc-linkcard')) === 0, 'targets: A shows B which shows A: one level');
    await p.shot('targets-1');
    // the folder is renamed on disk, then comes back
    await put('wall-a', [link('link-1', 'gentle', 0, -1600, { w: 1920, h: 1200 })]);
    await checkSoon(async () => (await k.count('.dc-note[data-kind="link"]')) === 1, 'targets: a hand edit of layout.json shows live');
    await k.fit();
    await checkSoon(async () => (await k.attr(`${of('link-1')} .dc-linkcard-view`, 'data-live')) === 'true', 'targets: runs');
    await retryHeld(() => rename(path.join(root, 'gentle'), path.join(root, 'gentle-2')));
    await checkSoon(async () => straight(await k.text(`${of('link-1')} .dc-linkcard-say`)) === "This design isn't there any more." && (await k.count(`${of('link-1')} iframe`)) === 0, 'targets: folder gone while running: the placeholder, no frame', 12000);
    await retryHeld(() => rename(path.join(root, 'gentle-2'), path.join(root, 'gentle')));
    await checkSoon(async () => (await k.attr(`${of('link-1')} .dc-linkcard-view`, 'data-live')) === 'true', 'targets: back again: it runs', 12000);
    // remove and Undo on the real service
    await p.key('Delete', { focus: of('link-1') });
    await checkSoon(async () => (await readNotes('wall-a')).length === 0, 'undo: Delete removes the card from layout.json');
    await p.click('.dc-notices .oc-sdk-btn', { text: 'Undo' });
    await checkSoon(async () => (await readNotes('wall-a'))[0]?.target === 'gentle' && (await k.count(of('link-1'))) === 1, 'undo: Undo brings it back, on disk and on the wall');
    // open and back
    await k.fit();
    await p.key('Enter', { focus: of('link-1') });
    await checkSoon(async () => (await k.count('.dc-note[data-kind="link"]')) === 0 && ((await p.guest(`return doc.querySelector('.dc-app').textContent + (doc.querySelector('.dc-title-input')?.value ?? '')`)) ?? '').includes('Gentle page'), 'open: Enter opens the design');
    await p.guest(`[...doc.querySelectorAll('button')].find((b) => b.textContent.trim() === 'Library')?.click(); return true`);
    await k.open('wall-a', 1);
    check((await k.count(of('link-1'))) === 1, 'open: back in the canvas the card is there');
    await p.close();
  }

  if (only.test('versions')) {
    const api = async (method, url, body) => {
      const r = await fetch(`http://127.0.0.1:${process.env.DC_LIVE_PORT}${url}`, { method, headers: { authorization: `Bearer ${process.env.DC_LIVE_TOKEN}`, 'content-type': 'application/json' }, ...(body ? { body: JSON.stringify(body) } : {}) });
      return { status: r.status, body: await r.json().catch(() => null) };
    };
    await put('wall-a', [link('link-1', 'gentle', 40, -1640, { w: 1920, h: 1200 })]);
    const made = await api('POST', '/designs/wall-a/versions', { reason: 'manual', label: 'with a card' });
    await put('wall-a', []);
    const vid = made.body?.created?.id;
    const back = await api('POST', `/designs/wall-a/versions/${vid}/restore`);
    check(back.status === 200 && (await readNotes('wall-a'))[0]?.target === 'gentle', `versions: a restored version brings its card back (${made.status} ${back.status})`);
    // The whole wall picture (AD-C8: it draws the target's picture). A wall with and without its card.
    const exported = async () => {
      const job = await api('POST', '/export-jobs', { kind: 'wall', slug: 'wall-a' });
      for (let n = 0; n < 60; n += 1) {
        const now = await api('GET', `/export-jobs/${job.body?.job?.id}`);
        if (now.body?.job?.state === 'done' || now.body?.job?.state === 'failed') return now.body.job;
        await new Promise((r) => setTimeout(r, 500));
      }
      return job.body;
    };
    const job = await exported();
    console.log(`  whole wall export: ${JSON.stringify(job).slice(0, 700)}`);
    if (job?.result?.path) await writeFile(path.join(process.env.DC_P7C_OUT ?? '.', 'whole-wall.png'), await readFile(job.result.path));
    const p = await page('versions');
    const k = kit(p);
    await k.open('wall-a', 1);
    check((await k.count(of('link-1'))) === 1, 'versions: and the wall shows it');
    await p.close();
  }

  if (only.test('many')) {
    for (const [name, size] of [['many-page', { width: 1400, height: 900, surface: 'page' }], ['many-phone', { ...h.PHONE, surface: 'panel' }]]) {
      const p = await openPage({ ...size, theme: 'dark', label: name, query: '&live=1' });
      const k = kit(p);
      await k.open('many', 1);
      check((await k.count('.dc-note[data-kind="link"]')) === 50, `${name}: 50 of 60 cards (${await k.count('.dc-note[data-kind="link"]')})`);
      const box = await p.rect('.dc-wall');
      let most = 0;
      let boards = 0;
      let slow = 0;
      await p.guest(`win.__f = []; let last = win.performance.now(); const tick = (t) => { win.__f.push(t - last); last = t; win.requestAnimationFrame(tick); }; win.requestAnimationFrame(tick); return true`);
      for (let step = 0; step < 26; step += 1) {
        await p.wheel(box.x + box.w / 2, box.y + box.h / 3, 0, step < 13 ? -60 : 60, { ctrl: true });
        const now = await p.guest(`return [doc.querySelectorAll('.dc-linkcard iframe.dc-frame').length, doc.querySelectorAll('.dc-board iframe[src]').length]`);
        most = Math.max(most, now[0]);
        boards = Math.max(boards, now[1]);
      }
      slow = await p.guest(`const f = [...win.__f].sort((a, b) => a - b); return [f[Math.floor(f.length * 0.5)], f[Math.floor(f.length * 0.95)], f[f.length - 1]].map((n) => Math.round(n))`);
      console.log(`  ${name}: most card frames ${most}, board frames ${boards}, frame ms p50/p95/max ${slow}`);
      check(most <= (name === 'many-page' ? 3 : 1), `${name}: card frames stay in budget (${most})`);
      await p.shot(name);
      await p.close();
    }
  }
};
