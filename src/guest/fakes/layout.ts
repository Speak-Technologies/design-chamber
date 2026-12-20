// Fake routes and the fake `layout` op for the free design canvas
// (documentation/specs/phase-4-library-and-canvas-technical.md AD-C1, AD-C3, §E row 2). The fake keeps
// layout.json as text in the design's `files`, read and patched with the same shared code the service
// uses (`layout-json.ts`), so the harness sees the real tolerant read, the strict patch and the caps.
// It does not re-implement containment, links or the compare-and-swap.

import type { LayoutView } from '../../shared/api.ts';
import { applyLayoutPatch, checkPatch, LAYOUT_FILE, LAYOUT_UNREADABLE_MESSAGE, LayoutPatchError, layoutValueAt, parseLayoutText, readBoard, serializeLayout, type CheckedOp } from '../../shared/layout-json.ts';
import type { HandEdit, HandEditBase, JsonObject } from '../../shared/types.ts';
import { resolveWalls } from '../../shared/walls.ts';
import type { FakeDesign } from '../fake-services.ts';
import type { FakeLane } from './lane.ts';

type Body = HandEdit extends infer T ? (T extends HandEdit ? Omit<T, keyof HandEditBase> : never) : never;

const RESTART = "Your arrangement couldn't be read, so nothing was saved. Start a new arrangement? The old one stays in Versions.";
const STALE = 'The arrangement changed while you were working. Nothing was changed.';

/** layout.json text per design and version, kept when a version is taken (the fake keeps no version trees). */
const atVersion = new WeakMap<FakeDesign, Map<string, string | null>>();

/** Called by the aggregator whenever it takes a version, so the old-version route has something to show. */
export const rememberLayout = (entry: FakeDesign, vid: string): void => {
  const known = atVersion.get(entry) ?? new Map<string, string | null>();
  known.set(vid, entry.files[LAYOUT_FILE] ?? null);
  atVersion.set(entry, known);
};

/** The detail answer's `layout` (and a version's), as the service builds it. */
export const fakeLayoutView = (text: string | null | undefined, hash: (text: string) => string): LayoutView | null => {
  if (text === null || text === undefined) return null;
  const parsed = parseLayoutText(text);
  return parsed.state === 'ok'
    ? { sha: hash(text), state: 'ok', layout: parsed.layout as unknown as JsonObject, warnings: parsed.warnings }
    : { sha: hash(text), state: 'unreadable', layout: null, warnings: [{ code: 'layout-unreadable', message: LAYOUT_UNREADABLE_MESSAGE }] };
};

export type FakeLayoutPlan = { label: string; ledger: Body; files: Record<string, string>; touched: string[]; stamps: { file: string } };

/** The fake pipeline's precheck for op `layout`: throws `fail(code, message)` like the service. */
export const planFakeLayout = (entry: FakeDesign, body: Record<string, unknown>, hash: (text: string) => string, fail: FakeLane['fail']): FakeLayoutPlan => {
  if (entry.design.kind !== 'canvas') return fail('invalid', 'Only a canvas has boards to arrange.');
  let ops: CheckedOp[];
  try {
    ops = checkPatch(body.patch);
  } catch (error) {
    return fail('bad-request', error instanceof LayoutPatchError ? error.message : "Design Chamber couldn't read that edit. Nothing was saved.");
  }
  if (ops.some((op) => op.target.at === 'screenWall' || op.target.at.startsWith('walls.'))) return fail('bad-request', "Design Chamber couldn't read that change to the arrangement. Nothing was saved.");
  const text = entry.files[LAYOUT_FILE];
  let raw: JsonObject | null = null;
  if (text !== undefined) {
    const parsed = parseLayoutText(text);
    if (parsed.state === 'ok') raw = parsed.raw;
    else if (!(body.restart === true && body.base === hash(text))) return fail('conflict', RESTART);
  }
  if (text !== undefined && body.base !== hash(text) && ops.some((op) => op.target.at === 'notes' && op.value === undefined)) return fail('stale', STALE);
  let next: JsonObject;
  try {
    next = applyLayoutPatch(raw, ops).raw;
  } catch (error) {
    return fail('too-large', error instanceof Error ? error.message : 'A canvas holds up to 3,000 boards.');
  }
  const written = serializeLayout(next);
  const walls = resolveWalls(entry.design, null);
  let moved = 0;
  let wall = walls.walls[0]?.name ?? 'Main';
  for (const op of ops) {
    if (op.target.at !== 'boards') continue;
    const now = op.value === undefined ? null : readBoard(op.value);
    const was = readBoard(layoutValueAt(raw, op.target));
    wall = walls.walls.find((one) => one.id === (now ?? was)?.wall)?.name ?? wall;
    moved += 1;
  }
  const reason = typeof body.reason === 'string' ? body.reason : 'move';
  const label = reason === 'tidy' ? "Back to the agent's layout" : moved > 0 ? `Moved ${moved} board${moved === 1 ? '' : 's'}` : 'Layout changed';
  return {
    label,
    ledger: { kind: 'layout', wall, moved, resized: 0, tidied: reason === 'tidy' },
    files: { [LAYOUT_FILE]: written },
    touched: [LAYOUT_FILE],
    stamps: { file: hash(written) },
  };
};

export const register = (fake: FakeLane, hash: (text: string) => string): void => {
  fake.on('GET /designs/:slug/versions/:vid/layout', ({ params }) => {
    const entry = fake.get(params.slug ?? '');
    const vid = params.vid ?? '';
    if (!entry.versions.some((version) => version.id === vid)) return fake.fail('not-found', 'That version does not exist any more.');
    const text = atVersion.get(entry)?.get(vid) ?? null;
    return { layout: fakeLayoutView(text, hash) ?? { sha: null, state: 'ok', layout: null, warnings: [] } };
  });
};
