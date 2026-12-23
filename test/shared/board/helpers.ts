// Shared fixtures for the board core tests: a seeded random number source (no Math.random, so every property test
// replays), a board builder, and a random board generator that uses every W1 item type, unknown types and unknown keys.

import { applyOps, topicIds } from '../../../src/shared/board/ops.ts';
import { parseBoard } from '../../../src/shared/board/parse.ts';
import type { BoardFile, BoardItem, BoardOp, BoardPage, BoardProps } from '../../../src/shared/board/schema.ts';
import type { JsonObject } from '../../../src/shared/types.ts';
import { serializeBoard } from '../../../src/shared/board/serialize.ts';

/** mulberry32: a small seeded generator, the same sequence on every run. */
export const rng = (seed: number): (() => number) => {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
};

export const pick = <T>(random: () => number, list: readonly T[]): T => list[Math.floor(random() * list.length)] as T;
export const int = (random: () => number, min: number, max: number): number => min + Math.floor(random() * (max - min + 1));

export const board = (pages: BoardPage[], extra: Record<string, unknown> = {}): BoardFile => ({ schema: 'design-chamber/board@1', pages, ...extra }) as BoardFile;
export const page = (id: string, items: Record<string, unknown>[], extra: Record<string, unknown> = {}): BoardPage => ({ id, title: `Page ${id}`, items: items as BoardItem[], ...extra }) as BoardPage;
export const text = (value: unknown): string => JSON.stringify(value);

/** Parses and fails the test with the problem when the board is not accepted. */
export const parsed = (value: unknown): BoardFile => {
  const result = parseBoard(typeof value === 'string' ? value : JSON.stringify(value));
  if (!result.ok) throw new Error(`expected the board to parse: ${result.fatal.message}`);
  return result.board;
};

export const roundTrip = (value: BoardFile): BoardFile => parsed(serializeBoard(value));

/** A deep copy through JSON (boards are JSON). */
export const clone = <T>(value: T): T => JSON.parse(JSON.stringify(value)) as T;

const WORDS = ['plan', 'risk', 'idea', 'Q1', 'launch', 'pricing', 'ship it', 'naïve café', '東京', '🙂 ok'];

/**
 * A random valid board: 1 to 3 pages, sections (some nested, some arranged), stickies, text, shapes, connectors
 * between items, a mind map, an unknown item type, and unknown keys on the file, pages and items.
 */
export const randomBoard = (seed: number, size = 30): BoardFile => {
  const random = rng(seed);
  const pages: BoardPage[] = [];
  const pageCount = int(random, 1, 3);
  let next = 0;
  const id = (prefix: string): string => `${prefix}_${seed}_${(next += 1)}`;
  for (let p = 0; p < pageCount; p += 1) {
    const items: Record<string, unknown>[] = [];
    const sections: string[] = [];
    const placeable: string[] = [];
    const count = int(random, 0, size);
    for (let n = 0; n < count; n += 1) {
      const roll = random();
      const base: Record<string, unknown> = {};
      if (random() < 0.5) Object.assign(base, { x: int(random, -2000, 2000), y: int(random, -2000, 2000) });
      if (random() < 0.3) Object.assign(base, { w: int(random, 40, 400), h: int(random, 40, 400) });
      if (sections.length > 0 && random() < 0.3) base.in = pick(random, sections);
      if (random() < 0.15) base[`agentKey${n}`] = { nested: [1, 'two', null] };
      if (roll < 0.3) {
        const item = { id: id('st'), type: 'sticky', text: pick(random, WORDS), color: pick(random, ['yellow', 'blue', 'pink', '#ff8800']), ...base };
        items.push(item);
        placeable.push(item.id);
      } else if (roll < 0.45) {
        const item = { id: id('tx'), type: 'text', text: { blocks: [{ type: 'p', runs: [{ t: pick(random, WORDS), b: true }, { t: ' more' }] }] }, size: pick(random, ['s', 'm', 'xl', 24]), ...base };
        items.push(item);
        placeable.push(item.id);
      } else if (roll < 0.6) {
        const item = { id: id('sh'), type: 'shape', shape: pick(random, ['rect', 'ellipse', 'diamond', 'rounded']), text: pick(random, WORDS), ...base };
        items.push(item);
        placeable.push(item.id);
      } else if (roll < 0.7 && sections.length < 6) {
        const section: Record<string, unknown> = { id: id('sec'), type: 'section', title: pick(random, WORDS), arrange: pick(random, ['grid', 'row', 'column', 'flow-down', 'flow-right']), ...base };
        // Keep section nesting within the cap: only top-level sections hold sections.
        if (typeof section.in === 'string' && items.find((item) => item.id === section.in)?.in !== undefined) delete section.in;
        items.push(section);
        sections.push(section.id as string);
      } else if (roll < 0.82 && placeable.length >= 2) {
        const from = pick(random, placeable);
        const to = pick(random, placeable);
        const { in: _skip, ...rest } = base;
        items.push({ id: id('c'), type: 'connector', from: { item: from }, to: random() < 0.2 ? { x: 10, y: 20 } : { item: to }, route: pick(random, ['straight', 'elbow']), label: random() < 0.3 ? pick(random, WORDS) : undefined, ...rest });
      } else if (roll < 0.86) {
        items.push({ id: id('mm'), type: 'mindmap', layout: 'right', root: { id: id('t'), text: 'Root', children: [{ id: id('t'), text: 'A', children: [{ id: id('t'), text: 'A1' }] }, { id: id('t'), text: 'B' }] }, ...base });
      } else if (roll < 0.9) {
        items.push({ id: id('fut'), type: 'hologram', beam: 3, ...base });
      } else {
        const item = { id: id('st'), type: 'sticky', ...base };
        items.push(item);
        placeable.push(item.id);
      }
    }
    // JSON.stringify drops undefined labels; do the same here so the object equals its own round trip.
    pages.push(clone(page(id('p'), items, random() < 0.3 ? { pageKey: p } : {})));
  }
  return board(pages, random() < 0.5 ? { settings: { grid: 'dots' }, futureKey: { a: 1 } } : {});
};

/**
 * A random sequence of valid ops against `start`, each chosen against the board the earlier ones made: sets (geometry,
 * content, unknown keys, deletes), adds, removes, z, moves between pages, topic ops, page ops, board sets and table ops.
 */
export const randomOps = (start: BoardFile, seed: number, count: number, prefix = 'new'): BoardOp[] => {
  const random = rng(seed);
  let current = start;
  const ops: BoardOp[] = [];
  let fresh = 0;
  const freshId = (): string => `${prefix}_${seed}_${(fresh += 1)}`;
  for (let n = 0; n < count; n += 1) {
    const pages = current.pages;
    const items = pages.flatMap((p) => p.items.map((item) => ({ page: p, item })));
    const maps = items.filter((entry) => entry.item.type === 'mindmap');
    const tables = items.filter((entry) => entry.item.type === 'table');
    const roll = random();
    let op: BoardOp | null = null;
    const anyItem = items.length > 0 ? pick(random, items) : null;
    if (roll < 0.3 && anyItem !== null) {
      const props = pick(random, [
        { x: int(random, -500, 500), y: int(random, -500, 500) },
        { w: int(random, 20, 300) },
        { color: pick(random, ['blue', 'pink', null]) },
        { text: pick(random, ['edited', 'changed again', 'x']) },
        { [`userKey${int(random, 0, 3)}`]: pick(random, [1, 'v', null, { deep: [1] }]) },
        { lock: pick(random, [true, null]) },
      ]) as BoardProps;
      op = { op: 'set', id: anyItem.item.id, props };
    } else if (roll < 0.42) {
      const target = pick(random, pages);
      const item: JsonObject = { id: freshId(), type: 'sticky', text: 'added' };
      if (random() < 0.5) Object.assign(item, { x: int(random, 0, 100), y: int(random, 0, 100) });
      op = random() < 0.5 ? { op: 'add', page: target.id, item } : { op: 'add', page: target.id, item, index: int(random, 0, target.items.length) };
    } else if (roll < 0.5 && anyItem !== null) {
      op = { op: 'remove', id: anyItem.item.id };
    } else if (roll < 0.56 && anyItem !== null) {
      op = { op: 'z', id: anyItem.item.id, index: int(random, 0, anyItem.page.items.length) };
    } else if (roll < 0.6 && anyItem !== null && pages.length > 1) {
      op = { op: 'move-to-page', id: anyItem.item.id, page: pick(random, pages).id, index: int(random, 0, 3) };
    } else if (roll < 0.7 && maps.length > 0) {
      const map = pick(random, maps).item;
      const ids = topicIds(map.root);
      const topic = pick(random, ids);
      const which = random();
      if (which < 0.35) op = { op: 'topic-add', map: map.id, parent: topic, index: int(random, 0, 2), topic: { id: freshId(), text: 'new topic' } };
      else if (which < 0.65) op = { op: 'topic-set', map: map.id, id: topic, props: { text: pick(random, ['renamed', 'again']), color: pick(random, ['green', null]) } };
      else if (which < 0.85) op = { op: 'topic-remove', map: map.id, id: topic };
      else op = { op: 'topic-move', map: map.id, id: topic, parent: pick(random, ids), index: int(random, 0, 2) };
    } else if (roll < 0.74 && pages.length < 8) {
      op = { op: 'page-add', page: { id: freshId(), title: 'New page', parent: null }, index: int(random, 0, pages.length) };
    } else if (roll < 0.78) {
      op = { op: 'page-set', id: pick(random, pages).id, props: { title: pick(random, ['Renamed', 'Ideas']), present: pick(random, [null, []]) } };
    } else if (roll < 0.8 && pages.length > 1) {
      op = { op: 'page-remove', id: pick(random, pages).id };
    } else if (roll < 0.83) {
      const moving = pick(random, pages);
      const parent = random() < 0.5 ? null : pick(random, pages).id;
      op = { op: 'page-move', id: moving.id, parent: parent === moving.id ? null : parent, index: int(random, 0, pages.length - 1) };
    } else if (roll < 0.87) {
      op = { op: 'board-set', props: pick(random, [{ settings: { grid: 'lines' } }, { settings: null }, { style: { stroke: 2 } }]) as unknown as BoardProps };
    } else if (tables.length === 0) {
      op = { op: 'add', page: pick(random, pages).id, item: { id: freshId(), type: 'table', rows: [['a', 'b'], [1, 2]], cols: [{ w: 100 }, { w: 120 }] } };
    } else {
      const table = pick(random, tables).item as unknown as { id: string; rows: unknown[][] };
      const height = table.rows.length;
      const width = table.rows[0]?.length ?? 0;
      const which = random();
      if (which < 0.5 && height > 0 && width > 0) op = { op: 'cells', id: table.id, cells: [{ r: int(random, 0, height - 1), c: int(random, 0, width - 1), value: pick(random, ['x', 3, null]) }] };
      else if (which < 0.75) op = { op: 'rows', id: table.id, at: int(random, 0, height), insert: 1, remove: 0, data: [Array.from({ length: width }, () => 'r')] };
      else if (width > 1) op = { op: 'cols', id: table.id, at: 0, insert: 0, remove: 1 };
    }
    if (op === null) continue;
    ops.push(op);
    current = applyOps(current, [op]).board;
  }
  return ops;
};
