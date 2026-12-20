// View-model of the directions rows (Phase 2 feature 11, technical design §6.3): which screens form a row, which
// viewport the row shows, how each board is named, when "Keep this one" is on offer and why it is off, the request
// Keep sends, and the room the wall reserves for a row's header and for the second line of the rail's grid.
// No DOM, so the rules are tested without one. The service decides again at every write
// (`src/service/edits/ops-screens.ts`); everything here is advice that saves the user a try.

import type { EditRequest, FileStamp } from '../../shared/api.ts';
import type { Screen, Viewport } from '../../shared/types.ts';
import { emptyRowGroups, wallRowPlans, type DirectionPlan, type DirectionRowPlan, type WallPlan } from '../../shared/wall-rows.ts';
import { DIRECTION_HEAD_ROOM, DIRECTION_LINE_ROOM, spaceGroupRows, type SpacedLayout, type WallLayout } from '../../shared/wall-spacing.ts';
import { screensBlock, type ScreenGate } from './screens-model.ts';

// ---- The rows ----

// The row plan lives in `src/shared/wall-rows.ts` (the check's wall picture plans the same rows); these names stay here so
// every importer keeps working.
export { pickViewport, planDirections, rowViewports, type DirectionPlan, type DirectionRowPlan } from '../../shared/wall-rows.ts';

// The wall rows and the room above grouped rows live in `src/shared/wall-spacing.ts` (the service pictures the wall the same
// way); these names stay here so every importer keeps working.
export {
  DIRECTION_HEAD_ROOM,
  DIRECTION_HEAD_ROOM_RAIL,
  DIRECTION_LINE_ROOM,
  headRoomFor,
  PAUSED_LINE_ROOM,
  PAUSED_LINE_ROOM_RAIL,
  spaceGroupRows,
  wallRows,
  type SpacedLayout,
} from '../../shared/wall-spacing.ts';

/** A plan with no flow and no row group in it: what a direction-only caller passes where a `WallPlan` is wanted. */
export const directionsOnly = (directions: DirectionPlan): WallPlan => ({ directions, flows: { rows: new Map(), stepOf: new Map(), paused: new Map() }, rowGroups: emptyRowGroups() });

/** The id a wall row goes by: a direction row's original, a flow's first step, a row group's first member, or the screen. */
export const rowIdOf = (entry: ReturnType<typeof wallRowPlans>[number]): string => {
  if (entry.kind === 'screen') return entry.screen.id;
  if (entry.kind === 'directions') return entry.row.root.id;
  if (entry.kind === 'row') return entry.row.members[0]?.id ?? '';
  return entry.row.steps[0]?.id ?? '';
};

/** The rail lays a group out as a 2×2 grid so every direction is on screen at once; the full-screen page keeps one row. */
export const directionColumns = (compact: boolean): number | undefined => (compact ? 2 : undefined);

// ---- Names ----

/** "Pricing · 3 directions", "Pricing · 1 direction". */
export const rowTitle = (title: string, count: number): string => `${title} · ${count} ${count === 1 ? 'direction' : 'directions'}`;

export type DirectionBoardLabel = { name: string; detail: string; full: string };

/** The label of a board in a row: "Current" with its viewport, or the direction's letter with the agent's short name. */
export const boardLabel = (screen: Screen, viewport: Viewport): DirectionBoardLabel => {
  if (screen.direction === undefined) {
    const detail = `${viewport.label} ${viewport.width}×${viewport.height}`;
    return { name: 'Current', detail, full: `Current · ${detail}` };
  }
  const { letter, name } = screen.direction;
  return { name: letter, detail: name, full: `${letter} · ${name}` };
};

/** What a screen reader hears for a board's Keep button: the visible words first, then which board. */
export const keepLabel = (screen: Screen, originalTitle: string): string =>
  screen.direction === undefined ? `Keep this one: the current ${originalTitle}` : `Keep this one: direction ${screen.direction.letter}, ${screen.direction.name}`;

// ---- Keep this one ----

export const KEEP_NOT_WRITTEN_REASON = 'Not written yet.';

export type KeepInput = ScreenGate & {
  /** Edit mode (Play uses the design like a prototype). */
  editing: boolean;
  /** A screen action is running. */
  busy: boolean;
  /** The board's file is on disk. */
  written: boolean;
};

export type KeepState = {
  /** Drawn at all: Edit mode, the current design. An old version keeps the row's layout and hides the buttons. */
  shown: boolean;
  disabled: boolean;
  /** Why it is off, as a sentence (null while it is on, or off only because a request is running). */
  reason: string | null;
};

export const keepState = (input: KeepInput): KeepState => {
  if (input.viewing || !input.editing) return { shown: false, disabled: true, reason: null };
  const block = screensBlock(input);
  if (block !== null) return { shown: true, disabled: true, reason: block };
  if (!input.written) return { shown: true, disabled: true, reason: KEEP_NOT_WRITTEN_REASON };
  return { shown: true, disabled: input.busy, reason: null };
};

/** Try 3 directions is off while the screen is a row's original or one of its directions (§6.3). Null when it is on offer. */
export const directionsOffReason = (screenId: string, plan: DirectionPlan, titleOf: (id: string) => string): string | null => {
  if (plan.rows.has(screenId)) return 'This screen already has directions. Keep one first.';
  const original = plan.memberOf.get(screenId);
  return original === undefined ? null : `This is a direction of ${titleOf(original)}. Keep one first.`;
};

/** What the file looked like to the wall: size and mtime, or null when it is not there. */
export type ScreenFileStatus = { exists: boolean; size: number; mtime: FileStamp['mtime'] };

export const stampOfFile = (status: ScreenFileStatus | undefined): FileStamp | null => (status !== undefined && status.exists ? { size: status.size, mtime: status.mtime } : null);

/** The request for "Keep this one": `files` names the original and every direction with what the wall shows of it (§6.2). */
export const keepRequest = (input: { stamp: string; row: DirectionRowPlan; keep: string; files: Readonly<Record<string, ScreenFileStatus>> }): Extract<EditRequest, { op: 'keep-direction' }> => ({
  op: 'keep-direction',
  screens: input.stamp,
  of: input.row.root.id,
  keep: input.keep,
  files: [input.row.root, ...input.row.members].map((screen) => ({ id: screen.id, file: stampOfFile(input.files[screen.id]) })),
});

/** The notice's title: the service's label and its detail as one sentence ("Kept B for Pricing. The others are in the trash."). */
export const keptNotice = (edit: { id: string; label: string; detail?: string; undoable: boolean }): { id: string; label: string; undoable: boolean } => ({
  id: edit.id,
  label: edit.detail ? `${edit.label}. ${edit.detail}` : edit.label,
  undoable: edit.undoable,
});

// ---- Moving a row ----

/**
 * The screen list with a row dropped into gap `gap` of the visible rows (`rowIds`, top to bottom; 0 = above the first). A row that
 * has directions takes them along (`moving` is the original and its directions): they follow it, so the list stays one row's
 * entries together. Screens that have no row (a viewport subset the wall hides) keep their places. Null when nothing would change.
 */
export const moveRowToGap = (order: readonly string[], rowIds: readonly string[], movedId: string, moving: ReadonlySet<string>, gap: number): string[] | null => {
  const at = rowIds.indexOf(movedId);
  if (at < 0 || gap < 0 || gap > rowIds.length || gap === at || gap === at + 1) return null;
  const rest = order.filter((id) => !moving.has(id));
  const taken = order.filter((id) => moving.has(id) && id !== movedId);
  // The row that will sit right below the dropped one (the moved row itself does not count).
  const below = rowIds.slice(gap).find((id) => id !== movedId);
  const index = below === undefined ? rest.length : rest.indexOf(below);
  if (index < 0 || !order.includes(movedId)) return null;
  const next = [...rest.slice(0, index), movedId, ...taken, ...rest.slice(index)];
  return next.every((id, position) => id === order[position]) ? null : next;
};

// ---- The viewport a row is shown at, kept per design ----

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);

/** `directionViewport` of the saved view settings: an object of original id → viewport id; anything else is dropped. */
export const readDirectionViewports = (raw: unknown): Record<string, string> => {
  if (!isRecord(raw)) return {};
  const out: Record<string, string> = {};
  for (const [of, id] of Object.entries(raw)) if (typeof id === 'string') out[of] = id;
  return out;
};

/** `spaceGroupRows` for a wall of direction rows only (its output is unchanged by flows; the tests pin it). */
export const spaceDirectionRows = (layout: WallLayout, plan: DirectionPlan, headRoom: number = DIRECTION_HEAD_ROOM, lineRoom: number = DIRECTION_LINE_ROOM): SpacedLayout =>
  spaceGroupRows(layout, directionsOnly(plan), headRoom, lineRoom);
