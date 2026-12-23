// Board pages and where things sit on them (documentation/specs/phase-4-whiteboard.md "Board pages"): the page tree
// (nesting up to `BOARD_PAGE_DEPTH_MAX`), the menu order, the breadcrumb, the ops that add, move, reorder and delete a
// page, and the ops that move items to another page. Pure and total on a hostile board: a parent that is missing, a
// page that is its own ancestor, a page listed twice or an item that is not an object never throws; the tree repairs
// itself the same way every time (a loop is cut at the page that comes first in the file).
//
// The ops use the existing kinds (`page-add`, `page-move`, `page-remove`, `move-to-page`, `set`), so validation, merge
// with the agent and Undo are the board's own; one gesture is one array, committed as one transaction.

import { BOARD_PAGE_DEPTH_MAX, BOARD_PAGES_MAX, BOARD_TITLE_MAX } from '../limits.ts';
import { CONTAINER_TYPES, isObject, own } from './parse.ts';
import type { BoardFile, BoardId, BoardOp } from './schema.ts';

type Obj = Record<string, unknown>;

// ---- sentences ----

export const PAGE_DEPTH_SENTENCE = `Board pages can nest ${BOARD_PAGE_DEPTH_MAX} levels deep, no further.`;
export const PAGES_MAX_SENTENCE = `A board can hold ${BOARD_PAGES_MAX} pages, the most it can have.`;
export const LAST_PAGE_SENTENCE = 'A board needs at least one page.';
export const PAGE_INTO_ITSELF_SENTENCE = "A page can't go inside itself or one of its own pages.";
export const PAGE_MISSING_SENTENCE = 'That page is gone.';
export const PAGE_TITLE_SENTENCE = `A page name can have ${BOARD_TITLE_MAX} characters at most.`;

export type PageEdit = { ok: true; ops: BoardOp[] } | { ok: false; message: string };

// ---- the tree ----

export type PageNode = {
  id: BoardId;
  title: string;
  /** The parent that holds after repair: null for a top-level page, a missing parent or a cut loop. */
  parent: BoardId | null;
  /** 1 for a top-level page. */
  depth: number;
  /** Place among its siblings, in file order. */
  index: number;
  /** Position in the file's `pages` array. */
  at: number;
  children: BoardId[];
  /** Ids from the top-level page down to this one. */
  path: BoardId[];
  /** Items directly on the page (not the topics inside a mind map). */
  items: number;
};

export type PageTree = {
  nodes: Map<BoardId, PageNode>;
  /** Top-level pages in file order. */
  roots: BoardId[];
  /** The menu order: each page followed by its pages, depth first. Every page appears once. */
  order: BoardId[];
};

/** The pages of a board as a tree. Never throws. */
export const pageTree = (board: unknown): PageTree => {
  const pages = isObject(board) && Array.isArray(board.pages) ? (board.pages as unknown[]) : [];
  const ids: BoardId[] = [];
  const raw = new Map<BoardId, { page: Obj; at: number; parent: BoardId | null }>();
  pages.forEach((page, at) => {
    if (!isObject(page) || typeof page.id !== 'string' || raw.has(page.id)) return;
    ids.push(page.id);
    raw.set(page.id, { page, at, parent: null });
  });
  // The wanted parent: an existing page that is not itself.
  for (const [id, entry] of raw) {
    const parent = own(entry.page, 'parent');
    entry.parent = typeof parent === 'string' && parent !== id && raw.has(parent) ? parent : null;
  }
  // Cut every loop at the member that comes first in the file (one pass, each page is walked once).
  const state = new Map<BoardId, 1 | 2>();
  for (const start of ids) {
    if (state.has(start)) continue;
    const path: BoardId[] = [];
    let at: BoardId | null = start;
    while (at !== null && !state.has(at)) {
      state.set(at, 1);
      path.push(at);
      at = raw.get(at)?.parent ?? null;
    }
    if (at !== null && state.get(at) === 1) {
      const loop = path.slice(path.indexOf(at));
      let first = loop[0] ?? at;
      for (const id of loop) if ((raw.get(id)?.at ?? 0) < (raw.get(first)?.at ?? 0)) first = id;
      const entry = raw.get(first);
      if (entry !== undefined) entry.parent = null;
    }
    for (const id of path) state.set(id, 2);
  }
  const children = new Map<BoardId, BoardId[]>();
  const roots: BoardId[] = [];
  for (const id of ids) {
    const parent = raw.get(id)?.parent ?? null;
    if (parent === null) roots.push(id);
    else {
      const list = children.get(parent);
      if (list === undefined) children.set(parent, [id]);
      else list.push(id);
    }
  }
  const nodes = new Map<BoardId, PageNode>();
  const order: BoardId[] = [];
  const stack: { id: BoardId; index: number; path: BoardId[] }[] = [];
  for (let n = roots.length - 1; n >= 0; n -= 1) stack.push({ id: roots[n] as BoardId, index: n, path: [] });
  while (stack.length > 0) {
    const entry = stack.pop();
    if (entry === undefined) break;
    const known = raw.get(entry.id);
    if (known === undefined || nodes.has(entry.id)) continue;
    const kids = children.get(entry.id) ?? [];
    const path = [...entry.path, entry.id];
    const items = own(known.page, 'items');
    const title = own(known.page, 'title');
    nodes.set(entry.id, {
      id: entry.id,
      title: typeof title === 'string' ? title : '',
      parent: known.parent,
      depth: path.length,
      index: entry.index,
      at: known.at,
      children: kids,
      path,
      items: Array.isArray(items) ? items.length : 0,
    });
    order.push(entry.id);
    for (let n = kids.length - 1; n >= 0; n -= 1) stack.push({ id: kids[n] as BoardId, index: n, path });
  }
  return { nodes, roots, order };
};

/** The page and every page under it, depth first, the page first. Empty for a page that is not there. */
export const pageSubtree = (tree: PageTree, id: BoardId): BoardId[] => {
  if (!tree.nodes.has(id)) return [];
  const out: BoardId[] = [];
  const stack: BoardId[] = [id];
  while (stack.length > 0) {
    const at = stack.pop();
    if (at === undefined) break;
    out.push(at);
    const kids = tree.nodes.get(at)?.children ?? [];
    for (let n = kids.length - 1; n >= 0; n -= 1) stack.push(kids[n] as BoardId);
  }
  return out;
};

/** Levels in the subtree under `id`, the page itself included (a page with no pages inside is 1). 0 for a missing page. */
export const pageSubtreeHeight = (tree: PageTree, id: BoardId): number => {
  const start = tree.nodes.get(id);
  if (start === undefined) return 0;
  let height = 1;
  for (const below of pageSubtree(tree, id)) height = Math.max(height, (tree.nodes.get(below)?.depth ?? 0) - start.depth + 1);
  return height;
};

/** The names from the top-level page down to `id`, each with its id. Empty for a page that is not there. */
export const pageBreadcrumb = (tree: PageTree, id: BoardId): { id: BoardId; title: string }[] =>
  (tree.nodes.get(id)?.path ?? []).map((at) => ({ id: at, title: tree.nodes.get(at)?.title ?? '' }));

/** How many items sit on a page, or the page and every page under it when `withSubtree` is set. 0 for a missing page. */
export const pageItemCount = (tree: PageTree, id: BoardId, withSubtree = false): number => {
  if (!withSubtree) return tree.nodes.get(id)?.items ?? 0;
  let total = 0;
  for (const at of pageSubtree(tree, id)) total += tree.nodes.get(at)?.items ?? 0;
  return total;
};

/** Whether `id` is `of` or sits anywhere under it. */
export const isWithinPage = (tree: PageTree, id: BoardId, of: BoardId): boolean => tree.nodes.get(id)?.path.includes(of) ?? false;

// ---- nesting rules ----

/** Whether `id` may go under `parent` (null = top level): not inside itself, and the deepest page stays within the cap. */
export const canNestPage = (tree: PageTree, id: BoardId, parent: BoardId | null): { ok: true } | { ok: false; message: string } => {
  if (!tree.nodes.has(id) || (parent !== null && !tree.nodes.has(parent))) return { ok: false, message: PAGE_MISSING_SENTENCE };
  if (parent !== null && isWithinPage(tree, parent, id)) return { ok: false, message: PAGE_INTO_ITSELF_SENTENCE };
  const under = parent === null ? 0 : (tree.nodes.get(parent)?.depth ?? 0);
  if (under + pageSubtreeHeight(tree, id) > BOARD_PAGE_DEPTH_MAX) return { ok: false, message: PAGE_DEPTH_SENTENCE };
  return { ok: true };
};

/** Whether a new page may go under `parent` (null = top level) and the board still has room. */
export const canAddPage = (tree: PageTree, parent: BoardId | null): { ok: true } | { ok: false; message: string } => {
  if (tree.nodes.size >= BOARD_PAGES_MAX) return { ok: false, message: PAGES_MAX_SENTENCE };
  if (parent !== null && !tree.nodes.has(parent)) return { ok: false, message: PAGE_MISSING_SENTENCE };
  if ((parent === null ? 0 : (tree.nodes.get(parent)?.depth ?? 0)) + 1 > BOARD_PAGE_DEPTH_MAX) return { ok: false, message: PAGE_DEPTH_SENTENCE };
  return { ok: true };
};

// ---- page ops ----

/** Add a page as the last page of `parent` (null = top level), or at `index` in the file's page list. */
export const addPageOps = (board: BoardFile, page: { id: BoardId; title: string; parent?: BoardId | null }, index?: number): PageEdit => {
  if (typeof page.title !== 'string' || page.title.length > BOARD_TITLE_MAX) return { ok: false, message: PAGE_TITLE_SENTENCE };
  const tree = pageTree(board);
  const parent = page.parent ?? null;
  const can = canAddPage(tree, parent);
  if (!can.ok) return can;
  const at = index === undefined ? tree.nodes.size : Math.max(0, Math.min(tree.nodes.size, Math.trunc(Number.isFinite(index) ? index : tree.nodes.size)));
  return { ok: true, ops: [{ op: 'page-add', page: { id: page.id, title: page.title, parent }, index: at }] };
};

/** Move a page under `parent` (null = top level), last among its new siblings unless `index` (in the file's list) says. */
export const movePageOps = (board: BoardFile, id: BoardId, parent: BoardId | null, index?: number): PageEdit => {
  const tree = pageTree(board);
  const can = canNestPage(tree, id, parent);
  if (!can.ok) return can;
  const node = tree.nodes.get(id);
  if (node === undefined) return { ok: false, message: PAGE_MISSING_SENTENCE };
  if (node.parent === parent && index === undefined) return { ok: true, ops: [] };
  // `page-move` takes the place in the list with the page taken out.
  const at = index === undefined ? Math.max(0, tree.nodes.size - 1) : Math.max(0, Math.min(tree.nodes.size - 1, Math.trunc(Number.isFinite(index) ? index : 0)));
  return { ok: true, ops: [{ op: 'page-move', id, parent, index: at }] };
};

/** Move a page one place among its siblings, or to the first or last place. Nothing to do answers no ops. */
export const reorderPageOps = (board: BoardFile, id: BoardId, to: 'up' | 'down' | 'first' | 'last'): PageEdit => {
  const tree = pageTree(board);
  const node = tree.nodes.get(id);
  if (node === undefined) return { ok: false, message: PAGE_MISSING_SENTENCE };
  const siblings = node.parent === null ? tree.roots : (tree.nodes.get(node.parent)?.children ?? []);
  const place = siblings.indexOf(id);
  const wanted = to === 'up' ? place - 1 : to === 'down' ? place + 1 : to === 'first' ? 0 : siblings.length - 1;
  if (place < 0 || wanted < 0 || wanted >= siblings.length || wanted === place) return { ok: true, ops: [] };
  // Siblings keep the file's order, so the new place is where the sibling now at `wanted` sits, with this page taken out.
  const other = tree.nodes.get(siblings[wanted] as BoardId);
  if (other === undefined) return { ok: true, ops: [] };
  const index = other.at;
  return { ok: true, ops: [{ op: 'page-move', id, parent: node.parent, index }] };
};

/** Delete a page. The last page of a board cannot go. Pages under it move to the top level (the board's own rule). */
export const removePageOps = (board: BoardFile, id: BoardId): PageEdit => {
  const tree = pageTree(board);
  if (!tree.nodes.has(id)) return { ok: false, message: PAGE_MISSING_SENTENCE };
  if (tree.nodes.size <= 1) return { ok: false, message: LAST_PAGE_SENTENCE };
  return { ok: true, ops: [{ op: 'page-remove', id }] };
};

// ---- items to another page ----

export const MOVE_NOTHING_SENTENCE = 'Nothing to move.';

export type MoveToPagePlan = { ok: true; ops: BoardOp[]; moved: BoardId[]; skippedLocked: number } | { ok: false; message: string };

/**
 * Move items to another page. What goes with them: the members of a section or group that moves (an item only belongs to
 * a holder on its own page), and a connector whose two ends are both attached to things that move. An item that sat in a
 * holder that stays behind leaves it (`in` cleared). Locked items, and anything inside a locked section or group, stay and are
 * counted. Relative stacking is kept; they land on top of the target page. One array, one Undo step.
 */
export const moveItemsToPageOps = (board: BoardFile, ids: readonly BoardId[], targetPage: BoardId): MoveToPagePlan => {
  const pages = Array.isArray(board.pages) ? board.pages : [];
  const target = pages.find((page) => isObject(page) && page.id === targetPage);
  if (target === undefined) return { ok: false, message: PAGE_MISSING_SENTENCE };
  const want = new Set(ids.filter((id) => typeof id === 'string'));
  const ops: BoardOp[] = [];
  const moved: BoardId[] = [];
  let skippedLocked = 0;
  for (const page of pages) {
    if (!isObject(page) || page.id === targetPage || !Array.isArray(page.items)) continue;
    const items = (page.items as unknown[]).filter(isObject) as Obj[];
    const byId = new Map<BoardId, Obj>();
    for (const item of items) if (typeof item.id === 'string' && !byId.has(item.id)) byId.set(item.id, item);
    if (![...want].some((id) => byId.has(id))) continue;
    const holderOf = (item: Obj): Obj | null => {
      const parent = typeof item.in === 'string' ? byId.get(item.in) : undefined;
      return parent !== undefined && parent !== item && typeof parent.type === 'string' && CONTAINER_TYPES.has(parent.type) ? parent : null;
    };
    const locked = (item: Obj): boolean => {
      const seen = new Set<Obj>();
      for (let at: Obj | null = item; at !== null && !seen.has(at); at = holderOf(at)) {
        if (at.lock === true) return true;
        seen.add(at);
      }
      return false;
    };
    const going = new Set<BoardId>();
    for (const id of want) {
      const item = byId.get(id);
      if (item === undefined) continue;
      if (locked(item)) skippedLocked += 1;
      else going.add(id);
    }
    // Members of a holder that goes (repeat until nothing is added: holders can hold holders).
    let grew = going.size > 0;
    for (let round = 0; grew && round <= items.length; round += 1) {
      grew = false;
      for (const item of items) {
        if (typeof item.id !== 'string' || going.has(item.id)) continue;
        const holder = holderOf(item);
        if (holder !== null && typeof holder.id === 'string' && going.has(holder.id) && !locked(item)) {
          going.add(item.id);
          grew = true;
        }
      }
    }
    // A connector between two things that go.
    const endItem = (end: unknown): BoardId | null => (isObject(end) && typeof end.item === 'string' ? end.item : null);
    for (const item of items) {
      if (item.type !== 'connector' || typeof item.id !== 'string' || going.has(item.id) || item.lock === true) continue;
      const a = endItem(item.from);
      const b = endItem(item.to);
      if (a !== null && b !== null && going.has(a) && going.has(b)) going.add(item.id);
    }
    for (const item of items) {
      if (typeof item.id !== 'string' || !going.has(item.id)) continue;
      const holder = holderOf(item);
      if (item.in !== undefined && (holder === null || typeof holder.id !== 'string' || !going.has(holder.id))) ops.push({ op: 'set', id: item.id, props: { in: null } });
      ops.push({ op: 'move-to-page', id: item.id, page: targetPage });
      moved.push(item.id);
    }
  }
  if (moved.length === 0) return { ok: false, message: skippedLocked > 0 ? 'Locked items stay where they are. Unlock them to move them.' : MOVE_NOTHING_SENTENCE };
  return { ok: true, ops, moved, skippedLocked };
};
