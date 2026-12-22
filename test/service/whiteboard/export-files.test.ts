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
import { isInertSvg } from '../../../src/service/whiteboard/export/inert-svg.ts';
import { leftOutNotes, loadPictures, picturesOf } from '../../../src/service/whiteboard/export/pictures.ts';
import { fitScale, GONE, sheetCount, sheetsOf } from '../../../src/service/whiteboard/export/sheets.ts';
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

test('isInertSvg: a plain picture passes; anything that runs, loads or could hide either is refused', () => {
  for (const ok of [
    svg('<rect width="10" height="10" fill="#f00"/>'),
    svg('<defs><linearGradient id="g"><stop offset="0"/></linearGradient></defs><rect fill="url(#g)" width="5" height="5"/><use href="#g"/><use xlink:href="#g"/>'),
    svg('<style>.a{fill:url("#g")}</style><image href="data:image/png;base64,AAAA"/>'),
    svg('<text>onions = good</text>'),
  ]) assert.equal(isInertSvg(ok), true, ok.toString());
  for (const bad of [
    svg('<script>alert(1)</script>'),
    svg('<svg:script xmlns:svg="http://www.w3.org/2000/svg">alert(1)</svg:script>'),
    svg('', ' onload="alert(1)"'),
    svg('<rect\nonclick=alert(1) />'),
    svg('<rect x="1"onclick="alert(1)"/>'),
    svg('<foreignObject><p>hi</p></foreignObject>'),
    svg('<a href="https://evil.example"><rect/></a>'),
    svg('<a xlink:href=\'javascript:alert(1)\'><rect/></a>'),
    svg('<image href="https://evil.example/x.png"/>'),
    svg('<image href="file:///etc/passwd"/>'),
    svg('<image href="data:image/svg+xml;base64,AAAA"/>'),
    svg('<use href="other.svg#x"/>'),
    svg('<rect fill="url(https://evil.example/x)"/>'),
    svg('<rect style="fill:url(&quot;https://evil.example&quot;)"/>'),
    svg('<style>@import "https://evil.example/a.css";</style>'),
    svg('<style>.a{background:\\75rl(https://evil.example)}</style>'),
    svg('<style>.a{background:u&#114;l(https://evil.example)}</style>'),
    svg('<a h&#114;ef="x"/><image href="&#104;ttps://evil.example"/>'),
    svg('<set attributeName="href" to="javascript:alert(1)"/>'),
    svg('<animate attributeName="xlink:href" values="https://evil.example"/>'),
    svg('<style>@&#92;import &quot;x&quot;;</style>'),
    svg('<x:p xmlns:x="http://www.w3.org/1999&#x2f;xhtml"/>'),
    svg('<g xml:base="https://evil.example/"><use href="#x"/></g>'),
    svg('<style>.a{fill:src("https://evil.example/x")}</style>'),
    svg('<style>.a{fill:image-set("https://evil.example/x" 1x)}</style>'),
    Buffer.from('<!DOCTYPE svg [<!ENTITY x "y">]><svg xmlns="http://www.w3.org/2000/svg"/>'),
    Buffer.from('<?xml-stylesheet href="https://evil.example/a.css"?><svg xmlns="http://www.w3.org/2000/svg"/>'),
    Buffer.from('\ufeff<svg xmlns="http://www.w3.org/2000/svg"><script/></svg>', 'utf16le'),
  ]) assert.equal(isInertSvg(bad), false, bad.toString());
});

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
  assert.match(inline.assets.get('assets/a.png') ?? '', /^data:image\/png;base64,/);
  assert.deepEqual(inline.leftOut, { missing: 1, tooMuch: 0, unsafe: 1, noPoster: 0 });
  assert.equal(leftOutNotes(inline.leftOut).length, 2);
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

test('fitScale keeps every picture within the caps, for any shape', () => {
  const caps = { side: 16_384, pixels: 64_000_000 };
  for (const [w, h, wanted] of [[100, 100, 4], [5_000, 4_000, 4], [200_000, 1, 2], [1, 200_000, 4], [400_000, 400_000, 1], [8_001, 7_999, 1]] as const) {
    const fit = fitScale({ w, h }, wanted, caps);
    assert.ok(fit.width <= caps.side && fit.height <= caps.side && fit.width * fit.height <= caps.pixels && fit.width >= 1 && fit.height >= 1, JSON.stringify({ w, h, fit }));
    assert.ok(fit.scale <= wanted);
  }
  assert.deepEqual(fitScale({ w: 100, h: 50 }, 2, caps), { scale: 2, width: 200, height: 100 });
});

// ---- QA (qa-tester): each of these made a request in Chrome when the picture was opened on its own ----

for (const [name, body] of [
  ['a CSS escape in @import', '<style>@\\import "http://127.0.0.1:9/a";</style>'],
  ['a CSS escape in url()', '<style>rect{fill:u\\rl(http://127.0.0.1:9/a)}</style>'],
  ['an XHTML video poster', '<h:video xmlns:h="http://www.w3.org/1999/xhtml" poster="http://127.0.0.1:9/a"/>'],
  ['an XHTML srcset', '<h:img xmlns:h="http://www.w3.org/1999/xhtml" srcset="http://127.0.0.1:9/a 1x"/>'],
  ['an XHTML refresh', '<h:meta xmlns:h="http://www.w3.org/1999/xhtml" http-equiv="refresh" content="0;url=http://127.0.0.1:9/a"/>'],
] as const) test(`QA: isInertSvg refuses ${name}`, () => {
  assert.equal(isInertSvg(Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="9" height="9">${body}<rect width="9" height="9"/></svg>`)), false);
});

// ---- QA round 2: each of these made a request (or ran its script) in Chrome when the picture was opened on its own ----

const LOADS = 'http://127.0.0.1:9/a';
for (const [name, body] of [
  ['@import split by CDATA', `<style>@im<![CDATA[port "${LOADS}";]]></style>`],
  ['@import split at the end of CDATA', `<style><![CDATA[@im]]>port "${LOADS}";</style>`],
  ['@import split by a comment', `<style>@im<!-- -->port "${LOADS}";</style>`],
  ['@import split by a processing instruction', `<style>@im<?x y?>port "${LOADS}";</style>`],
  ['@import split by an element', `<style>@im<g/>port "${LOADS}";</style>`],
  ['url() split by a comment', `<style>rect{fill:u<!-- -->rl(${LOADS}#a)}</style>`],
  ['a link with a prefix outside ASCII', `<image xmlns:é="http://www.w3.org/1999/xlink" width="9" height="9" é:href="${LOADS}"/>`],
  ['a script with a prefix outside ASCII', `<é:script xmlns:é="http://www.w3.org/2000/svg">fetch("${LOADS}")</é:script>`],
  ['an animated link with a prefix outside ASCII', `<image xmlns:é="http://www.w3.org/1999/xlink" width="9" height="9"><set attributeName="é:href" to="${LOADS}"/></image>`],
  ['a link hidden behind a harmless one in another value', `<image width="9" height="9" class=" href='#" href="${LOADS}" id=''/>`],
  ['a url() hidden behind a harmless one in a comment', `<style>/*url(#*/rect{fill:url(${LOADS}#a)}</style>`],
] as const) test(`QA: isInertSvg refuses ${name}`, () => {
  assert.equal(isInertSvg(Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="9" height="9">${body}<rect width="9" height="9"/></svg>`)), false);
});

test('QA: isInertSvg takes ordinary pictures (Illustrator, CorelDRAW, Inkscape and Figma shapes)', () => {
  for (const inner of [
    '<style type="text/css">.st0{fill:#fff}.st1{fill:url(#g)}</style><path class="st0" d="M0 0h9"/>',
    '<defs><style type="text/css"><![CDATA[ .fil0 {fill:#E31E24} ]]></style></defs><path class="fil0" d="M0 0h9"/>',
    '<!-- Created with Inkscape --><metadata><r:RDF xmlns:r="http://www.w3.org/1999/02/22-rdf-syntax-ns#"/></metadata><style id="s"></style><g/>',
    '<g clip-path="url(#c)"><use xlink:href="#p"/></g><image xlink:href="data:image/png;base64,iVBORw0KGgo="/>',
  ]) assert.equal(isInertSvg(Buffer.from(`<?xml version="1.0" encoding="UTF-8"?><svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink">${inner}</svg>`)), true, inner);
});
