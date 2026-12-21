// Code changed since the last sync (documentation/specs/phase-4-library-and-canvas-technical.md §L A6, §E row 7):
// `GET /systems/:id/code-changed` re-reads only the files a from-code system's values came from, inside the recorded
// code folder, never through a link, never in the Designs folder, at most SCAN_CANDIDATES_MAX files within the time
// bound, and writes nothing. A value change or a gone name counts; a comment, spacing or a new token does not. A
// missing or unreadable file counts as changed; any other failure answers "not changed"; 404 for an unknown system,
// 422 for a draft, 401 without the token, 400 for a traversal.

import assert from 'node:assert/strict';
import { lstat, readdir, readFile, rename, rm, symlink, writeFile } from 'node:fs/promises';
import type { AddressInfo } from 'node:net';
import path from 'node:path';
import { test, type TestContext } from 'node:test';

import type { CodeChangedResponse, CreateSystemScanResponse, SystemScanResponse } from '../../../src/shared/api.ts';
import { SCAN_CANDIDATES_MAX } from '../../../src/shared/limits.ts';
import type { SystemState } from '../../../src/shared/types.ts';
import { createRouter, createServiceServer, listenLoopback } from '../../../src/service/http.ts';
import { registerSystemScanRoutes } from '../../../src/service/routes/system-scans.ts';
import { registerSystemsRoutes } from '../../../src/service/routes/systems.ts';
import { codeChanged, recordedFileChanged, recordedFileSteps } from '../../../src/service/systems/drift.ts';
import { installScanJobs } from '../../../src/service/systems/extract.ts';
import { ensureSystemStore } from '../../../src/service/systems/store.ts';
import { createFakeContext } from '../../helpers/fake-context.ts';
import { useTmpRoot, type TmpRoot } from '../../helpers/tmp-root.ts';

const TOKEN = 'code-changed-token-0123456789';

const THEME = `:root {
  --brand: #111111;
  --surface: #222222;
}
@media (prefers-color-scheme: dark) {
  :root { --brand: #121212; }
}
`;
const TOKENS_JSON = `${JSON.stringify({ space: { sm: { $value: '4px' } } }, null, 2)}\n`;

type Answer = { status: number; json: unknown };

/**
 * A designs root (`designsAt` inside `outer` when given) and a project with two source files; Acme made from the
 * project's code and marked Ready.
 */
const setup = async (t: TestContext, options: { designsInProject?: boolean } = {}) => {
  const project = await useTmpRoot(t, 'dc-cc-project-');
  if (options.designsInProject === true) await project.write('Designs/.keep', '');
  const designs = options.designsInProject === true ? { root: project.at('Designs') } : await useTmpRoot(t, 'dc-cc-designs-');
  const ctx = createFakeContext({ root: designs.root, overrides: { designIndex: { all: () => [], get: () => null, bySession: () => [], ready: async () => true, dispose: async () => undefined } } });
  t.after(() => ctx.dispose());
  const jobs = installScanJobs(ctx, {});
  const router = createRouter({ token: TOKEN, log: ctx.log });
  registerSystemsRoutes(router, ctx);
  registerSystemScanRoutes(router, ctx);
  const server = createServiceServer(router);
  await listenLoopback(server, 0);
  t.after(() => new Promise<void>((resolve) => server.close(() => resolve())));
  const { port } = server.address() as AddressInfo;
  const call = async (method: string, url: string, body?: unknown, token: string | null = TOKEN): Promise<Answer> => {
    const answer = await fetch(`http://127.0.0.1:${port}${url}`, {
      method,
      headers: { ...(token === null ? {} : { authorization: `Bearer ${token}` }), ...(body === undefined ? {} : { 'content-type': 'application/json' }) },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
    return { status: answer.status, json: (await answer.json()) as unknown };
  };

  await project.write('styles/theme.css', THEME);
  await project.write('tokens/tokens.json', TOKENS_JSON);
  const started = await call('POST', '/system-scans', { directory: project.root });
  assert.equal(started.status, 200, JSON.stringify(started.json));
  const { scanId } = started.json as CreateSystemScanResponse;
  await jobs.settled(scanId);
  const got = (await call('GET', `/system-scans/${scanId}`)).json as SystemScanResponse;
  assert.equal(got.state, 'done', JSON.stringify(got));
  const made = await call('POST', '/systems', { name: 'Acme', code: { scanId, assets: [] } });
  assert.equal(made.status, 200, JSON.stringify(made.json));
  const systems = ensureSystemStore(ctx);
  await systems.patch('acme', { status: 'ready' });
  const stateFile = path.join(designs.root, '_systems', 'acme', '.chamber', 'state.json');
  const readState = async (): Promise<SystemState> => JSON.parse(await readFile(stateFile, 'utf8')) as SystemState;
  const writeState = async (change: (state: SystemState) => SystemState): Promise<void> => {
    await writeFile(stateFile, `${JSON.stringify(change(await readState()), null, 2)}\n`);
  };
  const ask = async (id = 'acme'): Promise<Answer> => call('GET', `/systems/${id}/code-changed`);
  return { ctx, project, designsRoot: designs.root, call, ask, readState, writeState };
};

const ok = (answer: Answer): CodeChangedResponse => {
  assert.equal(answer.status, 200, JSON.stringify(answer.json));
  return answer.json as CodeChangedResponse;
};

/** Every file under `dir` with its bytes and mtime, to prove a call wrote nothing. */
const tree = async (dir: string): Promise<Map<string, string>> => {
  const out = new Map<string, string>();
  const visit = async (at: string): Promise<void> => {
    for (const entry of await readdir(at, { withFileTypes: true })) {
      const abs = path.join(at, entry.name);
      if (entry.isDirectory()) await visit(abs);
      else {
        const info = await lstat(abs);
        out.set(abs, `${info.mtimeMs}:${info.size}:${entry.isFile() ? (await readFile(abs)).toString('base64') : 'link'}`);
      }
    }
  };
  await visit(dir);
  return out;
};

const canLink = async (t: TestContext, target: string, at: string, kind: 'file' | 'dir'): Promise<boolean> => {
  try {
    await symlink(target, at, kind);
    return true;
  } catch {
    t.skip('this machine cannot make links');
    return false;
  }
};

// ---- the pure parts ----

test('a recorded file changed: a value or a gone name counts, a mode only one side sets does not', () => {
  const recorded = [{ name: '--brand', light: '#111111', dark: '#121212' }];
  const token = (light: string | null, dark: string | null, name = '--brand') => ({ name, light, dark, line: 1, hint: null });
  assert.equal(recordedFileChanged(recorded, [token('#111111', '#121212')]), false);
  assert.equal(recordedFileChanged(recorded, [token('#111111', null), token(null, '#121212')]), false, 'modes merged within the file');
  assert.equal(recordedFileChanged(recorded, [token('#111111', null)]), false, 'a mode the code dropped is not a value change');
  assert.equal(recordedFileChanged(recorded, [token('#111111', '#121212'), token('#999999', null, '--new')]), false, 'a new name is not a change');
  assert.equal(recordedFileChanged(recorded, [token('#aaaaaa', '#121212')]), true);
  assert.equal(recordedFileChanged(recorded, [token('#111111', '#bababa')]), true);
  assert.equal(recordedFileChanged(recorded, [token('#111111', '#121212', '--other')]), true, 'the name is gone');
  assert.equal(recordedFileChanged(recorded, [token('#111111', '#121212'), token('#aaaaaa', null)]), false, 'the first value in the file stands');
});

test('a recorded file name is a plain project-relative CSS or token JSON path, never a step up or a secret', () => {
  assert.deepEqual(recordedFileSteps('styles/theme.css'), ['styles', 'theme.css']);
  assert.deepEqual(recordedFileSteps('tokens/tokens.json'), ['tokens', 'tokens.json']);
  for (const bad of ['', '../outside.css', 'styles/../../x.css', './theme.css', '/etc/theme.css', 'a//b.css', 'C:/x.css', 'styles\\theme.css', 'theme.css:stream', 'a\u0000.css', 'notes.md', 'package.json', '.env.css', `${'a/'.repeat(2100)}x.css`]) {
    assert.equal(recordedFileSteps(bad), null, JSON.stringify(bad.slice(0, 40)));
  }
});

// ---- the route ----

test('unchanged code answers not changed with the project name; nothing is written', async (t) => {
  const { ask, project, designsRoot } = await setup(t);
  const before = [await tree(project.root), await tree(designsRoot)];
  assert.deepEqual(ok(await ask()), { changed: false, project: path.basename(project.root), files: 0 });
  assert.deepEqual([await tree(project.root), await tree(designsRoot)], before);
});

test('a comment, spacing or a new token is not a change; a changed value or a gone name is, per file', async (t) => {
  const { ask, project, designsRoot } = await setup(t);
  await project.write('styles/theme.css', `/* tidy */\n${THEME.replace('--surface: #222222;', '--surface:   #222222;\n  --fresh: 2px;')}`);
  assert.deepEqual(ok(await ask()), { changed: false, project: path.basename(project.root), files: 0 });

  await project.write('styles/theme.css', THEME.replace('--brand: #111111;', '--brand: #aaaaaa;'));
  const before = [await tree(project.root), await tree(designsRoot)];
  assert.deepEqual(ok(await ask()), { changed: true, project: path.basename(project.root), files: 1 });
  // Read-only: the project and the Designs folder (state.json included) are byte for byte as they were.
  assert.deepEqual([await tree(project.root), await tree(designsRoot)], before);

  await project.write('tokens/tokens.json', `${JSON.stringify({ space: { md: { $value: '8px' } } })}\n`);
  assert.deepEqual(ok(await ask()), { changed: true, project: path.basename(project.root), files: 2 });
});

test('a missing, too large or unreadable source file counts as changed', async (t) => {
  const { ask, project } = await setup(t);
  await rm(project.at('tokens/tokens.json'));
  assert.equal(ok(await ask()).files, 1);
  await project.write('tokens/tokens.json', `${TOKENS_JSON}${' '.repeat(1_000_001)}`);
  assert.equal(ok(await ask()).files, 1, 'over SCAN_FILE_MAX_BYTES');
  await rm(project.at('tokens/tokens.json'));
  await project.write('tokens/tokens.json/inner.css', 'x');
  assert.equal(ok(await ask()).files, 1, 'now a folder');
});

test('a source file now behind a link counts as changed and the link is never followed', async (t) => {
  const { ask, project } = await setup(t);
  const outside = await useTmpRoot(t, 'dc-cc-outside-');
  // The link's target holds exactly the recorded values: reading through it would answer "not changed".
  await outside.write('theme.css', THEME);
  await rm(project.at('styles/theme.css'));
  if (!(await canLink(t, outside.at('theme.css'), project.at('styles/theme.css'), 'file'))) return;
  assert.deepEqual(ok(await ask()), { changed: true, project: path.basename(project.root), files: 1 });
});

test('a source folder now behind a link counts as changed and is never followed', async (t) => {
  const { ask, project } = await setup(t);
  const outside = await useTmpRoot(t, 'dc-cc-outside-');
  await outside.write('theme.css', THEME);
  await rm(project.at('styles'), { recursive: true });
  if (!(await canLink(t, outside.root, project.at('styles'), 'dir'))) return;
  assert.deepEqual(ok(await ask()), { changed: true, project: path.basename(project.root), files: 1 });
});

test('a code folder now a link elsewhere, gone, or inside the Designs folder answers not changed and reads nothing', async (t) => {
  const { ask, project, writeState, designsRoot } = await setup(t);
  const elsewhere = await useTmpRoot(t, 'dc-cc-elsewhere-');
  await elsewhere.write('styles/theme.css', THEME.replace('#111111', '#aaaaaa'));
  const name = path.basename(project.root);
  const moved = `${project.root}-moved`;
  t.after(() => rm(moved, { recursive: true, force: true }));
  await rename(project.root, moved);
  assert.deepEqual(ok(await ask()), { changed: false, project: name, files: 0 }, 'gone');
  if (await canLink(t, elsewhere.root, project.root, 'dir')) {
    assert.deepEqual(ok(await ask()), { changed: false, project: name, files: 0 }, 'a link to another folder with other values');
    await rm(project.root);
  }
  await rename(moved, project.root);
  // A tampered state.json pointing the code folder at the Designs folder: refused by the scan rules.
  await writeState((state) => ({ ...state, sources: { ...state.sources, code: { ...(state.sources.code as NonNullable<SystemState['sources']['code']>), directory: designsRoot } } }));
  assert.deepEqual(ok(await ask()), { changed: false, project: path.basename(designsRoot), files: 0 });
});

test('a recorded path that escapes the project or lands in the Designs folder counts as changed and is never read', async (t) => {
  // The Designs folder inside the project, holding a file with the recorded values: reading it would answer "not changed".
  const { ask, project, writeState, designsRoot } = await setup(t, { designsInProject: true });
  const inDesigns = path.relative(project.root, path.join(designsRoot, 'theme.css')).split(path.sep).join('/');
  await project.write(inDesigns, THEME);
  const outside = await useTmpRoot(t, 'dc-cc-outside-');
  await outside.write('theme.css', THEME);
  const upAndOut = `../${path.basename(outside.root)}/theme.css`;
  for (const file of [inDesigns, upAndOut]) {
    await writeState((state) => ({ ...state, provenance: { '--brand': { file, line: 2, light: '#111111', dark: '#121212' } } }));
    assert.deepEqual(ok(await ask()), { changed: true, project: path.basename(project.root), files: 1 }, file);
  }
});

test('at most SCAN_CANDIDATES_MAX recorded files are compared', async (t) => {
  const { ask, writeState } = await setup(t);
  const provenance: SystemState['provenance'] = {};
  for (let n = 0; n <= SCAN_CANDIDATES_MAX; n += 1) provenance[`--t${n}`] = { file: `gone/f${String(n).padStart(4, '0')}.css`, line: 1, light: '1px', dark: null };
  await writeState((state) => ({ ...state, provenance }));
  const answer = ok(await ask());
  assert.equal(answer.changed, true);
  assert.equal(answer.files, SCAN_CANDIDATES_MAX);
});

test('the compare stops at the time bound', async (t) => {
  const { ctx, writeState } = await setup(t);
  const provenance: SystemState['provenance'] = {};
  for (let n = 0; n < 10; n += 1) provenance[`--t${n}`] = { file: `gone/f${n}.css`, line: 1, light: '1px', dark: null };
  await writeState((state) => ({ ...state, provenance }));
  let clock = 0;
  const answer = await codeChanged(ctx, 'acme', { now: () => (clock += 1), timeMs: 4 });
  assert.ok(answer.files > 0 && answer.files < 10, String(answer.files));
});

test('no recorded values, a repo-backed system or no code source: not changed, nothing read', async (t) => {
  const { ask, project, writeState, readState } = await setup(t);
  await rm(project.at('styles/theme.css'));
  const name = path.basename(project.root);
  const original = await readState();
  await writeState((state) => ({ ...state, provenance: {} }));
  assert.deepEqual(ok(await ask()), { changed: false, project: name, files: 0 });
  await writeState(() => ({ ...original, home: { kind: 'repo', directory: project.root, folder: 'design-system', livingPage: 'design-system/index.html', adoptedAt: '2026-12-01T00:00:00.000Z' } }));
  assert.deepEqual(ok(await ask()), { changed: false, project: name, files: 0 });
  await writeState(() => ({ ...original, sources: { ...original.sources, code: null } }));
  assert.deepEqual(ok(await ask()), { changed: false, project: null, files: 0 });
  await writeState(() => original);
  assert.deepEqual(ok(await ask()), { changed: true, project: name, files: 1 });
});

test('an unknown system is 404, a draft is 422, no token is 401 and a traversal is 400', async (t) => {
  const { ask, call, ctx } = await setup(t);
  const gone = await ask('nope');
  assert.equal(gone.status, 404);
  assert.equal((gone.json as { error: string }).error, 'not-found');
  await ensureSystemStore(ctx).patch('acme', { status: 'draft' });
  const draft = await ask();
  assert.equal(draft.status, 422);
  assert.deepEqual(draft.json, { error: 'invalid', message: "Acme is a draft, so it can't be used for designs yet." });
  for (const token of [null, 'wrong']) assert.equal((await call('GET', '/systems/acme/code-changed', undefined, token)).status, 401);
  for (const hostile of ['..%2F..%2Fetc', '..%5Cx', 'a%00b']) {
    const answer = await call('GET', `/systems/${hostile}/code-changed`);
    assert.equal(answer.status, 400, hostile);
  }
});
