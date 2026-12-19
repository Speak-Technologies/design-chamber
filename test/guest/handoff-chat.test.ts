// WP-I (phase-3-technical AD-12 steps 3 and 4, A3, B16-3): Start coding chat starts a new chat in the
// chosen project with the prompt as sent, titled "Build: <title>", a `handoff:` chip (never `design:`,
// which reconciliation would take as the design's own chat), navigation preserved; then records it.
// Nothing starts without a project, with an empty or too long prompt; a failed record keeps the chat.

import assert from 'node:assert/strict';
import { test } from 'node:test';

import type { StartSessionRequest } from '@openchamber/sdk';

import { FlowError } from '../../src/guest/flows.ts';
import { HANDOFF_MESSAGES, startHandoffChat } from '../../src/guest/handoff-chat.ts';
import type { ServiceClient } from '../../src/guest/service-client.ts';
import { HANDOFF_PROMPT_MAX } from '../../src/shared/limits.ts';

type Call = { key: string; options: unknown };

const setup = (options: { projects?: { id: string; directory: string }[]; sessionId?: string | null; startThrows?: Error; recordThrows?: boolean } = {}) => {
  const starts: StartSessionRequest[] = [];
  const calls: Call[] = [];
  const host = {
    listProjects: async () => ({ projects: options.projects ?? [{ id: 'proj_shop', directory: '/work/shop-web' }] }),
    startSession: async (request: StartSessionRequest) => {
      starts.push(request);
      if (options.startThrows) throw options.startThrows;
      return options.sessionId === null ? { sessionId: null, sent: 'skipped' as const, directory: '/x', worktree: null as never, failure: 'session-create-failed' as const } : { sessionId: options.sessionId ?? 'ses_coding', sent: 'sent' as const };
    },
  };
  const client = {
    call: async (key: string, callOptions: unknown) => {
      calls.push({ key, options: callOptions });
      if (options.recordThrows) throw new Error('down');
      return { prompt: '', bundlePath: '', warnings: [], last: null, changes: null, browser: 'ready' };
    },
  } as unknown as ServiceClient;
  return { deps: { host: host as unknown as Parameters<typeof startHandoffChat>[0]['host'], client }, starts, calls };
};

const input = { slug: 'shop', jobId: 'j_abcdefgh12', title: 'Shop\nnew', prompt: '  Please build it.\n', projectDirectory: '/work/shop-web/' };

test('starts the chat in the chosen project, then records it', async () => {
  const s = setup();
  const result = await startHandoffChat(s.deps, input);
  assert.equal(result.sessionId, 'ses_coding');
  assert.notEqual(result.view, null);
  assert.deepEqual(s.starts, [
    {
      providerId: 'design-chamber',
      id: 'handoff:shop',
      title: 'Build: Shop new',
      url: s.starts[0]?.url,
      data: { slug: 'shop', role: 'handoff' },
      text: 'Please build it.',
      projectId: 'proj_shop',
      navigation: 'preserve',
    },
  ]);
  assert.match(String(s.starts[0]?.url), /^https:\/\/.+\/shop$/);
  assert.deepEqual(s.calls, [{ key: 'POST /designs/:slug/handoff/started', options: { params: { slug: 'shop' }, body: { jobId: 'j_abcdefgh12', sessionId: 'ses_coding', projectDirectory: '/work/shop-web/' } } }]);
});

test('nothing starts without a known project or with a bad prompt', async () => {
  const unknown = setup({ projects: [{ id: 'other', directory: '/elsewhere' }] });
  await assert.rejects(startHandoffChat(unknown.deps, input), (error: FlowError) => error.code === 'no-project' && error.message === HANDOFF_MESSAGES.notProject('/work/shop-web/'));
  assert.equal(unknown.starts.length, 0);
  const s = setup();
  await assert.rejects(startHandoffChat(s.deps, { ...input, prompt: '   ' }), { message: HANDOFF_MESSAGES.emptyPrompt });
  await assert.rejects(startHandoffChat(s.deps, { ...input, prompt: 'x'.repeat(HANDOFF_PROMPT_MAX + 1) }), { message: HANDOFF_MESSAGES.tooLong(HANDOFF_PROMPT_MAX + 1) });
  await assert.rejects(startHandoffChat(s.deps, { ...input, projectDirectory: '' }), { message: HANDOFF_MESSAGES.noProject });
  assert.equal(s.starts.length, 0);
  assert.equal(s.calls.length, 0);
});

test('a refused start says why and records nothing; a failed record keeps the chat', async () => {
  const refused = setup({ startThrows: new Error('Session limit reached') });
  await assert.rejects(startHandoffChat(refused.deps, input), { message: "Couldn't start the chat: Session limit reached." });
  assert.equal(refused.calls.length, 0);
  const none = setup({ sessionId: null });
  await assert.rejects(startHandoffChat(none.deps, input), (error: FlowError) => error.code === 'start-failed');
  const unrecorded = setup({ recordThrows: true });
  const result = await startHandoffChat(unrecorded.deps, input);
  assert.deepEqual(result, { sessionId: 'ses_coding', view: null });
});
