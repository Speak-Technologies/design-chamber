// File events on a folder that is not a design (a design.json naming another kind, or a later type's artifact.json)
// are normal: the folder-request and system-choice reconcilers leave it alone without a warning line each time
// (QA round 1, item 5). A real failure still logs.

import assert from 'node:assert/strict';
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { test } from 'node:test';

import { composeService } from '../../../src/service/compose.ts';
import type { Logger } from '../../../src/service/context.ts';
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
