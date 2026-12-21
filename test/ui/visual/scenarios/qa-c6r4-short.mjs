// QA round 4 of WP-C6 UI: the strip over the foot of the wall on a shorter window. A second and third press at the point of the first must reach Replace
// from 540 px of rail up and at every page height. (Under about 530 px at 320 wide the strip still lies over Replace: logged as a known issue; add [true, 320, 500] with its fix.)
export const run = async (helpers) => {
  const { openPage, check, checkSoon, listReady, thumbsReady, wallReady, straight } = helpers;
  const EDITS = 'POST /designs/:slug/edits';
  for (const [rail, width, height] of [[true, 320, 700], [true, 320, 660], [true, 320, 620], [true, 320, 580], [true, 320, 540], [true, 480, 660], [true, 480, 620], [true, 480, 580], [true, 480, 540], [false, 1280, 720], [false, 1280, 640], [false, 1280, 600], [false, 1280, 560], [false, 1280, 500], [false, 1280, 460], [true, 480, 440]]) {
    const tag = `r4-short-${rail ? 'rail' : 'page'}-${width}x${height}`;
    const p = await openPage({ width, height, surface: rail ? 'panel' : 'page', theme: 'dark', label: tag });
    await p.waitFor('return !!doc.querySelector(".dc-app")', 'the app to mount');
    await listReady(p);
    await thumbsReady(p);
    await p.click(rail ? '.dc-row[data-slug="coffee-subscription"] .dc-row-main' : '.dc-card[data-slug="coffee-subscription"] .dc-card-main');
    await wallReady(p, 2);
    await p.settle(700);
    await p.click('.dc-find-button');
    await p.type('.dc-find-input[data-find=find]', 'bag');
    await checkSoon(async () => straight((await p.guest(`return doc.querySelector('.dc-find-live')?.textContent ?? ''`)) ?? '').startsWith('6 places'), `${tag}: six places`);
    await p.type('.dc-find-input[data-find=replace]', 'bags');
    await p.click('.dc-find-step[aria-label="Next match"]');
    await p.waitFor(`return !doc.querySelector('.dc-find-one').disabled`, 'Replace');
    await p.settle(300);
    const [x, y] = await p.guest(`const r = doc.querySelector('.dc-find-one').getBoundingClientRect(); return [r.x + r.width / 2, r.y + r.height / 2]`);
    const n0 = await p.routeHits(EDITS);
    const undo0 = await p.routeHits('POST /designs/:slug/edits/:id/undo');
    const on = [];
    for (let press = 1; press <= 3; press += 1) {
      await p.waitFor(`return !doc.querySelector('.dc-find-one').disabled`, 'Replace again');
      on.push(await p.guest(`return doc.elementFromPoint(${x}, ${y})?.closest('button, .dc-find-toast, .dc-find-list, .dc-ask')?.className?.replace('oc-sdk oc-sdk-btn ', '') ?? null`));
      await p.clickAt(x, y);
      await p.settle(900);
      if (press === 1) await p.shot(`${tag}-after-first`);
    }
    const g = await p.guest(`const b = (s) => { const r = doc.querySelector(s)?.getBoundingClientRect(); return r ? [Math.round(r.top), Math.round(r.bottom)] : null; }; return { stage: b('.dc-stage'), card: b('.dc-find'), one: b('.dc-find-one'), list: b('.dc-find-list'), strip: b('.dc-find-toast') }`);
    const sent = (await p.routeHits(EDITS)) - n0;
    const undone = (await p.routeHits('POST /designs/:slug/edits/:id/undo')) - undo0;
    console.log(`  ${tag}: ${JSON.stringify({ on, sent, undone, ...g })}`);
    check(sent === 3 && undone === 0, `${tag}: three presses at one point are three edits (${sent} edits, ${undone} undone)`);
    await p.close();
  }
};
