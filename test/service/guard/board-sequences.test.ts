// Random turns on a board (documentation/specs/phase-5-watch.md, part 5): the user and the agent change everything a board
// holds, in any order, and the agent often saves from a copy it read a while ago. Fixed seeds, so a failure repeats.
//
// Every text either side writes is a word of its own (`U_12`, `A_7`), so the rule needs no list of cases: a word of the
// user's that was in the file before an agent's save is in it after, or has a line that says it is lost.
//
// More seeds: `DC_GUARD_SEEDS=40000 node --test test/service/guard/board-sequences.test.ts` (it prints one short example
// of each kind of failure).

import assert from 'node:assert/strict';
import { test } from 'node:test';

import { boardAdapter, boardEditOf, type BoardEdit } from '../../../src/service/guard/board-adapter.ts';
import { applyOps, invertOps, jsonEqual, opEntities, topicIds } from '../../../src/shared/board/ops.ts';
import { parseBoard } from '../../../src/shared/board/parse.ts';
import { indexBoard } from '../../../src/shared/board/rebase.ts';
import type { BoardFile, BoardOp } from '../../../src/shared/board/schema.ts';
import { serializeBoard } from '../../../src/shared/board/serialize.ts';

type Obj = Record<string, unknown>;
type Who = 'U' | 'A';
const SEEDS = Number(process.env.DC_GUARD_SEEDS ?? 600);

const read = (value: unknown): BoardFile => {
  const result = parseBoard(typeof value === 'string' ? value : JSON.stringify(value));
  assert.ok(result.ok, 'the file opens');
  return result.board;
};
const randomOf = (seed: number) => {
  let state = seed;
  return (): number => {
    state = (state + 0x6d2b79f5) | 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
};

/** Where each word is: the key of the thing that holds it, as the guard's list names it. */
const wordsIn = (board: BoardFile): Map<string, string> => {
  const at = new Map<string, string>();
  const note = (value: unknown, key: string): void => {
    for (const [word] of JSON.stringify(value ?? null).matchAll(/[UA]_\d+w/g)) at.set(word, key);
  };
  const index = indexBoard(board);
  for (const [id, { page }] of index.pages) note({ ...page, items: null }, `page:${id}`);
  for (const [id, { item }] of index.items) note({ ...item, id: null, in: null, from: null, to: null, ...(item.type === 'mindmap' ? { root: null } : {}) }, `item:${id}`);
  for (const [id, { topic, map }] of index.topics) note({ ...topic, id: null, children: null }, `topic:${map}/${id}`);
  return at;
};

const START = {
  schema: 'design-chamber/board@1',
  pages: [
    {
      id: 'pg_1',
      title: 'One',
      items: [
        { id: 'se_1', type: 'section', x: 0, y: 0, w: 900, h: 900, title: 'Section' },
        { id: 'st_1', type: 'sticky', x: 10, y: 10, text: 'First', in: 'se_1' },
        { id: 'st_2', type: 'sticky', x: 400, y: 10, text: 'Second' },
        { id: 'cn_1', type: 'connector', from: { item: 'st_1' }, to: { item: 'st_2' }, label: 'Leads to' },
        { id: 'tb_1', type: 'table', x: 0, y: 1000, rows: [['a', 'b'], ['c', 'd'], ['e', 'f']] },
        { id: 'mm_1', type: 'mindmap', x: 2000, y: 0, root: { id: 'tp_0', text: 'Root', children: [{ id: 'tp_1', text: 'Branch', children: [{ id: 'tp_2', text: 'Leaf' }] }, { id: 'tp_3', text: 'Other' }] } },
      ],
    },
    { id: 'pg_2', title: 'Two', items: [{ id: 'im_1', type: 'image', x: 0, y: 0, w: 100, h: 100, src: 'assets/a.png', alt: 'Picture' }, { id: 'st_4', type: 'sticky', x: 300, y: 0, text: 'Fourth' }] },
  ],
};

/** One turn of `length` steps. Throws at the first thing that is wrong, with what led to it. */
const turn = (seed: number, length: number): void => {
  const random = randomOf(seed);
  const below = (count: number): number => Math.floor(random() * count);
  const pick = <T>(list: readonly T[]): T => list[below(list.length)] as T; // Safe: every caller checks the list is not empty.
  let made = 0;
  const word = (who: Who): string => `${who}_${(made += 1)}w`;
  const newId = (prefix: string, who: Who): string => `${prefix}_${who.toLowerCase()}${(made += 1)}`;

  const newItem = (who: Who, board: BoardFile, page: string): Obj => {
    const x = below(3000);
    const here = board.pages.find((one) => one.id === page)?.items ?? [];
    const inside = here.filter((item) => item.type === 'section' || item.type === 'group');
    const where = inside.length > 0 && random() < 0.4 ? { in: pick(inside).id } : {};
    const solid = here.filter((item) => item.type !== 'connector');
    switch (below(9)) {
      case 0:
        return { id: newId('se', who), type: 'section', x, y: 0, w: 500, h: 500, title: word(who), ...where };
      case 1:
        return { id: newId('tb', who), type: 'table', x, y: 0, rows: [[word(who), ''], ['', word(who)]], ...where };
      case 2:
        return { id: newId('mm', who), type: 'mindmap', x, y: 0, root: { id: newId('tp', who), text: word(who), children: [{ id: newId('tp', who), text: word(who) }] } };
      case 3:
        return { id: newId('im', who), type: 'image', x, y: 0, w: 50, h: 50, src: 'assets/b.png', alt: word(who), ...where };
      case 4:
        return { id: newId('cn', who), type: 'connector', from: solid.length > 0 ? { item: pick(solid).id } : { x: 0, y: 0 }, to: solid.length > 0 ? { item: pick(solid).id } : { x: 9, y: 9 }, label: word(who) };
      case 5:
        return { id: newId('gr', who), type: 'group' };
      case 6:
        return { id: newId('wd', who), type: 'widget', widget: 'checklist', x, y: 0, w: 200, h: 200, tasks: [{ text: word(who) }] };
      default:
        return { id: newId('st', who), type: random() < 0.5 ? 'sticky' : 'text', x, y: 0, text: random() < 0.8 ? word(who) : { blocks: [{ type: 'p', runs: [{ t: word(who), b: true }] }] }, ...where };
    }
  };

  const textKey = (type: unknown): string => (type === 'section' ? 'title' : type === 'image' ? 'alt' : type === 'connector' ? 'label' : type === 'widget' ? 'title' : 'text');

  /** One thing someone does to a board: a few ops at most, as the editor or a careful agent makes them. */
  const change = (board: BoardFile, who: Who): BoardOp[] => {
    const index = indexBoard(board);
    const items = [...index.items.values()];
    const topics = [...index.topics];
    const tables = items.filter(({ item }) => item.type === 'table');
    const page = pick(board.pages);
    const made_: unknown[] = ((): unknown[] => {
      const roll = below(100);
      if (roll < 14) {
        const words = items.filter(({ item }) => !['table', 'mindmap', 'group'].includes(item.type));
        if (words.length === 0) return [];
        const { item } = pick(words);
        return [{ op: 'set', id: item.id, props: { [textKey(item.type)]: word(who), ...(who === 'U' ? { by: 'user' } : {}) } }];
      }
      if (roll < 22 && items.length > 0) return [{ op: 'set', id: pick(items).item.id, props: random() < 0.5 ? { x: below(9000), y: below(9000) } : { color: pick(['blue', 'green', 'pink']) } }];
      if (roll < 34) return [{ op: 'add', page: page.id, item: newItem(who, board, page.id), ...(random() < 0.3 ? { index: 0 } : {}) }];
      if (roll < 41 && items.length > 0) return [...new Set([pick(items).item.id, ...(random() < 0.3 ? [pick(items).item.id] : [])])].map((id) => ({ op: 'remove', id }));
      if (roll < 48 && items.length > 0 && board.pages.length > 1) {
        const moving = pick(items);
        const to = pick(board.pages.filter((one) => one.id !== moving.page)).id;
        // A section takes what is in it along.
        return [moving, ...items.filter(({ item, page: at }) => at === moving.page && item.in === moving.item.id)].map(({ item }) => ({ op: 'move-to-page', id: item.id, page: to }));
      }
      if (roll < 51 && items.length > 0) return [{ op: 'z', id: pick(items).item.id, index: below(4) }];
      if (roll < 54) {
        const holders = page.items.filter((item) => item.type === 'section' || item.type === 'group');
        return page.items.length > 0 ? [{ op: 'set', id: pick(page.items).id, props: { in: holders.length > 0 && random() < 0.7 ? pick(holders).id : null } }] : [];
      }
      if (roll < 58) return [{ op: 'page-add', page: { id: newId('pg', who), title: word(who), parent: random() < 0.3 ? page.id : null }, index: below(board.pages.length + 1) }];
      if (roll < 61) return [{ op: 'page-set', id: page.id, props: { title: word(who) } }];
      if (roll < 64) return board.pages.length > 1 ? [{ op: 'page-remove', id: page.id }] : [];
      if (roll < 65) return [{ op: 'page-move', id: page.id, parent: null, index: below(board.pages.length) }];
      if (roll < 82 && topics.length > 0) {
        const [id, { map, parent }] = pick(topics);
        const same = topics.filter(([, one]) => one.map === map).map(([one]) => one);
        const kind = below(10);
        if (kind < 3) return [{ op: 'topic-set', map, id, props: { text: word(who) } }];
        if (kind < 6) return [{ op: 'topic-add', map, parent: id, index: below(3), topic: { id: newId('tp', who), text: word(who), ...(random() < 0.3 ? { children: [{ id: newId('tp', who), text: word(who) }] } : {}) } }];
        if (kind < 8) return parent === null ? [] : [{ op: 'topic-remove', map, id }];
        return [{ op: 'topic-move', map, id, parent: pick(same), index: below(3) }];
      }
      if (tables.length === 0) return [];
      const { item } = pick(tables);
      const rows = item.rows as unknown[][]; // Safe: a parsed table has rows.
      const width = Math.max(0, ...rows.map((row) => row.length));
      if (rows.length === 0 || width === 0) return [];
      const kind = below(10);
      if (kind < 7) return [{ op: 'cells', id: item.id, cells: [{ r: below(rows.length), c: below(width), value: word(who) }] }];
      const line = kind < 9 ? 'rows' : 'cols';
      const count = line === 'rows' ? rows.length : width;
      if (random() < 0.5 && count > 1) return [{ op: line, id: item.id, at: below(count), insert: 0, remove: 1 }];
      return [{ op: line, id: item.id, at: below(count + 1), insert: 1, remove: 0, ...(random() < 0.5 ? { data: [Array.from({ length: line === 'rows' ? width : rows.length }, () => word(who))] } : {}) }];
    })();
    return made_ as BoardOp[]; // Safe: written out above in the shape of `BoardOp`; a wrong one is skipped by `applyOps`.
  };

  let disk = read(START);
  const copies = [disk];
  let held: BoardEdit[] = [];
  let undo: BoardOp[] = [];
  const log: string[] = [];
  /** What the user removed, and what they set on what is still there: none of it is the agent's to have back. */
  const removed = new Set<string>();
  const touched = new Set<string>();
  const older = new Set<string>();
  /** The user's words in something they removed that the agent brought back: theirs no longer, and no harm. */
  const free = new Set<string>();
  /** Where the user put each thing last, and the colour and place they gave it. */
  const pageOf = new Map<string, string>();
  const looks = new Map<string, Obj>();
  /** The file before an agent's save that nobody looked at; the user's next save is on top of that one. */
  let unseen: BoardFile | null = null;

  const wrong = (kind: string, more: string): never => assert.fail(`${kind}\n${more}\n${log.join('\n')}`);
  /** The rule: the user's words of before are there now or said to be lost, and no older ones came back. */
  const check = (before: ReadonlyMap<string, string>, now: BoardFile, lost: ReadonlySet<string>): void => {
    const after = wordsIn(now);
    for (const [one, key] of before) {
      if (!one.startsWith('U') || after.has(one) || older.has(one) || free.has(one) || lost.has(key)) continue;
      const map = /^topic:(.*)\//.exec(key)?.[1];
      if (map === undefined || !lost.has(`item:${map}`)) wrong(`the user's words are gone (${key.split(':')[0]})`, `${one} of ${key}, lost ${JSON.stringify([...lost])}`);
    }
    const at = indexBoard(now);
    for (const [id, { item, page }] of at.items) {
      const wanted = pageOf.get(id);
      if (wanted !== undefined && wanted !== page && !removed.has(wanted)) wrong('an item is not on the page the user put it on', id);
      for (const [name, value] of Object.entries(looks.get(id) ?? {})) if (!jsonEqual((item as Obj)[name] ?? null, value)) wrong(`the user's ${name} is gone`, id);
    }
    for (const id of removed) if (at.items.has(id) || at.topics.has(id)) wrong('what the user removed is back', id);
    for (const [one, key] of after) if (older.has(one) && !lost.has(key)) wrong("the user's older words are back", `${one} of ${key}`);
  };
  for (let step = 0; step < length; step += 1) {
    if (random() < 0.55) {
      const ops = random() < 0.1 && undo.length > 0 ? undo : change(disk, 'U');
      const { board: next, skipped } = applyOps(disk, ops);
      if (ops.length === 0 || skipped.length > 0) continue;
      undo = invertOps(disk, ops);
      const edit = boardEditOf(`e_${String(step).padStart(8, '0')}`, step + 1, disk, ops);
      if (edit !== null) held = boardAdapter.fold(held, edit);
      // The service may stop at any time: what is held is always what `held.json` gives back.
      held = held.map((one) => {
        const { json, blob } = boardAdapter.toJson(one);
        const back = boardAdapter.fromJson(JSON.parse(JSON.stringify(json)), blob);
        assert.ok(back !== null, 'held edits are read back');
        return back;
      });
      const [was, now] = [indexBoard(disk), indexBoard(next)];
      for (const kind of ['pages', 'items', 'topics'] as const) {
        for (const id of was[kind].keys()) if (!now[kind].has(id)) {
          removed.add(id);
          looks.delete(id);
          pageOf.delete(id);
        }
        for (const id of now[kind].keys()) if (!was[kind].has(id)) removed.delete(id);
      }
      for (const op of ops) {
        for (const key of opEntities(op)) touched.add(key);
        // Whoever changes a thing wants it there, also one they removed before.
        for (const id of [...['id', 'map', 'parent'].map((name) => (op as Obj)[name]), ...(op.op === 'add' ? [op.item.id, op.page] : op.op === 'topic-add' ? topicIds(op.topic) : [])]) if (typeof id === 'string' && (now.items.has(id) || now.pages.has(id) || now.topics.has(id)) && removed.delete(id)) {
          // With what is in it.
          for (const [one, { map }] of now.topics) if (map === id) removed.delete(one);
          for (const [one, key] of wordsIn(next)) if (key === `item:${id}` || key.startsWith(`topic:${id}/`) || key.endsWith(`/${id}`) || key === `page:${id}`) if (older.delete(one)) free.add(one);
        }
        if (op.op === 'add') looks.delete(String(op.item.id));
        if (op.op === 'add') pageOf.set(String(op.item.id), op.page);
        if (op.op === 'move-to-page') pageOf.set(op.id, op.page);
        if (op.op === 'set') looks.set(op.id, { ...looks.get(op.id), ...Object.fromEntries(Object.entries(op.props).filter(([name]) => ['x', 'y', 'color'].includes(name))) });
        if (op.op === 'topic-add') for (const id of topicIds(op.topic)) touched.add(`topic:${op.map}/${id}`);
      }
      const [before, after] = [wordsIn(disk), wordsIn(next)];
      for (const one of before.keys()) if (one.startsWith('U') && !after.has(one)) older.add(one);
      const written = JSON.stringify(ops);
      for (const one of after.keys()) if (!before.has(one) || written.includes(`${one}`)) older.delete(one);
      log.push(`user  ${JSON.stringify(ops)}`);
      if (unseen !== null) {
        const unseenAt = indexBoard(unseen);
        // As `Guard.note` does: the earlier edits are put back into what this save left.
        const merged = boardAdapter.apply(serializeBoard(next), held);
        const settled = merged.text === null ? next : read(merged.text);
        // What this save wrote over or removed is the user's own doing, also where they saw the agent's words there.
        const kept = new Map([...wordsIn(unseen)].filter(([one, key]) => {
          if (after.has(one)) return true;
          const map = /^topic:(.*)\//.exec(key)?.[1] ?? '';
          for (let id = key.startsWith('topic:') ? (unseenAt.topics.get(key.slice(key.lastIndexOf('/') + 1))?.parent ?? null) : null; id !== null; id = unseenAt.topics.get(id)?.parent ?? null) if (removed.has(id)) return false;
          if (before.has(one) || removed.has(map) || removed.has(key.replace(/^(item|page):|^topic:.*\//, ''))) return false;
          return !ops.some((op) => {
            if (op.op !== 'cells') return opEntities(op).some((touch) => touch === key);
            // In a table the agent reshaped, the cell written is maybe the one the word was in.
            const lines = (at: ReturnType<typeof indexBoard>): number[] => ((at.items.get(op.id)?.item as Obj | undefined)?.rows as unknown[][] | undefined)?.map((row) => row.length) ?? [];
            if (key === `item:${op.id}` && !jsonEqual(lines(unseenAt), lines(was))) return true;
            return op.cells.some(({ r, c }) => key === `item:${op.id}` && JSON.stringify((unseenAt.items.get(op.id)?.item as Obj | undefined)?.rows).includes(one) && JSON.stringify(((unseenAt.items.get(op.id)?.item as Obj).rows as unknown[][])[r]?.[c] ?? null).includes(one));
          });
        }));
        check(kept, settled, new Set(merged.lost.map((one) => one.key)));
        unseen = null;
        disk = settled;
      } else disk = next;
      copies.push(disk);
      continue;
    }
    const from = random() < 0.6 ? copies.length - 1 : Math.max(0, copies.length - 1 - below(4));
    let theirs = copies[from] as BoardFile; // Safe: `from` is a place in the list.
    const did: BoardOp[] = [];
    for (let n = below(3); n >= 0; n -= 1) {
      const ops = change(theirs, 'A');
      const result = applyOps(theirs, ops);
      if (result.skipped.length > 0) continue;
      theirs = result.board;
      did.push(...ops);
    }
    if (unseen === null && random() < 0.15) {
      unseen = disk;
      disk = theirs;
      copies.push(disk);
      log.push(`agent, unseen, from ${from} of ${copies.length - 2} ${JSON.stringify(did)}`);
      continue;
    }
    const text = serializeBoard(theirs);
    const merged = boardAdapter.apply(text, held);
    const before = wordsIn(unseen ?? disk);
    unseen = null;
    disk = merged.text === null ? theirs : read(merged.text);
    copies.push(disk);
    const lost = new Set(merged.lost.map((one) => one.key));
    log.push(`agent from ${from} of ${copies.length - 2} ${JSON.stringify(did)}`);
    check(before, disk, lost);
    const after = wordsIn(disk);

    const [t, now] = [indexBoard(theirs), indexBoard(disk)];
    for (const [id, { item, page }] of t.items) {
      if (removed.has(id) || removed.has(page)) continue;
      const there = now.items.get(id)?.item;
      if (there === undefined) wrong("the agent's item is gone", id);
      else if (!touched.has(`item:${id}`)) for (const key of Object.keys(item)) if (key !== 'root' && !jsonEqual((item as Obj)[key], (there as Obj)[key])) wrong(`the agent's item.${key} is undone`, id);
    }
    for (const [id, { topic, map, parent }] of t.topics) {
      if (removed.has(id) || removed.has(map) || !now.items.has(map)) continue;
      const there = now.topics.get(id)?.topic;
      let under = parent;
      while (under !== null && !removed.has(under)) under = t.topics.get(under)?.parent ?? null;
      if (there === undefined && under === null) wrong("the agent's topic is gone", id);
      if (there !== undefined && !touched.has(`topic:${map}/${id}`) && !touched.has(`item:${map}`) && !jsonEqual(topic.text, there.text)) wrong("the agent's topic text is undone", id);
    }
    const again = boardAdapter.apply(serializeBoard(disk), held);
    if (again.text !== null && !jsonEqual(wordsIn(read(again.text)).size, after.size)) wrong('a second look changes the words', '');
  }
};

test('whatever the user and the agent do in a turn, no word of the user’s goes without a line', { timeout: 600_000 }, () => {
  const kinds = new Map<string, { count: number; first: string }>();
  for (const length of [5, 9, 16]) {
    for (let seed = 1; seed <= SEEDS; seed += 1) {
      try {
        turn(seed * 31 + length, length);
      } catch (error) {
        const text = error instanceof Error ? error.message : String(error);
        const kind = text.split('\n')[0] ?? '';
        const seen = kinds.get(kind);
        kinds.set(kind, { count: (seen?.count ?? 0) + 1, first: seen === undefined || text.length < seen.first.length ? text : seen.first });
      }
    }
  }
  assert.equal(kinds.size, 0, [...kinds.values()].sort((a, b) => b.count - a.count).map(({ count, first }) => `x${count} ${first}`).join('\n\n'));
});
