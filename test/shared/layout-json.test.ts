// layout.json (library and canvas D.2, AD-C3): the tolerant read, the strict patch, the inverse and
// the per-path undo guard. Mutations named in LIB §Q: allow NaN x; drop unknown keys on serialise.

import assert from 'node:assert/strict';
import { test } from 'node:test';

import {
  applyLayoutPatch,
  checkPatch,
  guardsHold,
  inverseOf,
  LAYOUT_SCHEMA,
  LayoutPatchError,
  layoutOfJson,
  layoutValueAt,
  parseLayoutPath,
  parseLayoutText,
  parseLayoutValue,
  patchOf,
  serializeLayout,
  type CheckedOp,
} from '../../src/shared/layout-json.ts';
import { BOARDS_MAX, LAYOUT_JSON_MAX_BYTES, LINK_CARDS_MAX, WORLD_HALF } from '../../src/shared/limits.ts';
import type { JsonObject } from '../../src/shared/types.ts';

const ok = (value: unknown) => {
  const parsed = parseLayoutValue(value);
  assert.equal(parsed.state, 'ok');
  if (parsed.state !== 'ok') throw new Error('unreachable');
  return parsed;
};

test('a valid layout reads whole', () => {
  const parsed = ok({
    schema: LAYOUT_SCHEMA,
    walls: { added: [{ id: 'admin', name: 'Admin' }], names: { main: 'Overview' }, order: ['admin', 'main'], removed: ['old'] },
    screenWall: { home: 'admin' },
    boards: { 'a:home@laptop': { wall: 'main', x: 10, y: -20 }, 'r:checkout': { wall: 'main', x: 0, y: 900, w: 1200, h: 300 } },
    groups: [{ id: 'g1', wall: 'main', members: ['a:home@laptop', 'r:checkout'] }],
    notes: [
      { id: 'n1', kind: 'sticky', wall: 'main', x: 0, y: 0, w: 200, h: 200, text: 'Check copy\nwith legal', color: 'yellow' },
      { id: 's1', kind: 'section', wall: 'main', x: 0, y: 0, w: 900, h: 600, title: 'Onboarding', members: ['a:home@laptop'] },
      { id: 'k1', kind: 'arrow', wall: 'main', from: 'a:home@laptop', to: 'n:n1', shape: 'elbow', label: 'next' },
      { id: 'l1', kind: 'link', wall: 'main', x: 5, y: 5, w: 400, h: 300, target: 'pricing-page' },
    ],
    noteEdits: { intro: { text: 'Edited', box: { x: 1, y: 2, w: 3, h: 4 } }, gone: { deleted: true } },
    locks: { boards: ['a:home@laptop'], elements: [{ screen: 'home', anchor: { selector: 'h1', text: 'Hi', html: '<h1>', rect: { x: 0, y: 0, w: 10, h: 10 }, point: { x: 0.5, y: 0.5 } } }] },
    guides: { 'home@laptop': { columns: 12, gutter: 24, margin: 48 } },
    thumbnail: 'home@laptop',
  });
  assert.deepEqual(parsed.warnings, []);
  assert.equal(parsed.layout.boards?.['r:checkout']?.w, 1200);
  assert.equal(parsed.layout.notes?.length, 4);
  assert.equal(parsed.layout.thumbnail, 'home@laptop');
  assert.equal(parsed.layout.walls?.names?.main, 'Overview');
});

test('a bad entry is dropped with a warning and the rest is kept', () => {
  const parsed = ok({
    schema: LAYOUT_SCHEMA,
    boards: {
      'a:home@laptop': { wall: 'main', x: 1, y: 2 },
      'a:nan@laptop': { wall: 'main', x: Number.NaN, y: 2 },
      'a:far@laptop': { wall: 'main', x: WORLD_HALF + 1, y: 2 },
      'a:BAD@laptop': { wall: 'main', x: 1, y: 2 },
      'q:home': { wall: 'main', x: 1, y: 2 },
      'a:neg@laptop': { wall: 'main', x: 1, y: 2, w: -5 },
    },
    notes: [{ id: 'n1', kind: 'note', wall: 'main', x: 0, y: 0, w: 10, h: 10, text: 'rtl ‮ trick' }, { id: 'n2', kind: 'note', wall: 'main', x: 0, y: 0, w: 10, h: 10, text: 'fine' }],
  });
  assert.deepEqual(Object.keys(parsed.layout.boards ?? {}), ['a:home@laptop']);
  assert.deepEqual(parsed.layout.notes?.map((note) => note.id), ['n2']);
  assert.equal(parsed.warnings.length, 6);
  assert.ok(parsed.warnings.every((warning) => warning.code === 'layout-entry-ignored'));
});

test('NaN and Infinity never pass as a number (JSON cannot carry them, a route body object can)', () => {
  for (const x of [Number.NaN, Infinity, -Infinity]) {
    const parsed = ok({ schema: LAYOUT_SCHEMA, boards: { 'a:home@laptop': { wall: 'main', x, y: 0 } } });
    assert.deepEqual(parsed.layout.boards, {}, String(x));
  }
  assert.throws(() => checkPatch([{ set: ['boards', 'a:home@laptop'], value: { wall: 'main', x: Number.NaN, y: 0 } }]), LayoutPatchError);
});

test('the unreadable states: too large, not JSON, not an object, no schema, a newer major', () => {
  const big = JSON.stringify({ schema: LAYOUT_SCHEMA, pad: 'x'.repeat(LAYOUT_JSON_MAX_BYTES) });
  const cases: [string, string][] = [
    [big, 'too-large'],
    ['{"schema": "design-chamber/layout@1",', 'not-json'],
    ['[1,2]', 'not-object'],
    ['{"boards": {}}', 'no-schema'],
    ['{"schema": "design-chamber/layout@2"}', 'newer'],
  ];
  for (const [text, reason] of cases) {
    const parsed = parseLayoutText(text);
    assert.equal(parsed.state, 'unreadable', reason);
    if (parsed.state === 'unreadable') assert.equal(parsed.reason, reason);
  }
  assert.equal(parseLayoutText(`{"schema": "${LAYOUT_SCHEMA}"}`).state, 'ok');
});

test('unknown keys are kept when the file is written back', () => {
  const raw = ok({ schema: LAYOUT_SCHEMA, futureThing: { keep: [1, 2] }, boards: { 'a:home@laptop': { wall: 'main', x: 1, y: 2, spin: 9 } } }).raw;
  const result = applyLayoutPatch(raw, checkPatch([{ set: ['boards', 'a:about@laptop'], value: { wall: 'main', x: 5, y: 5 } }]));
  const text = serializeLayout(result.raw);
  const back = JSON.parse(text) as JsonObject;
  assert.deepEqual(back.futureThing, { keep: [1, 2] });
  assert.deepEqual((back.boards as JsonObject)['a:home@laptop'], { wall: 'main', x: 1, y: 2, spin: 9 });
  assert.ok(text.startsWith(`{\n  "schema": "${LAYOUT_SCHEMA}"`));
  assert.ok(text.endsWith('}\n'));
  // The input document is never changed in place.
  assert.equal((raw.boards as JsonObject)['a:about@laptop'], undefined);
});

test('paths are a closed set', () => {
  const good: unknown[] = [
    ['boards', 'a:home@laptop'],
    ['boards', 'r:checkout'],
    ['walls', 'added', 'admin'],
    ['walls', 'names', 'main'],
    ['walls', 'order'],
    ['walls', 'removed'],
    ['screenWall', 'home'],
    ['groups', 'g1'],
    ['notes', 'n1'],
    ['noteEdits', 'n1'],
    ['locks', 'boards'],
    ['locks', 'elements'],
    ['guides', 'home@laptop'],
    ['thumbnail'],
  ];
  for (const path of good) assert.notEqual(parseLayoutPath(path), null, JSON.stringify(path));
  const bad: unknown[] = [[], ['boards'], ['boards', 'n:n1'], ['boards', '__proto__'], ['__proto__', 'x'], ['walls', 'names'], ['notes', 'A'], ['thumbnail', 'x'], ['boards', 'a:home@laptop', 'x'], 'boards', [1], ['guides', 'home'], ['schema']];
  for (const path of bad) assert.equal(parseLayoutPath(path), null, JSON.stringify(path));
});

test('a patch is strict: a bad value or shape refuses the whole patch', () => {
  const refused: unknown[] = [
    [],
    [{ set: ['boards', 'a:home@laptop'], value: { wall: 'main', x: 1 } }],
    [{ set: ['boards', 'a:home@laptop'], value: { wall: 'main', x: 1, y: 2 }, extra: 1 }],
    [{ set: ['notes', 'n1'], value: { id: 'n2', kind: 'note', wall: 'main', x: 0, y: 0, w: 1, h: 1, text: 'id differs' } }],
    [{ set: ['thumbnail'], value: 'not an id' }],
    [{ remove: ['nowhere'] }],
    [{ set: ['boards', 'a:home@laptop'], value: { wall: 'main', x: 1, y: 2 } }, { set: ['walls', 'names', 'main'], value: '' }],
  ];
  for (const patch of refused) assert.throws(() => checkPatch(patch), LayoutPatchError, JSON.stringify(patch));
  assert.throws(() => checkPatch(Array.from({ length: BOARDS_MAX + 1 }, () => ({ remove: ['thumbnail'] }))), LayoutPatchError);
});

test('apply, inverse and back: every touched path holds its old value again', () => {
  const raw = ok({
    schema: LAYOUT_SCHEMA,
    boards: { 'a:home@laptop': { wall: 'main', x: 1, y: 2 } },
    notes: [{ id: 'n1', kind: 'note', wall: 'main', x: 0, y: 0, w: 10, h: 10, text: 'keep' }],
    thumbnail: null,
  }).raw;
  const ops = checkPatch([
    { set: ['boards', 'a:home@laptop'], value: { wall: 'main', x: 100, y: 200 } },
    { set: ['boards', 'a:about@laptop'], value: { wall: 'main', x: 5, y: 5 } },
    { remove: ['notes', 'n1'] },
    { set: ['thumbnail'], value: 'home@laptop' },
    { set: ['boards', 'a:home@laptop'], value: { wall: 'main', x: 300, y: 400 } },
  ]);
  const result = applyLayoutPatch(raw, ops);
  assert.deepEqual(layoutValueAt(result.raw, { at: 'boards', key: 'a:home@laptop' }), { wall: 'main', x: 300, y: 400 });
  assert.equal(layoutValueAt(result.raw, { at: 'notes', id: 'n1' }), undefined);
  // One guard per touched path, holding what the patch left there.
  assert.equal(result.wrote.length, 4);
  assert.ok(guardsHold(result.raw, result.wrote));
  const back = applyLayoutPatch(result.raw, result.inverse).raw;
  for (const op of ops) assert.deepEqual(layoutValueAt(back, op.target), layoutValueAt(raw, op.target), JSON.stringify(op.target));
  assert.deepEqual(inverseOf(raw, ops), result.inverse);
  // The tuple form round-trips through the lenient check (what an undo record stores).
  assert.deepEqual(checkPatch(patchOf(result.inverse), false), result.inverse);
});

test('a patch from no file starts the document with the schema', () => {
  const result = applyLayoutPatch(null, checkPatch([{ set: ['boards', 'r:flow'], value: { wall: 'main', x: 0, y: 0 } }]));
  assert.equal(result.raw.schema, LAYOUT_SCHEMA);
  assert.deepEqual(result.inverse, [{ target: { at: 'boards', key: 'r:flow' }, value: undefined }]);
  assert.equal(layoutOfJson(result.raw)?.boards?.['r:flow']?.x, 0);
});

test('a guard fails once another edit changed the path, and only that path matters', () => {
  const first = applyLayoutPatch(null, checkPatch([{ set: ['boards', 'a:home@laptop'], value: { wall: 'main', x: 1, y: 1 } }]));
  const other = applyLayoutPatch(first.raw, checkPatch([{ set: ['boards', 'a:about@laptop'], value: { wall: 'main', x: 9, y: 9 } }]));
  assert.ok(guardsHold(other.raw, first.wrote), 'a change on another path leaves the guard holding');
  const moved = applyLayoutPatch(other.raw, checkPatch([{ set: ['boards', 'a:home@laptop'], value: { wall: 'main', x: 2, y: 1 } }]));
  assert.equal(guardsHold(moved.raw, first.wrote), false);
});

test('caps refuse a write: boards, link cards', () => {
  const boards: Record<string, unknown> = {};
  for (let index = 0; index < BOARDS_MAX; index += 1) boards[`r:s${index}`] = { wall: 'main', x: index, y: 0 };
  const full = ok({ schema: LAYOUT_SCHEMA, boards }).raw;
  assert.throws(() => applyLayoutPatch(full, checkPatch([{ set: ['boards', 'r:one-more'], value: { wall: 'main', x: 0, y: 0 } }])), /3,000 boards/);
  const links = Array.from({ length: LINK_CARDS_MAX }, (_, index) => ({ id: `l${index}`, kind: 'link', wall: 'main', x: 0, y: 0, w: 1, h: 1, target: 'other' }));
  const linked = ok({ schema: LAYOUT_SCHEMA, notes: links }).raw;
  assert.throws(() => applyLayoutPatch(linked, checkPatch([{ set: ['notes', 'more'], value: { id: 'more', kind: 'link', wall: 'main', x: 0, y: 0, w: 1, h: 1, target: 'x' } }])), /link cards/);
});

test('a container the read ignored is replaced by a write (the version first keeps it)', () => {
  const raw = ok({ schema: LAYOUT_SCHEMA, boards: 'garbage' }).raw;
  const result = applyLayoutPatch(raw, checkPatch([{ set: ['boards', 'a:home@laptop'], value: { wall: 'main', x: 1, y: 1 } }]));
  assert.deepEqual(result.raw.boards, { 'a:home@laptop': { wall: 'main', x: 1, y: 1 } });
  const ops: CheckedOp[] = result.inverse;
  assert.deepEqual(ops, [{ target: { at: 'boards', key: 'a:home@laptop' }, value: undefined }]);
});
