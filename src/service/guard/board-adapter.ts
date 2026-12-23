// The guard's rules for a board file (documentation/specs/phase-5-watch.md, part 5, "Board adapter"): `board.json` and a
// canvas's `drawings.json`. Pure: no disk, no clock.
//
// An agent's save is merged with `rebase(base, theirs, held)` and then `useMineOps(clashes)`, so what the user did this
// turn wins and everything else in the agent's file stays. `base` is the board before the first held edit.
//
// `rebase` was written for changes that are NOT in anyone's file yet. Held changes were saved, so the agent may have read
// them, and three of its answers would be wrong here. They are settled before it runs:
//   - `seenAdds`: a note the user added and the agent then changed is one note, not two. The add moves into `base` and
//     becomes a `set` of the user's values.
//   - `seenTables`: an inserted row that is in their table already is never inserted again. Rows and columns can't be told
//     from each other by id, so a table whose shape fits neither the user's nor the one before is `lost`, never guessed.
//   - `learn` (in `fold`): what the agent added this turn and the user then changed joins `base`, so its removal reads
//     as a removal. Inside something the user added it joins the held changes, right after that.
//   - `seenMoves`: a note that is on the page the user moved it to already is not moved again.

import { invertDiff, quoteText } from '../../shared/board/diff.ts';
import { applyOps, createApplier, findTopic, itemKey, jsonEqual, opEntities, topicIds } from '../../shared/board/ops.ts';
import { isObject, own, parseBoard, parseOps } from '../../shared/board/parse.ts';
import { withSavedPlacement } from '../../shared/board/placement.ts';
import { indexBoard, rebase, renameOp, useMineOps, type BoardIndex } from '../../shared/board/rebase.ts';
import type { BoardFile, BoardOp, BoardProps } from '../../shared/board/schema.ts';
import { serializeBoard } from '../../shared/board/serialize.ts';
import { BOARD_FILE, BOARD_FILE_BYTES_MAX, BOARD_PATCH_OPS_MAX, EDIT_ID_PATTERN, KEPT_WORDS_MAX } from '../../shared/limits.ts';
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

export type GuardApply<Edit> = {
  /** The file with the user's changes back in it; null when there is nothing to write. */
  text: string | null;
  kept: KeptDraft[];
  lost: KeptDraft[];
  /** The held edits when this merge changed how they are written (an id was taken); absent: as they were. */
  held?: Edit[];
};

export type GuardAdapter<Edit extends HeldEdit> = {
  /** The names this adapter protects, as we write them. The guard opens no other name. */
  readonly names: (rel: string) => string | null;
  /** The most of the file that is read. */
  readonly maxBytes: number;
  /** What a missing file reads as; null: a missing file is left missing. */
  readonly empty: (name: string) => string | null;
  /** Later edits to the same thing join the first. */
  fold: (held: readonly Edit[], next: Edit) => Edit[];
  /** The held edits without the oldest `count`. */
  drop: (held: readonly Edit[], count: number) => Edit[];
  /** Pure; a file that can't be read gives nothing to do. */
  apply: (theirs: string, held: readonly Edit[]) => GuardApply<Edit>;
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

export type BoardEdit = HeldEdit & {
  /** The board before this edit. Kept on the first held edit only; `fold` reads the next one's and drops it. */
  base?: BoardFile;
  ops: BoardOp[];
};

/**
 * A save's changes as an edit to hold; null when the user did nothing in it (Design Chamber gave items their first place:
 * that yields to the agent, as in a merge).
 */
export const boardEditOf = (id: string, at: number, before: BoardFile, ops: readonly BoardOp[]): BoardEdit | null => {
  const base = withSavedPlacement(before, ops);
  if (base === before) return ops.length === 0 ? null : { id, at, base, ops: [...ops] };
  const was = indexBoard(before);
  const placed = new Set<string>();
  const own_ = ops.filter((op) => {
    if (op.op !== 'set' || placed.has(op.id) || !Object.keys(op.props).every((key) => key === 'x' || key === 'y')) return true;
    const item = was.items.get(op.id)?.item;
    if (item === undefined || (typeof item.x === 'number' && typeof item.y === 'number')) return true;
    placed.add(op.id);
    return false;
  });
  return own_.length === 0 ? null : { id, at, base, ops: own_ };
};

const opsOf = (held: readonly BoardEdit[]): BoardOp[] => held.flatMap((edit) => edit.ops);
const idOfKey = (key: string): string => key.replace(/^(item|page):/, '').replace(/^topic:[^/]*\//, '');

// ---- folding ----

/** Keys that name another item: joined into an earlier change they could name one that is not there yet. */
const REF_KEYS: ReadonlySet<string> = new Set(['in', 'from', 'to', 'link', 'section', 'root', 'rows', 'cols', 'items']);
const PROPS_MAX = 64;
type SetOp = Extract<BoardOp, { op: 'set' | 'topic-set' | 'page-set' | 'board-set' }>;
const isSet = (op: BoardOp): op is SetOp => op.op === 'set' || op.op === 'topic-set' || op.op === 'page-set' || op.op === 'board-set';

/** `held` with the sets of `next` joined to the last thing done to the same item, when that was a set too. */
const join = (held: readonly BoardEdit[], next: BoardEdit): BoardEdit[] => {
  const out = held.map((edit) => ({ ...edit, ops: [...edit.ops] }));
  const rest: BoardOp[] = [];
  /** Things a later op of this same edit must not jump over. */
  const waiting = new Set<string>();
  for (const op of next.ops) {
    const keys = opEntities(op);
    let joined = false;
    if (isSet(op) && !Object.keys(op.props).some((key) => REF_KEYS.has(key)) && !keys.some((key) => waiting.has(key))) {
      find: for (let e = out.length - 1; e >= 0; e -= 1) {
        const edit = out[e];
        if (edit === undefined) break;
        for (let n = edit.ops.length - 1; n >= 0; n -= 1) {
          const earlier = edit.ops[n];
          if (earlier === undefined || !opEntities(earlier).some((key) => keys.includes(key))) continue;
          if (isSet(earlier) && earlier.op === op.op) {
            const props = Object.fromEntries([...Object.entries(earlier.props), ...Object.entries(op.props)]) as BoardProps;
            if (Object.keys(props).length <= PROPS_MAX) {
              edit.ops[n] = { ...earlier, props } as BoardOp;
              edit.at = next.at;
              joined = true;
            }
          }
          break find;
        }
      }
    }
    if (joined) continue;
    rest.push(op);
    for (const key of keys) waiting.add(key);
  }
  if (rest.length > 0) out.push({ id: next.id, at: next.at, ops: rest });
  return out;
};

/** The things an op needs to find on the board: itself, its page, its map and its parents. */
const needs = (op: BoardOp): string[] => {
  switch (op.op) {
    case 'add':
      return [op.page];
    case 'move-to-page':
      return [op.id, op.page];
    case 'topic-add':
      return [op.map, op.parent];
    case 'topic-move':
      return [op.map, op.id, op.parent];
    case 'topic-set':
    case 'topic-remove':
      return [op.map, op.id];
    case 'page-add':
      return op.page.parent === null ? [] : [op.page.parent];
    case 'page-move':
      return op.parent === null ? [op.id] : [op.id, op.parent];
    case 'board-set':
      return [];
    default:
      return [op.id];
  }
};

/** `base` with what the agent added since and this edit changes, as it was when the user changed it; `first`: what of it has no place there. */
const learn = (base: BoardFile, held: readonly BoardOp[], next: BoardEdit): { base: BoardFile; first: BoardOp[] } => {
  const before = next.base;
  if (before === undefined) return { base, first: [] };
  const mine = createApplier(base);
  for (const op of held) mine.apply(op);
  const wanted = new Set(next.ops.flatMap(needs).filter((id) => !mine.taken(id)));
  if (wanted.size === 0) return { base, first: [] };
  const there = indexBoard(before);
  for (const id of [...wanted]) {
    const page = there.items.get(id)?.page;
    if (page !== undefined && mine.page(page) === null) wanted.add(page);
    // A topic comes back under a topic, so the ones above it that are new too are needed first.
    for (let at = there.topics.get(id)?.parent ?? null; at !== null && !mine.taken(at); at = there.topics.get(at)?.parent ?? null) wanted.add(at);
  }
  const found = new Set([...wanted].filter((id) => there.items.has(id) || there.pages.has(id) || there.topics.has(id)));
  if (found.size === 0) return { base, first: [] };
  const ops = invertDiff(before, mine.board(), found);
  const joined = applyOps(base, ops);
  // Its page or its parent is itself one of the user's held adds: `base` has no place for it, the held changes do.
  return { base: joined.board, first: joined.skipped.map(({ index }) => ops[index]).filter((op) => op !== undefined) };
};

// ---- what the agent has already seen ----

const chunksOf = (props: Obj): BoardProps[] => {
  const entries = Object.entries(props);
  const out: BoardProps[] = [];
  for (let n = 0; n < entries.length; n += PROPS_MAX) out.push(Object.fromEntries(entries.slice(n, n + PROPS_MAX)) as BoardProps);
  return out;
};
const without = (value: Obj, keys: readonly string[]): Obj => Object.fromEntries(Object.entries(value).filter(([key]) => !keys.includes(key)));

const rowsOf = (item: unknown): JsonValue[][] => {
  const rows = isObject(item) ? own(item, 'rows') : undefined;
  return Array.isArray(rows) ? rows.map((row) => (Array.isArray(row) ? (row as JsonValue[]) : [])) : [];
};

/** The user's values for each topic of a tree they added, one set per topic. */
const topicSets = (map: string, tree: unknown): BoardOp[] => {
  const out: BoardOp[] = [];
  const stack: unknown[] = [tree];
  while (stack.length > 0) {
    const topic = stack.pop();
    if (!isObject(topic)) continue;
    const id = own(topic, 'id');
    if (typeof id === 'string') for (const props of chunksOf(without(topic, ['id', 'children']))) out.push({ op: 'topic-set', map, id, props });
    const children = own(topic, 'children');
    if (Array.isArray(children)) stack.push(...children);
  }
  return out;
};

const seenAdds = (base: BoardFile, t: BoardIndex, ops: readonly BoardOp[]): { base: BoardFile; ops: BoardOp[] } => {
  const at = createApplier(base);
  const out: BoardOp[] = [];
  for (const op of ops) {
    if (op.op === 'page-add') {
      const there = t.pages.get(op.page.id)?.page;
      if (there !== undefined && !at.taken(op.page.id) && at.apply(op).skip === undefined) {
        out.push({ op: 'page-set', id: op.page.id, props: { title: op.page.title } });
        if ((own(there, 'parent') ?? null) !== op.page.parent) out.push({ op: 'page-move', id: op.page.id, parent: op.page.parent, index: op.index });
        continue;
      }
    } else if (op.op === 'add') {
      const id = String(op.item.id);
      const there = t.items.get(id);
      const page = at.page(op.page) !== null ? op.page : there !== undefined && at.page(there.page) !== null ? there.page : null;
      if (there !== undefined && page !== null && there.item.type === op.item.type && !at.taken(id) && at.apply({ op: 'add', page, item: op.item }).skip === undefined) {
        const item = op.item as Obj;
        for (const props of chunksOf(without(item, ['id', 'type', ...(item.type === 'mindmap' ? ['root'] : []), ...(item.type === 'table' ? ['rows', 'cols'] : [])]))) out.push({ op: 'set', id, props });
        if (item.type === 'mindmap') out.push(...topicSets(id, item.root));
        if (item.type === 'table') {
          const cells = rowsOf(item).flatMap((row, r) => row.flatMap((value, c) => (value === '' || value === null ? [] : [{ r, c, value }])));
          if (cells.length > 0) out.push({ op: 'cells', id, cells });
        }
        if (there.page !== op.page) out.push({ op: 'move-to-page', id, page: op.page });
        continue;
      }
    } else if (op.op === 'topic-add') {
      const id = String(op.topic.id);
      const there = t.topics.get(id);
      const map = at.item(op.map);
      if (there !== undefined && there.map === op.map && map !== null && findTopic(own(map, 'root'), op.parent) !== null && !topicIds(op.topic).some((one) => at.taken(one)) && at.apply(op).skip === undefined) {
        out.push(...topicSets(op.map, op.topic));
        if (there.parent !== op.parent) out.push({ op: 'topic-move', map: op.map, id, parent: op.parent, index: op.index });
        continue;
      }
    }
    out.push(op);
  }
  return { base: at.board(), ops: out };
};

/**
 * A move that landed is in their file: the note is on the page the user left it on. Replayed, it would only put the note
 * on top of that page again, at every save. So the move goes into `base`; an order the user gave the page (`z`) stays.
 */
const seenMoves = (base: BoardFile, t: BoardIndex, ops: readonly BoardOp[]): { base: BoardFile; ops: readonly BoardOp[] } => {
  const last = new Map<string, Extract<BoardOp, { op: 'move-to-page' }>>();
  for (const op of ops) if (op.op === 'move-to-page') last.set(op.id, op);
  const landed = [...last.values()].filter((op) => t.items.get(op.id)?.page === op.page);
  if (landed.length === 0) return { base, ops };
  const moved = applyOps(base, landed);
  const still = new Set(moved.skipped.map(({ index }) => landed[index]?.id));
  const done = new Set<string>(landed.map((op) => op.id).filter((id) => !still.has(id)));
  return { base: moved.board, ops: ops.filter((op) => op.op !== 'move-to-page' || !done.has(op.id)) };
};

const shapeOf = (item: unknown): string => {
  const cols = isObject(item) ? own(item, 'cols') : undefined;
  return `${rowsOf(item).map((row) => row.length).join(',')}|${Array.isArray(cols) ? cols.length : -1}`;
};
const widthOf = (rows: readonly (readonly unknown[])[]): number => rows.reduce((max, row) => Math.max(max, row.length), 0);

/** Where the cells the user wrote are once all of the user's row and column changes are made. */
const writtenCells = (ops: readonly BoardOp[]): { r: number; c: number }[] => {
  let cells = new Map<string, { r: number; c: number }>();
  const put = (into: Map<string, { r: number; c: number }>, r: number, c: number): void => void into.set(`${r},${c}`, { r, c });
  for (const op of ops) {
    if (op.op === 'cells') for (const cell of op.cells) put(cells, cell.r, cell.c);
    if (op.op !== 'rows' && op.op !== 'cols') continue;
    const line = op.op === 'rows' ? 'r' : 'c';
    const moved = new Map<string, { r: number; c: number }>();
    for (const cell of cells.values()) {
      if (cell[line] >= op.at && cell[line] < op.at + op.remove) continue;
      const to = cell[line] < op.at ? cell[line] : cell[line] + op.insert - op.remove;
      put(moved, line === 'r' ? to : cell.r, line === 'c' ? to : cell.c);
    }
    (op.data ?? []).slice(0, op.insert).forEach((values, n) => {
      if (Array.isArray(values)) values.forEach((value, k) => value !== '' && value !== null && put(moved, line === 'r' ? op.at + n : k, line === 'c' ? op.at + n : k));
    });
    cells = moved;
  }
  return [...cells.values()];
};

const seenTables = (base: BoardFile, theirs: BoardIndex, ops: readonly BoardOp[]): { base: BoardFile; ops: BoardOp[]; lost: string[] } => {
  const byTable = new Map<string, BoardOp[]>();
  for (const op of ops) if (op.op === 'cells' || op.op === 'rows' || op.op === 'cols') byTable.set(op.id, [...(byTable.get(op.id) ?? []), op]);
  if (byTable.size === 0) return { base, ops: [...ops], lost: [] };
  const b = indexBoard(base);
  const mine = createApplier(base);
  for (const op of ops) mine.apply(op);
  const lost: string[] = [];
  const settled = new Set<string>();
  const extra: BoardOp[] = [];
  const intoBase: BoardOp[] = [];
  for (const [id, own_] of byTable) {
    const was = b.items.get(id)?.item;
    const now = theirs.items.get(id)?.item;
    const final = mine.item(id);
    if (was === undefined || now === undefined || final === null) continue;
    const lines = own_.some((op) => op.op !== 'cells');
    const [wasShape, nowShape, finalShape] = [shapeOf(was), shapeOf(now), shapeOf(final)];
    // Their copy is from before the user's change (or only cells changed and the table is as it was): the merge does it.
    if (nowShape === wasShape && (!lines || wasShape !== finalShape || jsonEqual(rowsOf(was), rowsOf(now)))) continue;
    settled.add(id);
    const nowRows = rowsOf(now);
    const finalRows = rowsOf(final);
    const wasRows = rowsOf(was);
    const cells = writtenCells(own_);
    const mineAt = (r: number, c: number): JsonValue | undefined => finalRows[r]?.[c];
    let safe: { r: number; c: number; value: JsonValue }[] = [];
    if (nowShape === finalShape) {
      safe = cells.flatMap(({ r, c }) => (mineAt(r, c) === undefined ? [] : [{ r, c, value: mineAt(r, c) as JsonValue }]));
    } else if (!lines && widthOf(nowRows) === widthOf(wasRows)) {
      // They added or removed rows elsewhere: a cell keeps its place only while its own row is still there to see.
      const written = new Set(cells.map(({ r, c }) => `${r},${c}`));
      const sameRow = (r: number): boolean => (wasRows[r] ?? []).every((value, c) => written.has(`${r},${c}`) || jsonEqual(value, nowRows[r]?.[c])) && nowRows[r] !== undefined;
      safe = cells.flatMap(({ r, c }) => (sameRow(r) && mineAt(r, c) !== undefined ? [{ r, c, value: mineAt(r, c) as JsonValue }] : []));
      if (safe.length < cells.length) lost.push(id);
    } else lost.push(id);
    // The table as they have it is what the user's cells go into, so nothing here reads as a clash.
    intoBase.push({ op: 'set', id, props: { rows: nowRows, cols: (own(now, 'cols') ?? null) as JsonValue } });
    if (safe.length > 0) extra.push({ op: 'cells', id, cells: safe });
  }
  if (settled.size === 0) return { base, ops: [...ops], lost };
  const rest = ops.filter((op) => !((op.op === 'cells' || op.op === 'rows' || op.op === 'cols') && settled.has(op.id)));
  // A table the user removes later has no cells to write.
  const at = rest.reduce((last, op, n) => (op.op !== 'remove' && op.op !== 'page-remove' ? n + 1 : last), 0);
  return { base: applyOps(base, intoBase).board, ops: [...rest.slice(0, at), ...extra, ...rest.slice(at)], lost };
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

/**
 * What the user changed and the agent removed is back, whatever the change was: a merge lets a move to another page go
 * silently. The order of the notes (`z`) alone brings nothing back. `missing`: what still isn't there.
 */
const withMissing = (board: BoardFile, wanted: BoardFile, u: BoardIndex, renames: ReadonlyMap<string, string>, ops: readonly BoardOp[]): { board: BoardFile; missing: string[] } => {
  const has = (at: BoardIndex, id: string): boolean => at.items.has(id) || at.pages.has(id) || at.topics.has(id);
  const keys = [...new Set(ops.filter((op) => op.op !== 'z').flatMap(opEntities))].filter((key) => key !== 'board' && has(u, idOfKey(key)));
  const absent = (at: BoardIndex): string[] => keys.filter((key) => !has(at, renames.get(idOfKey(key)) ?? idOfKey(key)));
  const gone = absent(indexBoard(board));
  if (gone.length === 0) return { board, missing: [] };
  const result = applyOps(board, invertDiff(wanted, board, new Set(gone.map(idOfKey)))).board;
  return { board: result, missing: absent(indexBoard(result)) };
};

const NOTHING: GuardApply<BoardEdit> = Object.freeze({ text: null, kept: [], lost: [] });

const apply = (text: string, held: readonly BoardEdit[]): GuardApply<BoardEdit> => {
  const base0 = held[0]?.base;
  const parsed = parseBoard(text);
  if (base0 === undefined || !parsed.ok || parsed.readOnly) return NOTHING;
  const theirs = parsed.board;
  const t = indexBoard(theirs);
  const adds = seenAdds(base0, t, opsOf(held));
  const moves = seenMoves(adds.base, t, adds.ops);
  const tables = seenTables(moves.base, t, moves.ops);
  const merged = rebase(tables.base, theirs, [{ id: 'held', ops: tables.ops }]);
  const mine = useMineOps(merged.clashes);
  const applied = applyOps(merged.board, mine);
  const renames = new Map(merged.renamed.map(({ from, to }) => [from, to]));
  const wanted = applyOps(base0, opsOf(held)).board;
  const u = indexBoard(wanted);
  const { board: result, missing } = withMissing(applied.board, wanted, u, renames, opsOf(held));
  const lostKeys = new Set(tables.lost.map((id) => itemKey(id) as string));
  for (const skipped of applied.skipped) {
    const op = mine[skipped.index];
    if (op !== undefined && skipped.reason !== 'exists') for (const key of opEntities(op)) lostKeys.add(key);
  }
  for (const key of missing) lostKeys.add(key);
  const at = indexBoard(result);
  // What found no room is only on the user's own board, so that one is asked for its name too.
  const lost = [...lostKeys].map((key): KeptDraft => ({ key, what: whatOf(key, t, at, u), undo: null }));
  const renamed = renames.size === 0 ? {} : { held: held.map((edit) => ({ ...edit, ops: edit.ops.map((op) => renameOp(renames, op)) })) };
  if (jsonEqual(result, theirs)) return { text: null, kept: [], lost };
  const next = serializeBoard(result);
  // Never a file the board can't open: what doesn't fit is said, and the agent's file stays as it is.
  if (Buffer.byteLength(next) > BOARD_FILE_BYTES_MAX || !parseBoard(next).ok) {
    const all = new Set(opsOf(held).flatMap(opEntities));
    return { text: null, kept: [], lost: [...all].map((key) => ({ key, what: whatOf(key, at, t, u), undo: null })) };
  }
  const back = new Map<string, BoardOp[]>();
  for (const op of invertDiff(theirs, result)) {
    const [key] = opEntities(op);
    if (key !== undefined) back.set(key, [...(back.get(key) ?? []), op]);
  }
  const kept = [...back].map(([key, ops]): KeptDraft => {
    const undo = { ops, was: printOf(key, at, result) } as unknown as JsonObject; // Safe: ops of parsed boards and a string are JSON.
    return { key, what: whatOf(key, at, t), undo: ops.length <= BOARD_PATCH_OPS_MAX && JSON.stringify(undo).length <= UNDO_CHARS_MAX ? undo : null };
  });
  return { text: next, kept, lost, ...renamed };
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

/** `held` with other ops: edits left with none go, and the first one left carries the base. */
const withOps = (held: readonly BoardEdit[], opsFor: (edit: BoardEdit) => BoardOp[]): BoardEdit[] => {
  const base = held[0]?.base;
  const left = held.map((edit) => ({ id: edit.id, at: edit.at, ops: opsFor(edit) })).filter((edit) => edit.ops.length > 0);
  return left.map((edit, n) => (n === 0 && base !== undefined ? { ...edit, base } : edit));
};

export const boardAdapter: GuardAdapter<BoardEdit> = {
  names: (rel) => (rel === BOARD_FILE || rel === DRAWINGS_FILE ? rel : null),
  maxBytes: BOARD_FILE_BYTES_MAX,
  empty: (name) => (name === DRAWINGS_FILE ? serializeBoard(emptyDrawings()) : null),
  fold: (held, next) => {
    const first = held[0];
    if (first?.base === undefined) return next.base === undefined ? [] : [next];
    const { base, first: before } = learn(first.base, opsOf(held), next);
    const joined = join(held, before.length === 0 ? next : { ...next, ops: [...before, ...next.ops] });
    return joined.map((edit, n) => (n === 0 ? { ...edit, base } : edit));
  },
  drop: (held, count) => {
    const base = held[0]?.base;
    const [first, ...rest] = held.slice(count);
    if (base === undefined || first === undefined) return [];
    return [{ ...first, base: applyOps(base, opsOf(held.slice(0, count))).board }, ...rest];
  },
  apply,
  useAgents,
  release: (held, key) => {
    const map = key.startsWith('item:') ? `topic:${idOfKey(key)}/` : null;
    return withOps(held, (edit) => edit.ops.filter((op) => !opEntities(op).some((one) => one === key || (map !== null && one.startsWith(map)))));
  },
  lose: (held) => {
    const base = held[0]?.base;
    if (base === undefined) return [];
    const [now, was] = [indexBoard(applyOps(base, opsOf(held)).board), indexBoard(base)];
    return [...new Set(opsOf(held).flatMap(opEntities))].map((key) => ({ key, what: whatOf(key, now, was), undo: null }));
  },
  gone: (before, after) => {
    const [was, is] = [parseBoard(before), parseBoard(after)];
    if (!was.ok || !is.ok) return [];
    const [b, a] = [indexBoard(was.board), indexBoard(is.board)];
    return [
      ...[...b.pages.keys()].filter((id) => !a.pages.has(id)).map((id) => `page:${id}`),
      ...[...b.items.keys()].filter((id) => !a.items.has(id)).map((id) => `item:${id}`),
      ...[...b.topics].filter(([id]) => !a.topics.has(id)).map(([id, { map }]) => `topic:${map}/${id}`),
    ];
  },
  toJson: (edit) => ({ json: { id: edit.id, at: edit.at, ops: edit.ops as unknown as JsonValue }, blob: edit.base === undefined ? null : serializeBoard(edit.base) }), // Safe: parsed ops are JSON.
  fromJson: (json, blob) => {
    if (!isObject(json) || typeof json.id !== 'string' || !EDIT_ID_PATTERN.test(json.id) || typeof json.at !== 'number' || !Number.isFinite(json.at)) return null;
    const ops = parseOps(json.ops);
    if (!ops.ok) return null;
    if (blob === null) return { id: json.id, at: json.at, ops: ops.ops };
    const base = parseBoard(blob);
    return base.ok && !base.readOnly ? { id: json.id, at: json.at, base: base.board, ops: ops.ops } : null;
  },
};
