// Where every board on one wall goes (documentation/specs/phase-4-library-and-canvas-technical.md
// AD-C2). One pure function over the agent layout, so the wall, the rail, the check's picture, the
// whole-wall export and `design_read` all agree:
//
//   agent geometry (today's `layoutWall` → `spaceGroupRows`, as the surface lays it out)
//   + layout.json (the user's positions)            →  placeBoards  →  boxes, heads, notes
//
// Rules, in order, for each board of the agent layout:
//   1. an arranged artboard (`a:<screen>@<viewport>`) sits at its stored box; a member of a grouped
//      row arranged on its own is "pulled out" and carries a tag naming its group;
//   2. the other members of a grouped row whose `r:<rowId>` is arranged move with the row: the
//      row's stored point plus the member's offset inside the row's agent box;
//   3. everything else keeps its agent box, unless the wall has an arranged board and that box (grown
//      by half a gap) touches an arranged one: then it goes to the new lane, right of every arranged
//      and kept box, top aligned with the arranged area, stacked in agent order. A grouped row that is
//      not arranged moves as one block, so its header and boards stay together;
//   4. locks (`locks.boards`) only flag;
//   5. notes: the user's at their stored boxes; the agent's at `at`, above the board holding a
//      screen, or in a column left of the wall, unless the user edited them (`noteEdits`);
//   6. every box stays inside the world (`WORLD_HALF` each way).
// With nothing arranged and no note, every box is exactly the agent's (the tests pin it byte for byte).

import { artboardIdOf } from './bridge-protocol.ts';
import type { LayoutBoard, LayoutJson, PatchOp } from './layout-json.ts';
import { NOTE_ABOVE_GAP, WALL_GAP, WORLD_HALF } from './limits.ts';
import type { AgentNote, NoteSize, StickyColor } from './types.ts';
import type { WallPlan } from './wall-rows.ts';

/** A box in wall px (the same shape as the wall's own `Box`). */
export type PlaceBox = { x: number; y: number; width: number; height: number };

/** One artboard of the agent layout as the surface laid it out: its label and frame together (`artboardBox`). */
export type AgentCell = { screen: string; viewport: string; box: PlaceBox };

export type PlaceInput = {
  /** The wall being placed (a `ResolvedWall` id): only layout entries on it apply. */
  wall: string;
  /** The agent layout's artboards in agent order, after `spaceGroupRows`. */
  cells: readonly AgentCell[];
  /** Each grouped row's header strip by row id (`spaceGroupRows` heads). */
  heads: ReadonlyMap<string, PlaceBox>;
  /** The plan the cells were laid out from (`planWall`): which screens form a row. */
  plan: WallPlan;
  layout: LayoutJson | null;
  /** The agent's notes on this wall (the caller filters by wall). */
  notes?: readonly AgentNote[];
};

export type BoardOrigin = 'agent' | 'arranged' | 'new-lane';

export type PlacedBoard = {
  /** `a:<screen>@<viewport>`. */
  key: string;
  screen: string;
  viewport: string;
  box: PlaceBox;
  origin: BoardOrigin;
  /** The grouped row it belongs to (its id), or null for a plain screen's board. */
  unit: string | null;
  /** A member arranged on its own: the group it still belongs to ("Checkout · step 2"). Agent text: show it as text only. */
  groupTag: string | null;
  locked: boolean;
};

export type PlacedNote =
  | { key: string; id: string; source: 'agent' | 'user'; kind: 'note' | 'sticky'; box: PlaceBox; text: string; color?: StickyColor; size?: NoteSize; edited: boolean }
  | { key: string; id: string; source: 'agent' | 'user'; kind: 'section'; box: PlaceBox; text: string; members: string[]; edited: boolean }
  | { key: string; id: string; source: 'user'; kind: 'link'; box: PlaceBox; target: string; edited: false };

export type PlacedArrow = { key: string; id: string; from: string; to: string; label?: string; shape: 'straight' | 'elbow' };

export type Placement = {
  /** Every artboard of the wall, in agent order. */
  boards: PlacedBoard[];
  /** Each grouped row's header, following its row. */
  heads: Map<string, PlaceBox>;
  /** How each grouped row was placed (by row id). */
  units: Map<string, BoardOrigin>;
  notes: PlacedNote[];
  arrows: PlacedArrow[];
  /** The union of every board, header and note; null for an empty wall. */
  bounds: PlaceBox | null;
  /** True when any board or grouped row on this wall has a stored position. */
  arrangedAny: boolean;
};

/** A note's size when the agent gives none (wall px). */
export const NOTE_DEFAULT_SIZE: Readonly<Record<AgentNote['kind'], { width: number; height: number }>> = Object.freeze({
  note: { width: 960, height: 200 },
  sticky: { width: 480, height: 480 },
  section: { width: 1600, height: 1000 },
});

/** `a:<screen>@<viewport>`: an artboard's board key. */
export const boardKeyOf = (screen: string, viewport: string): string => `a:${artboardIdOf(screen, viewport)}`;
/** `r:<rowId>`: a grouped row's key. */
export const unitKeyOf = (rowId: string): string => `r:${rowId}`;
/** `n:<id>` (note, sticky, section), `k:<id>` (arrow), `l:<id>` (link card). */
export const noteKeyOf = (kind: 'note' | 'sticky' | 'section' | 'arrow' | 'link', id: string): string => `${kind === 'arrow' ? 'k' : kind === 'link' ? 'l' : 'n'}:${id}`;

// ---- boxes ----

const union = (boxes: readonly PlaceBox[]): PlaceBox | null => {
  if (boxes.length === 0) return null;
  let left = Infinity;
  let top = Infinity;
  let right = -Infinity;
  let bottom = -Infinity;
  for (const box of boxes) {
    left = Math.min(left, box.x);
    top = Math.min(top, box.y);
    right = Math.max(right, box.x + box.width);
    bottom = Math.max(bottom, box.y + box.height);
  }
  return { x: left, y: top, width: right - left, height: bottom - top };
};

const grow = (box: PlaceBox, by: number): PlaceBox => ({ x: box.x - by, y: box.y - by, width: box.width + 2 * by, height: box.height + 2 * by });

/** Open intersection: boxes that only share an edge do not touch. */
const touches = (a: PlaceBox, b: PlaceBox): boolean => a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height;

const shift = (box: PlaceBox, dx: number, dy: number): PlaceBox => (dx === 0 && dy === 0 ? box : { x: box.x + dx, y: box.y + dy, width: box.width, height: box.height });

/** Rule 6: inside `±WORLD_HALF` (a box wider than the world starts at its left edge). */
export const clampBox = (box: PlaceBox): PlaceBox => {
  const x = Math.min(Math.max(box.x, -WORLD_HALF), Math.max(-WORLD_HALF, WORLD_HALF - box.width));
  const y = Math.min(Math.max(box.y, -WORLD_HALF), Math.max(-WORLD_HALF, WORLD_HALF - box.height));
  return x === box.x && y === box.y ? box : { x, y, width: box.width, height: box.height };
};

// ---- grouped rows ----

/** Every grouped screen → its row id (directions at the original, flows and row groups at their first screen). */
export const unitsOf = (plan: WallPlan): Map<string, string> => {
  const of = new Map<string, string>();
  for (const [rowId, row] of plan.directions.rows) {
    of.set(row.root.id, rowId);
    for (const member of row.members) of.set(member.id, rowId);
  }
  for (const [screen, rowId] of plan.flows.stepOf) of.set(screen, rowId);
  for (const [screen, rowId] of plan.rowGroups.memberOf) of.set(screen, rowId);
  return of;
};

/** The tag a member arranged on its own carries: "Checkout · step 2", "Home row", "Pricing · B", "Pricing · Current". */
export const groupTagOf = (plan: WallPlan, rowId: string, screen: string): string | null => {
  const flow = plan.flows.rows.get(rowId);
  if (flow !== undefined) {
    const at = flow.steps.findIndex((step) => step.id === screen);
    return at < 0 ? null : `${flow.name} · step ${at + 1}`;
  }
  const group = plan.rowGroups.rows.get(rowId);
  if (group !== undefined) return `${group.name} row`;
  const direction = plan.directions.rows.get(rowId);
  if (direction === undefined) return null;
  if (screen === direction.root.id) return `${direction.root.title} · Current`;
  const member = direction.members.find((one) => one.id === screen);
  return member?.direction === undefined ? null : `${direction.root.title} · ${member.direction.letter}`;
};

// ---- placement ----

const boardOn = (layout: LayoutJson | null, key: string, wall: string): LayoutBoard | null => {
  const boards = layout?.boards ?? {};
  const board = Object.hasOwn(boards, key) ? boards[key] : undefined;
  return board !== undefined && board.wall === wall ? board : null;
};

/** One thing rule 3 places as a whole: a plain screen's board, or a grouped row's boards that are not pulled out with its header. */
type Item = { cells: number[]; unit: string | null; head: boolean; box: PlaceBox };

export const placeBoards = (input: PlaceInput): Placement => {
  const { wall, cells, plan, layout } = input;
  const unitOf = unitsOf(plan);
  const locks = new Set(layout?.locks?.boards ?? []);

  const boxes: PlaceBox[] = cells.map((cell) => cell.box);
  const origins: BoardOrigin[] = cells.map(() => 'agent');
  const tags: (string | null)[] = cells.map(() => null);
  const heads = new Map<string, PlaceBox>(input.heads);
  const units = new Map<string, BoardOrigin>();
  const arranged: PlaceBox[] = [];

  // The agent box of each grouped row: its header and every one of its cells (pulled out or not), so a
  // row's offset does not change when a member is pulled out.
  const unitCells = new Map<string, number[]>();
  cells.forEach((cell, index) => {
    const rowId = unitOf.get(cell.screen);
    if (rowId === undefined) return;
    const list = unitCells.get(rowId) ?? [];
    list.push(index);
    unitCells.set(rowId, list);
  });
  const unitAgentBox = (rowId: string): PlaceBox | null => {
    const head = input.heads.get(rowId);
    return union([...(unitCells.get(rowId) ?? []).map((index) => cells[index]?.box ?? { x: 0, y: 0, width: 0, height: 0 }), ...(head === undefined ? [] : [head])]);
  };

  // Rule 1: artboards arranged on their own.
  const pulled = new Set<number>();
  cells.forEach((cell, index) => {
    const stored = boardOn(layout, boardKeyOf(cell.screen, cell.viewport), wall);
    if (stored === null) return;
    const box = clampBox({ x: stored.x, y: stored.y, width: stored.w ?? cell.box.width, height: stored.h ?? cell.box.height });
    boxes[index] = box;
    origins[index] = 'arranged';
    arranged.push(box);
    const rowId = unitOf.get(cell.screen);
    if (rowId !== undefined) {
      pulled.add(index);
      tags[index] = groupTagOf(plan, rowId, cell.screen);
    }
  });

  // Rule 2: grouped rows arranged as a unit, with their header.
  const unitDone = new Set<string>();
  for (const [rowId, members] of unitCells) {
    const stored = boardOn(layout, unitKeyOf(rowId), wall);
    const agentBox = unitAgentBox(rowId);
    if (stored === null || agentBox === null) continue;
    const dx = stored.x - agentBox.x;
    const dy = stored.y - agentBox.y;
    for (const index of members) {
      if (pulled.has(index)) continue;
      const box = clampBox(shift(cells[index]?.box ?? boxes[index] ?? agentBox, dx, dy));
      boxes[index] = box;
      origins[index] = 'arranged';
      arranged.push(box);
    }
    const head = input.heads.get(rowId);
    if (head !== undefined) {
      const box = clampBox(shift(head, dx, dy));
      heads.set(rowId, box);
      arranged.push(box);
    }
    units.set(rowId, 'arranged');
    unitDone.add(rowId);
  }

  const arrangedAny = arranged.length > 0;

  // Rule 3: the rest, as items in agent order.
  const items: Item[] = [];
  const itemOfUnit = new Map<string, Item>();
  cells.forEach((cell, index) => {
    if (origins[index] === 'arranged') return;
    const rowId = unitOf.get(cell.screen);
    if (rowId === undefined) {
      items.push({ cells: [index], unit: null, head: false, box: cell.box });
      return;
    }
    const known = itemOfUnit.get(rowId);
    if (known !== undefined) {
      known.cells.push(index);
      known.box = union([known.box, cell.box]) ?? known.box;
      return;
    }
    const head = input.heads.get(rowId);
    const item: Item = { cells: [index], unit: rowId, head: head !== undefined, box: union([cell.box, ...(head === undefined ? [] : [head])]) ?? cell.box };
    itemOfUnit.set(rowId, item);
    items.push(item);
  });
  // A grouped row whose every member is pulled out still has its header: it stays where the agent put it.
  for (const rowId of input.heads.keys()) {
    if (unitDone.has(rowId) || itemOfUnit.has(rowId)) continue;
    const head = input.heads.get(rowId);
    if (head !== undefined) items.push({ cells: [], unit: rowId, head: true, box: head });
  }

  const lane: Item[] = [];
  const kept: PlaceBox[] = [];
  for (const item of items) {
    const blocked = arrangedAny && arranged.some((box) => touches(grow(item.box, WALL_GAP / 2), box));
    if (blocked) lane.push(item);
    else kept.push(item.box);
    if (item.unit !== null) units.set(item.unit, blocked ? 'new-lane' : 'agent');
  }

  if (lane.length > 0) {
    // Right of everything arranged or kept, top aligned with the arranged area; a new column when the world ends.
    const right = union([...arranged, ...kept]);
    const top = union(arranged)?.y ?? 0;
    let x = right === null ? 0 : right.x + right.width + WALL_GAP;
    let y = top;
    let columnWidth = 0;
    for (const item of lane) {
      if (y !== top && y + item.box.height > WORLD_HALF) {
        x += columnWidth + WALL_GAP;
        y = top;
        columnWidth = 0;
      }
      const dx = x - item.box.x;
      const dy = y - item.box.y;
      for (const index of item.cells) {
        const cell = cells[index];
        if (cell === undefined) continue;
        boxes[index] = clampBox(shift(cell.box, dx, dy));
        origins[index] = 'new-lane';
      }
      const head = item.head && item.unit !== null ? input.heads.get(item.unit) : undefined;
      if (item.unit !== null && head !== undefined) heads.set(item.unit, clampBox(shift(head, dx, dy)));
      y += item.box.height + WALL_GAP;
      columnWidth = Math.max(columnWidth, item.box.width);
    }
  }

  const boards: PlacedBoard[] = cells.map((cell, index) => {
    const rowId = unitOf.get(cell.screen) ?? null;
    const key = boardKeyOf(cell.screen, cell.viewport);
    const locked = locks.has(key) || (rowId !== null && !pulled.has(index) && locks.has(unitKeyOf(rowId)));
    return { key, screen: cell.screen, viewport: cell.viewport, box: boxes[index] ?? cell.box, origin: origins[index] ?? 'agent', unit: rowId, groupTag: tags[index] ?? null, locked };
  });

  const { notes, arrows } = placeNotes(input, boards, heads, unitOf);
  const bounds = union([...boards.map((board) => board.box), ...heads.values(), ...notes.map((note) => note.box)]);
  return { boards, heads, units, notes, arrows, bounds, arrangedAny };
};

// ---- notes (rule 5) ----

const placeNotes = (input: PlaceInput, boards: readonly PlacedBoard[], heads: ReadonlyMap<string, PlaceBox>, unitOf: ReadonlyMap<string, string>): { notes: PlacedNote[]; arrows: PlacedArrow[] } => {
  const { wall, layout } = input;
  const notes: PlacedNote[] = [];
  const arrows: PlacedArrow[] = [];
  const edits = layout?.noteEdits ?? {};
  const boardBounds = union(boards.map((board) => board.box));

  /** The box of whatever holds `screen` on this wall: its grouped row (with the header) when not pulled out, else its own boards. */
  const holderOf = (screen: string): PlaceBox | null => {
    const own = boards.filter((board) => board.screen === screen);
    if (own.length === 0) return null;
    const rowId = unitOf.get(screen);
    if (rowId !== undefined && own.some((board) => board.groupTag === null)) {
      const head = heads.get(rowId);
      return union([...boards.filter((board) => board.unit === rowId && board.groupTag === null).map((board) => board.box), ...(head === undefined ? [] : [head])]);
    }
    return union(own.map((board) => board.box));
  };

  // The agent's notes with no place stack in a column left of the wall, in their order.
  let columnY = boardBounds?.y ?? 0;
  const columnRight = (boardBounds?.x ?? 0) - WALL_GAP;
  for (const note of input.notes ?? []) {
    // Own keys only: `constructor` is a valid note id, and a plain object answers it from its prototype.
    const edit = Object.hasOwn(edits, note.id) ? edits[note.id] : undefined;
    if (edit?.deleted === true) continue;
    const size = NOTE_DEFAULT_SIZE[note.kind];
    let box: PlaceBox;
    if (edit?.box !== undefined) box = { x: edit.box.x, y: edit.box.y, width: edit.box.w, height: edit.box.h };
    else if (note.at !== undefined && 'x' in note.at) box = { x: note.at.x, y: note.at.y, ...size };
    else {
      const holder = note.at !== undefined && 'above' in note.at ? holderOf(note.at.above) : null;
      if (holder !== null) box = { x: holder.x, y: holder.y - NOTE_ABOVE_GAP - size.height, ...size };
      else {
        box = { x: columnRight - size.width, y: columnY, ...size };
        columnY += size.height + WALL_GAP;
      }
    }
    const text = edit?.text ?? note.text;
    const edited = edit !== undefined;
    const key = noteKeyOf(note.kind, note.id);
    if (note.kind === 'section') notes.push({ key, id: note.id, source: 'agent', kind: 'section', box: clampBox(box), text, members: [], edited });
    else notes.push({ key, id: note.id, source: 'agent', kind: note.kind, box: clampBox(box), text, ...(note.color ? { color: note.color } : {}), ...(note.size ? { size: note.size } : {}), edited });
  }

  for (const note of layout?.notes ?? []) {
    if (note.wall !== wall) continue;
    const key = noteKeyOf(note.kind, note.id);
    if (note.kind === 'arrow') {
      arrows.push({ key, id: note.id, from: note.from, to: note.to, shape: note.shape, ...(note.label !== undefined ? { label: note.label } : {}) });
      continue;
    }
    const box = clampBox({ x: note.x, y: note.y, width: note.w, height: note.h });
    if (note.kind === 'link') notes.push({ key, id: note.id, source: 'user', kind: 'link', box, target: note.target, edited: false });
    else if (note.kind === 'section') notes.push({ key, id: note.id, source: 'user', kind: 'section', box, text: note.title, members: note.members, edited: false });
    else notes.push({ key, id: note.id, source: 'user', kind: note.kind, box, text: note.text, ...(note.color ? { color: note.color } : {}), ...(note.size ? { size: note.size } : {}), edited: false });
  }
  return { notes, arrows };
};

// ---- order and Tidy up ----

/**
 * The wall's screens in reading order (left to right, top to bottom), for Present in arranged order
 * (B-C7). Boards are read in bands: a board joins the current band while its top is above the
 * middle of the band's first board. A screen is placed by its first board in that order.
 */
export const arrangedOrder = (placement: Placement): string[] => {
  const sorted = [...placement.boards].sort((a, b) => a.box.y - b.box.y || a.box.x - b.box.x);
  const order: string[] = [];
  const seen = new Set<string>();
  let at = 0;
  while (at < sorted.length) {
    const first = sorted[at];
    if (first === undefined) break;
    const limit = first.box.y + first.box.height / 2;
    let end = at;
    while (end < sorted.length && (sorted[end]?.box.y ?? Infinity) < limit) end += 1;
    for (const board of sorted.slice(at, Math.max(end, at + 1)).sort((a, b) => a.box.x - b.box.x || a.box.y - b.box.y)) {
      if (seen.has(board.screen)) continue;
      seen.add(board.screen);
      order.push(board.screen);
    }
    at = Math.max(end, at + 1);
  }
  return order;
};

/**
 * Tidy up (AD-C2, spec "Tidy up"): the patch that puts boards on `wall` back at the agent layout by
 * removing their stored positions. With `keys`, only those boards (artboard or row keys); without, every
 * stored position on the wall, gone screens included. Locked boards stay and are counted.
 */
export const tidyPatch = (layout: LayoutJson | null, wall: string, keys?: readonly string[]): { patch: PatchOp[]; locked: number } => {
  const locks = new Set(layout?.locks?.boards ?? []);
  const wanted = keys === undefined ? null : new Set(keys);
  const patch: PatchOp[] = [];
  let locked = 0;
  for (const [key, board] of Object.entries(layout?.boards ?? {})) {
    if (board.wall !== wall || (wanted !== null && !wanted.has(key))) continue;
    if (locks.has(key)) {
      locked += 1;
      continue;
    }
    patch.push({ remove: ['boards', key] });
  }
  return { patch, locked };
};
