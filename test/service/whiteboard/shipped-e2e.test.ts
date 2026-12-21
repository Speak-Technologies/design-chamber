// The whiteboard as this build ships it, end to end: the built service (dist/service/main.js, the production registry
// with the real whiteboard adapter, no test registry) on a scratch designs folder, then the built `dc` on the same
// folder. Create, list, read, two patches, an undo sent as ops, a version restored, the board moved to the trash; and
// `dc read` / `dc check` on a board. Run `npm run build` first (`npm run check` does).

import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdir, mkdtemp, readdir, readFile, realpath, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { test, type TestContext } from 'node:test';

import type { BoardPatchResponse, BoardReadResponse, CreateArtifactResponse, CreateVersionResponse, DeleteDesignResponse, DesignListResponse, KnownArtifactSummary, RestoreVersionResponse } from '../../../src/shared/api.ts';
import { ARTIFACT_TYPES } from '../../../src/shared/artifact-types.ts';
import type { BoardOp } from '../../../src/shared/board/schema.ts';
import { BUILT_MAIN, useServiceProcess, type RunningService } from '../../helpers/service-process.ts';

const CLI = path.resolve(import.meta.dirname, '..', '..', '..', 'dist', 'cli', 'dc.mjs');
const WRITER = 'w_e2eboard01';

const start = async (t: TestContext): Promise<{ root: string; settings: string; service: RunningService }> => {
  for (const built of [BUILT_MAIN, CLI]) assert.ok(existsSync(built), `${built} is missing. Run \`npm run build\` first.`);
  const dir = await realpath(await mkdtemp(path.join(os.tmpdir(), 'dc-board-e2e-')));
  t.after(() => rm(dir, { recursive: true, force: true, maxRetries: 3 }));
  const root = path.join(dir, 'designs');
  await mkdir(root);
  const settings = path.join(dir, 'settings.json');
  await writeFile(settings, JSON.stringify({ version: 1, root, downloadsDir: path.join(dir, 'downloads') }));
  return { root, settings, service: await useServiceProcess(t, { DC_SETTINGS_PATH: settings }, BUILT_MAIN) };
};

const json = async <T>(answer: Response, status = 200): Promise<T> => {
  const body = (await answer.json()) as T;
  assert.equal(answer.status, status, JSON.stringify(body));
  return body;
};

const dc = (root: string, settings: string, args: string[]): { code: number | null; out: string; err: string } => {
  const ran = spawnSync(process.execPath, [CLI, '--root', root, ...args], { encoding: 'utf8', timeout: 60_000, cwd: root, env: { ...process.env, DC_SETTINGS_PATH: settings } });
  return { code: ran.status, out: ran.stdout, err: ran.stderr };
};

test('this build ships the whiteboard: create, list, read, patch twice, undo by ops, restore a version, trash, dc read and dc check', { timeout: 120_000 }, async (t) => {
  assert.equal(ARTIFACT_TYPES.find((spec) => spec.id === 'whiteboard')?.shipped, true);
  const { root, settings, service } = await start(t);
  const call = (pathname: string, method = 'GET', body?: unknown) => service.request(pathname, { method, ...(body === undefined ? {} : { body }) });

  // Create: the generic route makes the folder, artifact.json and a one-page board.
  const made = await json<CreateArtifactResponse>(await call('/artifacts', 'POST', { type: 'whiteboard', title: 'Q4 retro', brief: 'A retro for the team', projectDirectory: null }));
  const { slug } = made;
  assert.equal(slug, 'q4-retro');
  assert.equal(made.summary.type, 'whiteboard');
  const artifact = JSON.parse(await readFile(path.join(root, slug, 'artifact.json'), 'utf8')) as { type: string; title: string };
  assert.deepEqual([artifact.type, artifact.title], ['whiteboard', 'Q4 retro']);

  // List: under `artifacts`, as its own type, never as a design.
  const list = await json<DesignListResponse>(await call('/designs'));
  assert.deepEqual(list.designs, []);
  assert.deepEqual((list.artifacts ?? []).map((card) => [card.slug, card.type]), [[slug, 'whiteboard']]);

  // Read: the board text and the sha the next patch is made on.
  const read = async (): Promise<{ sha: string; board: { pages: Array<{ id: string; items: Array<{ id: string; text?: string }> }> } }> => {
    const answer = await json<BoardReadResponse>(await call(`/whiteboards/${slug}/board`));
    assert.equal(answer.state, 'ok');
    assert.ok(answer.sha !== null && answer.text !== null);
    return { sha: answer.sha, board: JSON.parse(answer.text) as { pages: Array<{ id: string; items: Array<{ id: string; text?: string }> }> } };
  };
  const first = await read();
  assert.equal(first.board.pages.length, 1);
  const page = first.board.pages[0]?.id ?? '';
  assert.deepEqual(first.board.pages[0]?.items, []);

  // Two patches from one writer: a sticky added, then its words changed.
  let seq = 0;
  const patch = async (base: string, ops: BoardOp[]): Promise<BoardPatchResponse> =>
    json<BoardPatchResponse>(await call(`/whiteboards/${slug}/board/patch`, 'POST', { base, writer: WRITER, seq: (seq += 1), ops }));
  const added = await patch(first.sha, [{ op: 'add', page, item: { id: 'st_1', type: 'sticky', x: 0, y: 0, w: 200, h: 200, text: 'Went well' } }]);
  const edited = await patch(added.sha, [{ op: 'set', id: 'st_1', props: { text: 'Went really well' } }]);
  assert.notEqual(edited.sha, added.sha);
  assert.equal((await read()).board.pages[0]?.items[0]?.text, 'Went really well');

  // A manual version of this state, then Undo as the editor sends it: the inverse op, under the next seq.
  const version = await json<CreateVersionResponse>(await call(`/designs/${slug}/versions`, 'POST', { reason: 'manual', label: 'Before undo' }));
  assert.ok(version.created !== null);
  const undone = await patch(edited.sha, [{ op: 'set', id: 'st_1', props: { text: 'Went well' } }]);
  const afterUndo = await read();
  assert.equal(afterUndo.sha, undone.sha);
  assert.equal(afterUndo.board.pages[0]?.items[0]?.text, 'Went well');

  // A stale base is refused and changes nothing.
  const stale = await call(`/whiteboards/${slug}/board/patch`, 'POST', { base: first.sha, writer: WRITER, seq: (seq += 1), ops: [{ op: 'remove', id: 'st_1' }] });
  assert.equal(stale.status, 409);
  assert.equal(((await stale.json()) as { error: string }).error, 'stale');
  assert.equal((await read()).sha, undone.sha);

  // Restore the version: the board is back to the words it held.
  const restored = await json<RestoreVersionResponse>(await call(`/designs/${slug}/versions/${version.created.id}/restore`, 'POST'));
  // The restore keeps what it replaced (a restore point, or the newest version) and records the result as a new version.
  assert.notEqual(restored.restored.id, version.created.id);
  assert.ok(restored.before.id !== restored.restored.id);
  assert.equal((await read()).board.pages[0]?.items[0]?.text, 'Went really well');

  // dc read and dc check, on the same folder, through the built command and its own (production) registry.
  const described = dc(root, settings, ['read', slug]);
  assert.equal(described.code, 0, described.err);
  assert.match(described.out, /^Q4 retro \(q4-retro\)$/m);
  assert.match(described.out, /^Type: Whiteboard$/m);
  assert.match(described.out, /: 1 item$/m);
  const asJson = dc(root, settings, ['read', '--json', slug]);
  assert.equal(asJson.code, 0, asJson.err);
  assert.match(asJson.out, /"whiteboard"/);
  const checked = dc(root, settings, ['check', slug, '--static']);
  assert.equal(checked.code, 0, `${checked.out}\n${checked.err}`);
  assert.match(checked.out, /^Whiteboard "Q4 retro" \(q4-retro\): 1 board page, 1 item\. 0 errors, 0 warnings\.$/m);

  // Delete: the folder moves to the trash; the list is empty.
  const trashed = await json<DeleteDesignResponse>(await call(`/designs/${slug}`, 'DELETE'));
  assert.ok(trashed.trashedTo.includes('.trash'), trashed.trashedTo);
  assert.equal(existsSync(path.join(root, slug)), false);
  assert.ok((await readdir(path.join(root, '.trash'))).length > 0);
  const after = await json<DesignListResponse>(await call('/designs'));
  assert.deepEqual((after.artifacts ?? []).filter((card): card is KnownArtifactSummary => card.type !== 'unknown').map((card) => card.slug), []);
});
