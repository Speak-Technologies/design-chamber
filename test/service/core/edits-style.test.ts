// Ops `style` and `element` through the real pipeline (documentation/specs/phase-4-library-and-canvas-
// technical.md AD-H1, AD-H2, AD-H5, §J.2; §Q row `ops-style`). Risk tests: the source decides (a
// target the source does not hold is refused, nothing written); hostile values refused before any
// byte or version; the stale refusal; `system/` and other stylesheets never written; `assets/`
// untouched; one version, one Undo and one ledger line per edit; undo puts back the exact bytes; a
// failed later step rolls back the earlier one. Mutation named in §Q: write to the `src` the request
// names without validation (the `system/` rows go red).

import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readdir, readFile, writeFile } from 'node:fs/promises';
import { describe, test, type TestContext } from 'node:test';

import { elementTargetOf } from '../../../src/guest/bridge/edit-probe.ts';
import { STYLESHEET_NOT_ALLOWED_MESSAGE } from '../../../src/shared/css-edit.ts';
import { SCRIPT_MADE_MESSAGE } from '../../../src/shared/element-target.ts';
import type { ElementTarget, HandEdit, VersionEntry } from '../../../src/shared/types.ts';
import { ROLLED_BACK_MESSAGE } from '../../../src/service/edits/execute.ts';
import type { OpModules, RequestOf } from '../../../src/service/edits/op-module.ts';
import { ELEMENT_NOT_EXACT_MESSAGE, elementOp, elementTreeOf, NOT_A_GROUP_MESSAGE, CANT_GROUP_HERE_MESSAGE, NOT_SIBLINGS_MESSAGE, sameElementTree } from '../../../src/service/edits/ops-element.ts';
import { scanHtml } from '../../../src/shared/source-edit.ts';
import { readArtboardSource } from '../../../src/service/edits/ops-style.ts';
import { NOT_STYLABLE_MESSAGE, STYLE_NO_CHANGE_MESSAGE, STYLE_STALE_MESSAGE, STYLE_UNREADABLE_MESSAGE, SYSTEM_FILE_MESSAGE } from '../../../src/service/edits/ops-style.ts';
import { BAD_EDIT_MESSAGE, createEditService, DEFAULT_OPS, parseEditRequest, STALE_MESSAGES, type EditService } from '../../../src/service/edits/pipeline.ts';
import { ApiError } from '../../../src/service/http.ts';
import { createVersionsService } from '../../../src/service/versions.ts';
import { createFakeContext, type FakeContext } from '../../helpers/fake-context.ts';
import { useTmpRoot, type TmpRoot } from '../../helpers/tmp-root.ts';
import { fakeDocument, h, type FakeElement } from '../../guest/fake-dom.ts';
import { canvasDesign, pageDesign } from '../render/harness.ts';

const sha256 = (data: string | Uint8Array): string => createHash('sha256').update(data).digest('hex');
const START = Date.parse('2026-12-20T12:00:00.000Z');

type Rig = { tmp: TmpRoot; ctx: FakeContext; edits: EditService };

const setup = async (t: TestContext, ops?: OpModules): Promise<Rig> => {
  const tmp = await useTmpRoot(t);
  const ctx = createFakeContext({ root: tmp.root });
  t.after(() => ctx.dispose());
  const versions = createVersionsService({ store: ctx.store, hub: ctx.hub, log: ctx.log, onDispose: ctx.onDispose, quietMs: 600_000, now: () => START });
  const edits = createEditService({ store: ctx.store, versions, hub: ctx.hub, selfWrites: ctx.selfWrites, settings: ctx.settings, log: ctx.log, now: () => new Date(START), pause: async () => undefined, ...(ops ? { ops } : {}) });
  return { tmp, ctx, edits };
};

const HOME = [
  '<!doctype html>',
  '<html>',
  '<head><title>Home</title><link rel="stylesheet" href="../system/base.css"></head>',
  '<body>',
  '  <main class="stack">',
  '    <h1 id="hero">Fresh fish</h1>',
  '    <p class="lead">Every Friday</p>',
  '    <p>Order by noon</p>',
  '    <img src="../assets/fish.png" alt="Fish">',
  '  </main>',
  '</body>',
  '</html>',
  '',
].join('\r\n');

// The same document as the frame sees it, for the bridge's own targets.
const dom = (): { h1: FakeElement; lead: FakeElement; order: FakeElement; img: FakeElement; main: FakeElement } => {
  const h1 = h('h1', { id: 'hero' }, 'Fresh fish');
  const lead = h('p', { class: 'lead' }, 'Every Friday');
  const order = h('p', {}, 'Order by noon');
  const img = h('img', { src: '../assets/fish.png', alt: 'Fish' });
  const main = h('main', { class: 'stack' }, h1, lead, order, img);
  fakeDocument(h('body', {}, main));
  return { h1, lead, order, img, main };
};

const targetOf = (element: FakeElement): ElementTarget => {
  const target = elementTargetOf(element);
  assert.ok(target);
  return target;
};

const canvasWith = async (rig: Rig, home: string = HOME): Promise<Buffer> => {
  await rig.tmp.writeDesign('wall', canvasDesign({ 'screens/home.html': home, 'system/base.css': 'p { color: navy }\n', 'assets/fish.png': 'PNG' }));
  return readFile(rig.tmp.at('wall/screens/home.html'));
};

const baseOf = async (rig: Rig, rel = 'wall/screens/home.html'): Promise<string> => sha256(await readFile(rig.tmp.at(rel)));

type StyleAsk = Partial<Omit<RequestOf<'style'>, 'op'>>;
const style = async (rig: Rig, target: ElementTarget, ask: StyleAsk = {}): Promise<Awaited<ReturnType<EditService['apply']>>> =>
  rig.edits.apply('wall', { op: 'style', screen: 'home', base: ask.base ?? (await baseOf(rig)), target, where: 'own', set: [], remove: [], ...ask });

const versionsOf = async (tmp: TmpRoot, slug: string): Promise<VersionEntry[]> => {
  const text = await readFile(tmp.at(`${slug}/.versions/index.json`), 'utf8').catch(() => null);
  return text === null ? [] : (JSON.parse(text) as { versions: VersionEntry[] }).versions;
};

const ledgerOf = async (tmp: TmpRoot, slug: string): Promise<HandEdit[]> => {
  const text = await readFile(tmp.at(`${slug}/.chamber/edits.json`), 'utf8').catch(() => null);
  return text === null ? [] : (JSON.parse(text) as { ledger: HandEdit[] }).ledger;
};

const rejectsWith = (code: string, message: string) => (error: unknown): boolean => {
  assert.ok(error instanceof ApiError, String(error));
  assert.equal(error.code, code);
  assert.equal(error.message, message);
  return true;
};

const assertNothingWritten = async (rig: Rig, original: Buffer): Promise<void> => {
  assert.ok((await readFile(rig.tmp.at('wall/screens/home.html'))).equals(original), 'the screen is byte for byte as it was');
  assert.equal(await rig.tmp.read('wall/system/base.css'), 'p { color: navy }\n', 'system/ is untouched');
  assert.equal(await rig.tmp.read('wall/assets/fish.png'), 'PNG', 'assets/ is untouched');
  assert.deepEqual(await versionsOf(rig.tmp, 'wall'), [], 'no version was taken');
  assert.equal(rig.ctx.events.filter((event) => event.origin === 'user').length, 0, 'no user event');
};

describe('op style: own style through the pipeline', () => {
  test('sets a value on the located element only, one version, one ledger line, and undo restores the exact bytes', async (t) => {
    const rig = await setup(t);
    const original = await canvasWith(rig);
    const { lead } = dom();
    const answer = await style(rig, targetOf(lead), { set: [{ prop: 'color', value: 'var(--brand-500)' }, { prop: 'font-size', value: '18px' }] });

    const expected = HOME.replace('<p class="lead">', '<p class="lead" style="color: var(--brand-500); font-size: 18px">');
    assert.equal(await rig.tmp.read('wall/screens/home.html'), expected);
    assert.equal(answer.edit.label, 'Style updated in Home');
    assert.deepEqual(answer.edit.files, ['screens/home.html']);
    assert.equal(answer.edit.undoable, true);
    assert.deepEqual(answer.stamps, { file: sha256(expected) });
    assert.equal((await versionsOf(rig.tmp, 'wall')).length, 1, 'one version first');
    const ledger = await ledgerOf(rig.tmp, 'wall');
    assert.deepEqual(
      ledger.map(({ kind, ...rest }) => ({ kind, ...(kind === 'style' ? { screen: (rest as { screen: string }).screen, element: (rest as { element: string }).element, property: (rest as { property: string }).property, before: (rest as { before: string }).before, after: (rest as { after: string }).after, count: (rest as { count: number }).count } : {}) })),
      [{ kind: 'style', screen: 'Home', element: 'p "Every Friday"', property: 'color, font-size', before: 'not set; not set', after: 'var(--brand-500); 18px', count: 1 }],
    );
    assert.equal(await rig.tmp.read('wall/assets/fish.png'), 'PNG');
    assert.equal(await rig.tmp.read('wall/system/base.css'), 'p { color: navy }\n');

    await rig.edits.undo('wall', answer.edit.id);
    assert.ok((await readFile(rig.tmp.at('wall/screens/home.html'))).equals(original), 'undo puts back exactly the bytes from before');
  });

  test('a page design: index.html, and an image with a relative url() resolved from the design top', async (t) => {
    const rig = await setup(t);
    await rig.tmp.writeDesign('art', pageDesign({ 'index.html': '<html><body><div class="hero">Hi</div></body></html>' }));
    const hero = h('div', { class: 'hero' }, 'Hi');
    fakeDocument(h('body', {}, hero));
    const base = sha256(await readFile(rig.tmp.at('art/index.html')));
    await rig.edits.apply('art', { op: 'style', screen: null, base, target: targetOf(hero), where: 'own', set: [{ prop: 'background-image', value: 'url(assets/a.png)' }], remove: [] });
    assert.equal(await rig.tmp.read('art/index.html'), '<html><body><div class="hero" style="background-image: url(assets/a.png)">Hi</div></body></html>');
    await assert.rejects(
      rig.edits.apply('art', { op: 'style', screen: null, base: sha256(await readFile(rig.tmp.at('art/index.html'))), target: targetOf(hero), where: 'own', set: [{ prop: 'background-image', value: 'url(../outside.png)' }], remove: [] }),
      rejectsWith('invalid', "The value for background-image can't point outside the design. Nothing was saved."),
    );
  });

  test('hostile values are refused with their sentence before anything is read or written', async (t) => {
    const rig = await setup(t);
    const original = await canvasWith(rig);
    const { lead } = dom();
    const cases: [string, string][] = [
      ['red; } body { display: none', 'The value for color can\'t contain "}". Nothing was saved.'],
      ['red</style><script>alert(1)</script>', 'The value for color can\'t contain "<". Nothing was saved.'],
      ['\\7d', 'The value for color can\'t contain "\\". Nothing was saved.'],
      ['expression(alert(1))', 'The value for color can\'t use "expression". Nothing was saved.'],
      ['url(https://evil.example/t.png)', "The value for color can't load files from the internet. Nothing was saved."],
      ['red\nx', "The value for color can't contain line breaks or invisible characters. Nothing was saved."],
    ];
    for (const [value, message] of cases) {
      await assert.rejects(style(rig, targetOf(lead), { set: [{ prop: 'color', value }] }), rejectsWith('invalid', message), value);
    }
    await assert.rejects(style(rig, targetOf(lead), { set: [{ prop: 'behavior', value: 'url(a.htc)' }] }), (error) => error instanceof ApiError && error.code === 'bad-request');
    await assertNothingWritten(rig, original);
  });

  test('the source decides: a target the source does not hold is refused with the script sentence, nothing written', async (t) => {
    const rig = await setup(t);
    const original = await canvasWith(rig);
    // A script added a <p> before "Every Friday" and a class to the heading.
    const added = h('p', {}, 'Made by a script');
    const lead = h('p', { class: 'lead' }, 'Every Friday');
    const h1 = h('h1', { id: 'hero', class: 'in-view' }, 'Fresh fish');
    fakeDocument(h('body', {}, h('main', { class: 'stack' }, h1, added, lead, h('p', {}, 'Order by noon'))));
    for (const element of [added, lead, h1]) {
      await assert.rejects(style(rig, targetOf(element), { set: [{ prop: 'color', value: 'red' }] }), rejectsWith('invalid', SCRIPT_MADE_MESSAGE));
    }
    await assertNothingWritten(rig, original);
  });

  test('stale: the file changed since the page read it; the page keeps the values', async (t) => {
    const rig = await setup(t);
    await canvasWith(rig);
    const { lead } = dom();
    const base = await baseOf(rig);
    await writeFile(rig.tmp.at('wall/screens/home.html'), HOME.replace('Order by noon', 'Order by 11'));
    const now = await readFile(rig.tmp.at('wall/screens/home.html'));
    await assert.rejects(style(rig, targetOf(lead), { base, set: [{ prop: 'color', value: 'red' }] }), rejectsWith('stale', STYLE_STALE_MESSAGE));
    assert.equal(STYLE_STALE_MESSAGE, STALE_MESSAGES.style);
    assert.ok((await readFile(rig.tmp.at('wall/screens/home.html'))).equals(now));
  });

  test('system/ files and other stylesheets are never written (T7)', async (t) => {
    const rig = await setup(t);
    const original = await canvasWith(rig);
    const { lead } = dom();
    const sys = sha256('p { color: navy }\n');
    for (const file of ['system/base.css', 'System/base.css', 'css/../system/base.css']) {
      await assert.rejects(style(rig, targetOf(lead), { where: { file, base: sys, selector: 'p', index: 0 }, set: [{ prop: 'color', value: 'red' }] }), rejectsWith('invalid', SYSTEM_FILE_MESSAGE), file);
    }
    // WP-C5b: a path that climbs out of the design is not one of its own stylesheets.
    await assert.rejects(style(rig, targetOf(lead), { where: { file: '../wall/system/base.css', base: sys, selector: 'p', index: 0 }, set: [{ prop: 'color', value: 'red' }] }), rejectsWith('invalid', STYLESHEET_NOT_ALLOWED_MESSAGE));
    // WP-C5b: a design stylesheet is a rule edit now (edits-css.test.ts); one that isn't there is stale.
    await assert.rejects(style(rig, targetOf(lead), { where: { file: 'css/site.css', base: sys, selector: 'p', index: 0 }, set: [{ prop: 'color', value: 'red' }] }), rejectsWith('stale', STYLE_STALE_MESSAGE));
    await assertNothingWritten(rig, original);
  });

  test('elements that are never styled, an unreadable own style, and no change', async (t) => {
    const rig = await setup(t);
    await canvasWith(rig, '<html><body><svg class="i"><path d="M0"></path></svg><p style="color: red /* x */">A</p><p style="color: red">B</p></body></html>');
    const path = h('path', { d: 'M0' });
    const a = h('p', { style: 'color: red /* x */' }, 'A');
    const b = h('p', { style: 'color: red' }, 'B');
    fakeDocument(h('body', {}, h('svg', { class: 'i' }, path), a, b));
    await assert.rejects(style(rig, targetOf(path), { set: [{ prop: 'color', value: 'red' }] }), rejectsWith('invalid', NOT_STYLABLE_MESSAGE));
    await assert.rejects(style(rig, targetOf(a), { set: [{ prop: 'color', value: 'blue' }] }), rejectsWith('invalid', STYLE_UNREADABLE_MESSAGE));
    await assert.rejects(style(rig, targetOf(b), { set: [{ prop: 'color', value: 'red' }] }), rejectsWith('invalid', STYLE_NO_CHANGE_MESSAGE));
  });
});

describe('request shapes (400 before anything is read)', () => {
  const target: ElementTarget = { steps: [{ tag: 'p', nth: 0, of: 1, children: 1 }], id: null, className: '', textHead: '' };
  const good = { op: 'style', screen: 'home', base: 'a'.repeat(64), target, where: 'own', set: [{ prop: 'color', value: 'red' }], remove: [] };
  test('a good style request parses to a fresh object', () => {
    assert.deepEqual(parseEditRequest({ ...good, extra: 1 }), good);
  });
  test('bad shapes are refused', () => {
    const bads: unknown[] = [
      { ...good, screen: '../x' },
      { ...good, base: 'x' },
      { ...good, set: [], remove: [] },
      { ...good, set: [{ prop: 'Color', value: 'red' }] },
      { ...good, set: [{ prop: 'color', value: 'red' }], remove: ['color'] },
      { ...good, set: [{ prop: 'color', value: 1 }] },
      { ...good, target: { ...target, steps: [] } },
      { ...good, target: { ...target, steps: [{ tag: '../p', nth: 0, of: 1, children: 1 }] } },
      { ...good, target: { ...target, steps: [{ tag: 'p', nth: -1, of: 1, children: 1 }] } },
      { ...good, target: { ...target, steps: [{ tag: 'p', nth: 0 }] } },
      { ...good, target: { ...target, steps: [{ tag: 'p', nth: 1, of: 1, children: 1 }] } },
      { ...good, target: { ...target, steps: [{ tag: 'p', nth: 0, of: 2, children: 1 }] } },
      { ...good, target: { ...target, steps: [{ tag: 'p', nth: 0, of: 1, children: 5001 }] } },
      { ...good, target: { ...target, id: '' } },
      { ...good, target: { ...target, className: 'c'.repeat(201) } },
      { ...good, target: { ...target, textHead: 't'.repeat(81) } },
      { ...good, where: 'rule' },
      { ...good, where: { file: '', base: 'a'.repeat(64), selector: 'p', index: 0 } },
      { op: 'element', screen: 'home', base: 'a'.repeat(64), targets: [target, target], action: 'delete' },
      { op: 'element', screen: 'home', base: 'a'.repeat(64), targets: [target], action: 'before' },
      { op: 'element', screen: 'home', base: 'a'.repeat(64), targets: [target], action: 'delete', neighbour: target },
      { op: 'element', screen: 'home', base: 'a'.repeat(64), targets: [target], action: 'lock' },
      { op: 'element', screen: 'home', base: 'a'.repeat(64), targets: Array.from({ length: 51 }, () => target), action: 'group' },
    ];
    for (const body of bads) assert.throws(() => parseEditRequest(body), rejectsWith('bad-request', BAD_EDIT_MESSAGE), JSON.stringify(body).slice(0, 120));
    assert.throws(() => parseEditRequest({ ...good, set: [{ prop: 'color', value: 'x'.repeat(2001) }] }), (error) => error instanceof ApiError && error.code === 'too-large');
  });
});

const ROW = '<html><body>\n  <div class="row">\n    <a class="one">One</a>\n    <a class="two">Two</a>\n    <a class="three">Three</a>\n  </div>\n</body></html>';
const rowDom = (): { one: FakeElement; two: FakeElement; three: FakeElement; row: FakeElement } => {
  const one = h('a', { class: 'one' }, 'One');
  const two = h('a', { class: 'two' }, 'Two');
  const three = h('a', { class: 'three' }, 'Three');
  const row = h('div', { class: 'row' }, one, two, three);
  fakeDocument(h('body', {}, row));
  return { one, two, three, row };
};

type ElementAsk = { action: RequestOf<'element'>['action']; targets: ElementTarget[]; neighbour?: ElementTarget };
const element = async (rig: Rig, ask: ElementAsk): Promise<Awaited<ReturnType<EditService['apply']>>> =>
  rig.edits.apply('wall', { op: 'element', screen: 'home', base: await baseOf(rig), ...ask });

describe('op element: move, group, ungroup, delete', () => {
  test('move after a sibling takes its indentation with it; undo restores the exact bytes', async (t) => {
    const rig = await setup(t);
    const original = await canvasWith(rig, ROW);
    const { one, three } = rowDom();
    const answer = await element(rig, { action: 'after', targets: [targetOf(one)], neighbour: targetOf(three) });
    assert.equal(await rig.tmp.read('wall/screens/home.html'), '<html><body>\n  <div class="row">\n    <a class="two">Two</a>\n    <a class="three">Three</a>\n    <a class="one">One</a>\n  </div>\n</body></html>');
    assert.equal(answer.edit.label, 'Element moved in Home');
    assert.equal((await versionsOf(rig.tmp, 'wall')).length, 1, 'one version for both splices');
    assert.deepEqual((await ledgerOf(rig.tmp, 'wall')).map((entry) => entry.kind === 'element' && [entry.action, entry.element]), [['move', 'a "One"']]);
    await rig.edits.undo('wall', answer.edit.id);
    assert.ok((await readFile(rig.tmp.at('wall/screens/home.html'))).equals(original));
  });

  test('move before a sibling, and a move to where it already is', async (t) => {
    const rig = await setup(t);
    await canvasWith(rig, ROW);
    const { one, two, three } = rowDom();
    await element(rig, { action: 'before', targets: [targetOf(three)], neighbour: targetOf(one) });
    assert.equal(await rig.tmp.read('wall/screens/home.html'), '<html><body>\n  <div class="row">\n    <a class="three">Three</a>\n    <a class="one">One</a>\n    <a class="two">Two</a>\n  </div>\n</body></html>');
    const after = rowDom();
    void two;
    await assert.rejects(element(rig, { action: 'after', targets: [targetOf(after.two)], neighbour: targetOf(after.one) }), (error) => error instanceof ApiError && error.code === 'invalid');
  });

  test('group wraps contiguous siblings in a data-dc-group div; ungroup unwraps only that; undo restores', async (t) => {
    const rig = await setup(t);
    const original = await canvasWith(rig, ROW);
    const { one, two, three } = rowDom();
    const grouped = await element(rig, { action: 'group', targets: [targetOf(two), targetOf(one)] });
    const groupedText = '<html><body>\n  <div class="row">\n    <div data-dc-group=""><a class="one">One</a>\n    <a class="two">Two</a></div>\n    <a class="three">Three</a>\n  </div>\n</body></html>';
    assert.equal(await rig.tmp.read('wall/screens/home.html'), groupedText);
    assert.equal(grouped.edit.label, 'Elements grouped in Home');
    await assert.rejects(element(rig, { action: 'group', targets: [targetOf(one), targetOf(three)] }), rejectsWith('invalid', SCRIPT_MADE_MESSAGE), 'the old targets no longer match the source');

    // The frame's DOM after the group, white space included (text heads compare it folded).
    const g1 = h('a', { class: 'one' }, 'One');
    const group = h('div', { 'data-dc-group': '' }, g1, '\n    ', h('a', { class: 'two' }, 'Two'));
    const row = h('div', { class: 'row' }, '\n    ', group, '\n    ', h('a', { class: 'three' }, 'Three'), '\n  ');
    fakeDocument(h('body', {}, row));
    await assert.rejects(element(rig, { action: 'ungroup', targets: [targetOf(row)] }), rejectsWith('invalid', NOT_A_GROUP_MESSAGE));
    const ungrouped = await element(rig, { action: 'ungroup', targets: [targetOf(group)] });
    assert.equal(await rig.tmp.read('wall/screens/home.html'), ROW);
    await rig.edits.undo('wall', ungrouped.edit.id);
    assert.equal(await rig.tmp.read('wall/screens/home.html'), groupedText);
    await rig.edits.undo('wall', grouped.edit.id);
    assert.ok((await readFile(rig.tmp.at('wall/screens/home.html'))).equals(original));
  });

  test('group refuses gaps, other parents and list items', async (t) => {
    const rig = await setup(t);
    await canvasWith(rig, ROW);
    const { one, three } = rowDom();
    await assert.rejects(element(rig, { action: 'group', targets: [targetOf(one), targetOf(three)] }), rejectsWith('invalid', NOT_SIBLINGS_MESSAGE));
    await canvasWith(rig, '<html><body><ul><li>A</li><li>B</li></ul><p><b>x</b></p></body></html>');
    const a = h('li', {}, 'A');
    const b = h('b', {}, 'x');
    fakeDocument(h('body', {}, h('ul', {}, a, h('li', {}, 'B')), h('p', {}, b)));
    await assert.rejects(element(rig, { action: 'group', targets: [targetOf(a)] }), rejectsWith('invalid', CANT_GROUP_HERE_MESSAGE));
    await assert.rejects(element(rig, { action: 'group', targets: [targetOf(b)] }), rejectsWith('invalid', CANT_GROUP_HERE_MESSAGE));
  });

  test('delete removes the element and its indentation; undo restores the exact bytes', async (t) => {
    const rig = await setup(t);
    const original = await canvasWith(rig);
    const { order, img } = dom();
    const answer = await element(rig, { action: 'delete', targets: [targetOf(order)] });
    assert.equal(await rig.tmp.read('wall/screens/home.html'), HOME.replace('\r\n    <p>Order by noon</p>', ''));
    assert.equal(answer.edit.label, 'Element deleted in Home');
    await rig.edits.undo('wall', answer.edit.id);
    assert.ok((await readFile(rig.tmp.at('wall/screens/home.html'))).equals(original));
    // A void element too.
    await element(rig, { action: 'delete', targets: [targetOf(img)] });
    assert.equal(await rig.tmp.read('wall/screens/home.html'), HOME.replace('\r\n    <img src="../assets/fish.png" alt="Fish">', ''));
    assert.equal(await rig.tmp.read('wall/assets/fish.png'), 'PNG', 'the picture file itself stays');
  });

  test('a move between different parents is refused', async (t) => {
    const rig = await setup(t);
    await canvasWith(rig, '<html><body><div><p>A</p></div><div><p>B</p></div></body></html>');
    const a = h('p', {}, 'A');
    const b = h('p', {}, 'B');
    fakeDocument(h('body', {}, h('div', {}, a), h('div', {}, b)));
    await assert.rejects(element(rig, { action: 'after', targets: [targetOf(a)], neighbour: targetOf(b) }), rejectsWith('invalid', NOT_SIBLINGS_MESSAGE));
  });
});

describe('rollback and the writable set', () => {
  test('a later step that fails puts the earlier one back: the file is as it was, no ledger line', async (t) => {
    // The second splice of a move is made to fail its compare-and-swap (another writer got there first).
    const ops: OpModules = {
      ...DEFAULT_OPS,
      element: {
        async plan(input) {
          const plan = await elementOp.plan(input);
          const [first, second] = plan.steps;
          assert.ok(first && second && second.kind === 'write');
          return { ...plan, steps: [first, { ...second, expectSha: 'f'.repeat(64) }] };
        },
      },
    };
    const rig = await setup(t, ops);
    const original = await canvasWith(rig, ROW);
    const { one, three } = rowDom();
    await assert.rejects(element(rig, { action: 'after', targets: [targetOf(one)], neighbour: targetOf(three) }), (error) => error instanceof ApiError && (error.code === 'stale' || error.message === ROLLED_BACK_MESSAGE));
    assert.ok((await readFile(rig.tmp.at('wall/screens/home.html'))).equals(original), 'the first splice was rolled back');
    assert.deepEqual(await ledgerOf(rig.tmp, 'wall'), []);
  });

  test('a plan that names any file but the artboard is refused before the version (T7)', async (t) => {
    const ops: OpModules = {
      ...DEFAULT_OPS,
      style: {
        async plan(input) {
          const plan = await DEFAULT_OPS.style.plan(input);
          const [step] = plan.steps;
          assert.ok(step && step.kind === 'write');
          return { ...plan, steps: [{ ...step, rel: 'system/base.css' }] };
        },
      },
    };
    const rig = await setup(t, ops);
    const original = await canvasWith(rig);
    const { lead } = dom();
    await assert.rejects(style(rig, targetOf(lead), { set: [{ prop: 'color', value: 'red' }] }), rejectsWith('internal', ROLLED_BACK_MESSAGE));
    await assertNothingWritten(rig, original);
  });

  test('the op reads the artboard only at the page\'s base: any other hash is stale, whatever the pipeline checks first', async (t) => {
    const rig = await setup(t);
    await canvasWith(rig);
    const base = await baseOf(rig);
    assert.equal((await readArtboardSource(rig.tmp.at('wall'), 'screens/home.html', base)).text, HOME);
    await assert.rejects(readArtboardSource(rig.tmp.at('wall'), 'screens/home.html', sha256('an older file')), rejectsWith('stale', STYLE_STALE_MESSAGE));
  });

  // T9: each splice is checked by scanning the result again. A `<` left just before the cut joins the
  // `!--` text after it into a comment that swallows a sibling: the tree changed, so nothing is written.
  const COMMENT_TRAP = '<html><body><div class="row">a < <b class="m">B</b>!-- <p class="z">Z</p> --></div></body></html>';
  const trapDom = (): { b: FakeElement; p: FakeElement } => {
    const b = h('b', { class: 'm' }, 'B');
    const p = h('p', { class: 'z' }, 'Z');
    fakeDocument(h('body', {}, h('div', { class: 'row' }, 'a < ', b, '!-- ', p, ' -->')));
    return { b, p };
  };

  test('the element op re-scans its result: a delete or move that would hide a sibling in a comment is refused, nothing written', async (t) => {
    const rig = await setup(t);
    const original = await canvasWith(rig, COMMENT_TRAP);
    const { b, p } = trapDom();
    await assert.rejects(element(rig, { action: 'delete', targets: [targetOf(b)] }), rejectsWith('invalid', ELEMENT_NOT_EXACT_MESSAGE));
    await assert.rejects(element(rig, { action: 'after', targets: [targetOf(b)], neighbour: targetOf(p) }), rejectsWith('invalid', ELEMENT_NOT_EXACT_MESSAGE));
    assert.ok((await readFile(rig.tmp.at('wall/screens/home.html'))).equals(original));
    assert.deepEqual(await versionsOf(rig.tmp, 'wall'), []);
    assert.deepEqual(await ledgerOf(rig.tmp, 'wall'), []);
  });

  test('the element op re-scans its result: an ungroup that would hide a sibling in a comment is refused, nothing written', async (t) => {
    const rig = await setup(t);
    const original = await canvasWith(rig, '<html><body><div class="row">a <<div data-dc-group="">!-- <p class="z">Z</p> --></div></div></body></html>');
    const group = h('div', { 'data-dc-group': '' }, '!-- ', h('p', { class: 'z' }, 'Z'), ' -->');
    fakeDocument(h('body', {}, h('div', { class: 'row' }, 'a <', group)));
    await assert.rejects(element(rig, { action: 'ungroup', targets: [targetOf(group)] }), rejectsWith('invalid', ELEMENT_NOT_EXACT_MESSAGE));
    assert.ok((await readFile(rig.tmp.at('wall/screens/home.html'))).equals(original));
    assert.deepEqual(await versionsOf(rig.tmp, 'wall'), []);
  });

  test('the tree check a group passes through: the planned wrap passes, a misplaced close does not', () => {
    // Group's inserted tags never join the text around them, so no file can make the op's own splice fail;
    // the check itself is tested here, as the op calls it.
    const html = '<div class="row"><a>One</a><a>Two</a><a>Three</a></div>';
    const shape = elementTreeOf(scanHtml(html));
    const row = shape.roots[0];
    assert.ok(row);
    const wrapped = row.kids.splice(0, 2);
    row.kids.unshift({ tag: 'div', end: true, attrs: '<div data-dc-group="">', kids: wrapped });
    assert.equal(sameElementTree('<div class="row"><div data-dc-group=""><a>One</a><a>Two</a></div><a>Three</a></div>', shape.roots), true);
    assert.equal(sameElementTree('<div class="row"><div data-dc-group=""><a>One</a></div><a>Two</a><a>Three</a></div>', shape.roots), false);
    assert.equal(sameElementTree('<div class="row"><div data-dc-group=""><a>One</a><a>Two</a><a>Three</a></div></div>', shape.roots), false);
    assert.equal(ELEMENT_NOT_EXACT_MESSAGE, "Design Chamber couldn't make this change exactly. Nothing was saved.");
  });

  test('no file is left behind in the design but the edits record and versions', async (t) => {
    const rig = await setup(t);
    await canvasWith(rig);
    const { lead } = dom();
    await style(rig, targetOf(lead), { set: [{ prop: 'color', value: 'red' }] });
    assert.deepEqual((await readdir(rig.tmp.at('wall/screens'))).sort(), ['checkout.html', 'home.html']);
    assert.deepEqual((await readdir(rig.tmp.at('wall/assets'))).sort(), ['fish.png']);
  });
});
