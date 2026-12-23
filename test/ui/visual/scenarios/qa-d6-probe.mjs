// QA probe for WP-D6 (not a feature scenario): keyboard focus around the reader bar, Esc after a keyboard Pause,
// leaving the page while reading, Present while reading, touch targets on the phone (portrait and landscape 844 x 390).
// Each line is a check; a failure is a QA finding, not a broken harness.

const DATA = 'window.frames[0].__dcFake.data';

export const run = async ({ PHONE, openPage, check, checkSoon, sleep }) => {
  const FAKE_VOICE = `
    const w = doc.defaultView;
    w.__spoke = [];
    w.__utt = null;
    const synth = {
      getVoices: () => [{ name: 'Fake voice' }],
      addEventListener: () => undefined,
      removeEventListener: () => undefined,
      speak: (u) => { w.__spoke.push(u.text); w.__utt = u; },
      cancel: () => { w.__spoke.push('<cancel>'); w.__utt = null; },
      pause: () => undefined,
      resume: () => undefined,
    };
    Object.defineProperty(w, 'speechSynthesis', { value: synth, configurable: true });
    w.SpeechSynthesisUtterance = function (text) { this.text = text; this.onend = null; this.onerror = null; };
    return true;`;
  const open = async (o) => {
    const p = await openPage({ ...o, query: '&ship=data', storage: { 'library-view:page': 'tiles' } });
    await p.host(`${DATA}.seedStory(); true`);
    await p.waitFor('return !!doc.querySelector("[data-slug=\\"launch-story\\"]")', 'the data pages');
    await p.guest(FAKE_VOICE);
    await p.click('[data-slug="launch-story"] button');
    await p.waitFor('const v = doc.querySelector(".dc-data-view"); return !!v && v.dataset.phase === "ready"', 'the data view', 20000);
    await sleep(1500);
    return p;
  };
  const active = (p) => p.guest('const a = doc.activeElement; return a ? (a.getAttribute("aria-label") || a.className || a.tagName) : null');

  // ---- keyboard focus around the reader bar (page)
  {
    const tag = 'qa-page-1400-dark-reader-focus';
    console.log(tag);
    const p = await open({ surface: 'page', width: 1400, height: 900, theme: 'dark', label: tag });
    await p.guest('doc.querySelector(".dc-data-read-btn").focus(); doc.querySelector(".dc-data-read-btn").click(); return true');
    await checkSoon(async () => !!(await p.guest('return !!doc.defaultView.__utt')), `${tag}: reading`, 4000);
    // Keyboard Pause: focus the button and press it (Enter on a button is a click).
    await p.guest('const b = doc.querySelector(".dc-reader button[aria-label=\\"Pause reading\\"]"); b.focus(); b.click(); return true');
    await sleep(150);
    const afterPause = await active(p);
    console.log(`  focus after Pause: ${afterPause}`);
    check(afterPause !== 'BODY' && afterPause !== null, `${tag}: focus stays in the reader bar after a keyboard Pause (${afterPause})`);
    // Esc where focus fell.
    await p.guest('const a = doc.activeElement; a.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true })); return true');
    await sleep(150);
    const stateAfterEsc = await p.guest('return doc.querySelector(".dc-reader").dataset.state');
    console.log(`  reader after Esc from the focused element: ${stateAfterEsc}`);
    check(stateAfterEsc === 'idle', `${tag}: Esc stops the reading after a keyboard Pause (${stateAfterEsc})`);
    // Keyboard Stop from a fresh reading (the paused one is stopped first with the bar's own Stop).
    await p.guest('doc.querySelector(".dc-reader button[aria-label=\\"Stop reading\\"]").click(); return true');
    await sleep(150);
    await p.guest('doc.querySelector(".dc-data-read-btn").click(); return true');
    await checkSoon(async () => !!(await p.guest('return doc.querySelector(".dc-reader").dataset.state === "speaking"')), `${tag}: reading again`, 4000);
    await p.guest('const b = doc.querySelector(".dc-reader button[aria-label=\\"Stop reading\\"]"); b.focus(); b.click(); return true');
    await sleep(150);
    const afterStop = await active(p);
    console.log(`  focus after Stop: ${afterStop}`);
    check(afterStop !== 'BODY' && afterStop !== null, `${tag}: focus lands somewhere useful after a keyboard Stop (${afterStop})`);
    // Esc with the ⋯ menu open closes the menu and leaves the reading alone; the next Esc stops it (one press, one thing).
    await p.guest('doc.querySelector(".dc-data-read-btn").click(); return true');
    await checkSoon(async () => !!(await p.guest('return doc.querySelector(".dc-reader").dataset.state === "speaking"')), `${tag}: reading before the menu`, 4000);
    await p.click('.dc-data-bar button[aria-label="More actions"]');
    await sleep(250);
    check(await p.guest('return !!doc.querySelector(".oc-sdk-popup")'), `${tag}: the ⋯ menu is open while reading`);
    await p.key('Escape');
    await sleep(250);
    check(await p.guest('return !doc.querySelector(".oc-sdk-popup") && doc.querySelector(".dc-reader").dataset.state === "speaking"'), `${tag}: Esc closes the menu and the reading goes on`);
    await p.key('Escape');
    await sleep(250);
    check(await p.guest('return doc.querySelector(".dc-reader").dataset.state === "idle"'), `${tag}: the next Esc stops the reading`);
    // Present while reading stops the voice.
    await p.guest('doc.querySelector(".dc-data-read-btn").click(); return true');
    await checkSoon(async () => !!(await p.guest('return doc.querySelector(".dc-reader").dataset.state === "speaking"')), `${tag}: reading before Present`, 4000);
    await p.click('.dc-data-bar button:not([hidden])', { text: 'Present' });
    await p.waitFor('return !!doc.querySelector(".dc-dpresent")', 'Present', 6000);
    check(await p.guest('return doc.defaultView.__spoke.at(-1) === "<cancel>" && doc.querySelector(".dc-reader").hidden'), `${tag}: Present stops the reading`);
    await p.key('Escape', { focus: '.dc-dpresent' });
    await p.waitFor('return !doc.querySelector(".dc-dpresent")', 'Present to close', 4000);
    // Leaving the page while reading.
    await p.guest('doc.querySelector(".dc-data-read-btn").click(); return true');
    await checkSoon(async () => !!(await p.guest('return doc.querySelector(".dc-reader")?.dataset.state === "speaking"')), `${tag}: reading before leaving`, 4000);
    await p.guest('doc.querySelector(".dc-data-bar button").click(); return true');
    await p.waitFor('return !doc.querySelector(".dc-data-view")', 'the library', 6000);
    check(await p.guest('return doc.defaultView.__spoke.at(-1) === "<cancel>"'), `${tag}: leaving the page cancels the voice`);
    await p.close();
  }

  // ---- touch targets on the phone, portrait and landscape
  for (const [w, h] of [[390, 844], [844, 390]]) {
    const tag = `qa-phone-${w}x${h}-dark-story`;
    console.log(tag);
    const p = await open({ surface: 'panel', width: w, height: h, device: PHONE.device, theme: 'dark', label: tag });
    await p.guest(`const b = [...doc.querySelectorAll('.dc-data-views button')].find((x) => x.textContent.trim() === 'Story'); b.click(); return true`);
    await p.waitFor('return doc.querySelectorAll(".dc-story-step").length === 4', 'steps', 10000);
    await sleep(800);
    // The Checks badge is a small pill with a 44 px hit area under a finger (styles.css, coarse pointer), so it is left out here.
    const sizes = await p.guest('return [...doc.querySelectorAll(".dc-data-views button, .dc-story-nav button, .dc-data-bar button:not([hidden]):not(.dc-checks-badge)")].filter((b) => b.offsetParent).map((b) => [b.getAttribute("aria-label") || b.textContent.trim(), Math.round(b.getBoundingClientRect().width), Math.round(b.getBoundingClientRect().height)])');
    console.log(`  targets: ${JSON.stringify(sizes)}`);
    check(sizes.every(([, , hh]) => hh >= 44), `${tag}: every control is 44 px tall`);
    const room = await p.guest('const s = doc.querySelector(".dc-story-scroll"); return Math.round(s.clientHeight)');
    console.log(`  story area height: ${room}`);
    await p.shot(`${tag}`);
    // Read aloud from ⋯ then the bar's buttons.
    await p.click('.dc-data-bar button[aria-label="More actions"]');
    await sleep(200);
    await p.click('[role=menuitem], .oc-sdk-menu-item', { text: 'Read aloud' });
    await checkSoon(async () => !!(await p.guest('return doc.querySelector(".dc-reader")?.dataset.state === "speaking"')), `${tag}: reading from ⋯`, 4000);
    const bar = await p.guest('return [...doc.querySelectorAll(".dc-reader button")].filter((b) => !b.hidden).map((b) => [b.getAttribute("aria-label"), Math.round(b.getBoundingClientRect().width), Math.round(b.getBoundingClientRect().height)])');
    console.log(`  reader bar: ${JSON.stringify(bar)}`);
    check(bar.every(([, ww, hh]) => ww >= 44 && hh >= 44), `${tag}: reader bar buttons are 44 px`);
    await p.shot(`${tag}-reading`);
    await p.close();
  }
};
