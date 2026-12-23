// The guest fake answers ops `goto` and `replace-text` (library and canvas AD-H7, WP-C6) with the service's own pure
// halves, so Link to..., Show links and Find and replace can be built against it in the harness: the service's
// labels and sentences, text nodes only, the count check, notes, locks and Undo.

import assert from 'node:assert/strict';
import { test } from 'node:test';

import { elementTargetOf } from '../../src/guest/bridge/edit-probe.ts';
import { createFakeService, fakeHash } from '../../src/guest/fake-services.ts';
import { FAKE_LOCKED_MESSAGE, FAKE_REPLACE_STALE } from '../../src/guest/fakes/find.ts';
import { createServiceClient, ServiceError } from '../../src/guest/service-client.ts';
import { LOCKED_PART_MESSAGE } from '../../src/service/edits/ops-goto.ts';
import { REPLACE_LOCKED_MESSAGE, REPLACE_NOT_EXACT_MESSAGE, REPLACE_NOTE_EMPTY_MESSAGE, REPLACE_PLACE_GONE_MESSAGE, REPLACE_STALE_MESSAGE, REPLACE_TOO_MANY_MESSAGE } from '../../src/service/edits/ops-replace.ts';
import { BAD_CHARACTERS_MESSAGE } from '../../src/service/edits/ops-text.ts';
import type { EditRequest } from '../../src/shared/api.ts';
import { screenFileOf } from '../../src/shared/design-json.ts';
import { GOTO_TARGET_GONE_MESSAGE } from '../../src/shared/goto-edit.ts';
import type { ElementTarget } from '../../src/shared/types.ts';
import { fakeDocument, h, type FakeElement } from './fake-dom.ts';

const slug = 'coffee-subscription';
const HTML = '<!doctype html><html><head><title>Sign in</title></head><body><button>Sign in</button><p title="Sign in">Sign in to save</p><script>var s = "Sign in";</script></body></html>';

const dom = () => {
  const button = h('button', {}, 'Sign in');
  const p = h('p', { title: 'Sign in' }, 'Sign in to save');
  fakeDocument(h('body', {}, button, p, h('script', {}, 'var s = "Sign in";')));
  return { button, p };
};
const targetOf = (element: FakeElement): ElementTarget => {
  const target = elementTargetOf(element);
  assert.ok(target);
  return target;
};

const rig = () => {
  const service = createFakeService();
  const entry = service.designs.get(slug);
  assert.ok(entry);
  const [first, second] = entry.design.screens;
  assert.ok(first && second);
  const rel = screenFileOf(first.id);
  entry.files[rel] = HTML;
  const client = createServiceClient({ serviceRequest: (request) => service.handle(request) });
  const edit = (body: Record<string, unknown>) => client.call('POST /designs/:slug/edits', { params: { slug }, body: body as EditRequest });
  const undo = (id: string) => client.call('POST /designs/:slug/edits/:id/undo', { params: { slug, id }, body: {} });
  const replaceBody = (extra: Record<string, unknown> = {}) => ({ op: 'replace-text', files: [{ file: rel, base: fakeHash(entry.files[rel] ?? '') }], find: 'sign in', replace: 'Log in', matchCase: false, wholeWord: false, expectCount: 2, notes: [], ...extra });
  return { entry, first, second, rel, text: () => entry.files[rel] ?? '', edit, undo, replaceBody };
};

const rejectsWith = (message: string) => (error: unknown): boolean => error instanceof ServiceError && error.message === message;

test('fake Replace all refuses the shapes the service refuses: extra keys, repeated or too many files', async () => {
  const { rel, edit, replaceBody, text } = rig();
  const isBad = (error: unknown): boolean => error instanceof ServiceError && error.status === 400;
  await assert.rejects(edit({ ...replaceBody(), extra: true }), isBad);
  const [one] = replaceBody().files;
  await assert.rejects(edit(replaceBody({ files: [one, one] })), isBad);
  await assert.rejects(edit(replaceBody({ files: Array.from({ length: 123 }, (_, at) => ({ file: `screens/s${at}.html`, base: one?.base })) })), isBad);
  assert.equal(text(), HTML);
  assert.ok(rel);
});

test("the fake's sentences are the service's", () => {
  assert.equal(FAKE_LOCKED_MESSAGE, LOCKED_PART_MESSAGE);
  assert.equal(FAKE_REPLACE_STALE, REPLACE_STALE_MESSAGE);
  assert.equal(REPLACE_LOCKED_MESSAGE, LOCKED_PART_MESSAGE);
  assert.match(REPLACE_NOT_EXACT_MESSAGE, /Ask the agent to make this change\.$/);
});

test('fake Replace one place: only that place, a gone or locked one refused, a bad position unreadable', async () => {
  const { entry, first, rel, text, edit, undo, replaceBody } = rig();
  const answer = await edit(replaceBody({ expectCount: 1, at: { file: rel, index: 1 } }));
  assert.equal(text(), HTML.replace('>Sign in to save', '>Log in to save'));
  await undo(answer.edit.id);
  await assert.rejects(edit(replaceBody({ expectCount: 1, at: { file: rel, index: 2 } })), rejectsWith(REPLACE_PLACE_GONE_MESSAGE));
  for (const index of [-1, 1.5, 10_000, Number.NaN]) await assert.rejects(edit(replaceBody({ expectCount: 1, at: { file: rel, index } })), (error: unknown) => error instanceof ServiceError && error.status === 400);
  await assert.rejects(edit(replaceBody({ at: { file: rel, index: 0 } })), (error: unknown) => error instanceof ServiceError && error.status === 400);
  entry.files['layout.json'] = JSON.stringify({ schema: 'design-chamber/layout@1', locks: { elements: [{ screen: first.id, anchor: { selector: 'body > button:nth-of-type(1)', text: '', html: '<button>', rect: { x: 0, y: 0, w: 1, h: 1 }, point: { x: 0.5, y: 0.5 } } }] } });
  await assert.rejects(edit(replaceBody({ expectCount: 1, at: { file: rel, index: 0 } })), rejectsWith(REPLACE_LOCKED_MESSAGE));
  assert.equal(text(), HTML);
});

test('fake Replace all: text nodes only, one ledger line, Undo puts it back', async () => {
  const { text, edit, undo, replaceBody } = rig();
  const answer = await edit(replaceBody());
  assert.equal(answer.edit.label, 'Replaced "sign in" with "Log in" in 2 places');
  assert.equal(text(), HTML.replace('<button>Sign in', '<button>Log in').replace('>Sign in to save', '>Log in to save'));
  await undo(answer.edit.id);
  assert.equal(text(), HTML);
});

test('fake Replace all: a count that moved is stale; too many, hostile text and an emptied note are refused', async () => {
  const { entry, text, edit, replaceBody } = rig();
  await assert.rejects(edit(replaceBody({ expectCount: 3 })), rejectsWith(REPLACE_STALE_MESSAGE));
  await assert.rejects(edit(replaceBody({ replace: 'a\u202eb' })), rejectsWith(BAD_CHARACTERS_MESSAGE));
  const rel = screenFileOf(entry.design.screens[0]?.id ?? '');
  entry.files[rel] = `<!doctype html><html><body><p>${'a '.repeat(10_001)}</p></body></html>`;
  await assert.rejects(edit(replaceBody({ find: 'a', expectCount: 10_001 })), rejectsWith(REPLACE_TOO_MANY_MESSAGE));
  entry.files['layout.json'] = JSON.stringify({ schema: 'design-chamber/layout@1', notes: [{ id: 'u1', kind: 'sticky', wall: 'main', x: 0, y: 0, w: 100, h: 100, text: 'Sign in' }] });
  await assert.rejects(edit({ ...replaceBody({ files: [], notes: ['u1'], expectCount: 1 }), replace: '' }), rejectsWith(REPLACE_NOTE_EMPTY_MESSAGE));
  assert.ok(text().startsWith('<!doctype html><html><body><p>a a'));
});

test('fake Link to...: sets data-dc-goto, refuses a screen not on the canvas and a locked part, Undo removes it', async () => {
  const { entry, first, second, rel, text, edit, undo } = rig();
  const { button, p } = dom();
  const answer = await edit({ op: 'goto', screen: first.id, base: fakeHash(text()), target: targetOf(button), to: second.id });
  assert.equal(answer.edit.label, `Linked to ${second.title} in ${first.title}`);
  assert.equal(text(), HTML.replace('<button>', `<button data-dc-goto="${second.id}">`));
  await assert.rejects(edit({ op: 'goto', screen: first.id, base: fakeHash(text()), target: targetOf(p), to: 'ghost' }), rejectsWith(GOTO_TARGET_GONE_MESSAGE));
  entry.files['layout.json'] = JSON.stringify({ schema: 'design-chamber/layout@1', locks: { elements: [{ screen: first.id, anchor: { selector: 'body > p:nth-of-type(1)', text: '', html: '<p>', rect: { x: 0, y: 0, w: 1, h: 1 }, point: { x: 0.5, y: 0.5 } } }] } });
  await assert.rejects(edit({ op: 'goto', screen: first.id, base: fakeHash(text()), target: targetOf(p), to: second.id }), rejectsWith(FAKE_LOCKED_MESSAGE));
  await undo(answer.edit.id);
  assert.equal(entry.files[rel], HTML);
});
