// Visual check that the side panel spaces a wall's rows like the full-screen page (`headRoomFor`, src/shared/wall-spacing.ts). The
// canvas has the shape that showed the bug: one single screen, then titled flows of 3, 2, 4 and 6 laptop steps. The panel at 320,
// 480, 690 and 880 px and the page are put at the same zoom (the panel's Fit, the 8 % of the report, and 14 %, where the titles
// show) and the gap under every row is measured on both. A flow's title never overlaps the row above it.

const SLUG = 'coffee-subscription';
const step = (id, n) => ({ id, title: `Step ${n}`, viewports: ['laptop'] });
const steps = (prefix, count) => Array.from({ length: count }, (_, i) => step(`${prefix}${i}`, i + 1));
// The canvas's own three screens: home stays a single row at laptop, pricing and checkout start the first flow.
const FLOWS = [
  ['Draw on a design canvas', [step('pricing', 1), step('checkout', 2), step('draw2', 3)]],
  ['Grow a mind map', steps('grow', 2)],
  ['Choose where data comes from', steps('data', 4)],
  ['Filter a table and keep the view', steps('table', 6)],
];
/** The first board of each row, top to bottom. */
const ROWS = ['home', 'pricing', 'grow0', 'data0', 'table0'];
const PANELS = [
  [320, 'dark'],
  [480, 'light'],
  [690, 'dark'],
  [880, 'dark'],
];

export const run = async (helpers) => {
  const { openPage, check, checkSoon, listReady, thumbsReady, wallReady } = helpers;

  const openWall = async (surface, width, theme, tag) => {
    const p = await openPage({ width, height: 900, surface, theme, label: tag });
    await listReady(p);
    await thumbsReady(p);
    await p.click(surface === 'panel' ? `.dc-row[data-slug="${SLUG}"] .dc-row-main` : `.dc-card[data-slug="${SLUG}"] .dc-card-main`);
    await wallReady(p, 1);
    await p.settle(500);
    await p.guest(
      `const fake = win.__dcFake; fake.addFlow('${SLUG}', null, [{ id: 'home', viewports: ['laptop'] }], 1); ${FLOWS.map(([name, list]) => `fake.addFlow('${SLUG}', ${JSON.stringify(name)}, ${JSON.stringify(list)}, ${list.length});`).join(' ')}`,
    );
    await checkSoon(() => p.guest(`return doc.querySelectorAll('.dc-direction-head[data-kind="flow"]').length === ${FLOWS.length}`), `${tag}: the four flows are on the wall`);
    await p.settle(400);
    return p;
  };

  // Chrome stops animation frames in a background tab, so the one in use is brought to the front first.
  const fit = async (p) => {
    await p.send('Page.bringToFront');
    await p.click('.dc-toolbar .oc-sdk-btn', { text: 'Fit' });
    await p.settle(600);
  };

  /** Screen px: the zoom, the gap under each row, the room between each lower row's title and the row above (null when the title is hidden). */
  const measure = (p) =>
    p.guest(`
      const rect = (id) => doc.querySelector('.dc-board[data-board="' + id + '@laptop"]').getBoundingClientRect();
      const rows = ${JSON.stringify(ROWS)};
      const scale = rect('home').width / 1280;
      const gaps = rows.slice(1).map((id, i) => rect(id).top - rect(rows[i]).bottom);
      const clear = rows.slice(1).map((id, i) => {
        const head = doc.querySelector('.dc-direction-head[data-row-head="' + id + '"]');
        return head === null || head.hidden ? null : head.getBoundingClientRect().top - rect(rows[i]).bottom;
      });
      return { scale, gaps, clear };`);

  /** Zoom to \`wanted\` about the first board's top-left, or the nearest point of the wall to it (a wide wall at the lowest zoom runs off both sides). */
  const zoomTo = async (p, wanted) => {
    await fit(p);
    const at = await p.guest(`
      const w = doc.querySelector('.dc-wall').getBoundingClientRect();
      const r = doc.querySelector('.dc-board[data-board="home@laptop"]').getBoundingClientRect();
      return { x: Math.min(w.right - 40, Math.max(w.left + 40, r.left)), y: Math.min(w.bottom - 80, Math.max(w.top + 80, r.top)) }`);
    const { scale } = await measure(p);
    // The frame sits at the host page's top-left, so guest points are page points.
    await p.wheel(at.x, at.y, 0, -Math.log(wanted / scale) / 0.005, { ctrl: true });
    await p.settle(600);
    // Then pan the first board to the wall's top-left, so the page's picture and the panel's show the same rows.
    const off = await p.guest(`
      const w = doc.querySelector('.dc-wall').getBoundingClientRect();
      const r = doc.querySelector('.dc-board[data-board="home@laptop"]').getBoundingClientRect();
      return { x: w.left + w.width / 2, y: w.top + w.height / 2, dx: r.left - (w.left + 16), dy: r.top - (w.top + 80) }`);
    await p.wheel(off.x, off.y, off.dx, off.dy);
    await p.settle(600);
  };

  const gapsOf = (m) => m.gaps.map((gap) => gap.toFixed(0)).join('/');
  const titles = (m) => `${m.clear.filter((value) => value !== null).length} titles`;

  const page = await openWall('page', 1400, 'dark', 'gap-page');
  for (const [width, theme] of PANELS) {
    const tag = `gap-panel-${width}-${theme}`;
    console.log(tag);
    const panel = await openWall('panel', width, theme, tag);
    await fit(panel);
    const atFit = await measure(panel);
    for (const [name, wanted] of [['fit', atFit.scale], ['8', 0.08], ['14', 0.14]]) {
      await zoomTo(panel, wanted);
      await zoomTo(page, wanted);
      const b = await measure(page);
      await page.shot(`${tag}-${name}-page`);
      await panel.send('Page.bringToFront');
      const a = await measure(panel);
      console.log(`  ${name}: zoom ${(a.scale * 100).toFixed(1)} % panel ${gapsOf(a)} px (${titles(a)}) · page ${gapsOf(b)} px (${titles(b)}) at ${(b.scale * 100).toFixed(1)} %`);
      check(Math.abs(a.scale - b.scale) < 0.001, `${tag}: ${name}: both are at the same zoom`);
      check(a.gaps.every((gap, i) => Math.abs(gap - b.gaps[i]) <= 1), `${tag}: ${name}: the rows stand as far apart as on the page`);
      check(a.clear.every((value) => value === null || value >= 0), `${tag}: ${name}: no title overlaps the row above`);
      check(a.clear.every((value, i) => (value === null) === (b.clear[i] === null)), `${tag}: ${name}: the titles show where the page shows them`);
      await panel.shot(`${tag}-${name}`);
    }
    await panel.close();
  }
  await page.close();
};
