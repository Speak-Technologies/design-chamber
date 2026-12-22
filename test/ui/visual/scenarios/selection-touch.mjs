// Visual scenario: the selection toolbar and the comment card under a finger and a mouse (browser pass round 1, item 1).
// A part picked in Edit mode opens the comment card and the toolbar together; the card must never cover a toolbar
// button. Rail 320 and 480 under a finger (a tablet host, coarse pointer, real touch taps through CDP), the phone at
// 390 (no Properties there, D-C5), the rail at 320, 400 and 480 and the page at 1400 with a mouse, dark and light. Each
// button is checked with `elementFromPoint` at its centre, then Properties is tapped and must open the panel; again with
// the panel open (the rail's sheet, the page's dock). DC_TOUCH_ONLY=<tag regex> limits the variants while iterating.

const TABLET = { formFactor: 'tablet', pointer: 'coarse', insets: { top: 0, right: 0, bottom: 0, left: 0 }, keyboard: 0 };
const VARIANTS = [
  // kind, width, theme, finger
  ['rail', 320, 'dark', true],
  ['rail', 320, 'light', true],
  ['rail', 480, 'dark', true],
  ['rail', 480, 'light', true],
  ['phone', 390, 'dark', true],
  ['phone', 390, 'light', true],
  ['rail', 320, 'light', false],
  ['rail', 400, 'dark', false],
  ['rail', 480, 'dark', false],
  ['page', 1400, 'dark', false],
  ['page', 1400, 'light', true],
];

const TOOLBAR = '.dc-seltoolbar';
const BODY = '.dc-props-body';

export const run = async (helpers) => {
  const { PHONE, openPage, check, listReady, thumbsReady, wallReady } = helpers;
  const only = process.env.DC_TOUCH_ONLY ? new RegExp(process.env.DC_TOUCH_ONLY) : null;

  for (const [kind, width, theme, finger] of VARIANTS) {
    const tag = `${kind}-${width}-${theme}-${finger ? 'touch' : 'mouse'}`;
    if (only && !only.test(tag)) continue;
    console.log(tag);
    const rail = kind === 'rail';
    const phone = kind === 'phone';
    const p = phone
      ? await openPage({ ...PHONE, surface: 'page', theme, label: tag })
      : await openPage({ width, height: rail ? 780 : 900, surface: rail ? 'panel' : 'page', theme, label: tag, device: finger ? TABLET : null });
    await p.waitFor('return !!doc.querySelector(".dc-app")', 'the app to mount');
    await listReady(p);
    await thumbsReady(p);
    await p.click(rail || phone ? '.dc-row[data-slug="coffee-subscription"] .dc-row-main' : '.dc-card[data-slug="coffee-subscription"] .dc-card-main');
    await wallReady(p, rail || phone ? 2 : 6);
    await p.settle(700);
    if (!rail && !phone) {
      await p.click('.dc-toolbar .oc-sdk-btn', { text: 'Fit' });
      const home0 = await p.rect('.dc-board[data-board="home@laptop"]');
      await p.wheel(home0.x + home0.w / 2, home0.y + home0.h / 2, 0, -130, { ctrl: true });
      await p.settle(500);
    } else {
      const wall = await p.rect('.dc-wall');
      const paused = await p.rect('.dc-board[data-board="home@laptop"]');
      await p.wheel(paused.x + paused.w / 2, paused.y + paused.h / 2, 0, paused.y + paused.h / 2 - (wall.y + wall.h / 2));
      await p.waitFor('return doc.querySelector(\'.dc-board[data-board="home@laptop"]\')?.dataset.state === "ready"', 'Home to load after panning to it', 20000);
      await p.settle(500);
    }
    const press = (x, y) => (finger ? p.tap(x, y) : p.clickAt(x, y));
    const visible = (selector) => p.guest(`const n = doc.querySelector(${JSON.stringify(selector)}); return !!n && !n.hidden && !n.closest('[hidden]') && n.getClientRects().length > 0`);

    // Every toolbar button: on screen, reachable at its centre (nothing over it), on one row, 44 px square under a finger,
    // and apart from the comment card.
    const reach = () =>
      p.guest(`
        const bar = doc.querySelector('${TOOLBAR}');
        if (!bar || bar.hidden || getComputedStyle(bar).visibility === 'hidden') return { shown: false };
        const buttons = [...bar.querySelectorAll('.oc-sdk-btn')].map((b) => {
          const r = b.getBoundingClientRect();
          const at = doc.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
          return { action: b.dataset.action, top: Math.round(r.top), w: Math.round(r.width), h: Math.round(r.height), hit: !!at && at.closest('.oc-sdk-btn') === b, over: at && at.closest('.oc-sdk-btn') !== b ? String(at.className).slice(0, 40) : null };
        });
        const t = bar.getBoundingClientRect();
        const card = doc.querySelector('.dc-pop');
        const c = card ? card.getBoundingClientRect() : null;
        const apart = !c || t.bottom <= c.top || t.top >= c.bottom || t.right <= c.left || t.left >= c.right;
        return { shown: true, buttons, rows: new Set(buttons.map((b) => b.top)).size, apart, labels: bar.dataset.labels, card: c ? [Math.round(c.top), Math.round(c.bottom)] : null, bar: [Math.round(t.top), Math.round(t.bottom)], tight: card?.dataset.tight ?? null };
      `);
    const checkReach = (state, what) => {
      check(state.shown, `${tag}: ${what}: the toolbar is shown (${JSON.stringify(state)})`);
      if (!state.shown) return;
      check(state.buttons.every((b) => b.hit), `${tag}: ${what}: every toolbar button is the element at its centre (${JSON.stringify(state.buttons)})`);
      check(state.apart, `${tag}: ${what}: the card and the toolbar don't overlap (card ${state.card}, toolbar ${state.bar}, compact ${state.tight})`);
      check(state.rows === 1, `${tag}: ${what}: one row of buttons (labels ${state.labels})`);
      if (finger) check(state.buttons.every((b) => b.w >= 44 && b.h >= 44), `${tag}: ${what}: every button is a 44 px target (${state.buttons.map((b) => `${b.w}x${b.h}`).join(' ')})`);
    };

    // Press a grid of points on Home until a part is picked whose Edit text check has settled `edit` ('disabled': the
    // reason line under the buttons, the tallest toolbar, as the tester's div "Pick a rhythm..." had; null: any).
    const pick = async (edit = null) => {
      const board = await p.rect('.dc-board[data-board="home@laptop"]');
      for (const fy of [0.46, 0.5, 0.42, 0.55, 0.38, 0.6, 0.3, 0.66, 0.72, 0.24]) {
        for (const fx of [0.3, 0.12, 0.45, 0.6, 0.8]) {
          await press(board.x + board.w * fx, board.y + board.h * fy);
          await p.settle(300);
          await p.waitFor(`const n = doc.querySelector('${TOOLBAR}'); return !n || n.dataset.edit !== 'checking'`, 'the Edit text check', 6000).catch(() => null);
          await p.settle(150);
          const name = await p.guest(`return doc.querySelector('${TOOLBAR} [role=toolbar]')?.getAttribute('aria-label') ?? null`);
          const state = await p.guest(`return doc.querySelector('${TOOLBAR}')?.dataset.edit ?? null`);
          if (name && /^Actions for (h1|h2|h3|p|div|span|li|section) '/.test(name) && (edit === null || state === edit)) return name;
          if (await visible('.dc-composer')) {
            await p.key('Escape', { focus: '.dc-composer textarea' });
            await p.settle(150);
          }
        }
      }
      return null;
    };

    const name = await pick('disabled');
    check(name !== null, `${tag}: a ${finger ? 'tap' : 'click'} on Home picks a part Edit text can't change, its reason under the buttons (${name})`);
    if (name === null) {
      await p.close();
      continue;
    }
    check(await visible('.dc-composer'), `${tag}: the comment card is open with the toolbar`);
    checkReach(await reach(), 'with the comment card open');
    await p.shot(`${tag}-1-picked`);

    const buttons = await p.guest(`return [...doc.querySelectorAll('${TOOLBAR} .oc-sdk-btn')].map((b) => b.dataset.action).join('|')`);
    if (phone) {
      check(buttons === 'edit|comment|ask', `${tag}: the phone's toolbar has no Properties (${buttons})`);
      await p.close();
      continue;
    }
    check(buttons === 'edit|properties|code|link|comment|ask', `${tag}: Properties, Code and Link to… are in the toolbar (${buttons})`);

    // A press on Properties opens the panel.
    const props = await p.rect(`${TOOLBAR} [data-action=properties]`);
    await press(props.x + props.w / 2, props.y + props.h / 2);
    await p.waitFor(`return !!doc.querySelector('${BODY} .dc-prop')`, 'the Properties panel after a press on Properties', 15000).catch(() => null);
    await p.settle(400);
    check(await visible(BODY), `${tag}: a ${finger ? 'tap' : 'click'} on Properties opens the panel`);
    await p.shot(`${tag}-2-properties`);

    // With the panel open: the page's dock leaves the wall beside it, so a press there picks a part with its card and
    // toolbar again; the rail's sheet shows the pressed part in the panel and needs no toolbar.
    if (!rail) {
      const again = await pick();
      check(again !== null, `${tag}: with the dock open a press still picks a part (${again})`);
      if (again !== null) checkReach(await reach(), 'with the panel open');
      await p.shot(`${tag}-3-panel-open`);
    } else {
      const state = await reach();
      check(!state.shown || (state.buttons.every((b) => b.hit) && state.apart), `${tag}: with the sheet open no toolbar is shown, or every button is reachable (${JSON.stringify(state)})`);
    }
    await p.close();
  }
};
