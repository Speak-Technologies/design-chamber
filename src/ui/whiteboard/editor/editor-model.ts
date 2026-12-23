// The board editor's rules that need no page (WP-W1-E glue): which layout and mode a mount gets, the page list and
// the page operations, what a board with no drawing says, the ask bar's board chip and target, the undo keys, and
// which formatting changes the tools can remember. Pure, so every rule is tested in test/ui/board/editor/.
//
// Titles and item text are agent-written data: here they are only counted, trimmed and cut; the view sets them with
// `textContent`.

import type { BoardAskTarget } from '../../../shared/api.ts';
import type { Surface } from '../../../shared/artifact-types.ts';
import { addChild, newTopicId } from '../../../shared/board/mindmap/tree.ts';
import { applyOps, findItem, findTopic, freeId } from '../../../shared/board/ops.ts';
import type { BoardFile, BoardId, BoardItem, BoardOp, BoardPage, RichText } from '../../../shared/board/schema.ts';
import { stripDisplayControls } from '../../../shared/display-text.ts';
import type { JsonObject } from '../../../shared/types.ts';
import { BOARD_FULL_SENTENCE, boardRoomSentence } from '../../../guest/whiteboard/clipboard.ts';
import { BOARD_ASK_IDS_MAX, BOARD_ITEMS_MAX, BOARD_PAGE_DEPTH_MAX, BOARD_PAGES_MAX } from '../../../shared/limits.ts';
import type { Device } from '../../model/device-model.ts';
import { damagedFile } from '../chrome/notice-model.ts';
import { remintMapCopies } from '../../model/board/mindmap/edits.ts';
import type { StylePatch } from '../../model/board/tools/style.ts';
import { typeName } from '../chrome/format-model.ts';
import type { BoardLayout, ChromeMode, ChromeNotice, PageEntry } from '../chrome/port.ts';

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
    case 'invalid': {
      const damaged = damagedFile(message);
      return {
        tone: 'error',
        text: damaged !== null ? `The board file is damaged${damaged.line === null ? '' : ` (line ${damaged.line})`}, so it can’t be opened.` : message || "This board’s file can’t be read.",
        detail: state.lastGood === null ? 'Ask the agent to fix the file. The board opens here once it reads.' : `Version ${state.lastGood.n} is the last one that reads. Restoring it keeps the broken file as a version too.`,
        actions: state.lastGood === null ? ['ask-to-fix', 'back'] : ['ask-to-fix', 'restore-last-good', 'back'],
      };
    }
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
 * How Put it back lands. `moved`: its page is gone, so it goes on `page` (the one on show, else the first); for a
 * topic, its parent is gone, so it goes on the map's main topic. `copied`: the agent has since added an item with its
 * id, so it comes back under `id`, a free one, and the agent's item is left as it is. `id` is the item to select (a
 * topic's map). A plan that cannot land carries the sentence to say; the notice and the words stay.
 */
export type PutBackPlan = { ok: true; ops: BoardOp[]; page: BoardId; id: BoardId; moved: boolean; copied: boolean; topic?: true } | { ok: false; message: string };

/** How many items and mind map topics the board holds (they share the cap of `BOARD_ITEMS_MAX`). */
export const boardCount = (board: BoardFile): number => {
  let count = 0;
  for (const page of board.pages) {
    for (const item of page.items) {
      count += 1;
      if (item.type === 'mindmap') count += topicCount(item.root);
    }
  }
  return count;
};

export { BOARD_FULL_SENTENCE };

/**
 * Why `ops` can't go on `board`: an add (an item, a mind map with its topics, a topic) that takes the board past
 * `BOARD_ITEMS_MAX`, counted in order as the ops apply (a delete before an add makes room). The ops would be skipped
 * without a word, so the editor says this instead and changes nothing. `null` when they fit or add nothing.
 */
export const capRefusal = (board: BoardFile | null, ops: readonly BoardOp[]): string | null => {
  if (board === null) return null;
  const start = boardCount(board);
  let count = start;
  for (const op of ops) {
    if (op.op === 'add') count += 1 + (op.item.type === 'mindmap' ? topicCount(op.item.root) : 0);
    else if (op.op === 'topic-add') count += topicCount(op.topic);
    else if (op.op === 'remove') {
      const found = findItem(board, op.id);
      if (found !== null) count -= 1 + (found.item.type === 'mindmap' ? topicCount(found.item.root) : 0);
    } else continue;
    if (count > BOARD_ITEMS_MAX) return boardRoomSentence(BOARD_ITEMS_MAX - start, 'added');
  }
  return null;
};

const topicCount = (root: unknown): number => {
  const ids = new Set<string>();
  collectTopicIds(root, ids);
  return ids.size;
};

/**
 * Put it back for an item the agent removed while the user typed in it: the item as it was with what was typed
 * (`kept`) written into it, as one add (one undo step). It never writes over anything the agent has done since: a page
 * that is gone puts it on the page on show, on top; an id the board uses again gives it a free one (a mind map's
 * topics too). It fails with a sentence when the board has no page to put it on or no room for it.
 */
export const putBackPlan = (board: BoardFile | null, shown: BoardId | null, was: RemovedWas, kept: ((item: BoardItem) => BoardOp[]) | undefined): PutBackPlan => {
  const label = removedItemLabel(was.item.type);
  if (board === null) return { ok: false, message: putBackFailedSentence(label) };
  const moved = !board.pages.some((each) => each.id === was.page);
  const page = moved ? pickPage(board, shown) : was.page;
  if (page === null) return { ok: false, message: putBackFailedSentence(label) };
  // An add past the cap is skipped without a word, so the room is checked here and said.
  const needs = 1 + (was.item.type === 'mindmap' ? topicCount(was.item.root) : 0);
  if (boardCount(board) + needs > BOARD_ITEMS_MAX) return { ok: false, message: putBackFullSentence(label) };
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

/** A topic the agent removed while the user typed in it (its map is still on the board): where it was and the words. */
export type TopicWas = { map: BoardId; id: BoardId; parent: BoardId; index: number; text: RichText };

/**
 * Put it back for a topic the agent removed while the user typed in it: a new topic with the typed words under its
 * old parent at its old place, or on the map's main topic when the parent is gone too (or is now too deep), as one
 * op. An id the board uses again gives it a free one. It fails with a sentence when the map is gone or has no room.
 */
export const putBackTopicPlan = (board: BoardFile | null, was: TopicWas): PutBackPlan => {
  const found = board === null ? null : findItem(board, was.map);
  if (board === null || found === null || found.item.type !== 'mindmap') return { ok: false, message: TOPIC_MAP_GONE_SENTENCE };
  const root = found.item.root as { id?: unknown } | null | undefined;
  const rootId = typeof root === 'object' && root !== null && typeof root.id === 'string' ? root.id : null;
  if (rootId === null) return { ok: false, message: TOPIC_MAP_GONE_SENTENCE };
  if (boardCount(board) + 1 > BOARD_ITEMS_MAX) return { ok: false, message: putBackFullSentence('topic') };
  const taken = boardTaken(board);
  const id = taken(was.id) ? newTopicId(taken) : was.id;
  const ref = { id: was.map, root: found.item.root };
  const under = findTopic(found.item.root, was.parent) !== null ? addChild(ref, was.parent, id, was.text) : null;
  const moved = under === null || !under.ok;
  const edit = under !== null && under.ok ? under : addChild(ref, rootId, id, was.text);
  if (!edit.ok) return { ok: false, message: `${edit.message} The notice stays with what you typed.` };
  // Under its old parent it goes back to its old place (a collapsed parent opens, so the topic is seen).
  const ops = edit.ops.map((op) => (op.op === 'topic-add' && !moved ? { ...op, index: Math.max(0, was.index) } : op));
  return { ok: true, ops, page: found.page.id, id: was.map, moved, copied: false, topic: true };
};

const TOPIC_MAP_GONE_SENTENCE = 'Its mind map is gone, so the topic can’t be put back. The notice stays with what you typed.';

/** What the notices band says once Put it back landed somewhere else than it was; null when it is back as it was. */
export const putBackSentence = (label: string, plan: Extract<PutBackPlan, { ok: true }>, pageTitle: string): string | null => {
  if (plan.topic === true) return plan.moved ? 'Its parent topic is gone, so the topic is back on the map’s main topic.' : null;
  if (plan.copied) return `The agent has added its own ${label} in its place, so yours is back as a copy.`;
  const title = stripDisplayControls(pageTitle).trim();
  if (plan.moved) return `Its page is gone, so the ${label} is back on ${title === '' ? 'this page' : cut(title, 60)}.`;
  return null;
};

/** Put it back could not land: the notice (and the words it keeps) stays. */
export const putBackFailedSentence = (label: string): string => `The ${label} couldn’t be put back. The notice stays so you can try again.`;

/** Put it back on a board that holds the most it can. */
export const putBackFullSentence = (label: string): string =>
  `This board is full (it holds up to ${BOARD_ITEMS_MAX.toLocaleString('en-US')} items and topics), so the ${label} can’t be put back yet. Delete something, then try again. The notice stays.`;

// ---------------------------------------------------------------- the editor's own notices

/** How many passing sentences of the editor's own show at once. */
export const SAID_MAX = 2;
/** How many "removed while you were editing" notices wait at once; one more and the oldest is put back for the user. */
export const REMOVED_NOTICES_MAX = 20;

/**
 * The editor's notices with one more passing sentence: only the newest `SAID_MAX` sentences stay, and a sentence
 * with the id of one already there takes its place (a repeated failure is said once). A `removed-editing` notice
 * holds words the user typed, so a sentence never pushes one out.
 */
export const withSentence = (said: readonly ChromeNotice[], notice: ChromeNotice): ChromeNotice[] => {
  const next = [...said.filter((each) => each.id !== notice.id), notice];
  const sentences = next.filter((each) => each.kind === 'info');
  const drop = new Set(sentences.slice(0, Math.max(0, sentences.length - SAID_MAX)).map((each) => each.id));
  return next.filter((each) => !drop.has(each.id));
};

/**
 * The editor's notices with one more `removed-editing` notice. Nothing leaves on its own: `over` is the oldest such
 * notice when there are now more than `REMOVED_NOTICES_MAX`, for the editor to put back (or, failing that, to let go
 * with a sentence).
 */
export const withRemoved = (said: readonly ChromeNotice[], notice: ChromeNotice): { said: ChromeNotice[]; over: string | null } => {
  const next = [...said, notice];
  const removed = next.filter((each) => each.kind === 'removed-editing');
  return { said: next, over: removed.length > REMOVED_NOTICES_MAX ? (removed[0]?.id ?? null) : null };
};

export const withoutNotice = (said: readonly ChromeNotice[], id: string): ChromeNotice[] => said.filter((each) => each.id !== id);

/** The oldest waiting item went back on its own because too many were waiting. */
export const PUT_BACK_OVERFLOW_SENTENCE = 'Lots of removed items were waiting, so the oldest was put back with what you typed.';

/**
 * Whether the newest undo step made item `id` and nothing else: a sticky the user just made and closed with nothing
 * typed is taken back by undoing that step, never any other.
 */
export const madeOnly = (ops: readonly BoardOp[], id: BoardId): boolean => {
  const [only] = ops;
  return ops.length === 1 && only !== undefined && only.op === 'add' && only.item.id === id;
};

/**
 * The same for a topic made with Tab or Enter: the newest step added topic `id` to `map` and nothing else, bar opening
 * the folded topic it went under (`addChild` does that in the same step) and writing down branch colours.
 */
export const madeTopicOnly = (ops: readonly BoardOp[], map: BoardId, id: BoardId): boolean => {
  const adds = ops.filter((op) => op.op === 'topic-add');
  const [add] = adds;
  if (adds.length !== 1 || add === undefined || add.op !== 'topic-add' || add.map !== map || add.topic.id !== id) return false;
  return ops.every((op) => op === add || (op.op === 'topic-set' && op.map === map && Object.keys(op.props).length === 1 && (op.props.collapsed === null || typeof op.props.color === 'string')));
};

/** `ops` only name the topic the newest step (`last`) made: typing its first words is part of adding it. */
export const namesNewTopic = (last: readonly BoardOp[], ops: readonly BoardOp[]): boolean => {
  const [first] = ops;
  if (first?.op !== 'topic-set' || !madeTopicOnly(last, first.map, first.id)) return false;
  return ops.every((op) => op.op === 'topic-set' && op.map === first.map && op.id === first.id && 'text' in op.props);
};

/** Put all back: how many went back, and how many still wait (their failure is said on its own). */
export const putBackAllSentence = (back: number, left: number): string | null => {
  if (back === 0) return null;
  const done = `Put ${back} ${back === 1 ? 'item' : 'items'} back with what you typed.`;
  return left === 0 ? done : `${done} ${left} ${left === 1 ? 'item is' : 'items are'} still waiting.`;
};

/** Too many were waiting and the oldest could not go back. */
export const putBackDroppedSentence = (label: string): string => `Too many removed items were waiting and the oldest ${label} couldn’t be put back, so what you typed in it is gone.`;

/** Leaving the board: the items still waiting went back so their words are not lost. */
export const putBackOnLeaveSentence = (count: number): string =>
  count === 1 ? 'The item the agent removed while you typed in it was put back, so your words are kept.' : `The ${count} items the agent removed while you typed in them were put back, so your words are kept.`;

/** Leaving the board with words that could not be put back: said once, and the board stays open that once. */
export const LEAVE_WORDS_SENTENCE = 'What you typed can’t be put back yet, and leaving the board loses it. Make room and put it back, or leave again to go without it.';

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

/**
 * Ctrl/Cmd+Z undo, Ctrl/Cmd+Shift+Z redo, Ctrl+Y redo on Windows and Linux, and Ctrl/Cmd+Enter Present (the editor
 * starts it only with nothing selected). Nothing while typing or composing.
 */
export const editorKeyAction = (input: EditorKeyInput): 'undo' | 'redo' | 'present' | null => {
  if (input.typing || input.composing || input.alt) return null;
  const command = input.mac ? input.meta : input.ctrl;
  const other = input.mac ? input.ctrl : input.meta;
  if (!command || other) return null;
  if (input.key === 'Enter' && !input.shift) return 'present';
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
