// The guard with a disk, a clock and versions the test holds (documentation/specs/phase-5-watch.md, B3): a slow or full
// disk, a second writer, the caps, an item with no chat. Real files in a scratch folder.

import assert from 'node:assert/strict';
import { mkdir, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { test, type TestContext } from 'node:test';

import type { ChangeEmit, SessionActivity } from '../../../src/service/context.ts';
import { createGuard, type GuardDeps } from '../../../src/service/guard/guard.ts';
import { replaceFileIfHashUnchanged } from '../../../src/service/paths.ts';
import { parseBoard } from '../../../src/shared/board/parse.ts';
import type { BoardFile, BoardOp } from '../../../src/shared/board/schema.ts';
import { GUARD_HELD_EDITS_MAX, GUARD_QUIET_TURN_MS } from '../../../src/shared/limits.ts';
import type { ChangeEvent } from '../../../src/shared/types.ts';
import { useTmpRoot } from '../../helpers/tmp-root.ts';
import { sha256 } from '../whiteboard/board-fixtures.ts';

const CHAT = 'ses_guard_unit_0001';
const sleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));
const note = (id: string, text: string) => ({ id, type: 'sticky', x: 0, y: 0, w: 200, h: 200, text });
const textOf = (...items: object[]): string => `${JSON.stringify({ schema: 'design-chamber/board@1', pages: [{ id: 'pg_1', title: 'Ideas', items }] })}\n`;
const parsed = (text: string): BoardFile => {
  const result = parseBoard(text);
  assert.ok(result.ok);
  return result.board;
};
const set = (id: string, text: string): BoardOp[] => [{ op: 'set', id, props: { text } }];

const setup = async (t: TestContext, extra: Partial<GuardDeps> = {}, chat: string | null = CHAT) => {
  const tmp = await useTmpRoot(t, 'dc-guard-unit-');
  const dir = tmp.at('ideas');
  const file = path.join(dir, 'board.json');
  await mkdir(dir, { recursive: true });
  await writeFile(file, textOf(note('st_1', 'Was')));
  const events: ChangeEmit[] = [];
  const logs: string[] = [];
  const own: string[] = [];
  const clock = { now: Date.now() };
  let activity: SessionActivity | null = chat === null ? null : { sessionId: chat, state: 'working', at: clock.now - 1000, directory: null };
  let versions = 0;
  const push = (event: string, fields?: unknown): void => void logs.push(JSON.stringify([event, fields]));
  const deps: GuardDeps = {
    item: async (slug) => ({ slug, dir, as: 'artifact' }),
    peek: async () => readFile(path.join(dir, '.chamber', 'held.json')).then(() => true, () => false),
    session: async () => chat,
    activity: { of: () => activity, working: () => (activity?.state === 'working' ? [activity] : []) },
    versions: () => ({
      snapshot: async () => null,
      userEdit: async (_slug: string, _reason: string, steps: { precheck(): Promise<unknown>; apply(plan: unknown): Promise<{ response: unknown }> }) => {
        const plan = await steps.precheck();
        versions += 1;
        return { response: (await steps.apply(plan)).response, version: null };
      },
    }) as unknown as ReturnType<GuardDeps['versions']>, // Safe: the guard passes only these two steps and reads only `response`.
    selfWrites: { record: (_slug, rel) => void own.push(rel), forget: (_slug, rel) => void own.push(`-${rel}`) },
    hub: {
      emit: (event) => {
        events.push(event);
        return { ...event, seq: events.length } as unknown as ChangeEvent; // Safe: the guard ignores the answer.
      },
    },
    ledger: async () => undefined,
    log: { info: push, warn: push, error: push },
    now: () => clock.now,
    retryMs: 40,
    ...extra,
  };
  const guards: ReturnType<typeof createGuard>[] = [];
  const make = () => {
    const guard = createGuard(deps);
    guards.push(guard);
    return guard;
  };
  t.after(() => guards.forEach((guard) => guard.dispose()));
  return {
    guard: make(),
    make,
    dir,
    file,
    events,
    logs,
    own,
    clock,
    versions: () => versions,
    activity: (next: SessionActivity | null) => void (activity = next),
    text: () => readFile(file, 'utf8'),
    /** The user's save as the board store does it: the file first, then the note. */
    user: async (guard: ReturnType<typeof createGuard>, before: string, after: string, ops: BoardOp[]) => {
      await writeFile(file, after);
      await guard.noteBoard('ideas', 'board.json', parsed(before), ops, { base: sha256(before), sha: sha256(after), bytes: Buffer.from(after) });
    },
  };
};
const WAS = textOf(note('st_1', 'Was'));
const MINE = textOf(note('st_1', 'Mine'));
const AGENT = textOf(note('st_1', 'Agent'), note('st_a', 'New'));

test('a file that can’t be written as the turn ends: the user’s edit is still there to put back, or the list says it is lost', async (t) => {
  let busy = true;
  const rig = await setup(t, { replaceFile: async (...args) => (busy ? 'busy' : replaceFileIfHashUnchanged(...args)) });
  await rig.user(rig.guard, WAS, MINE, set('st_1', 'Mine'));
  await writeFile(rig.file, AGENT);
  await rig.guard.finish('ideas');
  await rig.guard.empty('ideas');
  busy = false;
  await sleep(400);
  const back = (await rig.text()).includes('"Mine"');
  const said = (await rig.guard.list('ideas')).entries.some((entry) => entry.state === 'lost');
  assert.ok(back || said);
});
