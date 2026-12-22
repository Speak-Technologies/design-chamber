// Phase 4 WP-C3 walls in the visual harness and the guest tests: op `wall` on the in-memory fake, with
// the service's shared rules (src/shared/walls.ts names, ids and caps, layout.json patches, groups that
// move whole). It mirrors what the UI sees from `src/service/edits/ops-walls.ts`: the same sentences for
// the refusals a user can reach, the layout.json writes, the copies of a duplicate and the trash of a
// delete. It does not re-implement containment, links or the undo steps (the fake keeps whole snapshots).

import { applyLayoutPatch, LAYOUT_FILE, parseLayoutText, serializeLayout, type CheckedOp, type LayoutJson } from '../../shared/layout-json.ts';
import { SCREEN_ID_PATTERN, SCREENS_MAX, SCREENS_PER_WALL_MAX, WALL_NAME_MAX, WALLS_MAX } from '../../shared/limits.ts';
import { freeCopyId, SCREEN_LIST_STALE_MESSAGE, SCREENS_CAP_MESSAGE } from '../../shared/screen-ops.ts';
import { FLOW_NAME_MAX } from '../../shared/limits.ts';
import { flowKeyOf, screenFileOf } from '../../shared/design-json.ts';
import type { HandEdit, HandEditBase, JsonObject, Screen } from '../../shared/types.ts';
import { unitsOf } from '../../shared/wall-place.ts';
import { NO_CHOICES, planWall, rowScreenIdsOf } from '../../shared/wall-rows.ts';
import { DEFAULT_WALL, newWallId, parseWallName, resolveWalls, wallMembers, wallNameTaken, type WallsResolution } from '../../shared/walls.ts';
import type { FakeDesign } from '../fake-services.ts';
import type { FakeLane } from './lane.ts';

type Body = HandEdit extends infer T ? (T extends HandEdit ? Omit<T, keyof HandEditBase> : never) : never;

export type FakeWallPlan = {
  label: string;
  ledger: Body;
  created?: { id: string; title: string };
  files: Record<string, string | null>;
  screens?: Screen[];
  touched: string[];
  stamps: { file?: string; screens?: string };
};

// The service's sentences (src/service/edits/ops-walls.ts), kept word for word.
const STALE = 'The walls changed while you were working. Nothing was changed.';
const BAD = "Design Chamber couldn't read that change to the walls. Nothing was saved.";
const NAME = `A wall name is 1 to ${WALL_NAME_MAX} characters on one line.`;
const CAP = `A canvas holds up to ${WALLS_MAX} walls.`;
const LAST = "A canvas keeps at least one wall, so this one can't be deleted.";
const TOO_FULL = `A wall holds up to ${SCREENS_PER_WALL_MAX} screens, so this wall can't be copied whole. Move some screens to another wall first.`;
const UNREADABLE = "Your arrangement couldn't be read, so the walls can't be changed. Start a new arrangement first; the old one stays in Versions.";
const taken = (name: string): string => `There's already a wall called ${name}. Choose another name.`;
const full = (wall: string, count: number): string => `${wall} holds up to ${SCREENS_PER_WALL_MAX} screens, so ${count === 1 ? 'this screen' : `these ${count} screens`} can't move there.`;

type Obj = Record<string, unknown>;
const isObj = (value: unknown): value is Obj => typeof value === 'object' && value !== null && !Array.isArray(value);
const plural = (count: number, one: string): string => `${count} ${one}${count === 1 ? '' : 's'}`;

/**
 * Plan op `wall` on the fake. `screensStamp` is the fake's own stamp of the screen list (what the detail
 * answered); delete and duplicate need it and the layout.json hash (`base`) to match, like the service.
 */
export const planFakeWall = (entry: FakeDesign, body: Obj, hash: (text: string) => string, fail: FakeLane['fail'], screensStamp: string): FakeWallPlan => {
  if (entry.design.kind !== 'canvas') return fail('invalid', 'Only a canvas has walls.');
  const action = body.action;
  if (!isObj(action) || typeof action.kind !== 'string') return fail('bad-request', BAD);
  const nameOf = (value: unknown): string => parseWallName(value) ?? fail('bad-request', NAME);
  const idOf = (value: unknown): string => (typeof value === 'string' && SCREEN_ID_PATTERN.test(value) ? value : fail('bad-request', BAD));

  const text = entry.files[LAYOUT_FILE];
  let raw: JsonObject | null = null;
  let layout: LayoutJson | null = null;
  if (text !== undefined) {
    const parsed = parseLayoutText(text);
    if (parsed.state !== 'ok') return fail('conflict', UNREADABLE);
    raw = parsed.raw;
    layout = parsed.layout;
  }
  const base = text === undefined ? null : hash(text);
  const design = entry.design;
  const walls: WallsResolution = resolveWalls(design, layout);
  const wallById = (id: string) => walls.walls.find((one) => one.id === id) ?? fail('stale', STALE);
  const usedIds = new Set([DEFAULT_WALL.id, ...walls.walls.map((one) => one.id), ...(design.walls ?? []).map((one) => one.id), ...design.screens.flatMap((one) => (one.wall ? [one.wall] : [])), ...(layout?.walls?.removed ?? [])]);
  const ops: CheckedOp[] = [];
  const keepMain = (): void => {
    const first = walls.walls[0];
    if (walls.walls.length === 1 && first?.source === 'default') ops.push({ target: { at: 'walls.added', id: first.id }, value: { id: first.id, name: DEFAULT_WALL.name } });
  };
  const exact = (): void => {
    if (body.base !== base) fail('stale', STALE);
    if (body.screens !== screensStamp) fail('stale', SCREEN_LIST_STALE_MESSAGE);
  };
  const done = (plan: Omit<FakeWallPlan, 'files' | 'touched' | 'stamps'>, files: Record<string, string | null> = {}): FakeWallPlan => {
    const out: Record<string, string | null> = { ...files };
    if (ops.length > 0) out[LAYOUT_FILE] = serializeLayout(applyLayoutPatch(raw, ops).raw);
    const written = out[LAYOUT_FILE];
    return { ...plan, files: out, touched: Object.keys(out), stamps: typeof written === 'string' ? { file: hash(written) } : {} };
  };

  switch (action.kind) {
    case 'add': {
      const name = nameOf(action.name);
      if (wallNameTaken(walls, name)) return fail('invalid', taken(name));
      if (walls.walls.length >= WALLS_MAX) return fail('invalid', CAP);
      const id = newWallId(name, usedIds);
      keepMain();
      ops.push({ target: { at: 'walls.added', id }, value: { id, name } });
      return done({ label: `Added the wall "${name}"`, ledger: { kind: 'wall', action: 'add', name, count: 0 }, created: { id, title: name } });
    }
    case 'rename': {
      const wall = wallById(idOf(action.wall));
      const name = nameOf(action.name);
      if (wall.name !== name && wallNameTaken(walls, name, wall.id)) return fail('invalid', taken(name));
      if (wall.name !== name) ops.push({ target: { at: 'walls.names', id: wall.id }, value: name });
      return done({ label: `Renamed "${wall.name}" to "${name}"`, ledger: { kind: 'wall', action: 'rename', name, count: 0 } });
    }
    case 'reorder': {
      const order = Array.isArray(action.order) ? action.order.map(idOf) : fail('bad-request', BAD);
      const ids = walls.walls.map((one) => one.id);
      if (new Set(order).size !== order.length || order.length !== ids.length || !order.every((id) => ids.includes(id))) return fail('stale', STALE);
      if (!order.every((id, index) => ids[index] === id)) ops.push({ target: { at: 'walls.order' }, value: order });
      return done({ label: 'Walls reordered', ledger: { kind: 'wall', action: 'move', name: walls.walls[0]?.name ?? 'Main', count: 0 } });
    }
    case 'move': {
      const to = wallById(idOf(action.to));
      const asked = Array.isArray(action.screens) ? action.screens.map(idOf) : fail('bad-request', BAD);
      if (!asked.every((id) => design.screens.some((one) => one.id === id))) return fail('stale', STALE);
      const plan = planWall(design.screens, design.viewports, NO_CHOICES);
      const unitOf = unitsOf(plan);
      const wanted = new Set(asked.flatMap((id) => rowScreenIdsOf(plan, unitOf.get(id) ?? id)));
      const moving = design.screens.filter((one) => wanted.has(one.id) && walls.wallOf.get(one.id) !== to.id).map((one) => one.id);
      if (wallMembers(design.screens, walls, to.id).length + moving.length > SCREENS_PER_WALL_MAX) return fail('invalid', full(to.name, moving.length));
      for (const id of moving) ops.push({ target: { at: 'screenWall', id }, value: to.id });
      return done({ label: `Moved ${plural(moving.length, 'screen')} to "${to.name}"`, ledger: { kind: 'wall', action: 'move', name: to.name, count: moving.length } });
    }
    case 'delete': {
      exact();
      const wall = wallById(idOf(action.wall));
      if (action.screens !== 'trash' && action.screens !== 'move') return fail('bad-request', BAD);
      if (walls.walls.length <= 1) return fail('invalid', LAST);
      const dest = walls.walls.find((one) => one.id !== wall.id) ?? wall;
      const members = wallMembers(design.screens, walls, wall.id).map((one) => one.id);
      if ((layout?.walls?.added ?? []).some((one) => one.id === wall.id)) ops.push({ target: { at: 'walls.added', id: wall.id }, value: undefined });
      if (wall.source === 'agent') ops.push({ target: { at: 'walls.removed' }, value: [...(layout?.walls?.removed ?? []), wall.id] });
      if (action.screens === 'move') {
        // As the service: the wall the screens land on holds up to SCREENS_PER_WALL_MAX.
        if (members.length > 0 && wallMembers(design.screens, walls, dest.id).length + members.length > SCREENS_PER_WALL_MAX) return fail('invalid', full(dest.name, members.length));
        for (const id of members) ops.push({ target: { at: 'screenWall', id }, value: dest.id });
        return done({ label: `Deleted "${wall.name}"; its screens are on "${dest.name}"`, ledger: { kind: 'wall', action: 'delete', name: wall.name, count: 0 } });
      }
      const gone = new Set(members);
      const files = Object.fromEntries(members.map((id) => [screenFileOf(id), null] as const));
      const left = design.screens.filter((one) => !gone.has(one.id));
      const plan = done({ label: members.length > 0 ? `Deleted "${wall.name}" and moved ${plural(members.length, 'screen')} to trash` : `Deleted "${wall.name}"`, ledger: { kind: 'wall', action: 'delete', name: wall.name, count: members.length } }, files);
      return { ...plan, screens: left, stamps: { ...plan.stamps, screens: hash(JSON.stringify(left)) } };
    }
    case 'duplicate': {
      exact();
      const source = wallById(idOf(action.wall));
      const name = nameOf(action.name);
      if (wallNameTaken(walls, name)) return fail('invalid', taken(name));
      if (walls.walls.length >= WALLS_MAX) return fail('invalid', CAP);
      const members = wallMembers(design.screens, walls, source.id);
      if (members.length > SCREENS_PER_WALL_MAX) return fail('invalid', TOO_FULL);
      if (design.screens.length + members.length > SCREENS_MAX) return fail('invalid', SCREENS_CAP_MESSAGE);
      const id = newWallId(name, usedIds);
      const ids = new Set([...design.screens.map((one) => one.id), ...Object.keys(entry.files).flatMap((rel) => (rel.startsWith('screens/') ? [rel.slice(8, -5)] : []))]);
      const copyOf = new Map<string, string>();
      for (const one of members) {
        const copy = freeCopyId(one.id, ids) ?? fail('conflict', 'There is no free name for a copy.');
        ids.add(copy);
        copyOf.set(one.id, copy);
      }
      keepMain();
      ops.push({ target: { at: 'walls.added', id }, value: { id, name } });
      ops.push({ target: { at: 'walls.order' }, value: walls.walls.flatMap((one) => (one.id === source.id ? [one.id, id] : [one.id])) });
      const copies: Screen[] = [];
      const files: Record<string, string | null> = {};
      for (const one of members) {
        const copy = copyOf.get(one.id) ?? one.id;
        ops.push({ target: { at: 'screenWall', id: copy }, value: id });
        const { wall: _wall, direction, flow, row, ...rest } = one;
        const of = direction === undefined ? undefined : copyOf.get(direction.of);
        // The copies' flows and rows get their own names, so a group never spans the two walls.
        const renamed = (mark: { name: string }): { key: string; name: string } => {
          const next = `${mark.name.slice(0, FLOW_NAME_MAX - 5).trimEnd()} copy`;
          return { key: flowKeyOf(next), name: next };
        };
        copies.push({
          ...rest,
          id: copy,
          file: screenFileOf(copy),
          ...(direction !== undefined && of !== undefined ? { direction: { ...direction, of } } : {}),
          ...(flow !== undefined ? { flow: { ...flow, ...renamed(flow) } } : {}),
          ...(row !== undefined ? { row: { ...row, ...renamed(row) } } : {}),
        });
        const bytes = entry.files[one.file];
        if (bytes !== undefined) files[screenFileOf(copy)] = bytes;
      }
      const last = Math.max(-1, ...members.map((one) => design.screens.indexOf(one)));
      const listed = [...design.screens.slice(0, last + 1), ...copies, ...design.screens.slice(last + 1)];
      const plan = done({ label: `Duplicated "${source.name}" as "${name}"`, ledger: { kind: 'wall', action: 'duplicate', name, count: members.length }, created: { id, title: name } }, files);
      return { ...plan, screens: listed, stamps: { ...plan.stamps, screens: hash(JSON.stringify(listed)) } };
    }
    default:
      return fail('bad-request', BAD);
  }
};
