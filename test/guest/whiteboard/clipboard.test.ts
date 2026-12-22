// Copy, cut, paste and duplicate (whiteboard technical AD-18): what is pasted is checked by the file's own rules, gets
// ids the board does not use, and never goes over the board's caps. Mutations that must turn this file red are named
// on the tests they belong to.

import assert from 'node:assert/strict';
import { describe, test } from 'node:test';

import {
  BOARD_CLIPBOARD_MIME,
  BOARD_PASTE_LINES_MAX,
  copyItems,
  copyTopics,
  createClipboardMemory,
  duplicateItems,
  pasteItems,
  pasteText,
  pasteTopics,
  readPaste,
  removeOps,
  writeCopy,
  type ClipboardPort,
} from '../../../src/guest/whiteboard/clipboard.ts';
import { applyOps, boardIds } from '../../../src/shared/board/ops.ts';
import { BOARD_FRAGMENT_SCHEMA, parseBoard } from '../../../src/shared/board/parse.ts';
import type { BoardFile, BoardItem, BoardOp } from '../../../src/shared/board/schema.ts';
import { serializeBoard } from '../../../src/shared/board/serialize.ts';
import { BOARD_ITEMS_MAX, BOARD_TEXT_MAX } from '../../../src/shared/limits.ts';
import { randomBoard, rng, pick, int } from '../../shared/board/helpers.ts';
import { createRig, itemOf, SLUG } from './rig.ts';

const BOARD: BoardFile = {
  schema: 'design-chamber/board@1',
  pages: [
    {
      id: 'pg_1',
      title: 'Ideas',
      items: [
        { id: 'sec_1', type: 'section', x: 0, y: 0, w: 800, h: 400, title: 'Now' },
        { id: 'st_1', type: 'sticky', x: 40, y: 80, w: 200, h: 200, text: 'Pricing', in: 'sec_1', link: '#item:st_2' },
        { id: 'st_2', type: 'sticky', x: 300, y: 80, w: 200, h: 200, text: { blocks: [{ type: 'p', runs: [{ t: 'Launch', b: true }, { t: ' plan' }] }] }, in: 'sec_1' },
        { id: 'c_1', type: 'connector', from: { item: 'st_1' }, to: { item: 'st_2' }, label: 'then' },
        { id: 'c_2', type: 'connector', from: { item: 'st_2' }, to: { x: 900, y: 900 } },
        { id: 'st_3', type: 'sticky', x: 1000, y: 0, w: 200, h: 200, text: 'Outside' },
        { id: 'mm_1', type: 'mindmap', x: 0, y: 600, root: { id: 't_1', text: 'Root', children: [{ id: 't_2', text: 'A', children: [{ id: 't_3', text: 'A1' }] }, { id: 't_4', text: 'B' }] } },
        { id: 'tb_1', type: 'table', x: 0, y: 900, rows: [['Name', '=SUM(A1)'], ['-1', 7]], cols: [{ w: 100 }, { w: 100 }] },
      ] as unknown as BoardItem[],
    },
    { id: 'pg_2', title: 'Later', items: [] },
  ],
};

const jsonOf = (ids: string[], board = BOARD): string => {
  const result = copyItems(board, ids, SLUG);
  assert.ok(result.ok);
  return result.copy.json;
};
const applied = (board: BoardFile, ops: BoardOp[]): BoardFile => {
  const result = applyOps(board, ops);
  assert.deepEqual(result.skipped, []);
  const parsed = parseBoard(serializeBoard(result.board));
  assert.ok(parsed.ok, parsed.ok ? '' : parsed.fatal.message);
  return result.board;
};
const fragment = (items: unknown[], extra: Record<string, unknown> = {}): string => JSON.stringify({ schema: BOARD_FRAGMENT_SCHEMA, items, topics: [], assets: [], source: null, ...extra });
const port = (): ClipboardPort & { data: Map<string, string> } => {
  const data = new Map<string, string>();
  return { data, getData: (type) => data.get(type) ?? '', setData: (type, value) => void data.set(type, value) };
};

describe('copy', () => {
  test('a section takes what is inside it; the plain text is the words, and a formula-looking cell is made safe', () => {
    const result = copyItems(BOARD, ['sec_1', 'tb_1'], SLUG);
    assert.ok(result.ok);
    const copied = JSON.parse(result.copy.json) as { schema: string; items: { id: string }[]; source: string };
    assert.deepEqual([copied.schema, copied.source, copied.items.map((item) => item.id)], [BOARD_FRAGMENT_SCHEMA, SLUG, ['sec_1', 'st_1', 'st_2', 'tb_1']]);
    assert.equal(result.copy.text, "Now\nPricing\nLaunch plan\nName\t'=SUM(A1)\n'-1\t7");
    assert.equal(result.copy.count, 4);
    assert.deepEqual(copyItems(BOARD, ['nope'], SLUG), { ok: false, message: 'There is nothing to copy.' });
    const map = copyItems(BOARD, ['mm_1'], SLUG);
    assert.equal(map.ok && map.copy.text, 'Root\n  A\n    A1\n  B');
    const noWords = copyItems(BOARD, ['c_2'], SLUG);
    assert.equal(noWords.ok && noWords.copy.text, 'Board items (1)');
  });

  test('cut removes the same items copy takes', () => {
    const after = applied(BOARD, removeOps(BOARD, ['sec_1']));
    assert.deepEqual([itemOf(after, 'sec_1'), itemOf(after, 'st_1'), itemOf(after, 'st_2'), itemOf(after, 'st_3')?.id], [null, null, null, 'st_3']);
  });

  test('the clipboard gets text and our type; our type wins on paste, and this frame knows its own copy by its text', () => {
    const memory = createClipboardMemory();
    const clip = port();
    const result = copyItems(BOARD, ['st_3'], SLUG);
    assert.ok(result.ok);
    writeCopy(clip, result.copy, memory);
    assert.deepEqual([...clip.data.keys()].sort(), [BOARD_CLIPBOARD_MIME, 'text/plain']);
    assert.deepEqual(readPaste(clip, memory), { kind: 'board', json: result.copy.json });

    // The host clipboard dropped our type: the same text is still our copy; other text is text.
    clip.data.delete(BOARD_CLIPBOARD_MIME);
    assert.deepEqual(readPaste(clip, memory), { kind: 'board', json: result.copy.json });
    clip.data.set('text/plain', 'Outside, edited elsewhere');
    assert.deepEqual(readPaste(clip, memory), { kind: 'text', text: 'Outside, edited elsewhere' });
    assert.deepEqual(readPaste(clip, createClipboardMemory()), { kind: 'text', text: 'Outside, edited elsewhere' });
    // HTML is never read, and a clipboard that throws or holds nothing is nothing.
    clip.data.clear();
    clip.data.set('text/html', '<img src=x onerror=alert(1)>');
    assert.equal(readPaste(clip, memory), null);
    assert.equal(readPaste({ getData: () => { throw new Error('denied'); }, setData: () => undefined }, memory), null);
  });
});

describe('paste', () => {
  test('every pasted item gets an id the board does not use, and references follow the new ids', () => {
    const result = pasteItems(BOARD, 'pg_1', jsonOf(['sec_1', 'c_1', 'c_2', 'mm_1']), { offset: { dx: 24, dy: 24 } }, SLUG);
    assert.ok(result.ok);
    const before = boardIds(BOARD);
    // Mutation: paste with the copied ids (skip `freeId`): every add is skipped as "exists" and `applied` fails.
    for (const id of result.ids) assert.equal(before.has(id), false, id);
    assert.equal(new Set(result.ids).size, result.ids.length);
    const after = applied(BOARD, result.ops);
    const [sec, st1, st2, c1, c2, map] = result.ids.map((id) => itemOf(after, id));
    assert.deepEqual([st1?.in, st2?.in], [sec?.id, sec?.id]);
    assert.deepEqual([c1?.from, c1?.to], [{ item: st1?.id }, { item: st2?.id }]);
    assert.deepEqual(c2?.to, { x: 924, y: 924 });
    assert.equal(st1?.link, `#item:${st2?.id as string}`);
    assert.deepEqual([sec?.x, sec?.y, st1?.x], [24, 24, 64]);
    const topics = JSON.stringify(map?.root);
    for (const id of ['t_1', 't_2', 't_3', 't_4']) assert.ok(!topics.includes(`"id":"${id}"`), id);
    // The originals are as they were.
    assert.deepEqual(after.pages[0]?.items.slice(0, BOARD.pages[0]?.items.length), BOARD.pages[0]?.items);
  });

  test('at a point: the middle of what is pasted lands there; on another page what it pointed at is dropped, not kept', () => {
    const result = pasteItems(BOARD, 'pg_2', jsonOf(['st_1', 'c_1', 'c_2']), { at: { x: 5_000, y: 5_000 } }, SLUG);
    assert.ok(result.ok);
    const after = applied(BOARD, result.ops);
    // c_1 went from st_1 to st_2, and st_2 was not copied and is not on this page: it is left out. c_2 hangs on st_2 too.
    assert.equal(result.ids.length, 1);
    const st = itemOf(after, result.ids[0] ?? '');
    assert.deepEqual([st?.x, st?.y, st?.in, st?.link], [4_900, 4_900, undefined, '#item:st_2']);
    assert.equal(after.pages[1]?.items.length, 1);

    // In place on the same page, a duplicate stays in its section and keeps its connector to what was not copied.
    const same = duplicateItems(BOARD, ['st_1', 'c_1']);
    assert.ok(same.ok);
    const dup = applied(BOARD, same.ops);
    assert.deepEqual([itemOf(dup, same.ids[0] ?? '')?.in, itemOf(dup, same.ids[1] ?? '')?.to], ['sec_1', { item: 'st_2' }]);
    assert.deepEqual([itemOf(dup, same.ids[0] ?? '')?.x, itemOf(dup, same.ids[0] ?? '')?.y], [64, 104]);
  });

  test('a hostile copy is refused by the file’s rules before any op is made', () => {
    const sticky = { id: 'x_1', type: 'sticky', x: 0, y: 0, w: 200, h: 200, text: 'ok' };
    const hostile: [string, string][] = [
      ['not JSON', '{"schema":'],
      ['another schema', JSON.stringify({ schema: 'something/else@1', items: [sticky] })],
      ['items that are not a list', fragment([]).replace('"items":[]', '"items":{"length":1}')],
      ['an id that is a path', fragment([{ ...sticky, id: '../../etc/passwd' }])],
      ['a prototype key as the id', fragment([{ ...sticky, id: '__proto__' }, { ...sticky, id: '__proto__' }])],
      ['a size far off the board', fragment([{ ...sticky, w: 1e12 }])],
      ['a place that is not a number', fragment([{ ...sticky, x: '0' }])],
      ['text longer than an item holds', fragment([{ ...sticky, text: 'x'.repeat(BOARD_TEXT_MAX + 1) }])],
      ['the same id twice', fragment([sticky, sticky])],
      ['an item inside itself', fragment([{ ...sticky, id: 'g_1', type: 'group', in: 'g_1' }])],
      ['a source that is a path', fragment([sticky], { source: '../other' })],
      ['more items than a copy holds', fragment(Array.from({ length: 3_001 }, (_, n) => ({ ...sticky, id: `x_${n}` })))],
    ];
    for (const [name, json] of hostile) {
      // Mutation: read the copy with JSON.parse instead of `parseFragment`: these come back as ops.
      const result = pasteItems(BOARD, 'pg_1', json, { at: { x: 0, y: 0 } }, SLUG);
      assert.equal(result.ok, false, name);
      assert.ok(!result.ok && result.message.length > 0 && !result.message.includes('—'), name);
    }
    assert.equal(pasteItems(BOARD, 'pg_gone', fragment([sticky]), { at: { x: 0, y: 0 } }).ok, false);
    assert.deepEqual(pasteItems(BOARD, 'pg_1', fragment([]), { at: { x: 0, y: 0 } }), { ok: false, message: 'There is nothing in that copy to paste.' });
    // A link that is not a web address or a board link is not carried over (the file's rules would only show it as text).
    for (const link of ['javascript:alert(1)', 'data:text/html,<script>1</script>', 'https://user:pw@example.com/', 'file:///etc/passwd']) {
      const linked = pasteItems(BOARD, 'pg_1', fragment([{ ...sticky, link }]), { at: { x: 0, y: 0 } });
      assert.ok(linked.ok && linked.ops[0]?.op === 'add' && !('link' in linked.ops[0].item), link);
    }
    const web = pasteItems(BOARD, 'pg_1', fragment([{ ...sticky, link: 'https://example.com/a' }]), { at: { x: 0, y: 0 } });
    assert.ok(web.ok && web.ops[0]?.op === 'add' && web.ops[0].item.link === 'https://example.com/a');
    // Keys a fragment has no use for do not reach the board; a place far away is pulled back onto it.
    const odd = pasteItems(BOARD, 'pg_1', fragment([{ ...sticky, x: 999_999, y: -999_999 }], { evil: '<script>' }), { offset: { dx: 5_000, dy: -5_000 } });
    assert.ok(odd.ok);
    assert.deepEqual(odd.ops.map((op) => (op.op === 'add' ? [op.item.x, op.item.y] : null)), [[1_000_000, -1_000_000]]);
    assert.ok(!JSON.stringify(odd.ops).includes('script'));
  });

  test('a copy holding items and loose topics: the topics’ new map never takes the id of a copied item', () => {
    // This build copies items or topics, never both; another build or a hand-made copy may hold both.
    const json = fragment([{ id: 'map_1', type: 'sticky', text: 'named map_1' }], { topics: [{ id: 'tp_9', text: 'a loose topic' }] });
    const result = pasteItems(BOARD, 'pg_1', json, { at: { x: 0, y: 0 } }, SLUG);
    assert.ok(result.ok);
    // Mutation: name the loose maps `map_1`, `map_2`, ... without looking at the copy: both adds get one id and the
    // topics are skipped.
    assert.equal(new Set(result.ids).size, 2, JSON.stringify(result.ids));
    const done = applyOps(BOARD, result.ops);
    assert.deepEqual(done.skipped, []);
    const texts = JSON.stringify(done.board);
    assert.ok(texts.includes('named map_1') && texts.includes('a loose topic'));
    assert.ok(parseBoard(serializeBoard(done.board)).ok);
  });

  test('a paste that would go over the board’s item cap is refused with the number', () => {
    const many = Array.from({ length: BOARD_ITEMS_MAX - 12 }, (_, n) => ({ id: `fill_${n}`, type: 'sticky', x: n, y: n, w: 200, h: 200 }));
    const full: BoardFile = { ...BOARD, pages: [BOARD.pages[0] as BoardFile['pages'][number], { id: 'pg_2', title: 'Later', items: many as unknown as BoardItem[] }] };
    // 12 on page one (8 items and 4 topics) and 2,988 here: one more fits nowhere.
    const result = pasteItems(full, 'pg_2', jsonOf(['st_3']), { at: { x: 0, y: 0 } });
    assert.deepEqual(result, { ok: false, message: 'This board has 3,000 items and topics, the most a board can hold. Delete some, or move them to a new board.' });
    // Room for some, not all: nothing is pasted, and it says how many fit.
    const roomy: BoardFile = { ...full, pages: [full.pages[0] as BoardFile['pages'][number], { id: 'pg_2', title: 'Later', items: many.slice(2) as unknown as BoardItem[] }] };
    assert.deepEqual(pasteText(roomy, 'pg_2', 'a\nb\nc', { x: 0, y: 0 }, { perLine: true }), { ok: false, message: 'Only 2 more items fit on this board (it holds up to 3,000 items and topics), so nothing was pasted. Delete some, or paste fewer.' });
    assert.equal(pasteText(full, 'pg_2', 'one more', { x: 0, y: 0 }).ok, false);
    assert.equal(duplicateItems(full, ['mm_1']).ok, false);
  });

  test('media of another board is named for the media copy; this board’s own is not', () => {
    const picture = { id: 'img_1', type: 'image', x: 0, y: 0, w: 100, h: 100, src: 'assets/photo.png' };
    const json = fragment([picture], { assets: [{ rel: 'assets/photo.png', sha: 'a'.repeat(64) }], source: 'other-board' });
    const other = pasteItems(BOARD, 'pg_1', json, { at: { x: 0, y: 0 } }, SLUG);
    assert.deepEqual(other.ok && other.assets, [{ source: 'other-board', rel: 'assets/photo.png', sha: 'a'.repeat(64) }]);
    const own = pasteItems(BOARD, 'pg_1', json.replace('other-board', SLUG), { at: { x: 0, y: 0 } }, SLUG);
    assert.deepEqual(own.ok && own.assets, []);
  });

  test('a copy names the pictures and videos it holds, with their fingerprints, so another board can bring the files', () => {
    const sha = 'b'.repeat(64);
    const board: BoardFile = {
      schema: 'design-chamber/board@1',
      pages: [{ id: 'pg_1', title: 'P', items: [
        { id: 'sec_1', type: 'section', x: 0, y: 0, w: 900, h: 600, title: 'Shots' },
        { id: 'img_1', type: 'image', x: 10, y: 10, w: 100, h: 100, src: 'assets/a.png', in: 'sec_1' },
        { id: 'img_2', type: 'image', x: 200, y: 10, w: 100, h: 100, src: 'assets/a.png', in: 'sec_1' },
        { id: 'vid_1', type: 'video', x: 400, y: 10, w: 160, h: 90, src: 'assets/clip.mp4', in: 'sec_1' },
        { id: 'img_3', type: 'image', x: 600, y: 10, w: 100, h: 100, src: 'assets/unknown.png', in: 'sec_1' },
      ] as unknown as BoardItem[] }],
    };
    const shas: Record<string, string> = { 'assets/a.png': sha, 'assets/clip.mp4': 'c'.repeat(64) };
    const copied = copyItems(board, ['sec_1'], 'board-a', (rel) => shas[rel] ?? null);
    assert.ok(copied.ok);
    // Once per file, members of the section included; a file whose fingerprint is not known yet is left to the paste.
    assert.deepEqual(JSON.parse(copied.copy.json).assets, [{ rel: 'assets/a.png', sha }, { rel: 'assets/clip.mp4', sha: 'c'.repeat(64) }]);
    // Pasted on another board, every file the pasted items show is named for the copy (once each), known or not.
    const pasted = pasteItems(BOARD, 'pg_1', copied.copy.json, { at: { x: 0, y: 0 } }, SLUG);
    assert.ok(pasted.ok);
    assert.deepEqual(
      pasted.assets.map((asset) => [asset.source, asset.rel, asset.sha]),
      [['board-a', 'assets/a.png', sha], ['board-a', 'assets/clip.mp4', 'c'.repeat(64)], ['board-a', 'assets/unknown.png', '']],
    );
    // Without fingerprints the copy still reads.
    assert.ok(copyItems(board, ['img_1'], 'board-a').ok);
  });

  test('topics: under a topic of a map with new ids, or as maps of their own', () => {
    const copied = copyTopics(BOARD, 'mm_1', ['t_2', 't_3'], SLUG);
    assert.ok(copied.ok);
    assert.equal(copied.copy.count, 1, 'a topic under a chosen topic travels with it');
    const under = pasteTopics(BOARD, 'mm_1', 't_4', copied.copy.json);
    assert.ok(under.ok);
    const after = applied(BOARD, under.ops);
    const root = itemOf(after, 'mm_1')?.root as { children: { id: string; children?: { id: string; text: string; children?: { text: string }[] }[] }[] };
    const pasted = root.children[1]?.children?.[0];
    assert.deepEqual([pasted?.text, pasted?.children?.[0]?.text], ['A', 'A1']);
    assert.ok(pasted?.id !== 't_2');
    assert.equal(pasteTopics(BOARD, 'mm_1', 't_gone', copied.copy.json).ok, false);
    assert.equal(pasteTopics(BOARD, 'mm_1', 't_4', '{"schema":1}').ok, false);

    const alone = pasteItems(BOARD, 'pg_2', copied.copy.json, { at: { x: 100, y: 100 } });
    assert.ok(alone.ok);
    const map = itemOf(applied(BOARD, alone.ops), alone.ids[0] ?? '');
    assert.equal(map?.type, 'mindmap');
    assert.equal((map?.root as { text: string }).text, 'A');
  });

  test('plain text becomes a sticky, or one per line; control characters go and long text is cut', () => {
    const one = pasteText(BOARD, 'pg_2', 'First line\r\nSecond\u0000 line‮', { x: 1_000, y: 1_000 });
    assert.ok(one.ok);
    assert.deepEqual(one.ops, [{ op: 'add', page: 'pg_2', item: { id: 'st_paste', type: 'sticky', x: 900, y: 900, w: 200, h: 200, text: 'First line\nSecond line' } }]);
    const lines = pasteText(BOARD, 'pg_2', 'a\n\n b \nc', { x: 0, y: 0 }, { perLine: true });
    assert.ok(lines.ok);
    assert.deepEqual(lines.ops.map((op) => (op.op === 'add' ? op.item.text : null)), ['a', 'b', 'c']);
    assert.equal(new Set(lines.ids).size, 3);
    applied(BOARD, lines.ops);
    const long = pasteText(BOARD, 'pg_2', 'x'.repeat(BOARD_TEXT_MAX + 50), { x: 0, y: 0 });
    assert.ok(long.ok && long.ops[0]?.op === 'add' && String(long.ops[0].item.text).length === BOARD_TEXT_MAX);
    const flood = pasteText(BOARD, 'pg_2', Array.from({ length: 500 }, (_, n) => `line ${n}`).join('\n'), { x: 0, y: 0 }, { perLine: true });
    assert.equal(flood.ok && flood.ops.length, BOARD_PASTE_LINES_MAX);
    assert.deepEqual(pasteText(BOARD, 'pg_2', ' \n\u0000', { x: 0, y: 0 }), { ok: false, message: 'There is no text to paste.' });
  });

  // Mutations: take any text as a link; ignore the room left on the board; keep the ref as typed.
  test('a part link is the part itself, in the middle of where it is pasted; anything else is words', () => {
    const one = pasteText(BOARD, 'pg_2', ' dc-part:store-performance#revenue\n', { x: 500, y: 400 });
    assert.ok(one.ok);
    assert.deepEqual(one.ops, [{ op: 'add', page: 'pg_2', item: { id: one.ids[0], type: 'data-part', x: 260, y: 240, w: 480, h: 320, ref: 'store-performance#revenue' } }]);
    const applied = applyOps(BOARD, one.ops);
    const again = duplicateItems(applied.board, one.ids);
    assert.ok(again.ok && again.ids[0] !== one.ids[0], 'a duplicate is another item with the same ref');
    assert.match(JSON.stringify(again.ops), /"ref":"store-performance#revenue"/);
    for (const text of ['dc-part:../secret#a', 'dc-part:store#', 'see dc-part:store#revenue', 'dc-part:store#revenue dc-part:store#orders', 'dc-part:store#a\ndc-part:store#b', 'https://x.test/#dc-part:store#a']) {
      const words = pasteText(BOARD, 'pg_2', text, { x: 0, y: 0 });
      assert.ok(words.ok && words.ops.every((op) => op.op === 'add' && (op.item as BoardItem).type !== 'data-part'), text);
    }
    const lines = pasteText(BOARD, 'pg_2', 'dc-part:store#revenue', { x: 0, y: 0 }, { perLine: true });
    assert.ok(lines.ok && lines.ops.every((op) => op.op === 'add' && (op.item as BoardItem).type === 'sticky'), 'asked for as text it stays text');
    assert.equal(pasteText(BOARD, 'pg_gone', 'x', { x: 0, y: 0 }).ok, false);
  });

  test('copy then paste of anything on 300 random boards gives ops that all apply and a board that passes the file’s rules', () => {
    for (let seed = 1; seed <= 300; seed += 1) {
      const random = rng(seed);
      const board = randomBoard(seed, 20);
      const page = pick(random, board.pages);
      if (page.items.length === 0) continue;
      const ids = page.items.filter(() => random() < 0.5).map((item) => item.id);
      const copied = copyItems(board, ids, SLUG);
      if (!copied.ok) continue;
      const target = pick(random, board.pages).id;
      const place = random() < 0.5 ? { at: { x: int(random, -3_000, 3_000), y: int(random, -3_000, 3_000) } } : { offset: { dx: 24, dy: 24 } };
      const pasted = pasteItems(board, target, copied.copy.json, place, SLUG);
      if (!pasted.ok) continue;
      const result = applyOps(board, pasted.ops);
      assert.deepEqual(result.skipped, [], `seed ${seed}`);
      const parsed = parseBoard(serializeBoard(result.board));
      assert.ok(parsed.ok, `seed ${seed}: ${parsed.ok ? '' : parsed.fatal.message}`);
      assert.equal(boardIds(result.board).size > boardIds(board).size, true, `seed ${seed}`);
    }
  });

  test('through the open board: a paste is one undo step and is saved', async () => {
    const rig = createRig(BOARD);
    const doc = await rig.open();
    const board = doc.state().board as BoardFile;
    const pasted = pasteItems(board, 'pg_1', jsonOf(['sec_1']), { at: { x: 3_000, y: 3_000 } }, SLUG);
    assert.ok(pasted.ok);
    assert.deepEqual(doc.apply(pasted.ops, 'Paste'), { ok: true, changed: true });
    await rig.drain(doc);
    assert.equal(rig.file().pages[0]?.items.length, 11);
    assert.equal(doc.undo(), true);
    await rig.drain(doc);
    assert.equal(rig.file().pages[0]?.items.length, 8);
    assert.equal(doc.undo(), false);
    doc.dispose();
  });
});
