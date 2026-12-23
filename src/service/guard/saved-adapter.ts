// The guard's rules for the rows a user types into a data page, `saved/<dataset>.json` (documentation/specs/
// phase-5-watch.md, part 5, "Data adapter"). Pure: no disk, no clock.
//
// Held is one row at a time, by its id: how the user has seen it (`past`; null: not there) and how they left it (`mine`).
// In the agent's file a row the user added is put back where it is missing, a deleted one is taken out while it is as the
// user saw it, and of a changed one only the cells the user changed go back, each over a value the user had written over.
// Where one of them holds something else, the row stays as the agent's and the user's is `lost` (listed, and in Versions).

import { jsonEqual } from '../../shared/board/ops.ts';
import { DATA_SAVED_ROW_ID_PATTERN, parseSaved } from '../../shared/data/rows.ts';
import { savedFileText } from '../../shared/data/saved-ops.ts';
import { DATA_SAVED_SCHEMA } from '../../shared/data/types.ts';
import { DATA_ID_PATTERN, DATA_SAVED_BYTES_MAX, DATA_SAVED_ROWS_MAX, EDIT_ID_PATTERN } from '../../shared/limits.ts';
import type { JsonValue } from '../../shared/types.ts';
import type { KeptDraft } from './board-adapter.ts';
import { addFile, asJson, filesBlob, isObj, owed, ownedSha, readFiles, withFiles, type Owned, type OwnedAdapter, type OwnedApply } from './owned.ts';

const PAST_MAX = 8;
type Rec = Record<string, unknown>;
type Row = { id: string; values: Rec } & Rec;
/** `cells`: the columns the user changed (of a row they added, all they filled) and the agent hasn't taken over since. */
export type SavedWant = { id: string; past: (Row | null)[]; mine: Row | null; cells: string[]; after: string | null };
export type SavedEdit = Owned & { want: SavedWant | null; save?: { before: string; after: string } };

export const savedDatasetOf = (rel: string): string | null => {
  const id = /^saved\/([^/]+)\.json$/.exec(rel)?.[1];
  return id !== undefined && DATA_ID_PATTERN.test(id) ? id : null;
};
/** A save of the rows as an edit to hold; `fold` gives each row its own. `before` is '' when there was no file. */
export const savedEditOf = (id: string, at: number, before: string, after: string): SavedEdit | null => (before === after ? null : { id, at, want: null, save: { before, after } });

const isRow = (value: unknown): value is Row => isObj(value) && typeof value.id === 'string' && DATA_SAVED_ROW_ID_PATTERN.test(value.id) && isObj(value.values);
const read = (text: string): { root: Rec; rows: unknown[] } | null => {
  if (text === '') return { root: {}, rows: [] };
  try {
    const root: unknown = JSON.parse(text.charCodeAt(0) === 0xfeff ? text.slice(1) : text);
    return isObj(root) && Array.isArray(root.rows) ? { root, rows: root.rows } : null;
  } catch {
    return null;
  }
};
/** Where the row stands: -1 when it isn't there, null when it is there twice or can't be read as one. */
const placeOf = (rows: readonly unknown[], id: string): number | null => {
  const found = rows.flatMap((row, n) => (isObj(row) && row.id === id ? [n] : []));
  return found.length > 1 || (found[0] !== undefined && !isRow(rows[found[0]])) ? null : (found[0] ?? -1);
};
const cell = (row: Row, column: string): unknown => (Object.hasOwn(row.values, column) ? row.values[column] : null) ?? null;
const same = (a: unknown, b: unknown): boolean => jsonEqual(a as JsonValue, b as JsonValue); // Safe: out of JSON.parse.
const sameValues = (a: Row, b: Row): boolean => [...new Set([...Object.keys(a.values), ...Object.keys(b.values)])].every((column) => same(cell(a, column), cell(b, column)));
const isAs = (a: Row | null, b: Row | null): boolean => (a === null || b === null ? a === b : sameValues(a, b));
/** `Object.fromEntries` keeps a column called `__proto__` a plain key. */
const withCells = (row: Row, cells: readonly (readonly [string, unknown])[], updated: unknown): Row => {
  const now = new Map(cells);
  const values = Object.fromEntries([...Object.entries(row.values).map(([key, value]) => [key, now.has(key) ? now.get(key) : value] as const), ...cells.filter(([key]) => !Object.hasOwn(row.values, key))]);
  return { ...row, values, ...(typeof updated === 'string' ? { updated } : {}) };
};

type Met = { state: 'met' } | { state: 'lost' } | { state: 'put'; row: Row | null };
const meet = (theirs: Row | null, { past, mine, cells }: SavedWant): Met => {
  if (theirs === null) return mine === null ? { state: 'met' } : past.includes(null) ? { state: 'put', row: mine } : { state: 'lost' };
  const seen = past.filter((row) => row !== null);
  if (mine === null) return seen.some((row) => sameValues(row, theirs)) ? { state: 'put', row: null } : { state: 'lost' };
  const back = cells.filter((column) => !same(cell(theirs, column), cell(mine, column)));
  if (back.length === 0) return { state: 'met' };
  if (!back.every((column) => seen.some((row) => same(cell(row, column), cell(theirs, column))))) return { state: 'lost' };
  return { state: 'put', row: withCells(theirs, back.map((column) => [column, cell(mine, column)]), mine.updated) };
};
/** The rows with this one as given: taken out, put in after the row the user had it after, or in its own place. */
const withRow = (rows: readonly unknown[], id: string, row: Row | null, after: string | null): unknown[] => {
  const at = placeOf(rows, id);
  if (at === null) return [...rows];
  if (at !== -1) return row === null ? rows.filter((_, n) => n !== at) : rows.map((one, n) => (n === at ? row : one));
  const beside = after === null ? -1 : (placeOf(rows, after) ?? -1);
  return row === null ? [...rows] : beside === -1 ? [...rows, row] : [...rows.slice(0, beside + 1), row, ...rows.slice(beside + 1)];
};

const fold = (held: readonly SavedEdit[], next: SavedEdit): SavedEdit[] => {
  const { save } = next;
  const [before, after] = [read(save?.before ?? '{'), read(save?.after ?? '{')];
  if (save === undefined || before === null || after === null) return [...held];
  let edits = withFiles(held, []);
  const ids = new Set([...before.rows, ...after.rows].flatMap((row) => (isRow(row) ? [row.id] : [])));
  let made = 0;
  for (const id of ids) {
    const [from, to] = [placeOf(before.rows, id), placeOf(after.rows, id)];
    if (from === null || to === null) continue;
    const [was, mine] = [from, to].map((at, n) => (at === -1 ? null : ((n === 0 ? before : after).rows[at] as Row))); // Safe: `placeOf` checked it.
    if (was === undefined || mine === undefined || isAs(was, mine)) continue;
    const last = edits.find((edit) => edit.want?.id === id);
    // They changed a row they had deleted and the agent brought back: it is theirs to hold from here.
    const known = last?.want?.mine === null && was !== null ? undefined : last;
    const kept = known?.want?.mine;
    const columns = [...new Set([was, mine].flatMap((row) => Object.keys(row?.values ?? {})))];
    const own = mine === null ? [] : columns.filter((column) => (was === null ? cell(mine, column) !== null : !same(cell(was, column), cell(mine, column)) || (kept != null && known?.want?.cells.includes(column) === true && same(cell(kept, column), cell(was, column)))));
    const all = [...(known?.want?.past ?? []), ...(known?.want == null ? [] : [known.want.mine]), was].filter((one, n, list) => !isAs(one, mine) && !list.slice(n + 1).some((later) => isAs(one, later)));
    const beside = to > 0 ? after.rows[to - 1] : null;
    const want: SavedWant = { id, mine, cells: own, past: all.length <= PAST_MAX ? all : [...all.slice(0, 1), ...all.slice(1 - PAST_MAX)], after: isRow(beside) ? beside.id : null };
    edits = [...edits.filter((edit) => edit !== last), { id: known?.id ?? `${next.id.slice(0, 20)}${(made += 1)}`.slice(0, 26), at: next.at, want }];
  }
  return withFiles(edits, addFile(owed(held), ownedSha(save.before), { sha: ownedSha(save.after), text: save.after }));
};

const draftOf = (edit: SavedEdit, undo: JsonValue | null): KeptDraft => {
  const row = edit.want?.mine ?? edit.want?.past.find((one) => one !== null) ?? null;
  const words = row === null ? '' : Object.values(row.values).filter((value) => value !== null && value !== '').map(String).join(', ');
  return { key: `row:${edit.want?.id ?? ''}`, what: { kind: 'text', where: '', words, ...(edit.want?.mine === null ? { removed: true as const } : {}) }, undo };
};

const apply = (theirs: string, held: readonly SavedEdit[]): OwnedApply => {
  const start = read(theirs);
  if (start === null) return { text: null, kept: [], lost: held.map((edit) => draftOf(edit, null)), met: [], held: [...held], unread: true };
  const parsed = parseSaved(theirs.charCodeAt(0) === 0xfeff ? theirs.slice(1) : theirs);
  let { rows } = start;
  let text: string | null = null;
  const kept: KeptDraft[] = [];
  const lost: KeptDraft[] = [];
  const met: string[] = [];
  for (const edit of held) {
    const { want } = edit;
    if (want === null) continue;
    const at = placeOf(rows, want.id);
    const now = at === null || at === -1 ? null : (rows[at] as Row); // Safe: `placeOf` checked it.
    const result: Met = at === null ? { state: 'lost' } : meet(now, want);
    if (result.state === 'met') {
      met.push(draftOf(edit, null).key);
      continue;
    }
    if (result.state === 'lost' || !parsed.ok || parsed.readOnly) {
      lost.push(draftOf(edit, null));
      continue;
    }
    const next = withRow(rows, want.id, result.row, want.after);
    const written = savedFileText(start.root, next);
    if (next.length > Math.max(rows.length, DATA_SAVED_ROWS_MAX) || Buffer.byteLength(written) > DATA_SAVED_BYTES_MAX) lost.push(draftOf(edit, null));
    else {
      rows = next;
      text = written;
      const before = now === null ? null : at;
      kept.push(draftOf(edit, asJson({ id: want.id, mine: result.row, theirs: now, after: before === null || before === 0 || !isRow(start.rows[before - 1]) ? null : (start.rows[before - 1] as Row).id })));
    }
  }
  return { text, kept, lost, met: [...met, ...kept.map((draft) => draft.key)], held: [...held] };
};

const isId = (value: unknown): value is string => typeof value === 'string' && DATA_SAVED_ROW_ID_PATTERN.test(value);
const isRowOrNone = (value: unknown): value is Row | null => value === null || isRow(value);

export const savedAdapter: OwnedAdapter<SavedEdit> = {
  names: (rel) => (savedDatasetOf(rel) === null ? null : rel),
  maxBytes: DATA_SAVED_BYTES_MAX,
  empty: (name) => savedFileText({ schema: DATA_SAVED_SCHEMA, dataset: savedDatasetOf(name) ?? '' }, []),
  fold,
  drop: (held, count) => withFiles(held.slice(count), owed(held)),
  apply,
  useAgents: (now, undo) => {
    const file = read(now);
    if (file === null || !isObj(undo) || !isId(undo.id) || !isRowOrNone(undo.mine) || !isRowOrNone(undo.theirs) || !(undo.after === null || isId(undo.after))) return null;
    const at = placeOf(file.rows, undo.id);
    if (at === null || !isAs(at === -1 ? null : (file.rows[at] as Row), undo.mine)) return null;
    return savedFileText(file.root, withRow(file.rows, undo.id, undo.theirs, undo.after));
  },
  release: (held, key) => withFiles(held.filter((edit) => draftOf(edit, null).key !== key), owed(held)),
  lose: (held) => held.map((edit) => draftOf(edit, null)),
  gone: () => [],
  toJson: (edit) => ({ json: asJson({ id: edit.id, at: edit.at, want: edit.want }), blob: filesBlob(edit, DATA_SAVED_BYTES_MAX) }),
  fromJson: (json, blob) => {
    const files = readFiles(blob);
    if (!isObj(json) || files === null || typeof json.id !== 'string' || !EDIT_ID_PATTERN.test(json.id) || typeof json.at !== 'number' || !isObj(json.want)) return null;
    const { id, past, mine, cells, after } = json.want;
    const own = (row: unknown): row is Row | null => isRowOrNone(row) && (row === null || row.id === id);
    if (!isId(id) || !Array.isArray(past) || past.length > PAST_MAX || !past.every(own) || !own(mine) || !Array.isArray(cells) || !cells.every((one): one is string => typeof one === 'string') || !(after === null || isId(after))) return null;
    return { id: json.id, at: json.at, want: { id, past, mine, cells, after }, ...(files.length > 0 ? { files } : {}) };
  },
  owed,
  paid: (held) => withFiles(held, []),
};

type SavedLedgerEdit = { kind: 'saved-rows'; dataset: string; added: number; changed: number; deleted: number };
/** "Use the agent's" in the hand-edit list. */
export const savedLedgerEdits = (dataset: string, before: string, after: string): SavedLedgerEdit[] => {
  const [was, now] = [read(before), read(after)].map((file) => new Map((file?.rows ?? []).flatMap((row) => (isRow(row) ? [[row.id, row] as const] : []))));
  if (was === undefined || now === undefined) return [];
  const added = [...now.keys()].filter((id) => !was.has(id)).length;
  const deleted = [...was.keys()].filter((id) => !now.has(id)).length;
  const changed = [...now].filter(([id, row]) => was.has(id) && !isAs(was.get(id) ?? null, row)).length;
  return added + deleted + changed === 0 ? [] : [{ kind: 'saved-rows', dataset, added, changed, deleted }];
};
