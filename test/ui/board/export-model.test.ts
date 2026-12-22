import assert from 'node:assert/strict';
import { describe, test } from 'node:test';

import { BOARD_NOT_WRITTEN_SENTENCE } from '../../../src/service/whiteboard/export/kinds.ts';
import type { BoardFile, BoardItem } from '../../../src/shared/board/schema.ts';
import {
  boardExportBody,
  boardExportIsEmpty,
  boardExportSummary,
  boardWhatOptions,
  BOARD_EXPORT_DEFAULTS,
  initialBoardChoices,
  NOTHING_TO_EXPORT_SENTENCE,
  readRememberedBoardExport,
  type BoardExportChoices,
  type BoardExportContext,
} from '../../../src/ui/model/board/export-model.ts';

const ITEMS = [
  { id: 'sec_post', type: 'section', title: 'Instagram post', x: 0, y: 0, w: 1080, h: 1350 },
  { id: 'sec_more', type: 'section', title: '', x: 1400, y: 0, w: 800, h: 600 },
  { id: 'st_in', type: 'sticky', x: 40, y: 60, w: 200, h: 200, text: 'in', in: 'sec_post' },
  { id: 'st_out', type: 'sticky', x: 2600, y: 0, w: 200, h: 200, text: 'out' },
] as unknown as BoardItem[];

const context = (selection: string[] = [], pages = 1): BoardExportContext => ({
  board: { schema: 'design-chamber/board@1', pages: [{ id: 'pg_1', title: 'One', items: ITEMS }, ...Array.from({ length: pages - 1 }, (_, n) => ({ id: `pg_${n + 2}`, title: 'More', items: [] }))] } as BoardFile,
  pageId: 'pg_1',
  selection,
  boxOf: (id) => ITEMS.find((item) => item.id === id) as { x: number; y: number; w: number; h: number } | undefined,
});

const choices = (context_: BoardExportContext, patch: Partial<BoardExportChoices> = {}): BoardExportChoices => ({ ...initialBoardChoices(context_, BOARD_EXPORT_DEFAULTS), ...patch });

describe('the whiteboard export sheet’s rules', () => {
  test('one selected section is preselected; anything else starts at this board page', () => {
    assert.equal(initialBoardChoices(context(['sec_post']), BOARD_EXPORT_DEFAULTS).what, 'section');
    assert.equal(initialBoardChoices(context(['st_out']), BOARD_EXPORT_DEFAULTS).what, 'page');
    assert.equal(initialBoardChoices(context(['sec_post', 'sec_more']), BOARD_EXPORT_DEFAULTS).what, 'page');
    assert.equal(initialBoardChoices(context(), BOARD_EXPORT_DEFAULTS).format, 'png');
    assert.equal(initialBoardChoices(context(), BOARD_EXPORT_DEFAULTS).scale, 2);
  });

  test('what can be exported follows the pages and the selection', () => {
    const ids = (c: BoardExportContext): string[] => boardWhatOptions(c).map((one) => one.id);
    assert.deepEqual(ids(context()), ['page']);
    assert.deepEqual(ids(context([], 3)), ['page', 'pages']);
    assert.deepEqual(ids(context(['sec_post'])), ['page', 'section']);
    assert.deepEqual(ids(context(['st_in', 'st_out'])), ['page', 'selection']);
    assert.equal(boardWhatOptions(context(['sec_more']))[1]?.hint, 'A section without a name');
    assert.equal(boardWhatOptions(context(['st_in']))[1]?.hint, '1 item');
  });

  test('an Instagram post section comes out at exactly its size at 1x, and twice it at 2x', () => {
    const c = context(['sec_post']);
    assert.deepEqual(boardExportSummary(c, choices(c, { scale: 1 })), { line: 'One picture, 1,080 × 1,350 px.', note: null });
    const twice = boardExportSummary(c, choices(c));
    assert.equal(twice.line, 'One picture, 2,160 × 2,700 px.');
    assert.equal(twice.note, 'At 1x the picture is the section’s own size, 1,080 × 1,350 px.');
    assert.equal(boardExportSummary(c, choices(c, { format: 'svg' })).line, 'One SVG file, 1,080 × 1,350.');
    assert.equal(boardExportSummary(c, choices(c, { format: 'pdf' })).line, 'One PDF page, the size of the section (1,080 × 1,350).');
  });

  test('a page or a selection is measured from what is drawn, so it says about', () => {
    const c = context(['st_in', 'st_out']);
    assert.match(boardExportSummary(c, choices(c, { scale: 1 })).line, /^One picture, about [\d,]+ × [\d,]+ px\.$/);
    assert.match(boardExportSummary(c, choices(c, { what: 'selection', format: 'svg' })).line, /^One SVG file, about /);
  });

  test('a PDF of the board page has one page for each section, in Present order', () => {
    const c = context();
    assert.match(boardExportSummary(c, choices(c, { format: 'pdf' })).line, /^\d+ PDF pages: one for each section, in Present order\.$/);
    assert.equal(boardExportSummary(c, choices(c, { format: 'pdf' })).note, 'Text in the PDF can’t be selected.');
  });

  test('a PDF says which board pages go in whole because they have no sections', () => {
    const line = (c: BoardExportContext, what: BoardExportChoices['what'] = 'page'): string => boardExportSummary(c, choices(c, { format: 'pdf', what })).line;
    const board = (...pages: BoardItem[][]): BoardExportContext => ({
      ...context(),
      board: { schema: 'design-chamber/board@1', pages: pages.map((items, n) => ({ id: `pg_${n + 1}`, title: `Page ${n + 1}`, items })) } as unknown as BoardFile,
    });
    const sections = ITEMS.filter((item) => item.type === 'section');
    const loose = ITEMS.filter((item) => item.id === 'st_out');
    assert.equal(line(board(sections, loose), 'pages'), '3 PDF pages: one for each section, and one for each board page without sections.');
    assert.equal(line(board(sections, sections), 'pages'), '4 PDF pages: one for each section, in Present order.');
    assert.equal(line(board(loose, loose), 'pages'), '2 PDF pages, one for each board page.');
    assert.equal(line(board(sections.slice(0, 1))), 'One PDF page with the section.');
    assert.equal(line(board(loose)), 'One PDF page with the whole board page.');
  });

  test('board pages with nothing on them make no PNG, PDF or SVG, but they still make a Board ZIP', () => {
    assert.equal(NOTHING_TO_EXPORT_SENTENCE, BOARD_NOT_WRITTEN_SENTENCE, 'the sheet says what the service says');
    // pg_1 holds the items; pg_2 and pg_3 are empty.
    const empty = { ...context([], 3), pageId: 'pg_2' };
    for (const format of ['png', 'pdf', 'svg'] as const) {
      assert.equal(boardExportIsEmpty(empty, choices(empty, { format })), true);
      assert.deepEqual(boardExportSummary(empty, choices(empty, { format })), { line: NOTHING_TO_EXPORT_SENTENCE, note: 'Choose Every board page to export the others.' });
      // Every board page has something, so it can be made.
      assert.equal(boardExportIsEmpty(empty, choices(empty, { format, what: 'pages' })), false);
    }
    assert.equal(boardExportIsEmpty(empty, choices(empty, { format: 'zip' })), false);
    const blank: BoardExportContext = { ...context(), board: { schema: 'design-chamber/board@1', pages: [{ id: 'pg_1', title: 'One', items: [] }] } as unknown as BoardFile };
    assert.deepEqual(boardExportSummary(blank, choices(blank)), { line: NOTHING_TO_EXPORT_SENTENCE, note: null });
    const chosen = context(['st_out']);
    assert.equal(boardExportIsEmpty(chosen, choices(chosen, { what: 'selection' })), false);
  });

  test('the request carries only what its format takes', () => {
    const c = context(['sec_post']);
    assert.deepEqual(boardExportBody('plan', c, choices(c)), { kind: 'board-png', slug: 'plan', options: { what: { scope: 'section', page: 'pg_1', section: 'sec_post' }, theme: 'light', background: 'board', scale: 2 } });
    assert.deepEqual(boardExportBody('plan', c, choices(c, { format: 'svg', background: 'none', theme: 'dark' })), { kind: 'board-svg', slug: 'plan', options: { what: { scope: 'section', page: 'pg_1', section: 'sec_post' }, theme: 'dark', background: 'none' } });
    assert.deepEqual(boardExportBody('plan', c, choices(c, { format: 'pdf', background: 'none', includeComments: true })), { kind: 'board-pdf', slug: 'plan', options: { what: { scope: 'section', page: 'pg_1', section: 'sec_post' }, theme: 'light', background: 'board', includeComments: true } });
    assert.deepEqual(boardExportBody('plan', c, choices(c, { format: 'zip' })), { kind: 'board-zip', slug: 'plan' });
    const many = context(['st_in', 'st_out']);
    assert.deepEqual((boardExportBody('plan', many, choices(many, { what: 'selection' })) as { options: { what: unknown } }).options.what, { scope: 'selection', page: 'pg_1', ids: ['st_in', 'st_out'] });
  });

  test('remembered choices are read carefully; the plain words hold no em dash', () => {
    assert.deepEqual(readRememberedBoardExport('nonsense'), BOARD_EXPORT_DEFAULTS);
    assert.deepEqual(readRememberedBoardExport({ format: 'gif', scale: 9, theme: 'dark', background: 'white', includeComments: 'yes' }), { format: 'png', background: 'white', theme: 'dark', scale: 2, includeComments: false });
    const c = context(['sec_post']);
    for (const format of ['png', 'pdf', 'svg', 'zip'] as const) {
      const said = boardExportSummary(c, choices(c, { format }));
      assert.ok(!`${said.line} ${said.note ?? ''}`.includes('\u2014'));
    }
  });
});
