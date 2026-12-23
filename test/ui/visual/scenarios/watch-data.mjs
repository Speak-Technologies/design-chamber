// Visual scenario for Watch the agent build on a data page (documentation/specs/phase-5-watch.md, C3): the real data view
// over the fake service, the agent adding parts to the page in one save. Every frame of a playback is looked at, so a part
// that shows before its turn, or blinks after it, fails here. Walks:
//   play     five parts in one save: a dashed box exactly where each lands, one by one, none early; nothing in a part
//            that waits can be pressed or reached with the keyboard; one query for the save; Pause and Play; the bar's words
//   wait     a part waits for its numbers
//   turn     a linked chat: Finished and Watch again, which leaves alone what the user is in
//   pin      Watch again leaves a part with a comment just made on it
//   fail     the numbers can't be read: the parts don't wait for them
//   first    Story view chosen on a page that is still empty: nothing is played behind it
//   still    a scrolled page is never moved: not by the bar, a save or the pointer
//   leave    Skip, Story view and Present show everything
//   sizes    four, two and one columns: the boxes are where the parts land; the rail light, a phone, reduced motion
// WATCH_DATA=<part> runs one part (development only).

const DATA = 'window.frames[0].__dcFake.data';
const SLUG = 'store-performance';
const NEW = ['revenue', 'orders-count', 'revenue-by-region', 'orders-table', 'plan-mix'];
const SESSION = 'ses_data';

export const run = async ({ PHONE, openPage, check, checkSoon, sleep }) => {
  const only = process.env.WATCH_DATA ?? '';
  const part = (name) => only === '' || only === name;

  const open = async (surface, width, height, theme, label, { slug = SLUG, drop = NEW, seed = 'seed', link = false, device = undefined, storage = {} } = {}) => {
    console.log(label);
    const p = await openPage({ width, height, surface, theme, label, query: '&ship=data', storage: { 'library-view:page': 'tiles', ...storage }, ...(device ? { device } : {}) });
    await p.host(`${DATA}.${seed}(); true`);
    for (const id of drop) await p.host(`${DATA}.dropPart(${JSON.stringify(slug)}, ${JSON.stringify(id)}); true`);
    if (link) {
      await p.host(`window.__host.setActivity(${JSON.stringify(SESSION)}, "idle", null)`);
      await p.host(`${DATA}.link(${JSON.stringify(slug)}, ${JSON.stringify(SESSION)}); true`);
    }
    await p.waitFor(`return !!doc.querySelector('[data-slug="${slug}"]')`, 'the data pages in the library');
    await p.click(`[data-slug="${slug}"] button`);
    await p.waitFor('const v = doc.querySelector(".dc-data-view"); return !!v && v.dataset.phase === "ready"', 'the data page');
    await sleep(900);
    return p;
  };
  const add = (p, ids = NEW, slug = SLUG) => p.host(`${DATA}.addParts(${JSON.stringify(slug)}, ${JSON.stringify(ids)}); true`);
  const card = (id) => `.dc-data-view .dc-data-scroll [data-part="${id}"]`;
  const held = (p, ids = NEW) => p.guest(`return ${JSON.stringify(ids)}.filter((id) => doc.querySelector('.dc-data-view [data-part="' + id + '"]')?.dataset.watch === 'held')`);
  const started = (p) => p.waitFor('return !!doc.querySelector(".dc-data-watch-box")', 'the playback to start', 8000);
  const allShown = (p) => p.waitFor('return !doc.querySelector(".dc-data-watch-box") && !doc.querySelector(".dc-data-view [data-watch=held]")', 'everything to be shown', 30000);
  const barText = (p) => p.guest('return doc.querySelector(".dc-watch .dc-build-text")?.textContent ?? ""');
  const barButton = (p, name) => p.guest(`const b = [...doc.querySelectorAll(".dc-watch button")].find((x) => x.getClientRects().length > 0 && (x.getAttribute("aria-label") || x.textContent).trim().startsWith(${JSON.stringify(name)})); if (!b) return false; b.click(); return true`);
  const activity = (p, what, outcome = null) => p.host(`window.__host.setActivity(${JSON.stringify(SESSION)}, ${JSON.stringify(what)}, ${JSON.stringify(outcome)})`);

  /** The boxes are where their cards are, to the pixel. */
  const inPlace = (p, ids) =>
    p.guest(`return ${JSON.stringify(ids)}.filter((id) => {
      const box = doc.querySelector('.dc-data-watch-box[data-watch-part="' + id + '"]');
      const el = doc.querySelector('.dc-data-view .dc-data-scroll [data-part="' + id + '"]');
      if (!box || !el) return false;
      const a = box.getBoundingClientRect(); const b = el.getBoundingClientRect();
      return !['left', 'top', 'width', 'height'].every((k) => Math.abs(a[k] - b[k]) < 0.5);
    })`);

  /** Records, on every frame, whether each new part is absent, held or shown. */
  const watchFrames = (p, ids = NEW) =>
    p.guest(`
      const ids = ${JSON.stringify(ids)};
      const log = Object.fromEntries(ids.map((id) => [id, []]));
      win.__watchLog = log; win.__watchOn = true;
      const tick = () => {
        if (!win.__watchOn) return;
        for (const id of ids) {
          const el = doc.querySelector('.dc-data-view .dc-data-scroll [data-part="' + id + '"]');
          const state = !el ? 'none' : win.getComputedStyle(el).visibility === 'hidden' ? 'held' : 'shown';
          if (log[id].at(-1) !== state) log[id].push(state);
        }
        win.requestAnimationFrame(tick);
      };
      win.requestAnimationFrame(tick);
      return true;`);
  const framesSeen = (p) => p.guest('win.__watchOn = false; return win.__watchLog');

  // ------------------------------------------------------------ play
  if (part('play')) {
    const tag = 'page-1400-dark-watch-data';
    const p = await open('page', 1400, 900, 'dark', tag);
    const before = await p.host(`${DATA}.counts().query`);
    await watchFrames(p);
    await add(p);
    await started(p);
    await barButton(p, 'Pause');
    const waiting = await held(p);
    check(waiting.length >= 4, `${tag}: the new parts wait (${waiting.join(', ')})`);
    check((await p.guest('return doc.querySelectorAll(".dc-data-watch-box").length')) === waiting.length, `${tag}: each has its box`);
    check((await inPlace(p, waiting)).length === 0, `${tag}: each box is where its part lands`);
    check((await p.guest('return [...doc.querySelectorAll(".dc-data-watch-box")].every((b) => b.textContent === "" && b.getAttribute("aria-hidden") === "true")')), `${tag}: a box has no title`);
    await sleep(900);
    const reach = await p.guest(`return ${JSON.stringify(waiting)}.filter((id) => {
      const el = doc.querySelector('.dc-data-view .dc-data-scroll [data-part="' + id + '"]');
      const b = el.getBoundingClientRect();
      const hit = doc.elementFromPoint(b.left + b.width / 2, b.top + Math.min(b.height / 2, 60));
      const button = el.querySelector('button, [tabindex]');
      button?.focus();
      return (hit && el.contains(hit)) || (button && doc.activeElement === button) || !el.inert;
    })`);
    check(reach.length === 0, `${tag}: a part that waits can't be hit or focused (${reach.join(', ')})`);
    check((await p.host(`${DATA}.counts().query`)) === before + 1, `${tag}: one query for the save`);
    const text = await barText(p);
    check(/^Paused/.test(text), `${tag}: the bar says it is paused ("${text}")`);
    const covered = await p.guest('const bar = doc.querySelector(".dc-watch .dc-build").getBoundingClientRect(); const tops = [...doc.querySelectorAll(".dc-data-scroll .dc-data-part, .dc-data-watch-box")].map((n) => n.getBoundingClientRect().top); return { bar: bar.bottom, first: Math.min(...tops) }');
    check(covered.first >= covered.bar, `${tag}: the bar covers no part (${JSON.stringify(covered)})`);
    await p.shot(`${tag}-01-paused`);
    await barButton(p, 'Play');
    await sleep(500);
    await p.shot(`${tag}-02-playing`);
    await allShown(p);
    await sleep(900);
    const log = await framesSeen(p);
    for (const [id, list] of Object.entries(log)) check(['none,held,shown', 'held,shown'].includes(list.join()), `${tag}: ${id} came once, not early and without a blink (${list.join()})`);
    await p.shot(`${tag}-03-done`);
    await p.close();
  }

  // ------------------------------------------------------------ wait
  if (part('wait')) {
    const tag = 'page-1400-light-watch-data-wait';
    const p = await open('page', 1400, 900, 'light', tag);
    await p.host(`${DATA}.holdQueries(2000); true`);
    await add(p, ['revenue']);
    await started(p);
    await sleep(1100);
    check((await held(p, ['revenue'])).length === 1, `${tag}: it waits for its numbers`);
    await allShown(p);
    await sleep(300);
    check(await p.guest(`return !!doc.querySelector('${card('revenue')} .dc-data-scene')`), `${tag}: and shows them when it comes`);
    await p.close();
  }

  // ------------------------------------------------------------ pin
  if (part('pin')) {
    const tag = 'page-1400-light-watch-data-pin';
    const p = await open('page', 1400, 900, 'light', tag, { link: true });
    const id = 'revenue-by-region';
    await activity(p, 'running');
    await p.waitFor('return doc.querySelector(".dc-watch .dc-build")?.dataset.phase === "working"', 'the working line', 8000);
    await add(p);
    await started(p);
    await allShown(p);
    await activity(p, 'idle', 'completed');
    await p.waitFor('return /^Finished/.test(doc.querySelector(".dc-watch .dc-build-text")?.textContent ?? "")', 'Finished', 20000);
    await p.guest(`doc.querySelector('${card(id)} .dc-data-part-menu button').click(); return true`);
    await sleep(300);
    await p.guest('[...doc.querySelectorAll(".dc-popup button, .dc-popup [role=menuitem]")].find((x) => x.textContent.trim() === "Comment").click(); return true');
    await p.waitFor('return !!doc.querySelector(".dc-data-pin-card textarea")', 'the comment box');
    await p.guest('const t = doc.querySelector(".dc-data-pin-card textarea"); t.focus(); t.value = "Too tall"; t.dispatchEvent(new Event("input", { bubbles: true })); return true');
    await p.guest('[...doc.querySelectorAll(".dc-data-pin-card button")].find((x) => /^(Comment|Add|Save)/.test(x.textContent.trim())).click(); return true');
    await p.waitFor('return !!doc.querySelector(".dc-data-pin") && !doc.querySelector(".dc-data-pin-card")', 'the pin', 8000);
    await p.guest('doc.activeElement?.blur(); doc.querySelector(".dc-watch [data-watch-control=again]").click(); return true');
    await started(p);
    const again = await held(p);
    check(again.length >= 3 && !again.includes(id), `${tag}: Watch again leaves the commented part (${again.join(', ')})`);
    await p.close();
  }

  // ------------------------------------------------------------ fail
  if (part('fail')) {
    const tag = 'page-1400-light-watch-data-fail';
    const p = await open('page', 1400, 900, 'light', tag);
    await p.host(`${DATA}.failQueries(1); true`);
    await add(p);
    await started(p);
    const from = Date.now();
    await allShown(p);
    // Waiting for numbers that never come costs 3 s a part.
    check(Date.now() - from < 10000, `${tag}: a failed query is not waited for (${Date.now() - from} ms)`);
    const states = await p.guest(`return ${JSON.stringify(NEW)}.map((id) => doc.querySelector('.dc-data-view [data-part="' + id + '"]')?.dataset.state)`);
    check(states.every((state) => state === 'error'), `${tag}: each new part says it failed (${states.join(', ')})`);
    await p.shot(`${tag}-01`);
    await p.close();
  }

  // ------------------------------------------------------------ first
  if (part('first')) {
    const tag = 'page-1400-dark-watch-data-first-story';
    const p = await open('page', 1400, 900, 'dark', tag, { drop: [], storage: { [`data-view:page:${SLUG}`]: { view: 'story' } } });
    const ids = await p.guest('return [...doc.querySelectorAll(".dc-data-view .dc-data-scroll [data-part]")].map((e) => e.dataset.part)');
    for (const id of ids) await p.host(`${DATA}.dropPart(${JSON.stringify(SLUG)}, ${JSON.stringify(id)}); true`);
    await p.waitFor('return !doc.querySelector(".dc-data-view .dc-data-scroll [data-part]")', 'an empty page', 8000);
    await add(p, ids.length > 0 ? ids : NEW);
    await p.waitFor('return doc.querySelector(".dc-data-view").dataset.view === "story"', 'the story', 8000);
    await sleep(600);
    check((await p.guest('return doc.querySelector(".dc-data-watch-box") === null && !doc.querySelector(".dc-data-view [data-watch=held]")')), `${tag}: nothing is held behind the story`);
    const text = await barText(p);
    check(!/add/i.test(text), `${tag}: the bar does not say it is adding parts ("${text}")`);
    await p.shot(`${tag}-01`);
    await p.close();
  }

  // ------------------------------------------------------------ still
  if (part('still')) {
    const tag = 'page-1400-dark-watch-data-still';
    const p = await open('page', 1400, 700, 'dark', tag, { link: true });
    await p.guest('doc.querySelector(".dc-data-scroll").scrollTop = 420; return true');
    await sleep(300);
    const where = () => p.guest(`return Math.round(doc.querySelector('${card('signups-weekly')}').getBoundingClientRect().top)`);
    const at = await where();
    await activity(p, 'running');
    await p.waitFor('return doc.querySelector(".dc-watch .dc-build")?.dataset.phase === "working"', 'the working line', 8000);
    await sleep(500);
    check((await where()) === at, `${tag}: the bar coming in does not move a scrolled page (${at}, then ${await where()})`);
    // From here only the scroll position counts: the agent's parts may make a row above taller, as they would unwatched.
    const top = () => p.guest('return Math.round(doc.querySelector(".dc-data-scroll").scrollTop)');
    const scrolled = await top();
    await add(p);
    await started(p);
    await sleep(1500);
    check((await top()) === scrolled, `${tag}: neither a save nor the pointer scrolls (${scrolled}, then ${await top()})`);
    await p.shot(`${tag}-01`);
    await allShown(p);
    check((await top()) === scrolled, `${tag}: nor does the rest of the playback`);
    await p.close();
  }

  // ------------------------------------------------------------ turn
  if (part('turn')) {
    const tag = 'page-1400-dark-watch-data-turn';
    const p = await open('page', 1400, 900, 'dark', tag, { link: true });
    await activity(p, 'running');
    await p.waitFor('return doc.querySelector(".dc-watch .dc-build")?.dataset.phase === "working"', 'the working line', 8000);
    await add(p);
    await started(p);
    await allShown(p);
    await activity(p, 'idle', 'completed');
    await p.waitFor('return /^Finished/.test(doc.querySelector(".dc-watch .dc-build-text")?.textContent ?? "")', 'Finished', 20000);
    check((await barText(p)) === 'Finished. 5 items added', `${tag}: it says what was added ("${await barText(p)}")`);
    await p.shot(`${tag}-01-finished`);
    // The keyboard is in the revenue card: Watch again leaves it there.
    await p.guest(`doc.querySelector('${card('revenue')} .dc-data-mark, ${card('revenue')} button').focus(); return true`);
    await p.guest('doc.querySelector(".dc-watch [data-watch-control=again]").click(); return true');
    await started(p);
    const again = await held(p);
    check(again.length >= 3 && !again.includes('revenue'), `${tag}: it plays the turn once more, but not what the user is in (${again.join(', ')})`);
    await allShown(p);
    await sleep(3000);
    await p.host(`${DATA}.dropPart(${JSON.stringify(SLUG)}, "refund-rate"); true`);
    await sleep(400);
    await add(p, ['refund-rate']);
    await p.waitFor(`return !!doc.querySelector('${card('refund-rate')}')`, 'the late save');
    await sleep(400);
    check((await held(p, ['refund-rate'])).length === 0, `${tag}: a save while the chat is idle just appears`);
    await p.close();
  }

  // ------------------------------------------------------------ leave
  if (part('leave')) {
    const tag = 'page-1400-dark-watch-data-leave';
    const p = await open('page', 1400, 900, 'dark', tag, { slug: 'launch-story', seed: 'seedStory', drop: NEW });
    const save = async () => {
      for (const id of NEW) await p.host(`${DATA}.dropPart("launch-story", ${JSON.stringify(id)}); true`);
      await p.waitFor(`return !doc.querySelector('${card('revenue')}')`, 'the parts to go');
      await add(p, NEW, 'launch-story');
      await started(p);
    };
    await add(p, NEW, 'launch-story');
    await started(p);
    check(await barButton(p, 'Skip to end'), `${tag}: Skip to end is there`);
    check((await held(p)).length === 0, `${tag}: Skip to end shows everything`);
    await save();
    const tab = (name) => p.guest(`const b = [...doc.querySelectorAll('.dc-data-views button, .dc-data-views [role=tab]')].find((x) => x.textContent.trim() === ${JSON.stringify(name)}); b.click(); return true`);
    await tab('Story');
    await sleep(300);
    check((await held(p)).length === 0 && (await p.guest('return doc.querySelector(".dc-data-watch-box") === null')), `${tag}: the Story view holds nothing`);
    await p.shot(`${tag}-01-story`);
    for (const id of NEW) await p.host(`${DATA}.dropPart("launch-story", ${JSON.stringify(id)}); true`);
    await sleep(500);
    await add(p, NEW, 'launch-story');
    await sleep(900);
    check((await p.guest('return doc.querySelector(".dc-data-watch-box") === null')), `${tag}: nor does a save made while it is on show`);
    await tab('Dashboard');
    await sleep(300);
    check((await held(p)).length === 0, `${tag}: going back shows everything`);
    await save();
    await p.guest('const b = [...doc.querySelectorAll(".dc-data-bar button")].find((x) => x.textContent.trim() === "Present"); b.click(); return true');
    await sleep(300);
    check((await held(p)).length === 0 && (await p.guest('return !!doc.querySelector(".dc-dpresent")')), `${tag}: Present shows everything`);
    await p.close();
  }

  // ------------------------------------------------------------ sizes
  if (part('sizes')) {
    for (const [surface, width, height, theme, name, extra] of [
      ['page', 900, 800, 'light', 'page-900', {}],
      ['panel', 320, 780, 'light', 'rail-320', {}],
      ['panel', 480, 780, 'dark', 'rail-480', {}],
      ['panel', PHONE.width, PHONE.height, 'dark', 'phone-390', { device: PHONE.device }],
    ]) {
      const tag = `${name}-${theme}-watch-data`;
      const p = await open(surface, width, height, theme, tag, extra);
      await add(p);
      await started(p);
      await barButton(p, 'Pause');
      await sleep(600);
      const waiting = await held(p);
      check(waiting.length >= 4 && (await inPlace(p, waiting)).length === 0, `${tag}: each box is where its part lands (${waiting.length})`);
      const columns = await p.guest('return new Set([...doc.querySelectorAll(".dc-data-scroll .dc-data-part, .dc-data-watch-box")].map((n) => Math.round(n.getBoundingClientRect().left))).size');
      console.log(`  ${tag}: ${columns} left edges`);
      check(await p.guest('return doc.documentElement.scrollWidth <= win.innerWidth'), `${tag}: nothing is wider than the frame`);
      const covered = await p.guest('const bar = doc.querySelector(".dc-watch .dc-build").getBoundingClientRect(); const tops = [...doc.querySelectorAll(".dc-data-scroll .dc-data-part, .dc-data-watch-box")].map((n) => n.getBoundingClientRect().top); return { bar: Math.round(bar.bottom), first: Math.round(Math.min(...tops)) }');
      check(covered.first >= covered.bar, `${tag}: the bar covers no part (${JSON.stringify(covered)})`);
      await p.shot(`${tag}-01-paused`);
      await barButton(p, 'Play');
      await allShown(p);
      await sleep(600);
      await p.shot(`${tag}-02-done`);
      await p.close();
    }
    const tag = 'page-1400-dark-watch-data-reduced';
    const p = await open('page', 1400, 900, 'dark', tag);
    await p.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'reduce' }] });
    await add(p);
    await started(p);
    check((await held(p)).length > 0, `${tag}: still step by step with reduced motion`);
    await p.waitFor(`return doc.querySelector('${card('revenue')}')?.dataset.watch !== 'held'`, 'the first part', 8000);
    check((await p.guest(`return doc.querySelector('${card('revenue')}').getAnimations().length`)) === 0, `${tag}: and nothing fades or wipes`);
    await allShown(p);
    await p.close();
    const off = await open('page', 1400, 900, 'dark', 'page-1400-dark-watch-data-off', { storage: { watch: { on: false, speed: 1 } } });
    await add(off);
    await off.waitFor(`return !!doc.querySelector('${card('revenue')}')`, 'the parts');
    check((await off.guest('return doc.querySelector(".dc-data-watch-box") === null')), 'page-1400-dark-watch-data-off: with watching off it is all there at once');
    await off.close();
  }
};
