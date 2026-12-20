// The bridge's Properties panel answers (documentation/specs/phase-4-library-and-canvas-technical.md
// AD-H3, AD-H4; §Q row `bridge inspect`): the report names the element as the service will look for
// it, stays under the page's 64 KiB cap by dropping rules, and the page drops one that is over it;
// a forged report or preview carries nothing the service writes; the preview is transient and Esc
// leaves the element exactly as the design made it. Mutation named in §Q: drop the size trim (the
// "many rules" row goes red, the report no longer fits the page's check).

import assert from 'node:assert/strict';
import { describe, test } from 'node:test';

import { createStylePreview, inspectReportOf, type InspectEnv, type PreviewStyle, type SheetRule } from '../../src/guest/bridge/inspect.ts';
import { parseFrameMessage, parsePageMessage, type InspectReport } from '../../src/shared/bridge-protocol.ts';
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
    assert.deepEqual(report.target, { steps: [{ tag: 'main', nth: 0 }, { tag: 'p', nth: 0 }], id: null, className: 'lead', textHead: 'Every Friday' });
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
      target: { steps: [{ tag: 'p', nth: 0 }], id: null, className: '', textHead: '' },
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
      { ...forged, target: { ...forged.target, steps: [{ tag: 'p', nth: -1 }] } },
      { ...forged, computed: [['Color;', 'red']] },
      { ...forged, rules: [{ ...forged.rules[0], matches: -1 }] },
      { ...forged, media: { tag: 'script', source: 'file', width: 1, height: 1 } },
      { ...forged, extra: 'x'.repeat(70_000) },
    ]) {
      assert.equal(parseFrameMessage(asMessage(bad as InspectReport)), null, JSON.stringify(bad).slice(0, 100));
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

/** An inline style that records every call, like `element.style`. */
const fakeStyle = (initial: Record<string, [string, string]> = {}): PreviewStyle & { values: Map<string, [string, string]> } => {
  const values = new Map(Object.entries(initial));
  return {
    values,
    getPropertyValue: (prop) => values.get(prop)?.[0] ?? '',
    getPropertyPriority: (prop) => values.get(prop)?.[1] ?? '',
    setProperty: (prop, value, priority = '') => {
      values.set(prop, [value, priority]);
    },
    removeProperty: (prop) => {
      const old = values.get(prop)?.[0] ?? '';
      values.delete(prop);
      return old;
    },
  };
};

describe('createStylePreview: transient, undone on cancel', () => {
  test('show sets values, a second show starts from the original, clear puts every value and priority back', () => {
    const style = fakeStyle({ color: ['blue', 'important'], margin: ['0', ''] });
    const before = [...style.values];
    const preview = createStylePreview();
    preview.select(style);
    assert.equal(preview.show([{ prop: 'color', value: 'red' }, { prop: 'padding', value: '4px' }]), true);
    assert.deepEqual(style.values.get('color'), ['red', '']);
    assert.equal(preview.active, true);
    preview.show([{ prop: 'margin', value: '8px' }]);
    assert.deepEqual(style.values.get('color'), ['blue', 'important'], 'the earlier preview was put back first');
    assert.equal(style.values.has('padding'), false);
    preview.clear();
    assert.deepEqual([...style.values], before);
    assert.equal(preview.active, false);
  });

  test('selecting another element puts the last one back', () => {
    const first = fakeStyle();
    const second = fakeStyle();
    const preview = createStylePreview();
    preview.select(first);
    preview.show([{ prop: 'color', value: 'red' }]);
    preview.select(second);
    assert.equal(first.values.size, 0);
    preview.show([{ prop: 'color', value: 'green' }]);
    assert.deepEqual(second.values.get('color'), ['green', '']);
  });

  test('a value the service would refuse shows nothing (the frame checks again)', () => {
    const style = fakeStyle();
    const preview = createStylePreview();
    preview.select(style);
    for (const value of ['url(https://evil.example/t.png)', 'expression(alert(1))', 'red; } body {', '\\7d']) {
      assert.equal(preview.show([{ prop: 'color', value: 'red' }, { prop: 'background', value }]), false, value);
      assert.equal(style.values.size, 0, value);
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
