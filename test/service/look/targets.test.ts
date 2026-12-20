// The look's grammar (documentation/specs/phase-4-agent-playbook.md C.3, C.4): targets, option values, the plan of
// views for a design, and the file names. Every refusal is the exact sentence the agent reads.

import assert from 'node:assert/strict';
import { test } from 'node:test';

import { parseDesignJsonText } from '../../../src/shared/design-json.ts';
import { LOOK_FRAMES_MAX, LOOK_SELECTOR_MAX } from '../../../src/shared/limits.ts';
import {
  createNamer,
  LOOK_WALL_ID_SENTENCE,
  LOOK_OPTIONS_FOR_VIEWS,
  LOOK_TOO_MANY_TARGETS,
  NO_LOOK_OPTIONS,
  noScreenSentence,
  parseDesignWhat,
  parseFramesValue,
  parseFromValue,
  parseSelectorValue,
  parseSystemWhat,
  parseWidthValue,
  planDesignLook,
  reduceName,
  type DesignWhat,
  type LookOptions,
} from '../../../src/service/look/targets.ts';
import type { DesignJson } from '../../../src/shared/types.ts';

const design = (json: Record<string, unknown>): DesignJson =>
  parseDesignJsonText(JSON.stringify(json), { fallbackTitle: 'shop', fallbackTime: '2026-12-01T00:00:00.000Z' }).design;

const VIEWPORTS = [
  { id: 'laptop', label: 'Laptop', width: 1280, height: 800 },
  { id: 'phone', label: 'Phone', width: 390, height: 844 },
];

const canvas = design({
  kind: 'canvas',
  viewports: VIEWPORTS,
  screens: [
    { id: 'home', title: 'Home', file: 'screens/home.html', row: 'Plans' },
    { id: 'pricing', title: 'Pricing', file: 'screens/pricing.html', row: 'Plans' },
    { id: 'cart', title: 'Cart', file: 'screens/cart.html', flow: 'Checkout', viewports: ['phone'] },
    { id: 'pay', title: 'Pay', file: 'screens/pay.html', flow: 'Checkout', viewports: ['phone'] },
  ],
});
const page = design({ kind: 'page', viewports: VIEWPORTS });

const whats = (...texts: string[]): DesignWhat[] =>
  texts.map((text) => {
    const parsed = parseDesignWhat(text);
    if ('error' in parsed) throw new Error(parsed.error);
    return parsed;
  });

const plan = (on: DesignJson, targets: DesignWhat[], options: Partial<LookOptions> = {}, open: { slug: string; screen: string | null; viewport: string | null } | null = null) =>
  planDesignLook({ slug: 'shop', design: on, targets, options: { ...NO_LOOK_OPTIONS, ...options }, open });

test('the target grammar: words, marks, screen ids, and the refusals', () => {
  assert.deepEqual(parseDesignWhat('wall'), { kind: 'wall' });
  assert.deepEqual(parseDesignWhat('open'), { kind: 'open' });
  assert.deepEqual(parseDesignWhat('page'), { kind: 'page' });
  assert.deepEqual(parseDesignWhat('home'), { kind: 'screen', id: 'home' });
  assert.deepEqual(parseDesignWhat('screen:wall'), { kind: 'screen', id: 'wall' });
  assert.deepEqual(parseDesignWhat('row:Plans, monthly'), { kind: 'mark', mark: 'row', name: 'Plans, monthly' });
  assert.deepEqual(parseDesignWhat('flow:Checkout'), { kind: 'mark', mark: 'flow', name: 'Checkout' });
  assert.deepEqual(parseDesignWhat('wall:main'), { kind: 'wall', id: 'main' });
  assert.deepEqual(parseDesignWhat('wall:../x'), { error: LOOK_WALL_ID_SENTENCE });
  assert.deepEqual(parseDesignWhat('wall:'), { error: LOOK_WALL_ID_SENTENCE });
  assert.ok('error' in parseDesignWhat('row:'));
  assert.ok('error' in parseDesignWhat('row:a\nb'));
  assert.ok('error' in parseDesignWhat('../etc'));
  assert.ok('error' in parseDesignWhat('Home Page'));
});

test('system targets: an area, an entry in an area, or screen:<id>', () => {
  assert.deepEqual(parseSystemWhat('components'), { kind: 'area', area: 'components' });
  assert.deepEqual(parseSystemWhat('components/button'), { kind: 'entry', area: 'components', id: 'button' });
  assert.deepEqual(parseSystemWhat('screen:home'), { kind: 'screen', id: 'home' });
  for (const bad of ['tokens', 'components/', 'nope/button', 'components/../x', 'screen:', 'screen:A B']) assert.ok('error' in parseSystemWhat(bad), bad);
});

test('option values: width 320 to 1,920, from 0 or more, frames up to six of 0 to 10,000 ms, a selector of one short line', () => {
  assert.equal(parseWidthValue('320'), 320);
  assert.equal(parseWidthValue(1920), 1920);
  for (const bad of ['319', '1921', '12.5', '-400', 'wide', 100]) assert.equal(parseWidthValue(bad), null, String(bad));
  assert.equal(parseFromValue('0'), 0);
  assert.equal(parseFromValue('-1'), null);
  assert.deepEqual(parseFramesValue('0,300, 600'), [0, 300, 600]);
  assert.deepEqual(parseFramesValue([0, 10_000]), [0, 10_000]);
  assert.equal(parseFramesValue('0,10001'), null);
  assert.equal(parseFramesValue('-1'), null);
  assert.equal(parseFramesValue(Array.from({ length: LOOK_FRAMES_MAX + 1 }, (_, index) => index)), null);
  assert.deepEqual(parseFramesValue(Array.from({ length: LOOK_FRAMES_MAX }, (_, index) => index)), [0, 1, 2, 3, 4, 5]);
  assert.equal(parseSelectorValue('.pay-btn'), '.pay-btn');
  assert.equal(parseSelectorValue("'); alert(1); ('"), "'); alert(1); ('", 'any one line is text; the browser decides if it is a selector');
  assert.equal(parseSelectorValue('a'.repeat(LOOK_SELECTOR_MAX)), 'a'.repeat(LOOK_SELECTOR_MAX));
  assert.equal(parseSelectorValue('a'.repeat(LOOK_SELECTOR_MAX + 1)), null);
  assert.equal(parseSelectorValue('a\nb'), null);
  assert.equal(parseSelectorValue('a b'), null);
  assert.equal(parseSelectorValue(' '), null);
});

test('the default target is the page for a page and the wall for a canvas', () => {
  const onPage = plan(page, []);
  assert.ok(onPage.ok);
  assert.deepEqual(onPage.jobs.map((job) => (job.kind === 'view' ? `${job.target}@${job.viewport.id}` : job.kind)), ['page@laptop', 'page@phone']);
  const onCanvas = plan(canvas, []);
  assert.ok(onCanvas.ok);
  assert.deepEqual(onCanvas.jobs, [{ kind: 'wall' }]);
});

test('a screen is drawn at each of its viewports, or at --size; --width replaces the width and keeps the height', () => {
  const both = plan(canvas, whats('home'));
  assert.ok(both.ok);
  assert.deepEqual(both.jobs.map((job) => (job.kind === 'view' ? job.viewport.id : '')), ['laptop', 'phone']);
  const sized = plan(canvas, whats('home'), { size: 'phone', width: 600 });
  assert.ok(sized.ok);
  const [job] = sized.jobs;
  assert.ok(job?.kind === 'view');
  assert.deepEqual([job.viewport.id, job.viewport.width, job.viewport.height], ['phone', 600, 844]);
  const notShown = plan(canvas, whats('cart'), { size: 'laptop' });
  assert.deepEqual(notShown, { ok: false, message: 'cart isn\'t shown at laptop. Its viewports: phone.' });
});

test('an unknown screen refuses the call with the screens it has, at most twenty named', () => {
  assert.deepEqual(plan(canvas, whats('hom')), { ok: false, message: 'No screen "hom". Screens: home, pricing, cart, pay.' });
  const many = Array.from({ length: 23 }, (_, index) => `s${index + 1}`);
  assert.equal(noScreenSentence('x', many), `No screen "x". Screens: ${many.slice(0, 20).join(', ')} and 3 more.`);
  assert.deepEqual(plan(canvas, whats('home'), { size: 'tablet' }), { ok: false, message: 'No viewport "tablet". Viewports: laptop, phone.' });
});

test('more than four targets is refused with the cap sentence', () => {
  assert.deepEqual(plan(canvas, whats('home', 'pricing', 'cart', 'pay', 'wall')), { ok: false, message: LOOK_TOO_MANY_TARGETS });
  assert.equal(LOOK_TOO_MANY_TARGETS, 'Look at up to 4 targets at a time.');
});

test('a row or flow resolves by its exact name to its boards at a viewport they share', () => {
  const flow = plan(canvas, whats('flow:Checkout', 'row:Plans'));
  assert.ok(flow.ok);
  assert.deepEqual(
    flow.jobs.map((job) => (job.kind === 'row' ? [job.mark, job.name, job.viewport.id, job.members.map((member) => member.id)] : null)),
    [
      ['flow', 'Checkout', 'phone', ['cart', 'pay']],
      ['row', 'Plans', 'laptop', ['home', 'pricing']],
    ],
  );
  assert.deepEqual(plan(canvas, whats('row:plans')), { ok: false, message: 'No row "plans". Rows: "Plans".' });
});

test('view options on a row, flow or wall alone are refused; mixed with a screen they are a note', () => {
  assert.deepEqual(plan(canvas, whats('wall'), { from: 100 }), { ok: false, message: LOOK_OPTIONS_FOR_VIEWS });
  const mixed = plan(canvas, whats('home', 'wall'), { element: '.x' });
  assert.ok(mixed.ok);
  assert.deepEqual(mixed.notes, [LOOK_OPTIONS_FOR_VIEWS]);
});

test('open: what the user has open, else a sentence', () => {
  assert.deepEqual(plan(canvas, whats('open')), { ok: false, message: "The user doesn't have shop open now. Name what to look at instead." });
  assert.deepEqual(plan(canvas, whats('open'), {}, { slug: 'other', screen: 'home', viewport: null }), { ok: false, message: "The user doesn't have shop open now. Name what to look at instead." });
  const screen = plan(canvas, whats('open'), {}, { slug: 'shop', screen: 'pricing', viewport: 'phone' });
  assert.ok(screen.ok);
  assert.deepEqual(screen.jobs.map((job) => (job.kind === 'view' ? `${job.target}@${job.viewport.id}` : job.kind)), ['pricing@phone']);
  const wall = plan(canvas, whats('open'), {}, { slug: 'shop', screen: null, viewport: null });
  assert.ok(wall.ok);
  assert.deepEqual(wall.jobs, [{ kind: 'wall' }]);
});

test('wall:<id> pictures one wall of the canvas, by id; an unknown wall is refused naming the walls', () => {
  const walled = { ...canvas, walls: [{ id: 'site', name: 'Site' }, { id: 'admin', name: 'Admin' }] } as DesignJson;
  const one = plan(walled, whats('wall:admin', 'wall', 'wall:admin'));
  assert.ok(one.ok);
  assert.deepEqual(one.jobs, [{ kind: 'wall', id: 'admin' }, { kind: 'wall' }], 'repeats dropped, the first wall stays its own target');
  assert.deepEqual(plan(walled, whats('wall:shop')), { ok: false, message: 'No wall "shop". Walls: site, admin.' });
  assert.deepEqual(plan(canvas, whats('wall:main')).ok, true, 'a canvas without walls has the one wall main');
  assert.deepEqual(plan(page, whats('wall:main')), { ok: false, message: 'A page has no wall. Use page or open.' });
});

test('page targets: a page has no screens, rows or wall', () => {
  assert.deepEqual(plan(page, whats('home')), { ok: false, message: '"home" isn\'t a look target for a page. Use page or open.' });
  assert.deepEqual(plan(page, whats('wall')), { ok: false, message: 'A page has no wall. Use page or open.' });
  assert.deepEqual(plan(page, whats('flow:x')), { ok: false, message: 'A page has no flows. Use page or open.' });
});

test('file names: lower-case ASCII, hyphens, at most 40 a part, a counter on a clash', () => {
  assert.equal(reduceName('Plans & Prices: Monthly / Yearly'), 'plans-prices-monthly-yearly');
  assert.equal(reduceName('../../etc/passwd'), 'etc-passwd');
  assert.equal(reduceName('Café'), 'cafe');
  assert.equal(reduceName('日本'), 'x');
  assert.equal(reduceName('a'.repeat(60)).length, 40);
  const name = createNamer();
  assert.equal(name(['row', 'Plans!', 'laptop']), 'row-plans-laptop.png');
  assert.equal(name(['row', 'plans?', 'laptop']), 'row-plans-laptop-2.png');
  assert.equal(name(['ROW', 'PLANS', 'laptop']), 'row-plans-laptop-3.png');
});
