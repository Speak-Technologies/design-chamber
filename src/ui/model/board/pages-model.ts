// What the nested pages panel says and does (WP-W5, "Board pages"): the tree rows with their counts, the breadcrumb,
// what each page's menu may do and why not, the sentences for delete and for moving items, and the plan for a drop or a
// key (reorder, nest, take out). Pure view model over `src/shared/board/pages.ts`: the nesting and cap rules live there,
// this only turns them into rows, words and one array of ops per gesture. Page titles are agent-written data: they are
// shown through `textContent` only, and `tabLabel` flattens them to one readable line.

import {
  MOVE_NOTHING_SENTENCE,
  PAGE_DEPTH_SENTENCE,
  LAST_PAGE_SENTENCE,
  canAddPage,
  canNestPage,
  movePageOps,
  pageBreadcrumb,
  pageItemCount,
  pageSubtree,
  pageTree,
  reorderPageOps,
  type PageTree,
} from '../../../shared/board/pages.ts';
import type { BoardFile, BoardId, BoardOp } from '../../../shared/board/schema.ts';
import { tabLabel } from '../../whiteboard/chrome/page-model.ts';

/** The words for a page title in a sentence. */
export const nameOf = (tree: PageTree, id: BoardId): string => tabLabel({ title: tree.nodes.get(id)?.title ?? '' });

export const itemsLabel = (count: number): string => (count <= 0 ? 'No items' : count === 1 ? '1 item' : `${count} items`);

// ---- the rows ----

export type PageRow = {
  id: BoardId;
  title: string;
  /** 1 for a top-level page. */
  depth: number;
  hasChildren: boolean;
  /** Only meaningful with `hasChildren`. */
  expanded: boolean;
  current: boolean;
  items: number;
  itemsLabel: string;
  /** 1-based place among its siblings, and how many siblings there are. */
  place: number;
  of: number;
  /** What a screen reader says for the row. */
  aria: string;
};

/** The rows on show, in menu order. The pages under a collapsed page are left out. */
export const pageRows = (tree: PageTree, currentId: BoardId | null, collapsed: ReadonlySet<BoardId>): PageRow[] => {
  const rows: PageRow[] = [];
  for (const id of tree.order) {
    const node = tree.nodes.get(id);
    if (node === undefined) continue;
    if (node.path.slice(0, -1).some((at) => collapsed.has(at))) continue;
    const siblings = node.parent === null ? tree.roots : (tree.nodes.get(node.parent)?.children ?? []);
    const title = nameOf(tree, id);
    const hasChildren = node.children.length > 0;
    rows.push({
      id,
      title,
      depth: node.depth,
      hasChildren,
      expanded: hasChildren && !collapsed.has(id),
      current: id === currentId,
      items: node.items,
      itemsLabel: itemsLabel(node.items),
      place: Math.max(1, siblings.indexOf(id) + 1),
      of: Math.max(1, siblings.length),
      aria: `${title}, ${itemsLabel(node.items)}${id === currentId ? ', open now' : ''}`,
    });
  }
  return rows;
};

// ---- the breadcrumb ----

export type PageCrumb = { nested: boolean; parts: string[]; text: string; aria: string };

/** Shown only when the page sits inside another. The view truncates `text`; `aria` has the whole path. */
export const pageCrumb = (tree: PageTree, id: BoardId | null): PageCrumb => {
  const trail = id === null ? [] : pageBreadcrumb(tree, id).map((part) => tabLabel({ title: part.title }));
  return { nested: trail.length > 1, parts: trail, text: trail.join(' / '), aria: trail.length > 1 ? `Page path: ${trail.join(', then ')}` : '' };
};

// ---- a page's menu ----

export type PageAction = 'rename' | 'add-inside' | 'up' | 'down' | 'outdent' | 'move-into' | 'delete';
export type PageMenuEntry = { id: PageAction; label: string; hint?: string; disabled?: boolean; reason?: string; destructive?: boolean } | { separator: true };

export const NO_PAGE_TO_JOIN_SENTENCE = 'There is no other page it can go inside.';
export const ADD_SECOND_PAGE_SENTENCE = 'Add a second page to move items there.';

/** Whether a new page may go inside `id` (null = top level): the sentence when not. */
export const addReason = (tree: PageTree, id: BoardId | null): string | null => {
  const can = canAddPage(tree, id);
  return can.ok ? null : can.message;
};

export const pageMenu = (tree: PageTree, id: BoardId): PageMenuEntry[] => {
  const node = tree.nodes.get(id);
  if (node === undefined) return [];
  const siblings = node.parent === null ? tree.roots : (tree.nodes.get(node.parent)?.children ?? []);
  const place = siblings.indexOf(id);
  const inside = addReason(tree, id);
  const into = moveIntoTargets(tree, id);
  const joinable = into.some((target) => target.id !== null && target.reason === null);
  const entries: PageMenuEntry[] = [
    { id: 'rename', label: 'Rename', hint: 'F2' },
    inside === null ? { id: 'add-inside', label: 'Add page inside' } : { id: 'add-inside', label: 'Add page inside', disabled: true, reason: inside },
    { separator: true },
    { id: 'up', label: 'Move up', hint: 'Alt+Up', disabled: place <= 0 },
    { id: 'down', label: 'Move down', hint: 'Alt+Down', disabled: place < 0 || place >= siblings.length - 1 },
  ];
  if (node.depth > 1) entries.push({ id: 'outdent', label: node.depth === 2 ? 'Make top level' : 'Move out one level', hint: 'Alt+Left' });
  const everyBlocked = into.length > 0 && !joinable && into.every((target) => target.reason !== null);
  entries.push(
    into.length === 0
      ? { id: 'move-into', label: 'Move into...', disabled: true, reason: NO_PAGE_TO_JOIN_SENTENCE }
      : everyBlocked
        ? { id: 'move-into', label: 'Move into...', disabled: true, reason: into.find((target) => target.reason !== null)?.reason ?? PAGE_DEPTH_SENTENCE }
        : { id: 'move-into', label: 'Move into...' },
  );
  entries.push({ separator: true }, tree.nodes.size <= 1 ? { id: 'delete', label: 'Delete page', destructive: true, disabled: true, reason: LAST_PAGE_SENTENCE } : { id: 'delete', label: 'Delete page', destructive: true });
  return entries;
};

// ---- delete ----

/** The question before a page goes. Pages inside it do not go with it: they move to the top level (the board's own rule). */
export const deleteSentence = (tree: PageTree, id: BoardId): string => {
  const node = tree.nodes.get(id);
  if (node === undefined) return '';
  const items = pageItemCount(tree, id, false);
  const inside = node.children.length;
  const asked = items === 0 ? `Delete "${nameOf(tree, id)}"?` : `Delete "${nameOf(tree, id)}" and its ${itemsLabel(items).toLowerCase()}?`;
  const pages = inside === 0 ? '' : inside === 1 ? ' The 1 page inside it moves to the top level.' : ` The ${inside} pages inside it move to the top level.`;
  return `${asked}${pages} You can undo this.`;
};

export const deleteDone = (tree: PageTree, id: BoardId): string => `Deleted "${nameOf(tree, id)}". Undo brings it back.`;

// ---- where a page or items can go ----

export type MoveTarget = {
  /** null: the top level (only for a page that is nested). */
  id: BoardId | null;
  title: string;
  /** 0 for the top-level entry, else the page's depth (1 to 3). */
  depth: number;
  hint: string;
  /** Why it can't be picked, or null. */
  reason: string | null;
};

/** Every page a page could go inside, plus "Top level" when it is nested. A page can't go in itself or its own pages. */
export const moveIntoTargets = (tree: PageTree, id: BoardId): MoveTarget[] => {
  const node = tree.nodes.get(id);
  if (node === undefined) return [];
  const own = new Set(pageSubtree(tree, id));
  const out: MoveTarget[] = [];
  if (node.parent !== null) out.push({ id: null, title: 'Top level', depth: 0, hint: '', reason: null });
  for (const at of tree.order) {
    if (own.has(at) || at === node.parent) continue;
    const target = tree.nodes.get(at);
    if (target === undefined) continue;
    const can = canNestPage(tree, id, at);
    out.push({ id: at, title: nameOf(tree, at), depth: target.depth, hint: itemsLabel(target.items), reason: can.ok ? null : can.message });
  }
  return out;
};

/** Where items can go: every page except the one they are on, indented, each with its count. */
export const pageTargets = (tree: PageTree, currentId: BoardId | null): MoveTarget[] =>
  tree.order
    .filter((at) => at !== currentId)
    .map((at) => ({ id: at, title: nameOf(tree, at), depth: tree.nodes.get(at)?.depth ?? 1, hint: itemsLabel(tree.nodes.get(at)?.items ?? 0), reason: null }));

/** Why "Move to page" can't be used: every item picked is locked, or there is no other page. Null when it can. */
export const moveItemsReason = (items: readonly { lock?: unknown }[], pages: number): string | null => {
  if (pages <= 1) return ADD_SECOND_PAGE_SENTENCE;
  if (items.length > 0 && items.every((item) => item.lock === true)) return items.length === 1 ? 'Unlock it to move it.' : 'Unlock them to move them.';
  return null;
};

/** What was said after items moved: how many went, and how many locked ones stayed. */
export const moveDone = (moved: number, skippedLocked: number, targetTitle: string): string => {
  const went = `Moved ${itemsLabel(moved).toLowerCase()} to ${targetTitle}.`;
  if (skippedLocked <= 0) return went;
  return `${went} ${skippedLocked} locked ${skippedLocked === 1 ? 'item stayed' : 'items stayed'}.`;
};

export { MOVE_NOTHING_SENTENCE };

// ---- moving a page by drag or key ----

export type DropPlace = 'before' | 'after' | 'inside';
export type KeyMove = 'up' | 'down' | 'outdent' | 'indent';
/** `noop`: nothing changes (ops is empty) and `sentence` says why or where it already is. */
export type PagePlan = { ok: true; ops: BoardOp[]; sentence: string; noop: boolean } | { ok: false; message: string };

const done = (ops: BoardOp[], sentence: string): PagePlan => ({ ok: true, ops, sentence, noop: ops.length === 0 });

/** Where a dragged page lands: before or after another page (as its sibling) or inside it. */
export const planDrop = (board: BoardFile, dragId: BoardId, overId: BoardId, place: DropPlace): PagePlan => {
  const tree = pageTree(board);
  const drag = tree.nodes.get(dragId);
  const over = tree.nodes.get(overId);
  if (drag === undefined || over === undefined) return { ok: false, message: 'That page is gone.' };
  const name = nameOf(tree, dragId);
  if (dragId === overId) return done([], `${name} is already there.`);
  const parent = place === 'inside' ? overId : over.parent;
  const can = canNestPage(tree, dragId, parent);
  if (!can.ok) return { ok: false, message: can.message };
  if (place === 'inside') {
    if (drag.parent === overId) return done([], `${name} is already inside ${nameOf(tree, overId)}.`);
    const moved = movePageOps(board, dragId, overId);
    return moved.ok ? done(moved.ops, `Moved ${name} under ${nameOf(tree, overId)}.`) : moved;
  }
  const siblings = parent === null ? tree.roots : (tree.nodes.get(parent)?.children ?? []);
  const at = siblings.indexOf(overId);
  if (drag.parent === parent) {
    const now = siblings.indexOf(dragId);
    if ((place === 'before' && now === at - 1) || (place === 'after' && now === at + 1)) return done([], `${name} is already there.`);
  }
  // `page-move` takes the place in the file's list with the page taken out of it.
  const where = over.at - (drag.at < over.at ? 1 : 0) + (place === 'after' ? 1 : 0);
  const moved = movePageOps(board, dragId, parent, where);
  if (!moved.ok) return moved;
  return done(moved.ops, `Moved ${name} ${place} ${nameOf(tree, overId)}.`);
};

/** The same moves by key (Alt+Up, Alt+Down, Alt+Left, Alt+Right), the keyboard way to drag. */
export const planKeyMove = (board: BoardFile, id: BoardId, move: KeyMove): PagePlan => {
  const tree = pageTree(board);
  const node = tree.nodes.get(id);
  if (node === undefined) return { ok: false, message: 'That page is gone.' };
  const name = nameOf(tree, id);
  const siblings = node.parent === null ? tree.roots : (tree.nodes.get(node.parent)?.children ?? []);
  const place = siblings.indexOf(id);
  if (move === 'up' || move === 'down') {
    const edit = reorderPageOps(board, id, move);
    if (!edit.ok) return edit;
    if (edit.ops.length === 0) return done([], `${name} is already ${move === 'up' ? 'first' : 'last'}.`);
    const next = place + (move === 'up' ? -1 : 1);
    return done(edit.ops, `Moved ${name} ${move}. Now ${next + 1} of ${siblings.length}.`);
  }
  if (move === 'outdent') {
    const parent = node.parent === null ? undefined : tree.nodes.get(node.parent);
    if (parent === undefined) return done([], `${name} is already at the top level.`);
    // Just after the page it leaves, among that page's siblings.
    const where = parent.at + (node.at < parent.at ? 0 : 1);
    const edit = movePageOps(board, id, parent.parent, where);
    if (!edit.ok) return edit;
    return done(edit.ops, parent.parent === null ? `Moved ${name} to the top level.` : `Moved ${name} under ${nameOf(tree, parent.parent)}.`);
  }
  const above = place > 0 ? siblings[place - 1] : undefined;
  if (above === undefined) return done([], `${name} has no page above it to go inside.`);
  const edit = movePageOps(board, id, above);
  if (!edit.ok) return edit;
  return done(edit.ops, `Moved ${name} under ${nameOf(tree, above)}.`);
};

/** Move a page inside another (or to the top level with `null`), last among its pages: the menu's Move into. */
export const planMoveInto = (board: BoardFile, id: BoardId, parent: BoardId | null): PagePlan => {
  const tree = pageTree(board);
  if (!tree.nodes.has(id)) return { ok: false, message: 'That page is gone.' };
  const edit = movePageOps(board, id, parent);
  if (!edit.ok) return edit;
  const name = nameOf(tree, id);
  return done(edit.ops, edit.ops.length === 0 ? `${name} is already there.` : parent === null ? `Moved ${name} to the top level.` : `Moved ${name} under ${nameOf(tree, parent)}.`);
};

// ---- adding ----

/** "Page N" with the first N no page uses (as the strip's add does). */
export const newPageTitle = (tree: PageTree): string => {
  const titles = new Set([...tree.nodes.values()].map((node) => node.title.trim().toLowerCase()));
  let n = tree.nodes.size + 1;
  while (titles.has(`page ${n}`)) n += 1;
  return `Page ${n}`;
};
