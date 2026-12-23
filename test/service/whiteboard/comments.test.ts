// A whiteboard's comments through the generic comment routes (documentation/specs/phase-4-whiteboard-technical.md
// AD-20; library §A.4 Routes): `POST`, `PATCH`, `DELETE /designs/:slug/comments` and `/comments/mark-sent` take a
// board anchor for a board, keep the comment in `.chamber/artifact-state.json` (never a design.json), emit a `comments`
// event, and `GET /whiteboards/:slug/board` answers them. Pages and canvases keep their element anchors unchanged.
//
// Mutations that must turn this red (each tried once, see the report):
//   - drop the key check in `parseBoardAnchorInput`                → "a hostile anchor"
//   - drop the text length check in `parseBoardAnchorInput`        → "a hostile anchor"
//   - let the route treat a board like a design (skip the item branch) → "add, edit, mark sent, delete"
//   - drop the comments capability check in the artifact store    → "another type without an anchor reader"
//   - write the state without `writeArtifactState`'s .chamber check → "a .chamber that is a link"
//   - raise `COMMENTS_MAX` in the store's `addComment`              → "the 501st comment"
//   - drop the byte cap in the store's `saveState`                  → "comments that would pass the state file's size"
//   - drop the unusable-state refusal (comments, patch, reconcile)  → "a state file this build can't read"
//   - write the parsed view instead of the raw file's entries       → "what this build can't read is kept"

import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readdir, readFile, rm, symlink, writeFile } from 'node:fs/promises';
import type { AddressInfo } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { test, type TestContext } from 'node:test';

import type { BoardReadResponse } from '../../../src/shared/api.ts';
import type { TypedComment } from '../../../src/shared/artifact-types.ts';
import { ANCHOR_TEXT_MAX, ARTIFACT_STATE_MAX_BYTES, COMMENT_BODY_MAX, COMMENTS_MAX } from '../../../src/shared/limits.ts';
import { formatItemText, readOneItem } from '../../../src/service/agent-read.ts';
import { NEWER_TYPE_MESSAGE } from '../../../src/service/artifacts/registry.ts';
import { ensureArtifactStore } from '../../../src/service/artifacts/store.ts';
import { createRouter, createServiceServer, listenLoopback } from '../../../src/service/http.ts';
import { registerCommentsRoutes } from '../../../src/service/routes/comments.ts';
import { registerWhiteboardsRoutes } from '../../../src/service/routes/whiteboards.ts';
import { createDesignStore } from '../../../src/service/store.ts';
import { shippedTypes } from '../artifacts/fake-types.ts';
import { BOARD_TEXT, boardRegistry, setupBoard, SLUG } from './board-fixtures.ts';

const TOKEN = 'board-comments-token-0123456789abc';
const STATE_FILE = '.chamber/artifact-state.json';
const ANCHOR = { kind: 'item', page: 'pg_1', id: 'st_1', rect: { x: 0, y: 0, w: 200, h: 200 }, point: { x: 1, y: 0 }, text: 'Pricing' };
const ELEMENT_ANCHOR = { selector: 'h1', text: 'Home', html: '<h1>Home</h1>', rect: { x: 0, y: 0, w: 10, h: 10 }, point: { x: 0.5, y: 0.5 } };

const serve = async (t: TestContext, options: { shipped?: boolean } = {}) => {
  const rig = await setupBoard(t, { shipped: options.shipped });
  Object.assign(rig.ctx, { store: createDesignStore({ settings: rig.ctx.settings, log: rig.ctx.log, hub: rig.ctx.hub, types: shippedTypes() }) });
  const router = createRouter({ token: TOKEN, log: rig.ctx.log });
  registerCommentsRoutes(router, rig.ctx);
  registerWhiteboardsRoutes(router, rig.ctx);
  const server = createServiceServer(router);
  await listenLoopback(server, 0);
  t.after(() => new Promise<void>((resolve) => server.close(() => resolve())));
  const { port } = server.address() as AddressInfo;
  const call = async (method: string, url: string, body?: unknown, token: string | null = TOKEN) => {
    const answer = await fetch(`http://127.0.0.1:${port}${url}`, {
      method,
      headers: { ...(token === null ? {} : { authorization: `Bearer ${token}` }), ...(body === undefined ? {} : { 'content-type': 'application/json' }) },
      ...(body === undefined ? {} : { body: typeof body === 'string' ? body : JSON.stringify(body) }),
    });
    const text = await answer.text();
    let json: unknown = null;
    try {
      json = JSON.parse(text) as unknown;
    } catch {
      json = null;
    }
    return { status: answer.status, text, json };
  };
  const add = (body: unknown, slug = SLUG, token: string | null = TOKEN) => call('POST', `/designs/${slug}/comments`, body, token);
  const listed = async (): Promise<TypedComment[]> => {
    const read = await call('GET', `/whiteboards/${SLUG}/board`);
    assert.equal(read.status, 200, read.text);
    return (read.json as BoardReadResponse).comments;
  };
  // A page and a canvas beside the board.
  await rig.tmp.write('letter/design.json', { version: 1, kind: 'page', title: 'Letter' });
  await rig.tmp.write('letter/index.html', '<h1>Letter</h1>');
  await rig.tmp.write('shop/design.json', { version: 1, kind: 'canvas', title: 'Shop', screens: [{ id: 'home', title: 'Home' }] });
  await rig.tmp.write('shop/screens/home.html', '<h1>Home</h1>');
  return { rig, call, add, listed };
};

/** Every path under `dir` with its bytes, to prove a refusal wrote nothing. */
const snapshot = async (dir: string): Promise<string[]> => {
  const out: string[] = [];
  for (const entry of await readdir(dir, { withFileTypes: true, recursive: true })) {
    const full = path.join(entry.parentPath, entry.name);
    out.push(entry.isFile() ? `${full}:${(await readFile(full)).toString('base64')}` : `${full}${entry.isSymbolicLink() ? '@' : '/'}`);
  }
  return out.sort();
};

const stateOf = async (rig: Awaited<ReturnType<typeof setupBoard>>): Promise<{ comments: TypedComment[] }> => JSON.parse(await rig.tmp.read(`${SLUG}/${STATE_FILE}`)) as { comments: TypedComment[] };
const commentEvents = (rig: Awaited<ReturnType<typeof setupBoard>>): number => rig.events.filter((event) => event.slug === SLUG && event.kind === 'comments').length;

test('add, edit, mark sent, delete: each kept in .chamber/artifact-state.json, read back by the board read, with a comments event', async (t) => {
  const { rig, call, add, listed } = await serve(t);
  const artifactBefore = await readFile(path.join(rig.dir, 'artifact.json'), 'utf8');
  assert.deepEqual(await listed(), []);

  const created = await add({ anchor: { ...ANCHOR, text: 'Pricing\nfor teams' }, body: 'Make this bigger' });
  assert.equal(created.status, 200, created.text);
  const comment = (created.json as { comment: TypedComment }).comment;
  assert.match(comment.id, /^c_[0-9a-f]{12}$/);
  assert.equal(comment.status, 'open');
  assert.equal(comment.body, 'Make this bigger');
  // The anchor is the adapter's own copy: one line of text, nothing else.
  assert.deepEqual(comment.anchor, { ...ANCHOR, text: 'Pricing for teams' });
  assert.equal(commentEvents(rig), 1);
  assert.deepEqual((await stateOf(rig)).comments.map((entry) => entry.id), [comment.id]);
  assert.deepEqual(await listed(), [comment]);

  const edited = await call('PATCH', `/designs/${SLUG}/comments/${comment.id}`, { body: 'Make this much bigger' });
  assert.equal(edited.status, 200, edited.text);
  assert.equal((edited.json as { comment: TypedComment }).comment.body, 'Make this much bigger');
  const resolved = await call('PATCH', `/designs/${SLUG}/comments/${comment.id}`, { status: 'resolved' });
  assert.equal((resolved.json as { comment: TypedComment }).comment.status, 'resolved');
  await call('PATCH', `/designs/${SLUG}/comments/${comment.id}`, { status: 'open' });
  assert.equal(commentEvents(rig), 4);

  const second = ((await add({ anchor: { ...ANCHOR, id: 'sec_1', text: 'Later' }, body: 'And this' })).json as { comment: TypedComment }).comment;
  const marked = await call('POST', `/designs/${SLUG}/comments/mark-sent`, { ids: [comment.id, 'c_000000000000'], version: 3 });
  assert.equal(marked.status, 200, marked.text);
  const sent = (marked.json as { comments: TypedComment[] }).comments;
  assert.deepEqual(sent.map((entry) => [entry.id, entry.status, entry.sentVersion]), [[comment.id, 'sent', 3]]);
  assert.ok(sent[0]?.sentAt !== null);
  assert.deepEqual((await listed()).map((entry) => [entry.id, entry.status]), [[comment.id, 'sent'], [second.id, 'open']]);

  // Marking nothing that exists writes nothing and says nothing.
  const eventsBefore = commentEvents(rig);
  assert.deepEqual(((await call('POST', `/designs/${SLUG}/comments/mark-sent`, { ids: ['c_000000000000'], version: null })).json as { comments: unknown[] }).comments, []);
  assert.equal(commentEvents(rig), eventsBefore);

  const removed = await call('DELETE', `/designs/${SLUG}/comments/${comment.id}`);
  assert.equal(removed.status, 200, removed.text);
  assert.deepEqual((await listed()).map((entry) => entry.id), [second.id]);
  assert.equal((await call('DELETE', `/designs/${SLUG}/comments/${comment.id}`)).status, 404);
  assert.equal((await call('PATCH', `/designs/${SLUG}/comments/${comment.id}`, { body: 'x' })).status, 404);

  // The agent's files are untouched, a board never gets a design.json, and no temp file is left.
  assert.equal(await readFile(path.join(rig.dir, 'artifact.json'), 'utf8'), artifactBefore);
  assert.equal(await readFile(path.join(rig.dir, 'board.json'), 'utf8'), BOARD_TEXT);
  assert.ok(!(await readdir(rig.dir, { recursive: true })).map(String).some((rel) => rel.endsWith('design.json') || rel.includes('state.json.') || rel.endsWith('.tmp')));
  assert.ok(!(await readdir(path.join(rig.dir, '.chamber'))).includes('state.json'));
});

test('reload: a fresh read of the folder (a new service, dc read and design_read) answers the same comments', async (t) => {
  const { rig, add } = await serve(t);
  const open = ((await add({ anchor: ANCHOR, body: 'Open one' })).json as { comment: TypedComment }).comment;
  await add({ anchor: { kind: 'area', page: 'pg_1', ids: ['st_1', 'sec_1'], rect: { x: 0, y: 0, w: 900, h: 600 }, point: { x: 0.5, y: 0.5 }, text: '' }, body: 'Both of these' });

  // A second service over the same root.
  const again = await serve(t);
  await again.rig.tmp.write(`${SLUG}/${STATE_FILE}`, await rig.tmp.read(`${SLUG}/${STATE_FILE}`));
  assert.deepEqual((await again.listed()).map((entry) => entry.body), ['Open one', 'Both of these']);

  // `dc read` / `design_read` list the open comments with the ids they point at.
  const item = await readOneItem({ root: rig.tmp.root, settings: { version: 1 }, dataDir: rig.tmp.root, now: new Date('2026-12-20T10:00:00.000Z'), slug: SLUG, registry: boardRegistry() });
  assert.ok(item !== null && item.board !== undefined);
  assert.equal(item.openComments, 2);
  assert.deepEqual(item.board.comments.map((entry) => [entry.id, entry.kind, entry.page, entry.ids, entry.body]), [
    [open.id, 'item', 'pg_1', ['st_1'], 'Open one'],
    [item.board.comments[1]?.id, 'area', 'pg_1', ['st_1', 'sec_1'], 'Both of these'],
  ]);
  const text = formatItemText(item, 'whiteboard');
  assert.ok(text.includes(open.id), text);
  assert.ok(text.includes('Open one'), text);
});

test('a hostile anchor or body is refused with 400 and nothing is written', async (t) => {
  const { rig, add, call } = await serve(t);
  const before = await snapshot(rig.tmp.root);
  const bodies: unknown[] = [
    null,
    [],
    'anchor',
    {},
    { body: 'No anchor' },
    { anchor: ANCHOR },
    { anchor: ANCHOR, body: '' },
    { anchor: ANCHOR, body: '   ' },
    { anchor: ANCHOR, body: 5 },
    { anchor: ANCHOR, body: 'x'.repeat(COMMENT_BODY_MAX + 1) },
    { anchor: ANCHOR, body: 'Hi', extra: 1 },
    { anchor: ANCHOR, body: 'Hi', screen: null, viewport: 'laptop' },
    { anchor: null, body: 'Hi' },
    { anchor: 'st_1', body: 'Hi' },
    { anchor: [ANCHOR], body: 'Hi' },
    { anchor: { ...ANCHOR, text: 'x'.repeat(ANCHOR_TEXT_MAX + 1) }, body: 'Hi' },
    { anchor: { ...ANCHOR, text: 'x'.repeat(4_000) }, body: 'Hi' },
    { anchor: { ...ANCHOR, text: 5 }, body: 'Hi' },
    { anchor: { ...ANCHOR, kind: 'element' }, body: 'Hi' },
    { anchor: { ...ANCHOR, page: '../pg_1' }, body: 'Hi' },
    { anchor: { ...ANCHOR, page: 'p'.repeat(65) }, body: 'Hi' },
    { anchor: { ...ANCHOR, id: 'st 1' }, body: 'Hi' },
    { anchor: { ...ANCHOR, id: 'x'.repeat(65) }, body: 'Hi' },
    { anchor: { ...ANCHOR, id: 7 }, body: 'Hi' },
    { anchor: { ...ANCHOR, id: undefined }, body: 'Hi' },
    { anchor: { ...ANCHOR, ids: ['st_1'] }, body: 'Hi' },
    { anchor: { ...ANCHOR, kind: 'area', id: undefined, ids: Array.from({ length: 51 }, (_, n) => `st_${n}`) }, body: 'Hi' },
    { anchor: { ...ANCHOR, rect: { x: 'a', y: 0, w: 1, h: 1 } }, body: 'Hi' },
    { anchor: { ...ANCHOR, rect: { x: 0, y: 0, w: -1, h: 1 } }, body: 'Hi' },
    { anchor: { ...ANCHOR, rect: { x: 1e300, y: 0, w: 1, h: 1 } }, body: 'Hi' },
    { anchor: { ...ANCHOR, rect: { x: 0, y: 0, w: 1, h: 1, z: 0 } }, body: 'Hi' },
    { anchor: { ...ANCHOR, rect: [0, 0, 1, 1] }, body: 'Hi' },
    { anchor: { ...ANCHOR, point: { x: 2, y: 0 } }, body: 'Hi' },
    { anchor: { ...ANCHOR, point: { x: 0, y: 0, z: 0 } }, body: 'Hi' },
    { anchor: { ...ANCHOR, point: null }, body: 'Hi' },
    { anchor: { ...ANCHOR, extra: 'x' }, body: 'Hi' },
    { anchor: { ...ANCHOR, selector: 'h1' }, body: 'Hi' },
    // A design's element anchor is not a board's.
    { anchor: ELEMENT_ANCHOR, body: 'Hi' },
    { screen: null, viewport: 'laptop', anchor: ELEMENT_ANCHOR, body: 'Hi' },
  ];
  for (const body of bodies) {
    const answer = await add(body);
    assert.equal(answer.status, 400, `${JSON.stringify(body)?.slice(0, 200)} → ${answer.text}`);
    assert.equal((answer.json as { error: string }).error, 'bad-request');
  }
  // A body past the service's request cap never reaches the route.
  assert.equal((await add({ anchor: { ...ANCHOR, text: 'x'.repeat(1_000_000) }, body: 'Hi' })).status, 413);
  // Raw JSON a spread can't make: an infinite number, and prototype keys at each level.
  const raw = (anchor: string): string => `{"anchor":${anchor},"body":"Hi"}`;
  const base = JSON.stringify(ANCHOR);
  for (const text of [
    raw(base.replace('"x":0', '"x":1e400')),
    raw(base.replace('"w":200', '"w":1e999')),
    raw(base.replace('{"kind"', '{"__proto__":{"polluted":true},"kind"')),
    raw(base.replace('{"kind"', '{"constructor":{"prototype":{"polluted":true}},"kind"')),
    raw(base.replace('"rect":{', '"rect":{"__proto__":{"z":1},')),
    raw(base.replace('"point":{', '"point":{"__proto__":{"z":1},')),
    `{"__proto__":{"polluted":true},"anchor":${base},"body":"Hi"}`,
  ]) {
    const answer = await add(text);
    assert.equal(answer.status, 400, `${text} → ${answer.text}`);
  }
  assert.equal(({} as Record<string, unknown>).polluted, undefined);
  // A bad edit, a bad id and a bad mark-sent are refused too.
  for (const [method, url, body] of [
    ['PATCH', `/designs/${SLUG}/comments/c_000000000000`, {}],
    ['PATCH', `/designs/${SLUG}/comments/c_000000000000`, { status: 'gone' }],
    ['PATCH', `/designs/${SLUG}/comments/not-an-id`, { body: 'x' }],
    ['DELETE', `/designs/${SLUG}/comments/not-an-id`, undefined],
    ['POST', `/designs/${SLUG}/comments/mark-sent`, { ids: [], version: null }],
    ['POST', `/designs/${SLUG}/comments/mark-sent`, { ids: ['../x'], version: null }],
    ['POST', `/designs/${SLUG}/comments/mark-sent`, { ids: ['c_000000000000'], version: 'one' }],
  ] as const) {
    const answer = await call(method, url, body);
    assert.equal(answer.status, 400, `${method} ${url} → ${answer.text}`);
  }
  assert.deepEqual(await snapshot(rig.tmp.root), before);
  // The longest text is taken.
  assert.equal((await add({ anchor: { ...ANCHOR, text: 'x'.repeat(ANCHOR_TEXT_MAX) }, body: 'x'.repeat(COMMENT_BODY_MAX) })).status, 200);
});

test('a missing or wrong token is refused and nothing is written', async (t) => {
  const { rig, add, call } = await serve(t);
  const before = await snapshot(rig.tmp.root);
  for (const token of [null, 'wrong-token']) {
    assert.equal((await add({ anchor: ANCHOR, body: 'Hi' }, SLUG, token)).status, 401);
    assert.equal((await call('POST', `/designs/${SLUG}/comments/mark-sent`, { ids: ['c_000000000000'], version: null }, token)).status, 401);
    assert.equal((await call('GET', `/whiteboards/${SLUG}/board`, undefined, token)).status, 401);
  }
  assert.deepEqual(await snapshot(rig.tmp.root), before);
});

test('a board anchor on a page or a canvas is refused, and their element comments work as before (state.json, no artifact state)', async (t) => {
  const { rig, add, call } = await serve(t);
  for (const slug of ['letter', 'shop']) {
    const before = await snapshot(path.join(rig.tmp.root, slug));
    for (const body of [{ anchor: ANCHOR, body: 'Hi' }, { screen: slug === 'shop' ? 'home' : null, viewport: 'laptop', anchor: ANCHOR, body: 'Hi' }]) {
      const answer = await add(body, slug);
      assert.equal(answer.status, 400, answer.text);
    }
    assert.deepEqual(await snapshot(path.join(rig.tmp.root, slug)), before);

    const created = await add({ screen: slug === 'shop' ? 'home' : null, viewport: 'laptop', anchor: ELEMENT_ANCHOR, body: 'Element comment' }, slug);
    assert.equal(created.status, 200, created.text);
    const comment = (created.json as { comment: { id: string; viewport: string; screen: string | null } }).comment;
    assert.equal(comment.viewport, 'laptop');
    // A design's own looser body is unchanged: an extra key is still ignored.
    assert.equal((await add({ screen: slug === 'shop' ? 'home' : null, viewport: 'laptop', anchor: ELEMENT_ANCHOR, body: 'Again', extra: 1 }, slug)).status, 200);
    assert.equal((await call('PATCH', `/designs/${slug}/comments/${comment.id}`, { status: 'resolved' })).status, 200);
    assert.equal((await call('POST', `/designs/${slug}/comments/mark-sent`, { ids: [comment.id], version: null })).status, 200);
    assert.equal((await call('DELETE', `/designs/${slug}/comments/${comment.id}`)).status, 200);
    const state = JSON.parse(await rig.tmp.read(`${slug}/.chamber/state.json`)) as { comments: unknown[] };
    assert.equal(state.comments.length, 1);
    assert.ok(!(await readdir(path.join(rig.tmp.root, slug), { recursive: true })).map(String).some((rel) => rel.includes('artifact-state')));
    // The board read refuses a design, as before.
    assert.equal((await call('GET', `/whiteboards/${slug}/board`)).status, 409);
  }
});

test('a whiteboard in a build that does not ship the type is the newer-build sentence first, nothing written', async (t) => {
  const { rig, add, call } = await serve(t, { shipped: false });
  const before = await snapshot(rig.tmp.root);
  for (const [method, url, body] of [
    ['POST', `/designs/${SLUG}/comments`, { anchor: ANCHOR, body: 'Hi' }],
    // The check comes before the body: a hostile body gets the same sentence, not a 400.
    ['POST', `/designs/${SLUG}/comments`, { anchor: 5 }],
    ['PATCH', `/designs/${SLUG}/comments/c_000000000000`, { body: 'x' }],
    ['PATCH', `/designs/${SLUG}/comments/not-an-id`, {}],
    ['DELETE', `/designs/${SLUG}/comments/c_000000000000`, undefined],
    ['POST', `/designs/${SLUG}/comments/mark-sent`, { ids: ['c_000000000000'], version: null }],
    ['POST', `/designs/${SLUG}/comments/mark-sent`, null],
  ] as const) {
    const answer = await call(method, url, body);
    assert.equal(answer.status, 409, `${method} ${url} → ${answer.text}`);
    assert.deepEqual(answer.json, { error: 'conflict', message: NEWER_TYPE_MESSAGE });
  }
  assert.equal((await add({ anchor: ANCHOR, body: 'Hi' })).status, 409);
  assert.deepEqual(await snapshot(rig.tmp.root), before);
});

test('another type without an anchor reader answers its sentence and writes nothing', async (t) => {
  const { rig, add } = await serve(t);
  await rig.tmp.write('numbers/artifact.json', { schema: 'design-chamber/artifact@1', type: 'data', title: 'Numbers' });
  await rig.tmp.write('numbers/data.json', '{}');
  const before = await snapshot(rig.tmp.root);
  const answer = await add({ anchor: ANCHOR, body: 'Hi' }, 'numbers');
  assert.equal(answer.status, 409, answer.text);
  assert.equal((answer.json as { message: string }).message, "Data pages can't do that in this version of Design Chamber.");
  assert.deepEqual(await snapshot(rig.tmp.root), before);
});

test('a .chamber that is a link or a file is refused and nothing is written through it', async (t) => {
  const { rig, add } = await serve(t);
  const outside = await mkdtemp(path.join(os.tmpdir(), 'dc-board-comments-'));
  t.after(() => rm(outside, { recursive: true, force: true }));
  await mkdir(path.join(outside, 'inside'));
  const before = await snapshot(outside);
  await symlink(outside, path.join(rig.dir, '.chamber'), 'dir');
  const viaLink = await add({ anchor: ANCHOR, body: 'Hi' });
  assert.ok(viaLink.status >= 400 && viaLink.status < 500, viaLink.text);
  assert.deepEqual(await snapshot(outside), before);
  assert.ok(!(await readdir(outside)).includes('artifact-state.json'));

  await rm(path.join(rig.dir, '.chamber'));
  await writeFile(path.join(rig.dir, '.chamber'), 'not a folder');
  const viaFile = await add({ anchor: ANCHOR, body: 'Hi' });
  assert.ok(viaFile.status >= 400 && viaFile.status < 500, viaFile.text);
  assert.equal(await readFile(path.join(rig.dir, '.chamber'), 'utf8'), 'not a folder');
});

test('a state file that is a link is not written through, and its comments are not read', async (t) => {
  const { rig, add, listed } = await serve(t);
  const outside = await mkdtemp(path.join(os.tmpdir(), 'dc-board-comments-state-'));
  t.after(() => rm(outside, { recursive: true, force: true }));
  const target = path.join(outside, 'victim.json');
  const planted = { version: 1, type: 'whiteboard', created: '2026-12-20T10:00:00.000Z', brief: '', sessionId: null, projectDirectory: null, comments: [{ id: 'c_aaaaaaaaaaaa', anchor: ANCHOR, body: 'Planted', status: 'open', created: '2026-12-20T10:00:00.000Z', sentAt: null, sentVersion: null }] };
  await writeFile(target, JSON.stringify(planted));
  await mkdir(path.join(rig.dir, '.chamber'));
  await symlink(target, path.join(rig.dir, STATE_FILE), 'file');
  assert.deepEqual(await listed(), []);
  const answer = await add({ anchor: ANCHOR, body: 'Hi' });
  assert.ok(answer.status >= 400 && answer.status < 500, answer.text);
  assert.equal(await readFile(target, 'utf8'), JSON.stringify(planted));
});

test('a stored anchor the board no longer accepts is left in the file but not answered', async (t) => {
  const { rig, add, listed } = await serve(t);
  const kept = ((await add({ anchor: ANCHOR, body: 'Good' })).json as { comment: TypedComment }).comment;
  const state = await stateOf(rig);
  const broken = { ...kept, id: 'c_bbbbbbbbbbbb', anchor: { kind: 'item', page: 'pg_1' } };
  await rig.tmp.write(`${SLUG}/${STATE_FILE}`, { ...state, comments: [...state.comments, broken] });
  assert.deepEqual((await listed()).map((entry) => entry.id), [kept.id]);
  // A later write keeps the comment it could not read (the service never drops what it can't judge).
  await add({ anchor: ANCHOR, body: 'Another' });
  assert.ok((await stateOf(rig)).comments.some((entry) => entry.id === broken.id));
});

test('the 501st comment is refused with the sentence, nothing written, no event', async (t) => {
  const { rig, add, listed } = await serve(t);
  for (let count = 0; count < COMMENTS_MAX; count += 1) assert.equal((await add({ anchor: ANCHOR, body: `Note ${count}` })).status, 200);
  assert.equal(commentEvents(rig), COMMENTS_MAX);
  const before = await snapshot(rig.tmp.root);
  const refused = await add({ anchor: ANCHOR, body: 'One too many' });
  assert.equal(refused.status, 409, refused.text);
  assert.deepEqual(refused.json, { error: 'conflict', message: `This whiteboard already carries ${COMMENTS_MAX} comments. Resolve or delete some before adding more.` });
  assert.deepEqual(await snapshot(rig.tmp.root), before);
  assert.equal(commentEvents(rig), COMMENTS_MAX);
  assert.equal((await listed()).length, COMMENTS_MAX);
});

const TOO_LONG = { error: 'conflict', message: 'This whiteboard’s comments are too long to save. Shorten or delete some.' };

test('comments that would pass the state file’s size are refused; every earlier one still lists, and a delete makes room', async (t) => {
  const { rig, call, add, listed } = await serve(t);
  const link = await ensureArtifactStore(rig.ctx).patch(SLUG, { sessionId: 'ses_keepme' });
  assert.equal(link.sessionId, 'ses_keepme');
  const stateFile = path.join(rig.dir, STATE_FILE);
  // 2,000 characters of three bytes each: the cap is met long before 500 comments.
  const body = '漢'.repeat(COMMENT_BODY_MAX);
  const ids: string[] = [];
  let refused: Awaited<ReturnType<typeof add>> | null = null;
  for (let count = 0; count < COMMENTS_MAX && refused === null; count += 1) {
    const answer = await add({ anchor: ANCHOR, body });
    if (answer.status === 200) ids.push((answer.json as { comment: TypedComment }).comment.id);
    else refused = answer;
  }
  assert.ok(refused !== null, 'the size cap was never met');
  assert.equal(refused.status, 409, refused.text);
  assert.deepEqual(refused.json, TOO_LONG);
  assert.ok(ids.length > 100 && ids.length < COMMENTS_MAX, String(ids.length));
  assert.ok((await readFile(stateFile)).byteLength <= ARTIFACT_STATE_MAX_BYTES);
  assert.equal(commentEvents(rig), ids.length);
  assert.deepEqual((await listed()).map((entry) => entry.id), ids);

  // A refusal writes nothing: an edit that grows a comment past the cap, and one more add.
  const short = ((await add({ anchor: ANCHOR, body: 'x' })).json as { comment: TypedComment }).comment;
  const before = await readFile(stateFile);
  const grown = await call('PATCH', `/designs/${SLUG}/comments/${short.id}`, { body });
  assert.equal(grown.status, 409, grown.text);
  assert.deepEqual(grown.json, TOO_LONG);
  assert.deepEqual((await add({ anchor: ANCHOR, body })).json, TOO_LONG);
  assert.deepEqual(await readFile(stateFile), before);
  assert.equal(commentEvents(rig), ids.length + 1);

  // Changes that fit still work at the cap, and a delete makes room for the next comment.
  assert.equal((await call('POST', `/designs/${SLUG}/comments/mark-sent`, { ids: [short.id], version: null })).status, 200);
  assert.equal((await call('DELETE', `/designs/${SLUG}/comments/${ids[0]}`)).status, 200);
  assert.equal((await add({ anchor: ANCHOR, body })).status, 200);
  assert.ok((await readFile(stateFile)).byteLength <= ARTIFACT_STATE_MAX_BYTES);
  assert.equal((await listed()).length, ids.length + 1);
  // The chat link and the created time lived through all of it.
  const state = JSON.parse(await readFile(stateFile, 'utf8')) as { sessionId: string; created: string };
  assert.equal(state.sessionId, 'ses_keepme');
  assert.equal((await ensureArtifactStore(rig.ctx).summary(SLUG) as { created: string }).created, state.created);
});

test('a state file under the cap only because it is tightly packed is saved packed, never past the cap', async (t) => {
  const { rig, call, add, listed } = await serve(t);
  const body = '漢'.repeat(COMMENT_BODY_MAX);
  const comments = Array.from({ length: 165 }, (_, index) => ({ id: `c_${index.toString(16).padStart(12, '0')}`, anchor: ANCHOR, body, status: 'open', created: '2026-12-20T10:00:00.000Z', sentAt: null, sentVersion: null }));
  const packed = JSON.stringify({ version: 1, type: 'whiteboard', created: '2026-12-20T10:00:00.000Z', brief: '', sessionId: null, projectDirectory: null, comments });
  assert.ok(Buffer.byteLength(packed) <= ARTIFACT_STATE_MAX_BYTES && Buffer.byteLength(JSON.stringify(JSON.parse(packed), null, 2)) > ARTIFACT_STATE_MAX_BYTES, 'the fixture must fit packed and not fit spread out');
  await rig.tmp.write(`${SLUG}/${STATE_FILE}`, packed);
  assert.equal((await listed()).length, 165);
  // Spread out it would pass the cap and read as nothing afterwards, so it is saved packed instead.
  assert.equal((await call('DELETE', `/designs/${SLUG}/comments/${comments[0]?.id}`)).status, 200);
  assert.ok((await readFile(path.join(rig.dir, STATE_FILE))).byteLength <= ARTIFACT_STATE_MAX_BYTES);
  assert.deepEqual((await listed()).map((entry) => entry.id), comments.slice(1).map((entry) => entry.id));
  // Adds go on until even the packed form is too long; the file never passes the cap.
  let statuses = '';
  for (let count = 0; count < 20 && !statuses.endsWith('409'); count += 1) statuses += ` ${(await add({ anchor: ANCHOR, body })).status}`;
  assert.match(statuses, /^( 200)+ 409$/);
  assert.ok((await readFile(path.join(rig.dir, STATE_FILE))).byteLength <= ARTIFACT_STATE_MAX_BYTES);
  assert.equal((await listed()).length, 164 + statuses.split(' 200').length - 1);
});

test('a state file this build can’t read (too large, a newer version, not JSON) is never written over', async (t) => {
  const { rig, call, add, listed } = await serve(t);
  const store = ensureArtifactStore(rig.ctx);
  const planted = { id: 'c_aaaaaaaaaaaa', anchor: ANCHOR, body: 'Planted', status: 'open', created: '2026-12-20T10:00:00.000Z', sentAt: null, sentVersion: null };
  const base = { version: 1, type: 'whiteboard', created: '2026-12-20T10:00:00.000Z', brief: '', sessionId: 'ses_keepme', projectDirectory: null, comments: [planted] };
  const files: Record<string, string> = {
    'too large': JSON.stringify({ ...base, padding: 'x'.repeat(ARTIFACT_STATE_MAX_BYTES) }),
    'a newer version': JSON.stringify({ ...base, version: 2 }),
    'not JSON': '{"version": 1, "comments": [',
  };
  const sentence = 'Design Chamber can’t read this whiteboard’s saved comments and chat link, so it left them as they are. A newer Design Chamber may have saved them.';
  for (const [name, text] of Object.entries(files)) {
    await rig.tmp.write(`${SLUG}/${STATE_FILE}`, text);
    const before = await snapshot(rig.tmp.root);
    const events = rig.events.length;
    assert.deepEqual(await listed(), [], name);
    for (const answer of [
      await add({ anchor: ANCHOR, body: 'Hi' }),
      await call('PATCH', `/designs/${SLUG}/comments/${planted.id}`, { body: 'Changed' }),
      await call('PATCH', `/designs/${SLUG}/comments/${planted.id}`, { status: 'resolved' }),
      await call('DELETE', `/designs/${SLUG}/comments/${planted.id}`),
      await call('POST', `/designs/${SLUG}/comments/mark-sent`, { ids: [planted.id], version: null }),
    ]) {
      assert.equal(answer.status, 409, `${name}: ${answer.text}`);
      assert.deepEqual(answer.json, { error: 'conflict', message: sentence }, name);
    }
    // Nor by a chat link, nor by the pick-up that follows a file event.
    await assert.rejects(store.patch(SLUG, { sessionId: 'ses_other' }), { code: 'conflict', message: sentence }, name);
    await store.reconcile(SLUG);
    assert.deepEqual(await snapshot(rig.tmp.root), before, name);
    assert.equal(rig.events.length, events, name);
  }
});

test('what this build can’t read is kept: other comments, their extra keys and unknown top-level keys, through add, edit, mark sent, delete and a chat link', async (t) => {
  const { rig, call, add, listed } = await serve(t);
  const created = '2026-12-20T10:00:00.000Z';
  const good = { id: 'c_aaaaaaaaaaaa', anchor: ANCHOR, body: 'Readable', status: 'open', created, sentAt: null, sentVersion: null, replies: [{ body: 'A reply' }] };
  const strangers = [
    { id: 'c_bbbbbbbbbbbb', anchor: ANCHOR, body: 'Archived', status: 'archived', created, sentAt: null, sentVersion: null },
    { id: 'c_cccccccccccc', anchor: ANCHOR, body: 'y'.repeat(COMMENT_BODY_MAX + 1000), status: 'open', created, sentAt: null, sentVersion: null },
    'not a comment at all',
  ];
  const planted = { version: 1, type: 'whiteboard', created, brief: '', sessionId: null, projectDirectory: null, futureKey: { nested: [1, 2, 3] }, comments: [strangers[0], good, strangers[1], strangers[2]] };
  await rig.tmp.write(`${SLUG}/${STATE_FILE}`, planted);
  const onDisk = async () => JSON.parse(await rig.tmp.read(`${SLUG}/${STATE_FILE}`)) as typeof planted & { comments: unknown[]; sessionId: string | null };
  const keptOthers = async (step: string): Promise<void> => {
    const state = await onDisk();
    assert.deepEqual(state.futureKey, planted.futureKey, step);
    for (const stranger of strangers) assert.ok(state.comments.some((entry) => JSON.stringify(entry) === JSON.stringify(stranger)), `${step}: ${JSON.stringify(stranger).slice(0, 60)}`);
  };
  assert.deepEqual((await listed()).map((entry) => entry.id), [good.id]);

  const added = ((await add({ anchor: ANCHOR, body: 'Mine' })).json as { comment: TypedComment }).comment;
  await keptOthers('add');
  // Order holds: the file's entries where they were, the new comment last.
  assert.deepEqual((await onDisk()).comments.slice(0, 4), planted.comments);
  assert.deepEqual((await onDisk()).comments[4], added);

  assert.equal((await call('PATCH', `/designs/${SLUG}/comments/${good.id}`, { body: 'Edited' })).status, 200);
  await keptOthers('edit');
  // The edited comment keeps the key this build doesn't know.
  assert.deepEqual((await onDisk()).comments[1], { ...good, body: 'Edited' });

  assert.equal((await call('POST', `/designs/${SLUG}/comments/mark-sent`, { ids: [added.id, 'c_bbbbbbbbbbbb'], version: 2 })).status, 200);
  await keptOthers('mark sent');
  await ensureArtifactStore(rig.ctx).patch(SLUG, { sessionId: 'ses_linked' });
  await keptOthers('chat link');
  assert.equal((await onDisk()).sessionId, 'ses_linked');

  // A comment this build can't read is not one it can delete or edit.
  assert.equal((await call('DELETE', `/designs/${SLUG}/comments/c_bbbbbbbbbbbb`)).status, 404);
  assert.equal((await call('DELETE', `/designs/${SLUG}/comments/${added.id}`)).status, 200);
  await keptOthers('delete');
  assert.deepEqual((await onDisk()).comments, [strangers[0], { ...good, body: 'Edited' }, strangers[1], strangers[2]]);
  assert.deepEqual((await listed()).map((entry) => entry.id), [good.id]);
});
