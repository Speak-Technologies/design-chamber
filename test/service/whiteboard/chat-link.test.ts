// A whiteboard's linked chat through `PATCH /designs/:slug` (the Ask bar's "new chat" saves the session id here;
// "Continue in chat" reads it back from the card's `sessionId`). The id lives in `.chamber/artifact-state.json`, the
// service's own state: never in artifact.json (the agent's file), never in a design.json (a board has none).
//
// Mutations that must turn this red (each tried once, see the report):
//   - drop the `linkedChat` check in `createArtifactStore().patch`      → "a type without a linked chat"
//   - drop the key or value check in `validateArtifactPatch` (routes/designs.ts) → "a hostile body"
//   - let the route treat a board like a design (skip the artifact branch)  → "save, reload, clear"

import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readdir, readFile, rm, symlink, writeFile } from 'node:fs/promises';
import type { AddressInfo } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { test, type TestContext } from 'node:test';

import type { DesignListResponse, KnownArtifactSummary, PatchDesignResponse } from '../../../src/shared/api.ts';
import { ARTIFACT_TYPES } from '../../../src/shared/artifact-types.ts';
import { createArtifactRegistry, NEWER_TYPE_MESSAGE } from '../../../src/service/artifacts/registry.ts';
import { configureArtifactRegistry } from '../../../src/service/artifacts/store.ts';
import { createRouter, createServiceServer, listenLoopback } from '../../../src/service/http.ts';
import { registerDesignsRoutes } from '../../../src/service/routes/designs.ts';
import { createDesignStore } from '../../../src/service/store.ts';
import { createWhiteboardAdapter } from '../../../src/service/whiteboard/adapter.ts';
import { LOOKS } from '../../shared/board/check-rules-fixtures.ts';
import { fakeAdapter, shippedTypes } from '../artifacts/fake-types.ts';
import { BOARD_TEXT, FONTS_DIR, setupBoard, SLUG } from './board-fixtures.ts';

const TOKEN = 'board-chat-link-token-0123456789';
const STATE_FILE = '.chamber/artifact-state.json';
type Body = Record<string, unknown> | null | string | unknown[];

const serve = async (t: TestContext, options: { shipped?: boolean; linkedChat?: boolean } = {}) => {
  const rig = await setupBoard(t, { shipped: options.linkedChat === undefined ? options.shipped : false });
  Object.assign(rig.ctx, { store: createDesignStore({ settings: rig.ctx.settings, log: rig.ctx.log, hub: rig.ctx.hub, types: shippedTypes() }) });
  if (options.linkedChat === false) {
    // A build whose whiteboard type offers no linked chat (the type guard).
    const types = shippedTypes().map((spec) => (spec.id === 'whiteboard' ? { ...spec, capabilities: { ...spec.capabilities, linkedChat: false } } : spec));
    configureArtifactRegistry(rig.ctx, createArtifactRegistry(types, [fakeAdapter(types, 'data'), createWhiteboardAdapter({ looks: LOOKS, fontsDir: FONTS_DIR, types })]));
  }
  const router = createRouter({ token: TOKEN, log: rig.ctx.log });
  registerDesignsRoutes(router, rig.ctx);
  const server = createServiceServer(router);
  await listenLoopback(server, 0);
  t.after(() => new Promise<void>((resolve) => server.close(() => resolve())));
  const { port } = server.address() as AddressInfo;
  const call = async (method: string, url: string, body?: Body, token: string | null = TOKEN) => {
    const answer = await fetch(`http://127.0.0.1:${port}${url}`, {
      method,
      headers: { ...(token === null ? {} : { authorization: `Bearer ${token}` }), ...(body === undefined ? {} : { 'content-type': 'application/json' }) },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
    const text = await answer.text();
    return { status: answer.status, text, json: JSON.parse(text) as unknown };
  };
  const link = (body: Body, slug = SLUG, token: string | null = TOKEN) => call('PATCH', `/designs/${slug}`, body, token);
  const card = async (slug = SLUG): Promise<KnownArtifactSummary | undefined> => {
    const list = (await call('GET', '/designs')).json as DesignListResponse;
    return list.artifacts?.find((entry): entry is KnownArtifactSummary => entry.slug === slug && entry.type !== 'unknown');
  };
  return { rig, call, link, card };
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

test('save, reload, clear: the link is kept in .chamber and read back from the card', async (t) => {
  const { rig, link, card } = await serve(t);
  const artifactBefore = await readFile(path.join(rig.dir, 'artifact.json'), 'utf8');
  assert.equal((await card())?.sessionId, null);

  const saved = await link({ sessionId: 'ses_board_1' });
  assert.equal(saved.status, 200, saved.text);
  const answer = saved.json as Extract<PatchDesignResponse, { artifact: unknown }>;
  assert.equal(answer.design, null);
  assert.equal(answer.artifact.sessionId, 'ses_board_1');
  assert.equal(answer.artifact.slug, SLUG);
  assert.equal(JSON.parse(await rig.tmp.read(`${SLUG}/${STATE_FILE}`)).sessionId, 'ses_board_1');
  // The agent's file and the board are untouched, and a board never gets a design.json.
  assert.equal(await readFile(path.join(rig.dir, 'artifact.json'), 'utf8'), artifactBefore);
  assert.equal(await readFile(path.join(rig.dir, 'board.json'), 'utf8'), BOARD_TEXT);
  assert.ok(!(await readdir(rig.dir)).includes('design.json'));
  assert.ok(rig.events.some((event) => event.slug === SLUG && event.kind === 'design'));

  // "Reload": a fresh read of the folder (the library list) answers the same id.
  assert.equal((await card())?.sessionId, 'ses_board_1');
  // Saving the same id again is a no-op write, and a second chat replaces the first.
  assert.equal((await link({ sessionId: 'ses_board_1' })).status, 200);
  assert.equal((await link({ sessionId: 'ses_board_2' })).status, 200);
  assert.equal((await card())?.sessionId, 'ses_board_2');

  // "A new chat if none or gone": clearing the link answers null again.
  const cleared = await link({ sessionId: null });
  assert.equal(cleared.status, 200, cleared.text);
  assert.equal((cleared.json as { artifact: KnownArtifactSummary }).artifact.sessionId, null);
  assert.equal((await card())?.sessionId, null);
  assert.equal(await readFile(path.join(rig.dir, 'artifact.json'), 'utf8'), artifactBefore);
  assert.deepEqual((await readdir(path.join(rig.dir, '.chamber'))).filter((name) => name.endsWith('.tmp')), []);
});

test('a missing or wrong token is refused and nothing is written', async (t) => {
  const { rig, link } = await serve(t);
  const before = await snapshot(rig.tmp.root);
  for (const token of [null, 'wrong-token']) assert.equal((await link({ sessionId: 'ses_x' }, SLUG, token)).status, 401);
  assert.deepEqual(await snapshot(rig.tmp.root), before);
});

test('a hostile body is refused with 400 and nothing is written', async (t) => {
  const { rig, link } = await serve(t);
  const before = await snapshot(rig.tmp.root);
  const bodies: Body[] = [
    null,
    [],
    'ses_x',
    {},
    { sessionId: '' },
    { sessionId: 5 },
    { sessionId: true },
    { sessionId: ['ses_x'] },
    { sessionId: { id: 'ses_x' } },
    { sessionId: 'has space' },
    { sessionId: 'tab\there' },
    { sessionId: 'nul\u0000byte' },
    { sessionId: 'bidi‮flip' },
    { sessionId: 'x'.repeat(129) },
    { sessionId: 'ses_x', extra: 1 },
    { sessionId: 'ses_x', type: 'data' },
    { sessionId: 'ses_x', slug: '../../escape' },
  ];
  for (const body of bodies) {
    const answer = await link(body);
    assert.equal(answer.status, 400, `${JSON.stringify(body)} → ${answer.text}`);
    assert.equal((answer.json as { error: string }).error, 'bad-request');
  }
  assert.deepEqual(await snapshot(rig.tmp.root), before);
  // The longest id is accepted.
  assert.equal((await link({ sessionId: 'x'.repeat(128) })).status, 200);
});

test('a rename is kept in artifact.json, trimmed, with the agent’s own keys; the board and the link stay', async (t) => {
  const { rig, link, card } = await serve(t);
  const file = path.join(rig.dir, 'artifact.json');
  await rig.tmp.write(`${SLUG}/artifact.json`, { ...(JSON.parse(await readFile(file, 'utf8')) as object), mine: 'kept' });
  assert.equal((await link({ sessionId: 'ses_x' })).status, 200);
  const answer = await link({ title: '  Sprint ideas ' });
  assert.equal(answer.status, 200, answer.text);
  const saved = JSON.parse(await readFile(file, 'utf8')) as { title: string; mine: string };
  assert.deepEqual([saved.title, saved.mine], ['Sprint ideas', 'kept']);
  assert.deepEqual([(await card())?.title, (await card())?.sessionId], ['Sprint ideas', 'ses_x']);
  assert.equal(await readFile(path.join(rig.dir, 'board.json'), 'utf8'), BOARD_TEXT);
  const before = await snapshot(rig.tmp.root);
  for (const title of ['', '   ', null, 5, ['x'], 'x'.repeat(121)]) assert.equal((await link({ title })).status, 400, JSON.stringify(title));
  assert.equal((await link({ title: 'Good', sessionId: 'has space' })).status, 400, 'a bad link writes no name either');
  assert.deepEqual(await snapshot(rig.tmp.root), before);
});

test('a project change is still not offered for a board here', async (t) => {
  const { rig, link } = await serve(t);
  const before = await snapshot(rig.tmp.root);
  for (const body of [{ projectDirectory: '/tmp' }, { projectDirectory: '/tmp', title: 'Renamed' }]) {
    const answer = await link(body);
    assert.equal(answer.status, 409, answer.text);
    assert.equal((answer.json as { message: string }).message, "Whiteboards can't do that in this version of Design Chamber.");
  }
  assert.deepEqual(await snapshot(rig.tmp.root), before);
});

test('a type without a linked chat answers its sentence and writes nothing', async (t) => {
  const { rig, link } = await serve(t, { linkedChat: false });
  const before = await snapshot(rig.tmp.root);
  const answer = await link({ sessionId: 'ses_x' });
  assert.equal(answer.status, 409, answer.text);
  assert.equal((answer.json as { message: string }).message, "Whiteboards can't do that in this version of Design Chamber.");
  assert.deepEqual(await snapshot(rig.tmp.root), before);
});

test('a whiteboard in a build that does not ship the type is the newer-build sentence, nothing written', async (t) => {
  const { rig, link } = await serve(t, { shipped: false });
  const before = await snapshot(rig.tmp.root);
  const answer = await link({ sessionId: 'ses_x' });
  assert.equal(answer.status, 409);
  assert.deepEqual(answer.json, { error: 'conflict', message: NEWER_TYPE_MESSAGE });
  // The check comes before the body: a hostile body gets the same sentence, not a 400.
  assert.equal((await link({ sessionId: 5 })).status, 409);
  assert.deepEqual(await snapshot(rig.tmp.root), before);
});

test('a page and a canvas keep the design path: the id is mirrored into design.json, no artifact state', async (t) => {
  const { rig, link } = await serve(t);
  await rig.tmp.write('letter/design.json', { version: 1, kind: 'page', title: 'Letter' });
  await rig.tmp.write('letter/index.html', '<h1>Letter</h1>');
  await rig.tmp.write('shop/design.json', { version: 1, kind: 'canvas', title: 'Shop', screens: [{ id: 'home', title: 'Home' }] });
  await rig.tmp.write('shop/screens/home.html', '<h1>Home</h1>');
  for (const slug of ['letter', 'shop']) {
    const answer = await link({ sessionId: 'ses_design' }, slug);
    assert.equal(answer.status, 200, answer.text);
    const body = answer.json as { design: { sessionId: string | null }; artifact?: unknown };
    assert.equal(body.design.sessionId, 'ses_design');
    assert.equal(body.artifact, undefined);
    assert.equal(JSON.parse(await rig.tmp.read(`${slug}/design.json`)).sessionId, 'ses_design');
    assert.ok(!(await readdir(path.join(rig.tmp.root, slug), { recursive: true })).map(String).some((rel) => rel.includes('artifact-state')));
  }
  // The strict body is the board's: a design's own looser body is unchanged.
  assert.equal((await link({ sessionId: 'ses_design', extra: 1 }, 'letter')).status, 200);
});

test('a slug that climbs, or a linked folder, never writes outside the designs root', async (t) => {
  const { rig, call, link } = await serve(t);
  const outside = await mkdtemp(path.join(os.tmpdir(), 'dc-board-outside-'));
  t.after(() => rm(outside, { recursive: true, force: true }));
  await writeFile(path.join(outside, 'artifact.json'), JSON.stringify({ schema: 'design-chamber/artifact@1', type: 'whiteboard', title: 'Outside' }));
  const before = await snapshot(outside);
  for (const slug of ['..', '.', '%2e%2e', '..%2f..', '..%5coutside', 'a%2fb', 'UPPER', '-lead', 'x%00y']) {
    const answer = await call('PATCH', `/designs/${slug}`, { sessionId: 'ses_x' });
    assert.ok(answer.status >= 400 && answer.status < 500, `${slug} → ${answer.status}`);
  }
  assert.deepEqual(await snapshot(outside), before);
  // A folder in the root that is a link to a real item elsewhere is not an item.
  await symlink(outside, path.join(rig.tmp.root, 'linked'), 'dir').catch(() => undefined);
  const answer = await link({ sessionId: 'ses_x' }, 'linked');
  assert.ok(answer.status >= 400 && answer.status < 500, `linked → ${answer.status}`);
  assert.deepEqual(await snapshot(outside), before);
});

test('a .chamber that is a link or a file is refused and nothing is written through it', async (t) => {
  const { rig, link } = await serve(t);
  const outside = await mkdtemp(path.join(os.tmpdir(), 'dc-board-chamber-'));
  t.after(() => rm(outside, { recursive: true, force: true }));
  await mkdir(path.join(outside, 'inside'));
  const before = await snapshot(outside);
  await symlink(outside, path.join(rig.dir, '.chamber'), 'dir');
  const viaLink = await link({ sessionId: 'ses_x' });
  assert.ok(viaLink.status >= 400 && viaLink.status < 500, viaLink.text);
  assert.deepEqual(await snapshot(outside), before);
  assert.ok(!(await readdir(outside)).includes('artifact-state.json'));

  await rm(path.join(rig.dir, '.chamber'));
  await writeFile(path.join(rig.dir, '.chamber'), 'not a folder');
  const viaFile = await link({ sessionId: 'ses_x' });
  assert.ok(viaFile.status >= 400 && viaFile.status < 500, viaFile.text);
  assert.equal(await readFile(path.join(rig.dir, '.chamber'), 'utf8'), 'not a folder');
});

test('a state file that is a link is not written through', async (t) => {
  const { rig, link } = await serve(t);
  const outside = await mkdtemp(path.join(os.tmpdir(), 'dc-board-statelink-'));
  t.after(() => rm(outside, { recursive: true, force: true }));
  const target = path.join(outside, 'victim.json');
  await writeFile(target, 'keep me');
  await mkdir(path.join(rig.dir, '.chamber'));
  await symlink(target, path.join(rig.dir, STATE_FILE), 'file');
  const answer = await link({ sessionId: 'ses_x' });
  assert.ok(answer.status >= 400 && answer.status < 500, answer.text);
  assert.equal(await readFile(target, 'utf8'), 'keep me');
});
