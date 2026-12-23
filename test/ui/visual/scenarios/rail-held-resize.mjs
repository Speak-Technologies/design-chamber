// The rail is dragged wider or narrower while a board is in the hand: a fitted wall must not fit again under it (the
// board would jump from the pointer). The fit waits for the release, and then happens.

const SLUG = 'coffee-subscription';
const BOARD = '.dc-board[data-board="pricing@laptop"]';

export const run = async ({ openPage, check, checkSoon, listReady, thumbsReady, wallReady }) => {
  const tag = 'rail-held-resize';
  const p = await openPage({ width: 480, height: 780, surface: 'panel', theme: 'dark', label: tag, storage: { 'arrange-hint': true } });
  console.log(tag);
  await listReady(p);
  await thumbsReady(p);
  await p.click(`.dc-row[data-slug="${SLUG}"] .dc-row-main`);
  await wallReady(p, 2);
  await p.settle(600);

  const box = () => p.guest(`const r = doc.querySelector(${JSON.stringify(BOARD)}).getBoundingClientRect(); return { x: r.left, y: r.top, w: r.width, h: r.height }`);
  const world = () => p.guest('return doc.querySelector(".dc-wall-world").style.transform');
  const wallWidth = () => p.guest('return Math.round(doc.querySelector(".dc-wall").getBoundingClientRect().width)');
  const mouse = (type, x, y) => p.send('Input.dispatchMouseEvent', { type, x, y, button: 'left', buttons: type === 'mouseReleased' ? 0 : 1, clickCount: 1 });

  const from = await box();
  const start = { x: Math.round(from.x + from.w / 2), y: Math.round(from.y + from.h / 2) };
  const at = { x: start.x + 30, y: start.y + 60 };
  await p.move(start.x, start.y);
  await mouse('mousePressed', start.x, start.y);
  await mouse('mouseMoved', at.x, at.y);
  await p.settle(300);
  const held = await box();
  const heldWorld = await world();
  const wide = await wallWidth();
  check(held.x !== from.x || held.y !== from.y, `${tag}: the board is in the hand`);

  await p.send('Emulation.setDeviceMetricsOverride', { width: 340, height: 780, deviceScaleFactor: 1, mobile: false });
  await checkSoon(async () => (await wallWidth()) < wide, `${tag}: the rail is narrower`);
  await p.settle(400);
  await mouse('mouseMoved', at.x, at.y);
  await p.settle(300);
  const after = await box();
  check(Math.abs(after.x - held.x) <= 2 && Math.abs(after.y - held.y) <= 2 && Math.abs(after.w - held.w) <= 1, `${tag}: the held board stays under the pointer (moved ${Math.round(after.x - held.x)}, ${Math.round(after.y - held.y)} px)`);
  check((await world()).replace(/translate\([^)]*\)/, '') === heldWorld.replace(/translate\([^)]*\)/, ''), `${tag}: the zoom stays while the board is held`);
  await p.shot(`${tag}-1-held`);

  // Back where it was picked up, so nothing is saved and the fitted view is the same wall's.
  await mouse('mouseMoved', start.x, start.y);
  await p.settle(150);
  await mouse('mouseReleased', start.x, start.y);
  await p.settle(700);
  const released = await world();
  check(released !== heldWorld, `${tag}: letting go fits the wall again`);
  await p.guest('doc.querySelector(".dc-wall").focus()');
  await p.key('!', { code: 'Digit1', shift: true });
  await p.settle(700);
  check((await world()) === released, `${tag}: and it is the fitted view (${released})`);
  await p.shot(`${tag}-2-released`);
  await p.close();
};
