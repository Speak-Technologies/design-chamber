// The unsaved changes of an open board as they are mirrored to the extension's storage (whiteboard technical AD-7),
// and how they come back. Pure.
//
// A draft is the pending transactions plus, for everything they touch, what it was in the file they were made on
// (`was`). With that a reopen can tell "the user changed this and so did someone else" from "only the user did": the
// file as it is now, with those few things put back to what they were, is the base the shared `rebase` needs. Without
// it every draft change would simply win, or simply vanish.
//
// A draft is read back from storage, so it is checked like any file: ops with `parseOps`, stored items by the rules of
// an `add`, and anything that does not fit is no draft at all.

import { opEntities } from '../../shared/board/ops.ts';
import { isObject, own, parseOps } from '../../shared/board/parse.ts';
import type { BoardIndex, PendingTx } from '../../shared/board/rebase.ts';
import type { BoardFile, BoardItem, BoardOp, BoardPage } from '../../shared/board/schema.ts';
import { BOARD_ID_PATTERN, BOARD_ITEMS_MAX, BOARD_PATCH_OPS_MAX, SHA256_PATTERN } from '../../shared/limits.ts';
import { isWriterId } from './writer-id.ts';

type Obj = Record<string, unknown>;

export const BOARD_DRAFT_VERSION = 2;
/** The most transactions one draft holds. */
export const BOARD_DRAFT_TXS_MAX = 500;

/** A page as it was, without its items. `ids`: the items it held, kept only where the user removed the page. */
type PageWas = { page: Obj; index: number; ids: string[] | null };
type ItemWas = { item: BoardItem; page: string; index: number };

/** What the things a draft touches were in the file it was made on. null: not there (the user added it). */
export type DraftWas = { board: Obj | null; pages: [string, PageWas | null][]; items: [string, ItemWas | null][] };

/**
 * Words still being typed when the draft was written. `was` is what the field's item was when the field OPENED, not in
 * the file the draft was made on: the agent may have changed it since, and only that shows the two apart.
 */
export type DraftTyped = { tx: PendingTx; was: DraftWas };

/** What a view says is being typed: the ops closing its field would make, and the board as it was when the field opened. */
export type TypedWords = { ops: BoardOp[]; on: BoardFile };

export type BoardDraft =
  | { writer: string; base: string; txs: PendingTx[]; was: DraftWas; typed: DraftTyped | null }
  /** The unsaved changes were too many to keep: there is nothing to put back, only something to say. `at`: when. */
  | { writer: string; base: string; txs: null; at: number };

const withoutKey = (value: Obj, key: string): Obj => Object.fromEntries(Object.entries(value).filter(([name]) => name !== key));

/** What every page, item and board setting the ops touch was in `base`. A topic counts as its whole mind map. */
export const draftWas = (base: BoardFile, index: BoardIndex, txs: readonly PendingTx[]): DraftWas => {
  const pages = new Map<string, PageWas | null>();
  const items = new Map<string, ItemWas | null>();
  let board: Obj | null = null;
  const notePage = (id: string, withItems: boolean): void => {
    const at = index.pages.get(id);
    if (at === undefined) {
      if (!pages.has(id)) pages.set(id, null);
      return;
    }
    const had = pages.get(id);
    if (had !== undefined && had !== null && (had.ids !== null || !withItems)) return;
    pages.set(id, { page: withoutKey(at.page as unknown as Obj, 'items'), index: at.index, ids: withItems ? at.page.items.map((item) => item.id) : null });
  };
  const noteItem = (id: string): void => {
    if (items.has(id)) return;
    const at = index.items.get(id);
    items.set(id, at === undefined ? null : { item: at.item, page: at.page, index: at.index });
    if (at !== undefined) notePage(at.page, false);
  };
  for (const tx of txs) {
    for (const op of tx.ops) {
      for (const entity of opEntities(op)) {
        if (entity === 'board') board ??= withoutKey(base as unknown as Obj, 'pages');
        else if (entity.startsWith('page:')) notePage(entity.slice('page:'.length), op.op === 'page-remove');
        else if (entity.startsWith('topic:')) noteItem(entity.slice('topic:'.length, entity.indexOf('/')));
        else if (entity.startsWith('item:')) noteItem(entity.slice('item:'.length));
      }
      // The page an item is added or moved to: if someone removed it since, the merge has to know it was there.
      const into = own(op as unknown as Obj, 'page');
      if (typeof into === 'string') notePage(into, false);
    }
  }
  return { board, pages: [...pages], items: [...items] };
};

/**
 * The file a draft was made on, as far as the draft cares: `theirs` with everything in `was` put back to what it was.
 * Everything else is as it is now, so the merge sees no change there. The answer is a base for `rebase` to compare
 * with, never a board to show: it may point at things that are gone.
 */
export const rebuildBase = (theirs: BoardFile, was: DraftWas): BoardFile => {
  let pages: BoardPage[] = theirs.pages.map((page) => ({ ...page, items: [...page.items] }));
  for (const [id, page] of was.pages) {
    const at = pages.findIndex((entry) => entry.id === id);
    if (page === null) {
      if (at >= 0) pages.splice(at, 1);
      continue;
    }
    const kept = at < 0 ? [] : (pages[at]?.items ?? []);
    const ids = page.ids === null ? null : new Set(page.ids);
    const restored = { ...page.page, id, items: ids === null ? kept : kept.filter((item) => ids.has(item.id)) } as BoardPage;
    if (at >= 0) pages[at] = restored;
    else pages.splice(Math.min(page.index, pages.length), 0, restored);
  }
  const touched = new Set(was.items.map(([id]) => id));
  pages = pages.map((page) => (page.items.some((item) => touched.has(item.id)) ? { ...page, items: page.items.filter((item) => !touched.has(item.id)) } : page));
  const back = was.items.flatMap(([, item]) => (item === null ? [] : [item])).sort((a, b) => a.index - b.index);
  for (const entry of back) {
    const page = pages.find((one) => one.id === entry.page);
    if (page !== undefined) page.items.splice(Math.min(entry.index, page.items.length), 0, entry.item);
  }
  return { ...(was.board === null ? withoutKey(theirs as unknown as Obj, 'pages') : was.board), pages } as BoardFile;
};

/** The draft as storage holds it. */
export const encodeDraft = (writer: string, base: string, txs: readonly PendingTx[], was: DraftWas, typed: DraftTyped | null = null): unknown => ({
  v: BOARD_DRAFT_VERSION,
  writer,
  base,
  txs: txs.map((tx) => (tx.system === true ? { ops: tx.ops, system: true } : { ops: tx.ops })),
  was,
  ...(typed === null ? {} : { typed: { ops: typed.tx.ops, was: typed.was } }),
});

/** What is stored when the unsaved changes are too many to keep. */
export const encodeLostDraft = (writer: string, base: string, at: number): unknown => ({ v: BOARD_DRAFT_VERSION, writer, base, txs: null, at });

const isIndex = (value: unknown): value is number => typeof value === 'number' && Number.isInteger(value) && value >= 0;
const isId = (value: unknown): value is string => typeof value === 'string' && BOARD_ID_PATTERN.test(value);

const readWas = (value: unknown): DraftWas | null => {
  if (!isObject(value)) return null;
  const board = own(value, 'board');
  const pages = own(value, 'pages');
  const items = own(value, 'items');
  if (!(board === null || isObject(board)) || !Array.isArray(pages) || !Array.isArray(items)) return null;
  if (pages.length > BOARD_ITEMS_MAX || items.length > BOARD_PATCH_OPS_MAX) return null;
  const out: DraftWas = { board: board === null ? null : withoutKey(board, 'pages'), pages: [], items: [] };
  for (const entry of pages) {
    if (!Array.isArray(entry) || entry.length !== 2 || !isId(entry[0])) return null;
    const was: unknown = entry[1];
    if (was === null) {
      out.pages.push([entry[0], null]);
      continue;
    }
    if (!isObject(was) || !isObject(was.page) || !isIndex(was.index)) return null;
    const ids = own(was, 'ids');
    if (!(ids === null || (Array.isArray(ids) && ids.length <= BOARD_ITEMS_MAX && ids.every(isId)))) return null;
    out.pages.push([entry[0], { page: withoutKey(was.page, 'items'), index: was.index, ids: ids as string[] | null }]);
  }
  // Stored items are checked by the rules of an add, all at once.
  const adds: unknown[] = [];
  const places: ({ page: string; index: number } | null)[] = [];
  for (const entry of items) {
    if (!Array.isArray(entry) || entry.length !== 2 || !isId(entry[0])) return null;
    const was: unknown = entry[1];
    if (was === null) {
      places.push(null);
      continue;
    }
    if (!isObject(was) || !isObject(was.item) || own(was.item, 'id') !== entry[0] || !isId(was.page) || !isIndex(was.index)) return null;
    adds.push({ op: 'add', page: was.page, item: was.item });
    places.push({ page: was.page, index: was.index });
  }
  const checked = parseOps(adds);
  if (!checked.ok) return null;
  let next = 0;
  items.forEach((entry: unknown, n) => {
    const id = (entry as [string, unknown])[0];
    const place = places[n] ?? null;
    if (place === null) {
      out.items.push([id, null]);
      return;
    }
    const op = checked.ops[next] as Extract<BoardOp, { op: 'add' }>;
    next += 1;
    out.items.push([id, { item: op.item as unknown as BoardItem, page: place.page, index: place.index }]);
  });
  return out;
};

/** True for a draft of another version: one a newer or older build wrote, which this build leaves where it is. */
export const isOtherVersionDraft = (value: unknown): boolean => isObject(value) && typeof own(value, 'v') === 'number' && own(value, 'v') !== BOARD_DRAFT_VERSION;

/** A stored value as a draft, or null when it is not one. `txId` names each transaction for this view. */
export const decodeDraft = (value: unknown, txId: () => string): BoardDraft | null => {
  if (!isObject(value) || own(value, 'v') !== BOARD_DRAFT_VERSION) return null;
  const writer = own(value, 'writer');
  const base = own(value, 'base');
  if (!isWriterId(writer) || typeof base !== 'string' || !SHA256_PATTERN.test(base)) return null;
  const txs = own(value, 'txs');
  if (txs === null) {
    const at = own(value, 'at');
    return { writer, base, txs: null, at: typeof at === 'number' && Number.isFinite(at) ? at : 0 };
  }
  const words = own(value, 'typed');
  if (!Array.isArray(txs) || (txs.length === 0 && words === undefined) || txs.length > BOARD_DRAFT_TXS_MAX) return null;
  const out: PendingTx[] = [];
  for (const tx of txs) {
    const checked = isObject(tx) ? parseOps(own(tx, 'ops')) : null;
    if (checked === null || !checked.ok) return null;
    const entry: PendingTx = { id: txId(), ops: checked.ops };
    if (isObject(tx) && own(tx, 'system') === true) entry.system = true;
    out.push(entry);
  }
  const was = readWas(own(value, 'was'));
  if (was === null) return null;
  if (words === undefined) return { writer, base, txs: out, was, typed: null };
  const typedOps = isObject(words) ? parseOps(own(words, 'ops')) : null;
  const typedWas = isObject(words) ? readWas(own(words, 'was')) : null;
  if (typedOps === null || !typedOps.ok || typedWas === null) return null;
  return { writer, base, txs: out, was, typed: { tx: { id: txId(), ops: typedOps.ops }, was: typedWas } };
};
