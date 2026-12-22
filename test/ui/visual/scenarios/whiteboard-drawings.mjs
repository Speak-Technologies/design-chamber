// Visual scenario for WP-W7 drawings on a whiteboard: the real board editor over the fake board routes. The "agent"
// writes a board with a drawing at its own size, the same one stretched, one it got wrong, one past the command limit,
// an empty one and a hidden one. Walks:
//   look    every drawing and every placeholder sentence on the board, light and dark
//   resize  a drawing selected and dragged by its corner keeps its shape and saves w and h
//   move    the drawing dragged saves x and y
//   rail    320 and 480 px
// Light and dark. WB_DRAWINGS=<part> runs one part (development only).

const ITEM = 'window.frames[0].__dcFake.whiteboards';
const ED = 'win.__dcBoardEditor';

const layer = (name, paths, visible = true) => ({ name, visible, paths });
const house = () => [
  layer('sky', [{ d: 'M0 0 H320 V220 H0 Z', fill: 'blue' }]),
  layer('sun', [{ d: 'M232 60 a34 34 0 1 0 68 0 a34 34 0 1 0 -68 0', fill: 'yellow', stroke: 'terracotta', width: 4 }]),
  layer('house', [
    { d: 'M80 120 H200 V220 H80 Z', fill: 'orange', stroke: 'ink', width: 3 },
    { d: 'M68 120 L140 62 L212 120 Z', fill: 'pink', stroke: 'ink', width: 3 },
    { d: 'M126 220 V170 H154 V220', stroke: 'ink', width: 3, fill: 'white' },
  ]),
  layer('ground', [{ d: 'M0 220 Q80 196 160 214 T320 214 V240 H0 Z', fill: 'green' }]),
];

const drawing = (id, x, y, layers, extra = {}) => ({ id, type: 'illustration', x, y, layers, ...extra });

const BOARD = JSON.stringify({
  schema: 'design-chamber/board@1',
  pages: [
    {
      id: 'p_art',
      title: 'Drawings',
      items: [
        drawing('il_house', 40, 40, house()),
        drawing('il_small', 420, 40, house(), { w: 160, h: 120 }),
        drawing('il_bad', 40, 340, [layer('oops', [{ d: 'M0 0 L20 20', fill: 'ink' }, { d: '<script>alert(1)</script>' }])]),
        drawing('il_huge', 320, 340, [layer('huge', [{ d: `M0 0${' L9 9'.repeat(25000)}` }])]),
        drawing('il_empty', 40, 540, []),
        drawing('il_hidden', 320, 540, [layer('secret', [{ d: 'M0 0 L90 60 L0 60 Z', fill: 'ink' }], false)]),
      ],
    },
  ],
});

export const run = async ({ openPage, check, checkSoon, sleep }) => {
  const only = process.env.WB_DRAWINGS ?? '';
  const part = (name) => only === '' || only === name;

  const open = async (surface, width, height, theme, label) => {
    const p = await openPage({ width, height, surface, theme, label, query: '&ship=whiteboard', storage: { 'library-view:page': 'tiles' } });
    await p.host(`${ITEM}.seed(); ${ITEM}.agentWrite('blank-board', ${JSON.stringify(BOARD)}); true`);
    await p.waitFor('return !!doc.querySelector("[data-slug=\\"blank-board\\"]")', 'the board in the library');
    await p.click('[data-slug="blank-board"] button');
    await p.waitFor('return !!doc.querySelector(".dc-wb-chrome") && doc.querySelector(".dc-wb-chrome").getAttribute("aria-busy") === "false" && !doc.querySelector(".dc-wb-chrome").hidden', 'the board to load');
    await sleep(500);
    return p;
  };
  const frameOf = (p, id) => p.guest(`return JSON.parse(JSON.stringify(${ED}.view.itemFrame(${JSON.stringify(id)}) ?? null))`);
  const fileItem = async (p, id) => ((await p.host(`${ITEM}.board('blank-board')`))?.pages?.[0]?.items ?? []).find((i) => i.id === id) ?? null;
  const fit = async (p, width, height) => {
    const scale = Math.min(1, (width - 24) / 620, (height - 140) / 720);
    await p.guest(`const v = ${ED}.view; const r = v.element.getBoundingClientRect(); v.setCamera({ x: r.width / 2 - 330 * ${scale}, y: r.height / 2 - 360 * ${scale}, scale: ${scale} }); return true`);
    await sleep(400);
  };
  const toPage = (p, x, y) => p.guest(`const v = ${ED}.view; const s = v.toScreen({ x: ${x}, y: ${y} }); const r = v.element.getBoundingClientRect(); return { x: r.left + s.x, y: r.top + s.y }`);
  const drag = async (p, from, to) => {
    await p.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: from.x, y: from.y });
    await p.send('Input.dispatchMouseEvent', { type: 'mousePressed', x: from.x, y: from.y, button: 'left', buttons: 1, clickCount: 1 });
    for (let n = 1; n <= 8; n += 1) await p.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: from.x + ((to.x - from.x) * n) / 8, y: from.y + ((to.y - from.y) * n) / 8, button: 'left', buttons: 1 });
    await p.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: to.x, y: to.y, button: 'left', buttons: 1, clickCount: 1 });
    await sleep(350);
  };

  for (const theme of ['dark', 'light']) {
    if (part('look')) {
      const p = await open('page', 1400, 900, theme, `drawings page ${theme}`);
      await fit(p, 1400, 900);
      // The sentences themselves are drawn on the canvas: scene-illustration.test.ts reads them, the picture shows them.
      const size = async (id) => { const f = await frameOf(p, id); return f === null ? 'missing' : `${f.w}x${f.h}`; };
      check((await size('il_house')) === '320x240', `${theme}: a drawing without w and h is its own size`);
      check((await size('il_small')) === '160x120', `${theme}: w and h stretch a drawing`);
      for (const id of ['il_bad', 'il_huge', 'il_empty', 'il_hidden']) check((await size(id)) === '240x160', `${theme}: ${id} is a placeholder box that can be selected`);
      const names = await p.guest('return [...doc.querySelectorAll("[role=application] [aria-label^=Illustration], [aria-label^=Illustration]")].map((n) => n.getAttribute("aria-label"))');
      check(names.some((n) => n.includes('sky, sun, house, ground')), `${theme}: a drawing is named by its layers (${names.join(' | ')})`);
      await p.shot(`wb-drawings-page-${theme}-1-board`);

      if (part('resize')) {
        await p.clickAt(...Object.values(await toPage(p, 200, 150)));
        await sleep(250);
        check((await p.guest(`return ${ED}.view.selection().join(',')`)) === 'il_house', `${theme}: the drawing is selected`);
        await p.shot(`wb-drawings-page-${theme}-2-selected`);
        const before = await frameOf(p, 'il_house');
        const corner = await toPage(p, before.x + before.w, before.y + before.h);
        await drag(p, corner, { x: corner.x + 60, y: corner.y + 10 });
        await checkSoon(async () => (await fileItem(p, 'il_house'))?.w > before.w, `${theme}: a corner drag saves a new width`);
        const sized = await fileItem(p, 'il_house');
        check(Math.abs(sized.w / sized.h - before.w / before.h) < 0.02, `${theme}: a corner drag keeps the drawing's shape (${sized.w} x ${sized.h})`);
        await p.shot(`wb-drawings-page-${theme}-3-resized`);
      }
      if (part('move')) {
        const start = await frameOf(p, 'il_small');
        const at = await toPage(p, start.x + start.w / 2, start.y + start.h / 2);
        await drag(p, at, { x: at.x + 90, y: at.y + 40 });
        await checkSoon(async () => (await fileItem(p, 'il_small'))?.x > start.x, `${theme}: dragging a drawing saves its place`);
      }
      await p.close();
    }
    if (part('rail')) {
      for (const width of [320, 480]) {
        const p = await open('panel', width, 720, theme, `drawings rail ${width} ${theme}`);
        await fit(p, width, 720);
        await p.shot(`wb-drawings-rail-${width}-${theme}`);
        await p.close();
      }
    }
  }
};
