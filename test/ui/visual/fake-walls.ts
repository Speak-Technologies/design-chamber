// Walls in the visual harness (Phase 4 C3): the `wall` edit op and its Undo, kept in memory per design and laid over the fake
// backend's detail answer (`design.walls`, each screen's `wall`, the copies a duplicate makes), so the harness can add, rename,
// reorder, copy, move and delete walls without a change to `fake-backend.ts`. The rules are the shared ones the service uses
// (`src/shared/walls.ts` names, ids and caps) with the service's own sentences; there is no layout.json here and no stamps
// (a stale refusal is a hook: `failNext`). Scenarios reach the hooks through `window.__dcFake.walls`.

import type { GuestRequest, GuestRequestResult } from '@openchamber/sdk';

import { API_ERROR_STATUS, isApiErrorCode } from '../../../src/shared/api.ts';
import { SCREENS_MAX, SCREENS_PER_WALL_MAX, WALLS_MAX } from '../../../src/shared/limits.ts';
import { freeCopyId, SCREENS_CAP_MESSAGE } from '../../../src/shared/screen-ops.ts';
import { DEFAULT_WALL, newWallId, parseWallName, resolveWalls, wallMembers, wallNameTaken } from '../../../src/shared/walls.ts';
import type { DesignJson, Screen } from '../../../src/shared/types.ts';

export type FakeWallsHooks = {
  /** Start a design with these walls (each with the screen ids on it); screens not named stay on the first. */
  seed: (slug: string, walls: Array<{ id: string; name: string; screens: string[] }>) => void;
  /** The next wall edit fails with this code and sentence. */
  failNext: (code: string, message: string) => void;
  /** Hold every wall edit this many ms before it answers (for the progress state). */
  slow: (ms: number) => void;
  /** How many wall edits were sent, and the last request body. */
  sent: () => number;
  last: () => unknown;
  /** The walls now: id, name and screen ids, in order. */
  state: (slug: string) => Array<{ id: string; name: string; screens: string[] }>;
};

type State = { home: string; walls: Array<{ id: string; name: string }>; wallOf: Map<string, string>; extra: Screen[]; removed: Set<string>; copyOf: Map<string, string> };

const json = (status: number, body: unknown): GuestRequestResult => ({ status, body: JSON.stringify(body) });
const fail = (code: string, message: string): GuestRequestResult => json(isApiErrorCode(code) ? API_ERROR_STATUS[code] : 500, { error: code, message });
const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);

const NAME = 'A wall name is 1 to 40 characters on one line.';
const taken = (name: string): string => `There’s already a wall called "${name}". Choose another name.`;
const clone = (state: State): State => ({ home: state.home, walls: state.walls.map((wall) => ({ ...wall })), wallOf: new Map(state.wallOf), extra: state.extra.map((one) => ({ ...one })), removed: new Set(state.removed), copyOf: new Map(state.copyOf) });

export const withFakeWalls = (inner: (request: GuestRequest) => Promise<GuestRequestResult>): { serviceRequest: (request: GuestRequest) => Promise<GuestRequestResult>; hooks: FakeWallsHooks } => {
  const states = new Map<string, State>();
  const undos = new Map<string, { slug: string; before: State | undefined }>();
  let seq = 0;
  let sentCount = 0;
  let lastBody: unknown = null;
  let failure: { code: string; message: string } | null = null;
  let delay = 0;

  /** The design as the overlay makes it: its screens (minus the trashed, plus the copies), each on its wall. */
  const overlay = (design: DesignJson, state: State): DesignJson => {
    const screens = [...design.screens.filter((one) => !state.removed.has(one.id)), ...state.extra].map((one) => ({ ...one, wall: state.wallOf.get(one.id) ?? state.home }));
    return { ...design, walls: state.walls, screens };
  };

  const edit = (slug: string, design: DesignJson, body: Record<string, unknown>): GuestRequestResult => {
    sentCount += 1;
    lastBody = body;
    if (failure !== null) {
      const { code, message } = failure;
      failure = null;
      return fail(code, message);
    }
    const before = states.get(slug);
    const base: State = before ? clone(before) : { home: DEFAULT_WALL.id, walls: [], wallOf: new Map(), extra: [], removed: new Set(), copyOf: new Map() };
    const resolution = resolveWalls(overlay(design, base), null);
    // Before the first change a canvas has the one wall, Main; it is written down with the change.
    if (base.walls.length === 0) {
      base.walls = resolution.walls.map((wall) => ({ id: wall.id, name: wall.name }));
      base.home = base.walls[0]?.id ?? DEFAULT_WALL.id;
    }
    const now = overlay(design, base);
    const view = resolveWalls(now, null);
    const action = isRecord(body.action) ? body.action : null;
    if (action === null || typeof action.kind !== 'string') return fail('bad-request', 'Design Chamber couldn’t read that change to the walls. Nothing was saved.');
    const nameOf = (value: unknown): string | null => parseWallName(value);
    const wallExists = (id: unknown): boolean => typeof id === 'string' && base.walls.some((wall) => wall.id === id);
    let label = '';
    let created: { id: string; title: string } | undefined;
    switch (action.kind) {
      case 'add': {
        const name = nameOf(action.name);
        if (name === null) return fail('bad-request', NAME);
        if (base.walls.length >= WALLS_MAX) return fail('invalid', `A canvas holds up to ${WALLS_MAX} walls.`);
        if (wallNameTaken(view, name)) return fail('invalid', taken(name));
        const id = newWallId(name, new Set(base.walls.map((wall) => wall.id)));
        base.walls.push({ id, name });
        created = { id, title: name };
        label = `Added the wall ${name}`;
        break;
      }
      case 'rename': {
        const name = nameOf(action.name);
        if (name === null) return fail('bad-request', NAME);
        if (!wallExists(action.wall)) return fail('stale', 'The walls changed while you were working. Nothing was changed.');
        if (wallNameTaken(view, name, String(action.wall))) return fail('invalid', taken(name));
        const wall = base.walls.find((one) => one.id === action.wall);
        label = `Renamed ${wall?.name ?? 'the wall'} to ${name}`;
        if (wall) wall.name = name;
        break;
      }
      case 'reorder': {
        const order = Array.isArray(action.order) ? action.order.filter((id): id is string => typeof id === 'string') : [];
        if (order.length !== base.walls.length || !order.every((id) => wallExists(id))) return fail('stale', 'The walls changed while you were working. Nothing was changed.');
        base.walls = order.flatMap((id) => base.walls.filter((wall) => wall.id === id));
        label = 'Reordered the walls';
        break;
      }
      case 'move': {
        const ids = Array.isArray(action.screens) ? action.screens.filter((id): id is string => typeof id === 'string') : [];
        const to = base.walls.find((wall) => wall.id === action.to);
        if (to === undefined || ids.length === 0) return fail('stale', 'The walls changed while you were working. Nothing was changed.');
        const there = wallMembers(now.screens, view, to.id).length;
        const incoming = ids.filter((id) => view.wallOf.get(id) !== to.id).length;
        if (there + incoming > SCREENS_PER_WALL_MAX) return fail('invalid', `${to.name} holds up to ${SCREENS_PER_WALL_MAX} screens, so ${ids.length === 1 ? 'this screen' : `these ${ids.length} screens`} can't move there.`);
        for (const id of ids) base.wallOf.set(id, to.id);
        label = ids.length === 1 ? `Moved a screen to ${to.name}` : `Moved ${ids.length} screens to ${to.name}`;
        break;
      }
      case 'duplicate': {
        const source = base.walls.find((wall) => wall.id === action.wall);
        const name = nameOf(action.name);
        if (name === null) return fail('bad-request', NAME);
        if (source === undefined) return fail('stale', 'The walls changed while you were working. Nothing was changed.');
        if (base.walls.length >= WALLS_MAX) return fail('invalid', `A canvas holds up to ${WALLS_MAX} walls.`);
        if (wallNameTaken(view, name)) return fail('invalid', taken(name));
        const members = wallMembers(now.screens, view, source.id);
        if (members.length > SCREENS_PER_WALL_MAX) return fail('invalid', `A wall holds up to ${SCREENS_PER_WALL_MAX} screens, so this wall can’t be copied whole. Move some screens to another wall first.`);
        if (now.screens.length + members.length > SCREENS_MAX) return fail('invalid', SCREENS_CAP_MESSAGE);
        const id = newWallId(name, new Set(base.walls.map((wall) => wall.id)));
        const taken_ = new Set(now.screens.map((one) => one.id));
        for (const screen of members) {
          const copy = freeCopyId(screen.id, taken_);
          if (copy === null) return fail('invalid', 'That wall cannot be copied.');
          taken_.add(copy);
          base.extra.push({ ...screen, id: copy, file: `screens/${copy}.html` });
          base.wallOf.set(copy, id);
          base.copyOf.set(copy, base.copyOf.get(screen.id) ?? screen.id);
        }
        const at = base.walls.findIndex((wall) => wall.id === source.id);
        base.walls.splice(at + 1, 0, { id, name });
        created = { id, title: name };
        label = `Copied ${source.name} as ${name}`;
        break;
      }
      case 'delete': {
        const target = base.walls.find((wall) => wall.id === action.wall);
        if (target === undefined) return fail('stale', 'The walls changed while you were working. Nothing was changed.');
        if (base.walls.length <= 1) return fail('invalid', 'A canvas keeps at least one wall, so this one can’t be deleted.');
        const members = wallMembers(now.screens, view, target.id);
        const rest = base.walls.filter((wall) => wall.id !== target.id);
        if (action.screens === 'trash') {
          for (const screen of members) {
            if (base.extra.some((one) => one.id === screen.id)) base.extra = base.extra.filter((one) => one.id !== screen.id);
            else base.removed.add(screen.id);
          }
          label = `Deleted ${target.name} and moved its screens to the trash`;
        } else {
          const first = rest[0];
          if (first === undefined) return fail('invalid', 'A canvas keeps at least one wall, so this one can’t be deleted.');
          if (wallMembers(now.screens, view, first.id).length + members.length > SCREENS_PER_WALL_MAX) return fail('invalid', `${first.name} holds up to ${SCREENS_PER_WALL_MAX} screens, so ${members.length === 1 ? 'this screen' : `these ${members.length} screens`} can't move there.`);
          for (const screen of members) base.wallOf.set(screen.id, first.id);
          label = `Deleted ${target.name}, its screens went to ${first.name}`;
        }
        base.walls = rest;
        break;
      }
      default:
        return fail('bad-request', 'Design Chamber couldn’t read that change to the walls. Nothing was saved.');
    }
    seq += 1;
    const id = `e_wall${String(seq).padStart(4, '0')}`;
    undos.set(id, { slug, before });
    states.set(slug, base);
    return json(200, { edit: { id, label, files: ['layout.json'], undoable: true }, version: null, coalesced: false, stamps: {}, ...(created ? { created } : {}) });
  };

  const serviceRequest = async (request: GuestRequest): Promise<GuestRequestResult> => {
    const path = request.path.split('/').filter(Boolean).map(decodeURIComponent);
    const designPath = path[0] === 'designs' ? path[1] : undefined;
    if (request.method === 'GET' && path.length === 2 && path[0] === 'designs') {
      const answer = await inner(request);
      if (answer.status !== 200 || typeof answer.body !== 'string') return answer;
      const body: unknown = JSON.parse(answer.body);
      const state = states.get(path[1] ?? '');
      if (state === undefined || !isRecord(body) || !isRecord(body.design) || body.design.kind !== 'canvas') return answer;
      const design = overlay(body.design as unknown as DesignJson, state);
      const files = isRecord(body.files) && isRecord(body.files.screens) ? body.files.screens : {};
      const screens: Record<string, unknown> = { ...files };
      for (const [copy, from] of state.copyOf) if (state.extra.some((one) => one.id === copy)) screens[copy] = files[from] ?? { exists: true, size: 18_400, mtime: null };
      const stamp = `screens:${design.screens.map((one) => one.id).join(',')}`;
      return json(200, { ...body, design, files: { ...(isRecord(body.files) ? body.files : {}), screens }, screensStamp: stamp, comments: Array.isArray(body.comments) ? body.comments : [] });
    }
    // A copy's pictures are the original's.
    if (request.method === 'GET' && path.length === 3 && path[0] === 'designs' && path[2] === 'source') {
      const state = states.get(path[1] ?? '');
      const wanted = request.query?.screen ?? null;
      const from = wanted === null ? undefined : state?.copyOf.get(wanted);
      if (from !== undefined) return inner({ ...request, query: { ...request.query, screen: from } });
    }
    if (request.method === 'POST' && path.length === 3 && designPath !== undefined && path[2] === 'edits') {
      const body: unknown = request.body ? JSON.parse(request.body) : null;
      if (isRecord(body) && body.op === 'wall') {
        if (delay > 0) await new Promise((resolve) => setTimeout(resolve, delay));
        const answer = await inner({ ...request, method: 'GET', path: `/designs/${designPath}`, body: undefined });
        if (answer.status !== 200 || typeof answer.body !== 'string') return answer;
        const detail: unknown = JSON.parse(answer.body);
        if (!isRecord(detail) || !isRecord(detail.design)) return fail('not-found', 'That design isn’t here.');
        return edit(designPath, detail.design as unknown as DesignJson, body);
      }
    }
    if (request.method === 'POST' && path.length === 5 && path[0] === 'designs' && path[2] === 'edits' && path[4] === 'undo') {
      const undo = undos.get(path[3] ?? '');
      if (undo !== undefined) {
        undos.delete(path[3] ?? '');
        if (undo.before === undefined) states.delete(undo.slug);
        else states.set(undo.slug, undo.before);
        return json(200, { files: ['layout.json'], stamps: {}, version: null });
      }
    }
    return inner(request);
  };

  return {
    serviceRequest,
    hooks: {
      seed: (slug, list) => {
        const wallOf = new Map<string, string>();
        for (const wall of list) for (const id of wall.screens) wallOf.set(id, wall.id);
        states.set(slug, { home: list[0]?.id ?? DEFAULT_WALL.id, walls: list.map((wall) => ({ id: wall.id, name: wall.name })), wallOf, extra: [], removed: new Set(), copyOf: new Map() });
      },
      failNext: (code, message) => {
        failure = { code, message };
      },
      slow: (ms) => {
        delay = ms;
      },
      sent: () => sentCount,
      last: () => lastBody,
      state: (slug) => {
        const state = states.get(slug);
        return state ? state.walls.map((wall) => ({ id: wall.id, name: wall.name, screens: [...state.wallOf].filter(([, on]) => on === wall.id).map(([id]) => id) })) : [];
      },
    },
  };
};
