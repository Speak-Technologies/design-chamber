// What is played after the user's change was put back (documentation/specs/phase-5-watch.md, parts 2 and 5): the real
// composed service, watcher and guard, the real board view (its doc) over the real routes, and an agent that saves from
// the copy it read earlier. Only what the user can see change may have a step.

import assert from 'node:assert/strict';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import type { AddressInfo } from 'node:net';
import path from 'node:path';
import { test, type TestContext } from 'node:test';

import { createServiceClient } from '../../../src/guest/service-client.ts';
import { openBoardDoc, type BoardDocForeign } from '../../../src/guest/whiteboard/doc.ts';
import { ensureArtifactStore } from '../../../src/service/artifacts/store.ts';
import { composeService } from '../../../src/service/compose.ts';
import type { Logger } from '../../../src/service/context.ts';
import { createServiceServer, listenLoopback } from '../../../src/service/http.ts';
import { placedPage } from '../../../src/shared/board/present.ts';
import type { BoardFile, BoardOp } from '../../../src/shared/board/schema.ts';
import type { ChangeEvent } from '../../../src/shared/types.ts';
import { boardSteps } from '../../../src/shared/watch/board-steps.ts';
import { useTmpRoot } from '../../helpers/tmp-root.ts';

const REPO_ROOT = path.resolve(import.meta.dirname, '..', '..', '..');
const TOKEN = 'watch-putback-token-01';
const CHAT = 'ses_watch_putback_01';
const sleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));
const until = async (what: string, done: () => boolean): Promise<void> => {
  for (let waited = 0; waited < 8000; waited += 20) {
    if (done()) return;
    await sleep(20);
  }
  assert.fail(`never happened: ${what}`);
};

type Item = { id: string; [key: string]: unknown };
/** A board as an agent writes it: no places anywhere, Design Chamber puts everything. */
const WRITTEN: Item[] = [
  ...['good', 'bad', 'next'].flatMap((name): Item[] => [
    { id: `s_${name}`, type: 'section', title: name, color: 'blue' },
    ...Array.from({ length: 4 }, (_, n): Item => ({ id: `n_${name}_${n}`, type: 'sticky', text: `${name} ${n}`, in: `s_${name}` })),
  ]),
  { id: 's_flow', type: 'section', title: 'How it ships', arrange: 'flow-right' },
  ...Array.from({ length: 4 }, (_, n): Item => ({ id: `sh_${n}`, type: 'shape', shape: 'rounded', text: `Step ${n}`, in: 's_flow' })),
  ...Array.from({ length: 3 }, (_, n): Item => ({ id: `cn_${n}`, type: 'connector', from: { item: `sh_${n}` }, to: { item: `sh_${n + 1}` }, heads: { end: 'arrow' } })),
];
const boardText = (items: Item[]): string => `${JSON.stringify({ schema: 'design-chamber/board@1', pages: [{ id: 'pg_1', title: 'Page 1', items }] }, null, 2)}\n`;

/** The service, and a board view on it in a running turn; `saves` are the changes the view heard the agent make. */
const open = async (t: TestContext) => {
  const tmp = await useTmpRoot(t, 'dc-watch-putback-');
  await mkdir(tmp.at('designs/retro'), { recursive: true });
  await tmp.write('settings.json', { version: 1, root: tmp.at('designs') });
  await tmp.write('designs/retro/artifact.json', { schema: 'design-chamber/artifact@1', type: 'whiteboard', title: 'Launch retro' });
  const file = tmp.at('designs/retro/board.json');
  await writeFile(file, boardText(WRITTEN));
  const quiet: Logger = { info: () => undefined, warn: () => undefined, error: () => undefined };
  const service = await composeService({ token: TOKEN, log: quiet, packageRoot: REPO_ROOT, version: '0.0.0-test', env: { DC_SETTINGS_PATH: tmp.at('settings.json') }, homeDir: tmp.at('home'), watch: { debounceMs: 40, pollMs: 300 } });
  const server = createServiceServer(service.router);
  await listenLoopback(server, 0);
  const { port } = server.address() as AddressInfo;
  const client = createServiceClient({
    serviceRequest: async (request) => {
      const url = new URL(request.path, `http://127.0.0.1:${port}`);
      for (const [key, value] of Object.entries(request.query ?? {})) url.searchParams.set(key, String(value));
      const answer = await fetch(url, { method: request.method, headers: { authorization: `Bearer ${TOKEN}`, connection: 'close' }, ...(request.body === undefined ? {} : { body: request.body }) });
      return { status: answer.status, body: await answer.text() };
    },
  });
  await ensureArtifactStore(service.ctx).patch('retro', { sessionId: CHAT });
  await until('the chat is known', () => service.ctx.designIndex.bySession(CHAT).length > 0);
  await sleep(150);
  const started = await fetch(`http://127.0.0.1:${port}/session-events`, { method: 'POST', headers: { authorization: `Bearer ${TOKEN}`, connection: 'close' }, body: JSON.stringify({ v: 1, requestId: 'r', event: { id: 'e', type: 'turn-started', at: Date.now(), session: { id: CHAT, parentId: null }, project: { directory: null }, linked: [] } }) });
  assert.equal(started.status, 200);
  await until('the turn', () => service.ctx.activity.of(CHAT)?.state === 'working');

  // The view hears of changes as the frames do: every event of the service, handed on.
  const listeners = new Set<(batch: { reset: boolean; events: readonly ChangeEvent[] }) => void>();
  service.ctx.hub.subscribe((event) => queueMicrotask(() => listeners.forEach((listener) => listener({ reset: false, events: [event] }))));
  const saves: BoardDocForeign[] = [];
  const doc = openBoardDoc(client, 'retro', {
    writer: 'w_watchputback',
    keepMine: () => true,
    onForeign: (change) => saves.push(change),
    changes: (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  });
  t.after(async () => {
    doc.dispose();
    await new Promise<void>((resolve) => server.close(() => resolve()));
    await service.dispose();
  });
  await until('the board', () => doc.state().board !== null);
  return { doc, saves, file, agent: (items: Item[]) => writeFile(file, boardText(items)), fileItems: async (): Promise<Item[]> => (JSON.parse(await readFile(file, 'utf8')) as { pages: { items: Item[] }[] }).pages[0]?.items ?? [] };
};

const NEW: Item = { id: 'tx_new', type: 'text', text: 'Ship on Friday' };
const played = (saves: readonly BoardDocForeign[]): string[] => saves.flatMap(({ before, after, diff }) => boardSteps(before, after, diff, 'pg_1')).map((step) => `${step.kind} ${step.words.key} ${step.at.join(' ')}`);

/** Where an item is drawn now, as `x,y`. */
const placeOf = (board: BoardFile | null, id: string): string => {
  const page = board?.pages[0];
  const item = page === undefined ? undefined : placedPage(page).items.find((one) => one.id === id);
  return `${String(item?.x)},${String(item?.y)}`;
};

for (const [what, ops, moved] of [
  ['a note’s words', [{ op: 'set', id: 'n_good_0', props: { text: 'Mine' } }], []],
  // The two notes after the deleted one close its gap in the agent's copy, which has no places: that is seen.
  ['a note’s words and a delete', [{ op: 'set', id: 'n_good_0', props: { text: 'Mine' } }, { op: 'remove', id: 'n_bad_1' }], ['n_bad_2', 'n_bad_3']],
] as const) {
  test(`after the user changed ${what}, a save from the old copy plays only what can be seen`, { timeout: 30_000 }, async (t) => {
    const view = await open(t);
    for (const op of ops) view.doc.apply([op as unknown as BoardOp], 'Edit');
    await until('the user’s save', () => view.doc.state().pending === 0);
    await sleep(200);
    view.saves.length = 0;
    const before = view.doc.state().board;
    await view.agent([...WRITTEN, NEW]);
    await until('the agent’s save in the view', () => view.doc.state().board?.pages[0]?.items.some((item) => item.id === NEW.id) === true);
    await sleep(900);
    for (const { id } of WRITTEN.filter((item) => item.type === 'sticky' && item.id !== 'n_bad_1')) assert.equal(placeOf(view.doc.state().board, id) === placeOf(before, id), !(moved as readonly string[]).includes(id), `${id} moved on screen or not`);
    assert.deepEqual(played(view.saves), [...moved.map((id) => `change note ${id}`), 'add text tx_new']);
    const notice = view.doc.state().notices.find((entry) => entry.kind === 'agent-change');
    assert.equal(notice?.kind === 'agent-change' ? notice.count : null, moved.length + 1, 'the notice counts the same things');
    assert.equal((await view.fileItems()).find((item) => item.id === 'n_good_0')?.text, 'Mine', 'and the user’s words are back');
  });
}
