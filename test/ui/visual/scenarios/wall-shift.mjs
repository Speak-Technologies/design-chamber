// Visual scenario for the wall when a notice appears above it and when it goes (Phase 3 polish, item 9). A drop of one
// picture with the References drawer closed raises a quiet notice above the wall for 14 s. Every animation frame of both:
// - the boards never move on screen: the first board's top stays within 1 px of where it was on every frame (the camera
//   follows the wall's top edge on the frame it moves, so what the eye is on stays put), and the zoom holds;
// - the wall's top edge (the visible surface) starts where it was and settles a notice's height lower over several frames,
//   never jumping by the whole height in one (and back up the same way when the notice goes).
// Page 1400 and rail 480 / 320, dark and light. DC_SHIFT_ONLY=<tag regex> limits variants.

const SLUG = 'coffee-subscription';
/** The notice leaves after 14 s; wait a little longer than that for it to go. */
const NOTICE_GONE_MS = 16_000;

export const run = async (helpers) => {
  const { openPage, check, checkSoon, listReady, thumbsReady, wallReady, sleep } = helpers;
  const only = process.env.DC_SHIFT_ONLY ? new RegExp(process.env.DC_SHIFT_ONLY) : null;
  const variants = [
    ['page', 1400, 'dark'],
    ['page', 1400, 'light'],
    ['rail', 480, 'dark'],
    ['rail', 480, 'light'],
    ['rail', 320, 'dark'],
    ['rail', 320, 'light'],
  ];

  for (const [kind, width, theme] of variants) {
    const tag = `${kind}-${width}-${theme}-wall-shift`;
    if (only && !only.test(tag)) continue;
    console.log(tag);
    const page = kind === 'page';
    const p = await openPage({ width, height: page ? 900 : 780, surface: page ? 'page' : 'panel', theme, label: tag });
    await p.waitFor('return !!doc.querySelector(".dc-app")', 'the app to mount');
    await listReady(p);
    await thumbsReady(p);
    await p.click(page ? `.dc-card[data-slug="${SLUG}"] .dc-card-main` : `.dc-row[data-slug="${SLUG}"] .dc-row-main`);
    await wallReady(p, page ? 6 : 1);
    await p.settle(500);

    const edge = () => p.guest(`return doc.querySelector('.dc-wall').getBoundingClientRect().top`);
    const zoom = () => p.guest(`return doc.querySelector('.dc-zoom-label')?.textContent ?? ''`);
    // Sampled just after each frame is painted, so the numbers are what was on screen: the wall's top edge and the first board's top.
    const record = (ms) =>
      p.guest(
        `win.__shift = []; const t0 = performance.now(); const tick = () => win.requestAnimationFrame(() => win.setTimeout(() => { const board = doc.querySelector('.dc-wall .dc-board'); win.__shift.push({ at: Math.round(performance.now() - t0), edge: doc.querySelector('.dc-wall').getBoundingClientRect().top, board: board ? board.getBoundingClientRect().top : null }); if (performance.now() - t0 < ${ms}) tick(); }, 0)); tick(); return true`,
      );
    const frames = async () => JSON.parse(await p.guest(`return JSON.stringify(win.__shift)`));

    /** One notice change: the boards hold still on every frame, the edge eases from `from` to `to`. */
    const judge = (phase, list, from, to, boardStart) => {
      const height = Math.round(Math.abs(to - from));
      const boards = list.filter((frame) => frame.board !== null);
      const drift = boards.map((frame) => Math.abs(frame.board - boardStart));
      const firstMoved = boards.findIndex((frame) => frame.edge !== list[0].edge);
      const firstDrift = firstMoved < 0 ? 0 : drift[firstMoved];
      const worst = Math.max(0, ...drift);
      console.log(`  ${tag} ${phase}: board top per frame ${boards.map((frame) => frame.board.toFixed(1)).join(' ')}`);
      console.log(`  ${tag} ${phase}: the edge moved ${height} px; the boards' offset on the first frame the edge moved is ${firstDrift.toFixed(1)} px, at most ${worst.toFixed(1)} px on any frame`);
      check(boards.length >= 10, `${tag} ${phase}: a board was on screen on every sampled frame (${boards.length})`);
      check(firstDrift <= 1, `${tag} ${phase}: no board moves on the first frame (${firstDrift.toFixed(1)} px)`);
      check(worst <= 1, `${tag} ${phase}: no board moves more than 1 px on any frame (${worst.toFixed(1)} px)`);
      // The edge: where it was on its first moved frame, then steps of at most 40% of the height, with frames between.
      const lo = Math.min(from, to);
      const hi = Math.max(from, to);
      const moving = list.slice(Math.max(0, list.findIndex((frame) => Math.abs(frame.edge - from) > 0.5)));
      const startedAt = Math.round(Math.abs((moving[0]?.edge ?? to) - from));
      const steps = moving.slice(1).map((frame, i) => Math.abs(frame.edge - moving[i].edge));
      const biggest = Math.round(Math.max(0, ...steps));
      check(height >= 24, `${tag} ${phase}: the wall made room for the notice (${height} px)`);
      check(startedAt <= Math.ceil(height * 0.4), `${tag} ${phase}: the edge starts near where it was (${startedAt} of ${height} px)`);
      check(biggest <= Math.ceil(height * 0.4), `${tag} ${phase}: and eases: no frame moves it more than 40% of the notice's height (${biggest} of ${height} px)`);
      check(list.filter((frame) => frame.edge > lo + 0.5 && frame.edge < hi - 0.5).length >= 3, `${tag} ${phase}: with at least three frames between`);
    };

    // The notice appears.
    const zoomBefore = await zoom();
    const edgeBefore = await edge();
    await record(900);
    await p.guest(`const dt = new win.DataTransfer(); dt.items.add(new win.File([new win.Uint8Array(4000)], 'logo.png', { type: 'image/png' })); doc.dispatchEvent(new win.DragEvent('dragenter', { dataTransfer: dt, bubbles: true, cancelable: true })); doc.dispatchEvent(new win.DragEvent('drop', { dataTransfer: dt, bubbles: true, cancelable: true })); return true`);
    await checkSoon(() => p.guest(`return !!doc.querySelector('.dc-notices .oc-sdk-banner')`), `${tag}: the notice appears above the wall`);
    await p.settle(900);
    const appear = await frames();
    const edgeWith = await edge();
    judge('appears', appear, edgeBefore, edgeWith, appear.find((frame) => frame.board !== null)?.board ?? 0);
    check((await zoom()) === zoomBefore, `${tag}: the zoom holds while the notice comes (${zoomBefore})`);
    await p.shot(`${tag}-notice`);

    // The notice goes on its own; record from just before it leaves. The pointer stays off it (it holds while hovered).
    await sleep(NOTICE_GONE_MS - 900 - 2_500);
    await record(4_000);
    await checkSoon(() => p.guest(`return !doc.querySelector('.dc-notices .oc-sdk-banner')`), `${tag}: the notice leaves`, 5_000);
    await p.settle(900);
    const leave = await frames();
    judge('leaves', leave, edgeWith, edgeBefore, leave.find((frame) => frame.board !== null)?.board ?? 0);
    check((await zoom()) === zoomBefore, `${tag}: the zoom holds when the notice goes (${zoomBefore})`);
    await p.close();
    await sleep(100);
  }
};
