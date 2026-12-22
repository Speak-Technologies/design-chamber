// Issue #69: the claim a check leaves, and the rules by which the service links a design to the chat
// that made it (src/service/chat-claims.ts). Real store and real files; turns and birth times are
// given, so every rule is told apart from the clock.

import assert from 'node:assert/strict';
import { lstat, mkdir, readdir, readFile, rm, symlink, utimes, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { test, type TestContext } from 'node:test';

import { chipMarkerOf } from '../../../src/shared/agent/chip.ts';
import { ensureArtifactStore } from '../../../src/service/artifacts/store.ts';
import { createChatClaims, folderBornAt, leaveChatClaim } from '../../../src/service/chat-claims.ts';
import { CHAT_CLAIM_BYTES_MAX, CHAT_CLAIM_TTL_MS, CHAT_CLAIMS_MAX, isChatSessionId, parseChatClaim } from '../../../src/shared/chat-claim.ts';
import { createCore, type Core } from './harness.ts';

const A = 'ses_aaaaaaaaaaaaaaaa';
const B = 'ses_bbbbbbbbbbbbbbbb';
const CHILD = 'ses_cccccccccccccccc';
const GRANDCHILD = 'ses_dddddddddddddddd';
/** The clock of these tests: claims are left and judged at NOW, the chat's run starts at START. */
const NOW = Date.parse('2026-12-01T12:00:00.000Z');
const START = NOW - 600_000;

type Handoff = { handoffSessionId: string | null };
const setup = async (t: TestContext, options: { handoffs?: Handoff[]; now?: () => number } = {}) => {
  const core = await createCore(t);
  t.after(() => core.stop());
  const born = new Map<string, number>();
  const items = ensureArtifactStore(core.ctx);
  const claims = createChatClaims({
    settings: core.ctx.settings,
    store: core.store,
    items,
    index: { all: () => (options.handoffs ?? []) as never }, // Safe: only `handoffSessionId` is read.
    hub: core.ctx.hub,
    log: core.ctx.log,
    now: options.now ?? (() => NOW),
    bornAt: async (record) => born.get(record.slug) ?? START + 1000,
  });
  t.after(() => claims.dispose());
  const root = core.ctx.settings.root();
  const dir = path.join(root, '.chamber', 'chat-claims');
  return {
    core, claims, born, root, dir, items,
    /** An item folder as an agent writes it; answers artifact.json's text. */
    item: async (slug: string, type: string, text = JSON.stringify({ schema: 'design-chamber/artifact@1', type, title: 'Ideas' })): Promise<string> => {
      await mkdir(path.join(root, slug), { recursive: true });
      await writeFile(path.join(root, slug, 'artifact.json'), text);
      return text;
    },
    itemChat: async (slug: string): Promise<string | null> => (await items.detail(slug)).summary.sessionId,
    make: async (title: string, sessionId?: string): Promise<string> =>
      (await core.store.create({ kind: 'page', title, brief: '', preset: null, projectDirectory: null, ...(sessionId === undefined ? {} : { sessionId }) })).slug,
    claim: (slug: string, sessionId: string, at = NOW) => leaveChatClaim(root, { slug, sessionId }, at),
    turn: async (type: 'turn-started' | 'turn-finished' | 'turn-failed', id: string, at: number, extra: { parentId?: string; linked?: unknown[] } = {}): Promise<void> => {
      claims.take({ type, at, session: { id, parentId: extra.parentId ?? null }, linked: extra.linked ?? [] });
      await claims.idle();
    },
    chatOf: async (slug: string) => (await core.store.get(slug)).design.sessionId,
    left: async () => (await readdir(dir).catch(() => [])).length,
  };
};
type Setup = Awaited<ReturnType<typeof setup>>;
const errors = (core: Core): unknown[] => core.logs.filter((line) => line.event.startsWith('chat-claims') && line.event !== 'chat-claims.linked');

test('a design made and checked in a chat is linked to it at the end of the turn, and the claim is gone', async (t) => {
  const s = await setup(t);
  await s.turn('turn-started', A, START);
  const slug = await s.make('Tea');
  assert.equal(await s.claim(slug, A), true);
  await s.turn('turn-finished', A, NOW);
  assert.equal(await s.chatOf(slug), A);
  assert.equal(await s.left(), 0);
  assert.deepEqual(errors(s.core), []);
  assert.ok(!JSON.stringify(s.core.logs).includes(A), 'no whole session id in a log');
});

test('the check report landing links it while the turn still runs; a report with no claim links nothing', async (t) => {
  const s = await setup(t);
  await s.turn('turn-started', A, START);
  const slug = await s.make('Tea');
  const other = await s.make('Coffee');
  await s.claim(slug, A);
  s.core.ctx.hub.emit({ slug, kind: 'checks' });
  await s.claims.idle();
  assert.equal(await s.chatOf(slug), A);
  s.core.ctx.hub.emit({ slug: other, kind: 'checks' });
  await s.turn('turn-finished', A, NOW);
  assert.equal(await s.chatOf(other), null, 'made in the same chat, never checked: not claimed');
});

test('a link that is there is never replaced, by a claim or by a second chat', async (t) => {
  const s = await setup(t);
  await s.turn('turn-started', A, START);
  await s.turn('turn-started', B, START);
  const linked = await s.make('Linked', 'ses_first');
  const open = await s.make('Open');
  await s.claim(linked, A);
  await s.claim(open, B, NOW - 5);
  await s.claim(open, A, NOW);
  await s.turn('turn-finished', A, NOW);
  assert.equal(await s.chatOf(linked), 'ses_first');
  assert.equal(await s.chatOf(open), B, 'the chat that checked first keeps it');
  assert.equal(await s.left(), 0);
});

test('checking a design from before the run claims nothing, now or in a later turn', async (t) => {
  const s = await setup(t);
  const slug = await s.make('Old');
  s.born.set(slug, START - 1);
  await s.turn('turn-started', A, START);
  await s.claim(slug, A);
  await s.turn('turn-finished', A, NOW);
  assert.equal(await s.chatOf(slug), null);
  assert.equal(await s.left(), 0, 'the claim is settled, not waiting for a better moment');
});

test('a design from the last turn, checked in the next one, is not claimed; a turn the user stopped does not stretch the run', async (t) => {
  const s = await setup(t);
  await s.turn('turn-started', A, START);
  const slug = await s.make('Tea');
  // No turn-finished: the user stopped it. The next message starts a new run.
  await s.turn('turn-started', A, START + 60_000);
  await s.claim(slug, A);
  await s.turn('turn-finished', A, NOW);
  assert.equal(await s.chatOf(slug), null);
});

test('a claim left just before a new turn starts is judged by the run it was left in', async (t) => {
  const s = await setup(t);
  await s.turn('turn-started', A, START);
  const slug = await s.make('Tea');
  await s.claim(slug, A);
  await s.turn('turn-started', A, START + 60_000);
  assert.equal(await s.chatOf(slug), A);
});

test('a subagent\'s check links the chat that started it, at any depth, never the subagent', async (t) => {
  const s = await setup(t);
  await s.turn('turn-started', A, START);
  await s.turn('turn-started', CHILD, START + 5000, { parentId: A });
  await s.turn('turn-started', GRANDCHILD, START + 6000, { parentId: CHILD });
  const one = await s.make('One');
  const two = await s.make('Two');
  s.born.set(one, START + 2000); // The parent made the folder before the subagent began.
  await s.claim(one, CHILD);
  await s.claim(two, GRANDCHILD);
  await s.turn('turn-finished', GRANDCHILD, NOW, { parentId: CHILD });
  assert.equal(await s.chatOf(one), A);
  assert.equal(await s.chatOf(two), A);
});

test('a subagent whose parent is not known links nothing yet; the claim waits for the parent', async (t) => {
  const s = await setup(t);
  await s.turn('turn-started', CHILD, START, { parentId: A });
  const slug = await s.make('Tea');
  await s.claim(slug, CHILD);
  await s.turn('turn-finished', CHILD, NOW, { parentId: A });
  assert.equal(await s.chatOf(slug), null);
  assert.equal(await s.left(), 1);
});

test('background subagents: the parent starting again on their result is the same run', async (t) => {
  const s = await setup(t);
  await s.turn('turn-started', A, START);
  const slug = await s.make('Tea');
  // OpenChamber holds the parent's turn-finished back while the subagent works.
  await s.turn('turn-started', CHILD, START + 2000, { parentId: A });
  await s.turn('turn-finished', CHILD, START + 50_000, { parentId: A });
  await s.turn('turn-started', A, START + 51_000);
  await s.claim(slug, A);
  await s.turn('turn-finished', A, NOW);
  assert.equal(await s.chatOf(slug), A);
});

test('handoff and design system build chats never claim: by the chip, on any event, and by the handoff record', async (t) => {
  const byRecord = 'ses_eeeeeeeeeeeeeeee';
  const s = await setup(t, { handoffs: [{ handoffSessionId: null }, { handoffSessionId: byRecord }] });
  await s.turn('turn-started', A, START, { linked: [{ id: 'guest:design-chamber:handoff:tea', kind: 'guest', url: 'https://design-chamber.invalid/design/tea' }] });
  await s.turn('turn-started', B, START, { linked: [null, { id: 'guest:design-chamber:system-build:sb_1', kind: 'guest', url: 'x' }] });
  await s.turn('turn-started', byRecord, START);
  await s.turn('turn-started', CHILD, START + 1, { parentId: A });
  const slugs: string[] = [];
  for (const [index, id] of [A, B, byRecord, CHILD].entries()) {
    const slug = await s.make(`Made ${index}`);
    slugs.push(slug);
    await s.claim(slug, id);
  }
  // The later events carry no chip: a chat once seen as a coding chat stays one.
  await s.turn('turn-finished', A, NOW);
  for (const slug of slugs) assert.equal(await s.chatOf(slug), null, slug);
  assert.equal(await s.left(), 0);
});

test('a chat with no turn seen yet, and a claim for a design that is gone', async (t) => {
  const s = await setup(t);
  const slug = await s.make('Tea');
  await s.claim(slug, A);
  await s.claim('ghost', B);
  await s.turn('turn-finished', A, NOW); // The service started in the middle of A's turn.
  await s.turn('turn-started', B, START);
  await s.turn('turn-finished', B, NOW);
  assert.equal(await s.chatOf(slug), null, 'when the run began is not known');
  assert.equal(await s.left(), 1, 'only the claim that can never be settled is dropped');
  assert.deepEqual(errors(s.core), []);
});

test('claims that expired, lie ahead, are damaged, too big or of another shape are dropped; foreign files stay', async (t) => {
  const s = await setup(t);
  await s.turn('turn-started', A, START);
  const slug = await s.make('Tea');
  await mkdir(s.dir, { recursive: true });
  const good = { v: 1, slug, sessionId: A, at: NOW };
  const bad: string[] = [
    JSON.stringify({ ...good, at: NOW - CHAT_CLAIM_TTL_MS - 1 }), JSON.stringify({ ...good, at: NOW + 3_600_000 }), '{', 'null', '[]',
    JSON.stringify({ ...good, v: 2 }), JSON.stringify({ ...good, slug: '../tea' }), JSON.stringify({ ...good, sessionId: '../../x' }),
    `${JSON.stringify(good)}${' '.repeat(CHAT_CLAIM_BYTES_MAX)}`,
  ];
  for (const [index, text] of bad.entries()) await writeFile(path.join(s.dir, `${String(index).padStart(32, '0')}.json`), text);
  await writeFile(path.join(s.dir, 'notes.json'), JSON.stringify(good));
  await s.turn('turn-finished', A, NOW);
  assert.equal(await s.chatOf(slug), null);
  assert.deepEqual(await readdir(s.dir), ['notes.json']);
});

test('leaveChatClaim: a bad id or slug writes nothing; twice is one file; the cap drops the oldest', async (t) => {
  const s = await setup(t);
  for (const id of ['', 'ses_', 'ses_short', 'ses_../../../../x', `ses_${'a'.repeat(65)}`, `${A}\n`, 'abc']) assert.equal(await s.claim('tea', id), false, JSON.stringify(id));
  assert.equal(await leaveChatClaim(s.root, { slug: 'tea', sessionId: undefined }, NOW), false);
  for (const slug of ['..', '../tea', 'a/b', 'Tea', '']) assert.equal(await s.claim(slug, A), false, slug);
  await assert.rejects(lstat(s.dir), 'nothing was made');

  await s.claim('tea', A);
  await s.claim('tea', A, NOW + 1);
  const [name, ...rest] = await readdir(s.dir);
  assert.deepEqual(rest, []);
  assert.match(name ?? '', /^[0-9a-f]{32}\.json$/);
  assert.deepEqual(JSON.parse(await readFile(path.join(s.dir, name ?? ''), 'utf8')), { v: 1, slug: 'tea', sessionId: A, at: NOW + 1 });

  await utimes(path.join(s.dir, name ?? ''), 1000, 1000);
  await writeFile(path.join(s.dir, 'mine.txt'), 'kept');
  for (let i = 0; i < CHAT_CLAIMS_MAX; i += 1) await s.claim(`d${i}`, A);
  const names = await readdir(s.dir);
  assert.equal(names.filter((entry) => entry.endsWith('.json')).length, CHAT_CLAIMS_MAX);
  assert.ok(!names.includes(name ?? ''), 'the oldest made room');
  assert.ok(names.includes('mine.txt'));
});

test('a link anywhere on the way writes, reads and removes nothing outside the designs folder', async (t) => {
  for (const link of ['.chamber', '.chamber/chat-claims'] as const) {
    const s: Setup = await setup(t);
    const outside = path.join(path.dirname(s.root), `outside-${link.length}`);
    const claimsOutside = link === '.chamber' ? path.join(outside, 'chat-claims') : outside;
    await mkdir(claimsOutside, { recursive: true });
    await s.turn('turn-started', A, START);
    const slug = await s.make('Tea');
    const planted = path.join(claimsOutside, `${'0'.repeat(32)}.json`);
    await writeFile(planted, JSON.stringify({ v: 1, slug, sessionId: A, at: NOW }));
    if (link !== '.chamber') await mkdir(path.join(s.root, '.chamber'), { recursive: true });
    await symlink(outside, path.join(s.root, link), 'junction');
    await s.claim(slug, A).catch(() => false);
    await s.turn('turn-finished', A, NOW);
    assert.equal(await s.chatOf(slug), null, link);
    assert.deepEqual(await readdir(claimsOutside), [path.basename(planted)], link);
  }
});

test('a link that appears while the claims are being looked at is not followed', async (t) => {
  const s = await setup(t);
  await s.turn('turn-started', A, START);
  const slug = await s.make('Tea');
  await s.claims.idle();
  const outside = path.join(path.dirname(s.root), 'outside');
  const planted = path.join(outside, 'chat-claims', `${'0'.repeat(32)}.json`);
  await mkdir(path.dirname(planted), { recursive: true });
  await writeFile(planted, JSON.stringify({ v: 1, slug, sessionId: A, at: NOW }));
  const link = path.join(s.root, '.chamber');
  // The link lands a little later in the look each time round, so some rounds hit every step of it.
  for (let round = 0; round < 400; round += 1) {
    await rm(link, { force: true });
    s.core.ctx.hub.emit({ slug, kind: 'checks' });
    for (let step = 0; step < round % 40; step += 1) await new Promise((resolve) => setImmediate(resolve));
    await symlink(outside, link, 'junction');
    await s.claims.idle();
    assert.equal(await s.chatOf(slug), null, `round ${round}`);
    assert.ok((await lstat(planted)).isFile(), `round ${round}`);
  }
});

test('a claim file that is itself a link is not read and not followed', { skip: process.platform === 'win32' }, async (t) => {
  const s = await setup(t);
  await s.turn('turn-started', A, START);
  const slug = await s.make('Tea');
  await mkdir(s.dir, { recursive: true });
  const target = path.join(path.dirname(s.root), 'secret.json');
  await writeFile(target, JSON.stringify({ v: 1, slug, sessionId: A, at: NOW }));
  await symlink(target, path.join(s.dir, `${'0'.repeat(32)}.json`));
  await s.turn('turn-finished', A, NOW);
  assert.equal(await s.chatOf(slug), null);
  assert.ok((await lstat(target)).isFile());
});

// A link ends the time in which a design is only guessed from its files, so it must not come first.
for (const [label, early] of [['no design.json', null], ['a half-written design.json', '{ "version": 1, "kind": "canv']] as const) {
  test(`${label}: the claim waits until the agent's file is adopted, and the link keeps what it says`, async (t) => {
    const s = await setup(t);
    await s.turn('turn-started', A, START);
    const folder = path.join(s.root, 'shop');
    await mkdir(path.join(folder, 'screens'), { recursive: true });
    await writeFile(path.join(folder, 'index.html'), '<!doctype html><title>Shop</title>');
    if (early !== null) await writeFile(path.join(folder, 'design.json'), early);
    await s.core.store.reconcile('shop');
    await s.claim('shop', A);
    s.core.ctx.hub.emit({ slug: 'shop', kind: 'checks' });
    await s.claims.idle();
    assert.equal(await s.chatOf('shop'), null, label);
    assert.equal(await s.left(), 1, `${label}: the claim waits`);

    const now = new Date().toISOString();
    await writeFile(path.join(folder, 'screens', 'home.html'), '<!doctype html><title>Home</title>');
    await writeFile(path.join(folder, 'design.json'), JSON.stringify({
      version: 1, kind: 'canvas', title: 'Shop', created: now, updated: now, brief: 'A small tea shop', sessionId: null, projectDirectory: '/home/you/projects/shop', preset: null,
      viewports: [{ id: 'laptop', label: 'Laptop', width: 1280, height: 800 }], screens: [{ id: 'home', title: 'Home', file: 'screens/home.html' }],
      designSystem: { confirmed: false }, comments: [],
    }));
    await s.core.store.reconcile('shop');
    await s.turn('turn-finished', A, NOW);
    const stored = (await s.core.store.get('shop')).design;
    const onDisk = JSON.parse(await readFile(path.join(folder, 'design.json'), 'utf8')) as typeof stored;
    for (const design of [stored, onDisk]) {
      assert.deepEqual(
        [design.sessionId, design.kind, design.screens?.map((screen) => screen.id), design.brief, design.projectDirectory],
        [A, 'canvas', ['home'], 'A small tea shop', '/home/you/projects/shop'],
        label,
      );
    }
    assert.equal(await s.left(), 0, label);
  });
}

for (const type of ['whiteboard', 'data'] as const) {
  test(`${type}: made and checked in a chat is linked to it, in the item's own state, its other files untouched`, async (t) => {
    const s = await setup(t);
    await s.turn('turn-started', A, START);
    const text = await s.item('ideas', type);
    await s.claim('ideas', A);
    s.core.ctx.hub.emit({ slug: 'ideas', kind: 'checks' });
    await s.claims.idle();
    assert.equal(await s.itemChat('ideas'), A);
    assert.equal(await s.left(), 0);
    assert.deepEqual((await readdir(path.join(s.root, 'ideas'))).sort(), ['.chamber', 'artifact.json'], 'no design.json');
    assert.deepEqual(await readdir(path.join(s.root, 'ideas', '.chamber')), ['artifact-state.json'], 'no design state');
    assert.equal(await readFile(path.join(s.root, 'ideas', 'artifact.json'), 'utf8'), text);
    assert.deepEqual(errors(s.core), []);
  });

  test(`${type}: the designs' rules hold: no old item, no replaced link, the parent for a subagent, never a coding chat`, async (t) => {
    const s = await setup(t);
    await s.turn('turn-started', A, START);
    await s.turn('turn-started', CHILD, START + 1, { parentId: A });
    await s.turn('turn-started', B, START, { linked: [{ id: 'guest:design-chamber:handoff:tea', kind: 'guest', url: 'https://design-chamber.invalid/design/tea' }] });
    for (const slug of ['old', 'linked', 'by-child', 'by-coder', 'twice']) await s.item(slug, type);
    s.born.set('old', START - 1);
    await s.items.patch('linked', { sessionId: 'ses_first' });
    await s.claim('old', A);
    await s.claim('linked', A);
    await s.claim('by-child', CHILD);
    await s.claim('by-coder', B);
    await s.claim('twice', CHILD, NOW - 5);
    await s.turn('turn-started', GRANDCHILD, START + 2); // a second chat of the user's
    await s.claim('twice', GRANDCHILD, NOW);
    await s.turn('turn-finished', A, NOW);
    const chats = await Promise.all(['old', 'linked', 'by-child', 'by-coder', 'twice'].map(s.itemChat));
    assert.deepEqual(chats, [null, 'ses_first', A, null, A]);
    assert.equal(await s.left(), 0);
    assert.deepEqual(errors(s.core), []);
  });

  test(`${type}: a half-written artifact.json: the claim waits, nothing is written, and the link comes with the readable file`, async (t) => {
    const s = await setup(t);
    await s.turn('turn-started', A, START);
    await s.item('ideas', type, '{ "schema": "design-chamber/art');
    await s.claim('ideas', A);
    s.core.ctx.hub.emit({ slug: 'ideas', kind: 'checks' });
    await s.claims.idle();
    assert.equal(await s.left(), 1);
    assert.deepEqual(await readdir(path.join(s.root, 'ideas')), ['artifact.json']);
    await s.item('ideas', type);
    await s.turn('turn-finished', A, NOW);
    assert.equal(await s.itemChat('ideas'), A);
    assert.equal(await s.left(), 0);
  });

  test(`${type}: a state file this build can't read is left as it is, and the claim is dropped`, async (t) => {
    const s = await setup(t);
    await s.turn('turn-started', A, START);
    await s.item('ideas', type);
    const state = path.join(s.root, 'ideas', '.chamber', 'artifact-state.json');
    const newer = JSON.stringify({ version: 99, type, sessionId: 'ses_newer' });
    await mkdir(path.dirname(state), { recursive: true });
    await writeFile(state, newer);
    await s.claim('ideas', A);
    await s.turn('turn-finished', A, NOW);
    assert.equal(await readFile(state, 'utf8'), newer);
    assert.equal(await s.left(), 0);
    assert.deepEqual(errors(s.core), []);
  });
}

test('items.linkIfUnlinked: one of two at once links, another item\'s marker never, a missing or unknown item throws, comments and foreign keys stay', async (t) => {
  const s = await setup(t);
  await s.item('ideas', 'whiteboard');
  await s.items.reconcile('ideas');
  const state = path.join(s.root, 'ideas', '.chamber', 'artifact-state.json');
  const before = { ...(JSON.parse(await readFile(state, 'utf8')) as Record<string, unknown>), later: { kept: true } };
  await writeFile(state, JSON.stringify(before));
  const { created } = await s.items.summary('ideas') as { created: string }; // Safe: a known item has a created time.
  const [marker, other] = [chipMarkerOf(created), chipMarkerOf(new Date(Date.parse(created) - 1).toISOString())];
  assert.ok(marker !== null && other !== null && marker !== other);
  assert.equal(await s.items.linkIfUnlinked('ideas', A, other), 'other-design');
  assert.equal(await s.itemChat('ideas'), null);
  assert.deepEqual(await Promise.all([s.items.linkIfUnlinked('ideas', A, marker), s.items.linkIfUnlinked('ideas', B, marker)]), ['linked', 'has-chat']);
  const { provisional: _claimed, ...rest } = before as Record<string, unknown>;
  assert.deepEqual(JSON.parse(await readFile(state, 'utf8')), { ...rest, sessionId: A });
  await s.item('later', 'from-the-future');
  await assert.rejects(s.items.linkIfUnlinked('later', A, marker), { code: 'conflict' });
  await assert.rejects(s.items.linkIfUnlinked('gone', A, marker), { code: 'not-found' });
  const page = await s.make('Tea');
  await assert.rejects(s.items.linkIfUnlinked(page, A, marker), { code: 'not-found' }, 'a design is never written here');
});

test('a claim on an item of a newer type writes nothing there and is dropped at once', async (t) => {
  const s = await setup(t);
  await s.turn('turn-started', A, START);
  const text = await s.item('later', 'from-the-future');
  // A known file whose saved state says a type this build doesn't know: unknown as well.
  await s.item('switched', 'whiteboard');
  const state = path.join(s.root, 'switched', '.chamber', 'artifact-state.json');
  const saved = JSON.stringify({ version: 1, type: 'from-the-future', created: new Date(NOW).toISOString(), brief: '', sessionId: null, projectDirectory: null, comments: [] });
  await mkdir(path.dirname(state), { recursive: true });
  await writeFile(state, saved);
  for (const slug of ['later', 'switched']) {
    assert.equal(await s.claim(slug, A), true);
    s.core.ctx.hub.emit({ slug, kind: 'checks' });
    await s.claims.idle();
    assert.equal(await s.left(), 0, `${slug}: settled, not tried again on every event`);
  }
  assert.deepEqual(await readdir(path.join(s.root, 'later')), ['artifact.json']);
  assert.equal(await readFile(path.join(s.root, 'later', 'artifact.json'), 'utf8'), text);
  assert.equal(await readFile(state, 'utf8'), saved);
  assert.deepEqual(errors(s.core), []);
});

test('a design Design Chamber copied from a file is not claimed', async (t) => {
  const s = await setup(t);
  await s.turn('turn-started', A, START);
  const { slug, state } = await s.core.store.create({ kind: 'page', title: 'Copied', importedFrom: { path: '/home/you/projects/shop/launch.html', sha256: 'a'.repeat(64), at: '2026-12-01T11:59:00.000Z' } });
  assert.ok(state.importedFrom !== undefined);
  await s.claim(slug, A);
  await s.turn('turn-finished', A, NOW);
  assert.equal(await s.chatOf(slug), null);
  assert.equal(await s.left(), 0);
});

test('a turn that ended is over, even one a subagent worked in: a design made after it is not the next turn\'s', async (t) => {
  const s = await setup(t);
  await s.turn('turn-started', A, START);
  await s.turn('turn-started', CHILD, START + 1000, { parentId: A });
  await s.turn('turn-finished', CHILD, START + 2000, { parentId: A });
  await s.turn('turn-finished', A, START + 3000);
  const slug = await s.make('Tea');
  s.born.set(slug, START + 4000);
  await s.turn('turn-started', A, START + 5000);
  await s.claim(slug, A);
  await s.turn('turn-finished', A, NOW);
  assert.equal(await s.chatOf(slug), null);
});

test('folderBornAt: the folder\'s own birth time, whatever design.json says', async (t) => {
  const s = await setup(t);
  const slug = await s.make('Tea');
  const record = await s.core.store.get(slug);
  await new Promise((resolve) => setTimeout(resolve, 20));
  await writeFile(path.join(record.path, 'more.html'), 'x'); // moves the change time on
  const info = await lstat(record.path);
  if (info.birthtimeMs === 0 || info.birthtimeMs === info.ctimeMs) return t.skip('this disk keeps no birth time');
  assert.equal(await folderBornAt({ path: record.path, state: { created: '2020-01-01T00:00:00.000Z' } }), info.birthtimeMs);
});

test('parseChatClaim and isChatSessionId', () => {
  assert.equal(isChatSessionId('ses_1a78BcDeFgHiJkLmNoPqRs'), true);
  assert.equal(isChatSessionId(5), false);
  assert.deepEqual(parseChatClaim({ v: 1, slug: 'tea', sessionId: A, at: NOW, extra: 'x' }, NOW), { v: 1, slug: 'tea', sessionId: A, at: NOW });
  assert.equal(parseChatClaim({ v: 1, slug: 'tea', sessionId: A, at: '5' }, NOW), null);
});
