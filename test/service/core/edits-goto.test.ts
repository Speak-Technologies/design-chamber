// Op `goto` (Link to... and Remove link) through the real pipeline (documentation/specs/phase-4-library-and-canvas-
// technical.md AD-H7; WP-C6), and `destinationsOf` for Show links. Risk tests: only `data-dc-goto` on the chosen
// element's start tag changes (one write, one version, one ledger line, Undo byte for byte); the screen named must be
// on this canvas; a page, a locked part (or a part inside one), a part the source does not hold, a link the agent
// wrote, the same destination again: refused, nothing written; the base compare-and-swap; a linked screen file.
// Mutations proved: skip the screen-listed check, skip the lock check.

import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFile, rm, symlink, writeFile } from 'node:fs/promises';
import { describe, test, type TestContext } from 'node:test';

import { elementTargetOf } from '../../../src/guest/bridge/edit-probe.ts';
import { SCRIPT_MADE_MESSAGE } from '../../../src/shared/element-target.ts';
import { destinationsOf, GOTO_AGENT_LINK_MESSAGE, GOTO_CANVAS_ONLY_MESSAGE, GOTO_NONE_MESSAGE, GOTO_SAME_MESSAGE, GOTO_TARGET_GONE_MESSAGE } from '../../../src/shared/goto-edit.ts';
import { scanHtml } from '../../../src/shared/source-edit.ts';
import type { ElementTarget, HandEdit, VersionEntry } from '../../../src/shared/types.ts';
import { LOCKED_PART_MESSAGE } from '../../../src/service/edits/ops-goto.ts';
import { createEditService, STALE_MESSAGES, type EditService } from '../../../src/service/edits/pipeline.ts';
import { ApiError } from '../../../src/service/http.ts';
import { LINK_SENTENCE } from '../../../src/service/paths.ts';
import { createVersionsService } from '../../../src/service/versions.ts';
import { LOCK_COPY } from '../../../src/ui/model/element-locks-model.ts';
import { createFakeContext } from '../../helpers/fake-context.ts';
import { useTmpRoot, type TmpRoot } from '../../helpers/tmp-root.ts';
import { fakeDocument, h, type FakeElement } from '../../guest/fake-dom.ts';

const sha256 = (data: string | Uint8Array): string => createHash('sha256').update(data).digest('hex');
const START = Date.parse('2026-12-21T12:00:00.000Z');

type Rig = { tmp: TmpRoot; edits: EditService };

const setup = async (t: TestContext): Promise<Rig> => {
  const tmp = await useTmpRoot(t);
  const ctx = createFakeContext({ root: tmp.root });
  t.after(() => ctx.dispose());
  const versions = createVersionsService({ store: ctx.store, hub: ctx.hub, log: ctx.log, onDispose: ctx.onDispose, quietMs: 600_000, now: () => START });
  const edits = createEditService({ store: ctx.store, versions, hub: ctx.hub, selfWrites: ctx.selfWrites, settings: ctx.settings, log: ctx.log, now: () => new Date(START), pause: async () => undefined });
  return { tmp, edits };
};

const HOME = [
  '<!doctype html>',
  '<html>',
  '<head><title>Home</title></head>',
  '<body>',
  '  <main class="stack">',
  '    <button class="cta" type="button">Order now</button>',
  '    <a href="checkout.html">Basket</a>',
  '    <div class="card"><p>Fresh fish</p></div>',
  '  </main>',
  '</body>',
  '</html>',
  '',
].join('\r\n');

const DESIGN = {
  version: 1,
  kind: 'canvas',
  title: 'Shop',
  created: '2026-12-01T10:00:00.000Z',
  updated: '2026-12-01T10:00:00.000Z',
  screens: [
    { id: 'home', title: 'Home', file: 'screens/home.html' },
    { id: 'checkout', title: 'Checkout', file: 'screens/checkout.html' },
  ],
};

// The same document as the frame sees it, for the bridge's own targets.
const dom = (): { button: FakeElement; link: FakeElement; card: FakeElement; p: FakeElement } => {
  const button = h('button', { class: 'cta', type: 'button' }, 'Order now');
  const link = h('a', { href: 'checkout.html' }, 'Basket');
  const p = h('p', {}, 'Fresh fish');
  const card = h('div', { class: 'card' }, p);
  fakeDocument(h('body', {}, h('main', { class: 'stack' }, button, link, card)));
  return { button, link, card, p };
};
const targetOf = (element: FakeElement): ElementTarget => {
  const target = elementTargetOf(element);
  assert.ok(target);
  return target;
};

const make = async (rig: Rig, files: Record<string, string> = {}): Promise<void> => {
  await rig.tmp.writeDesign('shop', { 'design.json': JSON.stringify(DESIGN), 'screens/home.html': HOME, 'screens/checkout.html': '<!doctype html><html><body><h1>Checkout</h1></body></html>', ...files });
};
const baseOf = async (rig: Rig): Promise<string> => sha256(await readFile(rig.tmp.at('shop/screens/home.html')));
const goto = async (rig: Rig, target: ElementTarget, to: string | null, extra: Record<string, unknown> = {}) => rig.edits.apply('shop', { op: 'goto', screen: 'home', base: await baseOf(rig), target, to, ...extra });

const versionsOf = async (tmp: TmpRoot): Promise<VersionEntry[]> => {
  const text = await readFile(tmp.at('shop/.versions/index.json'), 'utf8').catch(() => null);
  return text === null ? [] : (JSON.parse(text) as { versions: VersionEntry[] }).versions;
};
const ledgerOf = async (tmp: TmpRoot): Promise<HandEdit[]> => {
  const text = await readFile(tmp.at('shop/.chamber/edits.json'), 'utf8').catch(() => null);
  return text === null ? [] : (JSON.parse(text) as { ledger: HandEdit[] }).ledger;
};
const rejectsWith = (code: string, message: string) => (error: unknown): boolean => {
  assert.ok(error instanceof ApiError, String(error));
  assert.equal(error.code, code);
  assert.equal(error.message, message);
  return true;
};
const untouched = async (rig: Rig, before = HOME): Promise<void> => {
  assert.equal(await rig.tmp.read('shop/screens/home.html'), before);
  assert.equal((await versionsOf(rig.tmp)).length, 0, 'no version');
  assert.equal((await ledgerOf(rig.tmp)).length, 0, 'no ledger line');
};

describe('op goto: Link to... and Remove link', () => {
  test('sets data-dc-goto on the chosen start tag only: one write, one version, one ledger line, Undo byte for byte', async (t) => {
    const rig = await setup(t);
    await make(rig);
    const { button } = dom();
    const answer = await goto(rig, targetOf(button), 'checkout');
    assert.equal(answer.edit.label, 'Linked to Checkout in Home');
    assert.deepEqual(answer.edit.files, ['screens/home.html']);
    assert.equal(await rig.tmp.read('shop/screens/home.html'), HOME.replace('<button class="cta" type="button">', '<button class="cta" type="button" data-dc-goto="checkout">'));
    assert.equal((await versionsOf(rig.tmp)).length, 1);
    const [line] = await ledgerOf(rig.tmp);
    assert.ok(line?.kind === 'goto');
    assert.deepEqual({ screen: line.screen, target: line.target }, { screen: 'Home', target: 'Checkout' });

    // Pointed somewhere else: the value changes in place. Removed: the attribute goes, the rest of the tag stays.
    const repointed = await goto(rig, targetOf(button), 'home');
    const pointedHome = HOME.replace('<button class="cta" type="button">', '<button class="cta" type="button" data-dc-goto="home">');
    assert.equal(await rig.tmp.read('shop/screens/home.html'), pointedHome);
    const removed = await goto(rig, targetOf(button), null);
    assert.equal(removed.edit.label, 'Link removed in Home');
    assert.equal(await rig.tmp.read('shop/screens/home.html'), HOME);

    // Undo, newest first, walks back through each state byte for byte.
    await rig.edits.undo('shop', removed.edit.id);
    assert.equal(await rig.tmp.read('shop/screens/home.html'), pointedHome);
    await rig.edits.undo('shop', repointed.edit.id);
    await rig.edits.undo('shop', answer.edit.id);
    assert.ok((await readFile(rig.tmp.at('shop/screens/home.html'))).equals(Buffer.from(HOME)), 'byte for byte');
  });

  test('the screen must be on this canvas; a page has no screens to link', async (t) => {
    const rig = await setup(t);
    await make(rig);
    const { button } = dom();
    await assert.rejects(goto(rig, targetOf(button), 'ghost'), rejectsWith('invalid', GOTO_TARGET_GONE_MESSAGE));
    await untouched(rig);
    await rig.tmp.writeDesign('flyer', { 'design.json': JSON.stringify({ version: 1, kind: 'page', title: 'Flyer', created: '2026-12-01T10:00:00.000Z', updated: '2026-12-01T10:00:00.000Z' }), 'index.html': HOME });
    await assert.rejects(rig.edits.apply('flyer', { op: 'goto', screen: 'home', base: sha256(HOME), target: targetOf(button), to: 'checkout' }), rejectsWith('invalid', GOTO_CANVAS_ONLY_MESSAGE));
    assert.equal(await rig.tmp.read('flyer/index.html'), HOME);
  });

  test('a locked part, or a part inside one, is refused with the page sentence', async (t) => {
    const rig = await setup(t);
    const anchor = (selector: string) => ({ selector, text: '', html: '<div>', rect: { x: 0, y: 0, w: 1, h: 1 }, point: { x: 0.5, y: 0.5 } });
    await make(rig, { 'layout.json': JSON.stringify({ schema: 'design-chamber/layout@1', locks: { elements: [{ screen: 'home', anchor: anchor('body > main:nth-of-type(1) > div:nth-of-type(1)') }] } }) });
    const { card, p, button } = dom();
    assert.equal(LOCKED_PART_MESSAGE, LOCK_COPY.sentence);
    await assert.rejects(goto(rig, targetOf(card), 'checkout'), rejectsWith('invalid', LOCKED_PART_MESSAGE));
    await assert.rejects(goto(rig, targetOf(p), 'checkout'), rejectsWith('invalid', LOCKED_PART_MESSAGE));
    await untouched(rig);
    // A part beside it is not locked.
    await goto(rig, targetOf(button), 'checkout');
  });

  test("no change, nothing to remove, the agent's own link, a part the source doesn't hold: refused, nothing written", async (t) => {
    const rig = await setup(t);
    await make(rig);
    const { button, link } = dom();
    await assert.rejects(goto(rig, targetOf(button), null), rejectsWith('invalid', GOTO_NONE_MESSAGE));
    await assert.rejects(goto(rig, targetOf(link), null), rejectsWith('invalid', GOTO_AGENT_LINK_MESSAGE));
    await untouched(rig);
    await goto(rig, targetOf(button), 'checkout');
    await assert.rejects(goto(rig, targetOf(button), 'checkout'), rejectsWith('invalid', GOTO_SAME_MESSAGE));
    const ghost = h('section', {}, 'Made by a script');
    fakeDocument(h('body', {}, h('main', { class: 'stack' }, ghost)));
    await assert.rejects(goto(rig, targetOf(ghost), 'checkout'), rejectsWith('invalid', SCRIPT_MADE_MESSAGE));
  });

  test('the base must be the bytes the page saw; a linked screen file is refused', async (t) => {
    const rig = await setup(t);
    await make(rig);
    const { button } = dom();
    await assert.rejects(rig.edits.apply('shop', { op: 'goto', screen: 'home', base: 'b'.repeat(64), target: targetOf(button), to: 'checkout' }), (error: unknown) => error instanceof ApiError && error.code === 'stale' && error.message === STALE_MESSAGES.goto);
    await untouched(rig);
    await writeFile(rig.tmp.at('outside.html'), HOME);
    await rm(rig.tmp.at('shop/screens/home.html'));
    await symlink(rig.tmp.at('outside.html'), rig.tmp.at('shop/screens/home.html'));
    await assert.rejects(rig.edits.apply('shop', { op: 'goto', screen: 'home', base: sha256(HOME), target: targetOf(button), to: 'checkout' }), (error: unknown) => error instanceof ApiError && error.message === LINK_SENTENCE);
    assert.equal(await rig.tmp.read('outside.html'), HOME);
  });

  test('requests it cannot read are refused before any file is read', async (t) => {
    const rig = await setup(t);
    await make(rig);
    const { button } = dom();
    const base = await baseOf(rig);
    for (const body of [
      { op: 'goto', screen: 'home', base, target: targetOf(button), to: '../x' },
      { op: 'goto', screen: 'home', base, target: targetOf(button), to: 'Checkout Page' },
      { op: 'goto', screen: '../home', base, target: targetOf(button), to: 'checkout' },
      { op: 'goto', screen: 'home', base, target: targetOf(button) },
      { op: 'goto', screen: 'home', base, target: targetOf(button), to: 'checkout', extra: 1 },
      { op: 'goto', screen: 'home', base: 'nope', target: targetOf(button), to: 'checkout' },
    ]) {
      await assert.rejects(rig.edits.apply('shop', body), (error: unknown) => error instanceof ApiError && error.code === 'bad-request', JSON.stringify(body).slice(0, 80));
    }
    await untouched(rig);
  });
});

describe('destinationsOf: Show links', () => {
  test("lists each data-dc-goto and each agent link to a screen of this canvas, in document order", () => {
    const source = [
      '<!doctype html><html><head><title>x</title></head><body>',
      '<button data-dc-goto="checkout">Pay</button>',
      '<a href="checkout.html">Basket</a>',
      '<a href="../screens/home.html#top">Home</a>',
      '<a href="https://example.com/">Out</a>',
      '<a href="#">Nowhere</a>',
      '<div data-dc-goto="ghost">Gone</div>',
      '<script>var a = "<a href=\\"checkout.html\\">";</script>',
      '</body></html>',
    ].join('');
    const list = destinationsOf(scanHtml(source), 'screens/home.html', ['home', 'checkout']);
    assert.deepEqual(
      list.map((one) => [one.kind, one.to]),
      [
        ['goto', 'checkout'],
        ['href', 'checkout'],
        ['href', 'home'],
        ['goto', null],
      ],
    );
    assert.equal(list[0]?.selector, 'body > button:nth-of-type(1)');
  });
});
