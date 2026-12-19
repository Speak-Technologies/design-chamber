// Visual scenario for the wall easing into its new place when a notice appears above it (Phase 3 polish, item 9). A drop of
// one picture with the References drawer closed raises a quiet notice above the wall. Every animation frame of it: the wall
// must start where it was and settle a notice's height lower over several frames, never jump by the whole height in one.
// Page 1400 dark, rail 320 light. DC_SHIFT_ONLY=<tag regex> limits variants.

const SLUG = 'coffee-subscription';

export const run = async (helpers) => {
  const { openPage, check, checkSoon, listReady, thumbsReady, wallReady, sleep } = helpers;
  const only = process.env.DC_SHIFT_ONLY ? new RegExp(process.env.DC_SHIFT_ONLY) : null;
  const variants = [
    ['page', 1400, 'dark'],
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

    const wallTop = () => p.guest(`return doc.querySelector('.dc-stage').getBoundingClientRect().top`);
    const before = await wallTop();
    await p.guest(`win.__shift = []; const t0 = performance.now(); const tick = () => win.requestAnimationFrame(() => win.setTimeout(() => { win.__shift.push({ at: Math.round(performance.now() - t0), top: doc.querySelector('.dc-stage').getBoundingClientRect().top }); if (performance.now() - t0 < 900) tick(); }, 0)); tick(); return true`);
    await p.guest(`const dt = new win.DataTransfer(); dt.items.add(new win.File([new win.Uint8Array(4000)], 'logo.png', { type: 'image/png' })); doc.dispatchEvent(new win.DragEvent('dragenter', { dataTransfer: dt, bubbles: true, cancelable: true })); doc.dispatchEvent(new win.DragEvent('drop', { dataTransfer: dt, bubbles: true, cancelable: true })); return true`);
    await checkSoon(() => p.guest(`return !!doc.querySelector('.dc-notices .oc-sdk-banner')`), `${tag}: the notice appears above the wall`);
    await p.settle(900);
    const frames = JSON.parse(await p.guest(`return JSON.stringify(win.__shift)`));
    const after = await wallTop();
    const height = Math.round(after - before);
    // Sampled just after each frame is painted, so the numbers are what was on screen. The frames that count start at the first
    // one on the way between the old place and the new.
    const painted = frames.slice(frames.findIndex((frame) => frame.top < after - 0.5 && frame.top >= before - 0.5));
    const steps = painted.slice(1).map((frame, i) => Math.abs(frame.top - painted[i].top));
    const biggest = Math.round(Math.max(0, ...steps));
    const startedAt = Math.round((painted[0]?.top ?? after) - before);
    console.log(`  ${tag}: the notice is ${height} px tall; the wall's first painted frame is ${startedAt} px from where it was; its largest step after that is ${biggest} px; ${painted.length} frames to settle`);
    check(height >= 24, `${tag}: the wall made room for the notice (${height} px)`);
    check(startedAt <= Math.ceil(height * 0.4), `${tag}: it starts near where it was, not at its new place (${startedAt} of ${height} px)`);
    check(biggest <= Math.ceil(height * 0.4), `${tag}: and eases into place: no later frame moves it more than 40% of the notice's height (${biggest} of ${height} px)`);
    check(frames.filter((frame) => frame.top > before + 0.5 && frame.top < after - 0.5).length >= 3, `${tag}: with at least three frames between`);
    await p.shot(`${tag}-notice`);
    await p.close();
    await sleep(100);
  }
};
