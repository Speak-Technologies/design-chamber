// WP-W6 (documentation/specs/phase-4-whiteboard-technical.md AD-22): what a board export reads from the disk, and what
// an SVG picture may hold to go into an exported file. board.json is agent-written, so every name in it is hostile here:
// steps out of the folder, links, hard links to files elsewhere, caps, and pictures that carry script or point outside.

import assert from 'node:assert/strict';
import { link, mkdir, symlink, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { test, type TestContext } from 'node:test';

import { darkLook, lightLook } from '../../../src/shared/board/scene/look.ts';
import type { ScenePrim } from '../../../src/shared/board/scene/build.ts';
import type { BoardFile, BoardItem } from '../../../src/shared/board/schema.ts';
import { ApiError } from '../../../src/service/http.ts';
import { liveBoardFiles } from '../../../src/service/whiteboard/export/files.ts';
import { leftOutNotes, loadPictures, picturesOf } from '../../../src/service/whiteboard/export/pictures.ts';
import { fitScale, GONE, sheetCount, sheetsOf, snapshotsOf } from '../../../src/service/whiteboard/export/sheets.ts';
import { useTmpRoot } from '../../helpers/tmp-root.ts';
import { solidPng } from '../export/pptx-fixtures.ts';
import { sha256 } from './board-fixtures.ts';

const SECRET = 'a private file';

const folder = async (t: TestContext) => {
  const tmp = await useTmpRoot(t, 'dc-board-files-');
  const dir = path.join(tmp.root, 'ideas');
  const outside = path.join(tmp.root, 'outside');
  await mkdir(path.join(dir, 'assets'), { recursive: true });
  await mkdir(outside);
  await writeFile(path.join(outside, 'secret.png'), SECRET);
  return { dir, outside, files: liveBoardFiles(dir) };
};

test('only the board file, artifact.json and media names are read, and nothing outside the folder', async (t) => {
  const { dir, files } = await folder(t);
  await writeFile(path.join(dir, 'assets', 'a.png'), 'picture');
  await writeFile(path.join(dir, 'board.json'), '{}');
  await mkdir(path.join(dir, '.chamber'));
  await writeFile(path.join(dir, '.chamber', 'state.json'), SECRET);
  assert.equal((await files.read('board.json', 100)).kind, 'ok');
  assert.equal((await files.read('assets/a.png', 100)).kind, 'ok');
  assert.equal((await files.read('assets/none.png', 100)).kind, 'absent');
  for (const rel of ['../outside/secret.png', 'assets/../../outside/secret.png', path.join(dir, 'assets', 'a.png'), 'assets\\..\\x', '.chamber/state.json', 'assets/.hidden', 'notes.txt', 'assets/a\0.png', 'C:/x.png']) {
    assert.equal((await files.read(rel, 1_000)).kind, 'link', rel);
    assert.equal(await files.sha(rel), null, rel);
  }
  assert.equal((await files.read('assets/a.png', 6)).kind, 'too-large');
  assert.equal((await files.read('assets/a.png', Number.NaN)).kind, 'too-large');
});

test('a symlink is never followed: the file, a folder in the way, or assets itself', async (t) => {
  const { dir, outside, files } = await folder(t);
  await symlink(path.join(outside, 'secret.png'), path.join(dir, 'assets', 'a.png'));
  await symlink(outside, path.join(dir, 'assets', 'deep'), 'junction');
  assert.equal((await files.read('assets/a.png', 1_000)).kind, 'link');
  assert.equal((await files.read('assets/deep/secret.png', 1_000)).kind, 'link');
  const other = await folder(t);
  const board = path.join(other.dir, 'linked');
  await mkdir(board);
  await symlink(other.outside, path.join(board, 'assets'), 'junction');
  assert.equal((await liveBoardFiles(board).read('assets/secret.png', 1_000)).kind, 'link');
});

test('a hard link is taken only when every name of the file is the board\'s own', async (t) => {
  const { dir, outside, files } = await folder(t);
  // Shared with a file outside: refused, whatever else holds.
  await link(path.join(outside, 'secret.png'), path.join(dir, 'assets', 'theirs.png'));
  assert.equal((await files.read('assets/theirs.png', 1_000)).kind, 'link');
  assert.equal(await files.sha('assets/theirs.png'), null);
  // Shared with the stored version only (how a large picture is snapshotted): taken.
  const store = async (text: string): Promise<string> => {
    const sha = sha256(text);
    const objects = path.join(dir, '.versions', 'objects', sha.slice(0, 2));
    await mkdir(objects, { recursive: true });
    return path.join(objects, sha);
  };
  const own = path.join(dir, 'assets', 'own.png');
  await writeFile(own, 'mine');
  await link(own, await store('mine'));
  assert.equal((await files.read('assets/own.png', 1_000)).kind, 'ok');
  // Two assets linked to one stored version (what a restore makes): both taken.
  await link(own, path.join(dir, 'assets', 'own-2.png'));
  assert.equal((await files.read('assets/own.png', 1_000)).kind, 'ok');
  assert.equal((await files.read('assets/own-2.png', 1_000)).kind, 'ok');
  // The stored version cannot vouch for a file that is also outside.
  await link(own, path.join(outside, 'also.png'));
  assert.equal((await files.read('assets/own.png', 1_000)).kind, 'link');
  // Two names inside the board and no stored version: nobody made that but the agent, and it is refused.
  await writeFile(path.join(dir, 'assets', 'b.png'), 'two');
  await link(path.join(dir, 'assets', 'b.png'), path.join(dir, 'assets', 'c.png'));
  assert.equal((await files.read('assets/b.png', 1_000)).kind, 'link');
  // The board file itself, hard linked to something else.
  await link(path.join(outside, 'secret.png'), path.join(dir, 'board.json'));
  assert.equal((await files.read('board.json', 1_000)).kind, 'link');
});

const svg = (inner: string, open = ''): Buffer => Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" viewBox="0 0 10 10"${open}>${inner}</svg>`);

const boardOf = (items: BoardItem[], more: Partial<BoardFile['pages'][number]> = {}): BoardFile => ({ schema: 'design-chamber/board@1', pages: [{ id: 'pg_1', title: 'One', items, ...more }] }) as BoardFile;
const picture = (id: string, src: string, x = 0): BoardItem => ({ id, type: 'image', x, y: 0, w: 100, h: 100, src }) as BoardItem;

test('pictures are told by their bytes, capped together, and counted once per place in an SVG file', async (t) => {
  const { dir, files } = await folder(t);
  const png = solidPng(4, 4, [1, 2, 3]);
  await writeFile(path.join(dir, 'assets', 'a.png'), png);
  await writeFile(path.join(dir, 'assets', 'fake.png'), '<html><script>alert(1)</script></html>');
  await writeFile(path.join(dir, 'assets', 'evil.svg'), svg('<script>alert(1)</script>'));
  const sheets = sheetsOf(boardOf([picture('a', 'assets/a.png'), picture('b', 'assets/a.png', 200), picture('c', 'assets/fake.png', 400), picture('d', 'assets/evil.svg', 600)]), { scope: 'pages' }, lightLook, { bySection: false });
  const wanted = picturesOf(sheets.map((sheet) => sheet.scene));
  assert.deepEqual(wanted.map((one) => [one.rel, one.uses]), [['assets/a.png', 2], ['assets/fake.png', 1], ['assets/evil.svg', 1]]);
  const load = (as: 'served' | 'inline', bytesMax: number) => loadPictures(files, wanted, { as, bytesMax, stop: () => undefined });
  const inline = await load('inline', 10_000);
  // Nobody to draw it: an SVG picture is left out and counted, never put in as it is.
  assert.equal(inline.assets.has('assets/evil.svg'), false);
  assert.match(inline.assets.get('assets/a.png') ?? '', /^data:image\/png;base64,/);
  assert.deepEqual(inline.leftOut, { missing: 1, tooMuch: 0, undrawn: 1, noPoster: 0, parts: 0 });
  assert.deepEqual(leftOutNotes(inline.leftOut), ["1 picture or video couldn't be read, so it shows as a grey box. Run Check to see which.", "1 SVG picture couldn't be drawn, so it shows as a grey box."]);
  // One copy fits, two do not: the SVG file writes it twice, the browser is served it once.
  assert.equal((await load('inline', png.length * 2 - 1)).leftOut.tooMuch, 1);
  const served = await load('served', 10_000);
  assert.deepEqual([...served.resources.keys()], ['https://design.invalid/board/1', 'https://design.invalid/board/2']);
  assert.equal(served.leftOut.tooMuch, 0);
  assert.equal((await load('served', png.length)).assets.has('assets/a.png'), true);
});

const NOTE = (id: string, x: number, y: number, more: Record<string, unknown> = {}): BoardItem => ({ id, type: 'sticky', x, y, w: 200, h: 200, text: id, ...more }) as BoardItem;

test('sheets: a page with its margin, one per section for the PDF, a section with what meets it, a selection with its lines', () => {
  const board = boardOf([
    { id: 's1', type: 'section', x: 0, y: 0, w: 600, h: 400, title: 'First' },
    { id: 's2', type: 'section', x: 1000, y: 0, w: 600, h: 400, title: 'Second' },
    NOTE('n1', 50, 100, { in: 's1' }),
    NOTE('n2', 1050, 100, { in: 's2' }),
    NOTE('far', 5_000, 5_000),
    { id: 'line', type: 'connector', from: { item: 'n1' }, to: { item: 'n2' } },
  ] as BoardItem[]);
  const [page] = sheetsOf(board, { scope: 'page', page: 'pg_1' }, lightLook, { bySection: false });
  assert.ok(page !== undefined && page.region.x <= -80 && page.region.x + page.region.w >= 5_280);
  const steps = sheetsOf(board, { scope: 'pages' }, lightLook, { bySection: true });
  assert.deepEqual(steps.map((sheet) => sheet.title), ['First', 'Second']);
  assert.equal(sheetCount(board, { scope: 'pages' }, { bySection: true }), 2);
  assert.deepEqual(steps[0]?.scene.items.map((node) => node.id).sort(), ['line', 'n1', 's1']);
  const pick = (ids: string[]) => sheetsOf(board, { scope: 'selection', page: 'pg_1', ids }, lightLook, { bySection: false })[0]?.scene.items.map((node) => node.id).sort();
  assert.deepEqual(pick(['s1']), ['n1', 's1']);
  assert.deepEqual(pick(['s1', 's2']), ['line', 'n1', 'n2', 's1', 's2']);
  assert.deepEqual(pick(['far', 'gone']), ['far']);
  const gone = (what: Parameters<typeof sheetsOf>[1], message: string): void => {
    for (const run of [() => sheetsOf(board, what, lightLook, { bySection: false }), () => sheetCount(board, what, { bySection: false })]) assert.throws(run, (error: unknown) => error instanceof ApiError && error.code === 'not-found' && error.message === message);
  };
  gone({ scope: 'page', page: 'pg_2' }, GONE.page);
  gone({ scope: 'section', page: 'pg_1', section: 'n1' }, GONE.section);
  gone({ scope: 'selection', page: 'pg_1', ids: ['nope'] }, GONE.selection);
});

test('a mind map is drawn with its topics, not as a stand-in, and a line to it ends at its real edge', () => {
  const map = { id: 'm', type: 'mindmap', x: 0, y: 0, layout: 'right', root: { id: 'r', text: 'Main', children: [{ id: 'c1', text: 'Child one' }, { id: 'c2', text: 'Child two' }] } };
  const board = boardOf([map, NOTE('n', 1_500, 0), { id: 'line', type: 'connector', route: 'straight', from: { item: 'n', side: 'left' }, to: { item: 'm', side: 'right' }, heads: { end: 'none' } }] as unknown as BoardItem[]);
  for (const look of [lightLook, darkLook]) {
    const [sheet] = sheetsOf(board, { scope: 'page', page: 'pg_1' }, look, { bySection: false });
    const node = sheet?.scene.items.find((one) => one.id === 'm');
    assert.ok(node !== undefined && sheet !== undefined);
    const kinds = new Set(node.prims.map((prim: ScenePrim) => prim.kind));
    assert.equal(kinds.has('placeholder'), false);
    assert.ok(kinds.has('text'));
    assert.ok(sheet.boxes.has('c1'));
    const line = sheet.scene.items.find((one) => one.id === 'line');
    const right = node.box.x + node.box.w;
    assert.ok(line !== undefined && Math.abs(line.bounds.x - right) < 12, `the line starts at ${line?.bounds.x}, the map ends at ${right}`);
  }
});

test('a section exports at exactly its own size, so an Instagram post size comes out exact', () => {
  const board = boardOf([
    { id: 'post', type: 'section', x: 40.5, y: -20, w: 1080, h: 1350, title: 'Post' },
    { id: 'half', type: 'section', x: 2_000, y: 0, w: 540, h: 675, title: 'Half size' },
  ] as BoardItem[]);
  for (const bySection of [true, false]) {
    const [sheet] = sheetsOf(board, { scope: 'section', page: 'pg_1', section: 'post' }, lightLook, { bySection });
    assert.deepEqual(sheet?.region, { x: 40.5, y: -20, w: 1080, h: 1350 });
  }
  const caps = { side: 16_384, pixels: 64_000_000 };
  const steps = sheetsOf(board, { scope: 'page', page: 'pg_1' }, lightLook, { bySection: true });
  assert.deepEqual(steps.map((sheet) => [fitScale(sheet.region, 1, caps).width, fitScale(sheet.region, 1, caps).height]), [[1080, 1350], [540, 675]]);
  assert.deepEqual(fitScale(steps[1]?.region ?? { w: 0, h: 0 }, 2, caps), { scale: 2, width: 1080, height: 1350 });
});

test('fitScale keeps every picture within the caps, for any shape', () => {
  const caps = { side: 16_384, pixels: 64_000_000 };
  for (const [w, h, wanted] of [[100, 100, 4], [5_000, 4_000, 4], [200_000, 1, 2], [1, 200_000, 4], [400_000, 400_000, 1], [8_001, 7_999, 1]] as const) {
    const fit = fitScale({ w, h }, wanted, caps);
    assert.ok(fit.width <= caps.side && fit.height <= caps.side && fit.width * fit.height <= caps.pixels && fit.width >= 1 && fit.height >= 1, JSON.stringify({ w, h, fit }));
    assert.ok(fit.scale <= wanted);
  }
  assert.deepEqual(fitScale({ w: 100, h: 50 }, 2, caps), { scale: 2, width: 200, height: 100 });
});

test('an SVG picture for an SVG file goes to the drawer at its largest size, and only its PNG comes back', async (t) => {
  const { dir, files } = await folder(t);
  await writeFile(path.join(dir, 'assets', 'v.svg'), svg('<rect width="10" height="10"/>'));
  await writeFile(path.join(dir, 'assets', 'shot.svg'), svg('<circle r="4"/>'));
  const half = { ...picture('b', 'assets/v.svg', 200), w: 300, h: 60, crop: { x: 0, y: 0, w: 0.5, h: 1 } } as BoardItem;
  const board = boardOf([picture('a', 'assets/v.svg'), half, { id: 'e', type: 'embed', x: 0, y: 300, w: 320, h: 200, src: 'embeds/x/index.html', snapshot: 'assets/shot.svg' } as BoardItem]);
  const sheets = sheetsOf(board, { scope: 'pages' }, lightLook, { bySection: false });
  const wanted = picturesOf(sheets.map((sheet) => sheet.scene), snapshotsOf(board));
  assert.deepEqual(wanted.map(({ rel, kind, uses, size }) => [rel, kind, uses, size.w, size.h]), [['assets/v.svg', 'image', 2, 600, 100], ['assets/shot.svg', 'snapshot', 1, 320, 200]]);
  const png = solidPng(4, 4, [1, 2, 3]);
  const asked: string[] = [];
  const load = (bytesMax: number) => loadPictures(files, wanted, { as: 'inline', bytesMax, stop: () => undefined, drawSvg: async (pictures) => {
    asked.push(...pictures.map((one) => one.rel));
    return new Map([['assets/v.svg', async () => png]]);
  } });
  const out = await load(10_000);
  assert.deepEqual(asked, ['assets/v.svg', 'assets/shot.svg']);
  assert.deepEqual([...out.assets], [['assets/v.svg', `data:image/png;base64,${png.toString('base64')}`]]);
  // The embed's own picture not drawn: it keeps its labelled box, so nothing is counted.
  assert.equal(out.leftOut.undrawn, 0);
  assert.equal((await load(png.length * 2 - 1)).leftOut.tooMuch, 1, 'the drawn PNG counts once per place');
});
