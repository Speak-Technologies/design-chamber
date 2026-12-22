// A canvas's drawings.json through the real router (documentation/specs/rail-parity-and-canvas-tools.md, Part T, "A
// save, in order"). The token, the slug and the type are refused in test/service/p4-stub-routes.test.ts and once more
// here behind a file that exists; this file holds the rest of the order: body, link, hash, what a drawing may be,
// caps, version first, compare and swap, own write, ledger, event.
// Mutations that must turn it red: skip `rules.check`; read a missing file as `missing`; replace against the empty
// file's sha instead of "still missing"; keep the ledger in `.chamber/edits.json`; drop `fullMessage`; name board.json
// in the event.

import assert from 'node:assert/strict';
import { lstat, mkdir, mkdtemp, readdir, readFile, rm, symlink, writeFile } from 'node:fs/promises';
import type { AddressInfo } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { test, type TestContext } from 'node:test';

import type { ApiErrorBody, BoardPatchResponse, BoardReadResponse } from '../../../src/shared/api.ts';
import type { BoardOp } from '../../../src/shared/board/schema.ts';
import { serializeBoard } from '../../../src/shared/board/serialize.ts';
import { DRAWING_PLACE_MESSAGE, DRAWING_TYPE_MESSAGE, DRAWING_WALL_MESSAGE, emptyDrawings } from '../../../src/shared/drawings.ts';
import { BOARD_FILE_BYTES_MAX, BOARD_ITEMS_MAX, BOARD_READ_INLINE_BYTES_MAX } from '../../../src/shared/limits.ts';
import type { ChangeEvent } from '../../../src/shared/types.ts';
import { createChangeHub } from '../../../src/service/changes.ts';
import {
  createDrawingsStore,
  DRAWINGS_FULL_MESSAGE,
  DRAWINGS_LINK_MESSAGE,
  DRAWINGS_NEWER_MESSAGE,
  DRAWINGS_SAVE_REFUSED_MESSAGE,
  DRAWINGS_SAVE_TOO_LARGE_MESSAGE,
  DRAWINGS_SEQ_REUSED_MESSAGE,
  DRAWINGS_STALE_MESSAGE,
  DRAWINGS_TOO_LARGE_MESSAGE,
} from '../../../src/service/drawings/store.ts';
import { editPastVersionsMessage } from '../../../src/service/edits/pipeline.ts';
import { ApiError, createRouter, createServiceServer, listenLoopback } from '../../../src/service/http.ts';
import { replaceFileIfHashUnchanged } from '../../../src/service/paths.ts';
import { registerDrawingsRoutes } from '../../../src/service/routes/drawings.ts';
import { ensureVersionsService } from '../../../src/service/versions.ts';
import { createFakeContext } from '../../helpers/fake-context.ts';
import { useTmpRoot } from '../../helpers/tmp-root.ts';
import { sha256, WRITER } from '../whiteboard/board-fixtures.ts';

const TOKEN = 'drawings-token-0123456789abcdef';
const EMPTY = serializeBoard(emptyDrawings());
const DESIGN = `${JSON.stringify({ version: 1, kind: 'canvas', title: 'Shop', walls: [{ id: 'main', name: 'Main' }, { id: 'old', name: 'Old' }], screens: [{ id: 'home', title: 'Home', wall: 'main' }] }, null, 3)}\n`;
const LAYOUT = `${JSON.stringify({ schema: 'design-chamber/layout@1', walls: { added: [{ id: 'mine', name: 'Mine' }], removed: ['old'] }, later: true })}\n`;
const HOME = '<h1>Home</h1>';

const text = (id: string, words: string, page = 'main', extra: Record<string, unknown> = {}): BoardOp => ({ op: 'add', page, item: { id, type: 'text', x: 10, y: 20, w: 200, h: 40, text: words, ...extra } as never });
const page = (id: string, title: string, index = 1): BoardOp => ({ op: 'page-add', page: { id, title, parent: null }, index });

const rigOf = async (t: TestContext, drawings: string | null = null) => {
  const tmp = await useTmpRoot(t, 'dc-drawings-');
  const hub = createChangeHub('drawings-epoch');
  const events: ChangeEvent[] = [];
  hub.subscribe((event) => events.push(event));
  const ctx = createFakeContext({ root: tmp.root, overrides: { hub } });
  t.after(() => ctx.dispose());
  const dir = await tmp.writeDesign('shop', { 'design.json': DESIGN, 'layout.json': LAYOUT, 'screens/home.html': HOME });
  const file = path.join(dir, 'drawings.json');
  if (drawings !== null) await writeFile(file, drawings);
  const router = createRouter({ token: TOKEN, log: ctx.log });
  registerDrawingsRoutes(router, ctx);
  const server = createServiceServer(router);
  await listenLoopback(server, 0);
  t.after(() => new Promise<void>((resolve) => server.close(() => resolve())));
  const { port } = server.address() as AddressInfo;
  const call = async (method: string, url: string, body?: unknown, token: string = TOKEN) => {
    const answer = await fetch(`http://127.0.0.1:${port}/designs${url}`, { method, headers: { authorization: `Bearer ${token}` }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
    const raw = await answer.text();
    return { status: answer.status, raw, json: (raw.startsWith('{') ? JSON.parse(raw) : null) as unknown };
  };
  let seq = 0;
  const save = async (base: string, ops: unknown[], extra: Record<string, unknown> = {}) => call('POST', '/shop/drawings/patch', { base, writer: WRITER, seq: (seq += 1), ops, ...extra });
  const saved = async (base: string, ops: unknown[]): Promise<BoardPatchResponse> => {
    const answer = await save(base, ops);
    assert.equal(answer.status, 200, answer.raw);
    return answer.json as BoardPatchResponse;
  };
  const refused = async (base: string, ops: unknown[], status: number, message: string): Promise<void> => {
    const answer = await save(base, ops);
    assert.equal(answer.status, status, answer.raw);
    assert.equal((answer.json as ApiErrorBody).message, message);
  };
  const read = async (query = ''): Promise<BoardReadResponse> => {
    const answer = await call('GET', `/shop/drawings${query}`);
    assert.equal(answer.status, 200, answer.raw);
    return answer.json as BoardReadResponse;
  };
  const now = (): Promise<string | null> => readFile(file, 'utf8').catch(() => null);
  const versions = async () => (await ensureVersionsService(ctx).list('shop')).versions;
  return { tmp, ctx, dir, file, events, call, save, saved, refused, read, now, versions };
};

test('a canvas nobody has drawn on reads as an empty file with its sha, and reading makes nothing', async (t) => {
  const rig = await rigOf(t);
  const answer = await rig.read('?fallback=last-good');
  assert.deepEqual(answer, { state: 'ok', sha: sha256(EMPTY), bytes: Buffer.byteLength(EMPTY), text: EMPTY, chunk: null, problems: [], lastGood: null, media: { bytes: 0, files: 0 }, comments: [] });
  assert.equal(await rig.now(), null);
  assert.deepEqual((await readdir(rig.dir)).sort(), ['design.json', 'layout.json', 'screens']);
});

test('the first save makes the file, takes the version first, and says whose change it was', async (t) => {
  const rig = await rigOf(t);
  const answer = await rig.saved(sha256(EMPTY), [text('d_1', 'Start here')]);
  const written = await rig.now();
  assert.ok(written !== null);
  assert.equal(answer.sha, sha256(written));
  assert.match(written, /"text":"Start here"/);
  assert.equal((await rig.read()).text, written);
  // The version holds the design as it was before the drawing: no drawings file in it.
  assert.ok(answer.version !== null);
  assert.equal(answer.version.reason, 'user-edit');
  const { source } = await ensureVersionsService(rig.ctx).readTree('shop', answer.version.id);
  assert.equal(await source.read('drawings.json'), null);
  const files = rig.events.filter((event) => event.kind === 'files');
  assert.deepEqual(files.map((event) => ({ ...event, seq: 0 })), [{ seq: 0, slug: 'shop', kind: 'files', files: ['drawings.json'], origin: 'user', writer: WRITER, sha: answer.sha }]);
  // The watcher finds these bytes already known as the service's own.
  assert.equal(await rig.ctx.selfWrites.isEcho('shop', 'drawings.json', rig.dir), true);
});

test('design.json, layout.json and the screens are byte for byte the same after 20 drawings, and nothing else is left', async (t) => {
  const rig = await rigOf(t);
  let base = sha256(EMPTY);
  for (let n = 0; n < 20; n += 1) base = (await rig.saved(base, [text(`d_${n}`, `Note ${n}`)])).sha;
  assert.equal(await readFile(path.join(rig.dir, 'design.json'), 'utf8'), DESIGN);
  assert.equal(await readFile(path.join(rig.dir, 'layout.json'), 'utf8'), LAYOUT);
  assert.equal(await readFile(path.join(rig.dir, 'screens', 'home.html'), 'utf8'), HOME);
  assert.deepEqual((await readdir(rig.dir)).sort(), ['.chamber', '.versions', 'design.json', 'drawings.json', 'layout.json', 'screens']);
  assert.ok((await rig.versions()).length <= 2, 'a run of drawing is one version, not twenty');
});

test('a wrong token, a body with another field and a bad query are refused before anything is read or written', async (t) => {
  const rig = await rigOf(t);
  const body = { base: sha256(EMPTY), writer: WRITER, seq: 1, ops: [text('d_1', 'x')] };
  assert.equal((await rig.call('POST', '/shop/drawings/patch', body, 'wrong')).status, 401);
  assert.equal((await rig.call('GET', '/shop/drawings', undefined, 'wrong')).status, 401);
  for (const extra of [{ file: '../design.json' }, { wall: 'main' }, { base: 'nope' }, { writer: 'w_../x' }, { seq: -1 }, { ops: 'all' }, { ops: [{ op: 'explode' }] }]) {
    assert.equal((await rig.call('POST', '/shop/drawings/patch', { ...body, ...extra })).status, 400, JSON.stringify(extra));
  }
  assert.equal((await rig.call('GET', '/shop/drawings?fallback=anything')).status, 400);
  assert.equal((await rig.call('GET', '/shop/drawings/chunk?key=../design.json&n=0')).status, 400);
  assert.equal((await rig.call('GET', `/shop/drawings/chunk?key=${sha256(EMPTY)}&n=1e3`)).status, 400);
  assert.equal((await rig.call('GET', `/shop/drawings/chunk?key=${sha256(EMPTY)}&n=0`)).status, 409);
  assert.equal(await rig.now(), null);
  assert.deepEqual(await rig.versions(), []);
});

test('a drawings file that is a link is refused on read and on save, to a file, to nowhere or to the design itself; its target is never touched', async (t) => {
  const outsideDir = await mkdtemp(path.join(os.tmpdir(), 'dc-drawings-outside-'));
  t.after(() => rm(outsideDir, { recursive: true, force: true }));
  const outside = path.join(outsideDir, 'mine.json');
  await writeFile(outside, EMPTY);
  const rig = await rigOf(t);
  for (const target of [outside, path.join(outsideDir, 'nowhere.json'), path.join(rig.dir, 'design.json')]) {
    try {
      await symlink(target, rig.file);
    } catch {
      return t.skip('this platform does not allow symlinks here');
    }
    const answer = await rig.read();
    assert.equal(answer.state, 'link', target);
    assert.equal(answer.text, null);
    assert.equal(answer.problems[0]?.message, DRAWINGS_LINK_MESSAGE);
    await rig.refused(sha256(EMPTY), [text('d_1', 'x')], 422, DRAWINGS_LINK_MESSAGE);
    assert.ok((await lstat(rig.file)).isSymbolicLink());
    await rm(rig.file);
  }
  assert.equal(await readFile(outside, 'utf8'), EMPTY);
  assert.deepEqual(await readdir(outsideDir), ['mine.json']);
  assert.equal(await readFile(path.join(rig.dir, 'design.json'), 'utf8'), DESIGN);
  await mkdir(rig.file);
  await rig.refused(sha256(EMPTY), [text('d_1', 'x')], 422, DRAWINGS_LINK_MESSAGE);
});

test('a save made on another file is stale: a wrong base, a file that is gone, one that has appeared, a half-written one', async (t) => {
  const rig = await rigOf(t);
  await rig.refused(sha256('other'), [text('d_1', 'x')], 409, DRAWINGS_STALE_MESSAGE);
  assert.equal(await rig.now(), null, 'a missing file is only made from the empty one');
  const agent = serializeBoard({ schema: 'design-chamber/board@1', pages: [{ id: 'main', title: 'Main', items: [{ id: 'a_1', type: 'text', x: 0, y: 0, w: 100, h: 40, text: 'Agent' }] }] } as never);
  await writeFile(rig.file, agent);
  await rig.refused(sha256(EMPTY), [text('d_1', 'x')], 409, DRAWINGS_STALE_MESSAGE);
  assert.equal(await rig.now(), agent);
  const half = agent.slice(0, 80);
  await writeFile(rig.file, half);
  assert.equal((await rig.read()).state, 'invalid');
  await rig.refused(sha256(half), [text('d_1', 'x')], 409, DRAWINGS_STALE_MESSAGE);
  assert.equal(await rig.now(), half);
  assert.deepEqual(await rig.versions(), []);
});

test('a file that appears between the check and the write is never written over', async (t) => {
  const rig = await rigOf(t);
  const agent = EMPTY.replace('Main', 'By the agent');
  const store = createDrawingsStore(rig.ctx, {
    replaceFile: async (file, expected, data) => {
      assert.equal(expected, null, 'the first save asks for a file that is still missing');
      await writeFile(file, agent);
      return replaceFileIfHashUnchanged(file, expected, data);
    },
  });
  const run = store.patch({ slug: 'shop', dir: rig.dir }, { base: sha256(EMPTY), writer: WRITER, seq: 90, ops: [text('d_1', 'Mine')] });
  await assert.rejects(run, (error) => error instanceof ApiError && error.code === 'stale');
  assert.equal(await rig.now(), agent);
  assert.equal(await rig.ctx.selfWrites.isEcho('shop', 'drawings.json', rig.dir), false);
  assert.deepEqual(rig.events.filter((event) => event.origin === 'user'), []);
  // The very same bytes as the empty file: still someone else's file, and still only stale.
  await writeFile(rig.file, EMPTY);
  assert.equal((await rig.save(sha256(EMPTY), [text('d_1', 'Mine')])).status, 200, 'read again, it is the file the change is made on');
});

test('only a drawing on a wall of this canvas is saved', async (t) => {
  const rig = await rigOf(t);
  const base = sha256(EMPTY);
  await rig.refused(base, [{ op: 'add', page: 'main', item: { id: 's', type: 'sticky', x: 0, y: 0, w: 100, h: 100, text: 'x' } }], 422, DRAWING_TYPE_MESSAGE);
  await rig.refused(base, [text('d_1', 'fine'), { op: 'add', page: 'main', item: { id: 'i', type: 'image', x: 0, y: 0, w: 100, h: 100, src: 'assets/a.png' } }], 422, DRAWING_TYPE_MESSAGE);
  await rig.refused(base, [page('nowhere', 'Nowhere')], 422, DRAWING_WALL_MESSAGE);
  await rig.refused(base, [page('old', 'Old')], 422, DRAWING_WALL_MESSAGE);
  await rig.refused(base, [text('d_1', 'far', 'main', { x: 100_001 })], 422, DRAWING_PLACE_MESSAGE);
  assert.equal(await rig.now(), null);
  assert.deepEqual(await rig.versions(), []);
  // A wall the user added in layout.json is a wall.
  const { sha } = await rig.saved(base, [page('mine', 'Mine'), text('d_1', 'On mine', 'mine')]);
  // The wall goes: what is drawn there stays in the file and can still change.
  await writeFile(path.join(rig.dir, 'layout.json'), '{"schema":"design-chamber/layout@1"}\n');
  await rig.saved(sha, [{ op: 'set', id: 'd_1', props: { text: 'Still here' } }, text('d_2', 'And another', 'mine')]);
  assert.match((await rig.now()) ?? '', /Still here/);
});

test('while design.json is half written the walls are not known: the save is asked to come again', async (t) => {
  const rig = await rigOf(t);
  await rig.saved(sha256(EMPTY), [text('d_1', 'x')]);
  await writeFile(path.join(rig.dir, 'design.json'), DESIGN.slice(0, 60));
  await rig.refused(sha256((await rig.now()) ?? ''), [page('mine', 'Mine')], 409, DRAWINGS_STALE_MESSAGE);
});

test('the caps: one item too many, a file over 5 MB and a result that breaks the rules are refused, nothing is written', async (t) => {
  const items = Array.from({ length: BOARD_ITEMS_MAX - 1 }, (_unused, n) => ({ id: `d_${n}`, type: 'text', x: n, y: 0, w: 100, h: 40, text: 'x' }));
  const full = serializeBoard({ schema: 'design-chamber/board@1', pages: [{ id: 'main', title: 'Main', items }] } as never);
  const rig = await rigOf(t, full);
  await rig.refused(sha256(full), [text('one', 'fits'), text('two', 'does not')], 422, DRAWINGS_FULL_MESSAGE);
  await rig.refused(sha256(full), [{ op: 'set', id: 'd_1', props: { w: -5 } }], 422, DRAWINGS_SAVE_REFUSED_MESSAGE);
  const store = createDrawingsStore(rig.ctx);
  const big = Array.from({ length: 700 }, (_unused, n): BoardOp => ({ op: 'set', id: `d_${n}`, props: { text: 'y'.repeat(9_000) } }));
  await assert.rejects(store.patch({ slug: 'shop', dir: rig.dir }, { base: sha256(full), writer: WRITER, seq: 70, ops: big }), (error) => error instanceof ApiError && error.message === DRAWINGS_SAVE_TOO_LARGE_MESSAGE);
  assert.equal((await rig.now()) === full, true);
  await writeFile(rig.file, `${' '.repeat(BOARD_FILE_BYTES_MAX)}{}`);
  const answer = await rig.read();
  assert.equal(answer.state, 'too-large');
  assert.equal(answer.problems[0]?.message, DRAWINGS_TOO_LARGE_MESSAGE);
  assert.deepEqual(await rig.versions(), []);
});

test('the same writer and number saves once, also when the answer to the first save was lost', async (t) => {
  const rig = await rigOf(t);
  const body = { base: sha256(EMPTY), writer: WRITER, seq: 500, ops: [text('d_1', 'Once')] };
  const first = await rig.call('POST', '/shop/drawings/patch', body);
  const again = await rig.call('POST', '/shop/drawings/patch', body);
  assert.equal(first.status, 200);
  assert.equal(again.raw, first.raw);
  assert.equal(rig.events.filter((event) => event.origin === 'user').length, 1);
  const other = await rig.call('POST', '/shop/drawings/patch', { ...body, ops: [text('d_2', 'Other')] });
  assert.equal(other.status, 400);
  assert.equal((other.json as ApiErrorBody).message, DRAWINGS_SEQ_REUSED_MESSAGE);
});

test('hand changes go in a file of their own: the design\'s edits.json, with its undo and hand edits, is never touched', async (t) => {
  const rig = await rigOf(t);
  const edits = '{"v":1,"seq":4,"ledger":[{"seq":4,"kind":"text"}],"dropped":0,"undo":[{"id":"u"}]}\n';
  await rig.tmp.write('shop/.chamber/edits.json', edits);
  await rig.saved(sha256(EMPTY), [text('d_1', 'Say this')]);
  assert.equal(await readFile(path.join(rig.dir, '.chamber', 'edits.json'), 'utf8'), edits);
  const own = JSON.parse(await readFile(path.join(rig.dir, '.chamber', 'drawings-edits.json'), 'utf8')) as { ledger: { kind: string; page: string; added: { id: string; type: string; text: string }[] }[] };
  assert.equal(own.ledger.length, 1);
  assert.deepEqual({ kind: own.ledger[0]?.kind, page: own.ledger[0]?.page, added: own.ledger[0]?.added }, { kind: 'board', page: 'main', added: [{ id: 'd_1', type: 'text', text: 'Say this' }] });
});

test('versions hold the drawings and Restore brings them back; the last good one is found while the file is broken', async (t) => {
  const rig = await rigOf(t);
  const versions = ensureVersionsService(rig.ctx);
  await rig.saved(sha256(EMPTY), [text('d_1', 'Keep me')]);
  const drawn = await rig.now();
  const kept = await versions.snapshot('shop', 'manual', { label: 'With drawings' });
  assert.ok(kept !== null);
  await writeFile(rig.file, '{ broken');
  const broken = await rig.read('?fallback=last-good');
  assert.equal(broken.state, 'invalid');
  assert.equal(broken.lastGood?.versionId, kept.id);
  assert.ok(broken.problems.every((problem) => !problem.message.includes('board.json')), 'a problem names the file it is in');
  await versions.restore('shop', kept.id);
  assert.equal(await rig.now(), drawn);
});

test('a file from a newer build is read only, and items and keys this build does not know survive a save', async (t) => {
  const newer = EMPTY.replace('board@1', 'board@2');
  const rig = await rigOf(t, newer);
  assert.equal((await rig.read()).state, 'newer');
  await rig.refused(sha256(newer), [text('d_1', 'x')], 409, DRAWINGS_NEWER_MESSAGE);
  assert.equal(await rig.now(), newer);
  const odd = `${JSON.stringify({ schema: 'design-chamber/board@1', later: { a: 1 }, pages: [{ id: 'main', title: 'Main', items: [{ id: 'h', type: 'hologram', x: 0, y: 0, w: 10, h: 10, beam: 'blue' }, { id: 's', type: 'sticky', x: 50, y: 0, w: 100, h: 100, text: 'The agent wrote this' }] }] })}\n`;
  await writeFile(rig.file, odd);
  await rig.saved(sha256(odd), [text('d_1', 'Mine')]);
  const after = JSON.parse((await rig.now()) ?? '') as { later: unknown; pages: { items: Record<string, unknown>[] }[] };
  assert.deepEqual(after.later, { a: 1 });
  assert.equal(after.pages[0]?.items[0]?.beam, 'blue');
  assert.deepEqual(after.pages[0]?.items.map((item) => item.id), ['h', 's', 'd_1']);
});

test('a file too big for one answer comes in chunks, and the pieces are the file', async (t) => {
  const items = Array.from({ length: 200 }, (_unused, n) => ({ id: `d_${n}`, type: 'text', x: n, y: 0, w: 100, h: 40, text: 'é'.repeat(4_000) }));
  const big = serializeBoard({ schema: 'design-chamber/board@1', pages: [{ id: 'main', title: 'Main', items }] } as never);
  assert.ok(Buffer.byteLength(big) > BOARD_READ_INLINE_BYTES_MAX);
  const rig = await rigOf(t, big);
  const answer = await rig.read();
  assert.equal(answer.text, null);
  assert.ok(answer.chunk !== null);
  let whole = '';
  for (let n = 0; n < answer.chunk.count; n += 1) whole += (await rig.call('GET', `/shop/drawings/chunk?key=${answer.chunk.key}&n=${n}`)).raw;
  assert.equal(whole === big, true);
});

test('a save that would leave the design too large to keep versions of is refused in the design\'s own words', async (t) => {
  const rig = await rigOf(t);
  const real = ensureVersionsService(rig.ctx);
  let asked: readonly (readonly [string, Uint8Array])[] = [];
  const versions: typeof real = {
    ...real,
    userEdit: async (_slug, _reason, steps) => {
      const growth = steps.grows?.(await steps.precheck());
      assert.ok(growth !== undefined, 'the versions are asked');
      asked = growth.files;
      throw new ApiError('invalid', growth.refusal('bytes'));
    },
  };
  const run = createDrawingsStore(rig.ctx, { versions }).patch({ slug: 'shop', dir: rig.dir }, { base: sha256(EMPTY), writer: WRITER, seq: 1, ops: [text('d_1', 'x')] });
  await assert.rejects(run, (error) => error instanceof ApiError && error.message === editPastVersionsMessage('bytes'));
  assert.deepEqual(asked.map(([rel]) => rel), ['drawings.json']);
  assert.equal(await rig.now(), null);
});

test('Undo may put back a sticky and a far-off place this canvas held, seen by a read or a save; another canvas and a new item may not', async (t) => {
  const sticky = { id: 'ag', type: 'sticky', x: 0, y: 0, w: 100, h: 100, text: 'x' };
  const far = { id: 'far', type: 'text', x: 150_000, y: 0, w: 100, h: 40, text: 'x' };
  const full = serializeBoard({ ...emptyDrawings(), pages: [{ id: 'main', title: 'Main', items: [sticky, far] as never }] });
  const rig = await rigOf(t, full);
  const sha = async (): Promise<string> => sha256((await rig.now()) ?? '');
  await rig.saved(await sha(), [{ op: 'remove', id: 'ag' }, { op: 'set', id: 'far', props: { x: 0 } }]);
  await rig.refused(await sha(), [{ op: 'add', page: 'main', item: { ...sticky, id: 'new' } }], 422, DRAWING_TYPE_MESSAGE);
  await rig.refused(await sha(), [{ op: 'set', id: 'far', props: { x: 150_001 } }], 422, DRAWING_PLACE_MESSAGE);
  await rig.saved(await sha(), [{ op: 'add', page: 'main', item: sticky }, { op: 'set', id: 'far', props: { x: 150_000 } }] as never);
  const back = ((JSON.parse((await rig.now()) ?? '') as { pages: { items: { id: string; x: number }[] }[] }).pages[0]?.items ?? []).map((item) => `${item.id} ${item.x}`).sort();
  assert.deepEqual(back, ['ag 0', 'far 150000']);

  // Only read, then taken out by the agent: what a view showed can be put back too.
  await writeFile(rig.file, serializeBoard({ ...emptyDrawings(), pages: [{ id: 'main', title: 'Main', items: [{ ...sticky, id: 'seen' }] as never }] }));
  assert.equal((await rig.call('GET', '/shop/drawings')).status, 200);
  await writeFile(rig.file, EMPTY);
  await rig.saved(sha256(EMPTY), [{ op: 'add', page: 'main', item: { ...sticky, id: 'seen' } }]);
});

test('what one canvas held says nothing about another', async (t) => {
  const sticky = { id: 'ag', type: 'sticky', x: 0, y: 0, w: 100, h: 100, text: 'x' };
  const tmp = await useTmpRoot(t, 'dc-drawings-two-');
  const ctx = createFakeContext({ root: tmp.root });
  t.after(() => ctx.dispose());
  const one = await tmp.writeDesign('one', { 'design.json': DESIGN, 'screens/home.html': HOME, 'drawings.json': serializeBoard({ ...emptyDrawings(), pages: [{ id: 'main', title: 'Main', items: [sticky] as never }] }) });
  const two = await tmp.writeDesign('two', { 'design.json': DESIGN, 'screens/home.html': HOME });
  const store = createDrawingsStore(ctx);
  await store.read({ slug: 'one', dir: one });
  await assert.rejects(store.patch({ slug: 'two', dir: two }, { base: sha256(EMPTY), writer: WRITER, seq: 1, ops: [{ op: 'add', page: 'main', item: sticky }] }), (error) => error instanceof ApiError && error.message === DRAWING_TYPE_MESSAGE);
});

// `old` is a wall of design.json, `mine` one the user added in layout.json.
for (const { wall, file, whole, now } of [
  { wall: 'old', file: 'design.json', whole: DESIGN, now: null },
  { wall: 'mine', file: 'layout.json', whole: LAYOUT, now: LAYOUT.slice(0, 60) },
]) {
  test(`while ${file} is ${now === null ? 'gone' : 'half written'} no wall is called gone: the save is asked to come again`, async (t) => {
    const base = sha256(EMPTY);
    const rig = await rigOf(t);
    if (wall === 'old') await rm(path.join(rig.dir, 'layout.json'));
    const target = path.join(rig.dir, file);
    if (now === null) await rm(target);
    else await writeFile(target, now);
    const ops = [page(wall, wall), text('d_1', 'Kept', wall)];
    await rig.refused(base, ops, 409, DRAWINGS_STALE_MESSAGE);
    // Only the wall is in doubt: another refusal is as sure as ever.
    await rig.refused(base, [{ op: 'add', page: 'main', item: { id: 's', type: 'sticky', x: 0, y: 0, w: 100, h: 100, text: 'x' } }], 422, DRAWING_TYPE_MESSAGE);
    await rig.refused(base, [text('d_2', 'far', 'main', { x: 100_001 })], 422, DRAWING_PLACE_MESSAGE);
    assert.equal(await rig.now(), null, file);
    await writeFile(target, whole);
    await rig.saved(base, ops);
    assert.match((await rig.now()) ?? '', /Kept/, file);
  });
}

test('a canvas with no design.json still saves what is drawn on its main wall', async (t) => {
  const rig = await rigOf(t);
  await rm(path.join(rig.dir, 'design.json'));
  await rig.saved(sha256(EMPTY), [text('d_1', 'On main')]);
  assert.match((await rig.now()) ?? '', /On main/);
});

// ---- an old version never takes the drawings on the canvas away ----

test('Restore leaves the drawings on the canvas as they are, whether the version has other drawings or none', async (t) => {
  const rig = await rigOf(t);
  const versions = ensureVersionsService(rig.ctx);
  const before = await versions.snapshot('shop', 'manual', { label: 'Before any drawing' });
  await rig.saved(sha256(EMPTY), [text('d_1', 'First')]);
  const first = await versions.snapshot('shop', 'manual', { label: 'First drawing' });
  await rig.saved(sha256((await rig.now()) ?? ''), [text('d_2', 'Second')]);
  await writeFile(path.join(rig.dir, 'screens/home.html'), '<h1>New</h1>');
  const current = await rig.now();
  assert.ok(before !== null && first !== null && current !== null);

  await versions.restore('shop', first.id);
  assert.equal(await rig.now(), current, 'a version with other drawings does not write over them');
  assert.equal(await readFile(path.join(rig.dir, 'screens/home.html'), 'utf8'), HOME, 'the rest of the version is back');
  await versions.restore('shop', before.id);
  assert.equal(await rig.now(), current, 'a version from before the first drawing does not delete them');
  const again = await rig.versions();
  await versions.restore('shop', again[0]?.id ?? '');
  assert.equal(await rig.now(), current, 'and neither does the next restore');
});

test('an old version answers the drawings it had, whole or in chunks, and none when it had none', async (t) => {
  const rig = await rigOf(t);
  const versions = ensureVersionsService(rig.ctx);
  const before = await versions.snapshot('shop', 'manual', { label: 'Before any drawing' });
  await rig.saved(sha256(EMPTY), [text('d_1', 'First')]);
  const then = (await rig.now()) ?? '';
  const first = await versions.snapshot('shop', 'manual', { label: 'First drawing' });
  await rig.saved(sha256(then), [text('d_2', 'Second')]);
  const now = await rig.now();
  assert.ok(before !== null && first !== null);
  const at = async (vid: string): Promise<BoardReadResponse> => (await rig.call('GET', `/shop/drawings?version=${vid}`)).json as BoardReadResponse;
  assert.deepEqual([(await at(first.id)).state, (await at(first.id)).text], ['ok', then]);
  assert.equal((await at(before.id)).state, 'missing');
  assert.equal((await rig.call('GET', '/shop/drawings?version=..%2f..')).status, 400);
  assert.equal((await rig.call('GET', '/shop/drawings?version=v999')).status, 404);

  // Too large for one answer: in chunks, cut from the version and never from the file now.
  const large = serializeBoard({ schema: 'design-chamber/board@1', pages: [{ id: 'main', title: 'Main', items: Array.from({ length: 200 }, (_, i) => ({ id: `d_${i}`, type: 'text', x: i, y: 0, w: 200, h: 40, text: 'é'.repeat(Math.ceil(BOARD_READ_INLINE_BYTES_MAX / 300)) })) }] } as never);
  await writeFile(rig.file, large);
  const big = await versions.snapshot('shop', 'manual', { label: 'Many drawings' });
  await writeFile(rig.file, now ?? '');
  const read = await at(big?.id ?? '');
  assert.deepEqual([read.state, read.text, read.chunk?.key], ['ok', null, sha256(large)]);
  const chunk = async (n: number, key = sha256(large)) => rig.call('GET', `/shop/drawings/chunk?key=${key}&n=${n}&version=${big?.id}`);
  let whole = '';
  for (let n = 0; n < (read.chunk?.count ?? 0); n += 1) whole += (await chunk(n)).raw;
  assert.equal(whole, large);
  assert.equal((await chunk(0, sha256('other'))).status, 409);
  assert.equal(await rig.now(), now, 'reading a version changes nothing');
});

test('Restore brings a version\'s drawings back when the canvas has none, and never replaces a newer build\'s file', async (t) => {
  const rig = await rigOf(t);
  const versions = ensureVersionsService(rig.ctx);
  await rig.saved(sha256(EMPTY), [text('d_1', 'Bring me back')]);
  const drawn = await rig.now();
  const kept = await versions.snapshot('shop', 'manual', { label: 'With drawings' });
  assert.ok(kept !== null && drawn !== null);
  await rig.saved(sha256(drawn), [{ op: 'remove', id: 'd_1' }]);
  await versions.restore('shop', kept.id);
  assert.equal(await rig.now(), drawn, 'every drawing was deleted: they are back');
  await rm(rig.file);
  await versions.restore('shop', kept.id);
  assert.equal(await rig.now(), drawn, 'the file was gone: it is back');
  const newer = JSON.stringify({ schema: 'design-chamber/board@9', pages: [] });
  await writeFile(rig.file, newer);
  await versions.restore('shop', kept.id);
  assert.equal(await rig.now(), newer, 'what a newer build wrote stays');
});
