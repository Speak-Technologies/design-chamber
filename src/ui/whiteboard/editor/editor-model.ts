// The board editor's rules that need no page (WP-W1-E glue): which layout and mode a mount gets, the page list and
// the page operations, what a board with no drawing says, the ask bar's board chip and target, the undo keys, and
// which formatting changes the tools can remember. Pure, so every rule is tested in test/ui/board/editor/.
//
// Titles and item text are agent-written data: here they are only counted, trimmed and cut; the view sets them with
// `textContent`.

import type { BoardAskTarget } from '../../../shared/api.ts';
import type { Surface } from '../../../shared/artifact-types.ts';
import { applyOps, freeId } from '../../../shared/board/ops.ts';
import type { BoardFile, BoardId, BoardItem, BoardOp, BoardPage } from '../../../shared/board/schema.ts';
import { stripDisplayControls } from '../../../shared/display-text.ts';
import type { JsonObject } from '../../../shared/types.ts';
import { BOARD_ASK_IDS_MAX, BOARD_PAGE_DEPTH_MAX, BOARD_PAGES_MAX } from '../../../shared/limits.ts';
import type { Device } from '../../model/device-model.ts';
import { remintMapCopies } from '../../model/board/mindmap/edits.ts';
import type { StylePatch } from '../../model/board/tools/style.ts';
import { typeName } from '../chrome/format-model.ts';
import type { BoardLayout, ChromeMode, PageEntry } from '../chrome/port.ts';

// ---------------------------------------------------------------- layout and mode

/** The phone wins over the surface (the phone's page is the rail app laid out full screen). */
export const boardLayoutOf = (surface: 'page' | 'panel', device: Pick<Device, 'form'>): BoardLayout => (device.form === 'phone' ? 'phone' : surface === 'page' ? 'page' : 'rail');

/**
 * Every layout edits when the type's surface says so (WB §"Rail": full editing on the rail and the phone, not a view
 * only); the rail and the phone get the compact toolbar (`toolbarPlan`). A `view` surface looks only.
 */
export const chromeModeOf = (_layout: BoardLayout, mode: Surface): ChromeMode => (mode === 'edit' ? 'edit' : 'view');

/** The sentence a view-only board's Open in page leaves, since a frame can't open the full-screen page itself. */
export const OPEN_IN_PAGE_SENTENCE = 'To edit this board, open Design Chamber full screen: sidebar, Extension pages, Design Chamber.';

// ---------------------------------------------------------------- pages

const titleOf = (page: BoardPage): string => (typeof page.title === 'string' ? page.title : '');
const parentOf = (page: BoardPage): string | null => (typeof page.parent === 'string' ? page.parent : null);

/** The pages in menu order: each page followed by the pages under it, siblings in file order. A loop is cut. */
export const pageEntries = (board: BoardFile | null): PageEntry[] => {
  if (board === null) return [];
  const ids = new Set(board.pages.map((page) => page.id));
  const children = new Map<string | null, BoardPage[]>();
  for (const page of board.pages) {
    const parent = parentOf(page);
    const key = parent !== null && ids.has(parent) && parent !== page.id ? parent : null;
    children.set(key, [...(children.get(key) ?? []), page]);
  }
  const out: PageEntry[] = [];
  const seen = new Set<string>();
  const walk = (parent: string | null, depth: number): void => {
    for (const page of children.get(parent) ?? []) {
      if (seen.has(page.id)) continue;
      seen.add(page.id);
      out.push({ id: page.id, title: titleOf(page), depth: Math.min(depth, BOARD_PAGE_DEPTH_MAX - 1) });
      walk(page.id, depth + 1);
    }
  };
  walk(null, 0);
  // A page only reachable through a loop still gets a tab.
  for (const page of board.pages) if (!seen.has(page.id)) out.push({ id: page.id, title: titleOf(page), depth: 0 });
  return out;
};

/** The page to show: the one asked for while it exists, else the first in menu order, else null. */
export const pickPage = (board: BoardFile | null, wanted: string | null): string | null => {
  if (board === null) return null;
  if (wanted !== null && board.pages.some((page) => page.id === wanted)) return wanted;
  return pageEntries(board)[0]?.id ?? null;
};

export const pageById = (board: BoardFile | null, id: string | null): BoardPage | null => (board === null || id === null ? null : (board.pages.find((page) => page.id === id) ?? null));

/** Every id the board uses (pages, items and mind map topics share one space). */
export const boardTaken = (board: BoardFile | null): ((id: string) => boolean) => {
  const ids = new Set<string>();
  if (board !== null) {
    for (const page of board.pages) {
      ids.add(page.id);
      for (const item of page.items) {
        ids.add(item.id);
        if (item.type === 'mindmap') collectTopicIds(item.root, ids);
      }
    }
  }
  return (id) => ids.has(id);
};

const collectTopicIds = (root: unknown, into: Set<string>): void => {
  const stack: unknown[] = [root];
  while (stack.length > 0) {
    const topic = stack.pop();
    if (typeof topic !== 'object' || topic === null) continue;
    const record = topic as { id?: unknown; children?: unknown };
    if (typeof record.id === 'string') into.add(record.id);
    if (Array.isArray(record.children)) stack.push(...(record.children as unknown[]));
  }
};

/** A new page at the end of the menu, "Page N" with the first N no page has. Null when the board holds the most. */
export const addPageOps = (board: BoardFile): { ops: BoardOp[]; id: BoardId } | null => {
  if (board.pages.length >= BOARD_PAGES_MAX) return null;
  const id = freeId('page', boardTaken(board));
  const titles = new Set(board.pages.map((page) => titleOf(page).trim().toLowerCase()));
  let n = board.pages.length + 1;
  while (titles.has(`page ${n}`)) n += 1;
  return { ops: [{ op: 'page-add', page: { id, title: `Page ${n}`, parent: null }, index: board.pages.length }], id };
};

export const renamePageOps = (board: BoardFile, id: BoardId, title: string): BoardOp[] => {
  const page = pageById(board, id);
  return page === null || titleOf(page) === title ? [] : [{ op: 'page-set', id, props: { title } }];
};

/** Removing a page (with what is on it; one undo step brings it back). The last page stays. */
export const deletePageOps = (board: BoardFile, id: BoardId): BoardOp[] => (board.pages.length <= 1 || pageById(board, id) === null ? [] : [{ op: 'page-remove', id }]);

/** Where to go when a page is deleted: the tab before it in the menu, else the one after. */
export const pageAfterDelete = (board: BoardFile, id: BoardId): BoardId | null => {
  const entries = pageEntries(board);
  const at = entries.findIndex((entry) => entry.id === id);
  if (at < 0) return entries[0]?.id ?? null;
  return entries[at - 1]?.id ?? entries[at + 1]?.id ?? null;
};

/** One place earlier or later among the pages with the same parent (the click alternative to dragging a tab). */
export const movePageOps = (board: BoardFile, id: BoardId, direction: 'earlier' | 'later'): BoardOp[] => {
  const at = board.pages.findIndex((page) => page.id === id);
  const page = board.pages[at];
  if (page === undefined) return [];
  const parent = parentOf(page);
  const siblings = board.pages.map((entry, index) => ({ entry, index })).filter(({ entry }) => parentOf(entry) === parent);
  const mine = siblings.findIndex(({ entry }) => entry.id === id);
  const other = siblings[direction === 'earlier' ? mine - 1 : mine + 1];
  if (other === undefined) return [];
  // `page-move` takes the page out first, then puts it at `index`: the sibling's own index lands it just past it.
  return [{ op: 'page-move', id, parent, index: other.index }];
};

// ---------------------------------------------------------------- a board with no drawing

export type ScreenAction = 'retry' | 'ask-to-fix' | 'restore-last-good' | 'back';
export type StateScreen = { tone: 'info' | 'warning' | 'error'; text: string; detail: string | null; actions: readonly ScreenAction[] };

/**
 * What shows in place of the board when the doc has none (AD-9, §11): one plain sentence, what happens next, and the
 * way forward. Null while loading or when there is a board (the chrome shows its notices then).
 */
export const stateScreenOf = (state: { phase: string; message: string | null; lastGood: { n: number } | null }): StateScreen | null => {
  const message = state.message ?? '';
  switch (state.phase) {
    case 'missing':
      return { tone: 'info', text: message || "The agent hasn’t written this board yet.", detail: 'It opens here as soon as the agent writes it.', actions: ['back'] };
    case 'invalid':
      return {
        tone: 'error',
        text: message || "This board’s file can’t be read.",
        detail: state.lastGood === null ? 'Ask the agent to fix the file. The board opens here once it reads.' : `Version ${state.lastGood.n} is the last one that reads. Restoring it keeps the broken file as a version too.`,
        actions: state.lastGood === null ? ['ask-to-fix', 'back'] : ['ask-to-fix', 'restore-last-good', 'back'],
      };
    case 'too-large':
    case 'link':
      return { tone: 'error', text: message, detail: 'Ask the agent to fix the file. The board opens here once it reads.', actions: ['ask-to-fix', 'back'] };
    case 'failed':
      return { tone: 'warning', text: message || "Design Chamber couldn’t read this board.", detail: 'It tries again by itself.', actions: ['retry', 'back'] };
    default:
      return null;
  }
};

/** The message "Ask the agent to fix it" sends for a board file that does not read: the problem, and the ask. */
export const fixAskText = (problem: string | null, line: number | null): string => {
  const why = cut(problem ?? '', 240).replace(/[.\s]+$/, '');
  const where = line === null ? '' : ` (line ${line})`;
  const lead = why === '' ? "Design Chamber can’t read this whiteboard’s board.json" : why;
  return `${lead}${where}. Please fix board.json so the board opens again.`;
};

// ---------------------------------------------------------------- the item removed while it was being typed in

/** "sticky note", "mind map": the item a notice is about, in the middle of a sentence. */
export const removedItemLabel = (type: string | undefined): string => (type === undefined ? 'item' : typeName(type).toLowerCase());

/** Where an item the agent removed while it was typed in was: its page, the item as it was and its place in the order. */
export type RemovedWas = { page: BoardId; item: BoardItem; index: number };

/**
 * How Put it back lands. `moved`: its page is gone, so it goes on `page` (the one on show, else the first). `copied`:
 * the agent has since added an item with its id, so it comes back under `id`, a free one, and the agent's item is left
 * as it is.
 */
export type PutBackPlan = { ok: true; ops: BoardOp[]; page: BoardId; id: BoardId; moved: boolean; copied: boolean } | { ok: false };

/**
 * Put it back for an item the agent removed while the user typed in it: the item as it was with what was typed
 * (`kept`) written into it, as one add (one undo step). It never writes over anything the agent has done since: a page
 * that is gone puts it on the page on show, on top; an id the board uses again gives it a free one (a mind map's
 * topics too). `ok: false` when the board has no page to put it on.
 */
export const putBackPlan = (board: BoardFile | null, shown: BoardId | null, was: RemovedWas, kept: ((item: BoardItem) => BoardOp[]) | undefined): PutBackPlan => {
  if (board === null) return { ok: false };
  const moved = !board.pages.some((each) => each.id === was.page);
  const page = moved ? pickPage(board, shown) : was.page;
  if (page === null) return { ok: false };
  // The typed words go into a copy of the item first (on a board of its own), so they land with it whatever its id.
  // Safe: a board item is plain JSON read from board.json.
  const copy = JSON.parse(JSON.stringify(was.item)) as BoardItem;
  const scratch: BoardFile = { schema: 'design-chamber/board@1', pages: [{ id: was.page, title: '', items: [copy] }] };
  const written = applyOps(scratch, kept?.(copy) ?? []).board.pages[0]?.items[0] ?? copy;
  const item: Record<string, unknown> = { ...written };
  const target = board.pages.find((each) => each.id === page);
  // The section or group it sat in may be gone with its page.
  if (typeof item.in === 'string' && !(target?.items.some((each) => each.id === item.in) ?? false)) delete item.in;
  const taken = boardTaken(board);
  const copied = taken(was.item.id);
  const id = copied ? freeId(was.item.id, taken) : was.item.id;
  item.id = id;
  const index = moved ? (target?.items.length ?? 0) : Math.max(0, was.index);
  const add: BoardOp = { op: 'add', page, item: item as JsonObject, index };
  // A mind map's topic ids share the board's id space: any the board uses now gives every topic a new one.
  const remint = item.type === 'mindmap' && mapTopicsTaken(item.root, taken);
  const ops = remint ? remintMapCopies([add], (each) => taken(each) || each === id) : [add];
  return { ok: true, ops, page, id, moved, copied };
};

const mapTopicsTaken = (root: unknown, taken: (id: string) => boolean): boolean => {
  const ids = new Set<string>();
  collectTopicIds(root, ids);
  return [...ids].some(taken);
};

/** What the notices band says once Put it back landed somewhere else than it was; null when it is back as it was. */
export const putBackSentence = (label: string, plan: Extract<PutBackPlan, { ok: true }>, pageTitle: string): string | null => {
  if (plan.copied) return `The agent has added its own ${label} in its place, so yours is back as a copy.`;
  const title = stripDisplayControls(pageTitle).trim();
  if (plan.moved) return `Its page is gone, so the ${label} is back on ${title === '' ? 'this page' : cut(title, 60)}.`;
  return null;
};

/** Put it back could not land: the notice (and the words it keeps) stays. */
export const putBackFailedSentence = (label: string): string => `The ${label} couldn’t be put back. The notice stays so you can try again.`;

/** Leaving while the last save has not landed: what happens to it. */
export const LEAVE_UNSAVED_SENTENCE = 'Your last changes to the board aren’t saved yet. They’re kept on this computer and saved when you open the board again.';

// ---------------------------------------------------------------- Ask the agent

const cut = (text: string, max: number): string => {
  const flat = stripDisplayControls(text.replace(/\s+/g, ' ')).trim();
  return flat.length > max ? `${flat.slice(0, max - 1).trimEnd()}…` : flat;
};

const lower = (name: string): string => (name === '' ? name : `${name.charAt(0).toLowerCase()}${name.slice(1)}`);

/** The ask bar's chip: "3 sticky notes and 1 section on Ideas", or "What I'm looking at on Ideas" with nothing selected. */
export const boardAskChip = (items: readonly Pick<BoardItem, 'type'>[], pageTitle: string): string => {
  const page = cut(pageTitle, 40) || 'this board';
  if (items.length === 0) return `What I’m looking at on ${page}`;
  const counts = new Map<string, number>();
  for (const item of items) counts.set(item.type, (counts.get(item.type) ?? 0) + 1);
  const parts = [...counts.entries()].map(([type, n]) => `${n} ${n === 1 ? lower(typeName(type)) : typeName(type, true)}`);
  const shown = parts.length > 3 ? [...parts.slice(0, 2), `${items.length - [...counts.values()].slice(0, 2).reduce((a, b) => a + b, 0)} more items`] : parts;
  const words = shown.length === 1 ? (shown[0] ?? '') : `${shown.slice(0, -1).join(', ')} and ${shown[shown.length - 1] ?? ''}`;
  return `${words} on ${page}`;
};

/** What the ask carries: the page and the selected ids (at most `BOARD_ASK_IDS_MAX`), never their text. */
export const boardAskTarget = (pageId: string, ids: readonly string[], area?: { x: number; y: number; w: number; h: number }): BoardAskTarget => ({
  page: pageId,
  ids: [...new Set(ids)].slice(0, BOARD_ASK_IDS_MAX),
  ...(area === undefined ? {} : { area: { x: Math.round(area.x), y: Math.round(area.y), w: Math.max(1, Math.round(area.w)), h: Math.max(1, Math.round(area.h)) } }),
});

// ---------------------------------------------------------------- keys

export type EditorKeyInput = { key: string; code: string; shift: boolean; ctrl: boolean; meta: boolean; alt: boolean; mac: boolean; typing: boolean; composing: boolean };

/** Ctrl/Cmd+Z undo, Ctrl/Cmd+Shift+Z redo, and Ctrl+Y redo on Windows and Linux. Nothing while typing or composing. */
export const editorKeyAction = (input: EditorKeyInput): 'undo' | 'redo' | null => {
  if (input.typing || input.composing || input.alt) return null;
  const command = input.mac ? input.meta : input.ctrl;
  const other = input.mac ? input.ctrl : input.meta;
  if (!command || other) return null;
  const letter = /^[a-z]$/i.test(input.key) ? input.key.toLowerCase() : /^Key[A-Z]$/.test(input.code) ? input.code.slice(3).toLowerCase() : '';
  if (letter === 'z') return input.shift ? 'redo' : 'undo';
  if (letter === 'y' && !input.mac && !input.shift) return 'redo';
  return null;
};

// ---------------------------------------------------------------- formatting

const STYLE_KEYS = new Set(['color', 'size', 'font', 'align']);

/**
 * The style change a formatting row's operations make, when it is one the tools can remember for the next item
 * (one key, the same value on every item). Null for anything else; the editor then applies the operations as they are.
 */
export const stylePatchOf = (ops: readonly BoardOp[]): StylePatch | null => {
  let key: string | null = null;
  let value: unknown;
  for (const op of ops) {
    if (op.op !== 'set') return null;
    const entries = Object.entries(op.props);
    if (entries.length !== 1) return null;
    const [k, v] = entries[0] ?? ['', null];
    if (!STYLE_KEYS.has(k) || typeof v !== 'string') return null;
    if (key === null) {
      key = k;
      value = v;
    } else if (key !== k || value !== v) return null;
  }
  return key === null ? null : ({ [key]: value } as StylePatch);
};
