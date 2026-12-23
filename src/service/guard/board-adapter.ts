// The guard's rules for a board file (documentation/specs/phase-5-watch.md, part 5, "Board adapter"): `board.json` and a
// canvas's `drawings.json`. Pure: no disk, no clock.
//
// What is held is not the user's operations but what the user wants, thing by thing (`Want`): the last value of every key
// they set, where they put it, the cells they wrote, what they removed. The agent may save from any copy it ever read, with
// some, all or none of that in it, and a want means the same on each of them: make it so, or it is so already. Operations
// replayed on such a file do not (a row goes in twice, an older word comes back over a newer one).
//
// Two steps, both on whole boards:
//   - `fold`: after a save the board on disk is the truth, so the wants are read off it. Earlier wants are met on it first:
//     the user may have saved on top of an agent's save nobody has looked at.
//   - `meet`: the wants put into the agent's file. Everything else in it stays, also what the agent put under a topic or on a
//     page the user removed. At the end every want is checked against the result, whatever the steps before did: one that
//     isn't met is `lost` and gets its line.

import { invertDiff, quoteText } from '../../shared/board/diff.ts';
import { applyOps, createApplier, findTopic, itemKey, jsonEqual, opEntities, pageKey, topicIds, topicKey, type BoardApplier } from '../../shared/board/ops.ts';
import { isObject, own, parseBoard, parseOps } from '../../shared/board/parse.ts';
import { withSavedPlacement } from '../../shared/board/placement.ts';
import { indexBoard, type BoardIndex } from '../../shared/board/rebase.ts';
import type { BoardFile, BoardItem, BoardOp, BoardPage, BoardProps, EntityKey } from '../../shared/board/schema.ts';
import { serializeBoard } from '../../shared/board/serialize.ts';
import { mergeCell } from '../../shared/board/table/fill.ts';
import { BOARD_FILE, BOARD_FILE_BYTES_MAX, BOARD_ID_PATTERN, BOARD_ITEMS_MAX, BOARD_PATCH_OPS_MAX, EDIT_ID_PATTERN, KEPT_WORDS_MAX } from '../../shared/limits.ts';
import { stripDisplayControls } from '../../shared/display-text.ts';
import { DRAWINGS_FILE, emptyDrawings } from '../../shared/drawings.ts';
import type { JsonObject, JsonValue, KeptEntry } from '../../shared/types.ts';

type Obj = Record<string, unknown>;

// ---- what every adapter answers ----

/** What every held edit carries, whatever the file. */
export type HeldEdit = { id: string; at: number };

/** One of the user's changes that met the agent's save: put back, or its place is gone. */
export type KeptDraft = {
  /** The same thing gets the same key every time, so one thing is one line in the list. */
  key: string;
  what: KeptEntry['what'];
  /** How to give the agent's version back, read only by `useAgents`; null when there is none (or it was too large). */
  undo: JsonValue | null;
};

export type GuardApply = {
  /** The file with the user's changes back in it; null when there is nothing to write. */
  text: string | null;
  kept: KeptDraft[];
  lost: KeptDraft[];
  /** The file does not open as what it should be (half written, or of a newer build), so nothing in it was looked at. */
  unread?: true;
};

export type GuardAdapter<Edit extends HeldEdit> = {
  /** The names this adapter protects, as we write them. The guard opens no other name. */
  readonly names: (rel: string) => string | null;
  /** The most of the file that is read. */
  readonly maxBytes: number;
  /** What a missing file reads as; null: a missing file is left missing. */
  readonly empty: (name: string) => string | null;
  /** One more save of the user's. Later edits to the same thing join the first. */
  fold: (held: readonly Edit[], next: Edit) => Edit[];
  /** The held edits without the oldest `count`. */
  drop: (held: readonly Edit[], count: number) => Edit[];
  /** Pure; a file that can't be read gives nothing to do, and says so (`unread`). */
  apply: (theirs: string, held: readonly Edit[]) => GuardApply;
  /** The agent's version of one kept thing back in the file; null when that thing has changed since. */
  useAgents: (now: string, undo: JsonValue) => string | null;
  /** The held edits without what was done to one thing. */
  release: (held: readonly Edit[], key: string) => Edit[];
  /** Everything held, as lines of the list: what is said when the file can't even be read any more. */
  lose: (held: readonly Edit[]) => KeptDraft[];
  /** The keys of what is in `before` and no longer in `after`: a page takes its notes with it. */
  gone: (before: string, after: string) => string[];
  /** `blob`: a large part kept in a file of its own. */
  toJson: (edit: Edit) => { json: JsonObject; blob: string | null };
  /** Everything is judged again: anything in the folder can have written it. */
  fromJson: (json: unknown, blob: string | null) => Edit | null;
};

// ---- a board's held edit ----

type TableOp = Extract<BoardOp, { op: 'cells' | 'rows' | 'cols' }>;
/** The neighbours the user left it between; null: none on that side. */
type Order = { after: string | null; before: string | null };

/** What the user wants of one thing. */
export type Want = {
  key: EntityKey;
  /** The last value the user gave each key (null: they took it off). */
  props: BoardProps;
  /** Its page, or the topic or page it is under, is the user's choice. */
  placed?: true;
  order?: Order;
  /** The topics that came with it when the user added it, with their own keys. */
  topics?: [id: string, props: BoardProps][];
  /** The user's row, column and cell changes since `Kit.was`. */
  table?: TableOp[];
  /** Some of the cells had no place any more when the user saved on top of the agent's save. */
  cellsLost?: true;
  /** The user removed it: every id that went then, and its line. */
  gone?: string[];
  line?: KeptEntry['what'];
};

/** What a want can need besides itself. `mine`: the wanted things whole, on their pages; `was`: tables before `Want.table`. */
export type Kit = { mine: BoardFile; was: BoardItem[] };

/** When its part of `held.json` can't be read: what is in the agent's file still gets the user's values, the rest is said. */
const NO_KIT: Kit = { mine: { schema: 'design-chamber/board@1', pages: [] }, was: [] };

export type BoardEdit = HeldEdit & {
  wants: Want[];
  /** On the first held edit only. */
  kit?: Kit;
  /** A save on its way into `fold`, never held like this. */
  save?: { before: BoardFile; ops: BoardOp[] };
};

/**
 * A save's changes as an edit to hold; null when the user did nothing in it (Design Chamber gave items their first place:
 * that yields to the agent, as in a merge).
 */
export const boardEditOf = (id: string, at: number, board: BoardFile, ops: readonly BoardOp[]): BoardEdit | null => {
  const before = withSavedPlacement(board, ops);
  if (before === board) return ops.length === 0 ? null : { id, at, wants: [], save: { before, ops: [...ops] } };
  const was = indexBoard(board);
  const placed = new Set<string>();
  const users = ops.filter((op) => {
    if (op.op !== 'set' || placed.has(op.id) || !Object.keys(op.props).every((key) => key === 'x' || key === 'y')) return true;
    const item = was.items.get(op.id)?.item;
    if (item === undefined || (typeof item.x === 'number' && typeof item.y === 'number')) return true;
    placed.add(op.id);
    return false;
  });
  return users.length === 0 ? null : { id, at, wants: [], save: { before, ops: users } };
};

const idOfKey = (key: string): string => key.replace(/^(item|page):/, '').replace(/^topic:[^/]*\//, '');
const mapOfKey = (key: string): string | null => /^topic:([^/]*)\//.exec(key)?.[1] ?? null;
const without = (value: Obj, keys: readonly string[]): BoardProps => Object.fromEntries(Object.entries(value).filter(([key]) => !keys.includes(key))) as BoardProps;
const wantsOf = (held: readonly BoardEdit[]): Want[] => held.flatMap((edit) => edit.wants);

// ---- tables ----
// Rows and columns have no ids, so what the user did to a table is held as they did it, from the table as it was.

const rowsOf = (item: unknown): JsonValue[][] => {
  const rows = isObject(item) ? own(item, 'rows') : undefined;
  return Array.isArray(rows) ? rows.map((row) => (Array.isArray(row) ? (row as JsonValue[]) : [])) : [];
};
const shapeOf = (rows: readonly (readonly unknown[])[]): string => rows.map((row) => row.length).join(',');
const isBlank = (value: unknown): boolean => value === undefined || value === null || value === '';
const withTable = (item: BoardItem, rows: JsonValue[][], cols?: unknown): BoardItem => ({ ...item, rows, ...(cols === undefined ? {} : { cols }) }) as BoardItem;

/** One table with ops made on it, and nothing around it. */
const tableAfter = (item: BoardItem, ops: readonly TableOp[]): BoardItem => {
  const alone = { schema: 'design-chamber/board@1', pages: [{ id: 'pg', title: '', items: [item] }] } as BoardFile;
  return applyOps(alone, ops.map((op) => ({ ...op, id: item.id }))).board.pages[0]?.items[0] ?? item;
};

/** `past`: every value the user knew it with. */
type Written = { r: number; c: number; before: JsonValue; after: JsonValue; past: JsonValue[] };

/** The cells the user wrote, where they are once all of `ops` are made, with what each held before and holds after. */
const writtenCells = (was: BoardItem, ops: readonly TableOp[]): Written[] => {
  let cells: Written[] = [];
  let now = was;
  for (const op of ops) {
    const before = rowsOf(now);
    now = tableAfter(now, [op]);
    if (op.op === 'cells') {
      for (const { r, c, value } of op.cells) {
        const known = cells.find((cell) => cell.r === r && cell.c === c);
        const old = before[r]?.[c] ?? '';
        if (known !== undefined) Object.assign(known, { after: value, past: [...known.past, value] });
        else cells.push({ r, c, before: old, after: value, past: [old, value] });
      }
      continue;
    }
    const line = op.op === 'rows' ? 'r' : 'c';
    cells = cells.filter((cell) => cell[line] < op.at || cell[line] >= op.at + op.remove).map((cell) => (cell[line] < op.at ? cell : { ...cell, [line]: cell[line] + op.insert - op.remove }));
    (op.data ?? []).slice(0, op.insert).forEach((values, n) => {
      if (Array.isArray(values)) values.forEach((value, k) => !isBlank(value) && cells.push({ r: line === 'r' ? op.at + n : k, c: line === 'c' ? op.at + n : k, before: '', after: value, past: ['', value] }));
    });
  }
  return cells;
};

/** How often a value is in the table, that one place aside. */
const countElsewhere = (rows: readonly JsonValue[][], value: JsonValue, r: number, c: number): number =>
  rows.reduce((sum, row, y) => sum + row.filter((cell, x) => (y !== r || x !== c) && jsonEqual(cell, value)).length, 0);

/** A whole line of `was` is at another place in `now` and not at its own: lines came and went, though as many are left. */
const linesMoved = (was: readonly JsonValue[][], now: readonly JsonValue[][]): boolean => {
  const moved = (a: readonly JsonValue[][], b: readonly JsonValue[][]): boolean => a.some((line, n) => line.some((cell) => !isBlank(cell)) && !jsonEqual(line, b[n]) && b.some((one, k) => k !== n && jsonEqual(one, line) && !jsonEqual(a[k], line)));
  const across = (rows: readonly JsonValue[][]): JsonValue[][] => (rows[0] ?? []).map((_, c) => rows.map((row) => row[c] ?? ''));
  return moved(was, now) || moved(across(was), across(now));
};

/** The user's changes in the agent's copy of a table. `lost`: a cell of the user's has no place there any more. */
const meetTable = (theirs: BoardItem, was: BoardItem, ops: readonly TableOp[]): { item: BoardItem; lost: boolean } => {
  const written = writtenCells(was, ops);
  const mine = rowsOf(tableAfter(was, ops));
  // Which of the user's own states their copy is from: the one of the same shape that it has the most cells of. Never one
  // without a word of the user's that is in their copy, also one the user has taken out since.
  const has = (rows: readonly JsonValue[][], value: JsonValue): boolean => rows.some((row) => row.some((cell) => jsonEqual(cell, value)));
  const everWritten = ops.flatMap((op) => (op.op === 'cells' ? op.cells.map(({ value }) => value) : (op.data ?? []).flat())) as JsonValue[]; // Safe: cells and lines of parsed ops.
  const read = everWritten.filter((word) => !isBlank(word) && has(rowsOf(theirs), word));
  const shape = shapeOf(rowsOf(theirs));
  let from = -1;
  let best = -1;
  let state = was;
  let closest: JsonValue[][] = [];
  for (let n = 0; n <= ops.length; n += 1) {
    const op = ops[n - 1];
    if (op !== undefined) state = tableAfter(state, [op]);
    const rows = rowsOf(state);
    if (shapeOf(rows) !== shape || !read.every((word) => has(rows, word))) continue;
    const same = rowsOf(theirs).reduce((sum, row, r) => sum + row.filter((cell, c) => jsonEqual(cell, rows[r]?.[c])).length, 0);
    if (same >= best) [from, best, closest] = [n, same, rows];
  }
  if (from !== -1 && linesMoved(closest, rowsOf(theirs))) from = -1;
  const item = from === -1 ? theirs : tableAfter(theirs, ops.slice(from).filter((op) => op.op !== 'cells'));
  const rows = rowsOf(item).map((row) => [...row]);
  const users = new Map(written.map((cell) => [`${cell.r},${cell.c}`, cell]));
  /** The row as the user has it, by the cells the user did not write; with none of those, by what theirs held or hold. */
  const isRow = (r: number, at: number): boolean => {
    const row = rows[at];
    const known = (mine[r] ?? []).some((cell, c) => !users.has(`${r},${c}`) && !isBlank(cell));
    return row !== undefined && row.length === mine[r]?.length && row.every((cell, c) => {
      const user = users.get(`${r},${c}`);
      return user === undefined ? jsonEqual(cell, mine[r]?.[c]) : known || user.past.some((value) => jsonEqual(cell, value));
    });
  };
  /** And with a word in it that the user wrote or wrote over there. */
  const isWritten = (r: number, at: number): boolean => isRow(r, at) && (rows[at] ?? []).some((cell, c) => !isBlank(cell) && users.get(`${r},${c}`)?.past.some((value) => jsonEqual(cell, value)) === true);
  let lost = false;
  const words: JsonValue[] = [];
  for (const { r, c, before, after } of written) {
    const now = rows[r]?.[c];
    // The agent read it and moved the row.
    if (!jsonEqual(now, after) && !isBlank(after) && countElsewhere(rows, after, r, c) > countElsewhere(mine, after, r, c)) {
      words.push(after);
      continue;
    }
    let at = r;
    if (from === -1) {
      // They added or removed lines: a cell is written only in a row that is still there to see.
      const found = rows.flatMap((row, n) => (row.some((cell) => !isBlank(cell)) && isRow(r, n) ? [n] : []));
      const sure = found.filter((n) => isWritten(r, n));
      at = sure.includes(r) ? r : sure.length === 1 ? (sure[0] ?? -1) : isRow(r, r) ? r : found.length === 1 ? (found[0] ?? -1) : -1;
    }
    const target = rows[at];
    if (target === undefined || c >= target.length) {
      if (!isBlank(after)) lost = true;
      continue;
    }
    const merged = mergeCell({ before, now: target[c], after });
    // Written and then put back as it was: that is what the user wants, and `mergeCell` would see no change.
    const value = jsonEqual(before, after) ? after : (merged.useMine ?? merged.keep);
    if (value !== undefined) target[c] = value;
    if (!isBlank(target[c])) words.push(target[c] as JsonValue);
  }
  // Whatever was written over what: is every word there, and in a reshaped table none the user has written over?
  if (!words.every((word) => has(rows, word))) lost = true;
  if (from === -1 && written.some(({ past }) => past.some((value) => !isBlank(value) && !has(mine, value) && has(rows, value) && everWritten.some((word) => jsonEqual(word, value))))) lost = true;
  // Lines the user added or removed, in a table reshaped since: a word of a line they took out shows that it is back, and
  // with no word to look for it can't be told.
  if (from === -1 && ops.some((op) => op.op !== 'cells') && (written.every(({ after }) => isBlank(after)) || read.some((word) => !has(mine, word)))) lost = true;
  return { item: jsonEqual(rows, rowsOf(item)) ? item : withTable(item, rows), lost };
};

/** A table as if the user had written those cells into an empty one: for one they added, or one the agent reshaped since. */
const anchored = (item: BoardItem, cells: readonly { r: number; c: number }[]): { was: BoardItem; ops: TableOp[] } => {
  const rows = rowsOf(item);
  const users = cells.flatMap(({ r, c }) => (isBlank(rows[r]?.[c]) ? [] : [{ r, c, value: rows[r]?.[c] as JsonValue }]));
  const blank = rows.map((row, r) => row.map((cell, c) => (users.some((one) => one.r === r && one.c === c) ? '' : cell)));
  return { was: withTable(item, blank), ops: users.length === 0 ? [] : [{ op: 'cells', id: item.id, cells: users }] };
};
const everyCell = (item: BoardItem): { r: number; c: number }[] => rowsOf(item).flatMap((row, r) => row.map((_, c) => ({ r, c })));

/** How many times over a cell's earlier values are kept: the agent may have read any of them. */
const CELL_PAST_MAX = 8;
const joinTableOps = (ops: readonly TableOp[], more: readonly TableOp[]): TableOp[] => {
  const out = [...ops];
  for (const op of more) {
    const last = out.at(-1);
    const same = (cell: { r: number; c: number }): boolean => op.op === 'cells' && op.cells.some((one) => one.r === cell.r && one.c === cell.c);
    if (op.op !== 'cells' || last?.op !== 'cells' || last.cells.some(same)) out.push(op);
    else out[out.length - 1] = { ...last, cells: [...last.cells, ...op.cells] };
    const after = [...out].reverse().findIndex((one) => one.op !== 'cells');
    const run = after === -1 ? out.length : after;
    const [first, second] = out.slice(out.length - run);
    if (run > CELL_PAST_MAX && first?.op === 'cells' && second?.op === 'cells') {
      const cells = first.cells.filter((cell) => !second.cells.some((one) => one.r === cell.r && one.c === cell.c));
      out.splice(out.length - run, 2, { ...second, cells: [...cells, ...second.cells] });
    }
  }
  return out;
};

// ---- places ----

/** Where `id` goes in `ids` so that it is between its neighbours again; null when it is, or none of them is there. */
const slotOf = (ids: readonly string[], id: string, { after, before }: Order): number | null => {
  const at = ids.indexOf(id);
  const rest = ids.filter((one) => one !== id);
  const low = after === null ? -1 : rest.indexOf(after);
  const high = before === null ? -1 : rest.indexOf(before);
  if (low !== -1) return at > low && (high <= low || at <= high) ? null : low + 1;
  return high === -1 || (at !== -1 && at <= high) ? null : high;
};
const orderIn = (ids: readonly string[], id: string): Order | undefined => {
  const at = ids.indexOf(id);
  return at === -1 ? undefined : { after: ids[at - 1] ?? null, before: ids[at + 1] ?? null };
};
const childIds = (topic: unknown): string[] => {
  const children = isObject(topic) ? own(topic, 'children') : undefined;
  return Array.isArray(children) ? children.flatMap((child) => (isObject(child) && typeof child.id === 'string' ? [child.id] : [])) : [];
};
/** The ids beside a thing, itself included: its page's items, its topic's, or the pages. */
const besides = (key: string, at: BoardFile, index: BoardIndex): string[] => {
  const id = idOfKey(key);
  if (key.startsWith('page:')) return at.pages.map((page) => page.id);
  if (key.startsWith('topic:')) return childIds(index.topics.get(index.topics.get(id)?.parent ?? '')?.topic);
  return (index.pages.get(index.items.get(id)?.page ?? '')?.page.items ?? []).map((item) => item.id);
};

// ---- the wants put into a board ----

const unmetOf = (value: Obj, props: BoardProps): BoardProps => Object.fromEntries(Object.entries(props).filter(([key, wanted]) => !jsonEqual(own(value, key) ?? null, wanted))) as BoardProps;
const isWord = (key: string): boolean => key !== 'in' && key !== 'cols';
const bare = (topic: Obj): Obj => without(topic, ['children']);

/** A tree without some topics; what was under one of them moves up. */
const withoutTopics = (topic: Obj, out: (id: string) => boolean): Obj => {
  const kids = (at: Obj): Obj[] => {
    const children = own(at, 'children');
    return (Array.isArray(children) ? children.filter(isObject) : []).flatMap((child) => (out(String(child.id)) ? kids(child) : [withoutTopics(child, out)]));
  };
  const children = kids(topic);
  return children.length === 0 ? bare(topic) : { ...topic, children };
};

/** Pure. `lost`: what could not be met. Meeting the same wants again changes nothing. */
const meet = (theirs: BoardFile, wants: readonly Want[], kit: Kit): { board: BoardFile; lost: Set<string> } => {
  const at = createApplier(theirs);
  const mine = indexBoard(kit.mine);
  const lost = new Set<string>();
  const gone = new Set(wants.flatMap((want) => want.gone ?? []));
  const here = wants.filter((want) => want.gone === undefined && !gone.has(idOfKey(want.key)));
  const byKey = new Map<string, Want>(here.map((want) => [want.key, want]));

  /** Sets what differs. A refused `in` (it would hold itself now, or sit too deep) goes without the rest being lost. */
  const setProps = (value: Obj, props: BoardProps, op: (props: BoardProps) => BoardOp): void => {
    const unmet = unmetOf(value, props);
    if (Object.keys(unmet).length === 0 || at.apply(op(unmet)).skip === undefined) return;
    const rest = without(unmet, ['in']);
    if (Object.keys(rest).length > 0) at.apply(op(rest));
  };
  const pageThere = (id: string): boolean => {
    if (at.page(id) !== null) return true;
    const page = mine.pages.get(id);
    if (page === undefined || gone.has(id)) return false;
    const parent = own(page.page, 'parent');
    const op: BoardOp = { op: 'page-add', page: { id, title: page.page.title, parent: typeof parent === 'string' && at.page(parent) !== null ? parent : null }, index: page.index };
    if (at.apply(op).skip !== undefined) return false;
    setProps(at.page(id) ?? {}, without(page.page, ['id', 'title', 'parent', 'items']), (props) => ({ op: 'page-set', id, props }));
    return true;
  };
  const somePage = (not?: string): string | undefined => at.pageIds().find((id) => id !== not);
  /** A thing the agent's file does not have, from the user's board. */
  const bringBack = (id: string): void => {
    const entry = mine.items.get(id);
    if (entry === undefined || at.taken(id)) return;
    const page = pageThere(entry.page) ? entry.page : somePage();
    if (page === undefined) return;
    const root = entry.item.type === 'mindmap' ? own(entry.item, 'root') : undefined;
    // A topic that lives in another map now stays there.
    const item = (isObject(root) ? { ...entry.item, root: withoutTopics(root, (topic) => gone.has(topic) || (topic !== root.id && at.taken(topic))) } : entry.item) as unknown as JsonObject;
    const index = slotOf((at.page(page)?.items ?? []).map((one) => one.id), id, byKey.get(itemKey(id))?.order ?? { after: null, before: null });
    const add = (value: JsonObject): boolean => at.apply({ op: 'add', page, item: value, ...(index === null ? {} : { index }) }).skip === undefined;
    if (!add(item) && Object.hasOwn(item, 'in')) add(without(item, ['in']) as JsonObject);
  };

  // Pages.
  for (const { key, props, placed } of here) {
    const id = idOfKey(key);
    if (!key.startsWith('page:') || !pageThere(id)) continue;
    setProps(at.page(id) ?? {}, props, (next) => ({ op: 'page-set', id, props: next }));
    const page = mine.pages.get(id)?.page;
    const parent = page === undefined ? null : (own(page, 'parent') ?? null);
    if (placed === true && (own(at.page(id) ?? {}, 'parent') ?? null) !== parent && (parent === null || at.page(String(parent)) !== null)) at.apply({ op: 'page-move', id, parent: parent as string | null, index: at.pageIds().indexOf(id) });
  }
  // Items. An order alone brings nothing back.
  for (const { key, props, placed, table } of here) {
    const id = idOfKey(key);
    if (!key.startsWith('item:')) continue;
    if (at.item(id) === null && (placed === true || table !== undefined || Object.keys(props).length > 0)) bringBack(id);
    const item = at.item(id);
    if (item === null) continue;
    setProps(item, without(props, ['cols']), (next) => ({ op: 'set', id, props: next }));
    const page = mine.items.get(id)?.page;
    if (placed === true && page !== undefined && at.itemPage(id) !== page && pageThere(page)) at.apply({ op: 'move-to-page', id, page });
  }
  // Tables.
  for (const { key, table, props, cellsLost } of here) {
    const id = idOfKey(key);
    const item = at.item(id);
    const was = kit.was.find((one) => one.id === id);
    if (table !== undefined && was !== undefined && item !== null) {
      const met = meetTable(item, was, table);
      const unmet = unmetOf(item, { rows: rowsOf(met.item), cols: (own(met.item, 'cols') ?? null) as JsonValue });
      if (Object.keys(unmet).length > 0) at.apply({ op: 'set', id, props: unmet });
      if (met.lost || cellsLost === true) lost.add(key);
    } else if (table !== undefined) lost.add(key);
    // Widths fit only the columns they were made for.
    const now = at.item(id);
    if (now !== null && Array.isArray(props.cols) && rowsOf(now).every((row) => row.length === (props.cols as unknown[]).length)) setProps(now, { cols: props.cols }, (next) => ({ op: 'set', id, props: next }));
  }
  // Topics, each after the one it is under.
  const topics = new Map<string, { map: string; props: BoardProps; want: Want | undefined }>();
  for (const want of here) for (const [id, props] of want.topics ?? []) if (!gone.has(id)) topics.set(id, { map: mapOfKey(want.key) ?? idOfKey(want.key), props, want: undefined });
  for (const want of here) if (want.key.startsWith('topic:')) topics.set(idOfKey(want.key), { map: mapOfKey(want.key) ?? '', props: { ...topics.get(idOfKey(want.key))?.props, ...want.props }, want });
  /** Which map has the topic now: the agent can have moved it to another one. */
  const mapNow = (id: string, map: string): string | null => {
    const there = (one: string): boolean => findTopic(own(at.item(one) ?? {}, 'root'), id) !== null;
    if (there(map)) return map;
    return at.taken(id) ? (indexBoard(at.board()).topics.get(id)?.map ?? null) : null;
  };
  const goneMaps = new Set<string>();
  for (const id of [...mine.topics.keys()].filter((one) => topics.has(one))) {
    const { map, props, want } = topics.get(id) as NonNullable<ReturnType<typeof topics.get>>; // Safe: just asked for.
    if (at.item(map) === null && mapNow(id, map) === null) bringBack(map);
    const place = mine.topics.get(id);
    let inMap = mapNow(id, map);
    if (inMap === null) {
      const root = own(at.item(map) ?? {}, 'root');
      if (!isObject(root) || place === undefined) {
        goneMaps.add(id);
        continue;
      }
      let parent = place.parent;
      while (parent !== null && findTopic(root, parent) === null) parent = mine.topics.get(parent)?.parent ?? null;
      const add = (under: string): boolean => {
        const siblings = childIds(findTopic(root, under)?.topic);
        return at.apply({ op: 'topic-add', map, parent: under, index: slotOf(siblings, id, want?.order ?? { after: null, before: null }) ?? siblings.length, topic: bare(place.topic) as JsonObject }).skip === undefined;
      };
      if (!add(parent ?? String(root.id)) && !add(String(root.id))) continue;
      inMap = map;
    }
    const root = own(at.item(inMap) ?? {}, 'root');
    const found = findTopic(root, id);
    if (found === null) continue;
    setProps(found.topic, props, (next) => ({ op: 'topic-set', map: inMap, id, props: next }));
    const parent = place?.parent ?? null;
    if (want?.placed === true && parent !== null && found.parent !== null && found.parent.id !== parent && findTopic(root, parent) !== null) at.apply({ op: 'topic-move', map: inMap, id, parent, index: childIds(findTopic(root, parent)?.topic).length });
  }
  // The order, in the user's order, so a thing's neighbour is in its place first.
  const ordered = here.filter((want) => want.order !== undefined);
  const rank = new Map([...mine.pages.keys(), ...mine.items.keys(), ...mine.topics.keys()].map((id, n) => [id, n]));
  for (const { key, order } of ordered.sort((a, b) => (rank.get(idOfKey(a.key)) ?? 0) - (rank.get(idOfKey(b.key)) ?? 0))) {
    const id = idOfKey(key);
    if (order === undefined || !at.taken(id)) continue;
    const map = mapOfKey(key);
    if (map !== null) {
      const parent = findTopic(own(at.item(map) ?? {}, 'root'), id)?.parent ?? null;
      const index = parent === null ? null : slotOf(childIds(parent), id, order);
      if (parent !== null && index !== null) at.apply({ op: 'topic-move', map, id, parent: parent.id, index });
    } else if (key.startsWith('page:')) {
      const index = slotOf(at.pageIds(), id, order);
      if (index !== null) at.apply({ op: 'page-move', id, parent: (own(at.page(id) ?? {}, 'parent') ?? null) as string | null, index });
    } else {
      const index = slotOf((at.page(at.itemPage(id) ?? '')?.items ?? []).map((one) => one.id), id, order);
      if (index !== null) at.apply({ op: 'z', id, index });
    }
  }
  // What the user removed, and only that: what else is there now is moved out first.
  for (const { key, gone: ids } of wants) {
    if (ids === undefined) continue;
    if (key.startsWith('page:')) {
      const id = idOfKey(key);
      for (const item of ids) at.apply({ op: 'remove', id: item });
      const parent = own(at.page(id) ?? {}, 'parent');
      const to = typeof parent === 'string' && at.page(parent) !== null ? parent : somePage(id);
      if (!gone.has(id) || at.page(id) === null || to === undefined) continue;
      for (const item of [...(at.page(id)?.items ?? [])]) at.apply({ op: 'move-to-page', id: item.id, page: to });
      if (at.page(id)?.items.length === 0) at.apply({ op: 'page-remove', id });
    } else if (key.startsWith('item:')) for (const id of ids) at.apply({ op: 'remove', id });
    else {
      for (const id of ids) {
        const map = mapNow(id, mapOfKey(key) ?? '');
        const place = map === null ? null : findTopic(own(at.item(map) ?? {}, 'root'), id);
        if (map === null || place === null || place.parent === null) continue;
        // Lowest first, so each goes with nothing under it but what goes too.
        const stays: string[] = [];
        const stack = childIds(place.topic);
        for (let one = stack.shift(); one !== undefined; one = stack.shift()) {
          if (gone.has(one)) stack.push(...childIds(findTopic(place.topic, one)?.topic));
          else stays.push(one);
        }
        stays.forEach((one, n) => at.apply({ op: 'topic-move', map, id: one, parent: place.parent?.id ?? '', index: place.index + n }));
        at.apply({ op: 'topic-remove', map, id });
      }
    }
  }
  for (const { key, props } of here) if (key === 'board') setProps(at.board() as unknown as Obj, props, (next) => ({ op: 'board-set', props: next }));

  // Whatever was done above: is every want met?
  const board = at.board();
  const now = indexBoard(board);
  const met = (value: Obj | undefined, props: BoardProps): boolean => value !== undefined && !Object.keys(unmetOf(value, props)).some(isWord);
  for (const { key, props, placed, table } of here) {
    const id = idOfKey(key);
    if (key === 'board' || key.startsWith('topic:')) continue;
    if (Object.keys(props).length === 0 && placed !== true && table === undefined) continue;
    if (!met(key.startsWith('page:') ? now.pages.get(id)?.page : now.items.get(id)?.item, props)) lost.add(key);
  }
  // The last page and a map's first topic can't go.
  for (const { key, gone: ids } of wants) if (ids?.includes(idOfKey(key)) === true && (now.pages.has(idOfKey(key)) || now.items.has(idOfKey(key)) || now.topics.has(idOfKey(key)))) lost.add(key);
  for (const [id, { map, props }] of topics) if (goneMaps.has(id) || !met(now.topics.get(id)?.topic, props)) lost.add(topicKey(map, id));
  return { board, lost };
};

// ---- folding ----

/** What one save says the user wants, read off the board it left. `used`: what else it needs to be there. */
const wantsIn = (before: BoardFile, ops: readonly BoardOp[]): { wants: Map<string, Want>; used: string[]; after: BoardFile } => {
  const used: string[] = [];
  const at = createApplier(before);
  const wants = new Map<string, Want>();
  const want = (key: EntityKey, more: Partial<Want>): void => {
    const known = wants.get(key);
    const { gone: _, line: __, ...rest } = known ?? { key, props: {} };
    wants.set(key, { ...rest, ...more, props: { ...rest.props, ...more.props }, ...(more.table === undefined ? {} : { table: joinTableOps(rest.table ?? [], more.table) }) });
  };
  const topicsOf = (tree: unknown): [string, BoardProps][] => topicIds(tree).map((id) => [id, without(findTopic(tree, id)?.topic ?? {}, ['id', 'children'])]);
  const said = (key: EntityKey): KeptEntry['what'] => whatOf(key, indexBoard(at.board()));
  const anyOrder: Order = { after: null, before: null };
  for (const op of ops) {
    const id = opEntities(op).map(idOfKey)[0] ?? '';
    const [key] = opEntities(op);
    if (key === undefined) continue;
    // Also when it is there already and the op is skipped: adding it says it is wanted.
    if (op.op === 'add') used.push(op.item.id as string, ...(op.item.type === 'mindmap' ? topicIds(op.item.root) : [])); // Safe: a parsed item has an id.
    if (op.op === 'topic-add') used.push(...topicIds(op.topic));
    if (op.op === 'add' || op.op === 'move-to-page') used.push(op.page);
    else if ('map' in op) used.push(op.map, ...('parent' in op ? [op.parent] : []));
    else if (op.op === 'page-move' && op.parent !== null) used.push(op.parent);
    let went: string[] | null = null;
    if (op.op === 'remove') went = at.item(id) === null ? null : [id];
    else if (op.op === 'topic-remove') went = topicIds(findTopic(own(at.item(op.map) ?? {}, 'root'), id)?.topic);
    else if (op.op === 'page-remove') went = at.page(id) === null ? null : [id, ...(at.page(id)?.items ?? []).map((item) => item.id)];
    const line = went === null ? undefined : said(key);
    if (at.apply(op).skip !== undefined) continue;
    if (went !== null && line !== undefined) wants.set(key, { key, props: {}, gone: went, line });
    else if (op.op === 'add') {
      const { type } = op.item;
      want(key, { props: without(op.item, ['id', 'type', ...(type === 'mindmap' ? ['root'] : []), ...(type === 'table' ? ['rows', 'cols'] : [])]), placed: true, ...(op.index === undefined ? {} : { order: anyOrder }), ...(type === 'mindmap' ? { topics: topicsOf(op.item.root) } : {}) });
    } else if (op.op === 'topic-add') want(key, { placed: true, order: anyOrder, topics: topicsOf(op.topic) });
    else if (op.op === 'page-add') want(key, { props: { title: op.page.title }, placed: true, order: anyOrder });
    else if (op.op === 'set') {
      const type = at.item(id)?.type;
      want(key, { props: without(op.props, type === 'mindmap' ? ['root'] : type === 'table' ? ['rows'] : []), ...(type === 'mindmap' && op.props.root !== undefined ? { topics: topicsOf(op.props.root) } : {}) });
    } else if (op.op === 'topic-set' || op.op === 'page-set' || op.op === 'board-set') want(key, { props: op.props });
    else if (op.op === 'cells' || op.op === 'rows' || op.op === 'cols') want(key, { table: [op] });
    else want(key, { order: anyOrder, ...(op.op === 'z' ? {} : { placed: true }) });
  }
  return { wants, used, after: at.board() };
};

/** The wanted things whole, on their pages. One that is not on `board` is taken from the kit before. */
const kitOf = (board: BoardFile, wants: readonly Want[], was: readonly BoardItem[], older: Kit | undefined): Kit => {
  const here = wants.filter((want) => want.gone === undefined);
  const items = new Set(here.flatMap((want) => (want.key.startsWith('item:') ? [idOfKey(want.key)] : (mapOfKey(want.key) ?? []))));
  const only = (page: BoardPage): BoardPage => ({ ...page, items: page.items.filter((item) => items.has(item.id)) });
  const pages = board.pages.map(only);
  const has = new Set(pages.flatMap((page) => [page.id, ...page.items.map((item) => item.id)]));
  for (const page of older?.mine.pages.map(only) ?? []) {
    const left = page.items.filter((item) => !has.has(item.id));
    const there = pages.find((one) => one.id === page.id);
    if (there !== undefined) there.items = [...there.items, ...left];
    else if (left.length > 0 || here.some((want) => want.key === pageKey(page.id))) pages.push({ ...page, items: left });
  }
  return { mine: { schema: board.schema, pages }, was: was.filter((item) => here.some((want) => want.key === itemKey(item.id) && want.table !== undefined)) };
};

/** `held` with other wants: edits left with none go, and the first one left carries the kit. */
const withWants = (held: readonly BoardEdit[], kit: Kit | undefined, wantsFor: (edit: BoardEdit) => Want[]): BoardEdit[] => {
  const left = held.map(({ id, at, wants: _, ...edit }) => ({ id, at, wants: wantsFor({ id, at, wants: _, ...edit }) })).filter((edit) => edit.wants.length > 0);
  if (kit === undefined) return left;
  const trimmed = kitOf(kit.mine, wantsOf(left), kit.was, undefined);
  return left.map((edit, n) => (n === 0 ? { ...edit, kit: trimmed } : edit));
};

const fold = (held: readonly BoardEdit[], next: BoardEdit): BoardEdit[] => {
  const kit = held[0]?.kit;
  if (next.save === undefined) return [...held];
  const { before, ops } = next.save;
  const { wants: fresh, used, after } = wantsIn(before, ops);
  const wentNow = new Set([...fresh.values()].flatMap((want) => want.gone ?? []));
  /** What the user has a hand on now is not removed any more. */
  const touched = new Set([...used, ...[...fresh.values()].filter((want) => want.gone === undefined).flatMap((want) => [idOfKey(want.key), ...(want.topics ?? []).map(([id]) => id)])].filter((id) => !wentNow.has(id)));

  // The earlier wants, less what this save takes back.
  const there = indexBoard(after);
  const older = (want: Want): Want | Want[] | null => {
    const id = idOfKey(want.key);
    if (want.gone !== undefined) {
      const gone = want.gone.filter((one) => !touched.has(one));
      return gone.length === 0 ? null : { ...want, gone };
    }
    if (wentNow.has(id) || wentNow.has(mapOfKey(want.key) ?? '')) {
      // A topic of theirs that the agent had moved out before is still there, and still theirs.
      const topics = [...(want.topics ?? []), ...(want.key.startsWith('topic:') ? [[id, want.props] as const] : [])];
      return topics.flatMap(([one, props]) => {
        const map = there.topics.get(one)?.map;
        return map === undefined || wentNow.has(one) || fresh.has(topicKey(map, one)) ? [] : [{ key: topicKey(map, one), props }];
      });
    }
    const now = fresh.get(want.key);
    const topics = want.topics?.filter(([one]) => !wentNow.has(one)).map(([one, props]): [string, BoardProps] => [one, without(props, Object.keys(fresh.get(topicKey(mapOfKey(want.key) ?? id, one))?.props ?? {}))]);
    const { placed, order, ...rest } = want;
    const keeps = { ...(placed === true && now?.placed !== true ? { placed } : {}), ...(order !== undefined && now?.order === undefined && now?.placed !== true ? { order } : {}) };
    return { ...rest, ...keeps, props: without(want.props, Object.keys(now?.props ?? {})), ...(topics === undefined ? {} : { topics }) };
  };
  const left = held.map((edit) => ({ ...edit, wants: edit.wants.flatMap((want) => older(want) ?? []) }));

  // Tables first: this save's rows and columns were counted on the board it was made on.
  const was = new Map((kit?.was ?? []).map((item) => [item.id as string, item]));
  const b = indexBoard(before);
  let truth = after;
  const tables = new Map<string, TableOp[]>();
  const settled = new Set<string>();
  const cellsLost = new Set<string>();
  for (const want of fresh.values()) {
    const id = idOfKey(want.key);
    const item = indexBoard(truth).items.get(id)?.item;
    if (item?.type !== 'table' || want.gone !== undefined) continue;
    const setsRows = ops.some((op) => op.op === 'set' && op.id === id && Object.hasOwn(op.props, 'rows'));
    const known = wantsOf(left).find((one) => one.key === want.key)?.table;
    const start = b.items.get(id)?.item;
    const old = was.get(id);
    if (start === undefined || setsRows) {
      const all = anchored(item, everyCell(item));
      was.set(id, all.was);
      tables.set(id, all.ops);
      settled.add(want.key);
      continue;
    }
    if (want.table === undefined) continue;
    settled.add(want.key);
    if (known === undefined || old === undefined) {
      was.set(id, start);
      tables.set(id, want.table);
      continue;
    }
    // The user's earlier cells are in the table first, then this save's changes.
    const { item: put, lost } = meetTable(start, old, known);
    const fits = shapeOf(rowsOf(put)) === shapeOf(rowsOf(start));
    const now = fits ? tableAfter(put, want.table) : meetTable(item, old, known).item;
    if (now !== item) truth = applyOps(truth, [{ op: 'set', id, props: { rows: rowsOf(now), cols: (own(now, 'cols') ?? null) as JsonValue } }]).board;
    const held = rowsOf(tableAfter(old, known));
    // As many lines are not the same lines: the user's words must be where they were written too.
    const asHeld = shapeOf(held) === shapeOf(rowsOf(put)) && !linesMoved(held, rowsOf(put)) && writtenCells(old, known).every(({ r, c, after: word }) => jsonEqual(rowsOf(put)[r]?.[c], word));
    if (fits && asHeld) {
      tables.set(id, joinTableOps(known, want.table));
      continue;
    }
    // The agent added or removed lines since: the user's words are looked up where they are now.
    if (lost) cellsLost.add(id);
    const from = fits ? put : now;
    const rows = rowsOf(from);
    const words = [...writtenCells(old, known), ...(fits ? [] : writtenCells(start, want.table))].filter(({ after: word }) => !isBlank(word)).flatMap(({ r, c, after: word }) => {
      const places = rows.flatMap((row, y) => row.flatMap((cell, x) => (jsonEqual(cell, word) ? [{ r: y, c: x }] : [])));
      const place = places.find((one) => one.r === r && one.c === c) ?? places[0];
      if (place === undefined) cellsLost.add(id);
      return place ?? [];
    });
    const again = anchored(from, words);
    was.set(id, again.was);
    tables.set(id, fits ? joinTableOps(again.ops, want.table) : again.ops);
  }

  // The earlier wants met on this board too: the save may hide an agent's save that had undone them.
  const others = wantsOf(left).map((want) => (settled.has(want.key) ? (({ table: _, ...rest }) => rest)(want) : want));
  const board = kit === undefined || others.length === 0 ? truth : meet(truth, others, kit).board;

  // Each want joins what is held of the same thing; the rest is one more edit.
  const joined = left.map((edit) => {
    let at = edit.at;
    const wants = edit.wants.map((want) => {
      const now = fresh.get(want.key);
      // A page the user has a hand on again: what went with it then stays gone, beside what they want of the page now.
      if (now === undefined || (want.gone !== undefined && now.gone === undefined)) return want;
      fresh.delete(want.key);
      at = next.at;
      return { ...want, ...now, props: { ...want.props, ...now.props }, ...(want.gone === undefined || now.gone === undefined ? {} : { gone: [...new Set([...want.gone, ...now.gone])] }), ...(want.topics === undefined && now.topics === undefined ? {} : { topics: [...(want.topics ?? []).filter(([id]) => now.topics?.some(([one]) => one === id) !== true), ...(now.topics ?? [])] }) };
    });
    return { id: edit.id, at, wants };
  });
  const all: BoardEdit[] = [...joined, { id: next.id, at: next.at, wants: [...fresh.values()] }].filter((edit) => edit.wants.length > 0);
  const index = indexBoard(board);
  for (const edit of all) {
    edit.wants = edit.wants.map((want) => {
      const table = tables.get(idOfKey(want.key));
      // Read again each time, so all the orders held are one order.
      const order = want.order === undefined ? undefined : (orderIn(besides(want.key, board, index), idOfKey(want.key)) ?? want.order);
      return { ...want, ...(table === undefined || want.gone !== undefined ? {} : { table, ...(cellsLost.has(idOfKey(want.key)) ? { cellsLost: true as const } : {}) }), ...(order === undefined ? {} : { order }) };
    });
  }
  const carried = kitOf(board, wantsOf(all), [...was.values()], kit);
  return all.map((edit, n) => (n === 0 ? { ...edit, kit: carried } : edit));
};

// ---- the words and the way back ----

const clean = (value: unknown): string => Array.from(quoteText(value)).slice(0, KEPT_WORDS_MAX).join('');
const typeWord = (value: unknown): string => Array.from(stripDisplayControls(typeof value === 'string' ? value : '')).slice(0, KEPT_WORDS_MAX).join('');

const wordsOf = (value: Obj | undefined): string => {
  if (value === undefined) return '';
  for (const key of ['text', 'title', 'label']) if (Object.hasOwn(value, key)) return clean(value[key]);
  return '';
};

/** The first board that has it. */
const firstIn = <T>(boards: readonly BoardIndex[], find: (at: BoardIndex) => T | undefined): T | undefined => {
  for (const at of boards) {
    const found = find(at);
    if (found !== undefined) return found;
  }
  return undefined;
};

/** Our sentence's slots for one thing: the board page it is on and its words, else its type. The first board that has it says. */
const whatOf = (key: string, ...boards: BoardIndex[]): KeptEntry['what'] => {
  const id = idOfKey(key);
  const pageTitle = (page: string | undefined): string => (page === undefined ? '' : clean(firstIn(boards, (at) => at.pages.get(page))?.page.title));
  if (key.startsWith('page:')) return { kind: 'item', where: pageTitle(id), words: pageTitle(id) };
  if (key.startsWith('topic:')) {
    const topic = firstIn(boards, (at) => at.topics.get(id));
    const map = topic?.map ?? '';
    return { kind: 'item', where: pageTitle(firstIn(boards, (at) => at.items.get(map))?.page), words: wordsOf(topic?.topic as Obj | undefined) };
  }
  const item = firstIn(boards, (at) => at.items.get(id));
  return { kind: 'item', where: pageTitle(item?.page), words: wordsOf(item?.item as Obj | undefined) || typeWord(item?.item.type) };
};

const stable = (value: unknown): unknown => (Array.isArray(value) ? value.map(stable) : isObject(value) ? Object.keys(value).sort().map((key) => [key, stable(value[key])]) : value);

/** One thing as it stands, as text: null when it is not there. Key order never counts. */
const printOf = (key: string, at: BoardIndex, board: BoardFile): string | null => {
  const id = idOfKey(key);
  if (key === 'board') return JSON.stringify(stable(without(board as unknown as Obj, ['pages'])));
  if (key.startsWith('page:')) {
    const page = at.pages.get(id);
    return page === undefined ? null : JSON.stringify(stable(without(page.page as unknown as Obj, ['items'])));
  }
  if (key.startsWith('topic:')) {
    const topic = at.topics.get(id);
    return topic === undefined ? null : JSON.stringify([topic.map, topic.parent, stable(without(topic.topic as Obj, ['children']))]);
  }
  const item = at.items.get(id);
  return item === undefined ? null : JSON.stringify([item.page, stable(item.item.type === 'mindmap' ? without(item.item as Obj, ['root']) : item.item)]);
};

/** Larger than this and the agent's version of one thing is not kept beside the list: Versions has it. */
const UNDO_CHARS_MAX = 64 * 1024;

const NOTHING: GuardApply = Object.freeze({ text: null, kept: [], lost: [] });
const UNREAD: GuardApply = Object.freeze({ ...NOTHING, unread: true });

const apply = (text: string, held: readonly BoardEdit[]): GuardApply => {
  const kit = held[0]?.kit ?? NO_KIT;
  const parsed = parseBoard(text);
  if (held.length === 0) return NOTHING;
  if (!parsed.ok || parsed.readOnly) return UNREAD;
  const theirs = parsed.board;
  const wants = wantsOf(held);
  const { board: result, lost: lostKeys } = meet(theirs, wants, kit);
  const [t, at, u] = [indexBoard(theirs), indexBoard(result), indexBoard(kit.mine)];
  // What found no room is only on the user's own board, so that one is asked for its name first.
  const taken = new Set(wants.filter((want) => want.gone !== undefined).map((want) => want.key as string));
  const lost = [...lostKeys].map((key): KeptDraft => ({ key, what: { ...whatOf(key, u, at, t), ...(taken.has(key) ? { removed: true as const } : {}) }, undo: null }));
  if (jsonEqual(result, theirs)) return { text: null, kept: [], lost };
  const next = serializeBoard(result);
  // Never a file the board can't open: what doesn't fit is said, and the agent's file stays as it is.
  if (Buffer.byteLength(next) > BOARD_FILE_BYTES_MAX || !parseBoard(next).ok) return { text: null, kept: [], lost: lose(held) };
  const back = new Map<string, BoardOp[]>();
  for (const op of invertDiff(theirs, result)) {
    const [key] = opEntities(op);
    if (key !== undefined) back.set(key, [...(back.get(key) ?? []), op]);
  }
  const kept = [...back].map(([key, ops]): KeptDraft => {
    const was = printOf(key, at, result);
    const undo = { ops, was } as unknown as JsonObject; // Safe: ops of parsed boards and a string are JSON.
    // Not in the result: the agent's file had it and the user's removal took it out again.
    return { key, what: { ...whatOf(key, at, t), ...(was === null ? { removed: true as const } : {}) }, undo: ops.length <= BOARD_PATCH_OPS_MAX && JSON.stringify(undo).length <= UNDO_CHARS_MAX ? undo : null };
  });
  return { text: next, kept, lost };
};

const lose = (held: readonly BoardEdit[]): KeptDraft[] => {
  const mine = indexBoard((held[0]?.kit ?? NO_KIT).mine);
  return wantsOf(held).map((want) => ({ key: want.key, what: want.line === undefined ? whatOf(want.key, mine) : { ...want.line, removed: true as const }, undo: null }));
};

const useAgents = (text: string, undo: JsonValue): string | null => {
  const parsed = parseBoard(text);
  if (!parsed.ok || parsed.readOnly || !isObject(undo)) return null;
  const ops = parseOps(undo.ops);
  if (!ops.ok || ops.ops.length === 0) return null;
  const at = indexBoard(parsed.board);
  const [key] = opEntities(ops.ops[0] as BoardOp); // Safe: not empty, just checked.
  // One thing only, and only while it is as the guard left it.
  if (key === undefined || ops.ops.some((op) => opEntities(op)[0] !== key) || printOf(key, at, parsed.board) !== undo.was) return null;
  const { board, skipped } = applyOps(parsed.board, ops.ops);
  if (skipped.length > 0) return null;
  const next = serializeBoard(board);
  return Buffer.byteLength(next) <= BOARD_FILE_BYTES_MAX && parseBoard(next).ok ? next : null;
};

// ---- held.json ----

const isId = (value: unknown): value is string => typeof value === 'string' && BOARD_ID_PATTERN.test(value);
const isIdList = (value: unknown): value is string[] => Array.isArray(value) && value.length <= BOARD_ITEMS_MAX + 1 && value.every(isId);
const keyOf = (value: unknown): EntityKey | null => {
  if (value === 'board') return value;
  const [, kind, map, id] = (typeof value === 'string' ? /^(item|page|topic):(?:([^/:]*)\/)?([^/:]*)$/.exec(value) : null) ?? [];
  if (!isId(id) || (kind === 'topic') !== isId(map)) return null;
  return kind === 'topic' ? topicKey(map as string, id) : kind === 'page' ? pageKey(id) : map === undefined ? itemKey(id) : null;
};
/** Judged as the op that would write it, so a key or a value no save could hold is refused here too. */
const readProps = (key: EntityKey, value: unknown): BoardProps | null => {
  if (!isObject(value)) return null;
  if (Object.keys(value).length === 0) return {};
  const id = idOfKey(key);
  const entries = Object.entries(value);
  for (let n = 0; n < entries.length; n += PROPS_MAX) {
    const props = Object.fromEntries(entries.slice(n, n + PROPS_MAX));
    const op = key === 'board' ? { op: 'board-set', props } : key.startsWith('page:') ? { op: 'page-set', id, props } : key.startsWith('topic:') ? { op: 'topic-set', map: mapOfKey(key), id, props } : { op: 'set', id, props };
    if (!parseOps([op]).ok) return null;
  }
  return value as BoardProps; // Safe: `parseOps` took every part of it.
};
const PROPS_MAX = 64;

const readWant = (value: unknown): Want | null => {
  if (!isObject(value)) return null;
  const key = keyOf(value.key);
  const props = key === null ? null : readProps(key, value.props);
  if (key === null || props === null) return null;
  const want: Want = { key, props };
  if (value.placed === true) want.placed = true;
  if (value.order !== undefined) {
    const { after, before } = isObject(value.order) ? value.order : {};
    if ((after !== null && !isId(after)) || (before !== null && !isId(before))) return null;
    want.order = { after, before };
  }
  if (value.topics !== undefined) {
    want.topics = [];
    for (const pair of Array.isArray(value.topics) ? value.topics : [null]) {
      const [id, own_] = Array.isArray(pair) ? (pair as unknown[]) : [];
      const read = isId(id) ? readProps(topicKey('map', id), own_) : null;
      if (!isId(id) || read === null) return null;
      want.topics.push([id, read]);
    }
  }
  if (value.table !== undefined) {
    const ops = parseOps(value.table);
    if (!ops.ok || !ops.ops.every((op): op is TableOp => op.op === 'cells' || op.op === 'rows' || op.op === 'cols')) return null;
    want.table = ops.ops as TableOp[]; // Safe: every one was just checked.
    if (value.cellsLost === true) want.cellsLost = true;
  }
  if (value.gone !== undefined) {
    const { kind, where, words } = isObject(value.line) ? value.line : {};
    if (!isIdList(value.gone) || kind !== 'item' || typeof where !== 'string' || typeof words !== 'string') return null;
    want.gone = value.gone;
    want.line = { kind, where: clean(where), words: clean(words) };
  }
  return want;
};

const WAS_PAGE = 'was';
const kitText = ({ mine, was }: Kit): string => JSON.stringify({ mine, was: { schema: mine.schema, pages: [{ id: WAS_PAGE, title: '', items: was }] } });
const readKit = (text: string): Kit | null => {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    return null;
  }
  const [mine, was] = [isObject(raw) ? raw.mine : null, isObject(raw) ? raw.was : null].map((one) => parseBoard(JSON.stringify(one ?? null)));
  if (mine === undefined || was === undefined || !mine.ok || mine.readOnly || !was.ok || was.readOnly) return null;
  return { mine: mine.board, was: was.board.pages[0]?.items ?? [] };
};

export const boardAdapter: GuardAdapter<BoardEdit> = {
  names: (rel) => (rel === BOARD_FILE || rel === DRAWINGS_FILE ? rel : null),
  maxBytes: BOARD_FILE_BYTES_MAX,
  empty: (name) => (name === DRAWINGS_FILE ? serializeBoard(emptyDrawings()) : null),
  fold,
  drop: (held, count) => withWants(held.slice(count), held[0]?.kit, (edit) => edit.wants),
  apply,
  useAgents,
  release: (held, key) => {
    const id = idOfKey(key);
    return withWants(held, held[0]?.kit, (edit) =>
      edit.wants.flatMap((want) => {
        if (want.key === key || (key.startsWith('item:') && mapOfKey(want.key) === id)) return [];
        const gone = want.gone?.filter((one) => one !== id);
        return [{ ...want, ...(gone === undefined ? {} : { gone }), ...(want.topics === undefined ? {} : { topics: want.topics.filter(([one]) => one !== id) }) }];
      }),
    );
  },
  lose,
  gone: (before, after) => {
    const [was, is] = [parseBoard(before), parseBoard(after)];
    if (!was.ok || !is.ok) return [];
    const [b, a] = [indexBoard(was.board), indexBoard(is.board)];
    return [
      ...[...b.pages.keys()].filter((id) => !a.pages.has(id)).map((id) => pageKey(id)),
      ...[...b.items.keys()].filter((id) => !a.items.has(id)).map((id) => itemKey(id)),
      ...[...b.topics].filter(([id]) => !a.topics.has(id)).map(([id, { map }]) => topicKey(map, id)),
    ];
  },
  toJson: ({ id, at, wants, kit }) => ({ json: { id, at, wants: wants as unknown as JsonValue }, blob: kit === undefined ? null : kitText(kit) }), // Safe: what parsed ops and boards hold is JSON.
  fromJson: (json, blob) => {
    if (!isObject(json) || typeof json.id !== 'string' || !EDIT_ID_PATTERN.test(json.id) || typeof json.at !== 'number' || !Number.isFinite(json.at) || !Array.isArray(json.wants)) return null;
    const wants = json.wants.map(readWant).filter((want) => want !== null);
    const kit = blob === null ? undefined : readKit(blob);
    if (wants.length !== json.wants.length || kit === null) return null;
    return { id: json.id, at: json.at, wants, ...(kit === undefined ? {} : { kit }) };
  },
};
