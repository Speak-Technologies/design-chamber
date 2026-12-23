// Phase 4 T0 (documentation/specs/phase-4-build-plan.md T0-1, C27): the 7 library and canvas routes are
// registered as stubs behind the same bearer check and path-parameter gate as every other route, and the
// nine new hand-edit ops are refused before anything is read. Each package that builds a route moves it to
// BUILT below and keeps the refusals.

import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdir, mkdtemp, readdir, readFile, realpath, rm, writeFile } from 'node:fs/promises';
import type { AddressInfo } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { test, type TestContext } from 'node:test';

import { ROUTE_KEYS, ROUTE_OWNERS, splitRouteKey, type ApiErrorBody, type RouteKey } from '../../src/shared/api.ts';
import type { Logger, ServiceContext } from '../../src/service/context.ts';
import { CHECK_WALL_GONE_MESSAGE } from '../../src/service/check/service.ts';
import { NOT_BUILT_MESSAGE } from '../../src/service/edits/op-module.ts';
import { createRouter, createServiceServer, listenLoopback } from '../../src/service/http.ts';
import { configureArtifactRegistry } from '../../src/service/artifacts/store.ts';
import { NEWER_TYPE_MESSAGE } from '../../src/service/artifacts/registry.ts';
import { registerArtifactsRoutes } from '../../src/service/routes/artifacts.ts';
import { registerBoardTemplatesRoutes } from '../../src/service/routes/board-templates.ts';
import { NOT_A_DATA_PAGE_MESSAGE, registerDataRoutes } from '../../src/service/routes/data.ts';
import { NOT_A_CANVAS_MESSAGE, registerDrawingsRoutes } from '../../src/service/routes/drawings.ts';
import { registerExportJobRoutes } from '../../src/service/routes/export-jobs.ts';
import { registerSystemsRoutes } from '../../src/service/routes/systems.ts';
import { registerVersionsRoutes } from '../../src/service/routes/versions.ts';
import { registerWhiteboardImportsRoutes } from '../../src/service/routes/whiteboard-imports.ts';
import { registerWhiteboardMediaRoutes } from '../../src/service/routes/whiteboard-media.ts';
import { NOT_A_WHITEBOARD_MESSAGE, registerWhiteboardsRoutes } from '../../src/service/routes/whiteboards.ts';
import { retryHeld } from '../helpers/retry-held.ts';
import { beforeBoardRegistry, beforeDataRegistry, fakeRegistry } from './artifacts/fake-types.ts';
import { createFakeContext } from '../helpers/fake-context.ts';
import { useServiceProcess } from '../helpers/service-process.ts';
import { useTmpRoot } from '../helpers/tmp-root.ts';
import { png } from '../helpers/media-bytes.ts';

const TOKEN = 'p4-stub-routes-token-0123456789';
const P4L = ROUTE_KEYS.filter((key) => ROUTE_OWNERS[key] === 'P4L');

const serve = async (t: TestContext) => {
  const quiet: Logger = { info: () => undefined, warn: () => undefined, error: () => undefined };
  const router = createRouter({ token: TOKEN, log: quiet });
  const tmp = await useTmpRoot(t, 'dc-p4-stub-');
  const ctx: ServiceContext = createFakeContext({ root: tmp.root });
  t.after(() => (ctx as ReturnType<typeof createFakeContext>).dispose());
  for (const register of [registerArtifactsRoutes, registerVersionsRoutes, registerSystemsRoutes]) register(router, ctx);
  const server = createServiceServer(router);
  await listenLoopback(server, 0);
  t.after(() => new Promise<void>((resolve) => server.close(() => resolve())));
  const { port } = server.address() as AddressInfo;
  const call = (key: RouteKey, param: (name: string) => string, token: string | null = TOKEN) => {
    const { method, pattern } = splitRouteKey(key);
    const url = pattern.replace(/:([A-Za-z]+)/g, (_match, name: string) => param(name));
    return fetch(`http://127.0.0.1:${port}${url}`, {
      method,
      headers: token === null ? {} : { authorization: `Bearer ${token}` },
      ...(method === 'GET' || method === 'DELETE' ? {} : { body: '{}' }),
    });
  };
  return { router, call };
};

const SAMPLE: Readonly<Record<string, string>> = { slug: 'checkout', vid: 'v3', id: 'acme' };
const sample = (name: string): string => SAMPLE[name] ?? 'x';

test('the artifacts, versions and systems route files register all 7 P4L routes', async (t) => {
  const { router } = await serve(t);
  assert.equal(P4L.length, 7);
  const registered = new Set(router.registered());
  for (const key of P4L) assert.ok(registered.has(key), key);
});

test('every Phase 4 route refuses a missing or wrong token with 401', async (t) => {
  const { call } = await serve(t);
  for (const key of P4L) {
    for (const token of [null, 'wrong-token']) {
      const answer = await call(key, sample, token);
      assert.equal(answer.status, 401, `${key} ${String(token)}`);
      assert.deepEqual(await answer.json(), { error: 'unauthorized', message: 'This request did not carry the service token.' });
    }
  }
});

test('every Phase 4 route with a path parameter refuses an encoded separator (traversal) with 400', async (t) => {
  const { call } = await serve(t);
  const withParams = P4L.filter((key) => key.includes(':'));
  assert.equal(withParams.length, 6, 'all but POST /artifacts carry a param');
  for (const key of withParams) {
    for (const hostile of ['..%2F..%2Fetc', '..%5C..%5Cwindows', 'a%00b']) {
      const answer = await call(key, () => hostile);
      assert.equal(answer.status, 400, `${key} ${hostile}`);
      assert.equal(((await answer.json()) as { error: string }).error, 'bad-path', `${key} ${hostile}`);
    }
  }
});

// Routes a package has built since T0, each with its own tests.
const BUILT: ReadonlySet<RouteKey> = new Set<RouteKey>([
  'POST /artifacts',
  'GET /systems/:id/review-updates',
  'POST /systems/:id/review-updates',
  'POST /systems/:id/review-updates/undo',
  // WP-C1a (test/service/core/edits-layout.test.ts, test/service/version-layout.test.ts).
  'GET /designs/:slug/versions/:vid/layout',
  // WP-S-B A6 (test/service/systems/code-changed.test.ts).
  'GET /systems/:id/code-changed',
  // WP-S-F S2 (test/service/systems/files-routes.test.ts).
  'GET /systems/:id/files',
]);

test('every Phase 4 route not built yet answers 500 "Not built yet." with the token', async (t) => {
  const { call } = await serve(t);
  for (const key of P4L.filter((route) => !BUILT.has(route))) {
    const answer = await call(key, sample);
    assert.equal(answer.status, 500, key);
    assert.deepEqual(await answer.json(), { error: 'internal', message: 'Not built yet.' }, key);
  }
});

// The Phase 4 edit ops (library and canvas §F) not built yet, on the real service process: refused before any
// file is read or written, so design.json and the screen stay byte for byte as they were. `layout` is built
// (WP-C1a, test/service/core/edits-layout.test.ts), so are `wall` (WP-C3, edits-walls.test.ts) and `size`
// (WP-C4, edits-sizes.test.ts; below it is only refused for a wrong token and a bad body).
// `css` and `media` are built (WP-C5b, edits-css.test.ts and edits-media.test.ts; below each is refused for a wrong
// token and a bad body, and a Replace runs once end to end through the real upload store). `goto` and `replace-text`
// are built (WP-C6, edits-goto.test.ts and edits-replace.test.ts; below each is refused for a wrong token and a bad
// body, and runs once end to end). `use-token` (borrowed features, item 5b, test/service/edits/ops-use-token.test.ts)
// is refused for a wrong token and a path, and runs once end to end.
const BUILT_OPS = ['goto', 'replace-text'] as const;

test('the Phase 4 edit ops are behind the token, a per-wall check of a wall that is not there is refused, and nothing changes', async (t) => {
  const dir = await realpath(await mkdtemp(path.join(os.tmpdir(), 'dc-p4-ops-')));
  t.after(() => rm(dir, { recursive: true, force: true, maxRetries: 3 }));
  const root = path.join(dir, 'designs');
  await mkdir(path.join(root, 'demo', 'screens'), { recursive: true });
  const json = JSON.stringify({ version: 1, kind: 'canvas', title: 'Demo', screens: [{ id: 'home', title: 'Home' }] });
  await writeFile(path.join(root, 'demo', 'design.json'), json);
  await writeFile(path.join(root, 'demo', 'screens', 'home.html'), '<h1>Home</h1>');
  const settings = path.join(dir, 'settings.json');
  await writeFile(settings, JSON.stringify({ version: 1, root, downloadsDir: path.join(dir, 'downloads') }));
  const service = await useServiceProcess(t, { DC_SETTINGS_PATH: settings });

  for (const op of BUILT_OPS) {
    const answer = await service.request('/designs/demo/edits', { method: 'POST', body: { op, screen: 'home' } });
    assert.equal(answer.status, 400, op);
    assert.notEqual(((await answer.json()) as ApiErrorBody).message, NOT_BUILT_MESSAGE, op);
    const wrong = await service.request('/designs/demo/edits', { method: 'POST', body: { op, screen: 'home' }, token: 'wrong' });
    assert.equal(wrong.status, 401, `${op} wrong token`);
    const none = await service.request('/designs/demo/edits', { method: 'POST', body: { op, screen: 'home' }, token: null });
    assert.equal(none.status, 401, `${op} no token`);
  }
  // Op `use-token` once end to end, on a design of its own, behind the token.
  const used = path.join(root, 'used');
  const usedHtml = '<!doctype html><html><head><link rel="stylesheet" href="../tokens.css"></head><body><h1 style="color:#1f6feb">Home</h1></body></html>';
  await mkdir(path.join(used, 'screens'), { recursive: true });
  await writeFile(path.join(used, 'design.json'), json);
  await writeFile(path.join(used, 'tokens.css'), ':root { --brand-500: #1f6feb; }');
  await writeFile(path.join(used, 'screens', 'home.html'), usedHtml);
  const tokenBody = { op: 'use-token', screen: 'home', base: createHash('sha256').update(usedHtml).digest('hex'), colour: '#1f6feb', token: '--brand-500' };
  for (const token of ['wrong', null]) assert.equal((await service.request('/designs/used/edits', { method: 'POST', body: tokenBody, token })).status, 401, 'use-token without the token');
  assert.equal((await service.request('/designs/used/edits', { method: 'POST', body: { ...tokenBody, screen: '../home' } })).status, 400, 'use-token traversal');
  assert.equal(await readFile(path.join(used, 'screens', 'home.html'), 'utf8'), usedHtml);
  const usedAnswer = await service.request('/designs/used/edits', { method: 'POST', body: tokenBody });
  assert.equal(usedAnswer.status, 200, await usedAnswer.clone().text());
  assert.equal(await readFile(path.join(used, 'screens', 'home.html'), 'utf8'), usedHtml.replace('#1f6feb', 'var(--brand-500)'));
  // Op `replace-text` (WP-C6) once end to end, behind the token: the screen's text changes, nothing else, and the
  // same request again (the base moved) is the stale sentence.
  const replaceBody = { op: 'replace-text', files: [{ file: 'screens/home.html', base: createHash('sha256').update('<h1>Home</h1>').digest('hex') }], find: 'home', replace: 'Start', matchCase: false, wholeWord: true, expectCount: 1, notes: [] };
  assert.equal((await service.request('/designs/demo/edits', { method: 'POST', body: replaceBody, token: 'wrong' })).status, 401, 'replace wrong token');
  const replacedText = await service.request('/designs/demo/edits', { method: 'POST', body: replaceBody });
  assert.equal(replacedText.status, 200, await replacedText.clone().text());
  assert.equal(await readFile(path.join(root, 'demo', 'screens', 'home.html'), 'utf8'), '<h1>Start</h1>');
  const staleReplace = await service.request('/designs/demo/edits', { method: 'POST', body: replaceBody });
  assert.equal(staleReplace.status, 409);
  assert.equal(((await staleReplace.json()) as ApiErrorBody).message, 'A file changed since you searched. Search again; nothing was replaced.');
  assert.equal((await service.request('/designs/demo/edits', { method: 'POST', body: { ...replaceBody, files: [{ file: '../other/screens/home.html', base: replaceBody.files[0]?.base }] } })).status, 400, 'replace traversal');
  await retryHeld(() => rm(path.join(root, 'demo', '.versions'), { recursive: true, force: true }));
  await retryHeld(() => rm(path.join(root, 'demo', '.chamber'), { recursive: true, force: true }));
  await writeFile(path.join(root, 'demo', 'screens', 'home.html'), '<h1>Home</h1>');
  // Op `css` (WP-C5b) is built: a wrong token is 401 and a body it can't read is 400, before anything is read.
  assert.equal((await service.request('/designs/demo/edits', { method: 'POST', body: { op: 'css', screen: 'home' }, token: 'wrong' })).status, 401, 'css wrong token');
  assert.equal((await service.request('/designs/demo/edits', { method: 'POST', body: { op: 'css', screen: 'home' } })).status, 400, 'css bad body');
  // Op `size` (WP-C4) is built: a wrong token is 401 and a body it can't read is 400, before anything is read.
  const sizeBody = { op: 'size', screens: 'a'.repeat(64), screen: 'home', action: { kind: 'add', viewport: { label: 'Tablet', width: 834, height: 1194 } } };
  assert.equal((await service.request('/designs/demo/edits', { method: 'POST', body: sizeBody, token: 'wrong' })).status, 401, 'size wrong token');
  for (const body of [{ op: 'size', screen: 'home' }, { ...sizeBody, screen: '../home' }, { ...sizeBody, action: { kind: 'add', viewport: { label: 'T', width: 99_999, height: 1 } } }]) {
    const refused = await service.request('/designs/demo/edits', { method: 'POST', body });
    assert.equal(refused.status, 400, JSON.stringify(body));
  }
  // ChecksRunBody.wall (AD-C4): a wall the canvas does not have is refused before any job starts, anything else stays refused.
  const wallRun = await service.request('/designs/demo/checks/run', { method: 'POST', body: { wall: 'gone' } });
  assert.equal(wallRun.status, 422);
  assert.deepEqual((await wallRun.json()) as ApiErrorBody, { error: 'invalid', message: CHECK_WALL_GONE_MESSAGE });
  const noToken = await service.request('/designs/demo/checks/run', { method: 'POST', body: { wall: 'main' }, token: 'wrong' });
  assert.equal(noToken.status, 401);
  for (const body of [{ wall: 3 }, { wall: 'main', extra: 1 }, { other: 'x' }, { wall: '../main' }, { wall: '' }]) {
    const refused = await service.request('/designs/demo/checks/run', { method: 'POST', body });
    assert.equal(refused.status, 400, JSON.stringify(body));
  }
  // SourceQuery.file (WP-C5b, the Code panel): one of the design's own stylesheets, behind the token; nothing else.
  await mkdir(path.join(root, 'demo', 'css'), { recursive: true });
  await writeFile(path.join(root, 'demo', 'css', 'site.css'), '.a { color: red }');
  const cssSource = await service.request('/designs/demo/source?file=css%2Fsite.css');
  assert.equal(cssSource.status, 200);
  const read = (await cssSource.json()) as { text: string; sha256: string; link: boolean };
  assert.equal(read.text, '.a { color: red }');
  assert.equal(read.link, false);
  assert.equal((await service.request('/designs/demo/source?file=css%2Fsite.css', { token: 'wrong' })).status, 401);
  assert.equal((await service.request('/designs/demo/source?file=css%2Fgone.css')).status, 404);
  for (const file of ['..%2Fother%2Fx.css', 'system%2Fbase.css', 'tokens.css', 'design.json', '%2Fetc%2Fx.css', 'css%5Csite.css']) {
    assert.equal((await service.request(`/designs/demo/source?file=${file}`)).status, 400, file);
  }
  assert.equal((await service.request('/designs/demo/source?file=css%2Fsite.css&screen=home')).status, 400);
  await retryHeld(() => rm(path.join(root, 'demo', 'css'), { recursive: true }));

  // Op `media` (WP-C5b): behind the token, and a Replace through the real upload store (base64, taken once).
  assert.equal((await service.request('/designs/demo/edits', { method: 'POST', body: { op: 'media', screen: 'home' }, token: 'wrong' })).status, 401, 'media wrong token');
  assert.equal((await service.request('/designs/demo/edits', { method: 'POST', body: { op: 'media', screen: 'home' } })).status, 400, 'media bad body');
  const pictureHtml = '<!doctype html><html><body><img src="old.png" alt="Beans"></body></html>';
  await writeFile(path.join(root, 'demo', 'screens', 'home.html'), pictureHtml);
  const picture = Buffer.from(png(3, 2));
  const created = (await (await service.request('/uploads', { method: 'POST', body: { total: picture.toString('base64').length, encoding: 'base64' } })).json()) as { uploadId: string };
  assert.equal((await service.request(`/uploads/${created.uploadId}/0`, { method: 'PUT', body: { data: picture.toString('base64') } })).status, 200);
  const mediaBody = {
    op: 'media',
    screen: 'home',
    base: createHash('sha256').update(pictureHtml).digest('hex'),
    target: { steps: [{ tag: 'img', nth: 0, of: 1, children: 1 }], id: null, className: '', textHead: '' },
    upload: { uploadId: created.uploadId, name: 'Beans.JPG' },
  };
  const replaced = await service.request('/designs/demo/edits', { method: 'POST', body: mediaBody });
  assert.equal(replaced.status, 200, await replaced.clone().text());
  assert.deepEqual(await readFile(path.join(root, 'demo', 'assets', 'Beans.png')), picture);
  assert.equal(await readFile(path.join(root, 'demo', 'screens', 'home.html'), 'utf8'), pictureHtml.replace('src="old.png"', 'src="../assets/Beans.png"'));
  // The upload was taken once: the same id again is the plain "didn't finish" sentence, and nothing more is written.
  const again = await service.request('/designs/demo/edits', { method: 'POST', body: { ...mediaBody, base: createHash('sha256').update(await readFile(path.join(root, 'demo', 'screens', 'home.html'))).digest('hex') } });
  assert.equal(again.status, 404);
  assert.equal(((await again.json()) as { message: string }).message, "The file didn't finish uploading. Try again.");
  await retryHeld(() => rm(path.join(root, 'demo', 'assets'), { recursive: true }));
  await retryHeld(() => rm(path.join(root, 'demo', '.versions'), { recursive: true, force: true }));
  await retryHeld(() => rm(path.join(root, 'demo', '.chamber'), { recursive: true, force: true }));
  await writeFile(path.join(root, 'demo', 'screens', 'home.html'), '<h1>Home</h1>');
  assert.equal(await readFile(path.join(root, 'demo', 'design.json'), 'utf8'), json);
  assert.equal(await readFile(path.join(root, 'demo', 'screens', 'home.html'), 'utf8'), '<h1>Home</h1>');
  assert.doesNotMatch(service.output(), new RegExp(service.token), 'the token never reaches the log');
});

// ---- Phase 4 whiteboard (documentation/specs/phase-4-whiteboard-technical.md §5; build plan W-T0, C23, C27) ----
// The 24 P4W routes are stubs behind the bearer check, the path-parameter gate and the whiteboard guard: a slug route
// answers "Not built yet." only for a whiteboard of a registry that ships the type; a design, a missing folder, or a
// whiteboard in a build that does not ship the type is refused first. Nothing is read past the classification, nothing written.

const P4W = ROUTE_KEYS.filter((key) => ROUTE_OWNERS[key] === 'P4W');
const P4W_ROOT = P4W.filter((key) => !key.includes(':slug'));
const P4W_SLUG = P4W.filter((key) => key.includes(':slug'));
const BOARD_SAMPLE: Readonly<Record<string, string>> = { slug: 'ideas', uploadId: 'mu_abcdefghijklmnop', index: '0', templateId: 'tp_abcdefgh' };
const boardSample = (name: string): string => BOARD_SAMPLE[name] ?? 'x';

const serveBoard = async (t: TestContext, options: { shipped: boolean }) => {
  const quiet: Logger = { info: () => undefined, warn: () => undefined, error: () => undefined };
  const router = createRouter({ token: TOKEN, log: quiet });
  const tmp = await useTmpRoot(t, 'dc-p4w-stub-');
  const ctx = createFakeContext({ root: tmp.root });
  t.after(() => ctx.dispose());
  // A registry that ships the whiteboard with a fake adapter; without it, a build from before the whiteboard's release.
  configureArtifactRegistry(ctx, options.shipped ? fakeRegistry() : beforeBoardRegistry());
  for (const register of [registerWhiteboardsRoutes, registerWhiteboardMediaRoutes, registerBoardTemplatesRoutes, registerWhiteboardImportsRoutes, registerExportJobRoutes]) register(router, ctx);
  const server = createServiceServer(router);
  await listenLoopback(server, 0);
  t.after(() => new Promise<void>((resolve) => server.close(() => resolve())));
  const { port } = server.address() as AddressInfo;
  const fetchAt = (method: string, url: string, body: unknown, token: string | null = TOKEN) =>
    fetch(`http://127.0.0.1:${port}${url}`, {
      method,
      headers: token === null ? {} : { authorization: `Bearer ${token}` },
      ...(method === 'GET' || method === 'DELETE' ? {} : { body: JSON.stringify(body) }),
    });
  const call = (key: RouteKey, param: (name: string) => string, token: string | null = TOKEN) => {
    const { method, pattern } = splitRouteKey(key);
    return fetchAt(method, pattern.replace(/:([A-Za-z]+)/g, (_match, name: string) => param(name)), {}, token);
  };
  // A whiteboard (artifact.json only), a canvas, and a folder that is no item.
  await tmp.write('ideas/artifact.json', { schema: 'design-chamber/artifact@1', type: 'whiteboard', title: 'Ideas' });
  await tmp.write('ideas/board.json', '{"schema":"design-chamber/board@1","pages":[{"id":"pg_1","title":"Page 1","items":[]}]}\n');
  await tmp.write('shop/design.json', { version: 1, kind: 'canvas', title: 'Shop', screens: [{ id: 'home', title: 'Home' }] });
  await tmp.write('shop/screens/home.html', '<h1>Home</h1>');
  return { tmp, call, fetchAt };
};

/** Every file under a folder with its bytes, so a test can prove nothing was written. */
const snapshot = async (dir: string): Promise<string[]> => {
  const out: string[] = [];
  for (const entry of await readdir(dir, { withFileTypes: true, recursive: true })) {
    const full = path.join(entry.parentPath, entry.name);
    out.push(entry.isFile() ? `${full}:${(await readFile(full)).toString('base64')}` : `${full}/`);
  }
  return out.sort();
};

test('whiteboard: the four route files register all 24 P4W routes', async (t) => {
  const quiet: Logger = { info: () => undefined, warn: () => undefined, error: () => undefined };
  const router = createRouter({ token: TOKEN, log: quiet });
  const tmp = await useTmpRoot(t, 'dc-p4w-reg-');
  const ctx = createFakeContext({ root: tmp.root });
  t.after(() => ctx.dispose());
  for (const register of [registerWhiteboardsRoutes, registerWhiteboardMediaRoutes, registerBoardTemplatesRoutes, registerWhiteboardImportsRoutes]) register(router, ctx);
  assert.equal(P4W.length, 24);
  assert.deepEqual([...router.registered()].sort(), [...P4W].sort());
});

test('whiteboard: every P4W route refuses a missing or wrong token with 401, before any guard', async (t) => {
  const { call } = await serveBoard(t, { shipped: true });
  for (const key of P4W) {
    for (const token of [null, 'wrong-token']) {
      const answer = await call(key, boardSample, token);
      assert.equal(answer.status, 401, `${key} ${String(token)}`);
      assert.deepEqual(await answer.json(), { error: 'unauthorized', message: 'This request did not carry the service token.' });
    }
  }
});

test('whiteboard: every P4W route with a path parameter refuses an encoded separator or NUL (traversal) with 400', async (t) => {
  const { tmp, call } = await serveBoard(t, { shipped: true });
  const before = await snapshot(tmp.root);
  const withParams = P4W.filter((key) => key.includes(':'));
  assert.equal(withParams.length, 21, 'all but GET and POST /board-templates and POST /whiteboard-imports carry a param');
  for (const key of withParams) {
    for (const hostile of ['..%2F..%2Fetc', '..%5C..%5Cwindows', 'a%00b']) {
      // Each parameter in turn is the hostile one; the rest are well formed.
      for (const name of splitRouteKey(key).pattern.split('/').filter((part) => part.startsWith(':')).map((part) => part.slice(1))) {
        const answer = await call(key, (param) => (param === name ? hostile : boardSample(param)));
        assert.equal(answer.status, 400, `${key} ${name}=${hostile}`);
        assert.equal(((await answer.json()) as { error: string }).error, 'bad-path', `${key} ${name}=${hostile}`);
      }
    }
  }
  // A plain `..` slug is refused by the slug pattern, never resolved outside the root.
  for (const key of P4W_SLUG) {
    const answer = await call(key, (param) => (param === 'slug' ? '..' : boardSample(param)));
    assert.ok(answer.status === 400 || answer.status === 404, `${key} ..: ${answer.status}`);
  }
  assert.deepEqual(await snapshot(tmp.root), before);
});

// Routes built so far, each with its own tests in test/service/whiteboard/: WP-W1-B (the board read, its chunks and the
// patch), WP-W2 (media: uploads, reads, the list, previews, posters, clean-up and copy) and WP-W6 (the templates).
const P4W_MEDIA: readonly RouteKey[] = [
  'POST /whiteboards/:slug/media-uploads',
  'PUT /whiteboards/:slug/media-uploads/:uploadId/:index',
  'POST /whiteboards/:slug/media-uploads/:uploadId/finish',
  'DELETE /whiteboards/:slug/media-uploads/:uploadId',
  'GET /whiteboards/:slug/media',
  'GET /whiteboards/:slug/media/list',
  'GET /whiteboards/:slug/media/preview',
  'PUT /whiteboards/:slug/media/poster',
  'POST /whiteboards/:slug/media/clean',
  'POST /whiteboards/:slug/media/clean/undo',
  'POST /whiteboards/:slug/media/copy',
];
const P4W_TEMPLATES: readonly RouteKey[] = ['GET /board-templates', 'POST /board-templates', 'DELETE /board-templates/:templateId'];
const P4W_BUILT: ReadonlySet<RouteKey> = new Set<RouteKey>(['GET /whiteboards/:slug/board', 'GET /whiteboards/:slug/board/chunk', 'POST /whiteboards/:slug/board/patch', ...P4W_MEDIA, ...P4W_TEMPLATES]);

test('whiteboard: with the token, every P4W stub answers 500 "Not built yet." on a whiteboard and writes nothing', async (t) => {
  const { tmp, call } = await serveBoard(t, { shipped: true });
  const before = await snapshot(tmp.root);
  for (const key of P4W.filter((route) => !P4W_BUILT.has(route))) {
    const answer = await call(key, boardSample);
    assert.equal(answer.status, 500, key);
    assert.deepEqual(await answer.json(), { error: 'internal', message: 'Not built yet.' }, key);
  }
  assert.equal(P4W_ROOT.length, 7);
  assert.equal(P4W.length - P4W_BUILT.size, 7, '7 routes are still stubs: imports (4), embeds (3)');
  // The built ones answer for real, and an empty request to them writes nothing either.
  assert.equal((await call('GET /whiteboards/:slug/board', boardSample)).status, 200);
  assert.equal((await call('GET /whiteboards/:slug/board/chunk', boardSample)).status, 400);
  assert.equal((await call('POST /whiteboards/:slug/board/patch', boardSample)).status, 400);
  assert.equal((await call('GET /board-templates', boardSample)).status, 200);
  assert.equal((await call('POST /board-templates', boardSample)).status, 400);
  assert.equal((await call('DELETE /board-templates/:templateId', boardSample)).status, 400);
  // Media: an empty body, a made-up upload id, no rel: each is refused with its own 4xx, never "Not built yet.".
  assert.equal((await call('GET /whiteboards/:slug/media/list', boardSample)).status, 200, 'an empty board lists no media');
  for (const key of P4W_MEDIA.filter((route) => route !== 'GET /whiteboards/:slug/media/list')) {
    const answer = await call(key, boardSample);
    // DELETE of an unknown upload is idempotent; the rest refuse the empty request.
    if (key === 'DELETE /whiteboards/:slug/media-uploads/:uploadId') assert.ok(answer.status === 200 || answer.status === 400, key);
    else assert.ok(answer.status >= 400 && answer.status < 500, `${key}: ${answer.status}`);
  }
  assert.deepEqual(await snapshot(tmp.root), before);
});

test('whiteboard: the guard refuses a design, a missing folder, and a whiteboard in a build that does not ship the type', async (t) => {
  const shipped = await serveBoard(t, { shipped: true });
  for (const key of P4W_SLUG) {
    const design = await shipped.call(key, (param) => (param === 'slug' ? 'shop' : boardSample(param)));
    assert.equal(design.status, 409, `${key} on a canvas`);
    assert.deepEqual(await design.json(), { error: 'conflict', message: NOT_A_WHITEBOARD_MESSAGE }, key);
    const missing = await shipped.call(key, (param) => (param === 'slug' ? 'nothing-here' : boardSample(param)));
    assert.equal(missing.status, 404, `${key} on a missing folder`);
  }
  // A build from before whiteboards shipped: its folder is the newer-type card and nothing past it is read.
  const own = await serveBoard(t, { shipped: false });
  const before = await snapshot(own.tmp.root);
  for (const key of P4W_SLUG) {
    const answer = await own.call(key, boardSample);
    assert.equal(answer.status, 409, key);
    assert.deepEqual(await answer.json(), { error: 'conflict', message: NEWER_TYPE_MESSAGE }, key);
  }
  assert.deepEqual(await snapshot(own.tmp.root), before);
});

test('whiteboard: only board-import (C23) is refused "Not built yet." at the job and plan routes; the built kinds have no plan; all behind the token', async (t) => {
  const { fetchAt } = await serveBoard(t, { shipped: true });
  const options = { what: { scope: 'pages' }, background: 'board', theme: 'light' };
  const bodies = [
    { kind: 'board-png', slug: 'ideas', options },
    { kind: 'board-pdf', slug: 'ideas', options },
    { kind: 'board-svg', slug: 'ideas', options },
    { kind: 'board-zip', slug: 'ideas' },
    { kind: 'board-import', importId: 'mu_abcdefghijklmnop' },
  ];
  for (const body of bodies) {
    for (const url of ['/export-jobs', '/designs/ideas/export-plan']) {
      const isImport = body.kind === 'board-import';
      // The built kinds' jobs are covered by export/board-export.test.ts: started here they would write to Downloads.
      if (isImport || url !== '/export-jobs') {
        const answer = await fetchAt('POST', url, body);
        assert.equal(answer.status, isImport ? 500 : 400, `${url} ${body.kind}`);
        assert.equal(((await answer.json()) as ApiErrorBody).message, isImport ? 'Not built yet.' : 'This kind of export has no plan.', `${url} ${body.kind}`);
      }
      assert.equal((await fetchAt('POST', url, body, null)).status, 401, `${url} ${body.kind} without a token`);
    }
  }
});

// ---- Phase 4 Data (documentation/specs/phase-4-data-technical.md §4; build plan T0-D, C23, C27) ----
// The 23 P4D routes are stubs behind the bearer check, the path-parameter gate, the id patterns and the data guard: a
// route answers "Not built yet." only for a data page of a registry that ships the type; a design, a missing folder,
// a bad id, or a data page in a build that does not ship the type is refused first. Nothing past the classification is read and
// nothing is written.

const P4D = ROUTE_KEYS.filter((key) => ROUTE_OWNERS[key] === 'P4D');
const DATA_SAMPLE: Readonly<Record<string, string>> = { slug: 'sales', dataset: 'orders', part: 'revenue', runId: 'r_abcdefghijklmnop' };
const dataSample = (name: string): string => DATA_SAMPLE[name] ?? 'x';

const serveData = async (t: TestContext, options: { shipped: boolean }) => {
  const quiet: Logger = { info: () => undefined, warn: () => undefined, error: () => undefined };
  const router = createRouter({ token: TOKEN, log: quiet });
  const tmp = await useTmpRoot(t, 'dc-p4d-stub-');
  const ctx = createFakeContext({ root: tmp.root });
  t.after(() => ctx.dispose());
  // A registry that ships Data with a fake adapter; without it, a build from before data pages shipped.
  configureArtifactRegistry(ctx, options.shipped ? fakeRegistry() : beforeDataRegistry());
  // The data key would sit beside settings.json; here a scratch path no test ever makes (no settings write succeeds).
  registerDataRoutes(router, ctx, { keyFile: path.join(tmp.root, '.settings', 'data-key') });
  registerExportJobRoutes(router, ctx);
  const server = createServiceServer(router);
  await listenLoopback(server, 0);
  t.after(() => new Promise<void>((resolve) => server.close(() => resolve())));
  const { port } = server.address() as AddressInfo;
  const fetchAt = (method: string, url: string, body: unknown, token: string | null = TOKEN) =>
    fetch(`http://127.0.0.1:${port}${url}`, {
      method,
      headers: token === null ? {} : { authorization: `Bearer ${token}` },
      ...(method === 'GET' || method === 'DELETE' ? {} : { body: JSON.stringify(body) }),
    });
  const call = (key: RouteKey, param: (name: string) => string, token: string | null = TOKEN) => {
    const { method, pattern } = splitRouteKey(key);
    return fetchAt(method, pattern.replace(/:([A-Za-z]+)/g, (_match, name: string) => param(name)), {}, token);
  };
  // A data page (artifact.json and data.json), another type's item, a canvas, and a folder that is no item.
  await tmp.write('sales/artifact.json', { schema: 'design-chamber/artifact@1', type: 'data', title: 'Sales' });
  await tmp.write('sales/data.json', { schema: 'design-chamber/data@1', datasets: [], parts: [] });
  await tmp.write('ideas/artifact.json', { schema: 'design-chamber/artifact@1', type: 'whiteboard', title: 'Ideas' });
  await tmp.write('ideas/board.json', '{"schema":"design-chamber/board@1","pages":[{"id":"pg_1","title":"Page 1","items":[]}]}\n');
  await tmp.write('shop/design.json', { version: 1, kind: 'canvas', title: 'Shop', screens: [{ id: 'home', title: 'Home' }] });
  await tmp.write('shop/screens/home.html', '<h1>Home</h1>');
  return { tmp, call, fetchAt };
};

test('data: the data route file registers all 23 P4D routes and nothing else', async (t) => {
  const quiet: Logger = { info: () => undefined, warn: () => undefined, error: () => undefined };
  const router = createRouter({ token: TOKEN, log: quiet });
  const tmp = await useTmpRoot(t, 'dc-p4d-reg-');
  const ctx = createFakeContext({ root: tmp.root });
  t.after(() => ctx.dispose());
  registerDataRoutes(router, ctx, { keyFile: path.join(tmp.root, '.settings', 'data-key') });
  assert.equal(P4D.length, 23);
  assert.deepEqual([...router.registered()].sort(), [...P4D].sort());
});

test('data: every P4D route refuses a missing or wrong token with 401, before any guard', async (t) => {
  const { tmp, call } = await serveData(t, { shipped: true });
  const before = await snapshot(tmp.root);
  for (const key of P4D) {
    for (const token of [null, 'wrong-token']) {
      const answer = await call(key, dataSample, token);
      assert.equal(answer.status, 401, `${key} ${String(token)}`);
      assert.deepEqual(await answer.json(), { error: 'unauthorized', message: 'This request did not carry the service token.' });
    }
  }
  assert.deepEqual(await snapshot(tmp.root), before);
});

test('data: every P4D path parameter refuses an encoded separator or NUL (traversal) with 400, and a bad id before the guard', async (t) => {
  const { tmp, call } = await serveData(t, { shipped: true });
  const before = await snapshot(tmp.root);
  for (const key of P4D) {
    for (const hostile of ['..%2F..%2Fetc', '..%5C..%5Cwindows', 'a%00b']) {
      // Each parameter in turn is the hostile one; the rest are well formed.
      for (const name of splitRouteKey(key).pattern.split('/').filter((part) => part.startsWith(':')).map((part) => part.slice(1))) {
        const answer = await call(key, (param) => (param === name ? hostile : dataSample(param)));
        assert.equal(answer.status, 400, `${key} ${name}=${hostile}`);
        assert.equal(((await answer.json()) as { error: string }).error, 'bad-path', `${key} ${name}=${hostile}`);
      }
    }
    // A plain `..` slug is refused by the slug pattern, never resolved outside the root.
    const dots = await call(key, (param) => (param === 'slug' ? '..' : dataSample(param)));
    assert.ok(dots.status === 400 || dots.status === 404, `${key} ..: ${dots.status}`);
  }
  // `:dataset` and `:part` by DATA_ID_PATTERN, `:runId` by DATA_RUN_ID_PATTERN, on a canvas too: the id is refused first.
  const ids = P4D.filter((key) => /:(dataset|part|runId)/.test(key));
  assert.equal(ids.length, 9, 'one :part, six :dataset, two :runId');
  for (const key of ids) {
    for (const bad of ['Orders', '1st', 'r_short', '__proto__', 'a.b']) {
      for (const slug of ['sales', 'shop']) {
        const answer = await call(key, (param) => (param === 'slug' ? slug : param === 'dataset' || param === 'part' || param === 'runId' ? bad : dataSample(param)));
        assert.equal(answer.status, 400, `${key} ${bad} on ${slug}`);
        assert.equal(((await answer.json()) as { error: string }).error, 'bad-request', `${key} ${bad} on ${slug}`);
      }
    }
  }
  assert.deepEqual(await snapshot(tmp.root), before);
});

/**
 * The routes WP-D1d built (§4 rows 1 to 10 and 19) and WP-D3 built (rows 20 to 22: hand edits, saved rows and their
 * undo); test/service/data/routes.test.ts and test/service/data/saved.test.ts cover what each answers.
 */
const P4D_BUILT: readonly string[] = [
  'GET /data/:slug',
  'POST /data/:slug/query',
  'POST /data/:slug/trace',
  'POST /data/:slug/rows',
  'GET /data/:slug/parts/:part/picture',
  'POST /data/:slug/sources/preview',
  'POST /data/:slug/sources',
  'POST /data/:slug/sources/:dataset/replace',
  'POST /data/:slug/sources/:dataset/remove',
  'POST /data/:slug/sources/undo',
  'PATCH /data/:slug/settings',
  'POST /data/:slug/edits',
  'PATCH /data/:slug/saved/:dataset',
  'POST /data/:slug/saved/:dataset/undo',
  // Phase 5 T7 (test/service/data/approvals.test.ts).
  'GET /data/:slug/approvals',
  'POST /data/:slug/approvals',
  'DELETE /data/:slug/approvals/:dataset',
  'POST /data/:slug/refresh',
  'GET /data/:slug/refresh',
  'DELETE /data/:slug/refresh/:runId',
  'POST /data/:slug/refresh/:runId/wait',
  // Phase 5 T17 (test/service/data/ingest.test.ts).
  'POST /data/:slug/held/:dataset',
  // Phase 5 T19 (test/service/data/certified-duplicate.test.ts).
  'POST /data/:slug/duplicate',
];

test('data: with the token, every P4D stub answers 500 "Not built yet." on a data page, a built route answers its own way, and nothing is written', async (t) => {
  const { tmp, call } = await serveData(t, { shipped: true });
  const before = await snapshot(tmp.root);
  assert.equal(P4D.filter((key) => P4D_BUILT.includes(key)).length, 23);
  for (const key of P4D) {
    const answer = await call(key, dataSample);
    const body = (await answer.json()) as { error?: string; message?: string };
    if (P4D_BUILT.includes(key)) {
      // An empty body: a read answers, everything else refuses with its own sentence. Never "Not built yet.".
      assert.notEqual(body.message, 'Not built yet.', key);
      assert.ok(answer.status === 200 || (answer.status >= 400 && answer.status < 500), `${key}: ${answer.status}`);
    } else {
      assert.equal(answer.status, 500, key);
      assert.deepEqual(body, { error: 'internal', message: 'Not built yet.' }, key);
    }
  }
  assert.deepEqual(await snapshot(tmp.root), before);
});

test('data: the guard refuses a design, another type, a missing folder, and a data page in a build that does not ship the type', async (t) => {
  const shipped = await serveData(t, { shipped: true });
  for (const key of P4D) {
    for (const slug of ['shop', 'ideas']) {
      const other = await shipped.call(key, (param) => (param === 'slug' ? slug : dataSample(param)));
      assert.equal(other.status, 409, `${key} on ${slug}`);
      assert.deepEqual(await other.json(), { error: 'conflict', message: NOT_A_DATA_PAGE_MESSAGE }, `${key} on ${slug}`);
    }
    const missing = await shipped.call(key, (param) => (param === 'slug' ? 'nothing-here' : dataSample(param)));
    assert.equal(missing.status, 404, `${key} on a missing folder`);
  }
  // A build from before data pages shipped: its folder is the newer-type card and nothing past it is read.
  const own = await serveData(t, { shipped: false });
  const before = await snapshot(own.tmp.root);
  for (const key of P4D) {
    const answer = await own.call(key, dataSample);
    assert.equal(answer.status, 409, key);
    assert.deepEqual(await answer.json(), { error: 'conflict', message: NEWER_TYPE_MESSAGE }, key);
  }
  assert.deepEqual(await snapshot(own.tmp.root), before);
});

test('data: the data export kinds (C23, built by WP-D8) have no plan, and both routes sit behind the token', async (t) => {
  const { tmp, fetchAt } = await serveData(t, { shipped: true });
  const before = await snapshot(tmp.root);
  const bodies = [
    { kind: 'data-png', slug: 'sales', options: { view: 'dashboard', width: 1280, scale: 1, filters: {} } },
    { kind: 'data-pdf', slug: 'sales', options: { view: 'story', filters: {} } },
    { kind: 'data-html', slug: 'sales' },
    { kind: 'data-csv', slug: 'sales', options: { dataset: 'orders' } },
  ];
  // The jobs themselves are test/service/export/data-export.test.ts's (a fake browser); none is started here.
  for (const body of bodies) {
    const plan = await fetchAt('POST', '/designs/sales/export-plan', body);
    assert.equal(plan.status, 400, `plan ${body.kind}`);
    assert.deepEqual(await plan.json(), { error: 'bad-request', message: 'This kind of export has no plan.' }, `plan ${body.kind}`);
    for (const url of ['/export-jobs', '/designs/sales/export-plan']) {
      assert.equal((await fetchAt('POST', url, body, null)).status, 401, `${url} ${body.kind} without a token`);
    }
  }
  assert.deepEqual(await snapshot(tmp.root), before);
});

// ---- Drawing on the canvas (documentation/specs/rail-parity-and-canvas-tools.md, Part T, Routes) ----
// The guard of the 3 DRAW routes: the bearer check, the path parameter, then a canvas this build knows. What a route
// does once past it is in test/service/drawings/.

const DRAW = ROUTE_KEYS.filter((key) => ROUTE_OWNERS[key] === 'DRAW');

const serveDrawings = async (t: TestContext) => {
  const quiet: Logger = { info: () => undefined, warn: () => undefined, error: () => undefined };
  const router = createRouter({ token: TOKEN, log: quiet });
  const tmp = await useTmpRoot(t, 'dc-draw-guard-');
  const ctx = createFakeContext({ root: tmp.root });
  t.after(() => ctx.dispose());
  configureArtifactRegistry(ctx, fakeRegistry());
  registerDrawingsRoutes(router, ctx);
  const server = createServiceServer(router);
  await listenLoopback(server, 0);
  t.after(() => new Promise<void>((resolve) => server.close(() => resolve())));
  const { port } = server.address() as AddressInfo;
  const call = (key: RouteKey, slug: string, token: string | null = TOKEN) => {
    const { method, pattern } = splitRouteKey(key);
    return fetch(`http://127.0.0.1:${port}${pattern.replace(':slug', slug)}`, {
      method,
      headers: token === null ? {} : { authorization: `Bearer ${token}` },
      ...(method === 'GET' ? {} : { body: '{}' }),
    });
  };
  await tmp.write('shop/design.json', { version: 1, kind: 'canvas', title: 'Shop', screens: [{ id: 'home', title: 'Home' }] });
  await tmp.write('shop/screens/home.html', '<h1>Home</h1>');
  await tmp.write('letter/design.json', { version: 1, kind: 'page', title: 'Letter' });
  await tmp.write('letter/index.html', '<h1>Letter</h1>');
  await tmp.write('ideas/artifact.json', { schema: 'design-chamber/artifact@1', type: 'whiteboard', title: 'Ideas' });
  await tmp.write('later/artifact.json', { schema: 'design-chamber/artifact@1', type: 'hologram', title: 'Later' });
  await tmp.write('plain/notes.txt', 'mine');
  return { tmp, router, call };
};

test('drawings: the 3 routes are registered and refuse a missing or wrong token with 401', async (t) => {
  const { router, call } = await serveDrawings(t);
  assert.equal(DRAW.length, 3);
  assert.deepEqual([...router.registered()].sort(), [...DRAW].sort());
  for (const key of DRAW) {
    for (const token of [null, 'wrong-token']) {
      const answer = await call(key, 'shop', token);
      assert.equal(answer.status, 401, `${key} ${String(token)}`);
      assert.deepEqual(await answer.json(), { error: 'unauthorized', message: 'This request did not carry the service token.' });
    }
  }
});

test('drawings: a slug that steps out is refused, a missing folder is 404, and anything but a canvas is 409; nothing is written', async (t) => {
  const { tmp, call } = await serveDrawings(t);
  const before = await snapshot(tmp.root);
  for (const key of DRAW) {
    for (const hostile of ['..%2F..%2Fetc', '..%5C..%5Cwindows', 'a%00b', '.trash', 'SHOP%2F']) {
      const answer = await call(key, hostile);
      assert.equal(answer.status, 400, `${key} ${hostile}`);
    }
    assert.equal((await call(key, 'nowhere')).status, 404, key);
    assert.equal((await call(key, 'plain')).status, 404, key);
    for (const slug of ['letter', 'ideas']) {
      const answer = await call(key, slug);
      assert.equal(answer.status, 409, `${key} ${slug}`);
      assert.deepEqual(await answer.json(), { error: 'conflict', message: NOT_A_CANVAS_MESSAGE });
    }
    const unknown = await call(key, 'later');
    assert.equal(unknown.status, 409);
    assert.deepEqual(await unknown.json(), { error: 'conflict', message: NEWER_TYPE_MESSAGE });
  }
  assert.deepEqual(await snapshot(tmp.root), before);
});
