// The Find and Replace view-model with a canvas's drawings (rail-parity-and-canvas-tools.md, Part T, T6): which walls
// are searched, the list grouped as "Drawing on <wall>", the counts, both requests, and the step after Replace one.

import assert from 'node:assert/strict';
import { describe, test } from 'node:test';

import { createFakeService } from '../../src/guest/fake-services.ts';
import { readDrawingsForFind } from '../../src/guest/drawings/source.ts';
import { createServiceClient, isServiceError } from '../../src/guest/service-client.ts';
import type { EditRequest } from '../../src/shared/api.ts';
import type { BoardFile } from '../../src/shared/board/schema.ts';
import { serializeBoard } from '../../src/shared/board/serialize.ts';
import {
  contextOf,
  countLine,
  FIND_COPY,
  indexAfterReplace,
  itemName,
  itemsOf,
  listRows,
  noticeLines,
  replaceAllRequest,
  replaceAllView,
  replacedAt,
  replaceOneRequest,
  searchDrawings,
  totalsOf,
  type DrawingsRead,
  type FindItem,
  type FindQuery,
  type FindScope,
  type FindSearch,
} from '../../src/ui/model/find-model.ts';

const q = (find: string, extra: Partial<FindQuery> = {}): FindQuery => ({ find, replace: 'pack', matchCase: false, wholeWord: false, ...extra });
const item = (id: string, y: number, text: string, extra: object = {}): object => ({ id, type: 'text', x: 0, y, text, ...extra });
const BOARD = {
  schema: 'design-chamber/board@1',
  pages: [
    { id: 'main', title: 'Main', items: [item('b', 50, 'My <b> bag & bags'), item('a', 0, 'bag'), item('c', 90, 'bag', { lock: true })] },
    { id: 'second', title: 'Second', items: [item('d', 0, 'bag')] },
    { id: 'gone', title: 'Removed', items: [item('e', 0, 'bag')] },
  ],
} as unknown as BoardFile;
const WALLS = [{ id: 'main', name: 'Main\u202e' }, { id: 'second', name: 'Second' }, { id: 'blank', name: 'Blank' }];
const read: DrawingsRead = { sha: 'sha-d', board: BOARD };
const searchOf = (scope: FindScope, query = q('bag'), board: DrawingsRead = read): FindSearch => {
  const { drawings, failed } = searchDrawings({ read: board, query, scope, wall: 'main', walls: WALLS });
  return { query, files: [], failed, notes: [], layoutSha: null, drawings };
};
const ids = (items: readonly FindItem[]): string[] => items.map((one) => (one.kind === 'match' ? `${one.drawing?.item ?? '-'}${one.index}` : 'note'));

describe('drawings in Find', () => {
  test('this wall, all walls, this screen; a removed wall is not shown, so it is not searched', () => {
    assert.deepEqual(ids(itemsOf(listRows(searchOf('wall')))), ['a0', 'b1', 'b2', 'c3']);
    assert.deepEqual(ids(itemsOf(listRows(searchOf('all')))), ['a0', 'b1', 'b2', 'c3', 'd4']);
    assert.equal(searchOf('screen').drawings, null);
    assert.equal(searchOf('all', q('nothing')).drawings, null);
    assert.equal(searchOf('all', q('bag'), null).drawings, null);
  });

  test('a file that can not be read is said, not skipped', () => {
    const search = searchOf('wall', q('bag'), { error: 'x' });
    assert.deepEqual(search.failed, [{ file: { file: 'drawings.json', screen: null, title: FIND_COPY.drawingsTitle }, error: 'x' }]);
    assert.equal(totalsOf(search).failed, 1);
  });

  test('the list, the words around a place as they are, and what a row reads aloud', () => {
    const rows = listRows(searchOf('all'));
    assert.deepEqual(rows.flatMap((row) => (row.kind === 'group' ? [[row.title, row.count, row.locked]] : [])), [['Drawing on Main', 4, 1], ['Drawing on Second', 1, 0]]);
    assert.equal(new Set(rows.map((row) => row.key)).size, rows.length, 'every row has its own key');
    const second = itemsOf(rows)[1];
    assert.ok(second?.kind === 'match');
    const context = contextOf(second.text, second.match);
    assert.deepEqual(context, { before: 'My <b> ', match: 'bag', after: ' & bags' });
    assert.equal(itemName(second, context), 'Drawing on Main: My <b> bag & bags');
  });

  test('the counts', () => {
    const totals = totalsOf(searchOf('all'));
    assert.deepEqual([totals.places, totals.replaceable, totals.locked, totals.screens, totals.drawingPlaces], [5, 4, 1, 0, 5]);
    assert.equal(countLine(totals), '5 places in drawings');
    assert.equal(countLine({ ...totals, places: 9, screens: 2, notePlaces: 1 }), '3 places on 2 screens, 5 places in drawings, 1 place in notes');
    assert.deepEqual(noticeLines(totals, []), ['1 place in locked parts will stay as it is.']);
  });

  test('both requests, accepted by the service\'s rules, and the next step after Replace one', async () => {
    const service = createFakeService();
    const slug = 'coffee-subscription';
    const entry = service.designs.get(slug);
    assert.ok(entry);
    const client = createServiceClient({ serviceRequest: (request) => service.handle(request) });
    const send = (body: EditRequest | null) => client.call('POST /designs/:slug/edits', { params: { slug }, body: body as EditRequest });
    entry.files['drawings.json'] = serializeBoard(BOARD);
    const find = async (query: FindQuery): Promise<FindSearch> => searchOf('all', query, await readDrawingsForFind(client, slug));

    const query = q('bag', { replace: 'bags' });
    const search = await find(query);
    const items = itemsOf(listRows(search));
    const locked = items[3];
    const first = items[1];
    assert.ok(locked && first);
    assert.equal(replaceOneRequest(search, query, locked), null);
    const one = replaceOneRequest(search, query, first);
    assert.deepEqual({ ...one, files: null }, { op: 'replace-text', files: null, find: 'bag', replace: 'bags', matchCase: false, wholeWord: false, expectCount: 1, notes: [], at: { file: 'drawings.json', index: 1 }, drawings: ['main', 'second'] });
    await send(one);
    const done = replacedAt(first, query);
    assert.ok(done);
    const again = await find(query);
    // "bags" holds "bag": the place just written is stepped past.
    const next = indexAfterReplace(itemsOf(listRows(again)), done, []);
    assert.equal(next, 2);
    await assert.rejects(send(one), (error: unknown) => isServiceError(error, 'stale'));

    const all = replaceAllRequest(again, q('bag'));
    assert.deepEqual([all?.expectCount, all?.drawings, all?.files.length], [4, ['main', 'second'], 1]);
    await send(all);
    const after = JSON.parse(entry.files['drawings.json'] ?? '') as { pages: { items: { id: string; text: string }[] }[] };
    assert.deepEqual(after.pages.map((page) => page.items.map((one2) => one2.text)), [['My <b> packs & packs', 'pack', 'bag'], ['pack'], ['bag']]);
  });

  test('the last drawing replaced has no next; a screen\'s last place steps on to the drawings', () => {
    const items = itemsOf(listRows(searchOf('all')));
    const last = items[4];
    assert.ok(last);
    const done = replacedAt(last, q('bag'));
    assert.ok(done);
    assert.equal(indexAfterReplace(items.slice(0, 4), done, []), -1);
    assert.equal(indexAfterReplace(items, { file: 'screens/home.html', from: 9, replace: 'x' }, ['screens/home.html']), 0);
  });

  test('an older service has no drawings route: nothing to search and nothing to say', async () => {
    const client = createServiceClient({ serviceRequest: async () => ({ status: 404, headers: {}, body: JSON.stringify({ error: 'not-found', message: 'No such route.' }) }) as never });
    assert.equal(await readDrawingsForFind(client, 'shop'), null);
  });
});

test('a drawings file that could not be read is said in its own words, and locked drawings do not send anyone to Layers', () => {
  const nothing = { places: 0, replaceable: 0, locked: 0, screens: 0, notePlaces: 0, capped: false, unreadable: 0, failed: 1 };
  assert.deepEqual(noticeLines({ ...nothing, drawingsFailed: true }, []), ['Design Chamber couldn’t search the drawings.']);
  assert.equal(replaceAllView({ ...nothing, failed: 0, places: 2, locked: 2, drawingPlaces: 2 }, null).off, 'Every match is locked. Unlock it to change it.');
  assert.equal(replaceAllView({ ...nothing, failed: 0, places: 2, locked: 2, drawingPlaces: 0 }, null).off, 'Every match is in a locked part. Unlock it in Layers to change it.');
});
