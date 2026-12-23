// Hostile files through the import preview's model and the Sources panel's words (WP-D1e E2): names with markup and
// right-to-left overrides, a 1 MB cell, formula-looking cells, thousands of columns. What the panel draws is text
// (`h()` children and `textContent`); these check the words it is given are safe to show and that the preview stays
// bounded, and that the adding views never write markup.

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

import type { DatasetView } from '../../../src/shared/api.ts';
import { readSourceFile } from '../../../src/shared/data/read/source.ts';
import type { ReadTable } from '../../../src/shared/data/read/types.ts';
import { DATA_CELL_CHARS_MAX, DATA_COLUMNS_MAX } from '../../../src/shared/limits.ts';
import { acceptDataFile, addFailedLine, datasetTitleOf, NO_CHOICES, notAddedLine, pickOneFile, previewHead, previewView, PREVIEW_COLUMNS_SHOWN, progressLine, replaceFailedLine } from '../../../src/ui/model/data-import-model.ts';
import { addedLine, removedLine, sourceRow } from '../../../src/ui/model/data-sources-model.ts';
import { firstAskText } from '../../../src/ui/data/data-new.ts';

const utf8 = (text: string): Uint8Array => new TextEncoder().encode(text);
const read = async (text: string, name = 'hostile.csv'): Promise<ReadTable | string> => {
  const result = await readSourceFile([utf8(text)], { name });
  return result.ok ? result.table : result.refusal.message;
};

/** Bidi overrides and isolates, zero-width and other invisible marks. */
const INVISIBLE = /[​-‏‪-‮⁦-⁩﻿\u0000-\u001F]/u;
const HOSTILE_NAME = '<img src=x onerror=alert(1)>‮gnp.csv';

test('a hostile file name loses its invisible marks in every sentence the panel shows', () => {
  const sentences = [
    acceptDataFile('<b>x</b>‮xslx.xls', 10).ok ? '' : (acceptDataFile('<b>x</b>‮xslx.xls', 10) as { message: string }).message,
    addFailedLine(HOSTILE_NAME, 'No room.'),
    notAddedLine(HOSTILE_NAME, 'No room.'),
    replaceFailedLine(HOSTILE_NAME, 'No room.'),
    progressLine(HOSTILE_NAME, 0.5),
    addedLine(HOSTILE_NAME),
    datasetTitleOf(HOSTILE_NAME),
    firstAskText('', HOSTILE_NAME),
  ];
  for (const sentence of sentences) {
    assert.ok(sentence.length > 0);
    assert.doesNotMatch(sentence, INVISIBLE, `invisible mark left in: ${JSON.stringify(sentence)}`);
  }
  // The markup is kept as words: the panel puts it in as text, so it shows as written and never runs.
  assert.match(addedLine(HOSTILE_NAME), /<img src=x onerror=alert\(1\)>/);
});

test('a very long name is cut, not spilled', () => {
  const long = `${'a'.repeat(5000)}.csv`;
  assert.ok(progressLine(long, 1).length < 120);
  assert.ok(addedLine(long).length < 120);
});

test('a hostile source title and reason stay text in a Sources row', () => {
  const dataset = {
    id: 'evil',
    title: '<script>alert(1)</script>‮evil',
    kind: 'file',
    rows: 1,
    columns: 1,
    bytes: 1,
    status: 'unreadable',
    reason: '<b>bad</b> ‮reason',
    acceptedAt: null,
    by: null,
    source: { summary: '<i>x</i>', full: null, tool: null, link: null, file: { name: '‮vsc.evil', encoding: 'utf-8', delimiter: ',', sheet: null } },
    approval: 'none',
    certifiedIn: null,
    verified: null,
    loadedWith: null,
    badValues: 0,
    usedBy: [],
  } satisfies DatasetView;
  const row = sourceRow(dataset, { nowMs: Date.parse('2026-12-21T10:00:00Z'), phone: false });
  for (const text of [row.title, row.detail, row.problem ?? '', removedLine(dataset)]) assert.doesNotMatch(text, INVISIBLE, `invisible mark left in: ${JSON.stringify(text)}`);
});

test('formula-looking cells read as plain text, never as formulas', async () => {
  const table = await read('name,link\nAda,"=HYPERLINK(""http://evil.example"",""click"")"\nBob,+cmd|\' /C calc\'!A0\nCy,@SUM(1+1)\n');
  assert.ok(typeof table !== 'string', String(table));
  const view = previewView(table, NO_CHOICES, { format: 'delimited', complete: true });
  assert.equal(view.columns[1]?.type, 'text');
  assert.equal(view.rows[0]?.[1], '=HYPERLINK("http://evil.example","click")');
  assert.equal(view.rows[1]?.[1], "+cmd|' /C calc'!A0");
});

test('a 1 MB cell is read and shown bounded (cut to the cell limit or refused in plain words)', async () => {
  const result = await read(`name,notes\nAda,"${'x'.repeat(1024 * 1024)}"\n`);
  if (typeof result === 'string') {
    assert.ok(result.length < 400, 'a refusal is one plain sentence');
    assert.doesNotMatch(result, /xxxxxxxxxx/);
    return;
  }
  const view = previewView(result, NO_CHOICES, { format: 'delimited', complete: true });
  for (const row of view.rows) for (const cell of row) assert.ok((cell ?? '').length <= DATA_CELL_CHARS_MAX, `a cell of ${cell?.length} characters`);
});

test('thousands of columns: the preview shows at most its own number and counts the rest', async () => {
  const wide = 5000;
  const header = Array.from({ length: wide }, (_, i) => `c${i}`).join(',');
  const row = Array.from({ length: wide }, (_, i) => String(i)).join(',');
  const result = await read(`${header}\n${row}\n`);
  if (typeof result === 'string') {
    assert.match(result, new RegExp(String(DATA_COLUMNS_MAX).replace(/\B(?=(\d{3})+(?!\d))/g, ',?')), 'the refusal names the column limit');
    return;
  }
  const view = previewView(result, NO_CHOICES, { format: 'delimited', complete: true });
  assert.ok(view.columns.length <= PREVIEW_COLUMNS_SHOWN);
  assert.equal(view.columns.length + view.moreColumns, result.columns.length);
});

test('a header of markup and bidi marks reads as clean column names', async () => {
  const table = await read('"<img src=x onerror=alert(1)>","‮gnp.exe",ok\n1,2,3\n');
  assert.ok(typeof table !== 'string', String(table));
  const view = previewView(table, NO_CHOICES, { format: 'delimited', complete: true });
  for (const column of view.columns) assert.doesNotMatch(column.name, INVISIBLE);
  assert.equal(view.columns[0]?.name, '<img src=x onerror=alert(1)>');
});

test('the head cut never splits inside a quoted cell that holds a line break', () => {
  const text = `a,b\n${Array.from({ length: 400 }, (_, i) => `${i},"line one\nline two"`).join('\n')}\n`;
  const head = new TextDecoder().decode(previewHead(utf8(text), false));
  const quotes = (head.match(/"/g) ?? []).length;
  assert.equal(quotes % 2, 0, 'an even number of quotes: no row cut in half');
});

test('a drop of many files asks for one, whatever their names', () => {
  const one = pickOneFile([{ name: HOSTILE_NAME } as File, { name: 'b.csv' } as File]);
  assert.equal(one.kind, 'many');
  if (one.kind === 'many') assert.doesNotMatch(one.message, INVISIBLE);
});

test('the adding views write text only: no innerHTML, outerHTML, insertAdjacentHTML or document.write', () => {
  for (const file of ['src/ui/data/import-preview.ts', 'src/ui/data/data-new.ts', 'src/ui/data/sources-panel.ts', 'src/ui/data/data-upload.ts']) {
    const source = readFileSync(new URL(`../../../${file}`, import.meta.url), 'utf8');
    assert.doesNotMatch(source, /\.(innerHTML|outerHTML)\s*=|insertAdjacentHTML|document\.write|new Function|\beval\(/, file);
  }
});
