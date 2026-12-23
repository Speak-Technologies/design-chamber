// What a paste on the board becomes when the clipboard holds several kinds at once (QA round 2, finding 2): desktop
// Excel and LibreOffice put the cells as tab-separated text, as an HTML table and as a picture of the cells together.

import assert from 'node:assert/strict';
import { test } from 'node:test';

import type { BoardOp } from '../../../src/shared/board/schema.ts';
import { htmlTableGrid, notBroughtSentence, pasteChoice, retargetMedia } from '../../../src/ui/model/board/media/paste-plan.ts';

const EXCEL_HTML =
  '<html><head><style>td { mso-number-format: General; }</style></head><body><!--StartFragment--><table border=0>' +
  '<tr><td>Week</td><td>Visits</td></tr><tr><td>1</td><td align=right>1&nbsp;200</td></tr>' +
  '<tr><td colspan=2>Total &amp; more</td></tr></table><!--EndFragment--></body></html>';

test('an HTML table reads as rows of plain cell text: entities decoded, colspan kept as empty cells, style and comments ignored', () => {
  const grid = htmlTableGrid(EXCEL_HTML);
  assert.deepEqual(grid?.rows, [
    ['Week', 'Visits'],
    ['1', '1 200'],
    ['Total & more', ''],
  ]);
});

test('markup inside a cell never becomes markup: only its words are kept', () => {
  const grid = htmlTableGrid('<table><tr><th><b>Name</b></th><td><img src=x onerror="alert(1)">Ann<script>alert(2)</script></td></tr><tr><td>&#60;b&#62;</td><td>&#x41;</td></tr></table>');
  assert.deepEqual(grid?.rows, [
    ['Name', 'Ann'],
    ['<b>', 'A'],
  ]);
});

test('HTML without a table, or an empty one, is no table', () => {
  assert.equal(htmlTableGrid('<p>Just words</p><img src="a.png">'), null);
  assert.equal(htmlTableGrid('<table></table>'), null);
  assert.equal(htmlTableGrid(''), null);
});

test('an HTML table past the caps keeps what fits and says it cut', () => {
  const rows = Array.from({ length: 260 }, (_, n) => `<tr><td>${n}</td></tr>`).join('');
  const grid = htmlTableGrid(`<table>${rows}</table>`);
  assert.equal(grid?.rows.length, 200);
  assert.equal(grid?.cut, true);
});

test('spreadsheet cells with a picture of them: the cells win and make a table, the picture is left', () => {
  const tsv = pasteChoice({ plain: 'Week\tVisits\n1\t1200\n', html: '', files: 1 });
  assert.equal(tsv.kind, 'table');
  assert.deepEqual(tsv.kind === 'table' ? tsv.grid.rows : null, [['Week', 'Visits'], ['1', '1200']]);
  const html = pasteChoice({ plain: '', html: EXCEL_HTML, files: 1 });
  assert.equal(html.kind, 'table');
  assert.equal(html.kind === 'table' ? html.grid.rows.length : 0, 3);
});

test('a picture alone is a picture; plain words with a picture and no table markup is a picture too', () => {
  assert.deepEqual(pasteChoice({ plain: '', html: '', files: 1 }), { kind: 'files' });
  assert.deepEqual(pasteChoice({ plain: 'screenshot.png', html: '<img src="blob:x">', files: 1 }), { kind: 'files' });
});

test('one spreadsheet cell with its picture is pasted as text, never as a one-cell table or a picture', () => {
  assert.deepEqual(pasteChoice({ plain: 'Revenue\n', html: '<table><tr><td>Revenue</td></tr></table>', files: 1 }), { kind: 'text', text: 'Revenue' });
  // The HTML cell's words when the plain text is missing.
  assert.deepEqual(pasteChoice({ plain: '', html: '<table><tr><td>Revenue</td></tr></table>', files: 1 }), { kind: 'text', text: 'Revenue' });
});

test('without files the paste goes on as before (the text paste already makes tables of tab-separated text)', () => {
  assert.deepEqual(pasteChoice({ plain: 'hello', html: '', files: 0 }), { kind: 'other' });
  assert.deepEqual(pasteChoice({ plain: 'a\tb\n', html: '', files: 0 }), { kind: 'other' });
});

test('pasted pictures point at the files brought into this board; a file that could not come never names another', () => {
  const ops = [
    { op: 'add', page: 'p', item: { id: 'a', type: 'image', x: 0, y: 0, w: 10, h: 10, src: 'assets/sun.png' } },
    { op: 'add', page: 'p', item: { id: 'b', type: 'image', x: 0, y: 0, w: 10, h: 10, src: 'assets/sun.png' } },
    { op: 'add', page: 'p', item: { id: 'c', type: 'video', x: 0, y: 0, w: 10, h: 10, src: 'assets/gone.mp4' } },
    { op: 'add', page: 'p', item: { id: 'd', type: 'sticky', x: 0, y: 0, w: 10, h: 10, text: 'assets/sun.png' } },
  ] as const;
  const here = new Set(['assets/gone.mp4', 'assets/gone-2.mp4']);
  const out = retargetMedia(ops as unknown as BoardOp[], new Map([['assets/sun.png', 'assets/sun-2.png']]), new Set(['assets/gone.mp4']), (rel) => here.has(rel));
  const srcs = out.map((op) => (op.op === 'add' ? (op.item as { src?: unknown }).src ?? null : null));
  // Brought: the new name. Not brought, and this board has a file of that name: a name no file has, so it shows Missing.
  assert.deepEqual(srcs, ['assets/sun-2.png', 'assets/sun-2.png', 'assets/gone-3.mp4', null]);
  assert.equal((out[3] as unknown as { item: { text: string } }).item.text, 'assets/sun.png', 'only a picture’s or video’s file is changed');
});

test('the files a paste could not bring are named in one plain sentence', () => {
  assert.equal(notBroughtSentence([]), null);
  assert.equal(notBroughtSentence(['gone.png']), 'gone.png couldn’t be brought from the other board, so it shows as missing.');
  assert.equal(notBroughtSentence(['a.png', 'b.mp4']), 'a.png and b.mp4 couldn’t be brought from the other board, so they show as missing.');
  assert.equal(notBroughtSentence(['a.png', 'b.png', 'c.png', 'd.png', 'e.png']), 'a.png, b.png, c.png and 2 more files couldn’t be brought from the other board, so they show as missing.');
});
