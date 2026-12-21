// Align, distribute and Tidy up (requirement spec "Moving, arranging, editing": Align left, centre, right, top, middle,
// bottom; distribute horizontally and vertically; Tidy up). Pure: the selection and the page's items in, one list of
// board operations out, which the editor commits as ONE undo step.
//
// What moves: the selected items (a section or group takes everything it holds along with it; an item whose holder is
// also selected moves with the holder, not on its own). Connectors are never moved: attached ones follow their items,
// and a free end stays where it is. Locked items refuse the whole change with a sentence, as everywhere else a lock
// is a promise. An item that lands outside the section it was in leaves it, and one that lands inside a section joins
// it, exactly as a drag does (the same `opsForCommit`).

import type { BoardItem, BoardOp } from '../../../shared/board/schema.ts';
import { opsForCommit } from './commit-ops.ts';
import { roundUnit, type Box, type Frame } from './geometry.ts';
import type { SelectCommit } from './select-tool.ts';
import { tidyMoves, type Move } from './tidy.ts';
import { withDescendants, type ItemTable } from './view-items.ts';

export type AlignKind = 'left' | 'center' | 'right' | 'top' | 'middle' | 'bottom';
export type ArrangeKind = 'align-left' | 'align-center' | 'align-right' | 'align-top' | 'align-middle' | 'align-bottom' | 'distribute-x' | 'distribute-y' | 'tidy';

export type ArrangeEntry = { kind: ArrangeKind; label: string; /** Alt plus this letter, where there is a key. */ key: string | null; group: 'align' | 'distribute' | 'tidy' };

/** In menu order. The keys are the requirement spec's: Alt+A left, D right, W top, S bottom, H centres across, V centres down. */
export const ARRANGE_ENTRIES: readonly ArrangeEntry[] = Object.freeze([
  { kind: 'align-left', label: 'Align left', key: 'A', group: 'align' },
  { kind: 'align-center', label: 'Align centre', key: 'H', group: 'align' },
  { kind: 'align-right', label: 'Align right', key: 'D', group: 'align' },
  { kind: 'align-top', label: 'Align top', key: 'W', group: 'align' },
  { kind: 'align-middle', label: 'Align middle', key: 'V', group: 'align' },
  { kind: 'align-bottom', label: 'Align bottom', key: 'S', group: 'align' },
  { kind: 'distribute-x', label: 'Distribute horizontally', key: null, group: 'distribute' },
  { kind: 'distribute-y', label: 'Distribute vertically', key: null, group: 'distribute' },
  { kind: 'tidy', label: 'Tidy up', key: null, group: 'tidy' },
]);

export const arrangeEntry = (kind: ArrangeKind): ArrangeEntry => ARRANGE_ENTRIES.find((entry) => entry.kind === kind) ?? (ARRANGE_ENTRIES[0] as ArrangeEntry);

/** The entry an Alt+letter key stands for. */
export const arrangeForKey = (letter: string): ArrangeKind | null => ARRANGE_ENTRIES.find((entry) => entry.key === letter.toUpperCase())?.kind ?? null;

export const NEED_TWO_SENTENCE = 'Select 2 or more items to align them.';
export const NEED_THREE_SENTENCE = 'Select 3 or more items to space them out evenly.';
export const NEED_TIDY_SENTENCE = 'Select 2 or more items, or one section, to tidy up.';
export const LOCKED_SENTENCE = 'Some of these items are locked. Unlock them first.';
export const MIND_MAP_SENTENCE = 'A mind map tidies itself. Use Tidy up in the mind map’s own menu.';
export const NOTHING_MOVES_SENTENCE = 'Already tidy. Nothing moved.';

/** What one move is: the item that was selected, its box, and everything that travels with it. */
export type ArrangeUnit = { id: string; box: Box; ids: readonly string[] };

export type Selected = { units: ArrangeUnit[]; locked: boolean; mindMapOnly: boolean };

const isLine = (table: ItemTable, id: string): boolean => {
  const item = table.byId.get(id);
  return item === undefined || item.hit.kind === 'line' || item.type === 'connector' || item.type === 'stroke';
};

/**
 * The units the selection stands for. A selected holder's members travel with it, so a member that is selected too is
 * not a unit of its own. Connectors and strokes never are.
 */
export const unitsOf = (table: ItemTable, selection: readonly string[]): Selected => {
  const chosen = selection.filter((id) => table.byId.has(id) && !isLine(table, id));
  const set = new Set(chosen);
  const top = chosen.filter((id) => {
    let at = table.byId.get(id)?.parent ?? null;
    for (let guard = 0; at !== null && guard < 64; guard += 1) {
      if (set.has(at)) return false;
      at = table.byId.get(at)?.parent ?? null;
    }
    return true;
  });
  const units: ArrangeUnit[] = [];
  let locked = false;
  for (const id of top) {
    const item = table.byId.get(id);
    if (item === undefined) continue;
    const ids = [...withDescendants(table, [id])].filter((at) => !isLine(table, at));
    if (ids.some((at) => table.byId.get(at)?.locked === true)) locked = true;
    units.push({ id, box: { ...item.aabb }, ids });
  }
  const mindMapOnly = units.length === 1 && table.byId.get(units[0]?.id ?? '')?.type === 'mindmap';
  return { units, locked, mindMapOnly };
};

/** One section selected on its own: Tidy up arranges what it holds (the members it has directly). */
const sectionContents = (table: ItemTable, selection: readonly string[]): string[] | null => {
  if (selection.length !== 1) return null;
  const id = selection[0] ?? '';
  if (table.byId.get(id)?.type !== 'section') return null;
  const members = (table.members.get(id) ?? []).filter((at) => !isLine(table, at));
  return members.length >= 2 ? members : null;
};

// ---- the arithmetic ----

const spanOf = (units: readonly ArrangeUnit[]): Box => {
  let left = Infinity;
  let top = Infinity;
  let right = -Infinity;
  let bottom = -Infinity;
  for (const unit of units) {
    left = Math.min(left, unit.box.x);
    top = Math.min(top, unit.box.y);
    right = Math.max(right, unit.box.x + unit.box.w);
    bottom = Math.max(bottom, unit.box.y + unit.box.h);
  }
  return { x: left, y: top, w: right - left, h: bottom - top };
};

/** How far each unit moves to line up with the others. Units already in line are left out. */
export const alignMoves = (units: readonly ArrangeUnit[], kind: AlignKind): Map<string, Move> => {
  const out = new Map<string, Move>();
  if (units.length < 2) return out;
  const span = spanOf(units);
  for (const unit of units) {
    const b = unit.box;
    let dx = 0;
    let dy = 0;
    if (kind === 'left') dx = span.x - b.x;
    else if (kind === 'right') dx = span.x + span.w - (b.x + b.w);
    else if (kind === 'center') dx = span.x + span.w / 2 - (b.x + b.w / 2);
    else if (kind === 'top') dy = span.y - b.y;
    else if (kind === 'bottom') dy = span.y + span.h - (b.y + b.h);
    else dy = span.y + span.h / 2 - (b.y + b.h / 2);
    dx = roundUnit(dx);
    dy = roundUnit(dy);
    if (Math.abs(dx) >= 0.005 || Math.abs(dy) >= 0.005) out.set(unit.id, { dx, dy });
  }
  return out;
};

/**
 * Even gaps between the units along one axis: the first and the last stay where they are (the outermost edges), and
 * the ones between are spread so every gap is the same. Order is by where each starts.
 */
export const distributeMoves = (units: readonly ArrangeUnit[], axis: 'x' | 'y'): Map<string, Move> => {
  const out = new Map<string, Move>();
  if (units.length < 3) return out;
  const start = (u: ArrangeUnit): number => (axis === 'x' ? u.box.x : u.box.y);
  const size = (u: ArrangeUnit): number => (axis === 'x' ? u.box.w : u.box.h);
  const ordered = [...units].sort((a, b) => start(a) - start(b) || (axis === 'x' ? a.box.y - b.box.y : a.box.x - b.box.x));
  const first = ordered[0];
  if (first === undefined) return out;
  let end = -Infinity;
  for (const u of ordered) end = Math.max(end, start(u) + size(u));
  const total = ordered.reduce((sum, u) => sum + size(u), 0);
  const gap = (end - start(first) - total) / (ordered.length - 1);
  let at = start(first);
  for (const u of ordered) {
    const d = roundUnit(at - start(u));
    if (Math.abs(d) >= 0.005) out.set(u.id, axis === 'x' ? { dx: d, dy: 0 } : { dx: 0, dy: d });
    at += size(u) + gap;
  }
  return out;
};

// ---- availability and the plan ----

/** Why an entry can't be used for this selection, in words, or null when it can. */
export const arrangeReason = (table: ItemTable, selection: readonly string[], kind: ArrangeKind): string | null => {
  const picked = unitsOf(table, selection);
  if (picked.locked) return LOCKED_SENTENCE;
  if (kind === 'tidy') {
    if (picked.mindMapOnly) return MIND_MAP_SENTENCE;
    const members = sectionContents(table, selection);
    if (members !== null) return members.some((id) => table.byId.get(id)?.locked === true) ? LOCKED_SENTENCE : null;
    return picked.units.length >= 2 ? null : NEED_TIDY_SENTENCE;
  }
  if (kind === 'distribute-x' || kind === 'distribute-y') return picked.units.length >= 3 ? null : NEED_THREE_SENTENCE;
  return picked.units.length >= 2 ? null : NEED_TWO_SENTENCE;
};

/** The words an undo step and the screen reader get. */
export const arrangeLabel = (kind: ArrangeKind): string => arrangeEntry(kind).label;

export type ArrangePlan = { ok: true; ops: BoardOp[]; moved: number; label: string; /** Where each moved item went, for the slide. */ moves: ReadonlyMap<string, Move> } | { ok: false; message: string };

/** The operations for one arrange entry over a selection: one `set` per item that moves, nothing when it was already so. */
export const arrangePlan = (table: ItemTable, raw: ReadonlyMap<string, BoardItem>, selection: readonly string[], kind: ArrangeKind): ArrangePlan => {
  const reason = arrangeReason(table, selection, kind);
  if (reason !== null) return { ok: false, message: reason };
  const members = kind === 'tidy' ? sectionContents(table, selection) : null;
  const picked = members === null ? unitsOf(table, selection) : unitsOf(table, members);
  const moves =
    kind === 'tidy'
      ? tidyMoves(picked.units.map((unit) => ({ id: unit.id, box: unit.box })))
      : kind === 'distribute-x'
        ? distributeMoves(picked.units, 'x')
        : kind === 'distribute-y'
          ? distributeMoves(picked.units, 'y')
          : alignMoves(picked.units, kind.slice('align-'.length) as AlignKind);
  if (moves.size === 0) return { ok: true, ops: [], moved: 0, label: arrangeLabel(kind), moves };
  const frames = new Map<string, Frame>();
  const starts = new Map<string, Frame>();
  const everyMove = new Map<string, Move>();
  for (const unit of picked.units) {
    const move = moves.get(unit.id);
    if (move === undefined) continue;
    for (const id of unit.ids) {
      const item = table.byId.get(id);
      if (item === undefined) continue;
      starts.set(id, { ...item.frame });
      frames.set(id, { ...item.frame, x: roundUnit(item.frame.x + move.dx), y: roundUnit(item.frame.y + move.dy) });
      everyMove.set(id, move);
    }
  }
  // `delta: null`: each item has its own distance, and the connectors that follow are left to follow.
  const commit: SelectCommit = { kind: 'move', frames, starts, delta: null };
  const ops = opsForCommit({ commit, table, raw });
  return { ok: true, ops, moved: moves.size, label: arrangeLabel(kind), moves: everyMove };
};

/** What is said after a change: "Aligned 4 items to the left." in plain words. */
export const arrangedSentence = (kind: ArrangeKind, moved: number): string => {
  if (moved === 0) return kind === 'tidy' ? NOTHING_MOVES_SENTENCE : 'Already lined up. Nothing moved.';
  const things = moved === 1 ? '1 item' : `${moved} items`;
  switch (kind) {
    case 'align-left':
      return `Aligned ${things} to the left.`;
    case 'align-center':
      return `Centred ${things} across.`;
    case 'align-right':
      return `Aligned ${things} to the right.`;
    case 'align-top':
      return `Aligned ${things} to the top.`;
    case 'align-middle':
      return `Centred ${things} up and down.`;
    case 'align-bottom':
      return `Aligned ${things} to the bottom.`;
    case 'distribute-x':
      return `Spaced ${things} evenly across.`;
    case 'distribute-y':
      return `Spaced ${things} evenly down.`;
    case 'tidy':
      return `Tidied ${things} into a grid.`;
  }
};
