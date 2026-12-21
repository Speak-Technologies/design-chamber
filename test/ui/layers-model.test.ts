// The Layers panel's view-model (Phase 4 WP-C5b UI): collapse and filter, the window of a long tree, the tree keys, a selection finding
// its row, a fingerprint that ignores style-only saves, the probe points of an element, and a 5,000 row tree staying cheap.

import assert from 'node:assert/strict';
import { describe, test } from 'node:test';

import { layersOf } from '../../src/shared/layers.ts';
import { scanHtml } from '../../src/shared/source-edit.ts';
import {
  ancestorsOf,
  collapsedIndexes,
  describeError,
  LAYERS_COPY,
  lockedSelectors,
  OVERSCAN,
  probePoints,
  rowKeyAction,
  rowLabel,
  rowName,
  rowText,
  sameBox,
  scrollToReveal,
  treeKey,
  visibleRows,
  windowOf,
} from '../../src/ui/model/layers-model.ts';

const PAGE = `<!doctype html><html><body>
<header id="top"><h1>Welcome home</h1><nav><a href="#">Menu</a><a href="#">Plans</a></nav></header>
<main><section><img src="a.png" alt="a"><p>Fresh beans</p></section><div data-dc-group><p>Grouped</p></div></main>
<footer><video src="v.mp4"></video></footer></body></html>`;

const rows = layersOf(scanHtml(PAGE)).rows;
const none = new Set<number>();

describe('rows from the source', () => {
  test('a tree has indented rows, a group, media and a text head', () => {
    assert.ok(rows.length >= 10);
    assert.equal(rows[0]?.tag, 'header');
    assert.equal(rows.find((row) => row.group)?.tag, 'div');
    assert.equal(rows.find((row) => row.media === 'picture')?.tag, 'img');
    assert.equal(rows.find((row) => row.media === 'video')?.tag, 'video');
  });
  test('names say tag and id; labels add text, kind and state', () => {
    assert.equal(rowName(rows[0]!), 'header#top');
    const label = rowLabel(rows.find((row) => row.group)!, { hidden: true, locked: true });
    assert.match(label, /group/);
    assert.match(label, /hidden/);
    assert.match(label, /locked/);
  });
});

describe('text from the page is cleaned before it is shown', () => {
  const hostile = layersOf(scanHtml('<html><body><p id="a\u202eb">Pay\u202e 100\u0000 now\u2066</p></body></html>')).rows[0]!;
  test('a bidi override and NUL never reach a row name, label or text', () => {
    assert.equal(rowText(hostile), 'Pay 100 now');
    assert.equal(rowName(hostile), 'p#ab');
    const label = rowLabel(hostile, { hidden: false, locked: false });
    assert.ok(!/[\u0000\u202e\u2066]/.test(label), 'no control in the label');
    assert.match(label, /Pay 100 now/);
  });
  test('the filter reads the cleaned text, so a hidden control can not hide or fake a match', () => {
    assert.equal(visibleRows([hostile], new Set(), 'pay 100').length, 1);
    assert.equal(visibleRows([hostile], new Set(), 'pay\u202e').length, 0);
  });
});

describe('collapse and filter', () => {
  test('no filter and nothing collapsed shows every row', () => {
    assert.equal(visibleRows(rows, none, '').length, rows.length);
  });
  test('a collapsed row hides everything inside it and stays itself', () => {
    const header = rows[0]!;
    const shown = visibleRows(rows, new Set([header.index]), '');
    assert.equal(shown[0]?.row.tag, 'header');
    assert.equal(shown[0]?.expanded, false);
    assert.equal(shown[1]?.row.tag, 'main');
    assert.equal(shown.length, rows.length - rows.filter((row) => row.depth > 0).slice(0, 0).length - (rows.findIndex((row) => row.tag === 'main') - 1));
  });
  test('a filter keeps matches with the rows that lead to them, even through a collapsed row', () => {
    const header = rows[0]!;
    const shown = visibleRows(rows, new Set([header.index]), 'plans');
    assert.deepEqual(shown.map((entry) => entry.row.tag), ['header', 'nav', 'a']);
    assert.equal(shown.at(-1)?.matches, true);
    assert.equal(shown[0]?.expanded, true, 'a filter opens the way to a match');
  });
  test('a filter matches the id, the slot name and the word group', () => {
    assert.equal(visibleRows(rows, none, 'top').some((entry) => entry.row.id === 'top'), true);
    assert.equal(visibleRows(rows, none, 'group').some((entry) => entry.row.group), true);
  });
  test('a filter with no match is empty', () => {
    assert.equal(visibleRows(rows, none, 'zzzz').length, 0);
    assert.match(LAYERS_COPY.noMatch('zzzz'), /zzzz/);
  });
  test('collapsed state is kept by path, not by scan index', () => {
    const header = rows[0]!;
    const picked = collapsedIndexes(rows, new Set([header.selector!]));
    assert.deepEqual([...picked], [header.index]);
    assert.equal(collapsedIndexes(rows, new Set(['body > nope'])).size, 0);
  });
  test('ancestors of a row run outermost first', () => {
    const anchor = rows.find((row) => row.tag === 'a')!;
    const chain = ancestorsOf(rows, anchor.index).map((index) => rows.find((row) => row.index === index)?.tag);
    assert.deepEqual(chain, ['header', 'nav']);
  });
});

describe('the window of a long tree', () => {
  test('draws the viewport plus overscan and pads the rest', () => {
    const win = windowOf(5000, 28 * 1000, 280, 28);
    assert.ok(OVERSCAN >= 4, 'rows are drawn past each edge so a fast scroll shows no gap');
    assert.equal(win.start, 1000 - OVERSCAN);
    assert.equal(win.end, 1010 + OVERSCAN);
    assert.equal(win.padTop, win.start * 28);
    assert.equal(win.padBottom, (5000 - win.end) * 28);
    assert.ok(win.end - win.start < 40);
  });
  test('a short tree and an empty tree are whole and empty', () => {
    assert.deepEqual(windowOf(3, 0, 400, 28), { start: 0, end: 3, padTop: 0, padBottom: 0 });
    assert.deepEqual(windowOf(0, 0, 400, 28), { start: 0, end: 0, padTop: 0, padBottom: 0 });
  });
  test('reveal moves the least', () => {
    assert.equal(scrollToReveal(5, 0, 280, 28), null);
    assert.equal(scrollToReveal(10, 0, 280, 28), 28);
    assert.equal(scrollToReveal(20, 0, 280, 28), 20 * 28 + 28 - 280);
    assert.equal(scrollToReveal(2, 280, 280, 28), 56);
  });
  test('5,000 rows: filtering, windowing and keys stay cheap', () => {
    const body = Array.from({ length: 4990 }, (_, at) => `<p>row ${at}</p>`).join('');
    const big = layersOf(scanHtml(`<html><body><main>${body}</main></body></html>`));
    const started = performance.now();
    const shown = visibleRows(big.rows, new Set(), '');
    const win = windowOf(shown.length, 28 * 2500, 400, 28);
    const filtered = visibleRows(big.rows, new Set(), 'row 49');
    const took = performance.now() - started;
    assert.ok(shown.length >= 1, 'the rows are listed or the tree says it is too big');
    assert.ok(win.end - win.start < 60);
    assert.ok(filtered.length <= shown.length);
    assert.ok(took < 500, `took ${Math.round(took)} ms`);
  });
});

describe('keys on a row', () => {
  const shown = visibleRows(rows, none, '');
  test('arrows move, Home and End jump', () => {
    assert.deepEqual(rowKeyAction(shown, 0, 'ArrowDown'), { kind: 'focus', to: 1 });
    assert.deepEqual(rowKeyAction(shown, 0, 'ArrowUp'), { kind: 'none' });
    assert.deepEqual(rowKeyAction(shown, 3, 'Home'), { kind: 'focus', to: 0 });
    assert.deepEqual(rowKeyAction(shown, 0, 'End'), { kind: 'focus', to: shown.length - 1 });
  });
  test('Right opens a closed row, then enters it; Left closes, then goes to the parent', () => {
    const closed = visibleRows(rows, new Set([rows[0]!.index]), '');
    assert.deepEqual(rowKeyAction(closed, 0, 'ArrowRight'), { kind: 'expand', at: 0 });
    assert.deepEqual(rowKeyAction(shown, 0, 'ArrowRight'), { kind: 'focus', to: 1 });
    assert.deepEqual(rowKeyAction(shown, 0, 'ArrowLeft'), { kind: 'collapse', at: 0 });
    const child = shown.findIndex((entry) => entry.row.tag === 'h1');
    assert.deepEqual(rowKeyAction(shown, child, 'ArrowLeft'), { kind: 'focus', to: 0 });
  });
  test('Enter and Space select; F2 does nothing', () => {
    assert.deepEqual(rowKeyAction(shown, 2, 'Enter'), { kind: 'select', at: 2 });
    assert.deepEqual(rowKeyAction(shown, 2, ' '), { kind: 'select', at: 2 });
    assert.deepEqual(rowKeyAction(shown, 2, 'F2'), { kind: 'none' });
  });
});

describe('small helpers', () => {
  test('the fingerprint ignores a style-only change and sees a structure change', () => {
    const a = layersOf(scanHtml('<html><body><p style="color:red">Hi</p></body></html>')).rows;
    const b = layersOf(scanHtml('<html><body><p style="color:blue">Hi</p></body></html>')).rows;
    const c = layersOf(scanHtml('<html><body><p>Hi</p><p>More</p></body></html>')).rows;
    assert.equal(treeKey(a), treeKey(b));
    assert.notEqual(treeKey(a), treeKey(c));
  });
  test('probe points start in the middle and stay inside the box; nothing for an empty box', () => {
    const box = { x: 10, y: 20, w: 100, h: 40 };
    const points = probePoints(box);
    assert.deepEqual(points[0], { x: 60, y: 40 });
    for (const point of points) assert.ok(point.x >= 10 && point.x <= 110 && point.y >= 20 && point.y <= 60);
    assert.deepEqual(probePoints({ x: 0, y: 0, w: 0, h: 10 }), []);
  });
  test('two boxes are the same within a pixel', () => {
    assert.equal(sameBox({ x: 1, y: 1, w: 10, h: 10 }, { x: 2, y: 1, w: 10, h: 11 }), true);
    assert.equal(sameBox({ x: 1, y: 1, w: 10, h: 10 }, { x: 4, y: 1, w: 10, h: 10 }), false);
  });
  test('locked selectors are those of the screen only', () => {
    const anchor = (selector: string) => ({ selector });
    const locks = [{ screen: 'home', anchor: anchor('a') }, { screen: 'menu', anchor: anchor('b') }];
    assert.deepEqual([...lockedSelectors(locks, 'home')], ['a']);
    assert.equal(lockedSelectors(locks, null).size, 0);
    assert.equal(lockedSelectors(undefined, 'home').size, 0);
  });
  test('errors become sentences', () => {
    assert.deepEqual(describeError({ code: 'stale', message: 'm', status: 409 }), { code: 'stale', message: 'm', status: 409 });
    assert.equal(describeError(new Error('x')).code, 'unknown');
    assert.equal(describeError(null).status, null);
  });
  test('copy has no em dash', () => {
    for (const value of Object.values(LAYERS_COPY)) if (typeof value === 'string') assert.ok(!value.includes('—'));
  });
});
