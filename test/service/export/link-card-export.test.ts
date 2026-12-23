// AD-C8: "Whole wall export draws the target's thumbnail." The export's input must carry the card, or the picture has a blank hole.
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, rm, symlink, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { test, type TestContext } from 'node:test';

import { planArrangedWallPicture } from '../../../src/service/check/wall-picture.ts';
import type { InspectPage, renderArtboards } from '../../../src/service/check/render.ts';
import { composeWallHtml, planWallExport } from '../../../src/service/export/wall-compose.ts';
import { ensureExportJobs } from '../../../src/service/export/engine.ts';
import { createDesignStore } from '../../../src/service/store.ts';
import { arrangedWallOf, placeWall } from '../../../src/service/wall-geometry.ts';
import { LAYOUT_SCHEMA } from '../../../src/shared/layout-json.ts';
import type { DesignJson, Viewport } from '../../../src/shared/types.ts';
import { createFakeContext } from '../../helpers/fake-context.ts';
import { useTmpRoot, type TmpRoot } from '../../helpers/tmp-root.ts';
import { solidPng } from './pptx-fixtures.ts';

const LAPTOP: Viewport = { id: 'laptop', label: 'Laptop', width: 1280, height: 800 };
const design = { version: 1, kind: 'canvas', title: 'Shop', created: '2026-12-01T00:00:00.000Z', updated: '2026-12-01T00:00:00.000Z', screens: [{ id: 'home', title: 'Home', file: 'screens/home.html' }], viewports: [LAPTOP], tweaks: [], comments: [] } as unknown as DesignJson;

test('a whole wall picture gets the link card, not only the room it takes', () => {
  const input = arrangedWallOf(placeWall(design, { schema: LAYOUT_SCHEMA, notes: [{ id: 'link-1', kind: 'link', wall: 'main', x: 0, y: -1640, w: 1920, h: 1200, target: 'gentle' }] }), [LAPTOP]);
  assert.ok(input !== undefined);
  assert.ok(input.bounds.y <= -1640, 'the picture makes room for the card');
  assert.match(JSON.stringify(input), /"gentle"/, 'and says which design is drawn there');
});

// ---- notes: the saved picture reads like the wall ----

const notesHtml = (): string => {
  const notes = [
    { id: 's1', kind: 'sticky', wall: 'main', x: 1600, y: 0, w: 400, h: 400, text: 'Blue **words**\nSecond line', color: 'blue' },
    { id: 's2', kind: 'sticky', wall: 'main', x: 1600, y: 500, w: 400, h: 400, text: '<b onclick=x>hi</b>\u202e' },
    { id: 'n1', kind: 'note', wall: 'main', x: 2100, y: 0, w: 600, h: 200, text: 'Title', size: 'h1' },
    { id: 'c1', kind: 'section', wall: 'main', x: 1500, y: -100, w: 1300, h: 1100, title: 'Ideas', members: [] },
  ];
  const input = arrangedWallOf(placeWall(design, { schema: LAYOUT_SCHEMA, notes } as never), [LAPTOP]);
  assert.ok(input !== undefined);
  const plan = planWallExport({ title: 'Shop', arranged: input } as unknown as Parameters<typeof planWallExport>[0]);
  assert.ok(!('error' in plan));
  return composeWallHtml(plan, { fill: () => ({ kind: 'placeholder', text: 'Home' }) });
};
test('screens lie over a section and under the notes, as on the wall', () => {
  const html = notesHtml();
  const board = html.indexOf('class="p"');
  assert.ok(html.indexOf('class="n section"') < board, 'a section under the screens');
  assert.ok(html.indexOf('class="n sticky"') > board && html.indexOf('class="n note"') > board, 'a sticky and a note over them');
  assert.ok(html.indexOf('class="l"') > html.lastIndexOf('class="n sticky"'), 'a screen’s name over both');
});

const noteTags = (html: string): string[] => html.match(/<div class="n [^>]*>[^<]*/g) ?? [];

test('a sticky keeps its colour, its size of text and its lines in the wall picture', () => {
  const [section, blue, yellow, title] = noteTags(notesHtml());
  assert.match(section ?? '', /class="n section".*font-size:14px.*>Ideas$/s, 'a section first, so it lies behind what it holds');
  assert.match(blue ?? '', /class="n sticky".*font-size:36px.*background:#bfd8f4.*>Blue words\nSecond line$/s);
  assert.match(yellow ?? '', /background:#f5e2a8.*>&lt;b onclick=x&gt;hi&lt;\/b&gt;$/s, 'yellow when it has no colour; its words are only words');
  assert.match(title ?? '', /class="n note".*font-size:64px/s);
  assert.doesNotMatch(title ?? '', /background/);
});

// ---- the job itself: the real design store and export engine, the browser replaced by a loop that keeps what it was given ----

const DOC = 'https://design.invalid/wall/';
const updated = '2026-12-01T00:00:00.000Z';
const page = (title: string) => ({ 'design.json': { version: 1, kind: 'page', title, created: updated, updated, viewports: [LAPTOP], screens: [], comments: [] }, 'index.html': '<!doctype html><title>x</title><script>parent.postMessage(1, "*")</script>' });
const card = (n: number, target: string) => ({ id: `link-${n}`, kind: 'link', wall: 'main', x: (n - 1) * 1400, y: -1100, w: 1280, h: 800, target });

type Exported = { html: string; resources: ReadonlyMap<string, { mime: string; body: Buffer }>; rendered: string[] };

/** Export the canvas `shop`, whose wall holds one card per target; `seed` writes the targets. */
const exportWall = async (t: TestContext, targets: readonly string[], seed: (tmp: TmpRoot) => Promise<void>): Promise<Exported> => {
  const tmp = await useTmpRoot(t);
  const ctx = createFakeContext({ root: tmp.root });
  t.after(() => ctx.dispose());
  ctx.store = createDesignStore({ settings: ctx.settings, log: ctx.log, hub: ctx.hub, thumbnails: { peek: () => ({ state: 'unavailable', key: null }) } });
  await tmp.writeDesign('shop', {
    'design.json': { version: 1, kind: 'canvas', title: 'Shop', created: updated, updated, viewports: [LAPTOP], screens: design.screens, comments: [] },
    'screens/home.html': '<!doctype html><title>Home</title><h1>Home</h1>',
    'layout.json': { schema: LAYOUT_SCHEMA, notes: targets.map((target, index) => card(index + 1, target)) },
  });
  await seed(tmp);

  const out: Exported = { html: '', resources: new Map(), rendered: [] };
  const render: typeof renderArtboards = async (deps) => {
    for (const art of deps.plan) {
      out.rendered.push(art.file);
      const loaded = await deps.loadDocument(art.file);
      assert.ok(loaded.ok);
      if (art.file === '.dc/wall.html') {
        out.html = loaded.html;
        out.resources = new Map(deps.resources);
      }
      const inspected: InspectPage = {
        evaluate: async () => art.viewport.height,
        scrollTo: async () => undefined,
        capture: async (clip) => solidPng(Math.round((clip.width ?? art.viewport.width) * (art.scale ?? 1)), Math.round(clip.height * (art.scale ?? 1)), [40, 100, 200]),
        save: async () => '',
        forceState: async () => false,
        computedStyle: async () => null,
        animationFrames: async () => null,
      };
      await deps.inspect?.(inspected, art);
    }
    return { artboards: [], findings: [], notRendered: 0, stoppedBy: null, unavailable: false };
  };
  const jobs = ensureExportJobs(ctx, {
    downloadsDir: () => path.join(tmp.root, '.downloads'),
    browserPath: () => '/usr/bin/fake-chrome',
    exportProbe: () => null,
    launch: async () => ({ openBrowser: () => Promise.reject(new Error('The fake render never opens a browser.')), close: async () => undefined }),
    render,
  });
  let job = await jobs.start({ kind: 'wall', slug: 'shop' });
  for (let i = 0; i < 1200 && (job.state === 'queued' || job.state === 'running'); i += 1) {
    await new Promise((resolve) => setTimeout(resolve, 25));
    job = jobs.get(job.id);
  }
  assert.equal(job.state, 'done', JSON.stringify(job));
  return out;
};

/** The composed markup of the nth card. */
const cardHtml = (html: string, n: number): string => html.split('<div class="k"')[n]?.split('</div>')[0] ?? '';
const THUMB = solidPng(320, 200, [200, 60, 20]);
const withThumb = async (tmp: TmpRoot, slug: string, title: string, png: Buffer): Promise<void> => {
  await tmp.writeDesign(slug, page(title));
  await writeFile(path.join(tmp.root, slug, '.thumb.png'), png);
};

test('a card shows its target’s title and its thumbnail, served from memory; the target is never rendered', async (t) => {
  const got = await exportWall(t, ['gentle', 'gentle'], (tmp) => withThumb(tmp, 'gentle', 'Gentle page', THUMB));
  const first = cardHtml(got.html, 1);
  assert.match(first, /<b>Gentle page<\/b>/);
  const src = /<img src="([^"]+)" alt="">/.exec(first)?.[1] ?? '';
  assert.ok(src.startsWith(DOC), src);
  assert.deepEqual(got.resources.get(src)?.body, THUMB);
  assert.match(cardHtml(got.html, 2), new RegExp(`src="${src.replaceAll('.', '\\.')}"`), 'two cards on one design share the picture');
  assert.match(got.html, /img-src https:\/\/design\.invalid;/, 'the document keeps its policy');
  assert.ok(!got.html.includes('<script'), 'and holds no script');
  assert.deepEqual(got.rendered, ['screens/home.html', '.dc/wall.html']);
});

test('a missing target and an item that is no page or canvas say so', async (t) => {
  const got = await exportWall(t, ['gone-design', 'newer'], async (tmp) => {
    await tmp.writeDesign('newer', { 'artifact.json': { schema: 'design-chamber/artifact@1', type: 'hologram', title: 'Newer thing' } });
  });
  assert.match(cardHtml(got.html, 1), /<b>gone-design<\/b><span>This design isn’t there any more\.<\/span>/);
  // A newer build's item is headed with its title, as on the wall.
  assert.match(cardHtml(got.html, 2), /<b>Newer thing<\/b><span>A card can only show a page or a canvas\.<\/span>/);
  assert.ok(!got.html.includes('<img src='), 'no picture for either');
});

test('a card on a data page or a whiteboard is headed with the item’s title, as on the wall', async (t) => {
  const got = await exportWall(t, ['numbers', 'board'], async (tmp) => {
    await tmp.write('numbers/artifact.json', { schema: 'design-chamber/artifact@1', type: 'data', title: 'Weekly sales' });
    await tmp.write('board/artifact.json', { schema: 'design-chamber/artifact@1', type: 'whiteboard', title: '<b>Launch</b> plan' });
  });
  assert.match(cardHtml(got.html, 1), /<b>Weekly sales<\/b><span>A card can only show a page or a canvas\.<\/span>/);
  assert.match(cardHtml(got.html, 2), /<b>&lt;b&gt;Launch&lt;\/b&gt; plan<\/b>/);
  assert.ok(!got.html.includes('<img src='));
});

test('a title of markup is shown as text', async (t) => {
  const got = await exportWall(t, ['hostile'], (tmp) => withThumb(tmp, 'hostile', '"><img src=x onerror=alert(1)><script>', THUMB));
  assert.match(cardHtml(got.html, 1), /<b>&quot;&gt;&lt;img src=x onerror=alert\(1\)&gt;&lt;script&gt;<\/b>/);
  assert.ok(!got.html.includes('<img src=x') && !got.html.includes('<script'), got.html);
});

test('no thumbnail, or a file that is not one, leaves the title alone', async (t) => {
  const huge = Buffer.from(THUMB);
  huge.writeUInt32BE(20_000, 16); // its header claims 20,000 px wide
  const got = await exportWall(t, ['plain', 'huge', 'text', 'linked'], async (tmp) => {
    await tmp.writeDesign('plain', page('No picture'));
    await withThumb(tmp, 'huge', 'Too big', huge);
    await withThumb(tmp, 'text', 'Not a picture', Buffer.from('<svg onload=alert(1)>'));
    await tmp.writeDesign('linked', page('A link'));
    // A thumbnail that is a link is never read, though it leads to a good PNG. Windows needs rights to make one.
    await tmp.writeDesign('elsewhere', page('Elsewhere'));
    await writeFile(path.join(tmp.root, 'elsewhere', 'real.png'), THUMB);
    if (process.platform !== 'win32') await symlink(path.join(tmp.root, 'elsewhere', 'real.png'), path.join(tmp.root, 'linked', '.thumb.png'));
  });
  for (const [n, title] of [[1, 'No picture'], [2, 'Too big'], [3, 'Not a picture'], [4, 'A link']] as const) assert.match(cardHtml(got.html, n), new RegExp(`<b>${title}</b>$`));
  assert.equal([...got.resources.keys()].length, 1, 'only the board’s own picture');
});

test('a design folder that links out of the designs folder shows nothing of what is there', { skip: process.platform === 'win32' }, async (t) => {
  const outside = await mkdtemp(path.join(os.tmpdir(), 'dc-outside-'));
  t.after(() => rm(outside, { recursive: true, force: true }));
  await mkdir(path.join(outside, 'secret'));
  await writeFile(path.join(outside, 'secret', 'design.json'), JSON.stringify(page('Outside title')['design.json']));
  await writeFile(path.join(outside, 'secret', '.thumb.png'), THUMB);
  const got = await exportWall(t, ['away'], (tmp) => symlink(path.join(outside, 'secret'), path.join(tmp.root, 'away')));
  assert.ok(!got.html.includes('Outside title'), cardHtml(got.html, 1));
  assert.equal(got.resources.size, 1, 'only the board’s own picture');
});

test('a thumbnail past the byte cap is left out, and 50 different targets keep their own pictures', async (t) => {
  const targets = ['big', ...Array.from({ length: 49 }, (_, n) => `t${n}`)];
  const got = await exportWall(t, targets, async (tmp) => {
    await withThumb(tmp, 'big', 'Big', Buffer.concat([THUMB, Buffer.alloc(4 * 1024 * 1024)]));
    for (let n = 0; n < 49; n += 1) await withThumb(tmp, `t${n}`, `Card ${n}`, solidPng(320, 200, [n, 0, 0]));
  });
  assert.match(cardHtml(got.html, 1), /<b>Big<\/b>$/);
  for (let n = 0; n < 49; n += 1) {
    const src = /<img src="([^"]+)"/.exec(cardHtml(got.html, n + 2))?.[1] ?? '';
    assert.deepEqual(got.resources.get(src)?.body, solidPng(320, 200, [n, 0, 0]), `card ${n}`);
  }
});

test('the check picture names each card’s target over the boards', () => {
  const placed = placeWall(design, { schema: LAYOUT_SCHEMA, notes: [{ id: 'link-1', kind: 'link', wall: 'main', x: 0, y: 0, w: 1280, h: 800, target: 'gentle' }] });
  const plan = planArrangedWallPicture({ placed, viewports: [LAPTOP], sourceOf: () => ({ kind: 'not-checked' }) });
  assert.ok(!('error' in plan));
  const at = plan.items.findIndex((item) => item.kind === 'note' && item.prefix === 'LINK · ' && item.name === 'gentle');
  assert.ok(at >= 0 && plan.items.slice(at).every((item) => item.kind !== 'board'), 'after every board');
});
