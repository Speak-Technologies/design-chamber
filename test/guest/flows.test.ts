// Chat flows (docs/SPEC.md §10) against the fake host + fake service.
import assert from 'node:assert/strict';
import { test } from 'node:test';

import { HostRequestError, type ComposeRequest, type GuestFileItem, type GuestMessageItem, type GuestSessionRecord, type PromptRequest, type StartSessionRequest } from '@openchamber/sdk';

import { createFakeServices, createFakeService, type FakeServices } from '../../src/guest/fake-services.ts';
import type { ChangeBatch } from '../../src/guest/changes.ts';
import { createFlows, FlowError, MESSAGES, OPEN_FILE_AS_PAGE_ACTION, openInRail, openIntentOf, openSystemInRail, planReconciliation, takesOpenRequest, type Flows, type ItemTarget } from '../../src/guest/flows.ts';
import type { ChangeKind } from '../../src/shared/types.ts';
import { sameDirectory } from '../../src/shared/path-compare.ts';
import { createGuestHost } from '../../src/guest/host.ts';
import { createServiceClient } from '../../src/guest/service-client.ts';

const tick = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 0));
const batchOf = (...kinds: ChangeKind[]): ChangeBatch => ({ reset: false, epoch: 'e', seq: kinds.length, events: kinds.map((kind, index) => ({ seq: index + 1, slug: 'x', kind })) });
const until = async (check: () => boolean, label: string): Promise<void> => {
  for (let i = 0; i < 200; i += 1) {
    if (check()) return;
    await tick();
  }
  assert.fail(`timed out waiting for ${label}`);
};

type Setup = FakeServices & { flows: Flows };

const setup = (options: Parameters<typeof createFakeServices>[0] = {}, now?: () => number): Setup => {
  const fakes = createFakeServices(options);
  fakes.host.emitReady();
  return { ...fakes, flows: createFlows({ host: fakes.guestHost, client: fakes.client, ...(now ? { now } : {}) }) };
};

const COFFEE = 'coffee-subscription';
const LINKED = 'ses_fake_coffee';
const comments = (s: Setup) => s.service.designs.get(COFFEE)?.design.comments ?? [];
const routes = (s: Setup, from = 0) => s.service.requests.slice(from).map((request) => `${request.method} ${request.path}`);
const composed = (s: Setup) => s.host.callsOf('compose').map(([request]) => request as ComposeRequest);
const toasts = (s: Setup) => s.host.callsOf('toast').map(([request]) => (request as { message: string }).message);

// ---- §10.1 slash commands ----

test('/design and /page resolve to our chip via POST /chip with the frame directory + session', async () => {
  const s = setup({ surface: 'background', session: { id: 'ses_here', title: 'Here', busy: false } });
  const chip = await s.flows.resolveSlashCommand({ command: 'design', args: '  a pricing page  ' });
  assert.equal(chip.providerId, 'design-chamber');
  assert.match(chip.id, /^design:a-pricing-page$/);
  assert.deepEqual(chip.data, { slug: 'a-pricing-page', kind: 'canvas' });
  const body = JSON.parse(s.service.requests.at(-1)?.body ?? '{}');
  assert.deepEqual(body, { kind: 'canvas', brief: 'a pricing page', projectDirectory: 'C:\\Users\\you\\projects\\shop', sessionId: 'ses_here' });
  const artifact = await s.flows.resolveSlashCommand({ command: 'page', args: '' });
  assert.deepEqual(artifact.data, { slug: 'untitled-page', kind: 'page' });
  assert.equal(s.service.designs.get('a-pricing-page')?.design.sessionId, null, 'linking waits for reconciliation');
  await assert.rejects(s.flows.resolveSlashCommand({ command: 'deploy', args: '' }), FlowError);
});

test('/board asks POST /chip for a whiteboard with the brief, the frame directory and the session, and attaches its chip', async () => {
  const fakes = createFakeServices({ surface: 'background', directory: '/home/you/shop', session: { id: 'ses_here', title: 'Here', busy: false } });
  fakes.host.emitReady();
  const sent: Array<{ path: string; body: unknown }> = [];
  const chip = { providerId: 'design-chamber', id: 'design:q4-retro', title: 'Q4 retro', url: 'https://design-chamber.invalid/design/q4-retro/1', text: 'Board text', data: { slug: 'q4-retro', kind: 'whiteboard' } };
  const client = createServiceClient({
    serviceRequest: async (request) => {
      sent.push({ path: request.path, body: request.body === undefined ? undefined : JSON.parse(request.body) });
      return { status: 200, body: JSON.stringify({ slug: 'q4-retro', chip }) };
    },
  });
  const flows = createFlows({ host: fakes.guestHost, client });
  const attached = await flows.resolveSlashCommand({ command: 'board', args: '  A retro for Q4  ' });
  assert.deepEqual(sent, [{ path: '/chip', body: { kind: 'whiteboard', brief: 'A retro for Q4', projectDirectory: '/home/you/shop', sessionId: 'ses_here' } }]);
  assert.deepEqual(attached, { providerId: 'design-chamber', id: 'design:q4-retro', title: 'Q4 retro', url: chip.url, text: 'Board text', data: { slug: 'q4-retro', kind: 'whiteboard' } });
  // A service refusal reaches the host as its sentence, as /design's does.
  const refusing = createFlows({ host: fakes.guestHost, client: createServiceClient({ serviceRequest: async () => ({ status: 409, body: JSON.stringify({ error: 'conflict', message: 'The designs folder is missing.' }) }) }) });
  await assert.rejects(refusing.resolveSlashCommand({ command: 'board', args: '' }), (error: unknown) => error instanceof Error && !(error instanceof FlowError) && error.message === 'The designs folder is missing.');
});

test('/data asks POST /chip for a data page with the brief, the frame directory and the session, and attaches its chip', async () => {
  const fakes = createFakeServices({ surface: 'background', directory: '/home/you/shop', session: { id: 'ses_here', title: 'Here', busy: false } });
  fakes.host.emitReady();
  const sent: Array<{ path: string; body: unknown }> = [];
  const chip = { providerId: 'design-chamber', id: 'design:q4-sales', title: 'Q4 sales', url: 'https://design-chamber.invalid/design/q4-sales/1', text: 'Data text', data: { slug: 'q4-sales', kind: 'data' } };
  const client = createServiceClient({
    serviceRequest: async (request) => {
      sent.push({ path: request.path, body: request.body === undefined ? undefined : JSON.parse(request.body) });
      return { status: 200, body: JSON.stringify({ slug: 'q4-sales', chip }) };
    },
  });
  const flows = createFlows({ host: fakes.guestHost, client });
  const attached = await flows.resolveSlashCommand({ command: 'data', args: '  Q4 sales by region  ' });
  assert.deepEqual(sent, [{ path: '/chip', body: { kind: 'data', brief: 'Q4 sales by region', projectDirectory: '/home/you/shop', sessionId: 'ses_here' } }]);
  assert.deepEqual(attached, { providerId: 'design-chamber', id: 'design:q4-sales', title: 'Q4 sales', url: chip.url, text: 'Data text', data: { slug: 'q4-sales', kind: 'data' } });
  // A service refusal reaches the host as its sentence, as /design's does.
  const refusing = createFlows({ host: fakes.guestHost, client: createServiceClient({ serviceRequest: async () => ({ status: 409, body: JSON.stringify({ error: 'conflict', message: 'The designs folder is missing.' }) }) }) });
  await assert.rejects(refusing.resolveSlashCommand({ command: 'data', args: '' }), (error: unknown) => error instanceof Error && !(error instanceof FlowError) && error.message === 'The designs folder is missing.');
});

test('an unknown slash command names every command Design Chamber knows', async () => {
  const s = setup({ surface: 'background' });
  await assert.rejects(s.flows.resolveSlashCommand({ command: 'deploy', args: '' }), (error: unknown) => error instanceof FlowError && error.message === 'Design Chamber knows /design, /page, /board, /data and /design-system only.');
});

test('slash command: a service error is rethrown as a plain Error with the service sentence', async () => {
  const fakes = createFakeServices();
  const client = createServiceClient({
    serviceRequest: async () => ({ status: 400, body: JSON.stringify({ error: 'bad-request', message: 'The brief is too long (over 2 000 characters).' }) }),
  });
  const flows = createFlows({ host: fakes.guestHost, client });
  await assert.rejects(flows.resolveSlashCommand({ command: 'design', args: 'x' }), (error: unknown) => {
    assert.ok(error instanceof Error && !(error instanceof FlowError));
    assert.equal(error.message, 'The brief is too long (over 2 000 characters).');
    return true;
  });
});

// ---- §10.2 new design ----

test('new design in a new chat: chip → startSession(open) → PATCH sessionId', async () => {
  const s = setup();
  const result = await s.flows.newDesign({ kind: 'canvas', brief: 'Checkout redesign', preset: 'minimal-saas', destination: 'new-chat' });
  const [request] = s.host.callsOf('startSession')[0] as [StartSessionRequest];
  assert.equal(request.text, 'Checkout redesign');
  assert.equal(request.navigation, 'open');
  assert.equal(request.id, `design:${result.slug}`);
  assert.equal(s.service.designs.get(result.slug)?.design.sessionId, result.sessionId);
  assert.equal(s.service.designs.get(result.slug)?.design.preset, 'minimal-saas');

  await s.flows.newDesign({ kind: 'page', brief: '   ', destination: 'new-chat' });
  assert.equal((s.host.callsOf('startSession')[1]?.[0] as StartSessionRequest).text, "Let's start this design.");
});

test('new design without a project: inline error, nothing created', async () => {
  const s = setup({ directory: null });
  const count = s.service.designs.size;
  await assert.rejects(s.flows.newDesign({ kind: 'canvas', brief: 'x', destination: 'new-chat' }), (error: unknown) => {
    assert.ok(error instanceof FlowError);
    assert.equal(error.code, 'no-project');
    assert.equal(error.message, MESSAGES.noProject);
    return true;
  });
  assert.equal(s.service.designs.size, count);
});

test('new design in the current chat: attach + compose(append); the page closes', async () => {
  const s = setup({ surface: 'page', session: { id: 'ses_cur', title: 'Current', busy: false } });
  const result = await s.flows.newDesign({ kind: 'canvas', brief: 'Landing page', destination: 'current-chat' });
  assert.equal(s.host.callsOf('attach').length, 1);
  assert.deepEqual(s.host.callsOf('compose')[0], [{ text: 'Landing page', mode: 'append' }]);
  assert.equal(s.host.callsOf('close').length, 1);
  assert.equal(result.sessionId, 'ses_cur');
  assert.equal(s.host.callsOf('startSession').length, 0);

  const rail = setup({ surface: 'panel', session: { id: 'ses_cur', title: 'Current', busy: false } });
  await rail.flows.newDesign({ kind: 'page', brief: '', destination: 'current-chat' });
  assert.equal(rail.host.callsOf('close').length, 0);
  assert.equal(rail.host.callsOf('compose').length, 0);
});

test('new design with filing (Phase 2.6 AD-5): the pick travels in POST /chip and the per-target results come back', async () => {
  const s = setup({ surface: 'page', session: { id: 'ses_cur', title: 'Current', busy: false } });
  s.service.folders.set('f_aaaaaaaaaa', { name: 'Q4 launch', created: '2026-11-01T10:00:00.000Z', slugs: new Set() });
  const filing = { folders: ['f_aaaaaaaaaa', 'f_zzzzzzzzzz'], projects: ['C:\\Users\\you\\projects\\blog'] };

  const viaNewChat = await s.flows.newDesign({ kind: 'page', brief: 'Pricing', destination: 'new-chat', filing });
  const chipBody = JSON.parse(s.service.requests.find((request) => request.path === '/chip')?.body ?? '{}');
  assert.deepEqual(chipBody.filing, filing);
  assert.deepEqual(viaNewChat.filing?.results.map((result) => (result.ok ? 'ok' : result.code)), ['ok', 'gone', 'ok']);
  assert.deepEqual([...(s.service.folders.get('f_aaaaaaaaaa')?.slugs ?? [])], [viaNewChat.slug]);
  assert.deepEqual([...(s.service.projectMembers.get('C:\\Users\\you\\projects\\blog') ?? [])], [viaNewChat.slug]);

  const viaCurrent = await s.flows.newDesign({ kind: 'canvas', brief: 'Wall', destination: 'current-chat', filing: { folders: ['f_aaaaaaaaaa'] } });
  assert.deepEqual(viaCurrent.filing?.results, [{ target: { kind: 'folder', id: 'f_aaaaaaaaaa' }, ok: true }]);

  // No pick: no `filing` in the body or the result (the chip is exactly as before).
  const before = s.service.requests.length;
  const plain = await s.flows.newDesign({ kind: 'page', brief: 'Plain', destination: 'new-chat' });
  const plainBody = JSON.parse(s.service.requests.slice(before).find((request) => request.path === '/chip')?.body ?? '{}');
  assert.equal(Object.hasOwn(plainBody, 'filing'), false);
  assert.equal(Object.hasOwn(plain, 'filing'), false);
});

test('the fake batch route: atomic refuses with the sentence and keeps nothing; a derived project is a quiet no-op', async () => {
  const s = setup();
  s.service.folders.set('f_aaaaaaaaaa', { name: 'From', created: '2026-11-01T10:00:00.000Z', slugs: new Set([COFFEE]) });
  const move = await s.client.call('POST /memberships', {
    body: {
      changes: [
        { target: { kind: 'folder', id: 'f_aaaaaaaaaa' }, remove: [COFFEE] },
        { target: { kind: 'folder', id: 'f_zzzzzzzzzz' }, add: [COFFEE] },
      ],
      atomic: true,
    },
  }).catch((error: unknown) => error);
  assert.ok(move instanceof Error);
  assert.equal(move.message, "That folder isn't there any more.");
  assert.deepEqual([...(s.service.folders.get('f_aaaaaaaaaa')?.slugs ?? [])], [COFFEE]);

  // A design made in this chat's project: filing it there again by hand is a quiet no-op.
  const { slug } = await s.flows.newDesign({ kind: 'page', brief: 'Shop page', destination: 'new-chat' });
  const own = 'c:/users/you/projects/shop/';
  const answer = await s.client.call('POST /memberships', { body: { changes: [{ target: { kind: 'project', directory: own }, add: [slug] }] } });
  assert.deepEqual(answer.results, [{ target: { kind: 'project', directory: own }, ok: true }]);
  assert.deepEqual(answer.list.projects, []);
});

// ---- §10.3 continue in chat ----

test('continue in chat: opens the linked session', async () => {
  const s = setup();
  assert.deepEqual(await s.flows.continueInChat(COFFEE), { outcome: 'opened', sessionId: LINKED });
  assert.deepEqual(s.host.callsOf('openSession'), [[LINKED]]);
  assert.equal(s.host.callsOf('startSession').length, 0);
});

test('continue in chat: NO_SESSION falls back to a new session in the design project, then links it', async () => {
  const s = setup({ knownSessions: [] });
  s.host.projects = [
    { id: 'proj_shop', name: 'shop', directory: 'C:\\Users\\you\\projects\\shop' },
    { id: 'proj_brand', name: 'brand', directory: 'C:/Users/You/Projects/Brand/' },
  ];
  const coffee = s.service.designs.get(COFFEE);
  assert.ok(coffee);
  coffee.design.projectDirectory = 'C:\\Users\\you\\projects\\brand';
  const result = await s.flows.continueInChat(COFFEE);
  assert.equal(result.outcome, 'new-session');
  const [request] = s.host.callsOf('startSession')[0] as [StartSessionRequest];
  assert.equal(request.projectId, 'proj_brand');
  assert.equal(request.navigation, 'open');
  assert.match(request.text ?? '', /continue/i);
  assert.equal(coffee.design.sessionId, result.sessionId);
  assert.notEqual(result.sessionId, LINKED);

  // Other host errors are not swallowed.
  const t = setup();
  t.host.behavior.openSession = async () => {
    throw new HostRequestError('DISABLED', 'paused');
  };
  await assert.rejects(t.flows.continueInChat(COFFEE), /paused/);
});

test('continue in chat: no linked session starts one in the current project', async () => {
  const s = setup();
  const result = await s.flows.continueInChat('launch-announcement');
  assert.equal(result.outcome, 'new-session');
  assert.equal(s.host.callsOf('openSession').length, 0);
  assert.equal((s.host.callsOf('startSession')[0]?.[0] as StartSessionRequest).projectId, 'proj_shop');
});

// ---- §10.4 send comments ----

test('send comments, branch 1: the linked session is selected and idle → sent + marked with the latest version', async () => {
  const s = setup({ session: { id: LINKED, title: 'Coffee', busy: false } });
  const result = await s.flows.sendComments(COFFEE);
  assert.equal(result.outcome, 'sent');
  assert.deepEqual(result.commentIds, ['c_hero01']);
  const [prompt] = s.host.callsOf('prompt')[0] as [PromptRequest];
  assert.equal(prompt.send, true);
  assert.match(prompt.text, /Revise "Coffee subscription": 1 comment/);
  const comment = comments(s)[0];
  assert.equal(comment?.status, 'sent');
  assert.equal(comment?.sentVersion, s.service.designs.get(COFFEE)?.versions.at(-1)?.n);
  assert.equal(toasts(s).length, 0);
});

/** Make the next `count` mark-sent calls fail like a service that restarted mid-send. */
const failMarkSent = (s: Setup, count: number): void => {
  const original = s.service.handle;
  let left = count;
  s.service.handle = async (request) => {
    if (request.path.endsWith('/comments/mark-sent') && left > 0) {
      left -= 1;
      return { status: 500, body: JSON.stringify({ error: 'internal', message: 'design.json is locked.' }) };
    }
    return original(request);
  };
};

test('send comments: a mark-sent failure after a delivered prompt is not a send error (KI-2)', async () => {
  const s = setup({ session: { id: LINKED, title: 'Coffee', busy: false } });
  failMarkSent(s, 2);
  const result = await s.flows.sendComments(COFFEE);
  assert.equal(result.outcome, 'sent', 'the chat got it: no rejection that would invite a resend');
  assert.equal(result.markFailed, true);
  assert.equal(comments(s)[0]?.status, 'open');
  assert.equal(s.host.callsOf('prompt').length, 1);

  // One failure is retried once and goes unnoticed.
  const t = setup({ session: { id: LINKED, title: 'Coffee', busy: false } });
  failMarkSent(t, 1);
  const retried = await t.flows.sendComments(COFFEE);
  assert.equal(retried.outcome, 'sent');
  assert.equal(retried.markFailed, undefined);
  assert.equal(comments(t)[0]?.status, 'sent');
});

test('send comments passes the pins\' anchor states to the prompt route (only when there are any)', async () => {
  const s = setup({ session: { id: LINKED, title: 'Coffee', busy: false } });
  const before = s.service.requests.length;
  await s.flows.sendComments(COFFEE, undefined, { c_hero01: 'moved' });
  const prompt = s.service.requests.slice(before).find((request) => request.path.endsWith('/prompt'));
  assert.deepEqual(JSON.parse(prompt?.body ?? '{}'), { purpose: 'revision', anchorStates: { c_hero01: 'moved' } });

  const t = setup({ session: { id: LINKED, title: 'Coffee', busy: false } });
  const start = t.service.requests.length;
  await t.flows.sendComments(COFFEE, undefined, {});
  const plain = t.service.requests.slice(start).find((request) => request.path.endsWith('/prompt'));
  assert.deepEqual(JSON.parse(plain?.body ?? '{}'), { purpose: 'revision' });
});

test('send comments with a link (an item with no GET /designs/:slug, a whiteboard) delivers by that link and never reads the detail', async () => {
  const s = setup({ session: { id: LINKED, title: 'Coffee', busy: false } });
  const before = s.service.requests.length;
  const result = await s.flows.sendComments(COFFEE, undefined, undefined, { sessionId: LINKED, projectDirectory: null });
  assert.equal(result.outcome, 'sent');
  assert.deepEqual(result.commentIds, ['c_hero01']);
  assert.ok(!routes(s, before).includes(`GET /designs/${COFFEE}`), routes(s, before).join(', '));
  assert.ok(routes(s, before).includes(`POST /designs/${COFFEE}/comments/mark-sent`));
  assert.equal(comments(s)[0]?.status, 'sent');

  // The link is the item's, not the detail's: a link naming no chat starts a new one even though the design has one.
  const t = setup({ session: { id: LINKED, title: 'Coffee', busy: false } });
  const fresh = await t.flows.sendComments(COFFEE, undefined, undefined, { sessionId: null, projectDirectory: null });
  assert.equal(fresh.outcome, 'new-session');

  // Without a link the detail is read, as before.
  const u = setup({ session: { id: LINKED, title: 'Coffee', busy: false } });
  const start = u.service.requests.length;
  await u.flows.sendComments(COFFEE);
  assert.ok(routes(u, start).includes(`GET /designs/${COFFEE}`));
});

test('send comments, branch 1 busy: composed + toast, still marked sent; SESSION_BUSY race also composes', async () => {
  const s = setup({ session: { id: LINKED, title: 'Coffee', busy: true } });
  const result = await s.flows.sendComments(COFFEE);
  assert.equal(result.outcome, 'composed');
  assert.equal(s.host.callsOf('prompt').length, 0, 'a busy chat is never sent to, and its draft is never replaced');
  assert.deepEqual(composed(s).map((request) => request.mode), ['append']);
  assert.match(composed(s)[0]?.text ?? '', /Revise "Coffee subscription"/);
  assert.deepEqual(toasts(s), [MESSAGES.busy]);
  assert.equal(comments(s)[0]?.status, 'sent');

  const race = setup({ session: { id: LINKED, title: 'Coffee', busy: false } });
  race.host.behavior.prompt = async (request) => {
    if (request.send) throw new HostRequestError('SESSION_BUSY', 'busy');
    return { sent: 'skipped' };
  };
  assert.equal((await race.flows.sendComments(COFFEE)).outcome, 'composed');
  assert.deepEqual(race.host.callsOf('prompt').map(([request]) => (request as PromptRequest).send), [true]);
  assert.deepEqual(composed(race).map((request) => request.mode), ['append']);
  assert.deepEqual(toasts(race), [MESSAGES.busy]);

  const failed = setup({ session: { id: LINKED, title: 'Coffee', busy: false } });
  failed.host.behavior.prompt = async () => ({ sent: 'no-model' });
  await assert.rejects(failed.flows.sendComments(COFFEE), (error: unknown) => error instanceof FlowError && error.code === 'send-failed');
  assert.equal(comments(failed)[0]?.status, 'open', 'not marked when nothing was sent');
});

test('send comments, branch 2: another chat selected → outbox, rail opened, openSession; comments stay open', async () => {
  const s = setup({ session: { id: 'ses_other', title: 'Other', busy: false } });
  s.host.behavior.openSurface = async () => {
    throw new HostRequestError('UNSUPPORTED', 'no rail here');
  };
  const result = await s.flows.sendComments(COFFEE);
  assert.equal(result.outcome, 'outbox');
  assert.equal(s.service.outbox?.sessionId, LINKED);
  assert.deepEqual(s.service.outbox?.commentIds, ['c_hero01']);
  assert.deepEqual(s.host.callsOf('openSurface'), [['plugin:design-chamber']]);
  assert.deepEqual(s.host.callsOf('openSession'), [[LINKED]]);
  assert.equal(s.host.callsOf('prompt').length, 0, 'the page never prompts a session it did not select');
  assert.equal(comments(s)[0]?.status, 'open');
});

test('outbox delivery: the rail delivers exactly once, only to the right session', async () => {
  const service = createFakeService();
  const page = setup({ service, surface: 'page', session: { id: 'ses_other', title: 'Other', busy: false } });
  await page.flows.sendComments(COFFEE);
  assert.ok(service.outbox);

  // Two rail frames (e.g. two windows) see the same session at once.
  const railA = setup({ service, surface: 'panel', session: null });
  const railB = setup({ service, surface: 'panel', session: null });
  const stopA = railA.flows.watchOutbox();
  const stopB = railB.flows.watchOutbox();

  // A different session selected: nothing is taken.
  railA.host.setSession({ id: 'ses_other', title: 'Other', busy: false });
  await tick();
  assert.ok(service.outbox, 'outbox for another session stays');

  railA.host.setSession({ id: LINKED, title: 'Coffee', busy: false });
  railB.host.setSession({ id: LINKED, title: 'Coffee', busy: false });
  await until(() => comments(page)[0]?.status === 'sent', 'comment marked sent');
  await tick();
  const prompts = [...railA.host.callsOf('prompt'), ...railB.host.callsOf('prompt')];
  assert.equal(prompts.length, 1, 'delivered exactly once');
  assert.equal((prompts[0]?.[0] as PromptRequest).send, true);
  assert.equal(service.outbox, null);

  // Selecting the session again later delivers nothing more.
  railA.host.setSession({ id: 'ses_other', title: 'Other', busy: false });
  railA.host.setSession({ id: LINKED, title: 'Coffee', busy: false });
  await tick();
  assert.equal(railA.host.callsOf('prompt').length + railB.host.callsOf('prompt').length, 1);
  stopA();
  stopB();
});

test('the Work Status frame delivers with the rail closed, once even with the rail there too, and only to the linked chat', async () => {
  const service = createFakeService();
  const page = setup({ service, surface: 'page', session: { id: 'ses_other', title: 'Other', busy: false } });
  await page.flows.ask(COFFEE, { text: ASK });
  assert.deepEqual(toasts(page), [MESSAGES.openingChat], 'said before the page closes, for when no frame of ours is on screen there');

  const status = setup({ service, surface: 'status', session: { id: 'ses_other', title: 'Other', busy: false } });
  const rail = setup({ service, surface: 'panel', session: null });
  status.flows.watchOutbox();
  rail.flows.watchOutbox();
  await tick();
  assert.ok(service.outbox, 'another chat: it stays');
  status.host.setSession({ id: LINKED, title: 'Coffee', busy: false });
  rail.host.setSession({ id: LINKED, title: 'Coffee', busy: false });
  await until(() => service.outbox === null, 'delivered');
  await tick();
  assert.equal(status.host.callsOf('prompt').length + rail.host.callsOf('prompt').length, 1);
});

test('outbox delivery: a chat selected while the last look is still running is not skipped', async () => {
  const service = createFakeService();
  service.outbox = { sessionId: LINKED, slug: COFFEE, text: 'Revise', commentIds: [], version: null, created: new Date().toISOString() };
  const frame = setup({ service, surface: 'status', session: { id: 'ses_other', title: 'Other', busy: false } });
  frame.flows.watchOutbox();
  frame.host.setSession({ id: LINKED, title: 'Coffee', busy: false }); // the first GET has not answered yet
  await until(() => frame.host.callsOf('prompt').length === 1, 'delivered');
});

test('outbox delivery: the user moved on between the look and the send → nothing goes into the other chat, the message waits', async () => {
  const service = createFakeService();
  service.outbox = { sessionId: LINKED, slug: COFFEE, text: 'Revise', commentIds: [], version: null, created: new Date().toISOString() };
  const frame = setup({ service, surface: 'status', session: { id: 'ses_other', title: 'Other', busy: false } });
  assert.equal(await frame.flows.deliverOutbox({ id: LINKED, title: 'Coffee', busy: false }), 'none');
  assert.equal(frame.host.callsOf('prompt').length + composed(frame).length, 0);
  assert.equal(service.outbox?.text, 'Revise');
});

test('outbox: nothing is dropped without a word (refused by the chat, replaced by a newer message, the switch refused)', async () => {
  const waiting = { sessionId: LINKED, slug: COFFEE, text: 'Revise', commentIds: [], version: null, created: new Date().toISOString() };
  const refused = setup({ session: { id: LINKED, title: 'Coffee', busy: false } });
  refused.service.outbox = { ...waiting };
  refused.host.behavior.prompt = async () => ({ sent: 'no-model' });
  assert.equal(await refused.flows.deliverOutbox(), 'none');
  assert.deepEqual(refused.host.callsOf('toast'), [[{ kind: 'error', message: MESSAGES.notDelivered, persistent: true, copy: { text: 'Revise' } }]]);

  const replaced = setup({ session: { id: 'ses_other', title: 'Other', busy: false } });
  replaced.service.outbox = { ...waiting };
  await replaced.flows.ask(COFFEE, { text: ASK });
  assert.ok(replaced.service.outbox?.text.includes(ASK));
  assert.deepEqual(replaced.host.callsOf('toast')[0], [{ kind: 'error', message: MESSAGES.replacedWaiting, persistent: true, copy: { text: 'Revise' } }]);

  // The ask bar keeps the words and says it was not sent, so nothing may stay queued to go out later.
  const stayed = setup({ session: { id: 'ses_other', title: 'Other', busy: false } });
  stayed.host.behavior.openSession = async () => {
    throw new HostRequestError('HOST_REJECTED', 'The user chose to stay.');
  };
  await assert.rejects(stayed.flows.ask(COFFEE, { text: ASK }), /chose to stay/);
  assert.equal(stayed.service.outbox, null);
});

test('outbox delivery: a message older than 10 minutes goes into the message box, never sent by itself; busy delivery composes', async () => {
  const service = createFakeService();
  const created = '2026-10-26T18:00:00.000Z';
  service.outbox = { sessionId: LINKED, slug: COFFEE, text: 'Revise', commentIds: ['c_hero01'], version: 1, created };
  const old = { ...service.outbox };
  const late = setup({ service, surface: 'panel', session: { id: LINKED, title: 'Coffee', busy: false } }, () => Date.parse(created) + 11 * 60_000);
  assert.equal(await late.flows.deliverOutbox({ id: LINKED, title: 'Coffee', busy: false }), 'composed');
  assert.deepEqual(composed(late), [{ text: 'Revise', mode: 'append' }]);
  assert.deepEqual(toasts(late), [MESSAGES.waitedLong]);
  assert.equal(late.host.callsOf('prompt').length, 0);
  assert.equal(service.outbox, null);

  service.outbox = old;
  const busy = setup({ service, surface: 'panel', session: { id: LINKED, title: 'Coffee', busy: true } }, () => Date.parse(created) + 60_000);
  assert.equal(await busy.flows.deliverOutbox({ id: LINKED, title: 'Coffee', busy: true }), 'composed');
  assert.deepEqual(toasts(busy), [MESSAGES.busy]);
  assert.deepEqual(composed(busy), [{ text: 'Revise', mode: 'append' }]);
  assert.equal(busy.host.callsOf('prompt').length, 0);
  assert.equal(service.outbox, null);
});

test('send comments, branch 2 → 3: the linked session is gone → outbox taken back, new chat', async () => {
  const s = setup({ knownSessions: [], session: { id: 'ses_other', title: 'Other', busy: false } });
  const result = await s.flows.sendComments(COFFEE);
  assert.equal(result.outcome, 'new-session');
  assert.equal(s.service.outbox, null);
  const [request] = s.host.callsOf('startSession')[0] as [StartSessionRequest];
  assert.match(request.text ?? '', /Revise/);
  assert.equal(request.id, `design:${COFFEE}`);
  assert.equal(s.service.designs.get(COFFEE)?.design.sessionId, result.sessionId);
  assert.equal(comments(s)[0]?.status, 'sent');
});

test('send comments, branch 3: no linked session → new chat; nothing open → nothing', async () => {
  const s = setup();
  const coffee = s.service.designs.get(COFFEE);
  assert.ok(coffee);
  coffee.design.sessionId = null;
  const result = await s.flows.sendComments(COFFEE);
  assert.equal(result.outcome, 'new-session');
  assert.equal(s.host.callsOf('openSession').length, 0);
  assert.equal(comments(s)[0]?.status, 'sent');

  const again = await s.flows.sendComments(COFFEE);
  assert.equal(again.outcome, 'nothing');
  assert.equal(s.host.callsOf('startSession').length, 1);
});

test('send comments: one id sends and marks only that comment', async () => {
  const s = setup({ session: { id: LINKED, title: 'Coffee', busy: false } });
  const coffee = s.service.designs.get(COFFEE);
  assert.ok(coffee);
  coffee.design.comments.push({ ...coffee.design.comments[0], id: 'c_second', body: 'Second pin' } as (typeof coffee.design.comments)[number]);
  const result = await s.flows.sendComments(COFFEE, ['c_second']);
  assert.equal(result.outcome, 'sent');
  assert.deepEqual(result.commentIds, ['c_second']);
  assert.deepEqual(coffee.design.comments.map((comment) => [comment.id, comment.status]), [['c_hero01', 'open'], ['c_second', 'sent']]);
  const [prompt] = s.host.callsOf('prompt')[0] as [PromptRequest];
  assert.match(prompt.text, /Second pin/);
  assert.ok(!prompt.text.includes('Make the headline shorter and warmer.'), 'the other open comment is not in the message');
});

test('send comments: a named comment goes whatever its status, like the real service; an unknown id is refused', async () => {
  const s = setup({ session: { id: LINKED, title: 'Coffee', busy: false } });
  const coffee = s.service.designs.get(COFFEE);
  assert.ok(coffee);
  const [hero] = coffee.design.comments;
  assert.ok(hero);
  hero.status = 'sent';
  const result = await s.flows.sendComments(COFFEE, [hero.id]);
  assert.deepEqual(result.commentIds, [hero.id], 'the service does not filter named ids to open ones');
  await assert.rejects(s.flows.sendComments(COFFEE, ['c_gone99']), /None of those comments exist any more/);
});

// ---- the ask bar ----

const ASK = 'Make the headline bigger';
const askBody = (s: Setup): Record<string, unknown> => {
  const request = s.service.requests.filter((r) => r.path.endsWith('/prompt')).at(-1);
  return JSON.parse(request?.body ?? '{}') as Record<string, unknown>;
};
const ELEMENT = {
  screen: 'home',
  viewport: 'laptop',
  anchor: { selector: 'main > h1', text: 'Fresh coffee', html: '<h1>', rect: { x: 1, y: 2, w: 3, h: 4 }, point: { x: 0.5, y: 0.5 } },
};

test('ask, the linked chat is selected and idle → sent as is; no comment is touched', async () => {
  const s = setup({ session: { id: LINKED, title: 'Coffee', busy: false } });
  const result = await s.flows.ask(COFFEE, { text: ASK, element: ELEMENT });
  assert.deepEqual(result, { outcome: 'sent', sessionId: LINKED });
  assert.deepEqual(askBody(s), { purpose: 'ask', text: ASK, element: ELEMENT });
  const [prompt] = s.host.callsOf('prompt')[0] as [PromptRequest];
  assert.equal(prompt.send, true);
  assert.match(prompt.text, /Request about the canvas "Coffee subscription"/);
  assert.ok(prompt.text.includes(ASK));
  assert.equal(comments(s)[0]?.status, 'open');
  assert.ok(!routes(s).some((route) => route.includes('mark-sent')), 'an ask has no comments to mark');
  assert.equal(toasts(s).length, 0);
});

test('ask without an element sends no element field', async () => {
  const s = setup({ session: { id: LINKED, title: 'Coffee', busy: false } });
  await s.flows.ask(COFFEE, { text: ASK });
  assert.deepEqual(askBody(s), { purpose: 'ask', text: ASK });
  await s.flows.ask(COFFEE, { text: ASK, element: null });
  assert.deepEqual(askBody(s), { purpose: 'ask', text: ASK });
});

test('ask, the chat is busy → appended to the composer with the ask toast; a draft is never replaced', async () => {
  const s = setup({ session: { id: LINKED, title: 'Coffee', busy: true } });
  const result = await s.flows.ask(COFFEE, { text: ASK });
  assert.deepEqual(result, { outcome: 'composed', sessionId: LINKED });
  assert.equal(s.host.callsOf('prompt').length, 0);
  assert.equal(composed(s).length, 1);
  assert.equal(composed(s)[0]?.mode, 'append');
  assert.ok(composed(s)[0]?.text.includes(ASK));
  assert.deepEqual(toasts(s), [MESSAGES.busyAsk]);
  assert.equal(MESSAGES.busyAsk, 'The agent is busy, so your message is waiting in the composer.');

  const race = setup({ session: { id: LINKED, title: 'Coffee', busy: false } });
  race.host.behavior.prompt = async () => {
    throw new HostRequestError('SESSION_BUSY', 'busy');
  };
  assert.equal((await race.flows.ask(COFFEE, { text: ASK })).outcome, 'composed');
  assert.deepEqual(composed(race).map((request) => request.mode), ['append']);
  assert.deepEqual(toasts(race), [MESSAGES.busyAsk]);
});

test('ask, another chat is selected → outbox with no comments, rail opened, chat opened', async () => {
  const s = setup({ session: { id: 'ses_other', title: 'Other', busy: false } });
  const result = await s.flows.ask(COFFEE, { text: ASK });
  assert.deepEqual(result, { outcome: 'outbox', sessionId: LINKED });
  assert.equal(s.service.outbox?.sessionId, LINKED);
  assert.deepEqual(s.service.outbox?.commentIds, []);
  assert.equal(s.service.outbox?.version, null);
  assert.ok(s.service.outbox?.text.includes(ASK));
  assert.deepEqual(s.host.callsOf('openSession'), [[LINKED]]);
  assert.equal(s.host.callsOf('prompt').length, 0);
});

test('ask outbox: the rail delivers it once; a busy chat gets the ask toast and an append', async () => {
  const service = createFakeService();
  const page = setup({ service, surface: 'page', session: { id: 'ses_other', title: 'Other', busy: false } });
  await page.flows.ask(COFFEE, { text: ASK });
  assert.ok(service.outbox);

  const rail = setup({ service, surface: 'panel', session: { id: LINKED, title: 'Coffee', busy: true } });
  assert.equal(await rail.flows.deliverOutbox({ id: LINKED, title: 'Coffee', busy: true }), 'composed');
  assert.equal(service.outbox, null);
  assert.deepEqual(toasts(rail), [MESSAGES.busyAsk]);
  assert.ok(composed(rail)[0]?.text.includes(ASK));
  assert.equal(composed(rail)[0]?.mode, 'append');
  assert.ok(!routes(rail).some((route) => route.includes('mark-sent')), 'no comments, nothing to mark');
});

test('ask, the linked chat is gone → outbox taken back, a new linked chat starts with it', async () => {
  const s = setup({ knownSessions: [], session: { id: 'ses_other', title: 'Other', busy: false } });
  const result = await s.flows.ask(COFFEE, { text: ASK });
  assert.equal(result.outcome, 'new-session');
  assert.equal(s.service.outbox, null);
  assert.ok(routes(s).includes('DELETE /outbox'));
  const [request] = s.host.callsOf('startSession')[0] as [StartSessionRequest];
  assert.ok(request.text?.includes(ASK));
  assert.equal(request.id, `design:${COFFEE}`);
  assert.equal(s.service.designs.get(COFFEE)?.design.sessionId, result.sessionId);
});

test('ask, no linked chat → a new linked chat; no project → the plain message, nothing sent', async () => {
  const s = setup();
  const coffee = s.service.designs.get(COFFEE);
  assert.ok(coffee);
  coffee.design.sessionId = null;
  const result = await s.flows.ask(COFFEE, { text: ASK });
  assert.equal(result.outcome, 'new-session');
  assert.equal(s.host.callsOf('openSession').length, 0);
  assert.equal(coffee.design.sessionId, result.sessionId);

  const none = setup({ directory: null });
  const design = none.service.designs.get(COFFEE);
  assert.ok(design);
  design.design.sessionId = null;
  design.design.projectDirectory = null;
  await assert.rejects(none.flows.ask(COFFEE, { text: ASK }), (error: unknown) => error instanceof FlowError && error.code === 'no-project' && error.message === MESSAGES.noProject);
  assert.equal(none.host.callsOf('startSession').length, 0);
});

// ---- "Ask the agent to fix it" (checks and offline) uses the same delivery as comments and the ask bar ----

const checksText = (s: Setup): string => {
  const text = s.service.designs.get(COFFEE)?.design.title;
  return `[Design Chamber] Fix what the check found in "${text}".`;
};

test('askAgent, the linked chat is gone → one new linked chat carrying the checks text (no NO_SESSION error)', async () => {
  const s = setup({ knownSessions: [], session: { id: 'ses_other', title: 'Other', busy: false } });
  const result = await s.flows.askAgent(COFFEE, 'checks');
  assert.equal(result.outcome, 'new-session');
  assert.equal(s.service.outbox, null);
  const starts = s.host.callsOf('startSession');
  assert.equal(starts.length, 1);
  const [request] = starts[0] as [StartSessionRequest];
  assert.equal(request.text, checksText(s));
  assert.equal(request.id, `design:${COFFEE}`);
  assert.equal(s.service.designs.get(COFFEE)?.design.sessionId, result.sessionId);
  assert.equal(composed(s).length, 0, 'nothing is appended on top of the new chat');
});

test('askAgent, no linked chat → exactly one message: the checks text, not "Resuming…" plus the checks text', async () => {
  const s = setup();
  const coffee = s.service.designs.get(COFFEE);
  assert.ok(coffee);
  coffee.design.sessionId = null;
  const result = await s.flows.askAgent(COFFEE, 'offline');
  assert.equal(result.outcome, 'new-session');
  const starts = s.host.callsOf('startSession');
  assert.equal(starts.length, 1);
  assert.match(((starts[0] as [StartSessionRequest])[0].text ?? ''), /work offline/);
  assert.equal(composed(s).length, 0);
  assert.equal(s.host.callsOf('prompt').length, 0);
  assert.equal(s.service.requests.filter((r) => r.path.endsWith('/prompt')).length, 1, 'the continue prompt is not asked for as well');
});

test('askAgent, the linked chat is selected and busy → appended to its composer; idle → sent; another chat → outbox', async () => {
  const busy = setup({ session: { id: LINKED, title: 'Coffee', busy: true } });
  assert.equal((await busy.flows.askAgent(COFFEE, 'checks')).outcome, 'composed');
  assert.deepEqual(composed(busy).map((request) => [request.mode, request.text]), [['append', checksText(busy)]]);
  assert.equal(busy.host.callsOf('prompt').length, 0);
  assert.deepEqual(toasts(busy), [MESSAGES.busyAsk]);

  const idle = setup({ session: { id: LINKED, title: 'Coffee', busy: false } });
  assert.deepEqual(await idle.flows.askAgent(COFFEE, 'checks'), { outcome: 'sent', sessionId: LINKED });
  assert.equal(idle.host.callsOf('prompt').length, 1);
  assert.equal(composed(idle).length, 0);

  const other = setup({ session: { id: 'ses_other', title: 'Other', busy: false } });
  assert.deepEqual(await other.flows.askAgent(COFFEE, 'checks'), { outcome: 'outbox', sessionId: LINKED });
  assert.equal(other.service.outbox?.text, checksText(other));
  assert.deepEqual(other.service.outbox?.commentIds, []);
  assert.deepEqual(other.host.callsOf('openSession'), [[LINKED]]);
});

test('askAgent: a service refusal (nothing to ask any more) reaches the caller before any chat is touched', async () => {
  const s = setup({ session: { id: 'ses_other', title: 'Other', busy: false } });
  s.service.designs.delete(COFFEE);
  await assert.rejects(s.flows.askAgent(COFFEE, 'checks'));
  assert.equal(s.host.callsOf('openSession').length + s.host.callsOf('startSession').length + s.host.callsOf('prompt').length, 0);
});

test('ask failures: nothing is marked, the error is the user-facing one, and the host is not tried after a service error', async () => {
  const noModel = setup({ session: { id: LINKED, title: 'Coffee', busy: false } });
  noModel.host.behavior.prompt = async () => ({ sent: 'no-model' });
  await assert.rejects(noModel.flows.ask(COFFEE, { text: ASK }), (error: unknown) => error instanceof FlowError && error.code === 'send-failed');
  assert.equal(comments(noModel)[0]?.status, 'open');

  const startFailed = setup({ session: { id: 'ses_other', title: 'Other', busy: false }, knownSessions: [] });
  startFailed.host.behavior.startSession = async () => ({ sessionId: null, sent: 'skipped', directory: 'C:\\Users\\you\\projects\\shop', worktree: { directory: 'C:\\Users\\you\\projects\\shop', name: 'shop', branch: 'main', status: 'missing' }, failure: 'session-create-failed' });
  await assert.rejects(startFailed.flows.ask(COFFEE, { text: ASK }), (error: unknown) => error instanceof FlowError && error.code === 'start-failed');

  const blank = setup({ session: { id: LINKED, title: 'Coffee', busy: false } });
  await assert.rejects(blank.flows.ask(COFFEE, { text: '   ' }), /what you want the agent to do/);
  assert.equal(blank.host.callsOf('prompt').length, 0);

  const hostError = setup({ session: { id: LINKED, title: 'Coffee', busy: false } });
  hostError.host.behavior.prompt = async () => {
    throw new HostRequestError('DISABLED', 'paused');
  };
  await assert.rejects(hostError.flows.ask(COFFEE, { text: ASK }), /paused/);
  assert.equal(composed(hostError).length, 0, 'only SESSION_BUSY falls back to the composer');
});

// ---- §10.5 reconciliation ----

const record = (id: string, updatedAt: number, slugs: string[], activity: GuestSessionRecord['activity'] = 'idle'): GuestSessionRecord => ({
  id,
  title: id,
  projectId: 'proj_shop',
  directory: 'C:\\Users\\you\\projects\\shop',
  parentId: null,
  createdAt: 0,
  updatedAt,
  archivedAt: null,
  worktree: null,
  activity,
  outcome: null,
  items: slugs.map((slug) => ({ id: `design:${slug}`, data: { slug, kind: 'canvas' } })),
});

test('planReconciliation picks the newest session carrying the chip, only for unlinked or gone links', () => {
  const snapshot = {
    kind: 'sessions' as const,
    projectId: 'proj_shop',
    state: 'ready' as const,
    coverage: [],
    sessions: [record('ses_old', 100, ['a', 'b', 'c']), record('ses_new', 300, ['a', 'b']), record('ses_mid', 200, ['a', 'd']), { ...record('ses_x', 999, []), items: [{ id: 'other:thing' }] }],
  };
  const designs = [
    { slug: 'a', sessionId: null, projectDirectory: null },
    { slug: 'b', sessionId: 'ses_deleted', projectDirectory: 'c:/users/you/projects/shop' },
    { slug: 'c', sessionId: 'ses_mid', projectDirectory: null },
    { slug: 'd', sessionId: 'ses_mid', projectDirectory: null },
    { slug: 'e', sessionId: null, projectDirectory: null },
  ];
  assert.deepEqual(planReconciliation(snapshot, designs), [
    { slug: 'a', sessionId: 'ses_new' },
    { slug: 'b', sessionId: 'ses_new' },
  ]);
  assert.deepEqual(planReconciliation({ ...snapshot, state: 'loading' }, designs), []);
});

test('planReconciliation: a chip left on a chat of another project never takes over a link (issue #69)', () => {
  const snapshot = { kind: 'sessions' as const, projectId: 'proj_shop', state: 'ready' as const, coverage: [], sessions: [record('ses_leftover', 900, ['tea'])] };
  // ses_live runs in another project, so this project's snapshot does not list it.
  for (const projectDirectory of ['C:\\Users\\you\\projects\\tea', null]) {
    assert.deepEqual(planReconciliation(snapshot, [{ slug: 'tea', sessionId: 'ses_live', projectDirectory }]), [], String(projectDirectory));
  }
});

test('watchSessions subscribes for the current project and PATCHes repaired links', async () => {
  const s = setup();
  const stop = s.flows.watchSessions(() => [{ slug: 'launch-announcement', sessionId: null, projectDirectory: null }]);
  await tick();
  s.host.emitSessions('proj_shop', [record('ses_a', 10, ['launch-announcement']), record('ses_b', 20, ['launch-announcement'])]);
  await until(() => s.service.designs.get('launch-announcement')?.design.sessionId === 'ses_b', 'link patched');
  stop();
  assert.ok(sameDirectory('C:\\A\\b\\', 'c:/a/B'));
  assert.ok(!sameDirectory('/home/a', '/home/A'));
});

// ---- §10.6 turn snapshots ----

test('turn snapshots: a linked chat that is not selected gets one when its turn ends (smoke m5)', async () => {
  const s = setup({ session: { id: 'ses_other', title: 'Other', busy: false } });
  const stop = s.flows.watchSessions(() => [{ slug: COFFEE, sessionId: LINKED, projectDirectory: null }]);
  await tick();
  const start = s.service.requests.length;
  s.host.emitSessions('proj_shop', [record(LINKED, 10, [COFFEE], 'running'), record('ses_unlinked', 10, [], 'running')]);
  await tick();
  assert.deepEqual(routes(s, start).filter((route) => route === 'POST /versions/turn'), [], 'nothing while it works');
  s.host.emitSessions('proj_shop', [record(LINKED, 20, [COFFEE], 'idle'), record('ses_unlinked', 20, [], 'idle')]);
  await until(() => routes(s, start).includes('POST /versions/turn'), 'turn snapshot');
  const body = JSON.parse(s.service.requests.filter((request) => request.path === '/versions/turn').at(-1)?.body ?? '{}');
  assert.deepEqual(body, { sessionId: LINKED });
  assert.equal(routes(s, start).filter((route) => route === 'POST /versions/turn').length, 1, 'only the linked chat');
  stop();
});

test('turn snapshots: started → completed → POST /versions/turn, deduped per session for 2 s', async () => {
  let clock = 1_000_000;
  const s = setup({}, () => clock);
  const stop = s.flows.watchTurns();
  const start = s.service.requests.length;
  // The host says "completed" for an idle chat it merely shows (mount, chat switch): no turn.
  s.host.emitLifecycle({ sessionId: LINKED, phase: 'completed' });
  await tick();
  assert.deepEqual(routes(s, start), []);
  s.host.emitLifecycle({ sessionId: LINKED, phase: 'started' });
  s.host.emitLifecycle({ sessionId: LINKED, phase: 'completed' });
  s.host.emitLifecycle({ sessionId: LINKED, phase: 'started' });
  s.host.emitLifecycle({ sessionId: LINKED, phase: 'completed' });
  clock += 2500;
  s.host.emitLifecycle({ sessionId: LINKED, phase: 'started' });
  s.host.emitLifecycle({ sessionId: LINKED, phase: 'completed' });
  s.host.emitLifecycle({ sessionId: 'ses_other', phase: 'started' });
  s.host.emitLifecycle({ sessionId: 'ses_other', phase: 'failure' });
  await tick();
  assert.deepEqual(routes(s, start), ['POST /versions/turn', 'POST /versions/turn']);
  stop();
});

// ---- §10.7 / §10.8 items ----

const message = (text: string): GuestMessageItem => ({
  kind: 'message',
  action: 'open-as-page',
  sessionId: 'ses_msg',
  sessionTitle: 'Landing ideas',
  directory: 'C:\\Users\\you\\projects\\shop',
  messageId: 'msg_1',
  role: 'assistant',
  text,
});

test('open as artifact: the HTML block becomes an artifact linked to the message session', async () => {
  const s = setup({ surface: 'panel' });
  const html = `<!doctype html><html><head><title>Hero idea</title></head><body>${'é😀'.repeat(40_000)}</body></html>`;
  const created = await s.flows.openAsPage(message(`Here you go:\n\n\`\`\`html\n${html}\n\`\`\`\nEnjoy.`));
  assert.ok(created);
  const design = s.service.designs.get(created.slug);
  assert.equal(design?.design.kind, 'page');
  assert.equal(design?.design.sessionId, 'ses_msg');
  assert.equal(design?.design.title, 'Hero idea');
  assert.equal(design?.files['index.html'], `${html}\n`);
});

test('open as artifact: no HTML block → toast, nothing created, nothing uploaded', async () => {
  const s = setup({ surface: 'panel' });
  const count = s.service.designs.size;
  const before = s.service.requests.length;
  assert.equal(await s.flows.openAsPage(message('Just prose, and `inline <b>code</b>`.')), null);
  assert.deepEqual(toasts(s), [MESSAGES.noHtml]);
  assert.equal(s.service.designs.size, count);
  assert.deepEqual(routes(s, before), [], 'answered in the guest, before any upload');
});

test('open as artifact: the service 422 no-html stays the authority', async () => {
  const s = setup({ surface: 'panel' });
  // The guest finds a block the (stricter) fake service does not accept: the service's answer wins.
  assert.equal(await s.flows.openAsPage(message('```\n<!doctype html><html><body>x</body></html>\n```')), null);
  assert.deepEqual(toasts(s), [MESSAGES.noHtml]);
});

test('open as artifact (background action): saves, leaves an open request, opens the rail, confirms with a host toast', async () => {
  const bg = setup({ surface: 'background' });
  await bg.flows.runAction(message('```html\n<html><title>Bike card</title></html>\n```'));
  assert.deepEqual(bg.host.callsOf('openSurface'), [['plugin:design-chamber']]);
  assert.deepEqual(toasts(bg), [MESSAGES.savedPage('Bike card')]);
  const body = JSON.parse(bg.service.requests.find((request) => request.path === '/pages/from-message')?.body ?? '{}');
  assert.equal(body.open, true);

  // The rail (same service) takes the request once, on mount, and opens the viewer.
  const rail = createFlows({ host: createFakeServices({ service: bg.service, surface: 'panel' }).guestHost, client: bg.client });
  const opened: string[] = [];
  let feed: ((batch: ChangeBatch) => void) | null = null;
  const stop = rail.watchOpenRequests((listener) => {
    feed = listener;
    return () => (feed = null);
  }, (target) => opened.push(target.slug));
  await until(() => opened.length === 1, 'rail opened the artifact');
  assert.equal(bg.service.designs.get(opened[0] ?? '')?.design.title, 'Bike card');
  // Already open: an `added` change makes it look again; a taken request never opens twice.
  (feed as ((batch: ChangeBatch) => void) | null)?.(batchOf('added'));
  await tick();
  assert.equal(opened.length, 1);
  await bg.flows.runAction({ ...message('```html\n<html><title>Second card</title></html>\n```'), messageId: 'msg_2' });
  (feed as ((batch: ChangeBatch) => void) | null)?.(batchOf('added'));
  await until(() => opened.length === 2, 'second artifact opened in the open rail');
  stop();
});

test('open as artifact (background action): no side panel → the toast says where to find it; no HTML → no panel', async () => {
  const s = setup({ surface: 'background' });
  s.host.behavior.openSurface = async () => {
    throw new HostRequestError('UNSUPPORTED', 'This OpenChamber surface has no side panel.');
  };
  await s.flows.runAction(message('```html\n<html><title>Card</title></html>\n```'));
  assert.deepEqual(toasts(s), [MESSAGES.savedPageClosed('Card')]);

  const t = setup({ surface: 'background' });
  await t.flows.runAction(message('No code here.'));
  assert.deepEqual(toasts(t), [MESSAGES.noHtml]);
  assert.deepEqual(t.host.callsOf('openSurface'), []);
  // Other actions are not ours to run.
  await t.flows.runAction({ ...message('```html\n<html></html>\n```'), action: 'something-else' });
  assert.deepEqual(t.host.callsOf('openSurface'), []);
});

// ---- native-extras §3: "Open as page in Design Chamber" on a Files row ----

const fileItem = (patch: Partial<GuestFileItem> = {}): GuestFileItem => ({
  kind: 'file',
  action: OPEN_FILE_AS_PAGE_ACTION,
  directory: 'C:\\Users\\you\\projects\\shop',
  path: 'docs/launch.html',
  isDirectory: false,
  ...patch,
});
const toastKinds = (s: Setup) => s.host.callsOf('toast').map(([request]) => (request as { kind: string }).kind);
const fromFileBodies = (s: Setup) => s.service.requests.filter((request) => request.path === '/pages/from-file').map((request) => JSON.parse(request.body ?? '{}'));

/** A background frame whose service answers `POST /pages/from-file` with `answer` (or throws it). */
const fileFrame = (
  answer: { status: number; body: unknown } | Error,
  options: { device?: 'phone' | 'desktop'; panelOnPhone?: boolean; noPanel?: boolean } = {},
) => {
  const fakes = createFakeServices({ surface: 'background' });
  const device = options.device === 'phone' ? { formFactor: 'phone' as const, pointer: 'coarse' as const, insets: { top: 0, right: 0, bottom: 0, left: 0 }, keyboard: 0 } : undefined;
  fakes.host.emitReady(device ? { device } : {});
  if (options.noPanel) {
    fakes.host.behavior.openSurface = async () => {
      throw new HostRequestError('UNSUPPORTED', 'This OpenChamber surface has no side panel.');
    };
  }
  const client = createServiceClient({
    serviceRequest: async () => {
      if (answer instanceof Error) throw answer;
      return { status: answer.status, body: JSON.stringify(answer.body) };
    },
  });
  const flows = createFlows({ host: fakes.guestHost, client, ...(options.panelOnPhone === undefined ? {} : { panelOnPhone: options.panelOnPhone }) });
  return { ...fakes, flows };
};
const shown = (host: FakeServices['host']) => host.callsOf('toast').map(([request]) => request);
const pageAnswer = (patch: Record<string, unknown> = {}) => ({ status: 200, body: { slug: 'pricing', title: 'Pricing', reused: false, left: { outside: 0, missing: 0, other: 0 }, ...patch } });

test('file action: sends path and directory, opens the rail, says the page was saved; a repeat says it is already there', async () => {
  const s = setup({ surface: 'background' });
  await s.flows.runAction(fileItem());
  await s.flows.runAction(fileItem());
  assert.deepEqual(fromFileBodies(s)[0], { path: 'docs/launch.html', directory: 'C:\\Users\\you\\projects\\shop' });
  assert.deepEqual(s.host.callsOf('openSurface'), [['plugin:design-chamber'], ['plugin:design-chamber']]);
  assert.deepEqual(toasts(s), ['Saved “launch” as a page in Design Chamber.', '“launch” is already in Design Chamber. Opening it.']);
  assert.deepEqual(toastKinds(s), ['success', 'info']);
  assert.equal(s.service.requests.filter((request) => request.path === '/pages/from-message').length, 0);
});

test('file action: `directory` is sent as null, never left out; .HTM counts', async () => {
  const s = setup({ surface: 'background' });
  await s.flows.runAction(fileItem({ directory: null, path: '/home/you/site/INDEX.HTM' }));
  assert.deepEqual(fromFileBodies(s), [{ path: '/home/you/site/INDEX.HTM', directory: null }]);
  assert.deepEqual(toastKinds(s), ['success']);
});

test('file action: a folder or a non-HTML row gets one sentence and nothing else happens', async () => {
  const s = setup({ surface: 'background' });
  await s.flows.runAction(fileItem({ isDirectory: true, path: 'docs.html' }));
  await s.flows.runAction(fileItem({ path: 'notes.md' }));
  await s.flows.runAction(fileItem({ path: 'page.html.bak' }));
  assert.deepEqual(toasts(s), [MESSAGES.fileFolder, MESSAGES.fileNotHtml, MESSAGES.fileNotHtml]);
  assert.deepEqual(toastKinds(s), ['info', 'info', 'info']);
  assert.deepEqual(fromFileBodies(s), []);
  assert.deepEqual(s.host.callsOf('openSurface'), []);
  // A file item under another action id is not ours.
  await s.flows.runAction(fileItem({ action: 'open-as-page' }));
  assert.equal(toasts(s).length, 3);
  assert.deepEqual(fromFileBodies(s), []);
});

test('file action: every kind of left-out file is counted in the toast', async () => {
  const s = setup({ surface: 'background' });
  s.service.fromFileLeft = { outside: 2, missing: 1, other: 3 };
  await s.flows.runAction(fileItem());
  assert.deepEqual(toasts(s), [
    'Saved “launch” as a page in Design Chamber. 2 files it uses are outside its folder, so they weren’t copied. 1 file it uses is missing. 3 files it uses can’t be copied into a page, so they were left out.',
  ]);

  const one = fileFrame(pageAnswer({ left: { outside: 1, missing: 2, other: 1 } }));
  await one.flows.runAction(fileItem());
  assert.deepEqual(shown(one.host), [
    {
      kind: 'success',
      message:
        'Saved “Pricing” as a page in Design Chamber. 1 file it uses is outside its folder, so it wasn’t copied. 2 files it uses are missing. 1 file it uses can’t be copied into a page, so it was left out.',
    },
  ]);
});

test('file action: the rail cannot open → the toast says where to find the page, by device', async () => {
  const cases = [
    { options: { noPanel: true }, answer: pageAnswer(), expected: 'Saved “Pricing” as a page. Open Design Chamber to see it.' },
    { options: { noPanel: true }, answer: pageAnswer({ reused: true }), expected: '“Pricing” is already in Design Chamber. Open Design Chamber to see it.' },
    { options: { noPanel: true, device: 'phone' as const }, answer: pageAnswer(), expected: 'Saved “Pricing” as a page. Open Design Chamber to see it.' },
    {
      options: { noPanel: true, device: 'phone' as const, panelOnPhone: false },
      answer: pageAnswer({ left: { outside: 0, missing: 1, other: 0 } }),
      expected: 'Saved “Pricing” as a page. Open Design Chamber from the More menu in your chats list. 1 file it uses is missing.',
    },
  ];
  for (const { options, answer, expected } of cases) {
    const s = fileFrame(answer, options);
    await s.flows.runAction(fileItem());
    assert.deepEqual(shown(s.host).map((toast) => (toast as { message: string }).message), [expected]);
  }
});

test('file action: the title is cleaned and cut, so the counts still fit under the toast limit', async () => {
  const s = fileFrame(pageAnswer({ title: `Evil\u202e\nname ${'x'.repeat(400)}`, left: { outside: 12, missing: 12, other: 12 } }));
  await s.flows.runAction(fileItem());
  const text = (shown(s.host)[0] as { message: string }).message;
  assert.ok(text.startsWith('Saved “Evil name xxx'));
  assert.ok(!text.includes('\u202e') && !text.includes('\n'));
  assert.ok(text.includes('…”'));
  assert.ok(text.endsWith('left out.'));
  assert.ok(text.length <= 500, String(text.length));
});

test('file action: the service sentence reaches the user as it is; busy is info, the rest are errors', async () => {
  const cases = [
    { status: 422, error: 'invalid', message: 'That file is a link. Open the file it points to instead.', kind: 'error' },
    { status: 413, error: 'too-large', message: 'That file is over 20 MB, so it can\'t be opened as a page.', kind: 'error' },
    { status: 404, error: 'not-found', message: "That file isn't there any more.", kind: 'error' },
    { status: 409, error: 'conflict', message: 'That file is being opened already.', kind: 'info' },
  ];
  for (const { status, error, message: sentence, kind } of cases) {
    const s = fileFrame({ status, body: { error, message: sentence } });
    await s.flows.runAction(fileItem());
    assert.deepEqual(shown(s.host), [{ kind, message: sentence }]);
    assert.deepEqual(s.host.callsOf('openSurface'), []);
  }
});

test('file action: no answer from the service → "isn’t responding"; a service that is off keeps its own advice; nothing is thrown', async () => {
  for (const code of ['SERVICE_FAILED', 'HOST_TIMEOUT', 'REQUEST_FAILED'] as const) {
    const s = fileFrame(new HostRequestError(code, 'raw host text'));
    await s.flows.runAction(fileItem());
    assert.deepEqual(shown(s.host), [{ kind: 'error', message: MESSAGES.fileServiceDown }]);
  }
  const phone = fileFrame(new HostRequestError('SERVICE_FAILED', 'raw'), { device: 'phone' });
  await phone.flows.runAction(fileItem());
  assert.deepEqual(shown(phone.host), [{ kind: 'error', message: 'Design Chamber isn’t responding on your computer. Try again in a moment.' }]);

  const off = fileFrame(new HostRequestError('NO_SERVICE', 'raw'));
  await off.flows.runAction(fileItem());
  assert.match((shown(off.host)[0] as { message: string }).message, /Allow the local service in Settings/);
});

test('items: our chip opens its design; foreign chips and bad slugs are ignored; replays are deduped', async () => {
  const s = setup({ surface: 'panel' });
  const chip = { providerId: 'design-chamber', id: `design:${COFFEE}`, title: 'Coffee', url: '', data: { slug: COFFEE, kind: 'canvas' } };
  assert.deepEqual(await s.flows.handleItem(chip), { kind: 'open-design', slug: COFFEE });
  for (const kind of ['whiteboard', 'hologram']) assert.deepEqual(await s.flows.handleItem({ ...chip, data: { slug: COFFEE, kind } }), { kind: 'open-design', slug: COFFEE }, `kind ${kind}`);
  assert.equal(await s.flows.handleItem({ ...chip, providerId: 'linear' }), null);
  assert.equal(await s.flows.handleItem({ ...chip, data: { slug: '../etc' } }), null);
  assert.equal(await s.flows.handleItem(null), null);

  // A build chip opens the build's view (Phase 2.5 §9.6); a ticket that is not one is ignored.
  const build = { providerId: 'design-chamber', id: 'system-build:sb_abcdef123456', title: 'New design system', url: '', data: { build: 'sb_abcdef123456' } };
  assert.deepEqual(await s.flows.handleItem(build), { kind: 'open-build', ticket: 'sb_abcdef123456' });
  assert.equal(await s.flows.handleItem({ ...build, data: { build: '../x' } }), null);
  assert.equal(await s.flows.handleItem({ ...build, data: { build: 7 } }), null);

  const opened: string[] = [];
  const stop = s.flows.watchItems((target) => opened.push(target.kind === 'open-design' ? target.slug : target.kind === 'open-build' ? target.ticket : target.system));
  s.host.setItem(chip);
  s.host.emitReady({ item: chip });
  s.host.setItem(chip);
  await tick();
  assert.deepEqual(opened, [COFFEE]);
  s.host.setItem(message('```html\n<html><title>From chat</title></html>\n```'));
  s.host.setItem(message('```html\n<html><title>From chat</title></html>\n```'));
  await until(() => opened.length === 2, 'artifact opened');
  await tick();
  assert.equal(opened.length, 2, 'the same message never creates two artifacts');
  stop();
});

test('host wrapper: observables replay, whenReady resolves on the first snapshot', async () => {
  const fakes = createFakeServices({ session: { id: 's1', title: 'One', busy: false } });
  const host = createGuestHost(fakes.host);
  const seen: (string | null)[] = [];
  host.session.subscribe((session) => seen.push(session?.id ?? null));
  const ready = host.whenReady();
  fakes.host.emitReady({ surface: 'panel' });
  assert.equal((await ready).surface, 'panel');
  fakes.host.setSession({ id: 's1', title: 'One', busy: false });
  fakes.host.setSession({ id: 's2', title: 'Two', busy: true });
  assert.deepEqual(seen, ['s1', 's2']);
  host.dispose();
});

// ---- Phase 1.5 §3.2: open requests from Work Status and chat blocks ----

test('takesOpenRequest: on reset, `added` and `open`; never on other kinds', () => {
  assert.equal(takesOpenRequest({ ...batchOf(), reset: true }), true);
  assert.equal(takesOpenRequest(batchOf('added')), true);
  assert.equal(takesOpenRequest(batchOf('files', 'open')), true);
  for (const kind of ['files', 'design', 'comments', 'thumb', 'versions', 'checks', 'activity', 'root', 'loose', 'removed'] as const) {
    assert.equal(takesOpenRequest(batchOf(kind)), false, kind);
  }
});

test('the open rail takes a request on an `open` event, with its intent; other events do not take it', async () => {
  const status = setup({ surface: 'panel' });
  const opened: ItemTarget[] = [];
  let feed: ((batch: ChangeBatch) => void) | null = null;
  const stop = status.flows.watchOpenRequests((listener) => {
    feed = listener;
    return () => (feed = null);
  }, (target) => opened.push(target));
  await tick();
  assert.deepEqual(opened, [], 'nothing waiting on mount');

  // A Work Status row (another frame, same service) asks for a design with the comment intent.
  assert.equal(await openInRail({ client: status.client, host: status.host }, COFFEE, 'comment'), 'opened');
  const deletesBefore = routes(status).filter((route) => route === 'DELETE /open-request').length;
  (feed as ((batch: ChangeBatch) => void) | null)?.(batchOf('files', 'thumb'));
  await tick();
  assert.equal(routes(status).filter((route) => route === 'DELETE /open-request').length, deletesBefore, 'a files event does not take the request');
  (feed as ((batch: ChangeBatch) => void) | null)?.(batchOf('open'));
  await until(() => opened.length === 1, 'rail opened on the open event');
  assert.deepEqual(opened, [{ kind: 'open-design', slug: COFFEE, intent: 'comment' }]);
  stop();
});

test('Phase 3 B15-1: a `present` request reaches the rail as `present`', async () => {
  const status = setup({ surface: 'panel' });
  const opened: ItemTarget[] = [];
  let feed: ((batch: ChangeBatch) => void) | null = null;
  const stop = status.flows.watchOpenRequests((listener) => {
    feed = listener;
    return () => (feed = null);
  }, (target) => opened.push(target));
  await tick();
  assert.equal(await openInRail({ client: status.client, host: status.host }, COFFEE, 'present'), 'opened');
  assert.deepEqual(JSON.parse(status.service.requests.find((request) => request.body?.includes('present'))?.body ?? '{}'), { slug: COFFEE, intent: 'present' });
  (feed as ((batch: ChangeBatch) => void) | null)?.(batchOf('open'));
  await until(() => opened.length === 1, 'rail opened on the open event');
  assert.deepEqual(opened, [{ kind: 'open-design', slug: COFFEE, intent: 'present' }]);
  stop();
});

test('openIntentOf: the known intents pass; anything else from the service opens as view', () => {
  for (const intent of ['view', 'comment', 'present'] as const) assert.equal(openIntentOf(intent), intent);
  for (const intent of [undefined, null, '', 'Present', 'edit', 1, {}]) assert.equal(openIntentOf(intent), 'view', JSON.stringify(intent));
});

test('openInRail: request then openSurface on the rail panel → opened', async () => {
  const s = setup({ surface: 'panel' });
  assert.equal(await openInRail({ client: s.client, host: s.host }, COFFEE, 'view'), 'opened');
  assert.deepEqual(routes(s), ['POST /open-request']);
  assert.deepEqual(JSON.parse(s.service.requests[0]?.body ?? '{}'), { slug: COFFEE, intent: 'view' });
  assert.deepEqual(s.host.callsOf('openSurface'), [['plugin:design-chamber']]);
});

test('openInRail: a design that is gone → gone, and the rail is not opened', async () => {
  const s = setup({ surface: 'panel' });
  assert.equal(await openInRail({ client: s.client, host: s.host }, 'no-such-design', 'view'), 'gone');
  assert.deepEqual(s.host.callsOf('openSurface'), []);
});

test('openInRail: NO_DIRECTORY and UNSUPPORTED → not-here, and the request is cleared so it cannot pop up later', async () => {
  for (const code of ['NO_DIRECTORY', 'UNSUPPORTED'] as const) {
    const s = setup({ surface: 'panel' });
    s.host.behavior.openSurface = async () => {
      throw new HostRequestError(code, 'No side panel here.');
    };
    assert.equal(await openInRail({ client: s.client, host: s.host }, COFFEE, 'comment'), 'not-here', code);
    assert.deepEqual(routes(s), ['POST /open-request', 'DELETE /open-request'], code);
    assert.deepEqual(await s.client.call('DELETE /open-request'), { request: null }, `${code}: nothing left to take`);
  }
});

test('openInRail: a failing clean-up DELETE still answers not-here; another host error is thrown after the clean-up', async () => {
  const s = setup({ surface: 'panel' });
  s.host.behavior.openSurface = async () => {
    throw new HostRequestError('UNSUPPORTED', 'No side panel here.');
  };
  const handle = s.service.handle;
  s.host.serviceRequest = async (request) =>
    request.method === 'DELETE' && request.path === '/open-request' ? { status: 500, body: JSON.stringify({ error: 'internal', message: 'down' }) } : handle(request);
  assert.equal(await openInRail({ client: createServiceClient(s.host), host: s.host }, COFFEE, 'view'), 'not-here');

  const t = setup({ surface: 'panel' });
  t.host.behavior.openSurface = async () => {
    throw new HostRequestError('DISABLED', 'The extension is paused.');
  };
  await assert.rejects(openInRail({ client: t.client, host: t.host }, COFFEE, 'view'), (error: unknown) => error instanceof HostRequestError && error.code === 'DISABLED');
  assert.deepEqual(routes(t), ['POST /open-request', 'DELETE /open-request']);
});

test('openSystemInRail: the request names the system and target; the rail takes it as an open-system target', async () => {
  const s = setup({ surface: 'panel' });
  const designs: ItemTarget[] = [];
  const systems: ItemTarget[] = [];
  let feed: ((batch: ChangeBatch) => void) | null = null;
  const stop = s.flows.watchOpenRequests(
    (listener) => {
      feed = listener;
      return () => (feed = null);
    },
    (target) => designs.push(target),
    (target) => systems.push(target),
  );
  await tick();
  assert.equal(await openSystemInRail({ client: s.client, host: s.host }, 'acme', 'preview'), 'opened');
  assert.deepEqual(JSON.parse(s.service.requests.find((request) => request.method === 'POST')?.body ?? '{}'), { system: 'acme', target: 'preview' });
  assert.deepEqual(s.host.callsOf('openSurface'), [['plugin:design-chamber']]);
  (feed as ((batch: ChangeBatch) => void) | null)?.(batchOf('open'));
  await until(() => systems.length === 1, 'rail opened the system on the open event');
  assert.deepEqual(systems, [{ kind: 'open-system', system: 'acme', target: 'preview' }]);
  assert.deepEqual(designs, []);
  stop();

  assert.equal(await openSystemInRail({ client: s.client, host: s.host }, 'gone-system', 'board'), 'gone');
  assert.deepEqual(s.host.callsOf('openSurface'), [['plugin:design-chamber']], 'a gone system does not open the rail');
});

test('a system request without an openSystem handler is taken and dropped, never opened as a design', async () => {
  const s = setup({ surface: 'panel' });
  const designs: ItemTarget[] = [];
  await s.client.call('POST /open-request', { body: { system: 'acme', target: 'board' } });
  const stop = s.flows.watchOpenRequests(() => () => {}, (target) => designs.push(target));
  await until(() => routes(s).includes('DELETE /open-request'), 'taken on mount');
  await tick();
  assert.deepEqual(designs, []);
  assert.deepEqual(await s.client.call('DELETE /open-request'), { request: null });
  stop();
});

test('items: a system chip opens the system page; a bad id is ignored', async () => {
  const s = setup({ surface: 'panel' });
  const chip = { providerId: 'design-chamber', id: 'system:acme', title: 'Acme (design system)', url: '', data: { system: 'acme' } };
  assert.deepEqual(await s.flows.handleItem(chip), { kind: 'open-system', system: 'acme', target: 'page' });
  assert.equal(await s.flows.handleItem({ ...chip, data: { system: '../acme' } }), null);
  assert.equal(await s.flows.handleItem({ ...chip, data: { system: 7 } }), null);
});

// ---- Phase 2 §7.3: the hand-edit ledger clears after each delivery outcome ----

/** One hand edit through the fake's edit route, so the design's ledger holds a real entry. */
const seedHandEdit = async (s: Setup): Promise<void> => {
  const source = await s.client.call('GET /designs/:slug/source', { params: { slug: COFFEE }, query: { screen: 'home' } });
  await s.client.call('POST /designs/:slug/edits', {
    params: { slug: COFFEE },
    body: {
      op: 'text',
      screen: 'home',
      base: source.sha256,
      target: { tag: 'h1', id: null, text: 'Fresh roasts, every other Monday', sameIndex: 0, sameCount: 1 },
      before: 'Fresh roasts, every other Monday',
      after: 'Fresh roasts, every Monday',
    },
  });
};

const ledgerOf = (s: Setup) => s.service.designs.get(COFFEE)?.edits.ledger ?? [];
const clearRoute = `POST /designs/${COFFEE}/hand-edits/clear`;
const clearBodies = (s: Setup, from = 0): unknown[] =>
  s.service.requests.slice(from).filter((request) => `${request.method} ${request.path}` === clearRoute).map((request) => JSON.parse(request.body ?? '{}'));

test('send comments: a delivered revision clears the ledger up to the seq the prompt carried', async () => {
  const s = setup({ session: { id: LINKED, title: 'Coffee', busy: false } });
  await seedHandEdit(s);
  const seq = ledgerOf(s).at(-1)?.seq;
  assert.ok(seq !== undefined, 'the edit left a ledger entry');
  const before = s.service.requests.length;
  const result = await s.flows.sendComments(COFFEE);
  assert.equal(result.outcome, 'sent');
  assert.deepEqual(clearBodies(s, before), [{ upTo: seq }], 'one clear, with the prompt\'s upTo');
  assert.deepEqual(ledgerOf(s), [], 'the entries are gone');
  const [prompt] = s.host.callsOf('prompt')[0] as [PromptRequest];
  assert.match(prompt.text, /Hand edits since my last message/, 'the message carried the block');
  assert.match(prompt.text, /Fresh roasts, every Monday/);
});

test('the ledger clears after every outcome: composed, outbox and new-session too', async () => {
  const cases: { name: string; options: Parameters<typeof createFakeServices>[0]; outcome: 'composed' | 'outbox' | 'new-session'; unlink?: boolean }[] = [
    { name: 'composed', options: { session: { id: LINKED, title: 'Coffee', busy: true } }, outcome: 'composed' },
    { name: 'outbox', options: { session: { id: 'ses_other', title: 'Other', busy: false } }, outcome: 'outbox' },
    { name: 'new-session', options: {}, outcome: 'new-session', unlink: true },
  ];
  for (const c of cases) {
    const s = setup(c.options);
    if (c.unlink) {
      const coffee = s.service.designs.get(COFFEE);
      assert.ok(coffee);
      coffee.design.sessionId = null;
    }
    await seedHandEdit(s);
    const seq = ledgerOf(s).at(-1)?.seq;
    const result = await s.flows.sendComments(COFFEE);
    assert.equal(result.outcome, c.outcome, c.name);
    assert.deepEqual(clearBodies(s), [{ upTo: seq }], c.name);
    assert.deepEqual(ledgerOf(s), [], c.name);
  }
});

test('a message that carried hand changes to the drawings clears both lists up to what it carried', async () => {
  const s = setup({ session: { id: LINKED, title: 'Coffee', busy: false } });
  const original = s.service.handle;
  s.service.handle = async (request) => {
    const answer = await original(request);
    if (!request.path.endsWith('/prompt')) return answer;
    return { ...answer, body: JSON.stringify({ ...JSON.parse(String(answer.body)), handEdits: { upTo: 0, count: 1, drawingsUpTo: 4 } }) };
  };
  assert.equal((await s.flows.sendComments(COFFEE)).outcome, 'sent');
  assert.deepEqual(clearBodies(s), [{ upTo: 0, drawingsUpTo: 4 }]);
});

test('ask and askAgent clear through the same deliver path; continue in chat never clears', async () => {
  const ask = setup({ session: { id: LINKED, title: 'Coffee', busy: false } });
  await seedHandEdit(ask);
  await ask.flows.ask(COFFEE, { text: ASK });
  assert.equal(clearBodies(ask).length, 1, 'ask');
  assert.deepEqual(ledgerOf(ask), []);

  const fix = setup({ session: { id: LINKED, title: 'Coffee', busy: false } });
  await seedHandEdit(fix);
  await fix.flows.askAgent(COFFEE, 'checks');
  assert.equal(clearBodies(fix).length, 1, 'askAgent');

  const cont = setup({ session: { id: LINKED, title: 'Coffee', busy: false } });
  await seedHandEdit(cont);
  await cont.flows.continueInChat(COFFEE);
  assert.deepEqual(clearBodies(cont), [], 'a continue message carries no hand-edit block');
  assert.equal(ledgerOf(cont).length, 1);
});

test('a failed delivery clears nothing; a failing clear never fails the send', async (t) => {
  const failed = setup({ session: { id: LINKED, title: 'Coffee', busy: false } });
  await seedHandEdit(failed);
  failed.host.behavior.prompt = async () => ({ sent: 'no-model' });
  await assert.rejects(failed.flows.sendComments(COFFEE), FlowError);
  assert.deepEqual(clearBodies(failed), [], 'nothing reached the chat');
  assert.equal(ledgerOf(failed).length, 1, 'the lines stay for the next message');

  const clearDown = setup({ session: { id: LINKED, title: 'Coffee', busy: false } });
  await seedHandEdit(clearDown);
  const warn = t.mock.method(console, 'warn', () => undefined);
  const original = clearDown.service.handle;
  clearDown.service.handle = async (request) =>
    request.path.endsWith('/hand-edits/clear') ? { status: 500, body: JSON.stringify({ error: 'internal', message: 'down' }) } : original(request);
  const result = await clearDown.flows.sendComments(COFFEE);
  assert.equal(result.outcome, 'sent', 'the chat got the revision; the clear is best-effort');
  assert.equal(ledgerOf(clearDown).length, 1, 'the same lines may repeat, which is harmless');
  assert.equal(warn.mock.callCount(), 1, 'the failure is logged');
});

test('no hand edits: no clear call; nothing to send: the ledger stays', async () => {
  const plain = setup({ session: { id: LINKED, title: 'Coffee', busy: false } });
  await plain.flows.sendComments(COFFEE);
  assert.deepEqual(clearBodies(plain), [], 'handEdits null: nothing to clear');

  const nothing = setup({ session: { id: LINKED, title: 'Coffee', busy: false } });
  await seedHandEdit(nothing);
  const coffee = nothing.service.designs.get(COFFEE);
  assert.ok(coffee);
  coffee.design.comments = [];
  const result = await nothing.flows.sendComments(COFFEE);
  assert.equal(result.outcome, 'nothing');
  assert.deepEqual(clearBodies(nothing), []);
  assert.equal(ledgerOf(nothing).length, 1);
});

test('the outbox outcome clears once on the page; the rail\'s delivery does not clear again', async () => {
  const service = createFakeService();
  const page = setup({ service, surface: 'page', session: { id: 'ses_other', title: 'Other', busy: false } });
  await seedHandEdit(page);
  await page.flows.sendComments(COFFEE);
  assert.deepEqual(ledgerOf(page), [], 'the message reached the queue: cleared');

  const rail = setup({ service, surface: 'panel', session: { id: LINKED, title: 'Coffee', busy: false } });
  const before = service.requests.length;
  assert.equal(await rail.flows.deliverOutbox({ id: LINKED, title: 'Coffee', busy: false }), 'delivered');
  assert.ok(
    !service.requests.slice(before).some((request) => request.path.includes('hand-edits/clear')),
    'the rail has no upTo to clear with; the page already did',
  );
});

// ---- Phase 3 WP-E: references told after delivery (AD-15) ----

const toldRoute = `POST /designs/${COFFEE}/references/told`;
const toldBodies = (s: Setup, from = 0): unknown[] =>
  s.service.requests.slice(from).filter((request) => `${request.method} ${request.path}` === toldRoute).map((request) => JSON.parse(request.body ?? '{}'));

/** One reference added through the fake's routes, the way the drawer adds one. */
const seedReference = async (s: Setup): Promise<void> => {
  const data = Buffer.from([0x89, 0x50, 0x4e, 0x47]).toString('base64');
  const created = await s.service.handle({ method: 'POST', path: '/uploads', body: JSON.stringify({ total: data.length, encoding: 'base64' }) });
  const { uploadId } = JSON.parse(created.body ?? '{}') as { uploadId: string };
  await s.service.handle({ method: 'PUT', path: `/uploads/${uploadId}/0`, body: JSON.stringify({ data }) });
  const added = await s.service.handle({ method: 'POST', path: `/designs/${COFFEE}/references`, body: JSON.stringify({ uploadId, name: 'logo.png', note: 'the mark' }) });
  assert.equal(added.status, 200, added.body);
};

test('references: a delivered message marks them told up to the seq it carried; continue never does', async () => {
  const s = setup({ session: { id: LINKED, title: 'Coffee', busy: false } });
  await seedReference(s);
  const before = s.service.requests.length;
  const result = await s.flows.sendComments(COFFEE);
  assert.equal(result.outcome, 'sent');
  const [prompt] = s.host.callsOf('prompt')[0] as [PromptRequest];
  assert.match(prompt.text, /- Added references\/logo\.png, note: "the mark"/, 'the message carried the block');
  assert.deepEqual(toldBodies(s, before), [{ upTo: 1 }]);

  const again = await s.service.handle({ method: 'POST', path: `/designs/${COFFEE}/prompt`, body: JSON.stringify({ purpose: 'ask', text: 'x' }) });
  assert.equal((JSON.parse(again.body ?? '{}') as { references: unknown }).references, null, 'nothing left to tell');

  const cont = setup({ session: { id: LINKED, title: 'Coffee', busy: false } });
  await seedReference(cont);
  await cont.flows.continueInChat(COFFEE);
  assert.deepEqual(toldBodies(cont), [], 'a continue message carries no references block');
});

test('references: a failed delivery marks nothing; a failing told never fails the send', async (t) => {
  const failed = setup({ session: { id: LINKED, title: 'Coffee', busy: false } });
  await seedReference(failed);
  failed.host.behavior.prompt = async () => ({ sent: 'no-model' });
  await assert.rejects(failed.flows.sendComments(COFFEE), FlowError);
  assert.deepEqual(toldBodies(failed), []);

  const down = setup({ session: { id: LINKED, title: 'Coffee', busy: false } });
  await seedReference(down);
  const warn = t.mock.method(console, 'warn', () => undefined);
  const original = down.service.handle;
  down.service.handle = async (request) => (request.path.endsWith('/references/told') ? { status: 500, body: JSON.stringify({ error: 'internal', message: 'down' }) } : original(request));
  const result = await down.flows.sendComments(COFFEE);
  assert.equal(result.outcome, 'sent');
  assert.equal(warn.mock.callCount(), 1, 'the failure is logged');
});

// KI-43: a design system's board comments wait in the outbox until the rail delivers them, then the SYSTEM's comments are
// marked sent (not a design's), exactly the ids the entry carries.
test('outbox delivery of a design system message marks that system’s comments sent, once, through the system route', async () => {
  const service = createFakeService();
  const seen: string[] = [];
  const original = service.handle.bind(service);
  service.handle = async (request) => {
    seen.push(`${request.method} ${request.path}`);
    if (request.path === '/systems/harbor/comments/mark-sent') return { status: 200, body: JSON.stringify({ comments: [] }) };
    return original(request);
  };
  const page = setup({ service, surface: 'page', session: { id: 'ses_other', title: 'Other', busy: false } });
  await page.client.call('PUT /outbox', { body: { sessionId: LINKED, slug: 'harbor', system: 'harbor', text: 'Board comments', commentIds: ['c_aaaa1111', 'c_bbbb2222'], version: null } });
  assert.equal(service.outbox?.system, 'harbor');

  const rail = setup({ service, surface: 'panel', session: { id: LINKED, title: 'Coffee', busy: false } });
  assert.equal(await rail.flows.deliverOutbox({ id: LINKED, title: 'Coffee', busy: false }), 'delivered');
  const marks = seen.filter((line) => line.includes('mark-sent'));
  assert.deepEqual(marks, ['POST /systems/harbor/comments/mark-sent'], 'the system route, not the design one');
  assert.equal(await rail.flows.deliverOutbox({ id: LINKED, title: 'Coffee', busy: false }), 'none', 'delivered once');
  assert.equal(seen.filter((line) => line.includes('mark-sent')).length, 1);
});

test('a system message with no comments (an ask) marks nothing', async () => {
  const service = createFakeService();
  const seen: string[] = [];
  const original = service.handle.bind(service);
  service.handle = async (request) => {
    seen.push(`${request.method} ${request.path}`);
    return original(request);
  };
  const page = setup({ service, surface: 'page', session: { id: 'ses_other', title: 'Other', busy: false } });
  await page.client.call('PUT /outbox', { body: { sessionId: LINKED, slug: 'harbor', system: 'harbor', text: 'Needs work', commentIds: [], version: null } });
  const rail = setup({ service, surface: 'panel', session: { id: LINKED, title: 'Coffee', busy: false } });
  assert.equal(await rail.flows.deliverOutbox({ id: LINKED, title: 'Coffee', busy: false }), 'delivered');
  assert.deepEqual(seen.filter((line) => line.includes('mark-sent')), []);
});
