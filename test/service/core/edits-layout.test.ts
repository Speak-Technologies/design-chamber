// Op `layout` through the real pipeline (documentation/specs/phase-4-library-and-canvas-technical.md
// AD-C3, D.2; T13). Risk tests: an unreadable layout.json is never written over without the user's
// yes for exactly those bytes; a link is never written through; unknown keys survive; undo is guarded
// per path, so it survives an agent rewrite of design.json and a move of another board, and refuses
// once the same board moved again; one version per minute of arranging; the ledger merges per wall.
// Mutation named in LIB §Q: undo by whole-file bytes (the "another board moved" test goes red).

import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFile, symlink, writeFile } from 'node:fs/promises';
import { test, type TestContext } from 'node:test';

import type { EditResponse, LayoutPatchOp } from '../../../src/shared/api.ts';
import { BOARDS_CAP_MESSAGE, LAYOUT_SCHEMA, serializeLayout, utf8Length } from '../../../src/shared/layout-json.ts';
import { BOARDS_MAX, LAYOUT_JSON_MAX_BYTES, NOTE_TEXT_MAX, USER_EDIT_COALESCE_MS } from '../../../src/shared/limits.ts';
import type { JsonObject, VersionEntry } from '../../../src/shared/types.ts';
import { LAYOUT_NOT_CANVAS_MESSAGE, LAYOUT_RESTART_MESSAGE, LAYOUT_RESTARTED_LABEL, LAYOUT_STALE_MESSAGE } from '../../../src/service/edits/ops-layout.ts';
import { createEditService, STALE_MESSAGES, UNDO_GONE_MESSAGE, UNDO_STALE_MESSAGE, type EditService } from '../../../src/service/edits/pipeline.ts';
import { ApiError } from '../../../src/service/http.ts';
import { LINK_SENTENCE } from '../../../src/service/paths.ts';
import { createVersionsService } from '../../../src/service/versions.ts';
import { createFakeContext, type FakeContext } from '../../helpers/fake-context.ts';
import { useTmpRoot, type TmpRoot } from '../../helpers/tmp-root.ts';
import { canvasDesign, pageDesign } from '../render/harness.ts';

const sha256 = (data: string | Uint8Array): string => createHash('sha256').update(data).digest('hex');
const START = Date.parse('2026-12-01T12:00:00.000Z');

type Rig = { tmp: TmpRoot; ctx: FakeContext; edits: EditService; clock: { now: number } };

const setup = async (t: TestContext, files: Record<string, unknown> = canvasDesign()): Promise<Rig> => {
  const tmp = await useTmpRoot(t);
  const ctx = createFakeContext({ root: tmp.root });
  t.after(() => ctx.dispose());
  const clock = { now: START };
  const versions = createVersionsService({ store: ctx.store, hub: ctx.hub, log: ctx.log, onDispose: ctx.onDispose, quietMs: 600_000, now: () => clock.now });
  const edits = createEditService({
    store: ctx.store,
    versions,
    hub: ctx.hub,
    selfWrites: ctx.selfWrites,
    settings: ctx.settings,
    log: ctx.log,
    now: () => new Date(clock.now),
    pause: async () => undefined,
  });
  await tmp.writeDesign('demo', files as Parameters<TmpRoot['writeDesign']>[1]);
  return { tmp, ctx, edits, clock };
};

const layoutBytes = (rig: Rig): Promise<Buffer | null> => readFile(rig.tmp.at('demo/layout.json')).catch(() => null);
const layoutOf = async (rig: Rig): Promise<JsonObject> => JSON.parse((await layoutBytes(rig))?.toString('utf8') ?? 'null') as JsonObject;
const baseOf = async (rig: Rig): Promise<string | null> => {
  const bytes = await layoutBytes(rig);
  return bytes === null ? null : sha256(bytes);
};
const versionsOf = async (rig: Rig): Promise<VersionEntry[]> => {
  const text = await readFile(rig.tmp.at('demo/.versions/index.json'), 'utf8').catch(() => null);
  return text === null ? [] : (JSON.parse(text) as { versions: VersionEntry[] }).versions;
};

const move = (key: string, x: number, y: number, wall = 'main'): LayoutPatchOp => ({ set: ['boards', key], value: { wall, x, y } });
const send = async (rig: Rig, patch: unknown[], reason = 'move', extra: Record<string, unknown> = {}): Promise<EditResponse> =>
  rig.edits.apply('demo', { op: 'layout', base: await baseOf(rig), patch, reason, ...extra });

const rejectsWith = (code: string, message: string) => (error: unknown): boolean => {
  assert.ok(error instanceof ApiError, String(error));
  assert.equal(error.code, code);
  assert.equal(error.message, message);
  return true;
};

test('the first move creates layout.json with the schema, takes a version and undo puts the path back', async (t) => {
  const rig = await setup(t);
  const answer = await send(rig, [move('a:home@laptop', 100, 200)]);
  assert.equal(answer.edit.label, 'Moved 1 board');
  assert.deepEqual(answer.edit.files, ['layout.json']);
  assert.equal(answer.edit.undoable, true);
  assert.equal(answer.stamps.file, await baseOf(rig), 'the new hash goes back as the next base');
  assert.notEqual(answer.version, null);
  const layout = await layoutOf(rig);
  assert.equal(layout.schema, LAYOUT_SCHEMA);
  assert.deepEqual((layout.boards as JsonObject)['a:home@laptop'], { wall: 'main', x: 100, y: 200 });
  assert.ok(rig.ctx.events.some((event) => event.origin === 'user' && event.kind === 'files'));

  await rig.edits.undo('demo', answer.edit.id);
  assert.deepEqual(await layoutOf(rig), { schema: LAYOUT_SCHEMA, boards: {} });
});

test('keys this build does not know survive a write', async (t) => {
  const stored = { schema: LAYOUT_SCHEMA, future: { keep: true }, boards: { 'a:home@laptop': { wall: 'main', x: 1, y: 1, spin: 3 } } };
  const rig = await setup(t, canvasDesign({ 'layout.json': JSON.stringify(stored) }));
  await send(rig, [move('a:checkout@laptop', 5, 5)]);
  const layout = await layoutOf(rig);
  assert.deepEqual(layout.future, { keep: true });
  assert.deepEqual((layout.boards as JsonObject)['a:home@laptop'], { wall: 'main', x: 1, y: 1, spin: 3 });
});

test('an unreadable layout.json is never written over until the user says yes for those bytes', async (t) => {
  const broken = '{"schema": "design-chamber/layout@1", "boards": {';
  const rig = await setup(t, canvasDesign({ 'layout.json': broken }));
  await assert.rejects(send(rig, [move('a:home@laptop', 1, 1)]), rejectsWith('conflict', LAYOUT_RESTART_MESSAGE));
  // "yes" for other bytes (an old base) is not a yes for these.
  await assert.rejects(rig.edits.apply('demo', { op: 'layout', base: sha256('other'), patch: [move('a:home@laptop', 1, 1)], reason: 'move', restart: true }), rejectsWith('conflict', LAYOUT_RESTART_MESSAGE));
  assert.equal((await layoutBytes(rig))?.toString('utf8'), broken);
  assert.deepEqual(await versionsOf(rig), [], 'no version for a refusal');

  const answer = await send(rig, [move('a:home@laptop', 1, 1)], 'move', { restart: true });
  assert.deepEqual(await layoutOf(rig), { schema: LAYOUT_SCHEMA, boards: { 'a:home@laptop': { wall: 'main', x: 1, y: 1 } } });
  assert.notEqual(answer.version, null, 'the old arrangement stays in Versions');
  const kept = await readFile(rig.tmp.at(`demo/.versions/${answer.version?.id}/layout.json`), 'utf8').catch(() => null);
  if (kept !== null) assert.equal(kept, broken);

  // KI-74: whatever reason the surface sends, a fresh start is labelled as one, and it has no Undo (the old
  // bytes were never read, and are never written back over a file Design Chamber did not make).
  assert.equal(answer.edit.label, LAYOUT_RESTARTED_LABEL);
  assert.equal(answer.edit.label, 'Started a new arrangement');
  assert.equal(answer.edit.undoable, false);
  const written = await layoutBytes(rig);
  await assert.rejects(rig.edits.undo('demo', answer.edit.id), rejectsWith('not-found', UNDO_GONE_MESSAGE));
  assert.ok((await layoutBytes(rig))?.equals(written ?? Buffer.alloc(0)), 'nothing written by the refused undo');
  const file = await rig.edits.editsFile.read('demo', rig.tmp.at('demo'));
  assert.equal(file.undo.length, 0, 'no undo record kept');

  // The next move is a normal, undoable edit again.
  const next = await send(rig, [move('a:checkout@laptop', 4, 4)]);
  assert.equal(next.edit.label, 'Moved 1 board');
  assert.equal(next.edit.undoable, true);
});

test('a layout.json that is a link is never written through', { skip: process.platform === 'win32' }, async (t) => {
  const rig = await setup(t);
  const outside = rig.tmp.at('outside.json');
  await writeFile(outside, JSON.stringify({ schema: LAYOUT_SCHEMA }));
  await symlink(outside, rig.tmp.at('demo/layout.json'));
  await assert.rejects(rig.edits.apply('demo', { op: 'layout', base: null, patch: [move('a:home@laptop', 1, 1)], reason: 'move' }), rejectsWith('invalid', LINK_SENTENCE));
  assert.equal(await readFile(outside, 'utf8'), JSON.stringify({ schema: LAYOUT_SCHEMA }));
});

test('refusals before anything is read: a page, a bad patch, a wall path, NaN', async (t) => {
  const page = await setup(t, pageDesign());
  await assert.rejects(send(page, [move('a:home@laptop', 1, 1)]), rejectsWith('invalid', LAYOUT_NOT_CANVAS_MESSAGE));
  const rig = await setup(t);
  for (const patch of [[], [{ set: ['boards', 'a:home@laptop'], value: { wall: 'main', x: Number.NaN, y: 0 } }], [{ set: ['walls', 'names', 'main'], value: 'Mine' }], [{ set: ['screenWall', 'home'], value: 'main' }], [{ remove: ['schema'] }]]) {
    await assert.rejects(send(rig, patch), (error: unknown) => error instanceof ApiError && error.code === 'bad-request', JSON.stringify(patch));
  }
  await assert.rejects(rig.edits.apply('demo', { op: 'layout', base: null, patch: [move('a:home@laptop', 1, 1)], reason: 'fling' }), (error: unknown) => error instanceof ApiError && error.code === 'bad-request');
  await assert.rejects(rig.edits.apply('demo', { op: 'layout', base: null, patch: [move('a:home@laptop', 1, 1)], reason: 'move', extra: 1 }), (error: unknown) => error instanceof ApiError && error.code === 'bad-request');
  assert.equal(await layoutBytes(rig), null);
  assert.deepEqual(await versionsOf(rig), []);
  assert.equal(STALE_MESSAGES.layout, LAYOUT_STALE_MESSAGE);
});

test('undo is guarded per path: it survives an agent rewrite and another board moving, not the same board moving', async (t) => {
  const rig = await setup(t);
  const first = await send(rig, [move('a:home@laptop', 10, 10)]);
  // The agent rewrites design.json (a new screen) and the user moves another board.
  const json = JSON.parse(await readFile(rig.tmp.at('demo/design.json'), 'utf8')) as { screens: unknown[] };
  json.screens.push({ id: 'about', title: 'About', file: 'screens/about.html' });
  await writeFile(rig.tmp.at('demo/design.json'), JSON.stringify(json));
  await writeFile(rig.tmp.at('demo/screens/about.html'), '<h1>About</h1>');
  await send(rig, [move('a:checkout@laptop', 50, 50)]);
  await rig.edits.undo('demo', first.edit.id);
  const boards = (await layoutOf(rig)).boards as JsonObject;
  assert.equal(boards['a:home@laptop'], undefined, 'home is back at the agent layout');
  assert.deepEqual(boards['a:checkout@laptop'], { wall: 'main', x: 50, y: 50 }, 'the other move stays');

  const again = await send(rig, [move('a:home@laptop', 70, 70)]);
  await send(rig, [move('a:home@laptop', 80, 80)]);
  const before = await layoutBytes(rig);
  await assert.rejects(rig.edits.undo('demo', again.edit.id), rejectsWith('stale', UNDO_STALE_MESSAGE));
  assert.ok((await layoutBytes(rig))?.equals(before ?? Buffer.alloc(0)), 'nothing written on a refused undo');
});

test('one version per minute of arranging', async (t) => {
  const rig = await setup(t);
  const first = await send(rig, [move('a:home@laptop', 1, 1)]);
  rig.clock.now += 10_000;
  const second = await send(rig, [move('a:home@laptop', 2, 2)]);
  assert.equal(first.coalesced, false);
  assert.equal(second.coalesced, true);
  assert.equal(second.version, null);
  rig.clock.now += USER_EDIT_COALESCE_MS + 1;
  const third = await send(rig, [move('a:home@laptop', 3, 3)]);
  assert.equal(third.coalesced, false);
  assert.equal((await versionsOf(rig)).length, 2);
});

test('the ledger: one merged entry per wall, never coordinates; locks and the thumbnail add none', async (t) => {
  const rig = await setup(t);
  await send(rig, [move('a:home@laptop', 1, 1)]);
  await send(rig, [move('a:checkout@laptop', 2, 2), move('a:home@laptop', 3, 3)], 'align');
  await send(rig, [{ set: ['locks', 'boards'], value: ['a:home@laptop'] }], 'lock');
  await send(rig, [{ set: ['thumbnail'], value: 'home@laptop' }], 'thumbnail');
  const file = await rig.edits.editsFile.read('demo', rig.tmp.at('demo'));
  assert.deepEqual(
    file.ledger.map(({ seq: _seq, at: _at, editId: _id, ...rest }) => rest),
    [{ kind: 'layout', wall: 'Main', moved: 3, resized: 0, tidied: false }],
  );
  assert.equal(file.undo.length, 4, 'every change can still be undone');
});

test('two windows: positions merge, removing a note over a stale base is refused', async (t) => {
  const note = { id: 'n1', kind: 'sticky', wall: 'main', x: 0, y: 0, w: 200, h: 200, text: 'Ask legal' };
  const rig = await setup(t);
  await send(rig, [{ set: ['notes', 'n1'], value: note }], 'note');
  const old = await baseOf(rig);
  await send(rig, [move('a:home@laptop', 1, 1)]);
  await rig.edits.apply('demo', { op: 'layout', base: old, patch: [move('a:checkout@laptop', 2, 2)], reason: 'move' });
  const boards = (await layoutOf(rig)).boards as JsonObject;
  assert.ok(boards['a:home@laptop'] !== undefined && boards['a:checkout@laptop'] !== undefined, 'both windows kept their move');
  await assert.rejects(rig.edits.apply('demo', { op: 'layout', base: old, patch: [{ remove: ['notes', 'n1'] }], reason: 'note' }), rejectsWith('stale', LAYOUT_STALE_MESSAGE));
  await send(rig, [{ remove: ['notes', 'n1'] }], 'note');
  assert.deepEqual((await layoutOf(rig)).notes, []);
  const file = await rig.edits.editsFile.read('demo', rig.tmp.at('demo'));
  const notes = file.ledger.filter((entry) => entry.kind === 'note').map((entry) => (entry.kind === 'note' ? `${entry.action} ${entry.noteKind} ${entry.text}` : ''));
  assert.deepEqual(notes, ['add sticky Ask legal', 'delete sticky Ask legal']);
});

test('at the board cap, positions of gone screens make room oldest first; live ones refuse', async (t) => {
  // A live position (home is on the canvas) is the oldest; it is never what makes room.
  const boards: Record<string, unknown> = { 'r:home': { wall: 'main', x: 0, y: 0 } };
  for (let index = 0; index < BOARDS_MAX - 1; index += 1) boards[`r:gone-${index}`] = { wall: 'main', x: 0, y: 0 };
  const rig = await setup(t, canvasDesign({ 'layout.json': JSON.stringify({ schema: LAYOUT_SCHEMA, boards }) }));
  await send(rig, [move('a:home@laptop', 1, 1)]);
  const after = (await layoutOf(rig)).boards as JsonObject;
  assert.equal(Object.keys(after).length, BOARDS_MAX);
  assert.ok(after['r:home'] !== undefined, 'the live position stays');
  assert.equal(after['r:gone-0'], undefined, 'the oldest orphan went');
  assert.ok(after['r:gone-1'] !== undefined);

  // No orphan the patch does not touch is left to drop: only live positions and the patch's own. Refused, nothing written.
  const full = await layoutBytes(rig);
  const keep = Object.keys(after).filter((key) => key.startsWith('r:gone-')).map((key) => move(key, 2, 2));
  const patch = [...keep, move('r:checkout', 3, 3)];
  assert.ok(patch.length <= BOARDS_MAX);
  await assert.rejects(send(rig, patch), rejectsWith('too-large', BOARDS_CAP_MESSAGE));
  assert.ok((await layoutBytes(rig))?.equals(full ?? Buffer.alloc(0)), 'nothing written on a refusal');
});

test('undo that would put layout.json over its size cap is refused and writes nothing', async (t) => {
  // QA PR 2 round 1: notes added since a note was deleted fill the file; putting the deleted one back would pass
  // the cap, and the file would then read as unreadable.
  const note = (id: string): JsonObject => ({ id, kind: 'note', wall: 'main', x: 0, y: 0, w: 960, h: 200, text: `${id} ${'x'.repeat(NOTE_TEXT_MAX - id.length - 1)}` });
  // As many long notes as fit, then less than one note's worth of room is left (start a little short of the estimate).
  const sizeOf = (list: JsonObject[]): number => utf8Length(serializeLayout({ schema: LAYOUT_SCHEMA, notes: list }));
  const perNote = sizeOf([note('n0'), note('n1')]) - sizeOf([note('n0')]);
  const notes: JsonObject[] = Array.from({ length: Math.floor(LAYOUT_JSON_MAX_BYTES / perNote) - 20 }, (_, index) => note(`n${index}`));
  while (utf8Length(serializeLayout({ schema: LAYOUT_SCHEMA, notes: [...notes, note(`n${notes.length}`)] })) <= LAYOUT_JSON_MAX_BYTES) notes.push(note(`n${notes.length}`));
  const stored = serializeLayout({ schema: LAYOUT_SCHEMA, notes });
  assert.ok(LAYOUT_JSON_MAX_BYTES - utf8Length(stored) < perNote, 'less than one note of room');
  const rig = await setup(t, canvasDesign({ 'layout.json': stored }));

  const deleted = await send(rig, [{ remove: ['notes', 'n0'] }], 'note');
  // Another note fills the room the delete made.
  await send(rig, [{ set: ['notes', 'z0'], value: note('z0') }], 'note');
  const before = await layoutBytes(rig);
  assert.ok(before !== null && before.length <= LAYOUT_JSON_MAX_BYTES);

  await assert.rejects(rig.edits.undo('demo', deleted.edit.id), rejectsWith('stale', UNDO_STALE_MESSAGE));
  assert.ok((await layoutBytes(rig))?.equals(before), 'nothing written on a refused undo');
});

test('a layout entry made after the coalesce window is not merged into the last one', async (t) => {
  const rig = await setup(t);
  await send(rig, [move('a:home@laptop', 1, 1)]);
  rig.clock.now += USER_EDIT_COALESCE_MS + 1;
  await send(rig, [move('a:checkout@laptop', 2, 2)]);
  const file = await rig.edits.editsFile.read('demo', rig.tmp.at('demo'));
  assert.deepEqual(
    file.ledger.map(({ seq: _seq, at: _at, editId: _id, ...rest }) => rest),
    [
      { kind: 'layout', wall: 'Main', moved: 1, resized: 0, tidied: false },
      { kind: 'layout', wall: 'Main', moved: 1, resized: 0, tidied: false },
    ],
  );
});

test('undoing one of two merged moves keeps the merged layout entry and tells the agent', async (t) => {
  const rig = await setup(t);
  await send(rig, [move('a:home@laptop', 1, 1)]);
  rig.clock.now += 10_000;
  const second = await send(rig, [move('a:checkout@laptop', 2, 2)]);
  const merged = await rig.edits.editsFile.read('demo', rig.tmp.at('demo'));
  assert.deepEqual(
    merged.ledger.map(({ seq: _seq, at: _at, editId: _id, ...rest }) => rest),
    [{ kind: 'layout', wall: 'Main', moved: 2, resized: 0, tidied: false }],
    'the two moves are one entry',
  );

  await rig.edits.undo('demo', second.edit.id);
  const file = await rig.edits.editsFile.read('demo', rig.tmp.at('demo'));
  assert.deepEqual(
    file.ledger.map(({ seq: _seq, at: _at, editId: _id, ...rest }) => rest),
    [{ kind: 'layout', wall: 'Main', moved: 2, resized: 0, tidied: false }, { kind: 'undo', of: 'Moved 1 board' }],
    'the merged entry stays (it still counts the first move) and an undo entry is appended',
  );
});

/**
 * A layout.json of long notes whose size is exactly `target` once the note `z0` is added and `n0` (the one a delete
 * will remove first) is back: the size an undo of that delete would write.
 */
const notesTotalling = (target: number): { stored: string; z: JsonObject; n0: JsonObject } => {
  const note = (id: string, length: number): JsonObject => ({ id, kind: 'note', wall: 'main', x: 0, y: 0, w: 960, h: 200, text: 'x'.repeat(length) });
  const sizeOf = (list: JsonObject[]): number => utf8Length(serializeLayout({ schema: LAYOUT_SCHEMA, notes: list }));
  const z = note('z0', 50);
  const body: JsonObject[] = [note('n0', NOTE_TEXT_MAX)];
  while (sizeOf([...body, note('n999', NOTE_TEXT_MAX), note('f1', 1), note('f2', 1), z]) <= target) body.push(note(`n${body.length}`, NOTE_TEXT_MAX));
  const fillers = [note('f1', 1), note('f2', 1)];
  const diff = target - sizeOf([...body, ...fillers, z]);
  assert.ok(diff >= 0 && diff <= 2 * (NOTE_TEXT_MAX - 1), `the fillers can take ${diff} bytes`);
  const first = Math.min(diff, NOTE_TEXT_MAX - 1);
  fillers[0] = note('f1', 1 + first);
  fillers[1] = note('f2', 1 + diff - first);
  assert.equal(sizeOf([...body, ...fillers, z]), target);
  const [n0] = body;
  assert.ok(n0 !== undefined);
  return { stored: serializeLayout({ schema: LAYOUT_SCHEMA, notes: [...body, ...fillers] }), z, n0 };
};

test('an undo that lands exactly on the layout size cap is accepted, one byte over is refused', async (t) => {
  for (const [target, accepted] of [[LAYOUT_JSON_MAX_BYTES, true], [LAYOUT_JSON_MAX_BYTES + 1, false]] as const) {
    const { stored, z } = notesTotalling(target);
    assert.ok(utf8Length(stored) <= LAYOUT_JSON_MAX_BYTES);
    const rig = await setup(t, canvasDesign({ 'layout.json': stored }));
    const deleted = await send(rig, [{ remove: ['notes', 'n0'] }], 'note');
    await send(rig, [{ set: ['notes', 'z0'], value: z }], 'note');
    const before = await layoutBytes(rig);
    assert.ok(before !== null);
    if (accepted) {
      await rig.edits.undo('demo', deleted.edit.id);
      const after = await layoutBytes(rig);
      assert.equal(after?.length, LAYOUT_JSON_MAX_BYTES, 'exactly the cap');
    } else {
      await assert.rejects(rig.edits.undo('demo', deleted.edit.id), rejectsWith('stale', UNDO_STALE_MESSAGE));
      assert.ok((await layoutBytes(rig))?.equals(before), 'nothing written on a refused undo');
    }
  }
});
