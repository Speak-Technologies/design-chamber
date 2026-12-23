// What an open board tells its chrome about other people's changes (whiteboard technical AD-9): the notice shapes,
// and the pure steps from a merge's diff and clashes to them. The shapes are the chrome's own (`ChromeNotice`,
// `ClashEntry` and `SaveState` in src/ui/whiteboard/chrome/port.ts) written again here because the guest lane never
// imports from the UI; a test pins the two together.
//
// Labels are board text, which the agent may have written: they are data for `textContent`, never markup.

import type { BoardDiff } from '../../shared/board/diff.ts';
import { itemKey, opEntities, pageKey, topicKey } from '../../shared/board/ops.ts';
import { isObject, own } from '../../shared/board/parse.ts';
import { indexBoard, type BoardClash, type BoardIndex } from '../../shared/board/rebase.ts';
import { runsToPlain } from '../../shared/board/rich-text.ts';
import type { BoardFile, BoardOp, EntityKey } from '../../shared/board/schema.ts';

export type DocSaveState = { kind: 'saved' } | { kind: 'saving' } | { kind: 'waiting' } | { kind: 'failed'; reason: string };

/**
 * What a clash was about. `kept`: the user removed it and someone else changed it, so it is still there.
 * `not-applied`: a change of the user's no longer fits the board (a cap, a loop of sections) and was left out.
 */
export type DocClashField = 'position' | 'size' | 'text' | 'style' | 'removed' | 'kept' | 'not-applied';
export type DocClashEntry = { id: string; label: string; fields: readonly DocClashField[] };

export type DocNotice =
  | { kind: 'agent-change'; id: string; count: number; /** How many of `count` are new. */ added?: number; pageId: string; pageTitle: string; clashes: readonly DocClashEntry[]; undoable: boolean; prunedUndo: boolean }
  | { kind: 'agent-undone'; id: string; count: number }
  | { kind: 'other-view'; id: string; clashes: readonly DocClashEntry[] }
  | { kind: 'save-failed'; id: string; reason: string }
  | { kind: 'broken-file'; id: string; reason: string; line: number | null; hasLastGood: boolean; canRestore: boolean }
  | { kind: 'newer-schema'; id: string }
  | { kind: 'info'; id: string; text: string; tone: 'info' | 'warning' };

const LABEL_MAX = 80;

/** The entities a diff touched, as undo and the view's redraw count them. */
export const diffEntities = (diff: BoardDiff): Set<EntityKey> => {
  const out = new Set<EntityKey>();
  for (const id of [...diff.pages.added, ...diff.pages.removed]) out.add(pageKey(id));
  for (const change of diff.pages.changed) out.add(pageKey(change.id));
  for (const ref of [...diff.items.added, ...diff.items.removed, ...diff.items.changed]) out.add(itemKey(ref.id));
  for (const ref of [...diff.topics.added, ...diff.topics.removed, ...diff.topics.changed]) out.add(topicKey(ref.map, ref.id));
  if (diff.board.length > 0) out.add('board');
  return out;
};

const firstLine = (text: string): string => (text.split('\n').find((line) => line.trim() !== '') ?? '').trim().slice(0, LABEL_MAX);

const TYPE_WORDS: Readonly<Record<string, string>> = Object.freeze({
  sticky: 'Sticky note',
  text: 'Text',
  shape: 'Shape',
  section: 'Section',
  group: 'Group',
  connector: 'Connector',
  mindmap: 'Mind map',
  image: 'Picture',
  video: 'Video',
  table: 'Table',
  stroke: 'Drawing',
});

/** A few words that name an item, a topic or a page to the user: its own text when it has some, else what it is. */
const labelOf = (value: unknown, fallback: string): string => {
  if (!isObject(value)) return fallback;
  for (const key of ['text', 'title', 'label']) {
    const words = firstLine(runsToPlain(own(value, key)));
    if (words !== '') return words;
  }
  if (isObject(own(value, 'root'))) {
    const words = firstLine(runsToPlain(own(own(value, 'root') as Record<string, unknown>, 'text')));
    if (words !== '') return words;
  }
  const type = own(value, 'type');
  return typeof type === 'string' ? (TYPE_WORDS[type] ?? 'Item') : fallback;
};

const FIELD_OF: Readonly<Record<string, DocClashField>> = Object.freeze({ x: 'position', y: 'position', rotation: 'position', in: 'position', w: 'size', h: 'size', text: 'text', title: 'text', label: 'text', rows: 'text' });

const fieldsOf = (clash: BoardClash): DocClashField[] => {
  if (clash.kind === 'removed' || clash.kind === 'page-removed') return ['removed'];
  if (clash.kind === 'cells') return ['text'];
  if (clash.kind === 'kept') return ['kept'];
  if (clash.kind === 'failed') return ['not-applied'];
  const out = new Set<DocClashField>();
  for (const key of clash.keys) out.add(FIELD_OF[key] ?? 'style');
  return [...out];
};

/** One clash as the notice lists it. `mine` is the board with the user's own values (before the merge), `now` after it. */
export const clashEntry = (clash: BoardClash, mine: BoardIndex, now: BoardIndex): DocClashEntry => {
  const find = (index: BoardIndex): unknown => index.items.get(clash.id)?.item ?? index.topics.get(clash.id)?.topic ?? index.pages.get(clash.id)?.page;
  const fallback = clash.entity === 'board' ? 'Board settings' : clash.entity.startsWith('page:') ? 'Page' : clash.entity.startsWith('topic:') ? 'Topic' : 'Item';
  return { id: clash.id, label: labelOf(find(now) ?? find(mine), fallback), fields: fieldsOf(clash) };
};

export const clashEntries = (clashes: readonly BoardClash[], mine: BoardFile, now: BoardFile): DocClashEntry[] => {
  if (clashes.length === 0) return [];
  const mineIndex = indexBoard(mine);
  const nowIndex = indexBoard(now);
  return clashes.map((clash) => clashEntry(clash, mineIndex, nowIndex));
};

/** The ops of `ops` that are about one of `ids` (an item, a topic, the map a topic is in, a page, or `board`). */
export const opsAbout = (ops: readonly BoardOp[], ids: ReadonlySet<string>): BoardOp[] =>
  ops.filter((op) => {
    if (op.op === 'board-set') return ids.has('board');
    if (op.op === 'topic-add' || op.op === 'topic-set' || op.op === 'topic-remove' || op.op === 'topic-move') {
      if (ids.has(op.map)) return true;
    }
    return opEntities(op).some((entity) => {
      const id = entity === 'board' ? 'board' : entity.startsWith('topic:') ? entity.slice(entity.indexOf('/') + 1) : entity.slice(entity.indexOf(':') + 1);
      return ids.has(id);
    });
  });
