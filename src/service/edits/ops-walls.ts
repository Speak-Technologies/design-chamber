// Op `wall` (documentation/specs/phase-4-library-and-canvas-technical.md AD-C4): add, rename, reorder,
// duplicate and delete a canvas's walls, and move screens between them.
//
// Plans only, like every op: the pipeline runs the steps after the version first, rolls back a
// failed multi-step plan and keeps one undo record and one ledger line for the whole action.
//   - The user's walls live in layout.json (`walls.added`, `walls.names`, `walls.order`,
//     `walls.removed`, `screenWall`), written as one patch with the per-path undo guard of op
//     `layout`. A link is never written through; an unreadable layout.json is never written over.
//   - Duplicate copies every screen on the wall as a new screen (`<id>-copy`, the Phase 2 rules), its
//     file (a `create`, never over an existing file), its arranged positions, notes and board groups.
//     The copies' flows and rows get their own names, so a group never spans two walls. The caps are
//     checked before anything is planned: all or nothing.
//   - Delete moves the wall's screens to the first other wall, or moves their files to the trash and
//     takes them out of design.json (never a hard delete; Undo moves them back).
//   - Delete and duplicate act on exactly the wall the user saw: `base` (layout.json's hash) and
//     `screens` (the screen-list stamp) must both still match. Add, rename, reorder and move are per
//     key, so a second window's change does not refuse them; a retry of one that landed changes
//     nothing (the name is taken, the order is the same, the screens are already there).
// The agent's own walls stay in design.json; this op never writes the agent's `walls` or a screen's
// `wall` (a copy simply leaves `wall` out: layout.json puts it on the new wall).

import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';

import type { WallAction } from '../../shared/api.ts';
import { flowKeyOf, parseFlowName, screenFileOf } from '../../shared/design-json.ts';
import {
  applyLayoutPatch,
  LAYOUT_FILE,
  LAYOUT_TOO_LARGE_MESSAGE,
  LayoutPatchError,
  patchOf,
  readBoard,
  readNote,
  serializeLayout,
  utf8Length,
  type CheckedOp,
  type LayoutJson,
  type LayoutNote,
} from '../../shared/layout-json.ts';
import { FLOW_NAME_MAX, LAYOUT_JSON_MAX_BYTES, SCREEN_ID_PATTERN, SCREENS_MAX, SCREENS_PER_WALL_MAX, SHA256_PATTERN, WALL_NAME_MAX, WALLS_MAX } from '../../shared/limits.ts';
import { freeCopyId, listedSlots, removeRaw, SCREENS_CAP_MESSAGE } from '../../shared/screen-ops.ts';
import type { DesignJson, JsonObject, JsonValue } from '../../shared/types.ts';
import { unitsOf } from '../../shared/wall-place.ts';
import { NO_CHOICES, planWall, rowScreenIdsOf } from '../../shared/wall-rows.ts';
import { DEFAULT_WALL, newWallId, parseWallName, resolveWalls, wallMembers, wallNameTaken, type ResolvedWall, type WallsResolution } from '../../shared/walls.ts';
import { ApiError } from '../http.ts';
import { readLayoutFile } from '../layout-file.ts';
import { LINK_SENTENCE, resolvePlainTarget } from '../paths.ts';
import type { HandEditBody, OpInput, OpModule, OpPlan, PlannedStep, RequestOf } from './op-module.ts';
import { NO_COPY_NAME_MESSAGE, quoted, readScreenList, screenStemsOnDisk, type ScreenList } from './ops-screens.ts';
import { trashPlaceOf, trashStampOf } from './trash.ts';

export type WallRequest = RequestOf<'wall'>;

// ---- sentences ----

/** The pipeline's `STALE_MESSAGES.wall` (pipeline.ts imports this module). */
export const WALL_STALE_MESSAGE = 'The walls changed while you were working. Nothing was changed.';
export const WALL_NOT_CANVAS_MESSAGE = 'Only a canvas has walls.';
export const BAD_WALL_REQUEST_MESSAGE = "Design Chamber couldn't read that change to the walls. Nothing was saved.";
export const WALL_NAME_MESSAGE = `A wall name is 1 to ${WALL_NAME_MAX} characters on one line.`;
export const WALLS_CAP_MESSAGE = `A canvas holds up to ${WALLS_MAX} walls.`;
export const LAST_WALL_MESSAGE = "A canvas keeps at least one wall, so this one can't be deleted.";
export const WALL_TOO_FULL_TO_COPY_MESSAGE = `A wall holds up to ${SCREENS_PER_WALL_MAX} screens, so this wall can't be copied whole. Move some screens to another wall first.`;
export const WALL_LAYOUT_UNREADABLE_MESSAGE = "Your arrangement couldn't be read, so the walls can't be changed. Start a new arrangement first; the old one stays in Versions.";
export const wallNameTakenMessage = (name: string): string => `There's already a wall called ${quoted(name)}. Choose another name.`;
export const wallFullMessage = (wall: string, count: number): string =>
  `${quoted(wall)} holds up to ${SCREENS_PER_WALL_MAX} screens, so ${count === 1 ? 'this screen' : `these ${count} screens`} can't move there.`;

const stale = (): ApiError => new ApiError('stale', WALL_STALE_MESSAGE);
const plural = (count: number, one: string): string => `${count} ${one}${count === 1 ? '' : 's'}`;
const sha256 = (bytes: Uint8Array): string => createHash('sha256').update(bytes).digest('hex');
const codeOf = (error: unknown): string | undefined => (error as NodeJS.ErrnoException | null)?.code;

// ---- the request (checked in the route through `parseEditRequest`, strict keys) ----

type Obj = Record<string, unknown>;
const isObj = (value: unknown): value is Obj => typeof value === 'object' && value !== null && !Array.isArray(value);
const bad = (): never => {
  throw new ApiError('bad-request', BAD_WALL_REQUEST_MESSAGE);
};
const exactKeys = (value: Obj, keys: readonly string[]): boolean => {
  const own = Object.keys(value);
  return own.length === keys.length && keys.every((key) => Object.hasOwn(value, key));
};
const idOf = (value: unknown): string => (typeof value === 'string' && SCREEN_ID_PATTERN.test(value) ? value : bad());
const shaOf = (value: unknown): string => (typeof value === 'string' && SHA256_PATTERN.test(value) ? value : bad());
const nameOf = (value: unknown): string => {
  const name = parseWallName(value);
  if (name === null) throw new ApiError('bad-request', WALL_NAME_MESSAGE);
  return name;
};
const idList = (value: unknown, max: number): string[] => {
  if (!Array.isArray(value) || value.length === 0 || value.length > max) return bad();
  const ids = value.map(idOf);
  return new Set(ids).size === ids.length ? ids : bad();
};

const wallAction = (value: unknown): WallAction => {
  if (!isObj(value)) return bad();
  switch (value.kind) {
    case 'add':
      return exactKeys(value, ['kind', 'name']) ? { kind: 'add', name: nameOf(value.name) } : bad();
    case 'rename':
      return exactKeys(value, ['kind', 'wall', 'name']) ? { kind: 'rename', wall: idOf(value.wall), name: nameOf(value.name) } : bad();
    case 'reorder':
      return exactKeys(value, ['kind', 'order']) ? { kind: 'reorder', order: idList(value.order, WALLS_MAX) } : bad();
    case 'duplicate':
      return exactKeys(value, ['kind', 'wall', 'name']) ? { kind: 'duplicate', wall: idOf(value.wall), name: nameOf(value.name) } : bad();
    case 'delete':
      if (!exactKeys(value, ['kind', 'wall', 'screens']) || (value.screens !== 'trash' && value.screens !== 'move')) return bad();
      return { kind: 'delete', wall: idOf(value.wall), screens: value.screens };
    case 'move':
      return exactKeys(value, ['kind', 'screens', 'to']) ? { kind: 'move', screens: idList(value.screens, SCREENS_MAX), to: idOf(value.to) } : bad();
    default:
      return bad();
  }
};

/** Op `wall`'s body as a fresh, fully typed request, or 400 with one sentence. Rules that need the design are the plan's. */
export const parseWallRequest = (body: Obj): WallRequest => {
  if (!exactKeys(body, ['op', 'screens', 'base', 'action'])) return bad();
  return { op: 'wall', screens: shaOf(body.screens), base: body.base === null ? null : shaOf(body.base), action: wallAction(body.action) };
};

// ---- reads ----

type LayoutState = { raw: JsonObject | null; parsed: LayoutJson | null; sha: string | null };

/** layout.json now: never through a link, never an unreadable file (it is not written over). */
const readLayoutState = async (dir: string): Promise<LayoutState> => {
  const file = await readLayoutFile(dir);
  if (file.kind === 'link') throw new ApiError('invalid', LINK_SENTENCE);
  if (file.kind === 'absent') return { raw: null, parsed: null, sha: null };
  if (file.parsed.state !== 'ok') throw new ApiError('conflict', WALL_LAYOUT_UNREADABLE_MESSAGE);
  return { raw: file.parsed.raw, parsed: file.parsed.layout, sha: file.sha };
};

/** A screen file's bytes, contained and never through a link; null when it isn't written yet. */
const readScreenBytes = async (dir: string, id: string): Promise<Buffer | null> => {
  const abs = await resolvePlainTarget(dir, ['screens', `${id}.html`], { allowAbsent: true });
  try {
    return await readFile(abs);
  } catch (error) {
    if (codeOf(error) === 'ENOENT') return null;
    throw error;
  }
};

const wallById = (resolution: WallsResolution, id: string): ResolvedWall => {
  const wall = resolution.walls.find((one) => one.id === id);
  // The id is well formed (the route checked it), so a wall that isn't there was deleted meanwhile.
  if (wall === undefined) throw stale();
  return wall;
};

// ---- layout patch helpers ----

const isRecord = (value: JsonValue | undefined): value is JsonObject => typeof value === 'object' && value !== null && !Array.isArray(value);

/** The raw entries of a layout.json record (`boards`) or list (`notes`, `groups`), empty when absent or not that shape. */
const rawRecord = (raw: JsonObject | null, key: string): [string, JsonValue][] => {
  const value = raw?.[key];
  return isRecord(value) ? Object.entries(value) : [];
};
const rawList = (raw: JsonObject | null, key: string): JsonObject[] => {
  const value = raw?.[key];
  return Array.isArray(value) ? value.filter(isRecord) : [];
};

const SCREEN_PART = SCREEN_ID_PATTERN.source.slice(1, -1);
const POSITION_KEY = new RegExp(`^([ar]):(${SCREEN_PART})(@.+)?$`);
const NOTE_KEY = /^([nkl]):(.+)$/;

/** A wall with no walls named anywhere is the default "Main"; before a second wall exists it is written down, so it stays. */
const keepDefault = (resolution: WallsResolution, ops: CheckedOp[]): void => {
  const first = resolution.walls[0];
  if (resolution.walls.length === 1 && first?.source === 'default') ops.push({ target: { at: 'walls.added', id: first.id }, value: { id: first.id, name: DEFAULT_WALL.name } });
};

/** Every wall id any writer used on this canvas, so a new wall never takes over an agent wall's screens. */
const takenWallIds = (design: Pick<DesignJson, 'walls' | 'screens'>, layout: LayoutJson | null, resolution: WallsResolution): Set<string> =>
  new Set([
    DEFAULT_WALL.id,
    ...resolution.walls.map((wall) => wall.id),
    ...(design.walls ?? []).map((wall) => wall.id),
    ...design.screens.flatMap((screen) => (screen.wall === undefined ? [] : [screen.wall])),
    ...(layout?.walls?.added ?? []).map((wall) => wall.id),
    ...Object.keys(layout?.walls?.names ?? {}),
    ...(layout?.walls?.order ?? []),
    ...(layout?.walls?.removed ?? []),
  ]);

/** Stored positions of these screens (and of the grouped rows they lead) set onto wall `to`; the place on the wall is kept. */
const boardsTo = (raw: JsonObject | null, screens: ReadonlySet<string>, to: string): CheckedOp[] =>
  rawRecord(raw, 'boards').flatMap(([key, value]) => {
    const screen = POSITION_KEY.exec(key)?.[2];
    const board = readBoard(value);
    if (screen === undefined || !screens.has(screen) || board === null || board.wall === to || !isRecord(value)) return [];
    return [{ target: { at: 'boards', key }, value: { ...value, wall: to } }];
  });

/** The user's notes and board groups on wall `from`: moved onto `to`, or removed when `to` is null. */
const wallPartsTo = (raw: JsonObject | null, from: string, to: string | null): CheckedOp[] => {
  const ops: CheckedOp[] = [];
  for (const field of ['notes', 'groups'] as const) {
    for (const entry of rawList(raw, field)) {
      if (entry.wall !== from || typeof entry.id !== 'string' || !SCREEN_ID_PATTERN.test(entry.id)) continue;
      ops.push({ target: { at: field, id: entry.id }, value: to === null ? undefined : { ...entry, wall: to } });
    }
  }
  return ops;
};

/** The one layout.json step for a patch: a compare-and-swap write, a create, or nothing when the bytes would not change. */
const layoutStep = (layout: LayoutState, ops: readonly CheckedOp[]): PlannedStep | null => {
  if (ops.length === 0) return null;
  let result: ReturnType<typeof applyLayoutPatch>;
  try {
    result = applyLayoutPatch(layout.raw, ops);
  } catch (error) {
    if (error instanceof LayoutPatchError) throw new ApiError(error.kind === 'bad' ? 'bad-request' : 'too-large', error.message);
    throw error;
  }
  const text = serializeLayout(result.raw);
  if (utf8Length(text) > LAYOUT_JSON_MAX_BYTES) throw new ApiError('too-large', LAYOUT_TOO_LARGE_MESSAGE);
  const bytes = Buffer.from(text, 'utf8');
  if (layout.sha !== null && sha256(bytes) === layout.sha) return null;
  const undo = { kind: 'layout' as const, inverse: patchOf(result.inverse), wrote: patchOf(result.wrote) };
  return layout.sha === null ? { kind: 'create', rel: LAYOUT_FILE, bytes, undo } : { kind: 'write', rel: LAYOUT_FILE, expectSha: layout.sha, bytes, undo };
};

/** A screen file moved to the trash, undone by moving it back while it still hashes to the bytes moved. */
const trashStep = (slug: string, id: string, stamp: string, bytes: Buffer): PlannedStep => {
  const from = screenFileOf(id);
  const to = trashPlaceOf(slug, id, stamp);
  const sha = sha256(bytes);
  return { kind: 'move', from, to, expect: { sha }, undo: { kind: 'move', from, to, sha } };
};

/** The list step: `change` re-applied to the list the store reads (equal to this read while the stamp holds). */
const screensStep = (stamp: string, before: JsonValue[], change: (raw: JsonValue[]) => JsonValue[] | null): PlannedStep => ({
  kind: 'screens',
  expectStamp: stamp,
  mutate: (raw) => {
    const next = Array.isArray(raw) ? change(raw) : null;
    if (next === null) throw stale();
    return next;
  },
  undo: (afterStamp) => ({ kind: 'screens', before: structuredClone(before), afterStamp }),
});

type Planned = { label: string; steps: PlannedStep[]; ledger: HandEditBody; created?: { id: string; title: string } };

/** The plan, with the layout step last (after any file and list step), or no steps when nothing would change. */
const planOf = (planned: Planned, layout: LayoutState, ops: readonly CheckedOp[]): OpPlan => {
  const step = layoutStep(layout, ops);
  const steps = step === null ? planned.steps : [...planned.steps, step];
  return { label: planned.label, steps, ledger: planned.ledger, ...(planned.created ? { created: planned.created } : {}) };
};

// ---- the actions ----

type Context = { input: OpInput<WallRequest>; design: DesignJson; layout: LayoutState; resolution: WallsResolution };

const planAdd = (ctx: Context, action: Extract<WallAction, { kind: 'add' }>): OpPlan => {
  const { resolution, design, layout } = ctx;
  if (wallNameTaken(resolution, action.name)) throw new ApiError('invalid', wallNameTakenMessage(action.name));
  if (resolution.walls.length >= WALLS_MAX) throw new ApiError('invalid', WALLS_CAP_MESSAGE);
  const id = newWallId(action.name, takenWallIds(design, layout.parsed, resolution));
  const ops: CheckedOp[] = [];
  keepDefault(resolution, ops);
  ops.push({ target: { at: 'walls.added', id }, value: { id, name: action.name } });
  return planOf(
    { label: `Added the wall ${quoted(action.name)}`, steps: [], ledger: { kind: 'wall', action: 'add', name: action.name, count: 0 }, created: { id, title: action.name } },
    layout,
    ops,
  );
};

const planRename = (ctx: Context, action: Extract<WallAction, { kind: 'rename' }>): OpPlan => {
  const { resolution, layout } = ctx;
  const wall = wallById(resolution, action.wall);
  const ledger: HandEditBody = { kind: 'wall', action: 'rename', name: action.name, count: 0 };
  const label = `Renamed ${quoted(wall.name)} to ${quoted(action.name)}`;
  // A retry of a rename that landed: nothing to change.
  if (wall.name === action.name) return { label, steps: [], ledger };
  if (wallNameTaken(resolution, action.name, wall.id)) throw new ApiError('invalid', wallNameTakenMessage(action.name));
  return planOf({ label, steps: [], ledger }, layout, [{ target: { at: 'walls.names', id: wall.id }, value: action.name }]);
};

const planReorder = (ctx: Context, action: Extract<WallAction, { kind: 'reorder' }>): OpPlan => {
  const { resolution, layout } = ctx;
  const ids = resolution.walls.map((wall) => wall.id);
  // Exactly the walls there are now, each once (the route checked each id is unique).
  if (action.order.length !== ids.length || !action.order.every((id) => ids.includes(id))) throw stale();
  // HandEdit has no reorder action: the order of the walls tells the agent nothing, so `parseHandEdit`
  // drops this entry (a move of no screens) and the edit adds no ledger line.
  const ledger: HandEditBody = { kind: 'wall', action: 'move', name: resolution.walls[0]?.name ?? DEFAULT_WALL.name, count: 0 };
  if (action.order.every((id, index) => ids[index] === id)) return { label: 'Walls reordered', steps: [], ledger };
  return planOf({ label: 'Walls reordered', steps: [], ledger }, layout, [{ target: { at: 'walls.order' }, value: [...action.order] }]);
};

const planMove = (ctx: Context, action: Extract<WallAction, { kind: 'move' }>): OpPlan => {
  const { resolution, design, layout } = ctx;
  const to = wallById(resolution, action.to);
  const listed = new Set(design.screens.map((screen) => screen.id));
  // The ids are well formed (the route checked them): one that isn't listed went meanwhile.
  if (!action.screens.every((id) => listed.has(id))) throw stale();
  // A flow, a row or a direction group moves whole (AD-C4 "Groups never span walls").
  const plan = planWall(design.screens, design.viewports, NO_CHOICES);
  const unitOf = unitsOf(plan);
  const wanted = new Set(action.screens.flatMap((id) => rowScreenIdsOf(plan, unitOf.get(id) ?? id)));
  const moving = design.screens.filter((screen) => wanted.has(screen.id) && resolution.wallOf.get(screen.id) !== to.id).map((screen) => screen.id);
  const label = `Moved ${plural(moving.length, 'screen')} to ${quoted(to.name)}`;
  const ledger: HandEditBody = { kind: 'wall', action: 'move', name: to.name, count: moving.length };
  // Already there (a retry that landed): nothing to change.
  if (moving.length === 0) return { label, steps: [], ledger };
  if (wallMembers(design.screens, resolution, to.id).length + moving.length > SCREENS_PER_WALL_MAX) throw new ApiError('invalid', wallFullMessage(to.name, moving.length));
  const ops: CheckedOp[] = moving.map((id) => ({ target: { at: 'screenWall', id }, value: to.id }));
  ops.push(...boardsTo(layout.raw, new Set(moving), to.id));
  return planOf({ label, steps: [], ledger }, layout, ops);
};

/** Delete and duplicate act on exactly what the user saw: the arrangement and the screen list both unchanged. */
const readExact = async (ctx: Context): Promise<{ list: ScreenList; design: DesignJson; resolution: WallsResolution }> => {
  const { input, layout } = ctx;
  const list = await readScreenList(input.record, input.dir, input.request.screens);
  if (input.request.base !== layout.sha) throw stale();
  const design: DesignJson = { ...ctx.design, screens: list.screens };
  return { list, design, resolution: resolveWalls(design, layout.parsed) };
};

const planDelete = async (ctx: Context, action: Extract<WallAction, { kind: 'delete' }>): Promise<OpPlan> => {
  const { input, layout } = ctx;
  const { list, resolution } = await readExact(ctx);
  const wall = wallById(resolution, action.wall);
  if (resolution.walls.length <= 1) throw new ApiError('invalid', LAST_WALL_MESSAGE);
  // Never undefined: there are at least two walls.
  const dest = resolution.walls.find((one) => one.id !== wall.id) ?? wall;
  const members = wallMembers(list.screens, resolution, wall.id).map((screen) => screen.id);

  const ops: CheckedOp[] = [];
  if ((layout.parsed?.walls?.added ?? []).some((one) => one.id === wall.id)) ops.push({ target: { at: 'walls.added', id: wall.id }, value: undefined });
  if (wall.source === 'agent') {
    const removed = layout.parsed?.walls?.removed ?? [];
    if (!removed.includes(wall.id)) ops.push({ target: { at: 'walls.removed' }, value: [...removed, wall.id] });
  }
  // Moving the screens is a move like Move to wall: the wall they land on holds up to SCREENS_PER_WALL_MAX (AD-C4).
  if (action.screens === 'move' && members.length > 0 && wallMembers(list.screens, resolution, dest.id).length + members.length > SCREENS_PER_WALL_MAX) {
    throw new ApiError('invalid', wallFullMessage(dest.name, members.length));
  }
  const steps: PlannedStep[] = [];
  if (action.screens === 'move') {
    ops.push(...members.map((id): CheckedOp => ({ target: { at: 'screenWall', id }, value: dest.id })));
    ops.push(...boardsTo(layout.raw, new Set(members), dest.id));
    ops.push(...wallPartsTo(layout.raw, wall.id, dest.id));
  } else {
    // The wall's notes go with it (Undo and Versions keep them); the screens' stored positions stay, so a restored screen gets its place back (D.2).
    ops.push(...wallPartsTo(layout.raw, wall.id, null));
    const stamp = trashStampOf(input.now());
    for (const id of members) {
      const bytes = await readScreenBytes(input.dir, id);
      if (bytes !== null) steps.push(trashStep(input.slug, id, stamp, bytes));
    }
    if (members.length > 0) {
      const gone = new Set(members);
      steps.push(screensStep(input.request.screens, list.raw, (raw) => removeRaw(raw, gone)));
    }
  }
  const trashed = action.screens === 'trash' ? members.length : 0;
  const label =
    action.screens === 'move'
      ? `Deleted ${quoted(wall.name)}; its screens are on ${quoted(dest.name)}`
      : trashed > 0
        ? `Deleted ${quoted(wall.name)} and moved ${plural(trashed, 'screen')} to trash`
        : `Deleted ${quoted(wall.name)}`;
  return planOf({ label, steps, ledger: { kind: 'wall', action: 'delete', name: wall.name, count: trashed } }, layout, ops);
};

// ---- duplicate ----

/** `<name> copy`, `<name> copy 2`… cut to fit a flow or row name, the first whose key is free. */
const copyGroupName = (name: string, taken: Set<string>): string => {
  for (let n = 1; ; n += 1) {
    const suffix = n === 1 ? ' copy' : ` copy ${n}`;
    const candidate = `${name.slice(0, FLOW_NAME_MAX - suffix.length).trimEnd()}${suffix}`;
    const key = flowKeyOf(candidate);
    if (!taken.has(key)) {
      taken.add(key);
      return candidate;
    }
  }
};

/** For `field` (flow or row marks): each name the copied screens use → the copies' own new name. */
const groupRenames = (raw: readonly JsonValue[], copied: ReadonlySet<string>, field: 'flow' | 'row'): Map<string, string> => {
  const taken = new Set<string>();
  for (const entry of raw) {
    const name = isRecord(entry) ? parseFlowName(entry[field]) : null;
    if (name !== null) taken.add(flowKeyOf(name));
  }
  const renames = new Map<string, string>();
  for (const entry of raw) {
    if (!isRecord(entry) || typeof entry.id !== 'string' || !copied.has(entry.id)) continue;
    const name = parseFlowName(entry[field]);
    if (name === null || renames.has(flowKeyOf(name))) continue;
    renames.set(flowKeyOf(name), copyGroupName(name, taken));
  }
  return renames;
};

type CopyNames = { copyOf: ReadonlyMap<string, string>; flows: ReadonlyMap<string, string>; rows: ReadonlyMap<string, string> };

/**
 * A copied raw entry: new id and file, the agent's `wall` left out (layout.json puts it on the new
 * wall), a direction mark pointing at the copy of its original (dropped when the original is not
 * copied), flow and row marks renamed to the copies' own groups (an unreadable mark is not copied).
 * Every other key travels unchanged.
 */
const copyEntry = (source: JsonObject, names: CopyNames): JsonObject | null => {
  const id = typeof source.id === 'string' ? names.copyOf.get(source.id) : undefined;
  if (id === undefined) return null;
  const copy: JsonObject = { ...structuredClone(source), id, file: screenFileOf(id) };
  delete copy.wall;
  if (copy.direction !== undefined) {
    const mark = copy.direction;
    const of = isRecord(mark) && typeof mark.of === 'string' ? names.copyOf.get(mark.of) : undefined;
    if (of === undefined || !isRecord(mark)) delete copy.direction;
    else copy.direction = { ...mark, of };
  }
  for (const [field, renames] of [['flow', names.flows], ['row', names.rows]] as const) {
    const value = copy[field];
    if (value === undefined || value === null) continue;
    const name = parseFlowName(value);
    const renamed = name === null ? undefined : renames.get(flowKeyOf(name));
    if (renamed === undefined) delete copy[field];
    else copy[field] = renamed;
  }
  return copy;
};

/** The list with every copy inserted, in the wall's order, right after the wall's last screen; null when one is no longer listed. */
const withCopies = (raw: readonly JsonValue[], members: readonly string[], names: CopyNames): JsonValue[] | null => {
  const at = new Map(listedSlots(raw).map((slot) => [slot.id, slot.index] as const));
  const copies: JsonValue[] = [];
  let last = -1;
  for (const id of members) {
    const index = at.get(id);
    const entry = index === undefined ? undefined : raw[index];
    const copy = index === undefined || !isRecord(entry) ? null : copyEntry(entry, names);
    if (copy === null || index === undefined) return null;
    copies.push(copy);
    last = Math.max(last, index);
  }
  return [...raw.slice(0, last + 1), ...copies, ...raw.slice(last + 1)];
};

/**
 * The layout half of a duplicate: the new wall (after its source in the order), and the source wall's
 * arranged positions, notes and board groups copied onto it with every board key renamed. An arrow
 * or group whose end is not on the wall is not copied.
 */
const copyLayoutOps = (raw: JsonObject | null, source: string, target: string, copyOf: ReadonlyMap<string, string>, agentNoteIds: readonly string[]): CheckedOp[] => {
  const ops: CheckedOp[] = [];
  const notes = rawList(raw, 'notes').filter((note) => note.wall === source && readNote(note) !== null);
  const takenNotes = new Set([...rawList(raw, 'notes').flatMap((note) => (typeof note.id === 'string' ? [note.id.toLowerCase()] : [])), ...agentNoteIds.map((id) => id.toLowerCase())]);
  const noteIdOf = new Map<string, string>();
  for (const note of notes) {
    const id = typeof note.id === 'string' ? freeCopyId(note.id, takenNotes) : null;
    if (id === null || typeof note.id !== 'string') continue;
    takenNotes.add(id);
    noteIdOf.set(note.id, id);
  }
  const mapKey = (key: string): string | null => {
    const position = POSITION_KEY.exec(key);
    if (position !== null) {
      const copy = copyOf.get(position[2] ?? '');
      return copy === undefined ? null : `${position[1]}:${copy}${position[3] ?? ''}`;
    }
    const note = NOTE_KEY.exec(key);
    const id = note === null ? undefined : noteIdOf.get(note[2] ?? '');
    return note === null || id === undefined ? null : `${note[1]}:${id}`;
  };

  for (const [key, value] of rawRecord(raw, 'boards')) {
    const board = readBoard(value);
    const copyKey = board === null || board.wall !== source || !isRecord(value) ? null : mapKey(key);
    if (copyKey !== null && isRecord(value)) ops.push({ target: { at: 'boards', key: copyKey }, value: { ...value, wall: target } });
  }
  for (const note of notes) {
    // Safe: `notes` holds only entries `readNote` accepts.
    const read = readNote(note) as LayoutNote;
    const id = noteIdOf.get(read.id);
    if (id === undefined) continue;
    const copy: JsonObject = { ...structuredClone(note), id, wall: target };
    if (read.kind === 'section') copy.members = read.members.flatMap((member) => mapKey(member) ?? []);
    if (read.kind === 'arrow') {
      const from = mapKey(read.from);
      const to = mapKey(read.to);
      if (from === null || to === null) continue;
      copy.from = from;
      copy.to = to;
    }
    ops.push({ target: { at: 'notes', id }, value: copy });
  }
  const takenGroups = new Set(rawList(raw, 'groups').flatMap((group) => (typeof group.id === 'string' ? [group.id.toLowerCase()] : [])));
  for (const group of rawList(raw, 'groups')) {
    if (group.wall !== source || typeof group.id !== 'string' || !Array.isArray(group.members)) continue;
    const members = group.members.map((member) => (typeof member === 'string' ? mapKey(member) : null));
    const id = freeCopyId(group.id, takenGroups);
    if (id === null || members.some((member) => member === null)) continue;
    takenGroups.add(id);
    ops.push({ target: { at: 'groups', id }, value: { ...structuredClone(group), id, wall: target, members: members.flatMap((member) => member ?? []) } });
  }
  return ops;
};

const planDuplicate = async (ctx: Context, action: Extract<WallAction, { kind: 'duplicate' }>): Promise<OpPlan> => {
  const { input, layout } = ctx;
  const { list, design, resolution } = await readExact(ctx);
  const source = wallById(resolution, action.wall);
  if (wallNameTaken(resolution, action.name)) throw new ApiError('invalid', wallNameTakenMessage(action.name));
  // Every cap first: nothing is planned that could stop half way (all or nothing).
  if (resolution.walls.length >= WALLS_MAX) throw new ApiError('invalid', WALLS_CAP_MESSAGE);
  const members = wallMembers(list.screens, resolution, source.id).map((screen) => screen.id);
  if (members.length > SCREENS_PER_WALL_MAX) throw new ApiError('invalid', WALL_TOO_FULL_TO_COPY_MESSAGE);
  if (list.ids.length + members.length > SCREENS_MAX) throw new ApiError('invalid', SCREENS_CAP_MESSAGE);

  const rawIds = list.raw.flatMap((entry) => (isRecord(entry) && typeof entry.id === 'string' ? [entry.id.toLowerCase()] : []));
  const taken = new Set([...list.ids, ...rawIds, ...(await screenStemsOnDisk(input.dir))]);
  const copyOf = new Map<string, string>();
  for (const id of members) {
    const copy = freeCopyId(id, taken);
    if (copy === null) throw new ApiError('conflict', NO_COPY_NAME_MESSAGE);
    taken.add(copy);
    copyOf.set(id, copy);
  }
  const copied = new Set(members);
  const names: CopyNames = { copyOf, flows: groupRenames(list.raw, copied, 'flow'), rows: groupRenames(list.raw, copied, 'row') };
  if (withCopies(list.raw, members, names) === null) throw stale();

  const id = newWallId(action.name, takenWallIds(design, layout.parsed, resolution));
  const ops: CheckedOp[] = [];
  keepDefault(resolution, ops);
  ops.push({ target: { at: 'walls.added', id }, value: { id, name: action.name } });
  const order = resolution.walls.flatMap((wall) => (wall.id === source.id ? [wall.id, id] : [wall.id]));
  ops.push({ target: { at: 'walls.order' }, value: order });
  ops.push(...members.flatMap((screen): CheckedOp[] => {
    const copy = copyOf.get(screen);
    return copy === undefined ? [] : [{ target: { at: 'screenWall', id: copy }, value: id }];
  }));
  ops.push(...copyLayoutOps(layout.raw, source.id, id, copyOf, (design.notes ?? []).map((note) => note.id)));

  const steps: PlannedStep[] = [];
  for (const screen of members) {
    const bytes = await readScreenBytes(input.dir, screen);
    const copy = copyOf.get(screen);
    if (bytes === null || copy === undefined) continue;
    const rel = screenFileOf(copy);
    steps.push({ kind: 'create', rel, bytes, undo: { kind: 'create', file: rel, sha: sha256(bytes) } });
  }
  if (members.length > 0) steps.push(screensStep(input.request.screens, list.raw, (raw) => withCopies(raw, members, names)));
  return planOf(
    {
      label: `Duplicated ${quoted(source.name)} as ${quoted(action.name)}`,
      steps,
      ledger: { kind: 'wall', action: 'duplicate', name: action.name, count: members.length },
      created: { id, title: action.name },
    },
    layout,
    ops,
  );
};

export const wallOp: OpModule<WallRequest> = {
  async plan(input): Promise<OpPlan> {
    const { record, dir, request } = input;
    if (record.design.kind !== 'canvas') throw new ApiError('invalid', WALL_NOT_CANVAS_MESSAGE);
    const layout = await readLayoutState(dir);
    const ctx: Context = { input, design: record.design, layout, resolution: resolveWalls(record.design, layout.parsed) };
    const { action } = request;
    switch (action.kind) {
      case 'add':
        return planAdd(ctx, action);
      case 'rename':
        return planRename(ctx, action);
      case 'reorder':
        return planReorder(ctx, action);
      case 'move':
        return planMove(ctx, action);
      case 'duplicate':
        return planDuplicate(ctx, action);
      case 'delete':
        return planDelete(ctx, action);
    }
  },
};
