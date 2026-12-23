// Replace all over a canvas's drawings with its screens (op `replace-text`; rail-parity-and-canvas-tools.md, Part T,
// T6) through the real pipeline on a scratch root: one edit and one Undo for both, only the found words' bytes, nothing
// written when a screen or the drawings changed since they were read, containment, and the request's shape.
// Mutations proved red: skip the drawings' base check; let the plan write over a changed file; drop drawings.json from
// the undo record's files; write the file again from the parsed board; ignore locks; search past the walls asked for.

import assert from 'node:assert/strict';
import { readdir, readFile, rm, symlink, writeFile } from 'node:fs/promises';
import { describe, test, type TestContext } from 'node:test';

import { buildHandEditsBlock } from '../../../src/shared/agent/hand-edits.ts';
import { serializeBoard } from '../../../src/shared/board/serialize.ts';
import type { BoardFile } from '../../../src/shared/board/schema.ts';
import type { ChangeEvent, HandEdit, VersionEntry } from '../../../src/shared/types.ts';
import { createChangeHub } from '../../../src/service/changes.ts';
import { createDrawingsStore } from '../../../src/service/drawings/store.ts';
import type { OpModules } from '../../../src/service/edits/op-module.ts';
import {
  REPLACE_DRAWING_EMPTY_MESSAGE,
  REPLACE_DRAWING_LOCKED_MESSAGE,
  REPLACE_DRAWING_TOO_LONG_MESSAGE,
  REPLACE_DRAWINGS_NEWER_MESSAGE,
  REPLACE_DRAWINGS_UNREADABLE_MESSAGE,
  REPLACE_STALE_MESSAGE,
  replaceTextOp,
} from '../../../src/service/edits/ops-replace.ts';
import { TEXT_BAD_EDIT_MESSAGE } from '../../../src/service/edits/ops-text.ts';
import { createEditService, DEFAULT_OPS, UNDO_STALE_MESSAGE } from '../../../src/service/edits/pipeline.ts';
import { ApiError } from '../../../src/service/http.ts';
import { LINK_SENTENCE } from '../../../src/service/paths.ts';
import { createVersionsService } from '../../../src/service/versions.ts';
import { createFakeContext } from '../../helpers/fake-context.ts';
import { useTmpRoot } from '../../helpers/tmp-root.ts';
import { sha256, WRITER } from '../whiteboard/board-fixtures.ts';

const START = Date.parse('2026-12-22T12:00:00.000Z');
const HOME = '<!doctype html>\r\n<body><h1>Sign in</h1><p title="Sign in">Sign in now</p></body>\r\n';
const DESIGN = JSON.stringify({ version: 1, kind: 'canvas', title: 'Shop', walls: [{ id: 'main', name: 'Main' }, { id: 'second', name: 'Second' }], screens: [{ id: 'home', title: 'Home', wall: 'main' }] });
/** As an agent might write it: its own spacing, an escape, a key and a type this build doesn't know. */
const DRAWINGS = [
  '{"schema": "design-chamber/board@1", "mood":  "Sign in",',
  ' "pages": [{"id": "main", "title": "Main", "items": [',
  '   {"id": "t1", "type": "text", "x": 0, "y": 0, "text": "Caf\\u00e9 sign in", "by": "agent"},',
  '   {"id": "s1", "type": "shape", "x": 0, "y": 90, "text": "Sign in", "glow": true},',
  '   {"id": "lk", "type": "text", "x": 0, "y": 180, "lock": true, "text": "Sign in"},',
  '   {"id": "h1", "type": "hologram", "text": "Sign in"}]},',
  '  {"id": "second", "title": "Second", "items": [{"id": "t2", "type": "text", "x": 0, "y": 0, "text": "Sign in"}]}]}',
].join('\r\n');
const REPLACED = DRAWINGS.replace('Caf\\u00e9 sign in', 'Caf\\u00e9 Log in').replace('"y": 90, "text": "Sign in"', '"y": 90, "text": "Log in"');

const rigOf = async (t: TestContext, files: Record<string, string> = {}, ops?: OpModules) => {
  const tmp = await useTmpRoot(t, 'dc-find-');
  const hub = createChangeHub('find-epoch');
  const events: ChangeEvent[] = [];
  hub.subscribe((event) => events.push(event));
  const ctx = createFakeContext({ root: tmp.root, overrides: { hub } });
  t.after(() => ctx.dispose());
  const versions = createVersionsService({ store: ctx.store, hub, log: ctx.log, onDispose: ctx.onDispose, quietMs: 600_000, now: () => START });
  const edits = createEditService({ store: ctx.store, versions, hub, selfWrites: ctx.selfWrites, settings: ctx.settings, log: ctx.log, now: () => new Date(START), pause: async () => undefined, ...(ops ? { ops } : {}) });
  const dir = await tmp.writeDesign('shop', { 'design.json': DESIGN, 'screens/home.html': HOME, 'drawings.json': DRAWINGS, ...files });
  const bytes = (rel: string): Promise<string> => readFile(`${dir}/${rel}`, 'utf8');
  const entry = async (file: string) => ({ file, base: sha256(await bytes(file)) });
  const ask = async (extra: Record<string, unknown> = {}) => ({
    op: 'replace-text',
    files: [await entry('screens/home.html'), await entry('drawings.json')],
    find: 'sign in',
    replace: 'Log in',
    matchCase: false,
    wholeWord: false,
    expectCount: 4,
    notes: [],
    drawings: ['main'],
    ...extra,
  });
  const json = async <T>(rel: string, none: T): Promise<T> => readFile(`${dir}/${rel}`, 'utf8').then((text) => JSON.parse(text) as T, () => none);
  const versionCount = async (): Promise<number> => (await json<{ versions: VersionEntry[] }>('.versions/index.json', { versions: [] })).versions.length;
  const ledger = async (): Promise<HandEdit[]> => (await json<{ ledger: HandEdit[] }>('.chamber/edits.json', { ledger: [] })).ledger;
  const untouched = async (home = HOME, drawings = DRAWINGS): Promise<void> => {
    assert.equal(await bytes('screens/home.html'), home, 'the screen as it was');
    assert.equal(await bytes('drawings.json'), drawings, 'the drawings as they were');
    assert.equal(await versionCount(), 0, 'no version');
    assert.equal((await ledger()).length, 0, 'no ledger line');
  };
  return { tmp, ctx, dir, edits, versions, events, bytes, entry, ask, versionCount, ledger, untouched };
};
const refused = (code: string, message: string) => (error: unknown): boolean => {
  assert.ok(error instanceof ApiError, String(error));
  assert.deepEqual([error.code, error.message], [code, message]);
  return true;
};

describe('op replace-text with drawings', () => {
  test('screens and drawings in one edit: only the found words change, one version, one ledger line, one Undo', async (t) => {
    const rig = await rigOf(t);
    const answer = await rig.edits.apply('shop', await rig.ask());
    assert.equal(answer.edit.label, 'Replaced "sign in" with "Log in" in 4 places');
    assert.equal(answer.edit.detail, '1 place in locked parts was left as it was.');
    assert.deepEqual(answer.edit.files, ['drawings.json', 'screens/home.html']);
    assert.equal(answer.edit.undoable, true);
    assert.equal(await rig.bytes('drawings.json'), REPLACED);
    assert.equal(await rig.bytes('screens/home.html'), HOME.replace('<h1>Sign in', '<h1>Log in').replace('>Sign in now', '>Log in now'));
    assert.equal(answer.stamps.file, sha256(await rig.bytes('screens/home.html')), 'the stamp is the screen, not the drawings');
    assert.equal(await rig.versionCount(), 1);
    const ledger = await rig.ledger();
    assert.equal(ledger.length, 1);
    assert.match(buildHandEditsBlock(ledger, 0)?.text ?? '', /- Replaced "sign in" with "Log in" in 4 places on 1 screen and in drawings over the screens \(drawings\.json\)$/m);
    assert.ok(rig.events.some((event) => event.kind === 'files' && event.origin === 'user' && event.files?.includes('drawings.json') === true), 'open views are told');

    await rig.edits.undo('shop', answer.edit.id);
    assert.equal(await rig.bytes('drawings.json'), DRAWINGS);
    assert.equal(await rig.bytes('screens/home.html'), HOME);
    await assert.rejects(rig.edits.undo('shop', answer.edit.id), (error: unknown) => error instanceof ApiError && error.code === 'not-found');
  });

  test('drawings only, over all the walls asked for; design.json and the screen stay byte for byte', async (t) => {
    const rig = await rigOf(t);
    const answer = await rig.edits.apply('shop', await rig.ask({ files: [await rig.entry('drawings.json')], drawings: ['second', 'main'], expectCount: 3 }));
    assert.deepEqual(answer.edit.files, ['drawings.json']);
    assert.equal(await rig.bytes('drawings.json'), REPLACED.replace('"y": 0, "text": "Sign in"}]}]}', '"y": 0, "text": "Log in"}]}]}'));
    assert.equal(await rig.bytes('screens/home.html'), HOME);
    assert.equal(await rig.bytes('design.json'), DESIGN);
    assert.match(buildHandEditsBlock(await rig.ledger(), 0)?.text ?? '', /in 3 places in drawings over the screens/);
  });

  test('one place, and a locked drawing refused', async (t) => {
    const rig = await rigOf(t);
    const files = [await rig.entry('drawings.json')];
    await assert.rejects(rig.edits.apply('shop', await rig.ask({ files, expectCount: 1, at: { file: 'drawings.json', index: 2 } })), refused('invalid', REPLACE_DRAWING_LOCKED_MESSAGE));
    await rig.untouched();
    const answer = await rig.edits.apply('shop', await rig.ask({ files, expectCount: 1, at: { file: 'drawings.json', index: 1 } }));
    assert.equal(await rig.bytes('drawings.json'), DRAWINGS.replace('"y": 90, "text": "Sign in"', '"y": 90, "text": "Log in"'));
    await rig.edits.undo('shop', answer.edit.id);
    assert.equal(await rig.bytes('drawings.json'), DRAWINGS);
  });

  test('anything changed since it was read, or another count: nothing at all is written', async (t) => {
    const rig = await rigOf(t);
    const ask = await rig.ask();
    const moved = DRAWINGS.replace('"x": 0, "y": 90', '"x": 5, "y": 90');
    await writeFile(`${rig.dir}/drawings.json`, moved);
    await assert.rejects(rig.edits.apply('shop', ask), refused('stale', REPLACE_STALE_MESSAGE));
    await rig.untouched(HOME, moved);
    await writeFile(`${rig.dir}/drawings.json`, DRAWINGS);
    await writeFile(`${rig.dir}/screens/home.html`, `${HOME} `);
    await assert.rejects(rig.edits.apply('shop', ask), refused('stale', REPLACE_STALE_MESSAGE));
    await rig.untouched(`${HOME} `);
    await writeFile(`${rig.dir}/screens/home.html`, HOME);
    await assert.rejects(rig.edits.apply('shop', { ...ask, expectCount: 5 }), refused('stale', REPLACE_STALE_MESSAGE));
    await rig.untouched();
    await rm(`${rig.dir}/drawings.json`);
    await assert.rejects(rig.edits.apply('shop', ask), refused('stale', REPLACE_STALE_MESSAGE));
    assert.equal((await readdir(rig.dir)).includes('drawings.json'), false, 'never made');
    assert.equal(await rig.bytes('screens/home.html'), HOME);
  });

  test('the drawings change between the check and the write: the screen already written goes back, the other write is kept', async (t) => {
    const drawn = `${DRAWINGS} `;
    let dir = '';
    const ops: OpModules = {
      ...DEFAULT_OPS,
      'replace-text': {
        plan: async (input) => {
          const plan = await replaceTextOp.plan(input);
          await writeFile(`${dir}/drawings.json`, drawn);
          return plan;
        },
      },
    };
    const rig = await rigOf(t, {}, ops);
    dir = rig.dir;
    await assert.rejects(rig.edits.apply('shop', await rig.ask()), refused('stale', REPLACE_STALE_MESSAGE));
    assert.equal(await rig.bytes('drawings.json'), drawn);
    assert.equal(await rig.bytes('screens/home.html'), HOME);
    assert.equal((await rig.ledger()).length, 0);
  });

  test('Undo after a later drawing: refused whole while it is there, and exact once that drawing is taken back', async (t) => {
    const board: BoardFile = { schema: 'design-chamber/board@1', pages: [{ id: 'main', title: 'Main', items: [{ id: 't1', type: 'text', x: 0, y: 0, text: 'Sign in "é"' }] }] } as never;
    const saved = serializeBoard(board);
    const rig = await rigOf(t, { 'drawings.json': saved });
    const answer = await rig.edits.apply('shop', await rig.ask({ replace: 'Log "in" é', expectCount: 3 }));
    const replaced = await rig.bytes('drawings.json');
    const store = createDrawingsStore(rig.ctx, { versions: rig.versions });
    const target = { slug: 'shop', dir: rig.dir };
    const first = await store.patch(target, { base: sha256(replaced), writer: WRITER, seq: 1, ops: [{ op: 'add', page: 'main', item: { id: 'n', type: 'text', x: 9, y: 9, text: 'new' } }] });
    await assert.rejects(rig.edits.undo('shop', answer.edit.id), refused('stale', UNDO_STALE_MESSAGE));
    assert.notEqual(await rig.bytes('screens/home.html'), HOME, 'the screen did not go back alone');
    await store.patch(target, { base: first.sha, writer: WRITER, seq: 2, ops: [{ op: 'remove', id: 'n' }] });
    assert.equal(await rig.bytes('drawings.json'), replaced);
    await rig.edits.undo('shop', answer.edit.id);
    assert.equal(await rig.bytes('drawings.json'), saved);
    assert.equal(await rig.bytes('screens/home.html'), HOME);
  });

  test('a link, a broken file and a newer one are refused, and so are words a drawing can not hold', async (t) => {
    const rig = await rigOf(t);
    const outside = rig.tmp.at('outside.json');
    await writeFile(outside, DRAWINGS);
    await rm(`${rig.dir}/drawings.json`);
    await symlink(outside, `${rig.dir}/drawings.json`);
    await assert.rejects(rig.edits.apply('shop', await rig.ask()), refused('invalid', LINK_SENTENCE));
    assert.equal(await readFile(outside, 'utf8'), DRAWINGS);
    await rm(`${rig.dir}/drawings.json`);
    const cases: [string, Record<string, unknown>, string, string][] = [
      ['{"schema": "design-chamber/board@1", "pages": [', {}, 'invalid', REPLACE_DRAWINGS_UNREADABLE_MESSAGE],
      [DRAWINGS.replace('board@1', 'board@2'), {}, 'invalid', REPLACE_DRAWINGS_NEWER_MESSAGE],
      [DRAWINGS.replace('Caf\\u00e9 sign in', 'Sign in'), { replace: '' }, 'invalid', REPLACE_DRAWING_EMPTY_MESSAGE],
      [DRAWINGS.replace('Caf\\u00e9 sign in', 'sign in '.repeat(1200)), { replace: 'x'.repeat(100) }, 'too-large', REPLACE_DRAWING_TOO_LONG_MESSAGE],
    ];
    for (const [text, extra, code, message] of cases) {
      await writeFile(`${rig.dir}/drawings.json`, text);
      await assert.rejects(rig.edits.apply('shop', await rig.ask(extra)), refused(code, message));
      await rig.untouched(HOME, text);
    }
  });

  test('the request: walls exactly when the file is sent, ids only, never on a page', async (t) => {
    const rig = await rigOf(t);
    const screens = [await rig.entry('screens/home.html')];
    const bad: Record<string, unknown>[] = [
      { drawings: undefined },
      { drawings: [] },
      { drawings: 'main' },
      { drawings: ['main', 'main'] },
      { drawings: ['../main'] },
      { drawings: [7] },
      { drawings: Array.from({ length: 51 }, (_, n) => `w${n}`) },
      { files: screens },
      { files: [{ file: '../shop/drawings.json', base: sha256(DRAWINGS) }] },
      { files: [{ file: 'Drawings.json', base: sha256(DRAWINGS) }] },
    ];
    for (const extra of bad) await assert.rejects(rig.edits.apply('shop', await rig.ask(extra)), refused('bad-request', TEXT_BAD_EDIT_MESSAGE), JSON.stringify(extra));
    const { drawings: _walls, ...without } = await rig.ask();
    await assert.rejects(rig.edits.apply('shop', without), refused('bad-request', TEXT_BAD_EDIT_MESSAGE));
    await rig.untouched();
    await rig.tmp.writeDesign('page', { 'design.json': JSON.stringify({ version: 1, kind: 'page', title: 'P' }), 'index.html': HOME, 'drawings.json': DRAWINGS });
    await assert.rejects(rig.edits.apply('page', await rig.ask({ files: [{ file: 'index.html', base: sha256(HOME) }, { file: 'drawings.json', base: sha256(DRAWINGS) }] })), refused('bad-request', TEXT_BAD_EDIT_MESSAGE));
    assert.equal(await rig.tmp.read('page/drawings.json'), DRAWINGS);
  });
});
