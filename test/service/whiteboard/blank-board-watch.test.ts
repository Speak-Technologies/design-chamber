// A blank whiteboard behind the real service, folder watcher and all (New dialog → Create blank). The create is
// announced twice, by the route and by the watcher that then finds the folder: neither may read as an agent writing,
// while an agent writing that same board right afterwards still must.

import assert from 'node:assert/strict';
import { readFile, writeFile } from 'node:fs/promises';
import { test } from 'node:test';

import { batchAgentFiles, initialTrack, phaseOf, reduceBuild } from '../../../src/guest/build-activity.ts';
import type { ChangesResponse, CreateArtifactResponse } from '../../../src/shared/api.ts';
import type { ChangeEvent } from '../../../src/shared/types.ts';
import { useServiceProcess } from '../../helpers/service-process.ts';
import { useTmpRoot } from '../../helpers/tmp-root.ts';

/** What a board's build strip says after these events, for a board with no chat. */
const stripAfter = (events: readonly ChangeEvent[], slug: string): string => {
  const { files, created } = batchAgentFiles(events, slug);
  return phaseOf(reduceBuild(initialTrack(0), { kind: 'files', at: 1_000, files, created }), 2_000);
};

test('a board the user just made is not the agent writing; an agent writing it right after is', { timeout: 60_000 }, async (t) => {
  const tmp = await useTmpRoot(t, 'dc-blank-watch-');
  // A dot file: the watcher never reports it.
  const settings = tmp.at('.settings.json');
  await writeFile(settings, JSON.stringify({ version: 1, root: tmp.root, downloadsDir: tmp.at('.downloads') }));
  const service = await useServiceProcess(t, { DC_SETTINGS_PATH: settings });

  const events: ChangeEvent[] = [];
  let since = 0;
  let epoch = '';
  /** Read the change feed until `done`, keeping every event. */
  const until = async (done: () => boolean, what: string): Promise<void> => {
    const deadline = Date.now() + 20_000;
    while (!done()) {
      assert.ok(Date.now() < deadline, `no ${what}: ${JSON.stringify(events)}\n${service.output()}`);
      const answer = (await (await service.request('/changes', { query: { since: String(since), ...(epoch === '' ? {} : { epoch }) } })).json()) as ChangesResponse;
      events.push(...answer.events);
      since = answer.seq;
      epoch = answer.epoch;
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
  };
  // The feed's position before anything is made.
  await until(() => epoch !== '', 'change feed');

  const made = await service.request('/artifacts', { method: 'POST', body: { type: 'whiteboard', title: 'New whiteboard', brief: '', projectDirectory: null } });
  assert.equal(made.status, 200);
  const { slug } = (await made.json()) as CreateArtifactResponse;
  const added = (): ChangeEvent[] => events.filter((event) => event.slug === slug && event.kind === 'added');
  await until(() => added().length >= 2, 'second `added`, the watcher’s');
  assert.deepEqual(added().map((event) => event.origin), ['user', 'user']);
  assert.deepEqual(batchAgentFiles(events, slug), { files: [], created: false, restored: false });
  assert.equal(stripAfter(events, slug), 'hidden');

  // The agent writes the board.
  const file = tmp.at(`${slug}/board.json`);
  await writeFile(file, `${await readFile(file, 'utf8')}\n`);
  await until(() => batchAgentFiles(events, slug).files.includes('board.json'), 'agent save');
  assert.equal(stripAfter(events, slug), 'writing');
});
