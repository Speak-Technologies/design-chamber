// File events on a folder that is not a design (a design.json naming another kind, or a later type's artifact.json)
// are normal: the folder-request and system-choice reconcilers leave it alone without a warning line each time
// (QA round 1, item 5). A real failure still logs.

import assert from 'node:assert/strict';
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { test } from 'node:test';

import { NotADesignError } from '../../../src/service/artifacts/registry.ts';
import { composeService } from '../../../src/service/compose.ts';
import type { Logger } from '../../../src/service/context.ts';
import { createFolderRequestReconciler } from '../../../src/service/folder-requests.ts';
import { ApiError } from '../../../src/service/http.ts';
import { createChoiceReconciler } from '../../../src/service/systems/choice.ts';
import type { LinkService } from '../../../src/service/systems/link.ts';
import { createFakeContext } from '../../helpers/fake-context.ts';
import { useTmpRoot } from '../../helpers/tmp-root.ts';
import { REPO_ROOT } from '../core/harness.ts';

const sleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

test('a folder whose design.json names another kind, or a later type, logs no reconciler warning', async (t) => {
  const tmp = await useTmpRoot(t);
  const root = tmp.at('designs');
  await mkdir(root, { recursive: true });
  const settingsPath = tmp.at('settings.json');
  await writeFile(settingsPath, `${JSON.stringify({ version: 1, root })}\n`, 'utf8');
  const warnings: string[] = [];
  const log: Logger = { info: () => {}, warn: (event) => void warnings.push(event), error: (event) => void warnings.push(event) };
  const service = await composeService({ token: 'qa-token', log, packageRoot: REPO_ROOT, version: '0.0.0-test', env: { DC_SETTINGS_PATH: settingsPath }, homeDir: tmp.at('home') });
  t.after(() => service.dispose());
  const design = await service.ctx.store.create({ kind: 'page', title: 'Real', brief: '', preset: null, projectDirectory: null });

  await mkdir(path.join(root, 'odd-kind'));
  await mkdir(path.join(root, 'later-map'));
  for (let round = 0; round < 3; round += 1) {
    await writeFile(path.join(root, 'odd-kind', 'design.json'), JSON.stringify({ version: 1, kind: 'whiteboard', title: `Odd ${round}`, folderRequest: { add: ['Q4'] }, systemChoice: 'none' }));
    await writeFile(path.join(root, 'later-map', 'artifact.json'), JSON.stringify({ schema: 'design-chamber/artifact@1', type: 'mindmap', title: `Later ${round}` }));
    await sleep(400);
  }
  // A real design's edit after them: once its request is acted on, the queue has run past the odd folders.
  const file = path.join(design.path, 'design.json');
  await writeFile(file, JSON.stringify({ version: 1, kind: 'page', title: 'Real', folderRequest: { add: ['Nowhere'] } }));
  const deadline = Date.now() + 15_000;
  while (Date.now() < deadline && (await service.ctx.store.get(design.slug)).state.folderRequestProblem === undefined) await sleep(50);
  assert.deepEqual((await service.ctx.store.get(design.slug)).state.folderRequestProblem, { unknown: ['Nowhere'] });
  await sleep(1500);
  const noisy = warnings.filter((event) => event === 'folders.request-failed' || event === 'systems.choice-failed');
  assert.deepEqual(noisy, [], JSON.stringify(warnings));
});

test('only a folder that is not a design, or is gone, is passed over quietly: any other 409 still logs', async (t) => {
  const tmp = await useTmpRoot(t);
  const errors: Record<string, Error> = {
    'not-a-design': new NotADesignError('conflict', 'This item was made with a newer Design Chamber. Update to open it.'),
    gone: new ApiError('not-found', 'That design does not exist.'),
    busy: new ApiError('conflict', 'design.json changed while Design Chamber was reading it.'),
  };
  const ctx = createFakeContext({ root: tmp.root });
  t.after(() => ctx.dispose());
  // Every read of a slug throws that slug's error, as the store's classify-first read would.
  Object.assign(ctx.store, { get: async (slug: string) => Promise.reject(errors[slug] ?? new Error(`no ${slug}`)) });
  // Safe: the link service is never reached; every reconcile stops at the store read.
  const link = {} as LinkService;
  const choices = createChoiceReconciler({ ctx, link });
  const requests = createFolderRequestReconciler({ ctx, folders: { changeByName: async () => Promise.reject(new Error('not reached')) } });
  t.after(() => { choices.stop(); requests.stop(); });
  for (const slug of Object.keys(errors)) {
    await choices.reconcile(slug);
    await requests.reconcile(slug);
  }
  const warned = ctx.logs.filter((line) => line.level === 'warn').map((line) => `${line.event} ${String(line.fields?.slug)}`);
  assert.deepEqual(warned.sort(), ['folders.request-failed busy', 'systems.choice-failed busy']);
});
