// The bridge's Properties panel answers (documentation/specs/phase-4-library-and-canvas-technical.md
// AD-H3, AD-H4; §Q row `bridge inspect`): the report names the element as the service will look for
// it, stays under the page's 64 KiB cap by dropping rules, and the page drops one that is over it;
// a forged report or preview carries nothing the service writes; the preview is transient and Esc
// leaves the element exactly as the design made it. Mutation named in §Q: drop the size trim (the
// "many rules" row goes red, the report no longer fits the page's check).

import assert from 'node:assert/strict';
import { describe, test } from 'node:test';

import { alphaOf, createStylePreview, inspectReportOf, type InspectEnv, type PreviewElement, type SheetRule } from '../../src/guest/bridge/inspect.ts';
import { INSPECT_BACKDROP_MAX, INSPECT_RECT_MAX, parseFrameMessage, parsePageMessage, type InspectReport } from '../../src/shared/bridge-protocol.ts';
import { INSPECT_COMPUTED_MAX, INSPECT_MATCHES_MAX, INSPECT_MESSAGE_MAX_BYTES, INSPECT_RULES_MAX } from '../../src/shared/limits.ts';
import { cleanInspectReport, INSPECT_PROPS } from '../../src/shared/style-edit.ts';
import { fakeDocument, h, type FakeElement } from './fake-dom.ts';

const envelope = { dc: 1, artboardId: 'home@laptop', nonce: 'n0nce' } as const;

const envOf = (rules: SheetRule[], overrides: Partial<InspectEnv<FakeElement>> = {}): InspectEnv<FakeElement> => ({
  computed: (_element, prop) => (prop === 'color' ? 'rgb(0, 0, 0)' : prop === 'position' ? 'static' : ''),
  parentDisplay: () => 'flex',
  rules: () => rules,
  matches: (element, selector) => selector === '*' || selector === element.tagName.toLowerCase() || selector === `.${element.getAttribute('class') ?? ''}`,
  count: () => 3,
  media: () => null,
  parent: (element) => element.parentElement,
  rect: () => ({ x: 10, y: 20, w: 300, h: 40 }),
  pseudo: () => '',
  stacksAt: () => null,
  viewBox: () => ({ x: 10, y: 20, w: 300, h: 40 }),
  viewport: () => ({ w: 1280, h: 800 }),
  isPicture: () => false,
  layoutSize: () => null,
  ...overrides,
});

const lead = (): FakeElement => {
  const element = h('p', { class: 'lead' }, 'Every Friday');
  fakeDocument(h('body', {}, h('main', {}, h('h1', {}, 'Fish'), element)));
  return element;
};

const asMessage = (report: InspectReport | null): unknown => ({ ...envelope, type: 'inspect-result', x: 10, y: 20, report });

describe('inspectReportOf', () => {
  test('names the element, reads every inspected property, and keeps only rules that match', () => {
    const element = lead();
    const report = inspectReportOf(
      element,
      envOf([
        { selectorText: 'p', cssText: 'color: navy;', src: 'css/site.css' },
        { selectorText: 'h1', cssText: 'font-size: 2rem;', src: null },
        { selectorText: '.lead', cssText: 'font-weight: 600;', src: null },
        { selectorText: '', cssText: 'x', src: null },
      ]),
      'margin: 0',
    );
    assert.ok(report);
    assert.deepEqual(report.target, { steps: [{ tag: 'main', nth: 0, of: 1, children: 1 }, { tag: 'p', nth: 0, of: 1, children: 2 }], id: null, className: 'lead', textHead: 'Every Friday' });
    assert.equal(report.computed.length, Math.min(INSPECT_PROPS.length, INSPECT_COMPUTED_MAX));
    assert.deepEqual(report.computed.find(([prop]) => prop === 'color'), ['color', 'rgb(0, 0, 0)']);
    assert.deepEqual(report.rules.map((rule) => [rule.selectorText, rule.src, rule.matches]), [['p', 'css/site.css', 3], ['.lead', null, 3]]);
    assert.equal(report.ownStyle, 'margin: 0');
    assert.deepEqual(report.layout, { parentDisplay: 'flex', position: 'static' });
    assert.notEqual(parseFrameMessage(asMessage(report)), null, 'the page accepts the honest report');
  });

  test('match counts are capped and a long source path is dropped to null', () => {
    const report = inspectReportOf(lead(), envOf([{ selectorText: 'p', cssText: 'color: red', src: `css/${'a'.repeat(3000)}.css` }], { count: () => 1_000_000 }), '');
    assert.ok(report);
    assert.equal(report.rules[0]?.matches, INSPECT_MATCHES_MAX);
    assert.equal(report.rules[0]?.src, null);
  });

  test('many large rules: the report drops its last rules until the message fits the page cap', () => {
    const big = Array.from({ length: INSPECT_RULES_MAX * 2 }, (_, at) => ({ selectorText: 'p', cssText: `--r${at}: ${'x'.repeat(4000)};`, src: 'css/site.css' }));
    const report = inspectReportOf(lead(), envOf(big), 'color: red');
    assert.ok(report);
    assert.ok(report.rules.length > 0 && report.rules.length <= INSPECT_RULES_MAX);
    assert.ok(new TextEncoder().encode(JSON.stringify(asMessage(report))).length <= INSPECT_MESSAGE_MAX_BYTES);
    assert.notEqual(parseFrameMessage(asMessage(report)), null);
  });

  test('an element that cannot be named gives no report', () => {
    const body = h('body', {});
    fakeDocument(body);
    assert.equal(inspectReportOf(body, envOf([]), ''), null);
    const overlay = h('div', { 'data-dc-overlay': '' });
    fakeDocument(h('body', {}, overlay));
    assert.equal(inspectReportOf(overlay, envOf([]), ''), null);
  });

  test('a selector that throws or a sheet past the scan bound does not stop the report', () => {
    const rules: SheetRule[] = [{ selectorText: ':bad(', cssText: 'x', src: null }, { selectorText: 'p', cssText: 'color: red', src: null }];
    const report = inspectReportOf(lead(), envOf(rules, { matches: (element, selector) => (selector === ':bad(' ? false : selector === 'p') }), '');
    assert.deepEqual(report?.rules.map((rule) => rule.selectorText), ['p']);
  });
});

describe('inspectReportOf: the colours behind the element and its box (WP-C5a)', () => {
  /** p (own transparent) in div (transparent) in section (half red) in main (opaque blue) in body (white). */
  const nest = (colours: Record<string, string>) => {
    const p = h('p', { class: 'lead' }, 'On top');
    fakeDocument(h('body', {}, h('main', {}, h('section', {}, h('div', {}, p)))));
    const computed = (element: FakeElement, prop: string): string => (prop === 'background-color' ? (colours[element.tagName.toLowerCase()] ?? '') : '');
    return { p, computed };
  };

  test('own colour first, transparent ancestors skipped, ending at the first opaque one', () => {
    const { p, computed } = nest({ p: 'rgba(0, 0, 0, 0)', div: 'rgba(0, 0, 0, 0)', section: 'rgba(255, 0, 0, 0.5)', main: 'rgb(0, 0, 255)', body: 'rgb(255, 255, 255)' });
    const report = inspectReportOf(p, envOf([], { computed }), '');
    assert.deepEqual(report?.backdrop, ['rgba(0, 0, 0, 0)', 'rgba(255, 0, 0, 0.5)', 'rgb(0, 0, 255)']);
    assert.deepEqual(report?.rect, { x: 10, y: 20, w: 300, h: 40 });
    assert.notEqual(parseFrameMessage(asMessage(report ?? null)), null);
  });

  test('an opaque element is its own backdrop; no opaque ancestor ends at the top; an unreadable value ends it', () => {
    const own = nest({ p: '#123456', main: 'rgb(0, 0, 255)' });
    assert.deepEqual(inspectReportOf(own.p, envOf([], { computed: own.computed }), '')?.backdrop, ['#123456']);
    const none = nest({ p: 'transparent', div: 'rgba(0, 0, 0, 0)', main: 'transparent', section: 'hsl(0 0% 50% / 0.2)', body: 'color(srgb 1 1 1 / 50%)', html: 'rgba(0, 0, 0, 0)' });
    assert.deepEqual(inspectReportOf(none.p, envOf([], { computed: none.computed }), '')?.backdrop, ['transparent', 'hsl(0 0% 50% / 0.2)', 'color(srgb 1 1 1 / 50%)']);
    const gap = nest({ p: 'rgba(0, 0, 0, 0.1)', div: '', main: 'rgb(0, 0, 255)' });
    assert.deepEqual(inspectReportOf(gap.p, envOf([], { computed: gap.computed }), '')?.backdrop, ['rgba(0, 0, 0, 0.1)']);
  });

  /** The same nest with any computed property per tag: { 'background-image': { section: '...' } }. */
  const nestProps = (props: Record<string, Record<string, string>>) => {
    const p = h('p', { class: 'lead' }, 'On top');
    fakeDocument(h('body', {}, h('main', {}, h('section', {}, h('div', {}, p)))));
    const computed = (element: FakeElement, prop: string): string => props[prop]?.[element.tagName.toLowerCase()] ?? '';
    return { p, computed };
  };
  const flagOf = (props: Record<string, Record<string, string>>) => {
    const { p, computed } = nestProps(props);
    return inspectReportOf(p, envOf([], { computed }), '')?.backdropImage;
  };
  const OPAQUE_MAIN = { 'background-color': { p: 'rgba(0, 0, 0, 0)', div: 'rgba(0, 0, 0, 0)', section: 'rgba(0, 0, 0, 0)', main: 'rgb(0, 0, 255)' } };

  test('backdropImage: a gradient on a parent, a picture on a grandparent, on the opaque one itself', () => {
    assert.equal(flagOf({ ...OPAQUE_MAIN, 'background-image': { div: 'linear-gradient(rgb(17, 17, 17), rgb(0, 0, 0))' } }), true);
    assert.equal(flagOf({ ...OPAQUE_MAIN, 'background-image': { section: 'url("https://example.com/x.png")' } }), true);
    assert.equal(flagOf({ ...OPAQUE_MAIN, 'background-image': { main: 'image-set(url("a.png") 1x)' } }), true);
  });

  test('backdropImage: none anywhere, or an image only past the first opaque colour, is no flag', () => {
    assert.equal(flagOf({ ...OPAQUE_MAIN, 'background-image': { p: 'none', div: 'none', section: 'none', main: 'none' } }), false);
    assert.equal(flagOf({ ...OPAQUE_MAIN, 'background-image': { body: 'linear-gradient(red, blue)' } }), false);
    // An opaque part over a parent with a picture: the part's own colour is what the text sits on.
    assert.equal(flagOf({ 'background-color': { p: 'rgb(255, 255, 255)' }, 'background-image': { div: 'url("x.png")' } }), false);
  });

  test('backdropImage: with nothing opaque the body and the page count too', () => {
    assert.equal(flagOf({ 'background-image': { body: 'linear-gradient(red, blue)' } }), true);
    assert.equal(flagOf({ 'background-image': { html: 'url("bg.png")' } }), true);
  });

  test('backdropImage: a blend mode or text clipped to a background on the way is no plain colour either', () => {
    assert.equal(flagOf({ ...OPAQUE_MAIN, 'mix-blend-mode': { p: 'difference' } }), true);
    assert.equal(flagOf({ ...OPAQUE_MAIN, 'mix-blend-mode': { section: 'multiply' } }), true);
    assert.equal(flagOf({ ...OPAQUE_MAIN, 'mix-blend-mode': { p: 'normal', div: 'normal' } }), false);
    assert.equal(flagOf({ ...OPAQUE_MAIN, 'background-clip': { div: 'text' } }), true);
    assert.equal(flagOf({ ...OPAQUE_MAIN, '-webkit-background-clip': { p: 'text' } }), true);
    assert.equal(flagOf({ ...OPAQUE_MAIN, 'background-clip': { p: 'border-box' } }), false);
  });

  test(`at most ${INSPECT_BACKDROP_MAX} colours however deep the stack`, () => {
    let inner = h('p', {}, 'deep');
    const p = inner;
    for (let at = 0; at < 40; at += 1) inner = h('div', {}, inner);
    fakeDocument(h('body', {}, inner));
    const report = inspectReportOf(p, envOf([], { computed: (_element, prop) => (prop === 'background-color' ? 'rgba(0, 0, 0, 0.01)' : '') }), '');
    assert.equal(report?.backdrop?.length, INSPECT_BACKDROP_MAX);
  });

  test('alphaOf reads the forms a browser computes', () => {
    const rows: [string, number | null][] = [
      ['transparent', 0], ['rgb(1, 2, 3)', 1], ['rgba(1, 2, 3, 0.25)', 0.25], ['rgb(1 2 3 / 40%)', 0.4], ['rgba(1, 2, 3, 1)', 1],
      ['#abc', 1], ['#abcd', 0xdd / 255], ['#aabbcc80', 0x80 / 255], ['white', 1], ['currentcolor', null],
      ['oklch(0.5 0.1 20)', 1], ['oklch(0.5 0.1 20 / 0.5)', 0.5], ['color(srgb 1 0 0)', 1], ['color(display-p3 1 0 0 / none)', 0],
      ['rgb(1, 2)', null], ['url(x)', null], ['', null], ['rgba(1, 2, 3, x)', null],
    ];
    for (const [colour, alpha] of rows) {
      const got = alphaOf(colour);
      if (alpha === null) assert.equal(got, null, colour);
      else assert.ok(got !== null && Math.abs(got - alpha) < 1e-9, `${colour}: ${got}`);
    }
  });

  test('a box the page would refuse is left out, never sent broken', () => {
    for (const rect of [{ x: Number.NaN, y: 0, w: 1, h: 1 }, { x: 0, y: Number.POSITIVE_INFINITY, w: 1, h: 1 }, { x: 0, y: 0, w: -1, h: 1 }, { x: INSPECT_RECT_MAX + 1, y: 0, w: 1, h: 1 }]) {
      const report = inspectReportOf(lead(), envOf([], { rect: () => rect }), '');
      assert.ok(report);
      assert.equal(report.rect, undefined, JSON.stringify(rect));
      assert.notEqual(parseFrameMessage(asMessage(report)), null);
    }
  });
});


describe('notPlainOf: what the colours alone can\u2019t say (WP-C5a audit)', () => {
  /**
   * html > body > main#main (opaque blue) > section#sec > div#wrap > p#part > span#kid, beside div#under, img#pic and
   * div#over in main. `styles` and `pseudo` are keyed by id (or tag); the stack at every point is `stack` (top first).
   */
  type Styles = Record<string, Record<string, string>>;
  const DEFAULTS: Record<string, string> = {
    'background-color': 'rgba(0, 0, 0, 0)',
    'background-image': 'none',
    'border-image-source': 'none',
    'box-shadow': 'none',
    opacity: '1',
    filter: 'none',
    'backdrop-filter': 'none',
    'mask-image': 'none',
    '-webkit-mask-image': 'none',
    'mix-blend-mode': 'normal',
    'background-clip': 'border-box',
    '-webkit-background-clip': 'border-box',
    color: 'rgb(0, 0, 0)',
    '-webkit-text-fill-color': 'rgb(0, 0, 0)',
    '-webkit-text-stroke-width': '0px',
    'text-shadow': 'none',
    transform: 'none',
    rotate: 'none',
    scale: 'none',
    zoom: '1',
    'offset-path': 'none',
  };
  const keyOf = (element: FakeElement): string => element.getAttribute('id') ?? element.tagName.toLowerCase();
  const CHAIN = ['part', 'wrap', 'sec', 'main', 'body', 'html'];
  const world = (opts: {
    styles?: Styles;
    pseudo?: Record<string, Styles>;
    stack?: string[] | null;
    view?: { x: number; y: number; w: number; h: number };
    pictures?: string[];
    layout?: { w: number; h: number } | null;
  } = {}) => {
    const part = h('p', { id: 'part' }, 'On top', h('span', { id: 'kid' }, 'inside'));
    fakeDocument(
      h('body', {}, h('main', { id: 'main' }, h('section', { id: 'sec' }, h('div', { id: 'wrap' }, part)), h('div', { id: 'under' }), h('img', { id: 'pic' }), h('div', { id: 'over', 'data-dc-overlay': '' }))),
    );
    const all = new Map<string, FakeElement>();
    const walk = (element: FakeElement): void => {
      all.set(keyOf(element), element);
      for (const child of Array.from(element.children)) walk(child);
    };
    let top: FakeElement = part;
    while (top.parentElement !== null) top = top.parentElement;
    walk(top);
    const styleOf = (element: FakeElement, prop: string, table: Styles | undefined): string =>
      table?.[keyOf(element)]?.[prop] ?? (table === opts.styles ? (keyOf(element) === 'main' && prop === 'background-color' ? 'rgb(0, 0, 255)' : (DEFAULTS[prop] ?? '')) : prop === 'content' ? 'none' : (DEFAULTS[prop] ?? ''));
    const stack = opts.stack === undefined ? CHAIN : opts.stack;
    const env = envOf([], {
      computed: (element, prop) => styleOf(element, prop, opts.styles),
      matches: (element, selector) => selector === '[data-dc-overlay]' && element.getAttribute('data-dc-overlay') !== null,
      pseudo: (element, which, prop) => styleOf(element, prop, opts.pseudo?.[which] ?? {}),
      stacksAt: (points) => (stack === null ? null : points.map(() => stack.map((id) => all.get(id)).filter((one): one is FakeElement => one !== undefined))),
      viewBox: () => opts.view ?? { x: 100, y: 100, w: 300, h: 40 },
      viewport: () => ({ w: 1280, h: 800 }),
      isPicture: (element) => (opts.pictures ?? ['pic']).includes(keyOf(element)),
      layoutSize: () => (opts.layout === undefined ? { w: 300, h: 40 } : opts.layout),
    });
    return inspectReportOf(part, env, '');
  };
  const flag = (opts: Parameters<typeof world>[0] = {}): boolean | undefined => world(opts)?.backdropImage;

  test('plain colours only: measured', () => {
    assert.equal(flag(), false);
    assert.equal(flag({ styles: { wrap: { opacity: '1' }, body: { opacity: '1' } } }), false, 'opacity 1 around it');
    assert.equal(flag({ styles: { sec: { 'box-shadow': 'rgba(0, 0, 0, 0.2) 0px 4px 12px 0px' } } }), false, 'an outer shadow paints outside the box');
  });

  test('(a) a pseudo-element layer on the part or around it, up to the first opaque one', () => {
    const before = (id: string, styles: Record<string, string>) => ({ pseudo: { '::before': { [id]: { content: '""', ...styles } } } });
    assert.equal(flag(before('sec', { 'background-color': 'rgba(0, 0, 0, 0.6)', width: '785px', height: '200px' })), true, 'a dark overlay on the hero');
    assert.equal(flag(before('main', { 'background-color': 'rgb(0, 0, 0)' })), true, 'on the opaque one itself, over its colour');
    assert.equal(flag(before('wrap', { 'background-image': 'linear-gradient(red, blue)' })), true);
    assert.equal(flag(before('part', { 'box-shadow': 'rgb(0, 0, 0) 0px 0px 0px 100px inset' })), true);
    assert.equal(flag({ pseudo: { '::after': { sec: { content: 'url("x.png")' } } } }), true, 'a picture as its content');
    assert.equal(flag({ pseudo: { '::first-line': { part: { 'background-color': 'rgb(0, 0, 200)' } } } }), true);
    assert.equal(flag({ pseudo: { '::first-letter': { wrap: { 'background-image': 'url("x.png")' } } } }), true);
    // Not layers: no pseudo at all, one with nothing painted, a thin line (an underline), one past the opaque colour.
    assert.equal(flag(before('sec', {})), false, "content: '' and no background");
    assert.equal(flag({ pseudo: { '::before': { sec: { content: 'none', 'background-color': 'rgb(0, 0, 0)' } } } }), false, 'content none: no pseudo');
    assert.equal(flag(before('part', { 'background-color': 'rgb(255, 0, 0)', width: '120px', height: '2px' })), false, 'a 2 px underline');
    assert.equal(flag(before('body', { 'background-color': 'rgb(0, 0, 0)' })), false, 'behind the opaque main');
  });

  test('(b) an element stacked under the part that is not around it, or over it, at any of the points', () => {
    const under = (styles: Record<string, string>) => flag({ stack: ['part', 'wrap', 'under', 'sec', 'main', 'body', 'html'], styles: { under: styles } });
    assert.equal(under({ 'background-color': 'rgb(0, 0, 0)' }), true, 'a dark block placed behind the text');
    assert.equal(under({ 'background-image': 'url("x.png")' }), true);
    assert.equal(under({ 'box-shadow': 'rgb(0, 0, 0) 0px 0px 40px 0px' }), true);
    assert.equal(under({}), false, 'a see-through block changes nothing');
    assert.equal(flag({ stack: ['part', 'pic', 'wrap', 'main', 'body', 'html'] }), true, 'a picture under it');
    assert.equal(flag({ stack: ['part', 'wrap', 'sec', 'main', 'under', 'body', 'html'], styles: { under: { 'background-color': 'rgb(0, 0, 0)' } } }), false, 'under the opaque main: hidden');
    assert.equal(flag({ stack: ['under', 'part', 'wrap', 'sec', 'main', 'body', 'html'], styles: { under: { 'background-color': 'rgba(0, 0, 0, 0.3)' } } }), true, 'a tint over the text');
    assert.equal(flag({ stack: ['kid', 'pic', 'part', 'wrap', 'sec', 'main', 'body', 'html'], pictures: ['kid', 'pic'] }), true, 'a picture over it that is not its own');
    assert.equal(flag({ stack: ['kid', 'part', 'wrap', 'sec', 'main', 'body', 'html'], pictures: ['kid'] }), false, 'its own picture child');
    assert.equal(flag({ stack: ['over', 'part', 'wrap', 'sec', 'main', 'body', 'html'], styles: { over: { 'background-color': 'rgb(0, 0, 0)' } } }), false, 'the frame’s own overlay');
    assert.equal(flag({ stack: ['part', 'wrap', 'under', 'sec', 'main', 'body', 'html'], pseudo: { '::before': { under: { content: '""', 'background-color': 'rgb(0, 0, 0)' } } } }), true, 'a sibling’s pseudo layer under it');
    // Nothing to look at: not on screen, or the part is under none of the points. A browser that can't say: not flagged.
    assert.equal(flag({ view: { x: 2000, y: 100, w: 300, h: 40 } }), true, 'off screen');
    assert.equal(flag({ stack: ['wrap', 'sec', 'main', 'body', 'html'] }), true, 'never found under a point');
    assert.equal(flag({ stack: null }), false);
  });

  test('(c) an effect on the part or anything around it, to the top of the page', () => {
    const on = (id: string, prop: string, value: string) => flag({ styles: { [id]: { [prop]: value } } });
    assert.equal(on('body', 'opacity', '0.5'), true, 'opacity below 1 past the opaque colour too');
    assert.equal(on('wrap', 'filter', 'invert(1)'), true);
    assert.equal(on('html', 'filter', 'grayscale(1)'), true);
    assert.equal(on('sec', 'backdrop-filter', 'blur(4px)'), true);
    assert.equal(on('part', 'mask-image', 'linear-gradient(black, transparent)'), true);
    assert.equal(on('sec', '-webkit-mask-image', 'url("m.png")'), true);
    assert.equal(on('body', 'mix-blend-mode', 'multiply'), true);
    assert.equal(on('wrap', 'background-clip', 'text'), true);
    assert.equal(on('sec', 'border-image-source', 'linear-gradient(red, blue)'), true, 'a border image can fill the middle');
    assert.equal(on('sec', 'box-shadow', 'rgba(0, 0, 0, 0.5) 0px 0px 0px 1000px inset'), true, 'an inset shadow paints over the fill');
    assert.equal(on('part', 'text-shadow', 'rgb(0, 0, 0) 0px 1px 2px'), true);
    assert.equal(on('part', '-webkit-text-stroke-width', '1px'), true);
    assert.equal(on('part', '-webkit-text-fill-color', 'rgb(255, 0, 0)'), true, 'drawn in another colour than its color');
    assert.equal(flag({ styles: { part: { color: 'rgba(0, 0, 0, 0)', '-webkit-text-fill-color': 'rgba(0, 0, 0, 0)' } } }), true, 'color: transparent');
    assert.equal(world({ pictures: ['part'] })?.backdropImage, true, 'the part is a picture: its colour is not what shows');
  });

  test('the size before any transform, and whether it or one around it is transformed', () => {
    const t = (id: string, prop: string, value: string) => world({ styles: { [id]: { [prop]: value } } })?.transformed;
    assert.deepEqual(world()?.layoutSize, { w: 300, h: 40 });
    assert.equal('layoutSize' in (world({ layout: null }) ?? {}), false, 'none for an element without one');
    assert.equal('layoutSize' in (world({ layout: { w: Number.NaN, h: 4 } }) ?? {}), false, 'never a number that is not finite');
    assert.equal(world()?.transformed, false);
    assert.equal(t('part', 'transform', 'matrix(1, 0, 0, 1, 40, -12)'), false, 'a translation alone');
    assert.equal(t('part', 'transform', 'matrix3d(1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 5, 6, 7, 1)'), false, 'a 3D translation alone');
    assert.equal(t('part', 'rotate', '0deg'), false);
    assert.equal(t('part', 'scale', '1'), false);
    assert.equal(t('part', 'rotate', '90deg'), true);
    assert.equal(t('wrap', 'rotate', '180deg'), true, 'turned half round, around it');
    assert.equal(t('part', 'scale', '-1 1'), true, 'a flip');
    assert.equal(t('sec', 'scale', '1.5'), true);
    assert.equal(t('main', 'transform', 'matrix(0, 1, -1, 0, 0, 0)'), true);
    assert.equal(t('body', 'transform', 'matrix3d(1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, -0.002, 0, 0, 0, 1)'), true, 'perspective');
    assert.equal(t('wrap', 'zoom', '1.5'), true);
    assert.equal(t('part', 'offset-path', 'path("M 0 0 L 100 100")'), true);
  });
});

describe('the page side of inspect-result: forged and oversized reports', () => {
  test('a report over 64 KiB is dropped by the page, even when every field is within its own cap', () => {
    const element = lead();
    const report = inspectReportOf(element, envOf([]), '');
    assert.ok(report);
    const padded: InspectReport = {
      ...report,
      rules: Array.from({ length: INSPECT_RULES_MAX }, () => ({ selectorText: 'p', declarations: 'x'.repeat(2000), src: null, matches: 1 })),
    };
    assert.ok(new TextEncoder().encode(JSON.stringify(asMessage(padded))).length > INSPECT_MESSAGE_MAX_BYTES);
    assert.equal(parseFrameMessage(asMessage(padded)), null);
  });

  test('a forged report has no field the service writes from: its target is only a request, checked against the file', () => {
    const forged = {
      target: { steps: [{ tag: 'p', nth: 0, of: 1, children: 1 }], id: null, className: '', textHead: '' },
      computed: [['color', 'red']],
      rules: [{ selectorText: 'p', declarations: 'color: red', src: '../../outside.css', matches: 1 }],
      ownStyle: 'color: red',
      layout: { parentDisplay: '', position: '' },
      media: null,
    };
    const parsed = parseFrameMessage(asMessage(forged as InspectReport));
    assert.ok(parsed && parsed.type === 'inspect-result' && parsed.report);
    // The page's shape check is loose on tag names (a tag like "../p" passes it); the service's
    // parseEditRequest checks ELEMENT_TAG_PATTERN before it looks at the file (test/service/core/edits-style.test.ts).
    const clean = cleanInspectReport(parsed.report);
    assert.equal(clean.rules[0]?.src, null, 'a source that climbs out is never offered as a file to edit');
    for (const bad of [
      { ...forged, target: { ...forged.target, steps: [{ tag: 'p', nth: -1, of: 1, children: 1 }] } },
      { ...forged, target: { ...forged.target, steps: [{ tag: 'p', nth: 0 }] } },
      { ...forged, target: { ...forged.target, steps: [{ tag: 'p', nth: 1, of: 1, children: 1 }] } },
      { ...forged, target: { ...forged.target, steps: [{ tag: 'p', nth: 0, of: 2, children: 1 }] } },
      { ...forged, computed: [['Color;', 'red']] },
      { ...forged, rules: [{ ...forged.rules[0], matches: -1 }] },
      { ...forged, media: { tag: 'script', source: 'file', width: 1, height: 1 } },
      { ...forged, extra: 'x'.repeat(70_000) },
      // WP-C5a: the backdrop's shape and the box's bounds.
      { ...forged, backdrop: 'red' },
      { ...forged, backdrop: Array.from({ length: INSPECT_BACKDROP_MAX + 1 }, () => 'red') },
      { ...forged, backdrop: ['x'.repeat(201)] },
      { ...forged, backdrop: [1] },
      { ...forged, rect: { x: Number.NaN, y: 0, w: 1, h: 1 } },
      { ...forged, rect: { x: 0, y: 0, w: Number.POSITIVE_INFINITY, h: 1 } },
      { ...forged, rect: { x: 0, y: 0, w: -1, h: 1 } },
      { ...forged, rect: { x: 0, y: 0, w: 1, h: -0.5 } },
      { ...forged, rect: { x: -(INSPECT_RECT_MAX + 1), y: 0, w: 1, h: 1 } },
      { ...forged, rect: { x: 0, y: 0, w: 1, h: 2e6 } },
      { ...forged, rect: { x: 0, y: 0, w: 1 } },
      { ...forged, rect: null },
    ]) {
      assert.equal(parseFrameMessage(asMessage(bad as InspectReport)), null, JSON.stringify(bad).slice(0, 100));
    }
  });

  test('a forged backdrop keeps only colour syntax: anything else is dropped whole; a box within bounds is kept as numbers', () => {
    const hostile = ['url(https://evil.example/x.png)', 'red; } body { background: url(x)', 'expression(alert(1))', 'var(--x)', '<img src=x>', 'rgb(1, 2, 3) url(x)', 'rgb(1, 2, calc(3))', 'linear-gradient(red, blue)', '\u202ered', 'rgb(1,2,3);'];
    const forged = {
      target: { steps: [{ tag: 'p', nth: 0, of: 1, children: 1 }], id: null, className: '', textHead: '' },
      computed: [],
      rules: [],
      ownStyle: '',
      layout: { parentDisplay: '', position: '' },
      media: null,
      backdrop: ['rgba(0, 0, 0, 0)', ...hostile, 'oklch(0.7 0.1 200 / 0.5)', 'rgb(255, 255, 255)'],
      rect: { x: -40.5, y: 1e6, w: 0, h: 12.25 },
    };
    const parsed = parseFrameMessage(asMessage(forged as InspectReport));
    assert.ok(parsed && parsed.type === 'inspect-result' && parsed.report);
    const clean = cleanInspectReport(parsed.report);
    assert.deepEqual(clean.backdrop, ['rgba(0, 0, 0, 0)', 'oklch(0.7 0.1 200 / 0.5)', 'rgb(255, 255, 255)']);
    assert.deepEqual(clean.rect, { x: -40.5, y: 1e6, w: 0, h: 12.25 });
    const old = cleanInspectReport({ ...parsed.report, backdrop: undefined, rect: undefined } as InspectReport);
    assert.equal('backdrop' in old || 'rect' in old || 'backdropImage' in old, false, 'a report from an older frame stays without them');
  });

  test('layoutSize and transformed: a real size and a boolean are kept; a bad size refuses the report, anything else is dropped', () => {
    const base = {
      target: { steps: [{ tag: 'p', nth: 0, of: 1, children: 1 }], id: null, className: '', textHead: '' },
      computed: [],
      rules: [],
      ownStyle: '',
      layout: { parentDisplay: '', position: '' },
      media: null,
    };
    const parsed = parseFrameMessage(asMessage({ ...base, layoutSize: { w: 104, h: 19.5 }, transformed: true } as InspectReport));
    assert.ok(parsed && parsed.type === 'inspect-result' && parsed.report);
    const clean = cleanInspectReport(parsed.report);
    assert.deepEqual(clean.layoutSize, { w: 104, h: 19.5 });
    assert.equal(clean.transformed, true);
    for (const bad of [{ w: -1, h: 4 }, { w: '5', h: 4 }, { w: 4 }, { w: INSPECT_RECT_MAX + 1, h: 4 }, 'big', null]) {
      const refused = parseFrameMessage(asMessage({ ...base, layoutSize: bad } as unknown as InspectReport));
      assert.ok(!(refused && refused.type === 'inspect-result' && refused.report), JSON.stringify(bad));
    }
    for (const bad of ['true', 1, null, {}]) {
      const kept = parseFrameMessage(asMessage({ ...base, transformed: bad } as unknown as InspectReport));
      assert.ok(kept && kept.type === 'inspect-result' && kept.report, JSON.stringify(bad));
      assert.equal('transformed' in cleanInspectReport(kept.report), false, JSON.stringify(bad));
    }
  });

  test('backdropImage: a boolean is kept as it is; anything else is dropped, never read as true', () => {
    const base = {
      target: { steps: [{ tag: 'p', nth: 0, of: 1, children: 1 }], id: null, className: '', textHead: '' },
      computed: [],
      rules: [],
      ownStyle: '',
      layout: { parentDisplay: '', position: '' },
      media: null,
    };
    for (const flag of [true, false]) {
      const parsed = parseFrameMessage(asMessage({ ...base, backdropImage: flag } as InspectReport));
      assert.ok(parsed && parsed.type === 'inspect-result' && parsed.report);
      assert.equal(cleanInspectReport(parsed.report).backdropImage, flag);
    }
    for (const bad of ['true', 1, null, {}, ['x']]) {
      const parsed = parseFrameMessage(asMessage({ ...base, backdropImage: bad } as unknown as InspectReport));
      assert.ok(parsed && parsed.type === 'inspect-result' && parsed.report, JSON.stringify(bad));
      assert.equal('backdropImage' in cleanInspectReport(parsed.report), false, JSON.stringify(bad));
    }
  });

  test('preview-style from the page: values checked for shape and count', () => {
    assert.notEqual(parsePageMessage({ ...envelope, type: 'preview-style', decls: [{ prop: 'color', value: 'red' }] }), null);
    assert.notEqual(parsePageMessage({ ...envelope, type: 'preview-style', clear: true }), null);
    assert.equal(parsePageMessage({ ...envelope, type: 'preview-style', clear: true, decls: [] }), null);
    assert.equal(parsePageMessage({ ...envelope, type: 'preview-style', decls: [{ prop: 'color', value: 'red\n}' }] }), null);
    assert.equal(parsePageMessage({ ...envelope, type: 'preview-style', decls: Array.from({ length: 51 }, () => ({ prop: 'color', value: 'red' })) }), null);
  });
});

/**
 * An element's inline style the way a browser keeps it: longhands only, a shorthand set through
 * `setProperty` expands into its longhands (replacing theirs, `!important` dropped), and the `style`
 * attribute is the serialisation. Enough to show a per-property restore losing the design's longhands.
 */
const SHORTHANDS: Record<string, string[]> = {
  margin: ['margin-top', 'margin-right', 'margin-bottom', 'margin-left'],
  background: ['background-color', 'background-image'],
  font: ['font-size', 'font-family', 'font-weight'],
  border: ['border-top-width', 'border-right-width', 'border-bottom-width', 'border-left-width'],
};
const fakeElement = (attribute: string | null): PreviewElement & { attribute: () => string | null } => {
  let decls = new Map<string, string>();
  let present = attribute !== null;
  const read = (text: string): void => {
    decls = new Map();
    for (const part of text.split(';')) {
      const at = part.indexOf(':');
      if (at > 0) decls.set(part.slice(0, at).trim(), part.slice(at + 1).trim());
    }
  };
  if (attribute !== null) read(attribute);
  const serialise = (): string => [...decls].map(([prop, value]) => `${prop}: ${value};`).join(' ');
  return {
    attribute: () => (present ? serialise() : null),
    getAttribute: () => (present ? serialise() : null),
    setAttribute: (_name, value) => {
      present = true;
      read(value);
    },
    removeAttribute: () => {
      present = false;
      decls = new Map();
    },
    style: {
      setProperty: (prop, value) => {
        present = true;
        for (const longhand of SHORTHANDS[prop] ?? [prop]) decls.set(longhand, value);
      },
    },
  };
};

describe('createStylePreview: transient, undone on cancel', () => {
  test('show sets values, a second show starts from the original, clear puts the attribute back exactly', () => {
    const element = fakeElement('color: blue !important; margin-top: 0;');
    const before = element.attribute();
    const preview = createStylePreview();
    preview.select(element);
    assert.equal(preview.show([{ prop: 'color', value: 'red' }, { prop: 'padding', value: '4px' }]), true);
    assert.match(element.attribute() ?? '', /color: red;/);
    assert.equal(preview.active, true);
    preview.show([{ prop: 'margin', value: '8px' }]);
    assert.match(element.attribute() ?? '', /color: blue !important;/, 'the earlier preview was put back first');
    assert.doesNotMatch(element.attribute() ?? '', /padding/);
    preview.clear();
    assert.equal(element.attribute(), before);
    assert.equal(preview.active, false);
  });

  test('a shorthand previewed over the design\'s own longhands: Esc keeps every longhand (QA C5a #2)', () => {
    for (const [own, decl] of [
      ['margin-top: 12px;', { prop: 'margin', value: '4px' }],
      ['background-color: navy;', { prop: 'background', value: 'red' }],
      ['font-size: 18px;', { prop: 'font', value: '12px serif' }],
      ['border-top-width: 3px !important;', { prop: 'border', value: '1px' }],
    ] as const) {
      const element = fakeElement(own);
      const before = element.attribute();
      const preview = createStylePreview();
      preview.select(element);
      assert.equal(preview.show([decl]), true);
      preview.clear();
      assert.equal(element.attribute(), before, own);
      // A new selection puts it back too.
      preview.show([decl]);
      preview.select(null);
      assert.equal(element.attribute(), before, `${own} after a new selection`);
    }
  });

  test('an element with no style attribute has none again after the preview', () => {
    const element = fakeElement(null);
    const preview = createStylePreview();
    preview.select(element);
    preview.show([{ prop: 'color', value: 'red' }]);
    assert.notEqual(element.attribute(), null);
    preview.clear();
    assert.equal(element.attribute(), null);
  });

  test('selecting another element puts the last one back', () => {
    const first = fakeElement(null);
    const second = fakeElement(null);
    const preview = createStylePreview();
    preview.select(first);
    preview.show([{ prop: 'color', value: 'red' }]);
    preview.select(second);
    assert.equal(first.attribute(), null);
    preview.show([{ prop: 'color', value: 'green' }]);
    assert.match(second.attribute() ?? '', /color: green/);
  });

  test('a value the service would refuse shows nothing (the frame checks again)', () => {
    const element = fakeElement(null);
    const preview = createStylePreview();
    preview.select(element);
    for (const value of ['url(https://evil.example/t.png)', 'expression(alert(1))', 'red; } body {', '\\7d']) {
      assert.equal(preview.show([{ prop: 'color', value: 'red' }, { prop: 'background', value }]), false, value);
      assert.equal(element.attribute(), null, value);
    }
    assert.equal(preview.show([{ prop: '-moz-binding', value: 'none' }]), false);
    assert.equal(preview.show([{ prop: 'color', value: 'red' }]), true);
  });

  test('nothing selected: show does nothing', () => {
    const preview = createStylePreview();
    assert.equal(preview.show([{ prop: 'color', value: 'red' }]), false);
    assert.equal(preview.active, false);
  });
});
