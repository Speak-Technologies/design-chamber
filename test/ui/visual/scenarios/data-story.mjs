// Visual scenario for WP-D6 (a data page's Story view, Present on it, and Read aloud): the real panel and page apps with
// the data type on (`?ship=data`) and the sample page `launch-story` (fake-data.ts `seedStory()`), a four-step story whose
// second step has numbers worked out by the service. Walks:
//   story     the Dashboard | Story switch, the steps stacked on a page of their own at page 1400, rail 320 and 480 and
//             phone 390, dark and light; the counter, Previous and Next at 44 px; scrolling to a step moves the counter
//   keys      Arrow Down, End, Home and Page Down step through; the choice is kept when the page is opened again
//   empty     Story on a page with no story says so and offers Ask the agent
//   read      Read aloud with a fake voice: nothing speaks until the press, the part being said is lit, Pause, Stop and
//             Esc stop it, a story reads its steps in turn; the fake voice is absent: no button, the sentence in ⋯
//   present   Present from the bar (page) and the ⋯ menu (rail): the story's steps, Esc and arrows, a page with no story
//             presents its rows; transitions match the design's Present (120 ms, none under reduced motion)
//   motion    reduced motion: no snapping, easing or smooth scrolling
// DATA_STORY=<part> runs one part (development only).

const DATA = 'window.frames[0].__dcFake.data';

export const run = async ({ PHONE, openPage, check, checkSoon, sleep }) => {
  const only = process.env.DATA_STORY ?? '';
  const part = (name) => only === '' || only === name;

  /** A voice the scenario drives: it records what was asked to be said and ends a piece when told to. */
  const FAKE_VOICE = `
    const w = doc.defaultView;
    w.__spoke = [];
    w.__utt = null;
    w.__paused = false;
    const synth = {
      speaking: false,
      getVoices: () => [{ name: 'Fake voice' }],
      addEventListener: () => undefined,
      removeEventListener: () => undefined,
      speak: (u) => { w.__spoke.push(u.text); w.__utt = u; },
      cancel: () => { w.__spoke.push('<cancel>'); w.__utt = null; },
      pause: () => { w.__paused = true; },
      resume: () => { w.__paused = false; },
    };
    Object.defineProperty(w, 'speechSynthesis', { value: synth, configurable: true });
    w.SpeechSynthesisUtterance = function (text) { this.text = text; this.onend = null; this.onerror = null; };
    return true;`;

  const open = async ({ surface, width, height = 900, theme, label, device = null, voice = false, storage = {} }) => {
    const p = await openPage({ width, height, surface, theme, label, query: '&ship=data', storage: { 'library-view:page': 'tiles', ...storage }, ...(device ? { device } : {}) });
    await p.host(`${DATA}.seedStory(); true`);
    await p.waitFor('return !!doc.querySelector("[data-slug=\\"launch-story\\"]")', 'the data pages in the library');
    if (voice) await p.guest(FAKE_VOICE);
    return p;
  };
  const openData = async (p, slug) => {
    await p.click(`[data-slug="${slug}"] button`);
    await p.waitFor('return !!doc.querySelector(".dc-data-view")', `the data view for ${slug}`);
    await p.waitFor('const v = doc.querySelector(".dc-data-view"); return !!v && v.dataset.phase === "ready" && ![...doc.querySelectorAll(".dc-data-part")].some((n) => n.dataset.state === "loading")', 'the parts to load', 20000);
    await sleep(250);
  };
  const tab = (p, label) => p.guest(`const b = [...doc.querySelectorAll('.dc-data-views button')].find((x) => x.textContent.trim() === ${JSON.stringify(label)}); b?.click(); return !!b`);
  const toStory = async (p) => {
    check(await tab(p, 'Story'), 'the Story tab is there');
    await p.waitFor('const s = doc.querySelector(".dc-story"); return !!s && !s.hidden && doc.querySelectorAll(".dc-story-step").length === 4', 'the four steps', 15000);
    await p.waitFor('return !doc.querySelector(".dc-story-step[data-current] .dc-data-part[aria-busy=true]")', 'the first step to draw', 15000);
    await sleep(500);
  };
  const counter = (p) => p.guest('return doc.querySelector(".dc-story-counter")?.textContent ?? null');
  const wordsOf = (p, i) => p.guest(`return doc.querySelectorAll('.dc-story-step')[${i}]?.querySelector('.dc-story-words')?.textContent ?? null`);
  const menuIds = (p) => p.guest('return [...doc.querySelectorAll("[role=menuitem], .oc-sdk-menu-item")].map((n) => n.textContent.trim())');
  const noSideways = async (p, tag) => {
    check(await p.guest('return doc.documentElement.scrollWidth <= doc.documentElement.clientWidth + 1'), `${tag}: the page does not scroll sideways`);
    check(await p.guest('const s = doc.querySelector(".dc-story-scroll"); return !s || s.scrollWidth <= s.clientWidth + 1'), `${tag}: the story does not scroll sideways`);
  };
  const spokeRaw = (p) => p.guest('return doc.defaultView.__spoke');
  /** What was said (a cancel, which the reader sends before it starts, is not speech). */
  const spoke = async (p) => (await spokeRaw(p)).filter((line) => line !== '<cancel>');
  const endPiece = (p) => p.guest('const u = doc.defaultView.__utt; if (u && u.onend) u.onend(); return !!u');
  const openMenu = async (p) => {
    await p.click('.dc-data-bar button[aria-label="More actions"]');
    await sleep(200);
  };

  const surfaces = [
    { name: 'page-1400', surface: 'page', width: 1400 },
    { name: 'rail-320', surface: 'panel', width: 320 },
    { name: 'rail-480', surface: 'panel', width: 480 },
    { name: 'phone-390', surface: 'panel', width: PHONE.width, height: PHONE.height, device: PHONE.device },
  ];

  // ------------------------------------------------------------ the Story view
  if (part('story')) {
    for (const theme of ['dark', 'light']) {
      for (const s of surfaces) {
        const tag = `${s.name}-${theme}-story`;
        console.log(tag);
        const p = await open({ surface: s.surface, width: s.width, height: s.height ?? 900, theme, label: tag, device: s.device ?? null, voice: true });
        await openData(p, 'launch-story');
        check(await p.guest('return !!doc.querySelector(".dc-data-views")'), `${tag}: the Dashboard | Story switch is in the bar`);
        await toStory(p);
        check((await counter(p)) === '1 of 4', `${tag}: the counter starts at 1 of 4 (${await counter(p)})`);
        check(await p.guest('return doc.querySelector(".dc-story-title")?.textContent === "Where we are"'), `${tag}: the first step has its title`);
        check(await p.guest('return doc.querySelectorAll(".dc-story-step[data-current]").length === 1'), `${tag}: one step is on show`);
        const targets = await p.guest('return [...doc.querySelectorAll(".dc-story-nav button")].map((b) => { const r = b.getBoundingClientRect(); return [Math.round(r.width), Math.round(r.height)]; })');
        check(targets.every(([w, h]) => w >= 44 && h >= 44), `${tag}: Previous and Next are 44 px or more (${JSON.stringify(targets)})`);
        check(await p.guest('return doc.querySelector(".dc-story-nav button").disabled === true'), `${tag}: Previous is off on the first step`);
        check(await p.guest('return !doc.querySelector(".dc-story-step[data-step=\\"0\\"] .dc-data-filter") && doc.querySelectorAll(".dc-story-step[data-step=\\"2\\"] .dc-data-filter").length === 1'), `${tag}: only the step with its own filter has a chip`);
        // The second step's numbers are worked out by the service: no {{ }} left on screen.
        await checkSoon(async () => !String(await wordsOf(p, 1)).includes('{{') && String(await wordsOf(p, 1)).includes('1,284,312'), `${tag}: the numbers in step 2's words are filled in (${await wordsOf(p, 1)})`, 6000);
        await noSideways(p, tag);
        await p.shot(`${tag}-1`);

        // Next moves the counter and the step on show.
        await p.click('.dc-story-nav button[aria-label="Next step"]');
        await sleep(900);
        check((await counter(p)) === '2 of 4', `${tag}: Next goes to 2 of 4 (${await counter(p)})`);
        check(await p.guest('return doc.querySelector(".dc-story-step[data-current]")?.dataset.step === "1"'), `${tag}: step 2 is the one on show`);
        await p.shot(`${tag}-2`);
        await p.close();
      }
    }
  }

  // ------------------------------------------------------------ keys, and the choice is kept
  if (part('keys')) {
    const tag = 'rail-480-dark-story-keys';
    console.log(tag);
    const p = await open({ surface: 'panel', width: 480, theme: 'dark', label: tag });
    await openData(p, 'launch-story');
    await toStory(p);
    await p.key('ArrowDown', { focus: '.dc-story-scroll' });
    await sleep(700);
    check((await counter(p)) === '2 of 4', `${tag}: Arrow Down goes to step 2 (${await counter(p)})`);
    await p.key('End', { focus: '.dc-story-scroll' });
    await sleep(900);
    check((await counter(p)) === '4 of 4', `${tag}: End goes to the last step (${await counter(p)})`);
    check(await p.guest('return doc.querySelector(".dc-story-nav button[aria-label=\\"Next step\\"]").disabled === true'), `${tag}: Next is off on the last step`);
    await p.key('Home', { focus: '.dc-story-scroll' });
    await sleep(900);
    check((await counter(p)) === '1 of 4', `${tag}: Home goes to the first (${await counter(p)})`);
    await p.key('PageDown', { code: 'PageDown', focus: '.dc-story-scroll' });
    await sleep(700);
    check((await counter(p)) === '2 of 4', `${tag}: Page Down goes on (${await counter(p)})`);
    check(await p.guest('return doc.querySelector(".dc-story-scroll").tabIndex === 0'), `${tag}: the story takes focus`);
    // Back to the list and in again: the Story is still the view.
    await p.guest('doc.querySelector(".dc-data-bar button").click(); return true');
    await p.waitFor('return !doc.querySelector(".dc-data-view")', 'the library');
    await openData(p, 'launch-story');
    check(await p.guest('return !!doc.querySelector(".dc-story:not([hidden])")'), `${tag}: the page opens on the Story again`);
    await p.close();
  }

  // ------------------------------------------------------------ a page with no story
  if (part('empty')) {
    const tag = 'rail-320-light-story-empty';
    console.log(tag);
    const p = await open({ surface: 'panel', width: 320, theme: 'light', label: tag });
    await openData(p, 'store-performance');
    check(await tab(p, 'Story'), `${tag}: the Story tab can be pressed`);
    await p.waitFor('return !!doc.querySelector(".dc-story-empty:not([hidden])")', 'the empty story', 8000);
    check((await p.guest('return doc.querySelector(".dc-story-empty").textContent')).includes('No story yet'), `${tag}: it says there is no story`);
    check(await p.guest('return [...doc.querySelectorAll(".dc-story-empty button")].some((b) => b.textContent.includes("Ask the agent"))'), `${tag}: Ask the agent is offered`);
    await p.shot(tag);
    await p.close();
  }

  // ------------------------------------------------------------ Read aloud
  if (part('read')) {
    const tag = 'page-1400-dark-read';
    console.log(tag);
    const p = await open({ surface: 'page', width: 1400, theme: 'dark', label: tag, voice: true });
    await openData(p, 'launch-story');
    await p.waitFor('const b = doc.querySelector(".dc-data-read-btn"); return !!b && !b.hidden', 'the Read aloud button', 4000);
    await sleep(400);
    check((await spoke(p)).length === 0, `${tag}: nothing has been said before a press`);
    await p.click('.dc-data-read-btn');
    await checkSoon(async () => (await spoke(p)).length === 1, `${tag}: the press starts the voice`, 4000);
    check((await spoke(p))[0].startsWith('Launch review'), `${tag}: it starts with the page's title (${(await spoke(p))[0]})`);
    check(await p.guest('return !!doc.querySelector(".dc-reader:not([hidden])")'), `${tag}: the reader bar shows`);
    await endPiece(p);
    await checkSoon(async () => (await spoke(p)).length === 2, `${tag}: the next piece follows`, 3000);
    check(await p.guest('return !!doc.querySelector(".dc-data-part[data-reading=true], .dc-data-part[data-reading]")'), `${tag}: the part being read is lit`);
    check((await p.guest('return doc.querySelector(".dc-reader-status").textContent')).startsWith('Reading:'), `${tag}: the bar says what is being read`);
    await p.shot(`${tag}-reading`);
    await p.click('.dc-reader button[aria-label="Pause reading"]');
    check(await p.guest('return doc.defaultView.__paused === true'), `${tag}: Pause pauses the voice`);
    await p.click('.dc-reader button[aria-label="Resume reading"]');
    check(await p.guest('return doc.defaultView.__paused === false'), `${tag}: Resume carries on`);
    await p.click('.dc-reader button[aria-label="Stop reading"]');
    await sleep(150);
    check(await p.guest('return doc.querySelector(".dc-reader").hidden === true && !doc.querySelector("[data-reading]")'), `${tag}: Stop closes the bar and lights nothing`);
    check((await spokeRaw(p)).at(-1) === '<cancel>', `${tag}: Stop cancels the voice`);
    // Esc stops too.
    await p.click('.dc-data-read-btn');
    await checkSoon(async () => !!(await p.guest('return !!doc.defaultView.__utt')), `${tag}: reading again`, 4000);
    await p.key('Escape', { focus: '.dc-data-scroll' });
    await sleep(150);
    check(await p.guest('return doc.querySelector(".dc-reader").hidden === true'), `${tag}: Esc stops the reading`);

    // The story: the current step, then the next.
    await toStory(p);
    const before = (await spoke(p)).length;
    await p.click('.dc-data-read-btn');
    await checkSoon(async () => (await spoke(p)).length > before, `${tag}: the story reads`, 4000);
    check((await spoke(p)).at(-1).startsWith('Where we are'), `${tag}: it starts at the step on show (${(await spoke(p)).at(-1)})`);
    for (let i = 0; i < 3; i += 1) {
      await endPiece(p);
      await sleep(250);
    }
    await p.shot(`${tag}-story`);
    await p.close();

    // The voice is missing: no button, and ⋯ says why.
    const tag2 = 'rail-320-dark-read-absent';
    console.log(tag2);
    const q = await open({ surface: 'panel', width: 320, theme: 'dark', label: tag2 });
    // A shell with no speech at all (the headless browser may have a voice of its own).
    await q.guest('const w = doc.defaultView; delete w.speechSynthesis; delete w.SpeechSynthesisUtterance; return !("speechSynthesis" in w)');
    await openData(q, 'launch-story');
    await sleep(1300);
    await openMenu(q);
    const items = await menuIds(q);
    check((await q.guest('return doc.querySelector(".dc-data-read-btn") === null || doc.querySelector(".dc-data-read-btn").hidden')), `${tag2}: no Read aloud button where speech is missing`);
    check(items.some((t) => t.includes('Read aloud')), `${tag2}: ⋯ lists Read aloud (${JSON.stringify(items)})`);
    check(await q.guest('return [...doc.querySelectorAll("button, [role=menuitem]")].some((n) => n.textContent.trim().startsWith("Read aloud") && (n.disabled || n.getAttribute("aria-disabled") === "true"))'), `${tag2}: it is off, with its sentence`);
    check((await q.guest('return doc.body.textContent.includes("Read aloud isn’t available on this device.")')), `${tag2}: the sentence is shown`);
    await q.shot(tag2);
    await q.close();
  }

  // ------------------------------------------------------------ Present
  if (part('present')) {
    for (const s of [surfaces[0], surfaces[1], surfaces[3]]) {
      const tag = `${s.name}-dark-present`;
      console.log(tag);
      const p = await open({ surface: s.surface, width: s.width, height: s.height ?? 900, theme: 'dark', label: tag, device: s.device ?? null });
      await openData(p, 'launch-story');
      await toStory(p);
      if (s.surface === 'page') await p.click('.dc-data-bar button:not([hidden])', { text: 'Present' });
      else {
        await openMenu(p);
        await p.click('[role=menuitem], .oc-sdk-menu-item', { text: 'Present' });
      }
      await p.waitFor('return !!doc.querySelector(".dc-dpresent .dc-story-step")', 'Present to open', 8000);
      await sleep(600);
      check(await p.guest('return doc.querySelector(".dc-dpresent .dc-present-counter")?.textContent === "1 / 4"'), `${tag}: the counter says 1 / 4`);
      check(await p.guest('return getComputedStyle(doc.querySelector(".dc-dpresent")).animationName === "dc-present-in"'), `${tag}: Present fades in like the design's`);
      // A slide shorter than the stage sits in the middle of it.
      const gap = await p.guest('const f = doc.querySelector(".dc-dpresent-frame:has(.dc-story-step)"); const s = f.querySelector(".dc-dpresent-slide").getBoundingClientRect(); const r = f.getBoundingClientRect(); const c = getComputedStyle(f); const room = r.height - parseFloat(c.paddingTop) - parseFloat(c.paddingBottom); return { above: s.top - r.top - parseFloat(c.paddingTop), below: r.bottom - parseFloat(c.paddingBottom) - s.bottom, room, height: s.height }');
      check(gap.height >= gap.room || Math.abs(gap.above - gap.below) <= 2, `${tag}: the slide is in the middle of the stage (${JSON.stringify(gap)})`);
      await p.shot(`${tag}-1`);
      await p.key('ArrowRight', { focus: '.dc-dpresent' });
      await sleep(500);
      check(await p.guest('return doc.querySelector(".dc-dpresent .dc-present-counter")?.textContent === "2 / 4"'), `${tag}: the arrow goes to 2 / 4`);
      await p.shot(`${tag}-2`);
      await p.key('Escape', { focus: '.dc-dpresent' });
      await p.waitFor('return !doc.querySelector(".dc-dpresent")', 'Present to close', 4000);
      check(await p.guest('return !!doc.querySelector(".dc-story:not([hidden])")'), `${tag}: Esc is back on the Story`);
      await p.close();
    }

    // No story: the page's rows are the slides.
    const tag = 'page-1400-light-present-rows';
    console.log(tag);
    const p = await open({ surface: 'page', width: 1400, theme: 'light', label: tag });
    await openData(p, 'store-performance');
    await p.click('.dc-data-bar button:not([hidden])', { text: 'Present' });
    await p.waitFor('return !!doc.querySelector(".dc-dpresent .dc-story-step")', 'Present to open', 8000);
    await sleep(600);
    check(await p.guest('return doc.querySelector(".dc-dpresent .dc-present-counter")?.textContent === "1 / 5"'), `${tag}: five rows, five slides`);
    await p.shot(tag);
    await p.close();
  }

  // ------------------------------------------------------------ reduced motion
  if (part('motion')) {
    const tag = 'rail-480-dark-story-reduced-motion';
    console.log(tag);
    const p = await open({ surface: 'panel', width: 480, theme: 'dark', label: tag });
    await p.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'reduce' }] });
    await openData(p, 'launch-story');
    await toStory(p);
    check(await p.guest('return getComputedStyle(doc.querySelector(".dc-story-scroll")).scrollSnapType === "none"'), `${tag}: no snapping`);
    check(await p.guest('return [...doc.querySelectorAll(".dc-story-step")].every((s) => getComputedStyle(s).opacity === "1" && getComputedStyle(s).transitionDuration === "0s")'), `${tag}: the steps are stacked at full strength with no easing`);
    await p.close();
  }
};
