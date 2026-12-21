// The built board routes through the real router (documentation/specs/phase-4-whiteboard-technical.md §5 rows 1 to 3;
// §19.2 routes row): the bearer check, the whiteboard guard (a canvas, a page, another type's item, a missing folder,
// and a whiteboard in a build that does not ship the type), the path parameter, and each query and body.
// The same refusals for all 24 P4W routes are in test/service/p4-stub-routes.test.ts.
// Mutation that must turn it red: drop the type check in `assertWhiteboard`.

import assert from 'node:assert/strict';
import { mkdtemp, readdir, readFile, rm, symlink, writeFile } from 'node:fs/promises';
import type { AddressInfo } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { test, type TestContext } from 'node:test';

import type { ApiErrorBody, BoardPatchResponse, BoardReadResponse } from '../../../src/shared/api.ts';
import { NEWER_TYPE_MESSAGE } from '../../../src/service/artifacts/registry.ts';
import { createRouter, createServiceServer, listenLoopback } from '../../../src/service/http.ts';
import { NOT_A_WHITEBOARD_MESSAGE, registerWhiteboardsRoutes } from '../../../src/service/routes/whiteboards.ts';
import { BOARD_LINK_MESSAGE } from '../../../src/service/whiteboard/board-store.ts';
import { BOARD_TEXT, setText, setupBoard, sha256, SLUG, WRITER } from './board-fixtures.ts';

const TOKEN = 'board-routes-token-0123456789abcdef';

const serve = async (t: TestContext, options: { shipped?: boolean; board?: string | null } = {}) => {
  const rig = await setupBoard(t, options);
  const router = createRouter({ token: TOKEN, log: { info: () => undefined, warn: () => undefined, error: () => undefined } });
  registerWhiteboardsRoutes(router, rig.ctx);
  const server = createServiceServer(router);
  await listenLoopback(server, 0);
  t.after(() => new Promise<void>((resolve) => server.close(() => resolve())));
  const { port } = server.address() as AddressInfo;
  const call = async (method: string, url: string, body?: unknown, token: string | null = TOKEN) => {
    const answer = await fetch(`http://127.0.0.1:${port}${url}`, {
      method,
      headers: token === null ? {} : { authorization: `Bearer ${token}` },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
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
  // A canvas, a page and a data item beside the board.
  await rig.tmp.write('shop/design.json', { version: 1, kind: 'canvas', title: 'Shop', screens: [{ id: 'home', title: 'Home' }] });
  await rig.tmp.write('shop/screens/home.html', '<h1>Home</h1>');
  await rig.tmp.write('shop/board.json', BOARD_TEXT);
  await rig.tmp.write('letter/design.json', { version: 1, kind: 'page', title: 'Letter' });
  await rig.tmp.write('letter/index.html', '<h1>Letter</h1>');
  await rig.tmp.write('letter/board.json', BOARD_TEXT);
  await rig.tmp.write('numbers/artifact.json', { schema: 'design-chamber/artifact@1', type: 'data', title: 'Numbers' });
  await rig.tmp.write('numbers/board.json', BOARD_TEXT);
  return { rig, call };
};

const snapshot = async (dir: string): Promise<string[]> => {
  const out: string[] = [];
  for (const entry of await readdir(dir, { withFileTypes: true, recursive: true })) {
    const full = path.join(entry.parentPath, entry.name);
    out.push(entry.isFile() ? `${full}:${(await readFile(full)).toString('base64')}` : `${full}/`);
  }
  return out.sort();
};

const patchBody = (extra: Record<string, unknown> = {}) => ({ base: sha256(BOARD_TEXT), writer: WRITER, seq: 1, ops: [setText('st_1', 'Through the route')], ...extra });
const ROUTES: readonly [method: string, url: (slug: string) => string, body?: unknown][] = [
  ['GET', (slug) => `/whiteboards/${slug}/board`],
  ['GET', (slug) => `/whiteboards/${slug}/board?fallback=last-good`],
  ['GET', (slug) => `/whiteboards/${slug}/board/chunk?key=${sha256(BOARD_TEXT)}&n=0`],
  ['POST', (slug) => `/whiteboards/${slug}/board/patch`, patchBody()],
];

test('board routes: read, then save, then read the saved board', async (t) => {
  const { rig, call } = await serve(t);
  const read = await call('GET', `/whiteboards/${SLUG}/board`);
  assert.equal(read.status, 200);
  const board = read.json as BoardReadResponse;
  assert.equal(board.state, 'ok');
  assert.equal(board.text, BOARD_TEXT);

  const saved = await call('POST', `/whiteboards/${SLUG}/board/patch`, patchBody({ base: board.sha }));
  assert.equal(saved.status, 200, saved.text);
  const answer = saved.json as BoardPatchResponse;
  assert.equal(answer.sha, sha256(await rig.bytes()));
  assert.equal(((await call('GET', `/whiteboards/${SLUG}/board`)).json as BoardReadResponse).sha, answer.sha);

  // The old base again, under a new number: 409 stale with the plain body every error has.
  const stale = await call('POST', `/whiteboards/${SLUG}/board/patch`, patchBody({ seq: 2 }));
  assert.equal(stale.status, 409);
  assert.equal((stale.json as ApiErrorBody).error, 'stale');
});

test('board routes: every one refuses a missing or wrong token before anything else', async (t) => {
  const { rig, call } = await serve(t);
  const before = await snapshot(rig.tmp.root);
  for (const [method, url, body] of ROUTES) {
    for (const token of [null, 'wrong', `${TOKEN}x`]) {
      const answer = await call(method, url(SLUG), body, token);
      assert.equal(answer.status, 401, `${method} ${url(SLUG)}`);
    }
  }
  assert.deepEqual(await snapshot(rig.tmp.root), before);
});

test('board routes: a canvas, a page and another type\'s item are 409 even with a board.json in them; a missing folder is 404', async (t) => {
  const { rig, call } = await serve(t);
  const before = await snapshot(rig.tmp.root);
  for (const [method, url, body] of ROUTES) {
    for (const slug of ['shop', 'letter', 'numbers']) {
      const answer = await call(method, url(slug), body);
      assert.equal(answer.status, 409, `${method} ${url(slug)}`);
      assert.deepEqual(answer.json, { error: 'conflict', message: NOT_A_WHITEBOARD_MESSAGE });
    }
    assert.equal((await call(method, url('nothing-here'), body)).status, 404, `${method} missing`);
  }
  assert.deepEqual(await snapshot(rig.tmp.root), before, 'nothing was written in any of them');
});

test('board routes: in a build from before whiteboards shipped, a board answers the newer-version sentence and is never read or written', async (t) => {
  const { rig, call } = await serve(t, { shipped: false });
  const before = await snapshot(rig.tmp.root);
  for (const [method, url, body] of ROUTES) {
    const answer = await call(method, url(SLUG), body);
    assert.equal(answer.status, 409, `${method} ${url(SLUG)}`);
    assert.deepEqual(answer.json, { error: 'conflict', message: NEWER_TYPE_MESSAGE });
  }
  assert.deepEqual(await snapshot(rig.tmp.root), before);
});

test('board routes: a slug that steps out, in any spelling, never reaches a file', async (t) => {
  const { rig, call } = await serve(t);
  const before = await snapshot(rig.tmp.root);
  for (const [method, url, body] of ROUTES) {
    for (const slug of ['..', '.', '..%2Foutside-board', '..%5Coutside-board', '%2e%2e', 'ideas%2F..%2Fshop', 'ideas%00', 'C:', 'IDEAS/', '.chamber', '.trash']) {
      const answer = await call(method, url(slug), body);
      assert.ok(answer.status === 400 || answer.status === 404, `${method} ${url(slug)}: ${answer.status}`);
      assert.notEqual((answer.json as BoardReadResponse | null)?.state, 'ok');
    }
  }
  assert.deepEqual(await snapshot(rig.tmp.root), before);
});

test('board routes: a slug that is a link to a board outside the designs folder is refused and that board is never read or written', async (t) => {
  const { rig, call } = await serve(t);
  const outside = await mkdtemp(path.join(os.tmpdir(), 'dc-board-outside-'));
  t.after(() => rm(outside, { recursive: true, force: true }));
  await writeFile(path.join(outside, 'artifact.json'), JSON.stringify({ schema: 'design-chamber/artifact@1', type: 'whiteboard', title: 'Outside' }));
  await writeFile(path.join(outside, 'board.json'), BOARD_TEXT);
  try {
    await symlink(outside, path.join(rig.tmp.root, 'linked'));
  } catch {
    return t.skip('this platform does not allow symlinks here');
  }
  for (const [method, url, body] of ROUTES) {
    const answer = await call(method, url('linked'), body);
    assert.ok(answer.status === 400 || answer.status === 404, `${method} ${url('linked')}: ${answer.status}`);
    assert.ok(!answer.text.includes('Pricing'), 'no board text from outside the root');
  }
  assert.equal(await readFile(path.join(outside, 'board.json'), 'utf8'), BOARD_TEXT);
  assert.deepEqual(await readdir(outside), ['artifact.json', 'board.json']);
});

test('board routes: a linked board.json answers the link state on read and its sentence on save', async (t) => {
  const { rig, call } = await serve(t, { board: null });
  const outside = await rig.tmp.write('elsewhere.json', BOARD_TEXT);
  try {
    await symlink(outside, rig.file);
  } catch {
    return t.skip('this platform does not allow symlinks here');
  }
  assert.equal(((await call('GET', `/whiteboards/${SLUG}/board`)).json as BoardReadResponse).state, 'link');
  const saved = await call('POST', `/whiteboards/${SLUG}/board/patch`, patchBody());
  assert.equal(saved.status, 422);
  assert.deepEqual(saved.json, { error: 'invalid', message: BOARD_LINK_MESSAGE });
  assert.equal(await readFile(outside, 'utf8'), BOARD_TEXT);
});

test('board routes: a bad fallback, chunk key, chunk number or patch body is 400', async (t) => {
  const { rig, call } = await serve(t);
  const key = sha256(BOARD_TEXT);
  const bad: [string, string, unknown?][] = [
    ['GET', `/whiteboards/${SLUG}/board?fallback=anything`],
    ['GET', `/whiteboards/${SLUG}/board/chunk`],
    ['GET', `/whiteboards/${SLUG}/board/chunk?key=../../etc/passwd&n=0`],
    ['GET', `/whiteboards/${SLUG}/board/chunk?key=${key}&n=-1`],
    ['GET', `/whiteboards/${SLUG}/board/chunk?key=${key}&n=1e3`],
    ['GET', `/whiteboards/${SLUG}/board/chunk?key=${key}`],
    ['POST', `/whiteboards/${SLUG}/board/patch`, {}],
    ['POST', `/whiteboards/${SLUG}/board/patch`, patchBody({ path: '../other/board.json' })],
    ['POST', `/whiteboards/${SLUG}/board/patch`, patchBody({ writer: 'w_../x' })],
  ];
  for (const [method, url, body] of bad) {
    const answer = await call(method, url, body);
    assert.equal(answer.status, 400, `${method} ${url}`);
  }
  // A well-formed key nobody holds: 409 stale, the view reads again from the start.
  assert.equal((await call('GET', `/whiteboards/${SLUG}/board/chunk?key=${key}&n=0`)).status, 409);
  assert.equal((await rig.bytes()).toString('utf8'), BOARD_TEXT);
});
