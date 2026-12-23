// WP-W6 (documentation/specs/phase-4-whiteboard-technical.md AD-22): the Present sequence and the bundled templates.

import assert from 'node:assert/strict';
import { test } from 'node:test';

import { boardFindings, boardModel, lineIndexOf } from '../../../src/shared/board/check-rules.ts';
import { BOARD_FRAGMENT_SCHEMA, parseBoard, parseFragment } from '../../../src/shared/board/parse.ts';
import { boardPresentSequence, placedPage } from '../../../src/shared/board/present.ts';
import { darkLook, lightLook } from '../../../src/shared/board/scene/look.ts';
import type { BoardFile, BoardItem, BoardPage } from '../../../src/shared/board/schema.ts';
import { BLANK_TEMPLATE_ID, BOARD_TEMPLATES, countFragmentItems } from '../../../src/shared/board/templates/index.ts';

const sec = (id: string, x: number, y: number, more: Record<string, unknown> = {}): BoardItem => ({ id, type: 'section', x, y, w: 400, h: 300, title: `Title ${id}`, ...more });
const boardOf = (page: Partial<BoardPage>): BoardFile => ({ schema: 'design-chamber/board@1', pages: [{ id: 'pg_1', title: 'First page', items: [], ...page }] }) as BoardFile;
const idsOf = (board: BoardFile, page = 'pg_1') => boardPresentSequence(board, page).map((step) => step.section);

test('a page without sections is one step, the whole page; an unknown page has none', () => {
  const board = boardOf({ items: [{ id: 'st', type: 'sticky', x: 0, y: 0, w: 200, h: 200, text: 'Hi' }] });
  assert.deepEqual(boardPresentSequence(board, 'pg_1'), [{ page: 'pg_1', section: null, title: 'First page', box: null }]);
  assert.deepEqual(boardPresentSequence(board, 'pg_9'), []);
});

test('sections go in reading order: rows top to bottom, each left to right', () => {
  const board = boardOf({ items: [sec('d', 500, 420), sec('b', 500, 10), sec('c', 0, 400), sec('a', 0, 0)] });
  assert.deepEqual(idsOf(board), ['a', 'b', 'c', 'd']);
  assert.deepEqual(boardPresentSequence(board, 'pg_1')[1], { page: 'pg_1', section: 'b', title: 'Title b', box: { x: 500, y: 10, w: 400, h: 300 } });
});

test('the page order wins; ids that are gone, not sections or repeated are skipped; a section it does not name follows', () => {
  const items = [sec('a', 0, 0), sec('b', 500, 0), sec('c', 1000, 0), { id: 'st', type: 'sticky', x: 0, y: 900, w: 200, h: 200, text: '' } as BoardItem];
  assert.deepEqual(idsOf(boardOf({ items, present: ['c', 'gone', 'st', 'a', 'c', 4 as unknown as string] })), ['c', 'a', 'b']);
});

test('a nested section is a step only when the page order names it; a loop of holders ends', () => {
  const items = [sec('outer', 0, 0, { w: 1000, h: 800 }), sec('inner', 40, 80, { in: 'outer' }), { id: 'g', type: 'group', in: 'outer' } as BoardItem, sec('deep', 500, 80, { in: 'g' })];
  assert.deepEqual(idsOf(boardOf({ items })), ['outer']);
  assert.deepEqual(idsOf(boardOf({ items, present: ['deep', 'outer'] })), ['deep', 'outer']);
  const loop = [{ id: 'g1', type: 'group', in: 'g2' }, { id: 'g2', type: 'group', in: 'g1' }, sec('a', 0, 0, { in: 'g1' })] as BoardItem[];
  assert.deepEqual(idsOf(boardOf({ items: loop })), ['a']);
});

test('placement: an item without a place takes one, and what the file says is kept', () => {
  const page = boardOf({ items: [{ id: 'a', type: 'section', title: 'Grows' }, { id: 'n', type: 'sticky', in: 'a', text: 'x' }, { id: 'p', type: 'section', x: 5000, y: 40, title: 'Placed, no size' }] as BoardItem[] }).pages[0] as BoardPage;
  const placed = placedPage(page).items;
  for (const item of placed.slice(0, 2)) for (const key of ['x', 'y', 'w', 'h'] as const) assert.equal(typeof item[key], 'number', `${item.id}.${key}`);
  assert.equal(placed[2]?.x, 5000);
  assert.equal(placed[2]?.y, 40);
  const said = boardOf({ items: [sec('a', 1, 2)] }).pages[0] as BoardPage;
  assert.deepEqual(placedPage(said).items, said.items);
});

test('the ten templates and Blank: valid fragments, one outer section with everything in it, no media', () => {
  assert.deepEqual(BOARD_TEMPLATES.map((one) => one.title), ['Blank', 'Brainstorm', 'Retro', 'Flowchart', 'Roadmap', 'Timeline', 'Mind map', 'Kanban', '2 × 2 matrix', 'User journey', 'SWOT']);
  assert.equal(new Set(BOARD_TEMPLATES.map((one) => one.id)).size, BOARD_TEMPLATES.length);
  for (const { id, fragment } of BOARD_TEMPLATES) {
    assert.equal(fragment.schema, BOARD_FRAGMENT_SCHEMA);
    const parsed = parseFragment(JSON.stringify(fragment));
    assert.ok(parsed.ok, `${id}: ${parsed.ok ? '' : parsed.message}`);
    if (id === BLANK_TEMPLATE_ID) {
      assert.equal(fragment.items.length, 0);
      continue;
    }
    const [outer, ...rest] = fragment.items;
    assert.equal(outer?.type, 'section', id);
    assert.equal(outer?.in, undefined);
    assert.ok(rest.every((item) => typeof item.in === 'string'), `${id}: everything is in the section`);
    assert.ok(countFragmentItems(fragment.items) >= fragment.items.length);
  }
});

test('every template opens as a clean board: no problem reading it, and no check finding in light or dark', () => {
  for (const { id, fragment } of BOARD_TEMPLATES) {
    const text = JSON.stringify({ schema: 'design-chamber/board@1', pages: [{ id: 'pg_1', title: 'Page 1', items: fragment.items }] });
    const parsed = parseBoard(text);
    assert.ok(parsed.ok, id);
    assert.deepEqual(parsed.problems, [], id);
    const model = boardModel(parsed.board, lightLook);
    const findings = boardFindings(model, { light: lightLook, dark: darkLook }, lineIndexOf(text)).map((one) => `${one.code} ${(one.board?.ids ?? []).join(',')} ${one.detail ?? ''}`);
    assert.deepEqual(findings, [], id);
  }
});
