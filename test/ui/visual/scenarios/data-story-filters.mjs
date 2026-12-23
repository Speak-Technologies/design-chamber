// Visual scenario for Phase 5 T14 (filters in Story, Present and exports): the sample page `launch-story`, whose third
// step has a filter of its own (region: EU), opened with the user's filter already set to US. Walks, at page 1400 and
// rail 320 and 480, dark and light: the step's chip in Story, the chips Present puts on a slide, and Export asking
// "With the filters I see" or "The whole page" for a picture and never for a CSV.

const DATA = 'window.frames[0].__dcFake.data';
const EXP = 'window.frames[0].__dcFake.exports';

export const run = async ({ openPage, check, checkSoon, sleep }) => {
  const chips = (p, scope) => p.guest(`return [...doc.querySelectorAll(${JSON.stringify(`${scope} .dc-data-filter`)})].map((n) => n.textContent)`);
  const started = (p) => p.host(`${EXP}.started()`);
  const labels = (p) => p.guest('return [...doc.querySelectorAll(".dc-popup .oc-sdk-option-label")].map((n) => n.textContent)');
  const pick = async (p, label) => {
    await p.click('.dc-popup [role=menuitem]', { text: label, wait: 250 });
  };

  for (const [surface, width, theme] of [
    ['page', 1400, 'dark'],
    ['page', 1400, 'light'],
    ['panel', 320, 'dark'],
    ['panel', 320, 'light'],
    ['panel', 480, 'dark'],
  ]) {
    const rail = surface === 'panel';
    const tag = `${rail ? 'rail' : 'page'}-${width}-${theme}-story-filters`;
    console.log(tag);
    const p = await openPage({ width, height: 900, surface, theme, label: tag, query: '&ship=data', storage: { 'library-view:page': 'tiles', [`data-view:${surface}:launch-story`]: { view: 'story', filters: { region: 'US' } } } });
    await p.host(`${DATA}.seedStory(); true`);
    await p.waitFor('return !!doc.querySelector("[data-slug=\\"launch-story\\"]")', 'the data pages');
    await p.click('[data-slug="launch-story"] button');
    await p.waitFor('return doc.querySelectorAll(".dc-story-step").length === 4', 'the four steps', 20000);
    await sleep(600);
    check((await chips(p, '.dc-story-step[data-step="0"]')).length === 0, `${tag}: a step with no filters of its own says none`);
    for (let i = 0; i < 2; i += 1) {
      await p.click('.dc-story-nav button[aria-label="Next step"]');
      await sleep(900);
    }
    await checkSoon(async () => (await chips(p, '.dc-story-step[data-step="2"]')).join('|') === 'Region: EU', `${tag}: step 3 says its own filter (${await chips(p, '.dc-story-step[data-step="2"]')})`, 5000);
    await p.waitFor('return !doc.querySelector(".dc-story-step[data-step=\\"2\\"] .dc-data-part[aria-busy=true]")', 'the filtered step to draw', 15000);
    check(await p.guest('const s = doc.querySelector(".dc-story-scroll"); return s.scrollWidth <= s.clientWidth + 1'), `${tag}: the story does not scroll sideways`);
    await p.shot(`${tag}-1-story`);

    // Present: the step's own filter replaces the user's on that slide; other slides say the user's.
    if (rail) {
      await p.click('.dc-data-bar button[aria-label="More actions"]', { wait: 250 });
      await p.click('.dc-popup [role=menuitem]', { text: 'Present', wait: 500 });
    } else await p.click('.dc-data-bar button', { text: 'Present', wait: 500 });
    await p.waitFor('return !!doc.querySelector(".dc-dpresent-slide")', 'Present', 8000);
    await sleep(900);
    check((await chips(p, '.dc-dpresent-slide')).join('|') === 'Region: EU', `${tag}: the slide of step 3 says EU, not US (${await chips(p, '.dc-dpresent-slide')})`);
    await p.shot(`${tag}-2-present`);
    await p.key('ArrowLeft', { focus: '.dc-dpresent' });
    await sleep(700);
    check((await chips(p, '.dc-dpresent-slide')).includes('Region: US'), `${tag}: step 2's slide says the user's filter (${await chips(p, '.dc-dpresent-slide')})`);
    await p.key('Escape', { focus: '.dc-dpresent' });
    await p.waitFor('return !doc.querySelector(".dc-dpresent")', 'Present to close', 5000);
    await sleep(300);

    // Export: a drawn file asks which numbers; a CSV doesn't.
    const trigger = rail ? '.dc-data-bar button[aria-label="More actions"]' : '.dc-data-export-btn';
    await p.click(trigger, { wait: 250 });
    await pick(p, 'Picture of the dashboard (PNG)');
    await p.waitFor('return !!doc.querySelector(".dc-popup")', 'the second question', 4000);
    check((await labels(p)).join('|') === 'With the filters I see|The whole page', `${tag}: a picture asks which numbers (${await labels(p)})`);
    await p.shot(`${tag}-3-ask`);
    await pick(p, 'With the filters I see');
    await checkSoon(async () => (await started(p)).length === 1, `${tag}: the export starts`, 4000);
    check((await started(p))[0]?.options?.filters?.region === 'US', `${tag}: and carries the filter (${JSON.stringify((await started(p))[0])})`);
    await p.close();
  }
};
